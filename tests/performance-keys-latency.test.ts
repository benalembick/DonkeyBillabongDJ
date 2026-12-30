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
