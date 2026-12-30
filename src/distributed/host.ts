/**
 * Master-side router for one authenticated client connection. Authentication and transport security are
 * established BEFORE accept() (WP2); this layer enforces everything after that:
 *   version negotiation · bounded frames · strike-out on junk · per-connection rate limit · duplicate-id refusal ·
 *   monotonic command ordering · capability + confirmation checks (registry) · attribution (audit) ·
 *   revisioned snapshot/patch subscriptions with backpressure · release of held controls on disconnect.
 * It never retries and never queues a command for later.
 */
import {
  DIST_MIN_PROTOCOL, DIST_PROTOCOL, DistError, isEmptyPatch, parseClientEnvelope, shallowPatch,
  type ClientEnvelope, type DistCap, type ErrorCode, type HostEnvelope, type HostInfoDto, type Negotiated,
} from "./contracts";
import type { Caller, Executor, StateSource, Unsubscribe } from "./service";

export interface Session { id: string; name: string; role: Caller["role"]; kind: Caller["kind"]; caps: ReadonlySet<DistCap> }
export interface HostLimits { burst: number; perSecond: number; maxSubs: number; maxDedupe: number; maxStrikes: number }
export const DEFAULT_LIMITS: HostLimits = { burst: 160, perSecond: 240, maxSubs: 32, maxDedupe: 512, maxStrikes: 5 };

/** `send` returns false when the transport's buffer is full (the frame is still queued; the router then stops streaming patches until drain()). */
export type SendFn = (text: string) => boolean;

export class HostRouter {
  private conns = new Set<HostConnection>();
  constructor(private o: { executor: Executor; host: HostInfoDto | (() => HostInfoDto); limits?: Partial<HostLimits>; /** WP8: a connection has said hello / has closed (presence). Observational only. */ onSession?: (e: { type: "open" | "close"; session: Session }) => void }) {}
  accept(session: Session, send: SendFn): HostConnection {
    const c = new HostConnection(this.o.executor, typeof this.o.host === "function" ? this.o.host() : this.o.host, session, send, { ...DEFAULT_LIMITS, ...this.o.limits }, () => { this.conns.delete(c); }, this.o.onSession);
    this.conns.add(c);
    return c;
  }
  connections(): number { return this.conns.size; }
  /** Master shutting down or role changed: close every connection (clients show "disconnected"; master playback is unaffected). */
  closeAll(reason: string): void { for (const c of [...this.conns]) c.close(reason); }
}

interface Sub { src: StateSource; sid: string; topic: string; lastRev: number; lastState: unknown; off: Unsubscribe; behind: boolean; scheduled: boolean }

export class HostConnection {
  private greeted = false;
  private closed = false;
  private strikes = 0;
  private lastSeq = -1;
  private seen = new Set<string>();
  private subs = new Map<string, Sub>();
  private releases: (() => void)[] = [];
  private chain: Promise<unknown> = Promise.resolve();
  private tokens: number;
  private refilled: number;
  private caller: Caller;

  constructor(private ex: Executor, private host: HostInfoDto, readonly session: Session, private send: SendFn, private lim: HostLimits, private onClosed: () => void, private onSession?: (e: { type: "open" | "close"; session: Session }) => void) {
    this.tokens = lim.burst;
    this.refilled = ex.now();
    this.caller = { session: session.id, name: session.name, role: session.role, kind: session.kind };
  }

  get isClosed(): boolean { return this.closed; }
  stats() { return { subs: this.subs.size, strikes: this.strikes, greeted: this.greeted, held: this.releases.length }; }

  private out(m: HostEnvelope): boolean { return this.closed ? false : this.send(JSON.stringify(m)); }
  private fail(id: string, e: DistError): void { this.out({ t: "res", id, ok: false, error: e.toWire() }); }
  private strike(reason: string, code: ErrorCode = "invalid"): void {
    if (++this.strikes >= this.lim.maxStrikes) this.close(`too many invalid messages (${reason})`, code);
  }

  receive(text: string): void {
    if (this.closed) return;
    const p = parseClientEnvelope(text);
    if (!p.ok) {
      if (p.reason === "too large") { this.close("message too large", "too-large"); return; }
      this.strike(p.reason); return;
    }
    const m = p.value;
    if (!this.greeted) {
      if (m.t !== "hello") { this.close("hello expected first", "unauthorised"); return; }
      this.hello(m); return;
    }
    switch (m.t) {
      case "hello": this.strike("duplicate hello"); return;
      case "ping": this.out({ t: "pong", n: m.n, now: m.now, serverTime: this.ex.now() }); return;
      case "cmd": this.command(m); return;
      case "qry": this.query(m); return;
      case "sub": this.subscribe(m); return;
      case "unsub": this.unsub(m.sid); return;
      case "resync": { const s = this.subs.get(m.sid); if (s) this.snapshot(s); return; }
    }
  }

  private hello(m: Extract<ClientEnvelope, { t: "hello" }>): void {
    if (m.minV > DIST_PROTOCOL || m.v < DIST_MIN_PROTOCOL) {
      this.out({ t: "bye", reason: `Incompatible protocol: host speaks ${DIST_MIN_PROTOCOL}–${DIST_PROTOCOL}, client ${m.minV}–${m.v}`, code: "incompatible" });
      this.close("incompatible protocol", "incompatible"); return;
    }
    this.greeted = true;
    try { this.onSession?.({ type: "open", session: this.session }); } catch { /* presence must never break a connection */ }
    const caps = [...this.session.caps];
    const n: Negotiated = {
      protocol: Math.min(m.v, DIST_PROTOCOL), session: this.session.id, role: this.session.role, caps, host: this.host, serverTime: this.ex.now(),
      ops: this.ex.registry.info().filter((o) => o.cap === null || this.session.caps.has(o.cap)),
      topics: Object.entries(this.ex.topics).filter(([, s]) => this.session.caps.has(s.cap)).map(([k]) => k),
    };
    this.out({ t: "welcome", n });
  }

