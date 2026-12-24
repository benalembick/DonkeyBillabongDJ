/**
 * RemoteAdapter: the AppService a Desktop Remote's UI uses. It runs no engine and opens no database; it only
 * sends registered operations to the master and mirrors the master's revisioned state.
 *
 * Offline rules (WP8 "do not silently queue"): while the link is not live, commands and queries reject at once and
 * nothing is stored for later. After a reconnect the adapter stays "resyncing" (controls disabled) until every
 * subscription has a fresh authoritative snapshot.
 */
import {
  DIST_MIN_PROTOCOL, DIST_PROTOCOL, DistError, applyPatch, parseHostEnvelope,
  type HostEnvelope, type Negotiated, type StatePatch,
} from "./contracts";
import type { AppService, CallOptions, ConnectionState, OpMap, TopicUpdate, Unsubscribe } from "./service";

export interface Transport {
  /** Returns false when the transport's buffer is full (the frame is still queued). */
  send(text: string): boolean;
  onMessage(cb: (text: string) => void): void;
  onClose(cb: (reason: string) => void): void;
  close(): void;
}

export interface Timers { setTimeout(fn: () => void, ms: number): unknown; clearTimeout(h: unknown): void; setInterval(fn: () => void, ms: number): unknown; clearInterval(h: unknown): void }
const REAL_TIMERS: Timers = { setTimeout: (f, m) => setTimeout(f, m), clearTimeout: (h) => clearTimeout(h as never), setInterval: (f, m) => setInterval(f, m), clearInterval: (h) => clearInterval(h as never) };

export interface RemoteAdapterOptions {
  /** Opens a fresh authenticated transport (WP2 supplies TLS + pinning). Called again on every reconnect. */
  connect: () => Promise<Transport>;
  client: { name: string; kind: "desktop" | "mobile" | "test" };
  now?: () => number;
  timers?: Timers;
  requestTimeoutMs?: number;
  helloTimeoutMs?: number;
  /** 0 = no heartbeat. A silent link for 3 intervals is declared dead. */
  heartbeatMs?: number;
  /** Same non-null key = same logical control; only the newest value is sent once one is in flight. */
  coalesceKey?: (op: string, input: unknown) => string | null;
}

interface Pending { resolve: (v: unknown) => void; reject: (e: DistError) => void; command: boolean; timer: unknown }
interface TopicState { topic: string; sid: string; state: unknown; rev: number; has: boolean; stale: boolean; cbs: Set<(u: TopicUpdate<never>) => void>; resyncing: boolean }
interface Coalesce { inflight: boolean; next?: { op: string; input: unknown; opts: CallOptions; waiters: Pending[] } }

export class RemoteAdapter<M extends OpMap = OpMap> implements AppService<M> {
  readonly mode = "remote" as const;
  private o: Required<Omit<RemoteAdapterOptions, "coalesceKey">> & Pick<RemoteAdapterOptions, "coalesceKey">;
  private transport: Transport | null = null;
  private conn: ConnectionState = { status: "disconnected", reason: "not connected" };
  private connCbs = new Set<(c: ConnectionState) => void>();
  private neg: Negotiated | null = null;
  private pending = new Map<string, Pending>();
  private topics = new Map<string, TopicState>();
  private coalesce = new Map<string, Coalesce>();
  private seq = 0;
  private ids = 0;
  private epoch = 0;
  private hb: unknown = null;
  private lastHeard = 0;
  private pingN = 0;
  private bestRtt = Infinity;
  private helloWaiter: { resolve: () => void; reject: (e: DistError) => void; timer: unknown } | null = null;

  constructor(opts: RemoteAdapterOptions) {
    this.o = { now: Date.now, timers: REAL_TIMERS, requestTimeoutMs: 8000, helloTimeoutMs: 8000, heartbeatMs: 0, ...opts } as RemoteAdapter["o"];
  }

  // ── connection lifecycle ─────────────────────────────────────────────────────

