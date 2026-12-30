/**
 * Creative Studio WP1: the authoritative visual transport.
 *
 * ONE `VisualClock` per program output lives in the operator's main window. Everything that moves over time (slideshow position, video position,
 * layer animation, show timeline) is a pure function of `(document, clock position, per-layer anchors)`, so the operator preview, the audience
 * window and the detached Mini DJ preview cannot disagree except by message-delivery latency, which the follower measures.
 *
 * The Next preview owns a SEPARATE `VisualClock`, so scrubbing or playing it can never move Program.
 * This module has no DOM and no timers; callers supply the monotonic time.
 *
 * Versioned message (`kind:"vt"`, v1): { run, rate, pos, ts, on, bpm, bt, anchors }.
 */
export const VT_VERSION = 1;
export const MAX_ANCHORS = 32;
export const MAX_POS_MS = 24 * 3600 * 1000;
/** Follower: differences below this are slewed, above it the follower hard-sets (bounded drift correction). */
export const SLEW_BELOW_MS = 40;
/** A follower that has heard nothing for this long reports "stale" but keeps free-running (graceful degradation). */
export const STALE_AFTER_MS = 2000;

/** Where a layer's own timeline starts: `at` = clock ms, `idx` = slide index, `tIn` = ms into the slide / the media. */
export interface LayerAnchor { at: number; idx: number; tIn: number }
export interface ClockState {
  v: typeof VT_VERSION;
  seq: number;
  run: boolean;
  rate: number;
  /** Position (ms) at the owner's monotonic time `ts`. */
  pos: number;
  /** Free-running time (ms): never paused or scaled. Transitions use it so a paused show can never leave a half-faded picture. */
  mono: number;
  ts: number;
  /** Position at which the current composition went on air (default anchor for every layer). */
  on: number;
  /** Tempo in BPM for beat-based animation (0 = none / free running) and the clock position of beat 0. */
  bpm: number;
  bt: number;
  anchors: Record<string, LayerAnchor>;
}
/** What a renderer reads each frame (no timestamps; already extrapolated to "now"). */
export interface ClockView { mono: number; pos: number; run: boolean; rate: number; on: number; bpm: number; bt: number; anchors: Record<string, LayerAnchor> }

