/**
 * Phone-side playhead model (R3A). The host is the only authority for playback position; this only SMOOTHS it.
 *
 * Three positions are kept distinct (docs/architecture/REMOTE_PHASE_R3A_IMPLEMENTATION.md §Timing model):
 *   host position            what the host engine reports (the ticks)
 *   remote visual position   host position carried forward on this phone's monotonic clock; what is drawn
 *   remote audio position    host position minus the estimated delay of the Remote Audio stream (optional "listening" view)
 *
 * Between ticks the position advances at the host's playback rate. When a tick arrives the model compares it with what
 * it was drawing: a small difference (clock drift, jitter) is slewed away over TAU, a large one (seek, hot-cue jump, loop
 * wrap, track load, play/pause change) snaps at once. Nothing accumulates, so errors cannot grow without bound.
 * No clock is read inside: callers pass a monotonic time in ms, which keeps this unit-testable.
 */

/** Differences above this are discontinuities (seek, cue jump, loop wrap, load) and snap immediately. */
export const SNAP_SECONDS = 0.25;
/** Smooth corrections decay with this time constant. */
export const TAU_MS = 220;
/** The "listening" shift moves at most this many track-seconds per second, so switching modes never jumps. */
const SHIFT_SLEW = 0.6;
/** Largest one-way latency compensation accepted from the estimate. */
export const MAX_LATENCY_S = 0.3;

export interface HeadStats { ticks: number; corrections: number; snaps: number; errSum: number; errMax: number; errs: number[] }

export class Playhead {
  private pos = 0;
  private playing = false;
  private rate = 1;
  private recv = 0;
  private latency = 0;
  private offset = 0; // residual (seconds) still to be slewed away
  private seen = false;
  private shift = 0;
  private shiftAt = -1;
  private shiftTarget = 0;
  readonly stats: HeadStats = { ticks: 0, corrections: 0, snaps: 0, errSum: 0, errMax: 0, errs: [] };

  /** A host tick for this deck. `recvMs` is the monotonic receive time; `latencyS` the estimated one-way delay (0 if unknown). */
  update(pos: number, playing: boolean, rate: number, recvMs: number, latencyS = 0): void {
    const lat = playing ? Math.max(0, Math.min(MAX_LATENCY_S, latencyS)) : 0;
    const target = pos + lat * rate;
    this.stats.ticks++;
    if (!this.seen) { this.seen = true; this.offset = 0; }
    else {
      const shown = this.base(recvMs);
      const err = shown - target;
      const jump = playing !== this.playing || Math.abs(err) > SNAP_SECONDS;
      if (jump) { this.offset = 0; this.stats.snaps++; }
      else {
        // What was being drawn at this instant continues smoothly; the difference decays.
        this.offset = err;
        this.stats.corrections++;
        const a = Math.abs(err);
        this.stats.errSum += a; if (a > this.stats.errMax) this.stats.errMax = a;
        this.stats.errs.push(a); if (this.stats.errs.length > 120) this.stats.errs.shift();
      }
    }
    this.pos = pos; this.playing = playing; this.rate = rate; this.recv = recvMs; this.latency = lat;
  }

  /** Model position before the listening shift: tick + elapsed time at the host rate + residual correction. */
  private base(nowMs: number): number {
    const dt = Math.max(0, nowMs - this.recv);
    const run = this.playing ? (dt / 1000 + this.latency) * this.rate : 0;
    return this.pos + run + this.offset * Math.exp(-dt / TAU_MS);
  }

  /** The host-synchronised position (no listening shift, and it never disturbs the shift state of the waveform drawing). */
  hostAt(nowMs: number): number { return Math.max(0, this.base(nowMs)); }

  /**
   * Seconds of track time to draw. `audioDelayS` > 0 selects the remote-listening view: the position the phone's own
   * audio is presenting, i.e. the host position minus the estimated stream delay. It is only ever a drawing shift.
   */
  at(nowMs: number, audioDelayS = 0): number {
    const want = this.playing && audioDelayS > 0 ? -audioDelayS * this.rate : 0;
    if (this.shiftAt < 0) { this.shift = want; this.shiftAt = nowMs; }
    this.shiftTarget = want;
    const dt = Math.max(0, (nowMs - this.shiftAt) / 1000); this.shiftAt = nowMs;
    const step = SHIFT_SLEW * dt;
    const diff = this.shiftTarget - this.shift;
    this.shift = Math.abs(diff) <= step ? this.shiftTarget : this.shift + Math.sign(diff) * step;
    return Math.max(0, this.base(nowMs) + this.shift);
  }

  get isPlaying(): boolean { return this.playing; }
  get currentRate(): number { return this.rate; }
  get hasData(): boolean { return this.seen; }
  /** Median / p95 of the recent per-tick visual corrections, in ms: an estimate of how far the drawn playhead drifts between ticks. */
  errorMs(): { median: number | null; p95: number | null; max: number } {
    const e = [...this.stats.errs].sort((a, b) => a - b);
    if (!e.length) return { median: null, p95: null, max: this.stats.errMax * 1000 };
    return { median: e[Math.floor((e.length - 1) / 2)]! * 1000, p95: e[Math.min(e.length - 1, Math.ceil(e.length * 0.95) - 1)]! * 1000, max: this.stats.errMax * 1000 };
  }
  reset(): void { this.seen = false; this.offset = 0; this.shiftAt = -1; this.shift = 0; }
}