  private refill(): boolean {
    const t = this.ex.now();
    this.tokens = Math.min(this.lim.burst, this.tokens + ((t - this.refilled) / 1000) * this.lim.perSecond);
    this.refilled = t;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }

  private command(m: Extract<ClientEnvelope, { t: "cmd" }>): void {
    if (!this.refill()) return this.fail(m.id, new DistError("rate", "Too many commands"));
    if (this.seen.has(m.id)) return this.fail(m.id, new DistError("duplicate", "Command id already used; not executed again"));
    this.seen.add(m.id);
    if (this.seen.size > this.lim.maxDedupe) this.seen.delete(this.seen.values().next().value as string);
    // Reordered or replayed frames are refused rather than guessed at.
    if (m.seq <= this.lastSeq) return this.fail(m.id, new DistError("stale", "Out-of-order command"));
    this.lastSeq = m.seq;
    // Commands run strictly in arrival order, one at a time per connection.
    this.chain = this.chain.then(async () => {
      if (this.closed) return;
      try {
        const v = await this.ex.run("command", m.op, m.input, this.caller, this.session.caps, { confirm: m.confirm, baseRev: m.baseRev, enforceConfirm: true, onDisconnect: (fn) => { this.releases.push(fn); } });
        this.out({ t: "res", id: m.id, ok: true, value: v });
      } catch (e) { this.fail(m.id, e instanceof DistError ? e : new DistError("internal", "failed")); }
    });
  }

  private query(m: Extract<ClientEnvelope, { t: "qry" }>): void {
    if (!this.refill()) return this.fail(m.id, new DistError("rate", "Too many requests"));
    void this.ex.run("query", m.op, m.input, this.caller, this.session.caps, { enforceConfirm: false })
      .then((v) => this.out({ t: "res", id: m.id, ok: true, value: v }))
      .catch((e) => this.fail(m.id, e instanceof DistError ? e : new DistError("internal", "failed")));
  }

  // ── subscriptions ────────────────────────────────────────────────────────────

  private subscribe(m: Extract<ClientEnvelope, { t: "sub" }>): void {
    const src = this.ex.topics[m.topic];
    if (!src) return this.fail(m.id, new DistError("unknown", `Unknown topic "${m.topic}"`));
    if (!this.session.caps.has(src.cap)) return this.fail(m.id, new DistError("forbidden", `Topic "${m.topic}" requires "${src.cap}"`));
    if (this.subs.has(m.sid)) return this.fail(m.id, new DistError("duplicate", "Subscription id in use"));
    if (this.subs.size >= this.lim.maxSubs) return this.fail(m.id, new DistError("rate", "Too many subscriptions"));
    const sub: Sub = { src: src.forCaller ? src.forCaller(this.caller) : src, sid: m.sid, topic: m.topic, lastRev: -1, lastState: undefined, off: () => undefined, behind: false, scheduled: false };
    this.subs.set(m.sid, sub);
    this.out({ t: "res", id: m.id, ok: true, value: null });
    this.snapshot(sub);
    sub.off = sub.src.subscribe(() => this.markDirty(sub));
  }

  private unsub(sid: string): void { const s = this.subs.get(sid); if (s) { s.off(); this.subs.delete(sid); } }

  private snapshot(s: Sub): void {
    const src = s.src;
    s.lastState = JSON.parse(JSON.stringify(src.get() ?? null)); s.lastRev = src.rev(); s.behind = false;
    if (!this.out({ t: "snap", sid: s.sid, rev: s.lastRev, state: s.lastState })) s.behind = true;
  }

  private markDirty(s: Sub): void {
    if (s.scheduled || this.closed) return;
    s.scheduled = true;
    queueMicrotask(() => { s.scheduled = false; this.flush(s); });
  }

  private flush(s: Sub): void {
    if (this.closed || !this.subs.has(s.sid)) return;
    if (s.behind) return; // wait for drain(): the client gets one fresh snapshot, never a backlog of patches
    const src = s.src;
    const rev = src.rev();
    if (rev === s.lastRev) return;
    const next = JSON.parse(JSON.stringify(src.get() ?? null));
    const patch = shallowPatch(s.lastState, next);
    if (!patch) { this.snapshot(s); return; }
    const base = s.lastRev;
    if (isEmptyPatch(patch)) { s.lastRev = rev; this.out({ t: "patch", sid: s.sid, base, rev, patch }); return; } // keeps the client's revision lined up
    
    s.lastState = next; s.lastRev = rev;
    if (!this.out({ t: "patch", sid: s.sid, base, rev, patch })) s.behind = true;
  }

  /** The transport's buffer emptied: bring every lagging subscription up to date with one snapshot. */
  drain(): void { for (const s of this.subs.values()) if (s.behind) this.snapshot(s); }

  close(reason = "closed", code: ErrorCode = "disconnected"): void {
    if (this.closed) return;
    if (code !== "disconnected") this.out({ t: "bye", reason, code });
    this.closed = true;
    for (const s of this.subs.values()) s.off();
    this.subs.clear();
    // Release anything the client was holding (momentary controls) so a vanished remote can never leave a deck cue/scratch stuck.
    for (const r of this.releases.splice(0)) { try { r(); } catch { /* best effort */ } }
    if (this.greeted) { try { this.onSession?.({ type: "close", session: this.session }); } catch { /* ignore */ } }
    this.onClosed();
  }
}
