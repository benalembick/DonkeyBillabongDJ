/**
 * VML: regional composite safety. The whole-picture guard (guard.ts) judges the mean luminance of the final picture, so a bright region that
 * flashes while the rest stays steady barely moves the mean. This module judges the FINAL composite per region and per signal:
 *
 *   - the picture is sampled on a COLS×ROWS grid; every WIN_C×WIN_R window (≈ 8 % of the screen, stride half a window, so windows overlap) has
 *     its own luminance signal and its own flash/slew guard (flash = opposing relative-luminance change ≥ 0.1, rate and spacing from the active
 *     safety profile; the same definitions the app's visual assessment uses, applied to the composite);
 *   - a separate "saturated red" signal per window (change ≥ 0.2), because transitions to/from saturated red count as flashes;
 *   - the whole picture (1 window) is judged too, so large-area flashes are caught by the strictest view.
 *
 * Windows are deliberately smaller than the ≈ 25 % of a 10° field the general-flash definition uses, so this is more conservative than that
 * definition: it will intervene earlier. The response is a single gain (min over all windows) that flattens the offending peaks toward the
 * recent low level; it only ever lowers brightness. Two window scales are used (coarse and fine). LIMITS (documented, not hidden): the sample is 64×36 so a region smaller than ~1/36 of the
 * screen height is averaged away, and one smaller than a fine window is diluted; fine spatial patterns (stripes/checks) are not assessed; the response dims the whole picture, not just the
 * region; this is an automated, conservative safeguard, not a compliance certification.
 */
import { CompositeGuard, FALLBACK_LIMITS, type GuardLimits, type GuardStatus } from "./guard";

export const GRID_COLS = 64, GRID_ROWS = 36;
/** Two spatial scales: coarse windows (≈ 25 % × 33 % of the picture) and fine windows (≈ 12.5 % × 17 %) so a smaller flashing region is not averaged away. */
export const SCALES = [{ w: 16, h: 12, sc: 8, sr: 6, name: "coarse", slew: 4 }, { w: 8, h: 6, sc: 4, sr: 3, name: "fine", slew: 24 }] as const;   // the fine scale judges FLASHES only (a small logo popping in is not a hazard)
export const RED_STEP = 0.2;

export interface RegionalStatus extends GuardStatus { signal: "none" | "luminance" | "red"; region: { c: number; r: number } | null; windows: number }
interface Win { c: number; r: number; w: number; h: number; lum: CompositeGuard; red: CompositeGuard }

export class RegionalGuard {
  private wins: Win[] = [];
  private whole: CompositeGuard;
  private cellY = new Float32Array(GRID_COLS * GRID_ROWS);
  private cellR = new Float32Array(GRID_COLS * GRID_ROWS);
  status: RegionalStatus = { gain: 1, limited: "none", flashesPerSec: 0, meanOut: 0, holdMs: 0, signal: "none", region: null, windows: 0 };
  constructor() {
    for (const s of SCALES) for (let r = 0; r + s.h <= GRID_ROWS; r += s.sr) for (let c = 0; c + s.w <= GRID_COLS; c += s.sc)
      this.wins.push({ c, r, w: s.w, h: s.h, lum: new CompositeGuard({ capMean: false, slewScale: s.slew }), red: new CompositeGuard({ capMean: false, flashStep: RED_STEP, slewScale: s.slew }) });
    this.whole = new CompositeGuard({ capMean: false, slewScale: 1 });
  }
  reset(): void { for (const w of this.wins) { w.lum.reset(); w.red.reset(); } this.whole.reset(); this.status = { ...this.status, gain: 1, limited: "none", signal: "none", region: null }; }

  /** @param rgba GRID_COLS×GRID_ROWS RGBA pixels of the final composite BEFORE the veil. */
  step(rgba: ArrayLike<number>, nowMs: number, lim: GuardLimits = FALLBACK_LIMITS): RegionalStatus {
    const n = GRID_COLS * GRID_ROWS;
    if (rgba.length < n * 4 || !Number.isFinite(rgba[0]) || !Number.isFinite(rgba[n * 4 - 1])) { this.status = { ...this.status, gain: 0.25, limited: "brightness", signal: "luminance" }; return this.status; }   // unreadable → fail safe
    for (let i = 0; i < n; i++) {
      const o = i * 4, R = rgba[o] / 255, G = rgba[o + 1] / 255, B = rgba[o + 2] / 255;
      this.cellY[i] = 0.2126 * R + 0.7152 * G + 0.0722 * B;
      this.cellR[i] = Math.max(0, R - 0.5 * (G + B));       // 1 = fully saturated red, 0 = grey/white/no red
    }
    const regionLim: GuardLimits = { ...lim, maxMeanLuminance: 1 };
    let gain = 1, worst: RegionalStatus["signal"] = "none", at: { c: number; r: number } | null = null, flashes = 0, limited: GuardStatus["limited"] = "none";
    const consider = (s: GuardStatus, sig: "luminance" | "red", c: number, r: number): void => {
      flashes = Math.max(flashes, s.flashesPerSec);
      if (s.gain < gain) { gain = s.gain; worst = sig; at = { c, r }; limited = s.limited; }
    };
    let ySum = 0; for (let i = 0; i < n; i++) ySum += this.cellY[i];
    consider(this.whole.step(ySum / n, nowMs, regionLim), "luminance", -1, -1);
    for (const w of this.wins) {
      let ys = 0, rs = 0;
      for (let r = w.r; r < w.r + w.h; r++) { const base = r * GRID_COLS; for (let c = w.c; c < w.c + w.w; c++) { ys += this.cellY[base + c]; rs += this.cellR[base + c]; } }
      const cnt = w.w * w.h;
      consider(w.lum.step(ys / cnt, nowMs, regionLim), "luminance", w.c, w.r);
      consider(w.red.step(rs / cnt, nowMs, regionLim), "red", w.c, w.r);
    }
    this.status = { gain, limited, flashesPerSec: flashes, meanOut: ySum / n, holdMs: 0, signal: gain < 1 ? worst : "none", region: gain < 1 ? at : null, windows: this.wins.length };
    return this.status;
  }
}
