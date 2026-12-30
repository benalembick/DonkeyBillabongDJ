/**
 * VDJ Studio transport (V1.2D). MessagePort-compatible, but depends only on the structural `PortLike`, so the same code runs over
 * a real `MessageChannel` (tests, V2 audience renderer) or an in-memory fake.
 *
 * Two channels, deliberately different:
 *  - STATE (render state): lossy, latest-wins. A credit window (≤ MAX_IN_FLIGHT unacked frames) stops a slow renderer building a
 *    queue; while the window is full only the NEWEST pending state is kept (older pending states are replaced, never queued).
 *  - CONTROL (blackout, restore, scene, quality): reliable, ordered, acknowledged. Retransmitted until acked; the receiver is
 *    idempotent by id and rejects other sessions. Control never waits behind state.
 *
 * Failsafe: the receiver runs a watchdog. If neither state nor heartbeat arrives within `failsafeMs`, `onFailsafe` fires; the
 * owner must black out. Receiving traffic again does NOT lift the failsafe (see BlackoutState): only an explicit operator restore does.
 */
import { validateAudienceStats, validateControl, validateRenderState, type AckEnvelope, type AudienceStats, type ControlCommand, type ControlEnvelope, type RenderState } from "../contracts/render";

export interface PortLike {
  postMessage(m: unknown): void;
  onmessage: ((e: { data: unknown }) => void) | null;
  close?(): void;
}
export interface Timers {
  now(): number;
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(h: unknown): void;
}
export const realTimers: Timers = { now: () => performance.now(), setInterval: (f, ms) => setInterval(f, ms), clearInterval: (h) => clearInterval(h as ReturnType<typeof setInterval>) };

export const MAX_IN_FLIGHT = 2;
export const HEARTBEAT_MS = 500;
export const RETRANSMIT_MS = 250;
export const MAX_PENDING_COMMANDS = 32;

interface StateAck { kind: "sack"; session: string; seq: number }
interface Heartbeat { kind: "hb"; session: string; t: number; seq: number }
interface HeartbeatEcho { kind: "hbe"; session: string; t0: number; t1: number; t2: number }

export interface SenderStats { sent: number; replaced: number; acked: number; inFlight: number; maxInFlight: number; commandsSent: number; commandsAcked: number; retransmits: number; offsetMs: number | null; rttMs: number | null }

export class StateSender {
  private inFlight = new Map<number, number>();
  private pending: RenderState | null = null;
  private pendingCmds = new Map<number, { env: ControlEnvelope; sentAt: number; tries: number; resolve: (a: AckEnvelope | null) => void }>();
  private nextId = 1;
  private timer: unknown;
  private offsets: { off: number; rtt: number }[] = [];
  stats: SenderStats = { sent: 0, replaced: 0, acked: 0, inFlight: 0, maxInFlight: 0, commandsSent: 0, commandsAcked: 0, retransmits: 0, offsetMs: null, rttMs: null };
  private closed = false;
  /** Latest status reported by the receiving renderer (S01 audience output); null until the first report. */
  peer: AudienceStats | null = null;
  onPeer: ((s: AudienceStats) => void) | null = null;
  /** Receiver messages that failed validation or came from another session (rejected, never applied). */
  rejectedInbound = 0;

  constructor(private port: PortLike, readonly session: string, private timers: Timers = realTimers, private opts: { maxRetries?: number } = {}) {
    port.onmessage = (e) => this.onMessage(e.data);
    this.timer = timers.setInterval(() => this.tick(), 50);
    this.lastHb = timers.now();
  }
  private lastHb: number;

  /** Offer a state. Sent now if there is credit, otherwise it replaces any older pending state. */
  offer(state: RenderState): void {
    if (this.closed) return;
    if (this.inFlight.size < MAX_IN_FLIGHT) this.send(state);
    else {
      if (this.pending) this.stats.replaced++;
      this.pending = state;
    }
  }

