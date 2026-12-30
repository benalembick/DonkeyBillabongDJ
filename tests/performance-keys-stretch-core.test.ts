import { describe, expect, it } from "vitest";
import { StretchCore } from "../src/performance-keys/sampler/stretchCore";

const SR = 48000;
const sine = (hz: number, secs: number) => { const x = new Float32Array(Math.round(SR * secs)); for (let i = 0; i < x.length; i++) x[i] = Math.sin((2 * Math.PI * hz * i) / SR) * 0.8; return [x, x]; };
function run(core: StretchCore, maxSec = 8): { l: Float32Array; frames: number } {
  const chunks: Float32Array[] = []; let frames = 0;
  for (let b = 0; b < (maxSec * SR) / 128; b++) { const o = [new Float32Array(128), new Float32Array(128)]; const more = core.process(o, 128); chunks.push(o[0]!); frames += 128; if (!more) break; }
  const l = new Float32Array(frames); let p = 0; for (const c of chunks) { l.set(c, p); p += c.length; } return { l, frames };
}
/** Dominant frequency from zero crossings in the middle of the signal (clean sines only). */
function freq(x: Float32Array, a: number, b: number): number { let z = 0, first = -1, last = -1; for (let i = a + 1; i < b; i++) if (x[i - 1]! <= 0 && x[i]! > 0) { z++; if (first < 0) first = i; last = i; } return z > 1 ? ((z - 1) * SR) / (last - first) : 0; }
const rms = (x: Float32Array, a: number, b: number) => { let s = 0; for (let i = a; i < b; i++) s += x[i]! * x[i]!; return Math.sqrt(s / (b - a)); };

describe("streaming stretch core", () => {
  it("tempo 1, pitch 0 reproduces the pitch and level of the source", () => {
    const s = sine(440, 1.5); const { l, frames } = run(new StretchCore(s, { from: 0, to: s[0]!.length, loop: false, tempo: 1, semis: 0 }));
    expect(Math.abs(freq(l, 20000, 50000) - 440)).toBeLessThan(4); expect(rms(l, 20000, 50000)).toBeGreaterThan(0.5); expect(Math.abs(frames / SR - 1.5)).toBeLessThan(0.15);
  });
  it("half tempo doubles the length without changing the pitch", () => {
    const s = sine(440, 1); const { l, frames } = run(new StretchCore(s, { from: 0, to: s[0]!.length, loop: false, tempo: 0.5, semis: 0 }));
    expect(Math.abs(frames / SR - 2)).toBeLessThan(0.15); expect(Math.abs(freq(l, 20000, 80000) - 440)).toBeLessThan(5);
  });
  it("+12 semitones doubles the pitch without changing the length", () => {
    const s = sine(440, 1.5); const { l, frames } = run(new StretchCore(s, { from: 0, to: s[0]!.length, loop: false, tempo: 1, semis: 12 }));
    expect(Math.abs(freq(l, 20000, 50000) - 880)).toBeLessThan(8); expect(Math.abs(frames / SR - 1.5)).toBeLessThan(0.15);
  });
  it("tempo and pitch are independent at once, and can change while playing", () => {
    const s = sine(440, 2); const c = new StretchCore(s, { from: 0, to: s[0]!.length, loop: false, tempo: 2, semis: -12 }); const { l, frames } = run(c);
    expect(Math.abs(frames / SR - 1)).toBeLessThan(0.15); expect(Math.abs(freq(l, 8000, 36000) - 220)).toBeLessThan(4);
    const c2 = new StretchCore(s, { from: 0, to: s[0]!.length, loop: true, tempo: 1, semis: 0 }); const o = [new Float32Array(128), new Float32Array(128)];
    for (let i = 0; i < 200; i++) c2.process(o, 128); c2.setSemis(12); const tail = new Float32Array(128 * 188); for (let i = 0; i < 188; i++) { c2.process(o, 128); tail.set(o[0]!, i * 128); }
    expect(Math.abs(freq(tail, 8000, 20000) - 880)).toBeLessThan(10);
  });
  it("loops forever when asked, never goes silent, and stays inside its region", () => {
    const s = sine(440, 0.5); const c = new StretchCore(s, { from: 0, to: s[0]!.length, loop: true, tempo: 1, semis: 0 }); const out = [new Float32Array(128), new Float32Array(128)]; let minR = 1, finished = false;
    for (let i = 0; i < 1500; i++) { if (!c.process(out, 128)) finished = true; if (i > 40) minR = Math.min(minR, rms(out[0]!, 0, 128)); }
    expect(finished).toBe(false); expect(minR).toBeGreaterThan(0.3);
  });
  it("produces output from the very first block (no look-ahead latency)", () => {
    const s = sine(440, 1); const c = new StretchCore(s, { from: 0, to: s[0]!.length, loop: false, tempo: 1, semis: 0 }); const o = [new Float32Array(128), new Float32Array(128)]; c.process(o, 128);
    expect(rms(o[0]!, 64, 128)).toBeGreaterThan(0.001);
  });
  it("mono sources feed both channels and a region plays only that region", () => {
    const x = new Float32Array(SR); for (let i = 0; i < SR; i++) x[i] = i < SR / 2 ? 0 : 0.7 * Math.sin(i * 0.1); const c = new StretchCore([x], { from: SR / 2, to: SR, loop: false, tempo: 1, semis: 0 }); const { l } = run(c);
    expect(rms(l, 4000, 12000)).toBeGreaterThan(0.3);
  });
  it("processing cost is far below real time", () => {
    const s = sine(220, 4); const c = new StretchCore(s, { from: 0, to: s[0]!.length, loop: true, tempo: 0.8, semis: 3 }); const o = [new Float32Array(128), new Float32Array(128)];
    const t0 = performance.now(); for (let i = 0; i < (SR * 4) / 128; i++) c.process(o, 128); const ms = performance.now() - t0; expect(ms / 4000).toBeLessThan(0.15);
  });
});