  connection(): ConnectionState { return this.conn; }
  negotiated(): Negotiated | null { return this.neg; }
  onConnection(cb: (c: ConnectionState) => void): Unsubscribe { this.connCbs.add(cb); return () => { this.connCbs.delete(cb); }; }
  private setConn(c: ConnectionState): void { this.conn = c; for (const cb of this.connCbs) { try { cb(c); } catch { /* UI errors never break the link */ } } }

  /** Connects (or reconnects). Controls stay disabled until every active subscription has a fresh snapshot. */
  async connect(): Promise<void> {
    if (this.transport) this.dropTransport("reconnecting", false);
    const epoch = ++this.epoch;
    this.setConn({ status: "connecting" });
    let t: Transport;
    try { t = await this.o.connect(); } catch (e) {
      // Keep the cause (unauthorised = this computer was revoked; disconnected = unreachable) so the caller can decide whether retrying makes sense.
      const err = e instanceof DistError ? e : new DistError("disconnected", e instanceof Error ? e.message : "Could not reach the master");
      this.setConn({ status: "disconnected", reason: err.message }); throw err;
    }
    if (epoch !== this.epoch) { t.close(); throw new DistError("disconnected", "Superseded by a newer connection attempt"); }
    this.transport = t;
    t.onMessage((text) => { if (epoch === this.epoch) this.onFrame(text); });
    t.onClose((reason) => { if (epoch === this.epoch) this.dropTransport(reason || "connection closed", true); });
    const hello = new Promise<void>((resolve, reject) => {
      const timer = this.o.timers.setTimeout(() => { this.helloWaiter = null; reject(new DistError("timeout", "The master did not answer the handshake")); }, this.o.helloTimeoutMs);
      this.helloWaiter = { resolve, reject, timer };
    });
    t.send(JSON.stringify({ t: "hello", v: DIST_PROTOCOL, minV: DIST_MIN_PROTOCOL, client: this.o.client, now: this.o.now() }));
    try { await hello; } catch (e) { this.dropTransport(e instanceof DistError ? e.message : "handshake failed", true); throw e; }
    this.lastHeard = this.o.now();
    this.startHeartbeat();
    // Fresh authoritative state before controls come back.
    for (const ts of this.topics.values()) this.sendSub(ts);
    this.setConn({ status: this.topics.size === 0 ? "live" : "resyncing", rttMs: this.conn.rttMs, clockOffsetMs: this.conn.clockOffsetMs });
    this.maybeLive();
  }

  disconnect(): void { this.epoch++; this.dropTransport("closed by this computer", false); }

  private dropTransport(reason: string, unexpected: boolean): void {
    const t = this.transport; this.transport = null;
    if (this.hb) { this.o.timers.clearInterval(this.hb); this.hb = null; }
    if (this.helloWaiter) { this.o.timers.clearTimeout(this.helloWaiter.timer); const w = this.helloWaiter; this.helloWaiter = null; w.reject(new DistError("disconnected", reason)); }
    try { t?.close(); } catch { /* already closed */ }
    // Anything in flight has an unknown outcome: report it, never replay it.
    for (const [id, p] of this.pending) { this.o.timers.clearTimeout(p.timer); p.reject(new DistError("disconnected", "Connection lost; the master may or may not have run this command", p.command)); this.pending.delete(id); }
    this.coalesce.clear();
    for (const ts of this.topics.values()) { ts.stale = true; ts.resyncing = false; this.notify(ts); }
    if (this.conn.status !== "incompatible") this.setConn({ status: "disconnected", reason, rttMs: null });
    void unexpected;
  }

  private startHeartbeat(): void {
    const ms = this.o.heartbeatMs; if (!ms) return;
    this.hb = this.o.timers.setInterval(() => {
      if (this.o.now() - this.lastHeard > ms * 3) { this.dropTransport("no response from the master", true); return; }
      this.transport?.send(JSON.stringify({ t: "ping", n: ++this.pingN, now: this.o.now() }));
    }, ms);
  }

