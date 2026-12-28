import { describe, it, expect } from "vitest";
import { RegionalGuard, GRID_COLS, GRID_ROWS } from "../src/vdj/layers/regionalGuard";
import { CompositeGuard, FALLBACK_LIMITS } from "../src/vdj/layers/guard";

const N = GRID_COLS * GRID_ROWS;
/** RGBA grid: background grey `bg`, with a rectangle (cells [c0,c1)×[r0,r1)) of colour `fg`. */
function frame(bg: [number, number, number], fg: [number, number, number] | null, rect: [number, number, number, number] = [0, 0, 0, 0]): Uint8ClampedArray {
  const a = new Uint8ClampedArray(N * 4);
  for (let r = 0; r < GRID_ROWS; r++) for (let c = 0; c < GRID_COLS; c++) {
    const inside = fg && c >= rect[0] && c < rect[1] && r >= rect[2] && r < rect[3];
    const v = inside ? fg! : bg, o = (r * GRID_COLS + c) * 4; a[o] = v[0]; a[o + 1] = v[1]; a[o + 2] = v[2]; a[o + 3] = 255;
  }
  return a;
}
const LIM = { ...FALLBACK_LIMITS, maxMeanLuminance: 1 };
/** Run `seconds` of alternating frames at `hz` flashes per second, sampling every 50 ms. Returns [min gain, last gain]. */
function strobe(g: RegionalGuard, on: Uint8ClampedArray, off: Uint8ClampedArray, hz: number, seconds: number): { min: number; maxOut: number } {
  let min = 1; let maxOut = 0;
  for (let t = 0; t < seconds * 1000; t += 50) {
    const phase = Math.floor((t / 1000) * hz * 2) % 2 === 0; const s = g.step(phase ? on : off, t, LIM);
    min = Math.min(min, s.gain);
  }
  return { min, maxOut };
}

describe("regional composite guard", () => {
  it("steady picture and slow content are untouched", () => {
    const g = new RegionalGuard(); const f = frame([30, 30, 30], [200, 200, 200], [4, 24, 4, 20]);
    let s = g.step(f, 0, LIM); for (let t = 50; t < 3000; t += 50) s = g.step(f, t, LIM);
    expect(s.gain).toBe(1); expect(s.signal).toBe("none");
  });
  it("a bright REGION flashing while the rest is steady is limited (the mean barely moves)", () => {
    const rect: [number, number, number, number] = [8, 30, 6, 26];            // ~ 22x20 cells of a 64x36 grid ≈ 19 % of the picture
    const bright = frame([20, 20, 20], [255, 255, 255], rect), dark = frame([20, 20, 20], null);
    // The whole-picture guard alone does not see enough change:
    const whole = new CompositeGuard({ capMean: false }); let wmin = 1;
    for (let t = 0; t < 3000; t += 50) { const phase = Math.floor((t / 1000) * 10) % 2 === 0; const f = phase ? bright : dark; let y = 0; for (let i = 0; i < N; i++) y += (0.2126 * f[i * 4] + 0.7152 * f[i * 4 + 1] + 0.0722 * f[i * 4 + 2]) / 255; wmin = Math.min(wmin, whole.step(y / N, t, LIM).gain); }
    const r = strobe(new RegionalGuard(), bright, dark, 5, 3);
    expect(r.min).toBeLessThan(1);
    expect(r.min).toBeLessThan(0.6);          // the region guard intervenes decisively
    expect(wmin).toBeGreaterThanOrEqual(r.min);   // and is at least as strict as the whole-picture view
  });
  it("saturated red flashing is limited even though its luminance step is small", () => {
    const rect: [number, number, number, number] = [10, 40, 8, 28];
    const red = frame([0, 0, 0], [255, 0, 0], rect), blk = frame([0, 0, 0], [60, 60, 60], rect);   // luminance ~0.21 vs ~0.24: below the luminance flash step
    const g = new RegionalGuard(); let sawRed = false; let min = 1;
    for (let t = 0; t < 3000; t += 50) { const s = g.step(Math.floor((t / 1000) * 8) % 2 === 0 ? red : blk, t, LIM); min = Math.min(min, s.gain); if (s.signal === "red") sawRed = true; }
    expect(min).toBeLessThan(1); expect(sawRed).toBe(true);
  });
  it("a held flashing region is flattened below one flash step (the flashing actually stops)", () => {
    const rect: [number, number, number, number] = [0, 32, 0, 36];
    const hi = frame([0, 0, 0], [255, 255, 255], rect), lo = frame([0, 0, 0], null);
    const g = new RegionalGuard(); const outs: number[] = [];
    for (let t = 0; t < 4000; t += 50) { const phase = Math.floor((t / 1000) * 10) % 2 === 0; const s = g.step(phase ? hi : lo, t, LIM); const y = phase ? 0.5 : 0; outs.push(y * s.gain); }
    const tail = outs.slice(-20); expect(Math.max(...tail) - Math.min(...tail)).toBeLessThan(0.12);
  });
  it("only lowers brightness, fails safe on unreadable input", () => {
    const g = new RegionalGuard(); const f = frame([100, 100, 100], [255, 255, 255], [0, 32, 0, 36]);
    for (let t = 0; t < 2000; t += 50) expect(g.step(Math.floor(t / 100) % 2 ? f : frame([0, 0, 0], null), t, LIM).gain).toBeLessThanOrEqual(1);
    expect(new RegionalGuard().step(new Uint8ClampedArray(0), 0, LIM).gain).toBeLessThan(1);
  });
  it("reset forgets history (used on blackout / scene change)", () => {
    const g = new RegionalGuard(); const hi = frame([0, 0, 0], [255, 255, 255], [0, 40, 0, 36]), lo = frame([0, 0, 0], null);
    strobe(g, hi, lo, 6, 2); g.reset(); expect(g.step(lo, 5000, LIM).gain).toBe(1);
  });
});

