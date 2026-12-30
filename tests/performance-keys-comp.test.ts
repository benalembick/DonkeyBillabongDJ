import { describe, expect, it } from "vitest";
import { clearRegion, parseWav, peaksOf, renderComp, setRegion, type Pcm } from "../src/performance-keys/record/comp";
import { encodeWav } from "../src/production/wav";

const SR = 1000;
const tone = (v: number, n = 4000): Pcm => ({ rate: SR, channels: [new Float32Array(n).fill(v), new Float32Array(n).fill(v)] });

describe("take comping", () => {
  it("reads back what the WAV writer wrote", () => {
    const l = new Float32Array([0, 0.5, -0.5, 1]); const r = new Float32Array([0.25, 0, -1, 0.1]);
    const p = parseWav(encodeWav({ sampleRate: 44100, left: l, right: r }))!; expect(p.rate).toBe(44100); expect(p.channels).toHaveLength(2);
    l.forEach((x, i) => expect(Math.abs(p.channels[0]![i]! - x)).toBeLessThan(0.001)); expect(parseWav(new ArrayBuffer(10))).toBeNull();
  });
  it("peaks are min/max per bucket", () => { const x = new Float32Array([0, 1, -1, 0.5, 0, 0, 0, 0]); const p = peaksOf(x, 2); expect([p[0], p[1], p[2], p[3]]).toEqual([-1, 1, 0, 0]); });
  it("a region replaces what was there, splits neighbours and merges same-take neighbours", () => {
    let r = setRegion([], "A", 0, 4); r = setRegion(r, "B", 1, 2);
    expect(r).toEqual([{ take: "A", start: 0, end: 1 }, { take: "B", start: 1, end: 2 }, { take: "A", start: 2, end: 4 }]);
    r = setRegion(r, "A", 1, 2); expect(r).toEqual([{ take: "A", start: 0, end: 4 }]);
    expect(clearRegion(r, 1, 3)).toEqual([{ take: "A", start: 0, end: 1 }, { take: "A", start: 3, end: 4 }]); expect(setRegion(r, "B", 1, 1.0001)).toEqual(r);
  });
  it("renders the chosen take in each region, with a crossfade only where regions meet", () => {
    const takes = new Map([["A", tone(0.2)], ["B", tone(0.6)]]);
    const c = renderComp(takes, [{ take: "A", start: 0, end: 1 }, { take: "B", start: 1, end: 2 }], { fadeMs: 20 })!;
    const L = c.channels[0]!;
    expect(L[500]).toBeCloseTo(0.2, 5); expect(L[1500]).toBeCloseTo(0.6, 5); expect(L.length).toBe(2000);
    expect(L[999]).toBeLessThan(0.2); expect(L[1000]).toBeLessThan(0.6); // both ends of the join are faded
    expect(L[5]).toBeCloseTo(0.2, 5); // the first region has no fade-in at the start of the comp
  });
  it("aligns takes with an offset and ignores unknown takes", () => {
    const x = new Float32Array(2000); x[100] = 1; const takes = new Map<string, Pcm>([["A", { rate: SR, channels: [x] }]]);
    const c = renderComp(takes, [{ take: "A", start: 0, end: 1 }, { take: "ghost", start: 1, end: 2 }], { offsets: new Map([["A", 0.05]]) })!;
    expect(c.channels[0]![150]).toBe(1); expect(c.channels[0]![100]).toBe(0); expect(renderComp(takes, [])).toBeNull();
  });
});

import { punchOffset, renderComp as renderComp2 } from "../src/performance-keys/record/comp";
describe("comp lane volume, mute and punch-in placement", () => {
  const one = (v: number) => ({ rate: 1000, channels: [new Float32Array(1000).fill(v)] });
  it("per-take gain scales a take and mute silences it", () => {
    const takes = new Map([["a", one(0.5)], ["b", one(0.5)]]); const regions = [{ take: "a", start: 0, end: 0.5 }, { take: "b", start: 0.5, end: 1 }];
    const full = renderComp2(takes, regions, { fadeMs: 0 })!; expect(full.channels[0]![100]).toBeCloseTo(0.5, 5);
    const g = renderComp2(takes, regions, { fadeMs: 0, gains: new Map([["a", 0.5], ["b", 2]]) })!; expect(g.channels[0]![100]).toBeCloseTo(0.25, 5); expect(g.channels[0]![700]).toBeCloseTo(1, 5);
    const m = renderComp2(takes, regions, { fadeMs: 0, muted: new Set(["a"]) })!; expect(m.channels[0]![100]).toBe(0); expect(m.channels[0]![700]).toBeCloseTo(0.5, 5);
  });
  it("punch-in is placed at the punch start plus the capture start latency", () => {
    expect(punchOffset(4, 0.03)).toBeCloseTo(4.03, 6); expect(punchOffset(-1, 0)).toBe(0); expect(punchOffset(2, 9)).toBe(4);
  });
});
