/**
 * Lighting timing diagnostics (Phase L5A §10, extended by L5E calibration §46).
 *
 * Shared, bounded instrumentation of the EXISTING paths — no new timers, no second clock:
 *   musical event / requested action ─► scheduled boundary (ActionScheduler) ─► logical execution
 *     ─► next 40 Hz lighting frame ─► output submission (Art-Net / sACN bridge, USB DMX) ─► driver completion
 *
 * What each stage measures (and what it can't):
 *   • scheduler delay      — executedAt − the boundary time the scheduler expected (its last dueInMs estimate);
 *   • tick quantisation    — the next lighting frame − logical execution (0 … one tick, nominally ≤ 25 ms);
 *   • main-thread delay    — frame computation time inside the tick, and tick intervals beyond nominal;
 *   • output submission    — the time from the tick start to handing frames to the output adapters;
 *   • driver completion    — NOT reported by the current adapters (Art-Net / sACN go to the desktop bridge by IPC,
 *                            USB DMX writes are fire-and-forget), so it is shown as "not measured";
 *   • physical fixture response — never measured in software. It needs external equipment (light sensor or
 *                            camera with audio); see docs/testing/launchpad-hardware-test-checklist.md §N.
 *
 * The 40 Hz output has a nominal 25 ms frame interval. That is NOT a guarantee of an end-to-end delay below 25 ms:
 * the stages above add up, and the network / USB path and the fixture itself add more.
 *
 * Everything is kept in fixed-size rings (no unbounded history). Diagnostics are passive: they never change timing.
 */

export const NOMINAL_TICK_MS = 25;
const RING = 512;
const ACTION_RING = 128;

export interface ActionTiming {
  key: string;
  label: string;
  requestedAt: number;
  /** When the scheduler expected the boundary (ms, performance.now), or null for immediate actions. */
  dueAt: number | null;
  executedAt: number | null;
  /** First lighting frame after execution (ms). */
  frameAt: number | null;
  status: string;
}

export interface Stat {
  n: number;
  mean: number | null;
  p95: number | null;
  max: number | null;
}

export interface TimingReport {
  ticks: number;
  /** Tick interval statistics (ms). */
  interval: Stat;
  /** Standard deviation of the tick interval (ms) — "jitter". */
  jitterMs: number | null;
  /** Ticks later than 1.5 × nominal (a whole frame was skipped). */
  missedFrames: number;
  /** Ticks later than nominal + 5 ms (but not missed). */
  delayedFrames: number;
  /** Time to compute the frame and hand it to the outputs (ms). */
  compute: Stat;
  /** Tick start → output submission (ms), only while output is armed. */
  submit: Stat;
  /** Scheduled lighting actions: executed − expected boundary (ms, + = late). */
  schedulerDelay: Stat;
  /** Logical execution → next lighting frame (ms). */
  tickQuantisation: Stat;
  /** Requested → first frame, for immediate actions (ms). */
  immediateLatency: Stat;
  /** Driver completion isn't reported by the adapters. */
  driverCompletion: "not measured";
  physicalResponse: "not measured";
  recentActions: readonly ActionTiming[];
  since: number | null;
}

function stat(values: readonly number[]): Stat {
  const v = values.filter((x) => Number.isFinite(x));
  if (!v.length) return { n: 0, mean: null, p95: null, max: null };
  const s = [...v].sort((a, b) => a - b);
  return { n: v.length, mean: v.reduce((a, b) => a + b, 0) / v.length, p95: s[Math.min(s.length - 1, Math.floor(s.length * 0.95))], max: s[s.length - 1] };
}

/** Fixed-size numeric ring. */
class Ring {
  private buf: Float64Array;
  private at = 0;
  private n = 0;
  constructor(size: number) {
    this.buf = new Float64Array(size);
  }
  push(v: number): void {
    this.buf[this.at] = v;
    this.at = (this.at + 1) % this.buf.length;
    this.n = Math.min(this.buf.length, this.n + 1);
  }
  values(): number[] {
    const out: number[] = [];
    for (let i = 0; i < this.n; i++) out.push(this.buf[(this.at - this.n + i + this.buf.length) % this.buf.length]);
    return out;
  }
  clear(): void {
    this.at = this.n = 0;
  }
}

/** The scheduler's view of an action (a subset of ScheduledAction). */
export interface ObservedAction {
  id: number;
  type: string;
  key: string;
  label: string;
  status: string;
  requestedAt: number;
  executedAt: number | null;
  dueInMs: number | null;
}

