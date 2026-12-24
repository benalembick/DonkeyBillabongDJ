/**
 * The AppService a Desktop Remote's renderer uses. The pinned TLS session to the master lives in the main process
 * (electron/distributed/ClientSession.ts); this adapter reaches it over the fixed `distributed` bridge channels. It
 * has exactly the same offline rules as RemoteAdapter: a command made while the link is not live fails immediately and
 * is never stored or replayed, a command in flight when the link dies is reported as unknown-outcome and never retried,
 * and a mirrored value is flagged stale whenever the link is not live.
 */
import { DistError, ROLE_CAPS, type Negotiated } from "./contracts";
import type { DistBridge, DistStatusDto } from "./bridge";
import type { AppService, CallOptions, ConnectionState, OpMap, TopicUpdate, Unsubscribe } from "./service";

export type IpcBridge = Pick<DistBridge, "status" | "onStatus" | "svcCall" | "svcSub" | "svcUnsub" | "onSvcUpdate">;

interface Sub { id: string; topic: string; cb: (u: TopicUpdate<never>) => void; last: TopicUpdate<unknown> | null }

export class IpcAdapter<M extends OpMap = OpMap> implements AppService<M> {
  readonly mode = "remote" as const;
  private conn: ConnectionState = { status: "disconnected", reason: "not connected" };
  private connCbs = new Set<(c: ConnectionState) => void>();
  private subs = new Map<string, Sub>();
  private n = 0;
  private offs: (() => void)[] = [];
  private lastStatus: DistStatusDto | null = null;

  constructor(private bridge: IpcBridge) {
    this.offs.push(
      bridge.onStatus((s) => this.apply(s)),
      bridge.onSvcUpdate((id, u) => { const s = this.subs.get(id); if (!s) return; s.last = u; s.cb({ state: u.state as never, rev: u.rev, stale: u.stale || this.conn.status !== "live" }); }),
    );
    void bridge.status().then((s) => this.apply(s)).catch(() => undefined);
  }
  dispose(): void { this.offs.forEach((o) => o()); this.offs = []; for (const s of [...this.subs.values()]) this.bridge.svcUnsub(s.id); this.subs.clear(); }

  /** The last status main reported (host name, role, phase, retry timing): for the connection panel. */
  status(): DistStatusDto | null { return this.lastStatus; }

  private apply(s: DistStatusDto): void {
    this.lastStatus = s;
    const c = s.remote.connection;
    const next: ConnectionState = { status: c.status, reason: c.reason ?? s.remote.lastError ?? undefined, rttMs: c.rttMs, clockOffsetMs: c.clockOffsetMs };
    const changed = next.status !== this.conn.status || next.rttMs !== this.conn.rttMs || next.clockOffsetMs !== this.conn.clockOffsetMs || next.reason !== this.conn.reason;
    const wasLive = this.conn.status === "live";
    this.conn = next;
    if (!changed) return;
    for (const cb of [...this.connCbs]) { try { cb(next); } catch { /* UI errors never break the link */ } }
    // Leaving "live" makes everything mirrored stale at once; re-entering it is announced by fresh updates from main.
    if (wasLive && next.status !== "live") for (const sub of this.subs.values()) if (sub.last) sub.cb({ state: sub.last.state as never, rev: sub.last.rev, stale: true });
    if (!wasLive && next.status === "live") for (const sub of this.subs.values()) if (sub.last) sub.cb({ state: sub.last.state as never, rev: sub.last.rev, stale: sub.last.stale });
  }

  connection(): ConnectionState { return this.conn; }
  onConnection(cb: (c: ConnectionState) => void): Unsubscribe { this.connCbs.add(cb); return () => { this.connCbs.delete(cb); }; }
  /**
   * What the master granted this computer, as far as the UI needs it (capabilities, topics, host label). The session itself
   * lives in the main process; the role is the same one the master used to compute these capabilities.
   */
  negotiated(): Negotiated | null {
    const n = this.lastStatus?.remote.negotiated; if (!n || this.conn.status !== "live") return null;
    return { protocol: n.protocol, session: "", role: n.role, caps: [...ROLE_CAPS[n.role]], host: { name: n.hostName, platform: n.hostPlatform, appVersion: n.hostVersion, deckCount: 2 }, serverTime: 0, ops: [], topics: n.topics } as Negotiated;
  }

  private async call(kind: "command" | "query", op: string, input: unknown, opts: CallOptions = {}): Promise<unknown> {
    if (this.conn.status !== "live") throw new DistError("disconnected", this.conn.status === "resyncing" ? "Resynchronising with the master; controls are disabled until it finishes" : "Not connected to the master");
    let r;
    try { r = await this.bridge.svcCall(kind, op, input, { confirm: opts.confirm === true, baseRev: opts.baseRev }); }
    catch { throw new DistError("disconnected", "Could not reach this computer's network service", kind === "command"); }
    if (r.ok) return r.value;
    throw DistError.fromWire(r.error);
  }
  command<K extends keyof M & string>(op: K, input: M[K]["in"], opts?: CallOptions): Promise<M[K]["out"]> { return this.call("command", op, input, opts) as Promise<M[K]["out"]>; }
  query<K extends keyof M & string>(op: K, input: M[K]["in"]): Promise<M[K]["out"]> { return this.call("query", op, input) as Promise<M[K]["out"]>; }

  subscribe<S>(topic: string, cb: (u: TopicUpdate<S>) => void): Unsubscribe {
    const sub: Sub = { id: `r${++this.n}`, topic, cb: cb as never, last: null };
    this.subs.set(sub.id, sub);
    this.bridge.svcSub(sub.id, topic);
    return () => { if (this.subs.delete(sub.id)) this.bridge.svcUnsub(sub.id); };
  }
}