  private send(state: RenderState): void {
    this.inFlight.set(state.seq, this.timers.now());
    this.stats.sent++;
    this.stats.inFlight = this.inFlight.size;
    this.stats.maxInFlight = Math.max(this.stats.maxInFlight, this.inFlight.size);
    this.port.postMessage(state);
  }

  /** VML: the layer composition document (idempotent; the sender repeats it periodically so a window that opens late still receives it). */
  sendComposition(rev: number, json: string, transitionMs = 0, tr?: { kind: string; ms: number; at: number }): void {
    if (this.closed) return;
    // `t` keeps the legacy encoded value (older receivers); `tr` is the explicit typed form (v1) with the owner's free-running start time.
    this.port.postMessage({ kind: "comp", session: this.session, rev, json, t: transitionMs, ...(tr ? { tr } : {}) });
  }
  /** Creative Studio: the shared visual transport state (typed, versioned; the receiver validates it). Latest wins; repeated ~10×/s. */
  sendClock(state: unknown): void { if (this.closed) return; this.port.postMessage({ kind: "vt", v: 1, session: this.session, state }); }
  /** Karaoke: the lyric line on screen (null = none). The receiving window validates it. */
  sendLyrics(frame: unknown): void { if (this.closed) return; this.port.postMessage({ kind: "lyr", session: this.session, frame }); }

  /** Reliable command. Resolves with the ack, or null if the retry budget is exhausted (the caller must treat that as failure). */
  command(cmd: ControlCommand): Promise<AckEnvelope | null> {
    if (this.pendingCmds.size >= MAX_PENDING_COMMANDS) return Promise.resolve(null);
    const env: ControlEnvelope = { kind: "cmd", version: 1, session: this.session, id: this.nextId++, cmd };
    return new Promise((resolve) => {
      this.pendingCmds.set(env.id, { env, sentAt: this.timers.now(), tries: 1, resolve });
      this.stats.commandsSent++;
      this.port.postMessage(env);
    });
  }

  private onMessage(d: unknown): void {
    const m = d as { kind?: string; session?: string };
    if (!m || m.session !== this.session) { this.rejectedInbound++; return; }
    if (m.kind === "astat") {
      const a = validateAudienceStats(d);
      if (!a) { this.rejectedInbound++; return; }
      this.peer = a; this.onPeer?.(a);
    } else if (m.kind === "sack") {
      const a = d as StateAck;
      if (this.inFlight.delete(a.seq)) this.stats.acked++;
      // A newer ack implies older frames were received or superseded; do not leak credit on a lost ack.
      for (const s of [...this.inFlight.keys()]) if (s < a.seq) this.inFlight.delete(s);
      this.stats.inFlight = this.inFlight.size;
      if (this.pending && this.inFlight.size < MAX_IN_FLIGHT) {
        const p = this.pending;
        this.pending = null;
        this.send(p);
      }
    } else if (m.kind === "ack") {
      const a = d as AckEnvelope;
      const c = this.pendingCmds.get(a.id);
      if (c) {
        this.pendingCmds.delete(a.id);
        this.stats.commandsAcked++;
        c.resolve(a);
      }
    } else if (m.kind === "hbe") {
      const e = d as HeartbeatEcho;
      const t3 = this.timers.now();
      const rtt = t3 - e.t0 - (e.t2 - e.t1);
      const off = (e.t1 - e.t0 + (e.t2 - t3)) / 2; // receiver clock − sender clock
      if (Number.isFinite(rtt) && rtt >= 0) {
        this.offsets.push({ off, rtt });
        if (this.offsets.length > 8) this.offsets.shift();
        const best = this.offsets.reduce((a, b) => (b.rtt < a.rtt ? b : a));
        this.stats.offsetMs = best.off;
        this.stats.rttMs = best.rtt;
      }
    }
  }

