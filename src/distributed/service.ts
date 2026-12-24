/**
 * The common application service: what UI code talks to, whether the master is this computer (LocalAdapter) or
 * another one (RemoteAdapter, remoteAdapter.ts). Both run operations through the same Executor, so validation,
 * capability checks and result shapes are identical by construction; only the transport differs.
 */
import { ALL_DIST_CAPS, DistError, type DistCap, type Negotiated, type Role } from "./contracts";
import type { HostEnv, OperationRegistry, Resolved } from "./registry";

export type OpMap = Record<string, { in: unknown; out: unknown }>;
export type Unsubscribe = () => void;

export interface Caller { session: string; name: string; role: Role; kind: "local" | "desktop" | "mobile" | "test" }
export const LOCAL_CALLER: Caller = { session: "local", name: "This computer", role: "operator", kind: "local" };

export interface HandlerCtx {
  caller: Caller;
  env: HostEnv;
  resolved: Resolved;
  /** The entity revision the caller last saw (revisioned commands compare it and throw DistError("stale")). */
  baseRev?: number;
  /** Register cleanup that runs if the caller disconnects before the operation's effect is released (momentary controls). */
  onDisconnect(fn: () => void): void;
}
export type Handler<I = never, O = unknown> = (input: I, ctx: HandlerCtx) => O | Promise<O>;
export type Handlers = Record<string, Handler<never, unknown>>;

/** A revisioned piece of master state a client can subscribe to. `rev` must change whenever `get()` changes. */
export interface StateSource<S = unknown> {
  get(): S;
  rev(): number;
  subscribe(cb: () => void): Unsubscribe;
  /** Capability required to subscribe. */
  cap: DistCap;
  /** A per-caller view of the topic (e.g. each remote's own controller LED mailbox). The host resolves it once per subscription. */
  forCaller?(c: Caller): StateSource<S>;
}
export type Topics = Record<string, StateSource>;

export interface TopicUpdate<S> { state: S; rev: number; /** True while the connection is down or resynchronising: show it, do not trust it. */ stale: boolean }

export type ConnectionStatus = "live" | "connecting" | "resyncing" | "disconnected" | "incompatible";
export interface ConnectionState { status: ConnectionStatus; reason?: string; rttMs?: number | null; /** remoteClock − localClock, ms (positive = host clock ahead). */ clockOffsetMs?: number | null }

export interface CallOptions { confirm?: boolean; baseRev?: number }

export interface AppService<M extends OpMap = OpMap> {
  readonly mode: "local" | "remote";
  connection(): ConnectionState;
  onConnection(cb: (c: ConnectionState) => void): Unsubscribe;
  negotiated(): Negotiated | null;
  /** Rejects with DistError. Non-idempotent commands are never retried; while not live, remote commands reject immediately (nothing is queued). */
  command<K extends keyof M & string>(op: K, input: M[K]["in"], opts?: CallOptions): Promise<M[K]["out"]>;
  query<K extends keyof M & string>(op: K, input: M[K]["in"]): Promise<M[K]["out"]>;
  /** Calls back with the current state first, then on every change. `stale` flags data that may no longer be current. */
  subscribe<S>(topic: string, cb: (u: TopicUpdate<S>) => void): Unsubscribe;
}

/** JSON round trip so a local result is exactly what a remote caller would have received (no shared references, no undefined). */
export function wireClone<T>(v: T): T {
  return (v === undefined ? null : JSON.parse(JSON.stringify(v))) as T;
}

export interface AuditEntry { at: number; caller: Caller; op: string; kind: "command" | "query"; ok: boolean; code?: string }

export interface ExecutorOptions {
  registry: OperationRegistry;
  handlers: Handlers;
  topics: Topics;
  env: () => HostEnv;
  now?: () => number;
  /** Command attribution (who did what). Queries are not audited unless asked. */
  audit?: (e: AuditEntry) => void;
}

