/**
 * VML: composite safety guard. Layers that are each individually acceptable can add up to an unsafe picture (a bright video under a flashing
 * visualiser, additive blends, a looped strobe clip). The guard therefore judges the FINAL composite, not the layers.
 *
 * Input: the mean relative luminance (0..1) of each sampled composite frame (the host downsamples to a tiny grid; the guard only sees one number
 * per frame). Output: a gain 0..1 the host applies to the whole picture (a black veil of alpha 1−gain). It enforces, using the RenderState's
 * resolved safety limits (the active profile's values, never looser than the global caps):
 *   1. mean luminance cap            (maxMeanLuminance)
 *   2. upward luminance slew limit   (maxLuminanceSlewPerSec) — a frame cannot get brighter faster than this, so a hard cut to a bright clip
 *      becomes a short fade-in instead of a flash
 *   3. flash rate                    (maxFlashesPerSecond / minFlashSpacingMs) — opposing changes ≥ FLASH_STEP counted over a 1 s window; when
 *      exceeded the picture is "held" (peaks are flattened toward a slow average) until it calms down
 * The guard only ever LOWERS brightness (gain ≤ 1); it never adds light and never un-blacks a blackout. Its gain is smoothed on release, not on
 * attack, so protection engages immediately. Limits of this method (documented): it measures global luminance, so a small bright strobing region
 * that barely moves the mean is not caught here; the per-visualiser protection grid still guards the visualiser itself.
 */
export interface GuardLimits {
  maxMeanLuminance: number;
  maxLuminanceSlewPerSec: number;
  maxFlashesPerSecond: number;
  minFlashSpacingMs: number;
}
/** Relative-luminance step counted as a flash edge (WCAG/ITU use 10 % of the maximum relative luminance). */
export const FLASH_STEP = 0.1;
export const FALLBACK_LIMITS: GuardLimits = { maxMeanLuminance: 0.45, maxLuminanceSlewPerSec: 1.5, maxFlashesPerSecond: 1, minFlashSpacingMs: 800 };

export interface GuardStatus { gain: number; limited: "none" | "brightness" | "slew" | "flash"; flashesPerSec: number; meanOut: number; holdMs: number }

export interface GuardOptions {
  /** Relative change counted as a flash edge (0.1 for luminance; 0.2 for the saturated-red signal). */
  flashStep?: number;
  /** false: no mean-luminance cap (used by the regional guards, which only judge flashing and ramps). */
  capMean?: boolean;
  /** Multiplier on the allowed upward slew (regional windows tolerate more local change than the whole picture). */
  slewScale?: number;
}

export class CompositeGuard {
  private hist: { t: number; y: number }[] = [];   // recent input values: the low envelope is what a held (flattened) picture is clamped to
  constructor(private o: GuardOptions = {}) {}
  private outY = 0;               // post-gain luminance last frame
  private lastT: number | null = null;
  private edges: { t: number; dir: 1 | -1 }[] = [];
  private lastExtreme = 0; private lastDir: 0 | 1 | -1 = 0;
  private holdUntil = 0;
  private slow = 0;               // slow average used while holding
  private gain = 1;
  status: GuardStatus = { gain: 1, limited: "none", flashesPerSec: 0, meanOut: 0, holdMs: 0 };

  reset(): void { this.hist = []; this.outY = 0; this.lastT = null; this.edges = []; this.lastDir = 0; this.holdUntil = 0; this.slow = 0; this.gain = 1; this.status = { gain: 1, limited: "none", flashesPerSec: 0, meanOut: 0, holdMs: 0 }; }

