import { describe, expect, it } from "vitest";
import { analyseLoopback, firstOnset, summarise } from "../src/performance-keys/audio/latencyTest";

const SR = 48000;
function synth(delayMs: number, clicks: number[], captureStart: number, noise = 0.001): Float32Array {
  const x = new Float32Array(Math.round((clicks[clicks.length - 1]! + 1 - captureStart) * SR));
  for (let i = 0; i < x.length; i++) x[i] = (Math.sin(i * 12.9898) * 43758.5453 % 1) * noise;
  for (const t of clicks) { const s = Math.round((t - captureStart + delayMs / 1000) * SR); for (let j = 0; j < 96; j++) x[s + j] = Math.sin((2 * Math.PI * 2000 * j) / SR) * 0.3; }
  return x;
}
describe("loopback latency analysis", () => {
  it("recovers a known round-trip delay to within a sample or two", () => {
    const clicks = [1, 1.5, 2, 2.5, 3]; const { delaysMs, noiseFloor } = analyseLoopback(synth(47.5, clicks, 0.2), SR, 0.2, clicks);
    expect(delaysMs).toHaveLength(5); for (const d of delaysMs) expect(Math.abs(d - 47.5)).toBeLessThan(0.1); expect(noiseFloor).toBeLessThan(0.01);
  });
  it("reports nothing when no click is heard, and says what to do", () => {
    const clicks = [1, 1.5]; const x = new Float32Array(SR * 3); const a = analyseLoopback(x, SR, 0.2, clicks);
    const r = summarise(a.delaysMs, 2, a.noiseFloor); expect(r.found).toBe(0); expect(r.roundTripMs).toBeNull(); expect(r.note).toMatch(/microphone/);
  });
  it("median, min, max and an explicit one-way estimate", () => {
    const r = summarise([40, 44, 42], 3, 0); expect(r.roundTripMs).toEqual({ median: 42, min: 40, max: 44 }); expect(r.oneWayEstimateMs).toBe(21);
  });
  it("firstOnset respects its window", () => { const x = new Float32Array(10); x[2] = 1; x[8] = 1; expect(firstOnset(x, 3, 10, 0.5)).toBe(8); expect(firstOnset(x, 3, 7, 0.5)).toBe(-1); });
});

import { adviseLatency as advise } from "../src/performance-keys/audio/latencyTest";
describe("latency advice", () => {
  const res = (rt: number, spread = 1, found = 5, nf = 0.001) => ({ trials: 5, found, roundTripMs: { median: rt, min: rt - spread / 2, max: rt + spread / 2 }, oneWayEstimateMs: rt / 2, noiseFloor: nf, note: "" });
  it("bands follow the one-way estimate", () => {
    expect(advise(res(30), null).band).toBe("tight"); expect(advise(res(60), null).band).toBe("good"); expect(advise(res(120), null).band).toBe("noticeable"); expect(advise(res(200), null).band).toBe("high");
  });
  it("gives concrete steps for a slow, jittery, noisy result and explains a no-click result", () => {
    const a = advise(res(140, 20, 3, 0.2), 20); expect(a.steps.join(" ")).toMatch(/Bluetooth/); expect(a.steps.join(" ")).toMatch(/varied by 20/); expect(a.steps.join(" ")).toMatch(/noisy/); expect(a.steps.join(" ")).toMatch(/Only 3 of 5/);
    const n = advise({ trials: 5, found: 0, roundTripMs: null, oneWayEstimateMs: null, noiseFloor: 0, note: "" }, null); expect(n.steps.length).toBeGreaterThan(1);
  });
});