/** Validates, authorises and runs one operation. Shared by the local adapter and every remote connection. */
export class Executor {
  readonly now: () => number;
  constructor(private o: ExecutorOptions) { this.now = o.now ?? Date.now; for (const id of o.registry.ids()) if (!o.handlers[id]) throw new Error(`No handler bound for operation "${id}"`); }

  get registry(): OperationRegistry { return this.o.registry; }
  get topics(): Topics { return this.o.topics; }
  env(): HostEnv { return this.o.env(); }
  /** Pre-flight (parse + authorise) without running, so a host can dedupe, rate-limit and order before executing. */
  prepare(kind: "command" | "query", op: string, raw: unknown, caps: ReadonlySet<DistCap>, confirmed: boolean, enforceConfirm: boolean) {
    return this.o.registry.prepare(kind, op, raw, { env: this.o.env(), caps, confirmed, enforceConfirm });
  }

  async run(kind: "command" | "query", op: string, raw: unknown, caller: Caller, caps: ReadonlySet<DistCap>, opts: CallOptions & { enforceConfirm: boolean; onDisconnect?: (fn: () => void) => void }): Promise<unknown> {
    let prepared;
    try { prepared = this.prepare(kind, op, raw, caps, opts.confirm === true, opts.enforceConfirm); }
    catch (e) { this.auditOne(caller, op, kind, e); throw e; }
    const handler = this.o.handlers[op] as Handler<unknown, unknown>;
    try {
      const out = await handler(prepared.input, { caller, env: this.o.env(), resolved: prepared.resolved, baseRev: opts.baseRev, onDisconnect: opts.onDisconnect ?? (() => undefined) });
      this.auditOne(caller, op, kind, null);
      return wireClone(out);
    } catch (e) {
      const err = e instanceof DistError ? e : new DistError("internal", e instanceof Error ? e.message.slice(0, 200) : "operation failed");
      this.auditOne(caller, op, kind, err);
      throw err;
    }
  }

  private auditOne(caller: Caller, op: string, kind: "command" | "query", e: unknown): void {
    if (kind !== "command" || !this.o.audit) return;
    try { this.o.audit({ at: this.now(), caller, op, kind, ok: !e, code: e instanceof DistError ? e.code : e ? "internal" : undefined }); } catch { /* attribution must never break a command */ }
  }
}

/** The adapter used in Standalone and on the Master's own screen. Same validation and result shapes as a remote connection. */
export class LocalAdapter<M extends OpMap = OpMap> implements AppService<M> {
  readonly mode = "local" as const;
  private caps = new Set<DistCap>(ALL_DIST_CAPS);
  constructor(private ex: Executor, private caller: Caller = LOCAL_CALLER) {}

  connection(): ConnectionState { return { status: "live", rttMs: 0, clockOffsetMs: 0 }; }
  onConnection(): Unsubscribe { return () => undefined; }
  negotiated(): Negotiated | null { return null; }

  command<K extends keyof M & string>(op: K, input: M[K]["in"], opts: CallOptions = {}): Promise<M[K]["out"]> {
    // Local UI confirms in its own dialogs; the confirm flag is a network-boundary rule.
    return this.ex.run("command", op, wireClone(input), this.caller, this.caps, { ...opts, enforceConfirm: false }) as Promise<M[K]["out"]>;
  }
  query<K extends keyof M & string>(op: K, input: M[K]["in"]): Promise<M[K]["out"]> {
    return this.ex.run("query", op, wireClone(input), this.caller, this.caps, { enforceConfirm: false }) as Promise<M[K]["out"]>;
  }
  subscribe<S>(topic: string, cb: (u: TopicUpdate<S>) => void): Unsubscribe {
    const src = this.ex.topics[topic];
    if (!src) throw new DistError("unknown", `Unknown topic "${topic}"`);
    const emit = () => cb({ state: wireClone(src.get()) as S, rev: src.rev(), stale: false });
    emit();
    return src.subscribe(emit);
  }
}
