/**
 * VML-5: audio-reactive layer parameters. Pure and deterministic: it reads the SAME `VisualAudioFrame` the visualisers use (no second
 * analysis pipeline) and turns each layer's mappings into parameter adjustments.
 *
 * Semantics per target (`min`/`max` bound the RESULT):
 *   opacity, intensity   absolute value = clamp(base + amount·s·(max−min), min, max)           (0..1)
 *   scale                absolute multiplier = clamp(base + amount·s·(max−min), min, max)
 *   rotation, hue        OFFSET in degrees = clamp(amount·s·(max−min), min, max), added to the base value
 * where s is the smoothed source (0..1) × sensitivity, clamped to 0..1.
 *
 * Safety: opacity and intensity changes are slew-limited to the active safety profile's maxLuminanceSlewPerSec, so a reactive mapping can
 * never produce a faster fade than the profile allows; the composite guard (guard.ts) is a second, independent limit.
 */
import type { VisualAudioFrame } from "../contracts/audioFrame";
import { TARGET_RANGE, type Layer, type ReactSource, type ReactiveMapping } from "./types";

export interface AudioFeatures { bass: number; mid: number; treble: number; level: number; beat: number; live: boolean }
export const NO_AUDIO: AudioFeatures = { bass: 0, mid: 0, treble: 0, level: 0, beat: 0, live: false };

export function featuresOf(f: VisualAudioFrame | null | undefined): AudioFeatures {
  if (!f || f.silent) return NO_AUDIO;
  const q = (x: { v: number | null } | undefined) => { const v = x?.v; return typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0; };
  return { bass: q(f.bass), mid: q(f.mid), treble: q(f.treble), level: q(f.level), beat: q(f.beatPulse), live: true };
}

export interface Resolved { opacity: number; scale: number; rotation: number; hue: number; intensity: number }

export class ReactiveEvaluator {
  private smooth = new Map<string, number>();
  private last = new Map<string, number>();

  reset(): void { this.smooth.clear(); this.last.clear(); }
  /** Forget state of layers that no longer exist (call occasionally; bounded by the layer limit anyway). */
  prune(live: Set<string>): void { for (const k of [...this.smooth.keys()]) if (!live.has(k.split("#")[0])) { this.smooth.delete(k); this.last.delete(k); } }

  private source(a: AudioFeatures, s: ReactSource): number { return s === "bass" ? a.bass : s === "mid" ? a.mid : s === "treble" ? a.treble : s === "level" ? a.level : a.beat; }

  /**
   * @param base  the layer's own values (opacity, scale, intensity)
   * @param dtS   seconds since the previous call (clamped inside)
   * @param slew  max change per second for opacity/intensity (units of 0..1); Infinity disables
   */
  resolve(l: Layer, base: { opacity: number; scale: number; intensity: number }, a: AudioFeatures, dtS: number, slew = Infinity): Resolved {
    const out: Resolved = { opacity: base.opacity, scale: base.scale, rotation: 0, hue: 0, intensity: base.intensity };
    if (!l.reactive.length) return out;
    const dt = Math.max(0, Math.min(0.25, dtS));
    l.reactive.forEach((m: ReactiveMapping, i: number) => {
      const key = `${l.id}#${i}`;
      const raw = Math.max(0, Math.min(1, this.source(a, m.source) * m.sensitivity));
      // one-pole smoothing, frame-rate independent: smoothing 0 = instant, 0.98 ≈ very slow
      const k = m.smoothing <= 0 ? 1 : 1 - Math.pow(m.smoothing, dt * 30);
      const prev = this.smooth.get(key) ?? raw;
      const s = prev + (raw - prev) * k;
      this.smooth.set(key, s);
      const span = m.max - m.min;
      const add = m.amount * s * span;
      const lim = TARGET_RANGE[m.target];
      const bound = (v: number) => Math.max(Math.max(lim.lo, m.min), Math.min(Math.min(lim.hi, m.max), v));
      switch (m.target) {
        case "opacity": case "intensity": {
          const field = m.target;
          let v = bound(base[field] + add);
          const prevV = this.last.get(key);
          if (prevV !== undefined && Number.isFinite(slew)) { const step = slew * dt; v = Math.max(prevV - step, Math.min(prevV + step, v)); }
          this.last.set(key, v);
          out[field] = v;
          break;
        }
        case "scale": out.scale = bound(base.scale + add); break;
        case "rotation": out.rotation += bound(add); break;
        case "hue": out.hue += bound(add); break;
      }
    });
    return out;
  }
}