/** Wall-clock origin of this window's monotonic clock; windows on one machine share the wall clock, so `origin + now` compares across them. */
const perfOrigin = (): number => (typeof performance !== "undefined" && typeof performance.timeOrigin === "number" ? performance.timeOrigin : 0);
const fin = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
const ID_OK = /^[A-Za-z0-9._:~#-]{1,72}$/;

export function sanitiseAnchor(a: unknown): LayerAnchor | null {
  if (!a || typeof a !== "object") return null; const o = a as Record<string, unknown>;
  if (!fin(o.at) || !fin(o.idx) || !fin(o.tIn)) return null;
  return { at: clamp(o.at, -MAX_POS_MS, MAX_POS_MS), idx: clamp(Math.round(o.idx), 0, 999), tIn: clamp(o.tIn, 0, MAX_POS_MS) };
}
/** Untrusted input (the audience receives it over a message port). */
export function validateClock(x: unknown): ClockState | null {
  if (!x || typeof x !== "object") return null; const o = x as Record<string, unknown>;
  if (o.v !== VT_VERSION || !fin(o.seq) || typeof o.run !== "boolean" || !fin(o.rate) || !fin(o.pos) || !fin(o.ts) || !fin(o.on)) return null;
  const anchors: Record<string, LayerAnchor> = {};
  if (o.anchors && typeof o.anchors === "object") { let n = 0; for (const [k, v] of Object.entries(o.anchors as Record<string, unknown>)) { if (n >= MAX_ANCHORS) break; if (!ID_OK.test(k)) continue; const a = sanitiseAnchor(v); if (a) { anchors[k] = a; n++; } } }
  return { v: VT_VERSION, seq: Math.round(o.seq), mono: fin(o.mono) ? clamp(o.mono, 0, 1e12) : clamp(o.pos, 0, MAX_POS_MS), run: o.run, rate: clamp(o.rate, 0.25, 4), pos: clamp(o.pos, 0, MAX_POS_MS), ts: o.ts, on: clamp(o.on, -MAX_POS_MS, MAX_POS_MS), bpm: fin(o.bpm) ? clamp(o.bpm, 0, 300) : 0, bt: fin(o.bt) ? clamp(o.bt, -MAX_POS_MS, MAX_POS_MS) : 0, anchors };
}

export class VisualClock {
  private run = false; private rate = 1; private base = 0; private baseTs = 0; private on = 0; private seq = 0;
  private bpm = 0; private bt = 0;
  private anchors: Record<string, LayerAnchor> = {};
  private t0: number;
  constructor(private nowFn: () => number = () => performance.now(), private origin: number = perfOrigin()) { this.baseTs = nowFn(); this.t0 = this.baseTs; }
  mono(): number { return this.nowFn() - this.t0; }

  pos(): number { return this.run ? this.base + (this.nowFn() - this.baseTs) * this.rate : this.base; }
  private rebase(): void { this.base = clamp(this.pos(), 0, MAX_POS_MS); this.baseTs = this.nowFn(); this.seq++; }
  get running(): boolean { return this.run; }
  get speed(): number { return this.rate; }
  get changeSeq(): number { return this.seq; }
  play(): void { if (this.run) return; this.rebase(); this.run = true; this.seq++; }
  pause(): void { if (!this.run) return; this.rebase(); this.run = false; this.seq++; }
  stop(): void { this.run = false; this.base = 0; this.baseTs = this.nowFn(); this.on = 0; this.anchors = {}; this.seq++; }
  /** Jump (also used by scrubbing); layer anchors keep their meaning because they are expressed in clock positions. */
  seek(ms: number): void { this.base = clamp(ms, 0, MAX_POS_MS); this.baseTs = this.nowFn(); this.seq++; }
  restart(): void { this.base = 0; this.baseTs = this.nowFn(); this.on = 0; this.anchors = {}; this.seq++; }
  setRate(r: number): void { this.rebase(); this.rate = clamp(fin(r) ? r : 1, 0.25, 4); }
  /** A composition went on air: it starts now, with fresh per-layer timelines. */
  activate(): void { this.on = this.pos(); this.anchors = {}; this.seq++; }
  anchor(id: string, a: Partial<LayerAnchor> = {}): void {
    if (!ID_OK.test(id)) return;
    if (!(id in this.anchors) && Object.keys(this.anchors).length >= MAX_ANCHORS) { const first = Object.keys(this.anchors)[0]; delete this.anchors[first]; }
    this.anchors[id] = { at: a.at ?? this.pos(), idx: a.idx ?? 0, tIn: a.tIn ?? 0 }; this.seq++;
  }
  dropAnchor(id: string): void { if (id in this.anchors) { delete this.anchors[id]; this.seq++; } }
  /** Prune anchors for layers that no longer exist. */
  keepOnly(ids: Set<string>): void { let ch = false; for (const k of Object.keys(this.anchors)) if (!ids.has(k)) { delete this.anchors[k]; ch = true; } if (ch) this.seq++; }
  anchorOf(id: string): LayerAnchor | undefined { return this.anchors[id]; }
  /** Tempo for beat-based timing; `beatZero` is the clock position of a beat boundary. bpm 0 = free-running. */
  setTempo(bpm: number, beatZeroMs?: number): void { const b = clamp(fin(bpm) ? bpm : 0, 0, 300); if (b === this.bpm && beatZeroMs === undefined) return; this.bpm = b; if (beatZeroMs !== undefined) this.bt = beatZeroMs; this.seq++; }
  get tempo(): { bpm: number; bt: number } { return { bpm: this.bpm, bt: this.bt }; }

  view(): ClockView { return { mono: this.mono(), pos: this.pos(), run: this.run, rate: this.rate, on: this.on, bpm: this.bpm, bt: this.bt, anchors: this.anchors }; }
  state(): ClockState { const ts = this.nowFn(); return { v: VT_VERSION, seq: this.seq, mono: ts - this.t0, run: this.run, rate: this.rate, pos: this.run ? this.base + (ts - this.baseTs) * this.rate : this.base, ts: this.origin + ts, on: this.on, bpm: this.bpm, bt: this.bt, anchors: { ...this.anchors } }; }
}

export interface FollowerStats { /** Measured delivery latency of the last update (same-machine wall clock; 0 when not comparable). */ latencyMs: number; applied: number; hardSets: number; slews: number; lastDriftMs: number; maxDriftMs: number; stale: boolean; sinceMs: number }
/** Receiving side (audience window, detached preview). Extrapolates with its own monotonic clock and corrects towards each update. */
export class ClockFollower {
  private s: ClockState | null = null; private base = 0; private baseTs = 0; private monoBase = 0; private lastAt = -Infinity; private lastSeq = -1;
  private st: FollowerStats = { latencyMs: 0, applied: 0, hardSets: 0, slews: 0, lastDriftMs: 0, maxDriftMs: 0, stale: true, sinceMs: 0 };
  constructor(private nowFn: () => number = () => performance.now(), private origin: number = perfOrigin()) {}
  /** Returns false when the update was ignored (invalid or older than one already applied). */
  apply(x: unknown): boolean {
    const s = validateClock(x); if (!s) return false;
    { const lat = this.origin + this.nowFn() - s.ts; const ok = Number.isFinite(lat) && lat >= -5 && lat < 250; this.st.latencyMs = ok ? Math.max(0, lat) : 0; if (ok && s.run) s.pos += Math.max(0, lat) * s.rate; }
    if (this.s && s.seq < this.lastSeq && this.lastSeq - s.seq < 1000) return false;
    const now = this.nowFn(); const had = !!this.s; const est = this.pos();
    const structural = !had || s.run !== this.s!.run || s.rate !== this.s!.rate;
    const drift = had ? est - s.pos : 0;
    { const target = s.mono - now; this.monoBase = had && Math.abs(target - this.monoBase) < 250 ? this.monoBase + (target - this.monoBase) * 0.2 : target; }   // owner mono time vs this window's clock, smoothed
    this.st.lastDriftMs = drift; this.st.maxDriftMs = Math.max(this.st.maxDriftMs, Math.abs(drift));
    if (!had || structural || !s.run || Math.abs(drift) > SLEW_BELOW_MS) { this.base = s.pos; this.baseTs = now; this.st.hardSets++; }
    else { this.base = est - drift * 0.35; this.baseTs = now; this.st.slews++; }   // bounded correction: close 35 % of the gap per update
    this.s = s; this.lastSeq = s.seq; this.lastAt = now; this.st.applied++; return true;
  }
  pos(): number { if (!this.s) return 0; return this.s.run ? this.base + (this.nowFn() - this.baseTs) * this.s.rate : this.base; }
  view(): ClockView | null { if (!this.s) return null; return { mono: this.nowFn() + this.monoBase, pos: this.pos(), run: this.s.run, rate: this.s.rate, on: this.s.on, bpm: this.s.bpm, bt: this.s.bt, anchors: this.s.anchors }; }
  stats(): FollowerStats { const since = this.nowFn() - this.lastAt; return { ...this.st, sinceMs: Number.isFinite(since) ? Math.round(since) : -1, stale: since > STALE_AFTER_MS }; }
  reset(): void { this.s = null; this.lastSeq = -1; this.lastAt = -Infinity; }
}

/** Beat position (fractional beats, can be negative before beat 0) at clock position `pos`; null when free-running. */
export function beatsAt(v: Pick<ClockView, "bpm" | "bt">, pos: number): number | null { return v.bpm > 0 ? ((pos - v.bt) * v.bpm) / 60000 : null; }