  // ── inbound ──────────────────────────────────────────────────────────────────

  private onFrame(text: string): void {
    const p = parseHostEnvelope(text);
    if (!p.ok) return;
    this.lastHeard = this.o.now();
    const m: HostEnvelope = p.value;
    switch (m.t) {
      case "welcome": {
        this.neg = m.n;
        const w = this.helloWaiter; this.helloWaiter = null;
        if (w) { this.o.timers.clearTimeout(w.timer); w.resolve(); }
        break;
      }
      case "bye": {
        if (m.code === "incompatible") { const w = this.helloWaiter; this.helloWaiter = null; this.setConn({ status: "incompatible", reason: m.reason }); if (w) { this.o.timers.clearTimeout(w.timer); w.reject(new DistError("incompatible", m.reason)); } }
        this.dropTransport(m.reason, true);
        break;
      }
      case "res": {
        const pend = this.pending.get(m.id); if (!pend) break;
        this.pending.delete(m.id); this.o.timers.clearTimeout(pend.timer);
        if (m.ok) pend.resolve(m.value); else pend.reject(DistError.fromWire(m.error));
        break;
      }
      case "snap": {
        const ts = this.bySid(m.sid); if (!ts) break;
        ts.state = m.state; ts.rev = m.rev; ts.has = true; ts.stale = false; ts.resyncing = false;
        this.notify(ts); this.maybeLive();
        break;
      }
      case "patch": {
        const ts = this.bySid(m.sid); if (!ts || !ts.has) break;
        if (m.base !== ts.rev) { // a gap: do not guess, ask for the truth
          ts.stale = true; this.notify(ts);
          if (!ts.resyncing) { ts.resyncing = true; this.transport?.send(JSON.stringify({ t: "resync", sid: ts.sid })); }
          break;
        }
        ts.state = applyPatch(ts.state, m.patch as StatePatch); ts.rev = m.rev; this.notify(ts);
        break;
      }
      case "pong": {
        const t = this.o.now(); const rtt = t - m.now;
        // The sample with the smallest round trip has the least queueing error; keep it as the clock offset.
        if (rtt >= 0 && rtt <= this.bestRtt * 1.5 + 5) { this.bestRtt = Math.min(this.bestRtt, rtt); this.setConn({ ...this.conn, rttMs: rtt, clockOffsetMs: m.serverTime - (m.now + rtt / 2) }); }
        else this.setConn({ ...this.conn, rttMs: rtt });
        break;
      }
    }
  }

  private bySid(sid: string): TopicState | undefined { for (const t of this.topics.values()) if (t.sid === sid) return t; return undefined; }
  private maybeLive(): void {
    if (this.conn.status !== "resyncing") return;
    for (const t of this.topics.values()) if (!t.has || t.stale) return;
    this.setConn({ status: "live", rttMs: this.conn.rttMs, clockOffsetMs: this.conn.clockOffsetMs });
  }

  // ── calls ────────────────────────────────────────────────────────────────────

  private request(frame: Record<string, unknown> & { id: string }, command: boolean): Promise<unknown> {
    return new Promise<unknown>((resolve, reject) => {
      const t = this.transport;
      if (!t || this.conn.status !== "live") { reject(new DistError("disconnected", this.conn.status === "resyncing" ? "Resynchronising with the master; controls are disabled until it finishes" : "Not connected to the master", false)); return; }
      const timer = this.o.timers.setTimeout(() => { this.pending.delete(frame.id); reject(new DistError("timeout", "The master did not answer in time", command)); }, this.o.requestTimeoutMs);
      this.pending.set(frame.id, { resolve, reject, command, timer });
      t.send(JSON.stringify(frame));
    });
  }