  /** @param y mean luminance of the composite BEFORE the guard (0..1); @param nowMs monotonic ms */
  step(y: number, nowMs: number, lim: GuardLimits): GuardStatus {
    const Y = Number.isFinite(y) ? Math.max(0, Math.min(1, y)) : 1;   // unreadable → assume bright (fail safe)
    const dt = this.lastT === null ? 0.05 : Math.max(0.001, Math.min(0.5, (nowMs - this.lastT) / 1000));
    this.lastT = nowMs;
    let limited: GuardStatus["limited"] = "none";
    let target = Y;
    // 1. mean luminance cap
    if (this.o.capMean !== false && target > lim.maxMeanLuminance) { target = lim.maxMeanLuminance; limited = "brightness"; }
    const step = this.o.flashStep ?? FLASH_STEP;
    this.hist.push({ t: nowMs, y: target }); while (this.hist.length > 1 && nowMs - this.hist[0].t > 1500) this.hist.shift();
    // 3. flash accounting on the (already capped) target signal
    // (Earlier revision compared against `target` itself while no direction was set, so no edge was ever detected; the reference is always the last extreme.)
    const delta = target - this.lastExtreme;
    if (Math.abs(delta) >= step) {
      const dir: 1 | -1 = delta > 0 ? 1 : -1;
      if (dir !== this.lastDir) { this.edges.push({ t: nowMs, dir }); this.lastDir = dir; }
      this.lastExtreme = target;
    } else if (this.lastDir === 0) { this.lastExtreme = target; this.lastDir = 0; }
    else if ((this.lastDir === 1 && target > this.lastExtreme) || (this.lastDir === -1 && target < this.lastExtreme)) this.lastExtreme = target;
    this.edges = this.edges.filter((e) => nowMs - e.t <= 1000);
    // a flash = an opposing pair, i.e. two edges; also enforce the minimum spacing between leading (rising) edges
    const rises = this.edges.filter((e) => e.dir === 1);
    const pairs = Math.floor(this.edges.length / 2);
    const spacingBad = rises.length >= 2 && rises[rises.length - 1].t - rises[rises.length - 2].t < lim.minFlashSpacingMs;
    const flashes = Math.max(pairs, rises.length);
    if (flashes > lim.maxFlashesPerSecond || spacingBad) this.holdUntil = nowMs + 1500;
    this.slow += (target - this.slow) * Math.min(1, dt / 0.6);
    const holding = nowMs < this.holdUntil;
    // Held: flatten peaks down to the recent LOW level (plus a margin below the flash step). Clamping to the average would leave a swing of
    // (average − low) ≥ the flash step; clamping to the low envelope leaves less than one flash step, so the flashing actually stops.
    if (holding) { let lo = 1; for (const h of this.hist) lo = Math.min(lo, h.y); target = Math.min(target, lo + 0.8 * step, Math.max(this.slow, 0)); limited = "flash"; }
    // 2. upward slew limit on the post-gain luminance
    const maxUp = lim.maxLuminanceSlewPerSec * (this.o.slewScale ?? 1) * dt;
    let out = target;
    if (out > this.outY + maxUp) { out = this.outY + maxUp; if (limited === "none") limited = "slew"; }
    out = Math.min(out, Y);   // never brighter than the input
    this.outY = out;
    // gain: immediate attack, ~0.25 s release
    const want = Y > 1e-4 ? Math.min(1, out / Y) : 1;
    this.gain = want < this.gain ? want : Math.min(want, this.gain + dt / 0.25);
    if (this.gain > 0.999) { this.gain = 1; if (limited === "slew") limited = "none"; }
    this.status = { gain: this.gain, limited: this.gain < 1 ? (limited === "none" ? "slew" : limited) : "none", flashesPerSec: flashes, meanOut: out, holdMs: Math.max(0, this.holdUntil - nowMs) };
    return this.status;
  }
}

/** Mean relative luminance (Rec.709 weights on sRGB-encoded values, a deliberate simple proxy) of RGBA pixels. */
export function meanLuminance(rgba: ArrayLike<number>): number {
  const n = Math.floor(rgba.length / 4); if (!n) return 0;
  let s = 0;
  for (let i = 0; i < n; i++) { const o = i * 4; s += (0.2126 * rgba[o] + 0.7152 * rgba[o + 1] + 0.0722 * rgba[o + 2]) / 255; }
  return s / n;
}