describe("regional guard: multi-scale + fail-closed (WP12)", () => {
  it("a SMALL region (≈ 3 % of the picture) flashing at 6 Hz is caught by the fine scale", () => {
    const rect: [number, number, number, number] = [20, 28, 12, 18];          // 8×6 cells = 2.3 % of the picture
    const on = frame([10, 10, 10], [255, 255, 255], rect), off = frame([10, 10, 10], null);
    const r = strobe(new RegionalGuard(), on, off, 6, 3);
    expect(r.min).toBeLessThan(1);
  });
  it("the same small region changing slowly (0.5 Hz) is left alone", () => {
    const rect: [number, number, number, number] = [20, 28, 12, 18];
    const on = frame([10, 10, 10], [255, 255, 255], rect), off = frame([10, 10, 10], null);
    expect(strobe(new RegionalGuard(), on, off, 0.5, 6).min).toBe(1);
  });
  it("unreadable, short or non-finite samples fail closed (dimmed), never open", () => {
    const g = new RegionalGuard();
    expect(g.step(new Uint8ClampedArray(10), 0, LIM).gain).toBeLessThan(1);
    const nan = new Float32Array(N * 4).fill(NaN); expect(new RegionalGuard().step(nan, 0, LIM).gain).toBeLessThan(1);
  });
  it("saturated-red alternation is still caught at both scales", () => {
    const rect: [number, number, number, number] = [10, 50, 6, 30];
    const red = frame([20, 20, 20], [255, 0, 0], rect), dark = frame([20, 20, 20], null);
    expect(strobe(new RegionalGuard(), red, dark, 5, 3).min).toBeLessThan(1);
  });
  it("an animation-driven flash (opacity keyframed 0↔1 at 8 Hz) is held back by the guard", () => {
    const g = new RegionalGuard(); const rect: [number, number, number, number] = [16, 48, 8, 28];
    let min = 1; for (let t = 0; t < 3000; t += 25) { const on = Math.floor(t / 62.5) % 2 === 0; min = Math.min(min, g.step(on ? frame([0, 0, 0], [255, 255, 255], rect) : frame([0, 0, 0], null), t, LIM).gain); }
    expect(min).toBeLessThan(0.7);
  });
});