export class LightingTimingDiagnostics {
  private intervals = new Ring(RING);
  private compute = new Ring(RING);
  private submit = new Ring(RING);
  private schedDelay = new Ring(ACTION_RING);
  private quant = new Ring(ACTION_RING);
  private immediate = new Ring(ACTION_RING);
  private ticks = 0;
  private lastTick: number | null = null;
  private tickStart = 0;
  private since: number | null = null;
  private missed = 0;
  private delayed = 0;
  /** Scheduled actions still waiting (id → expected time), bounded. */
  private due = new Map<number, number>();
  /** Executed actions waiting for their first frame. */
  private awaitingFrame: ActionTiming[] = [];
  private actions: ActionTiming[] = [];
  private version = 0;

  constructor(private now: () => number = () => performance.now()) {}

  getVersion(): number {
    return this.version;
  }

  /** Called at the start of each 40 Hz lighting tick. */
  beginTick(at = this.now()): void {
    this.ticks++;
    if (this.since === null) this.since = at;
    if (this.lastTick !== null) {
      const d = at - this.lastTick;
      this.intervals.push(d);
      if (d > NOMINAL_TICK_MS * 1.5) this.missed++;
      else if (d > NOMINAL_TICK_MS + 5) this.delayed++;
    }
    this.lastTick = at;
    this.tickStart = at;
    // Actions executed since the last tick become visible in this frame.
    if (this.awaitingFrame.length) {
      for (const a of this.awaitingFrame) {
        a.frameAt = at;
        if (a.executedAt !== null) this.quant.push(at - a.executedAt);
        if (a.dueAt === null) this.immediate.push(at - a.requestedAt);
      }
      this.awaitingFrame = [];
      this.version++;
    }
  }

  /** Called after the frame was computed and handed to the outputs (`submitted` = any output written). */
  endTick(submitted: boolean, at = this.now()): void {
    this.compute.push(at - this.tickStart);
    if (submitted) this.submit.push(at - this.tickStart);
  }

  /** An immediate lighting action (not through the scheduler): requested and executed now. */
  immediateAction(key: string, label: string, at = this.now()): void {
    const a: ActionTiming = { key, label, requestedAt: at, dueAt: null, executedAt: at, frameAt: null, status: "completed" };
    this.remember(a);
    this.awaitingFrame.push(a);
  }

  /** Feed the shared scheduler's "action" events (lighting actions only are kept). */
  observe(a: ObservedAction, at = this.now()): void {
    if (a.type !== "lighting") return;
    if (a.status === "queued") {
      if (a.dueInMs !== null) this.due.set(a.id, at + a.dueInMs);
      if (this.due.size > ACTION_RING) this.due.delete(this.due.keys().next().value as number);
      return;
    }
    const dueAt = this.due.get(a.id) ?? null;
    this.due.delete(a.id);
    const t: ActionTiming = { key: a.key, label: a.label, requestedAt: a.requestedAt, dueAt, executedAt: a.executedAt, frameAt: null, status: a.status };
    if (a.status === "completed" && a.executedAt !== null) {
      if (dueAt !== null) this.schedDelay.push(a.executedAt - dueAt);
      this.awaitingFrame.push(t);
    }
    this.remember(t);
  }

  private remember(a: ActionTiming): void {
    this.actions = [a, ...this.actions].slice(0, 32);
    this.version++;
  }

  report(): TimingReport {
    const iv = this.intervals.values();
    const m = iv.length ? iv.reduce((a, b) => a + b, 0) / iv.length : null;
    const jitter = m === null ? null : Math.sqrt(iv.reduce((a, b) => a + (b - m) * (b - m), 0) / iv.length);
    return {
      ticks: this.ticks,
      interval: stat(iv),
      jitterMs: jitter,
      missedFrames: this.missed,
      delayedFrames: this.delayed,
      compute: stat(this.compute.values()),
      submit: stat(this.submit.values()),
      schedulerDelay: stat(this.schedDelay.values()),
      tickQuantisation: stat(this.quant.values()),
      immediateLatency: stat(this.immediate.values()),
      driverCompletion: "not measured",
      physicalResponse: "not measured",
      recentActions: this.actions,
      since: this.since,
    };
  }

  reset(): void {
    for (const r of [this.intervals, this.compute, this.submit, this.schedDelay, this.quant, this.immediate]) r.clear();
    this.ticks = this.missed = this.delayed = 0;
    this.lastTick = null;
    this.since = null;
    this.due.clear();
    this.awaitingFrame = [];
    this.actions = [];
    this.version++;
  }
}