  private tick(): void {
    const now = this.timers.now();
    if (now - this.lastHb >= HEARTBEAT_MS) {
      this.lastHb = now;
      this.port.postMessage({ kind: "hb", session: this.session, t: now, seq: 0 } satisfies Heartbeat);
    }
    const max = this.opts.maxRetries ?? 20;
    for (const [id, c] of this.pendingCmds) {
      if (now - c.sentAt >= RETRANSMIT_MS) {
        if (c.tries >= max) {
          this.pendingCmds.delete(id);
          c.resolve(null);
        } else {
          c.tries++;
          c.sentAt = now;
          this.stats.retransmits++;
          this.port.postMessage(c.env);
        }
      }
    }
    // Credit stuck (renderer gone or acks lost for a long time): free it so the newest state can go out when it returns.
    for (const [s, at] of this.inFlight) if (now - at > 2000) this.inFlight.delete(s);
    this.stats.inFlight = this.inFlight.size;
    if (this.pending && this.inFlight.size < MAX_IN_FLIGHT) {
      const p = this.pending;
      this.pending = null;
      this.send(p);
    }
  }

  close(): void {
    this.closed = true;
    this.timers.clearInterval(this.timer);
    for (const c of this.pendingCmds.values()) c.resolve(null);
    this.pendingCmds.clear();
    this.port.onmessage = null;
    this.port.close?.();
  }
}

export interface ReceiverHandlers {
  onState(state: RenderState): void;
  /** Called once per distinct command id, in id order of arrival (duplicates re-ack but are not re-applied). */
  onCommand(env: ControlEnvelope): { ok: boolean; error?: string };
  /** VML: a composition document arrived (already session-checked; the handler validates the content). */
  onComposition?(rev: number, json: string, transitionMs: number, tr?: { kind: string; ms: number; at: number }): void;
  /** Creative Studio: visual transport update (untrusted; validated by the follower). */
  onClock?(state: unknown): void;
  onLyrics?(frame: unknown): void;
  /** Watchdog expired: black out. */
  onFailsafe(): void;
  onReject?(reason: string): void;
}
/** Watchdog stall detection (S01): a 100 ms tick later than this was a stall of the receiving page, not of the link. */
const STALL_TICK_MS = 500;
const STALL_GRACE_MS = 600;
export interface ReceiverStats { received: number; dropped: number; rejected: number; duplicates: number; commands: number; failsafes: number; lastSeq: number; /** Watchdog ticks that came late because the receiving page itself stalled. */ localStalls: number }

export class StateReceiver {
  stats: ReceiverStats = { received: 0, dropped: 0, rejected: 0, duplicates: 0, commands: 0, failsafes: 0, lastSeq: -1, localStalls: 0 };
  private lastCmdId = 0;
  private results = new Map<number, { ok: boolean; error?: string }>();
  private lastSeen: number;
  private failed = false;
  private timer: unknown;
  private lastTick = 0; private graceUntil = 0;

  constructor(private port: PortLike, readonly session: string, private h: ReceiverHandlers, private timers: Timers = realTimers, private failsafeMs = 1500) {
    this.lastSeen = timers.now(); this.lastTick = this.lastSeen;
    port.onmessage = (e) => this.onMessage(e.data);
    this.timer = timers.setInterval(() => {
      const now = timers.now();
      // A watchdog tick that arrives much later than scheduled means THIS page was stalled (for example a long shader compile), not the link:
      // messages that arrived meanwhile are still queued behind this timer. Give them a moment to be processed before judging the link.
      if (now - this.lastTick > STALL_TICK_MS) { this.stats.localStalls++; this.graceUntil = now + STALL_GRACE_MS; }
      this.lastTick = now;
      if (!this.failed && now > this.graceUntil && now - this.lastSeen > this.failsafeMs) {
        this.failed = true;
        this.stats.failsafes++;
        this.h.onFailsafe();
      }
    }, 100);
  }
  get inFailsafe(): boolean { return this.failed; }
  /** Traffic after a failsafe does not clear it; the owner decides (operator restore). This only resets the watchdog so it can fire again. */
  acknowledgeFailsafe(): void { this.failed = false; this.lastSeen = this.timers.now(); }

