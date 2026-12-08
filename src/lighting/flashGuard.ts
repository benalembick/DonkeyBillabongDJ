/**
 * Final-output rapid-flashing guard (Phase L2 slew + Phase L3 flash counting). Runs on every transmitted universe,
 * after everything else (desk, sound-to-light, effects, scenes, reactive mappings, the Lighting Director, MIDI), so
 * no source can bypass it. Blackout bypasses it (dark immediately). It only touches light-output channels (the
 * intensity mask: dimmers and colour channels the grand master scales).
 *
 *  1. Slew: a full 0 → 255 swing takes at least `fullSwingS` (0.25 s).
 *  2. Flash counting, per channel: a "flash" is a pair of opposite changes, each at least `threshold` of the full
 *     range (peak detector with hysteresis — jitter smaller than the threshold never counts and never hides a big
 *     swing). Repeated PARTIAL changes count too, and colour alternation (red ↔ blue at the same brightness) counts
 *     on each colour channel.
 *  3. Flash counting, per universe: the same on the mean light output of all light channels (threshold
 *     `aggregateThreshold`) — catches many fixtures that are each below the per-channel threshold but flash together.
 *
 * When a channel (or the universe) has reached `maxReversals` direction changes within `windowS`, it may still
 * move in its current direction (at a slower slew) but not reverse by the threshold until the window frees up — so
 * at most (maxReversals / 2) flashes per window: 2.5 per second by default, below the common guidance of 3.
 *
 * This is a best-effort software limiter, not a certified safety function: it can't see light that doesn't go
 * through these channels (fixture built-in programs, strobe channels' own rates, other consoles), and DMX gives
 * no feedback of what a fixture actually emits.
 */
export interface FlashGuardOptions {
  /** Seconds for a full-range swing (slew limit). */
  fullSwingS: number;
  /** Seconds for a full-range swing while a channel is at its flash limit. */
  calmSwingS: number;
  /** Fraction of full range a change must reach to count (per channel). */
  threshold: number;
  /** Fraction of full range the universe's mean light output must swing to count. */
  aggregateThreshold: number;
  /** Direction changes allowed per window (5 = 2.5 flashes). */
  maxReversals: number;
  windowS: number;
}

export const DEFAULT_FLASH_GUARD: FlashGuardOptions = { fullSwingS: 0.25, calmSwingS: 1, threshold: 0.2, aggregateThreshold: 0.1, maxReversals: 5, windowS: 1 };

const SLOTS = 512;
const RING = 8; // ≥ maxReversals + 1

/** Peak detector with hysteresis + bounded ring of reversal times. */
class Detector {
  dir = 0;
  peak = 0;
  times = new Float64Array(RING).fill(-Infinity);
  head = 0;

  count(now: number, windowS: number): number {
    let n = 0;
    for (let k = 0; k < RING; k++) if (now - this.times[k] < windowS) n++;
    return n;
  }

  /** Feed a value; true = a counted reversal happened. */
  feed(v: number, thr: number, now: number): boolean {
    if (this.dir === 0) {
      if (v - this.peak >= thr) {
        this.dir = 1;
        this.peak = v;
      } else if (this.peak - v >= thr) {
        this.dir = -1;
        this.peak = v;
      }
      return false;
    }
    if (this.dir > 0) {
      if (v > this.peak) this.peak = v;
      else if (this.peak - v >= thr) return this.turn(-1, v, now);
    } else {
      if (v < this.peak) this.peak = v;
      else if (v - this.peak >= thr) return this.turn(1, v, now);
    }
    return false;
  }

  private turn(dir: number, v: number, now: number): boolean {
    this.dir = dir;
    this.peak = v;
    this.times[this.head] = now;
    this.head = (this.head + 1) % RING;
    return true;
  }

  /** While limited: the furthest a value may go against the current direction without counting a reversal. */
  bound(thr: number): number {
    return this.dir > 0 ? this.peak - (thr - 1) : this.peak + (thr - 1);
  }

  reset(v: number): void {
    this.dir = 0;
    this.peak = v;
    this.times.fill(-Infinity);
    this.head = 0;
  }
}

interface UniverseState {
  prev: Uint8Array;
  channels: Detector[];
  total: Detector;
  t: number;
  /** Times a frame was limited (diagnostics / tests). */
  limited: number;
}

