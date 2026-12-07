/**
 * Level meters for pad columns (Phase 2C Audio Meter Bridge). Reads the levels the audio engine already
 * measures (AnalyserNode peaks: deck channels post-fader, master before the clip guard, studio returns,
 * Vocal Studio's mic meter) — no second analysis pipeline.
 *
 * Scale: dBFS. Eight segments, bottom to top. The top three are fixed so their meaning never changes:
 *   −6 dBFS and −3 dBFS light amber ("getting hot"), and the top segment lights red ONLY when a sample
 *   reached 0 dBFS (full scale: the signal would clip — on the master, the clip guard is limiting it).
 *   The lower five spread evenly from the floor (sensitivity: −60/−48/−36 dBFS) up to −12 dBFS, in green.
 * Ballistics: instant attack; release (decay) at a set dB/s; a peak-hold marker for `holdMs`; a clip latch
 * for `clipHoldMs` (or until reset). Reading a meter never changes audio.
 */

export interface MeterSettings {
  /** Bottom of the scale (dBFS): −60 sensitive, −48 standard, −36 coarse. */
  floorDb: -60 | -48 | -36;
  /** Release speed in dB per second. */
  decayDbPerS: number;
  /** Peak-hold time (ms); 0 = no peak hold. */
  holdMs: number;
  /** How long a clip stays lit (ms). */
  clipHoldMs: number;
}

export const DEFAULT_METER_SETTINGS: MeterSettings = { floorDb: -48, decayDbPerS: 24, holdMs: 1500, clipHoldMs: 2000 };
export const METER_SEGMENTS = 8;
/** A sample at or above this (linear) is full scale: clipping. */
export const CLIP_LINEAR = 1;

export type SegmentColour = "green" | "amber" | "red";

/** Segment thresholds (dBFS), bottom → top. */
export function meterThresholds(floorDb: number): number[] {
  const low = Array.from({ length: 5 }, (_, i) => floorDb + ((-12 - floorDb) * i) / 4);
  return [...low, -6, -3, 0];
}

export const segmentColour = (seg: number): SegmentColour => (seg >= 7 ? "red" : seg >= 5 ? "amber" : "green");

export const toDb = (linear: number): number => (linear > 0 ? 20 * Math.log10(linear) : -Infinity);

export interface MeterReading {
  /** Displayed level (dBFS, with release). */
  db: number;
  /** Held peak (dBFS). */
  peakDb: number;
  /** A sample reached full scale within clipHoldMs. */
  clip: boolean;
  /** Segments lit by the level (0..8; the top one only when clipping). */
  lit: number;
  /** Segment of the held peak (−1: none). */
  peakSeg: number;
}

interface MeterTrack {
  db: number;
  at: number;
  peakDb: number;
  peakAt: number;
  clipAt: number;
}

export class MeterBank {
  private tracks = new Map<string, MeterTrack>();
  private cache = new Map<string, { at: number; r: MeterReading }>();
  settings: MeterSettings;

  constructor(private readonly read: (id: string) => number | null, settings: Partial<MeterSettings> = {}, private readonly now: () => number = () => performance.now()) {
    this.settings = { ...DEFAULT_METER_SETTINGS, ...settings };
  }

  /** Current reading for a channel (sampled at most once per millisecond), or null without a meter. */
  reading(id: string): MeterReading | null {
    const t = this.now();
    const c = this.cache.get(id);
    if (c && t - c.at < 1) return c.r;
    const linear = this.read(id);
    if (linear === null) {
      this.cache.delete(id);
      return null;
    }
    const r = this.update(id, linear, t);
    this.cache.set(id, { at: t, r });
    return r;
  }

  /** Feed one level sample (exposed for tests and offline use). */
  update(id: string, linear: number, t: number): MeterReading {
    const s = this.settings;
    const inDb = toDb(Math.abs(linear));
    let m = this.tracks.get(id);
    if (!m) {
      m = { db: -Infinity, at: t, peakDb: -Infinity, peakAt: t, clipAt: -Infinity };
      this.tracks.set(id, m);
    }
    const dt = Math.max(0, (t - m.at) / 1000);
    const released = m.db - s.decayDbPerS * dt;
    m.db = Math.max(inDb, released < s.floorDb - 1 ? -Infinity : released);
    m.at = t;
    if (inDb >= m.peakDb || t - m.peakAt > s.holdMs) {
      m.peakDb = inDb >= m.peakDb ? inDb : m.db;
      m.peakAt = t;
    }
    if (Math.abs(linear) >= CLIP_LINEAR) m.clipAt = t;
    const clip = t - m.clipAt <= s.clipHoldMs;
    const thr = meterThresholds(s.floorDb);
    let lit = 0;
    for (let i = 0; i < 7; i++) if (m.db >= thr[i]) lit = i + 1;
    if (clip) lit = METER_SEGMENTS;
    let peakSeg = -1;
    if (s.holdMs > 0) for (let i = 0; i < 7; i++) if (m.peakDb >= thr[i]) peakSeg = i;
    return { db: m.db, peakDb: m.peakDb, clip, lit, peakSeg };
  }

  /** Clear peak holds and clip latches (one channel or all). Never touches audio. */
  resetPeaks(id?: string): void {
    for (const [k, m] of this.tracks) {
      if (id && k !== id) continue;
      m.peakDb = -Infinity;
      m.clipAt = -Infinity;
    }
    this.cache.clear();
  }
}