  private reject(r: string): void { this.stats.rejected++; this.h.onReject?.(r); }

  private onMessage(d: unknown): void {
    const m = d as { kind?: string; session?: string; version?: number };
    if (!m || typeof m !== "object") return this.reject("not an object");
    if (m.kind === "cmd") {
      const v = validateControl(d);
      if (!v.ok) return this.reject(v.error);
      if (v.env.session !== this.session) return this.reject("wrong session");
      this.lastSeen = this.timers.now();
      const prior = this.results.get(v.env.id);
      if (prior) {
        this.stats.duplicates++;
        this.port.postMessage({ kind: "ack", session: this.session, id: v.env.id, ...prior } satisfies AckEnvelope);
        return;
      }
      if (v.env.id < this.lastCmdId - 64) return this.reject("stale command");
      const r = this.h.onCommand(v.env);
      this.stats.commands++;
      this.lastCmdId = Math.max(this.lastCmdId, v.env.id);
      this.results.set(v.env.id, r);
      if (this.results.size > 128) this.results.delete(this.results.keys().next().value as number);
      this.port.postMessage({ kind: "ack", session: this.session, id: v.env.id, ok: r.ok, error: r.error } satisfies AckEnvelope);
    } else if (m.kind === "comp") {
      const c = d as { session?: unknown; rev?: unknown; json?: unknown };
      if (c.session !== this.session) return this.reject("wrong session");
      if (typeof c.rev !== "number" || !Number.isInteger(c.rev) || typeof c.json !== "string" || c.json.length > 64 * 1024) return this.reject("bad composition message");
      this.lastSeen = this.timers.now();
      const tm = (c as { t?: unknown }).t;
      const tr = (c as { tr?: { kind?: unknown; ms?: unknown; at?: unknown } }).tr;
      const typed = tr && typeof tr.kind === "string" && typeof tr.ms === "number" && Number.isFinite(tr.ms) && typeof tr.at === "number" && Number.isFinite(tr.at) ? { kind: tr.kind.slice(0, 12), ms: Math.max(0, Math.min(5000, tr.ms)), at: tr.at } : undefined;
      this.h.onComposition?.(c.rev, c.json, typeof tm === "number" && Number.isFinite(tm) ? Math.max(0, Math.min(49999, tm)) : 0, typed);
    } else if (m.kind === "lyr") {
      this.h.onLyrics?.((m as { frame?: unknown }).frame);
    } else if (m.kind === "vt") {
      const c = d as { session?: unknown; v?: unknown; state?: unknown };
      if (c.session !== this.session) return this.reject("wrong session");
      if (c.v !== 1) return this.reject("unsupported clock version");
      this.lastSeen = this.timers.now();
      this.h.onClock?.(c.state);
    } else if (m.kind === "hb") {
      const h = d as Heartbeat;
      if (h.session !== this.session) return this.reject("wrong session");
      this.lastSeen = this.timers.now();
      const t1 = this.timers.now();
      this.port.postMessage({ kind: "hbe", session: this.session, t0: h.t, t1, t2: this.timers.now() } satisfies HeartbeatEcho);
    } else if (m.version !== undefined) {
      const v = validateRenderState(d);
      if (!v.ok) return this.reject(v.error);
      if (v.state.session !== this.session) return this.reject("wrong session");
      this.lastSeen = this.timers.now();
      this.port.postMessage({ kind: "sack", session: this.session, seq: v.state.seq } satisfies StateAck);
      if (v.state.seq <= this.stats.lastSeq) {
        this.stats.dropped++;
        return;
      }
      this.stats.lastSeq = v.state.seq;
      this.stats.received++;
      this.h.onState(v.state);
    } else this.reject("unknown message");
  }

  close(): void {
    this.timers.clearInterval(this.timer);
    this.port.onmessage = null;
    this.port.close?.();
  }
}