export class FlashGuard {
  private states = new Map<number, UniverseState>();
  constructor(private readonly o: FlashGuardOptions = DEFAULT_FLASH_GUARD) {}

  /** Start again from this frame (guard off, blackout, first frame). */
  reset(u: number, frame: Uint8Array): void {
    let st = this.states.get(u);
    if (!st) {
      st = { prev: new Uint8Array(SLOTS), channels: Array.from({ length: SLOTS }, () => new Detector()), total: new Detector(), t: 0, limited: 0 };
      this.states.set(u, st);
    }
    st.prev.set(frame.subarray(0, SLOTS));
    for (let i = 0; i < SLOTS; i++) st.channels[i].reset(frame[i] ?? 0);
    st.total.reset(meanOf(frame, null));
  }

  /** Forget every universe (e.g. on arming: the first frame then starts the guard). */
  clear(): void {
    this.states.clear();
  }

  has(u: number): boolean {
    return this.states.has(u);
  }

  limitedCount(u: number): number {
    return this.states.get(u)?.limited ?? 0;
  }

  /** Flashes counted in the current window (channel or the universe total, whichever is higher). */
  flashRate(u: number, channel: number | null = null): number {
    const st = this.states.get(u);
    if (!st) return 0;
    const d = channel === null ? st.total : st.channels[channel];
    return d ? d.count(st.t, this.o.windowS) / 2 / this.o.windowS : 0;
  }

  /** Guard one frame in place. `mask` = light-output channels (null = all). */
  apply(u: number, frame: Uint8Array, mask: ArrayLike<boolean | number> | null, dtS: number): Uint8Array {
    const st = this.states.get(u);
    if (!st) {
      this.reset(u, frame);
      return frame;
    }
    const o = this.o;
    st.t += Math.max(0, dtS);
    const now = st.t;
    const thr = Math.max(1, Math.round(255 * o.threshold));
    const fast = Math.max(1, Math.round((255 * dtS) / o.fullSwingS));
    const calm = Math.max(1, Math.round((255 * dtS) / o.calmSwingS));
    const prev = st.prev;
    let touched = false;
    for (let i = 0; i < SLOTS; i++) {
      if (mask && !mask[i]) continue;
      const det = st.channels[i];
      const limited = det.count(now, o.windowS) >= o.maxReversals;
      const step = limited ? calm : fast;
      let v = frame[i];
      const p = prev[i];
      if (v > p + step) v = p + step;
      else if (v < p - step) v = p - step;
      if (limited && det.dir !== 0) {
        const b = det.bound(thr);
        if (det.dir > 0 && v < b) v = Math.max(0, Math.ceil(b));
        else if (det.dir < 0 && v > b) v = Math.min(255, Math.floor(b));
      }
      if (v !== frame[i]) touched = true;
      frame[i] = v;
      det.feed(v, thr, now);
    }
    // Universe total: scale this frame's change if it would count one reversal too many.
    const total = st.total;
    const athr = Math.max(1, 255 * o.aggregateThreshold);
    if (total.count(now, o.windowS) >= o.maxReversals && total.dir !== 0) {
      const before = meanOf(prev, mask);
      const after = meanOf(frame, mask);
      const b = total.bound(athr);
      const over = total.dir > 0 ? b - after : after - b;
      if (over > 0 && Math.abs(after - before) > 1e-9) {
        // Allowed mean change: up to the bound (never past it).
        const allowed = total.dir > 0 ? Math.max(0, before - b) : Math.max(0, b - before);
        const k = Math.max(0, Math.min(1, allowed / Math.abs(after - before)));
        for (let i = 0; i < SLOTS; i++) {
          if (mask && !mask[i]) continue;
          frame[i] = Math.round(prev[i] + (frame[i] - prev[i]) * k);
        }
        touched = true;
      }
    }
    total.feed(meanOf(frame, mask), athr, now);
    if (touched) st.limited++;
    prev.set(frame.subarray(0, SLOTS));
    return frame;
  }
}

function meanOf(frame: ArrayLike<number>, mask: ArrayLike<boolean | number> | null): number {
  let s = 0;
  let n = 0;
  const len = Math.min(SLOTS, frame.length);
  for (let i = 0; i < len; i++) {
    if (mask && !mask[i]) continue;
    s += frame[i];
    n++;
  }
  return n ? s / n : 0;
}