  command<K extends keyof M & string>(op: K, input: M[K]["in"], opts: CallOptions = {}): Promise<M[K]["out"]> {
    const key = this.o.coalesceKey?.(op, input) ?? null;
    if (key === null) return this.sendCommand(op, input, opts) as Promise<M[K]["out"]>;
    return this.coalesced(key, op, input, opts) as Promise<M[K]["out"]>;
  }
  private sendCommand(op: string, input: unknown, opts: CallOptions): Promise<unknown> {
    return this.request({ t: "cmd", id: `c${++this.ids}`, seq: ++this.seq, op, input, baseRev: opts.baseRev, confirm: opts.confirm === true }, true);
  }
  private coalesced(key: string, op: string, input: unknown, opts: CallOptions): Promise<unknown> {
    let c = this.coalesce.get(key);
    if (!c) { c = { inflight: false }; this.coalesce.set(key, c); }
    if (!c.inflight) { c.inflight = true; return this.runCoalesced(key, c, op, input, opts); }
    return new Promise((resolve, reject) => {
      const w: Pending = { resolve, reject, command: true, timer: null };
      // Newest value wins; every superseded caller shares the outcome of the value that was actually sent.
      c!.next = { op, input, opts, waiters: [...(c!.next?.waiters ?? []), w] };
    });
  }
  private runCoalesced(key: string, c: Coalesce, op: string, input: unknown, opts: CallOptions): Promise<unknown> {
    return this.sendCommand(op, input, opts).finally(() => {
      const nx = c.next; c.next = undefined;
      if (!nx || this.coalesce.get(key) !== c) { c.inflight = false; if (nx) for (const w of nx.waiters) w.reject(new DistError("disconnected", "Connection lost before this value was sent", false)); return; }
      void this.runCoalesced(key, c, nx.op, nx.input, nx.opts).then((v) => nx.waiters.forEach((w) => w.resolve(v)), (e) => nx.waiters.forEach((w) => w.reject(e)));
    });
  }

  query<K extends keyof M & string>(op: K, input: M[K]["in"]): Promise<M[K]["out"]> {
    return this.request({ t: "qry", id: `q${++this.ids}`, op, input }, false) as Promise<M[K]["out"]>;
  }

  // ── subscriptions ────────────────────────────────────────────────────────────

  subscribe<S>(topic: string, cb: (u: TopicUpdate<S>) => void): Unsubscribe {
    let ts = this.topics.get(topic);
    if (!ts) {
      ts = { topic, sid: `s${++this.ids}`, state: null, rev: -1, has: false, stale: true, cbs: new Set(), resyncing: false };
      this.topics.set(topic, ts);
      if (this.transport && this.conn.status !== "disconnected") this.sendSub(ts);
    }
    const fn = cb as (u: TopicUpdate<never>) => void;
    ts.cbs.add(fn);
    if (ts.has) { try { cb({ state: ts.state as S, rev: ts.rev, stale: ts.stale }); } catch { /* ignore */ } }
    const held = ts;
    return () => {
      held.cbs.delete(fn);
      if (held.cbs.size === 0) { this.topics.delete(held.topic); this.transport?.send(JSON.stringify({ t: "unsub", sid: held.sid })); }
    };
  }
  private sendSub(ts: TopicState): void {
    ts.sid = `s${++this.ids}`; ts.has = false; ts.stale = true; ts.resyncing = false;
    const id = `u${++this.ids}`;
    this.pending.set(id, { resolve: () => undefined, reject: () => { ts.stale = true; this.notify(ts); }, command: false, timer: this.o.timers.setTimeout(() => this.pending.delete(id), this.o.requestTimeoutMs) });
    this.transport?.send(JSON.stringify({ t: "sub", id, sid: ts.sid, topic: ts.topic }));
  }
  private notify(ts: TopicState): void {
    if (!ts.has) return;
    for (const cb of [...ts.cbs]) { try { cb({ state: ts.state as never, rev: ts.rev, stale: ts.stale }); } catch { /* UI errors never break the link */ } }
  }
}
