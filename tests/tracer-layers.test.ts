import { describe, expect, it } from "vitest";
import { analyseReference } from "../src/tracer/analysis/analyse";
import { bandLayers, presenceOf, sectionLayers, stemBarLevels, stemLayers } from "../src/tracer/analysis/layers";
import { grooveGrid, swingLabel } from "../src/tracer/analysis/groove";
import { migrateReference, docIdFor } from "../src/tracer/types";
import { BAR, BEAT, BPM, RATE, synth } from "./tracer-fixtures";

const grid = { bpm: BPM, firstBeat: 0, beatsPerBar: 4 };
let cache: Awaited<ReturnType<typeof analyseReference>> | null = null;
const run = async () => cache ??= await analyseReference(synth().mono, RATE, grid);

describe("band layers", () => {
  it("shows the kick region only where the synthetic kick plays and highs dropping out in the breakdown", async () => {
    const { analysis } = await run(); const layers = bandLayers(analysis); const get = (id: string) => layers.find((l) => l.id === id)!;
    const barOf = (b: number) => b; // bar index == analysis bar index (downbeat at 0)
    expect(get("kick").present[barOf(30)]).toBe(true); expect(get("kick").present[barOf(2)]).toBe(false); expect(get("kick").present[barOf(48)]).toBe(false);
    expect(get("low").present[barOf(30)]).toBe(true); expect(get("low").present[barOf(48)]).toBe(false);
    expect(get("high").present[barOf(30)]).toBe(true); expect(get("high").present[barOf(48)]).toBe(false);
  });
  it("lists what enters and leaves at each section", async () => {
    const { analysis, sections } = await run(); const rows = sectionLayers(bandLayers(analysis), sections, analysis.t0, analysis.beat * analysis.beatsPerBar);
    const drop = rows.find((r) => r.name === "Drop 1")!; const brk = rows.find((r) => r.name === "Breakdown")!;
    expect(drop.rows.find((r) => r.id === "low")!.enters).toBe(true); expect(brk.rows.find((r) => r.id === "low")!.leaves).toBe(true); expect(brk.rows.find((r) => r.id === "high")!.leaves).toBe(true);
  });
  it("treats a flat layer as absent rather than always on", () => { expect(presenceOf([1, 1, 1, 1]).present).toEqual([false, false, false, false]); });
});

describe("stem levels", () => {
  it("measures each stem per bar, with instruments = original minus the stems", async () => {
    const rate = 8000, bars = 4, bar = 2; const frames = rate * bar * bars; const raw = new Int16Array(frames * 6); const orig = new Float32Array(frames);
    for (let i = 0; i < frames; i++) { const b = Math.floor(i / (rate * bar)); const drums = b >= 2 ? 8000 : 0, bass = 4000, voc = b === 1 ? 12000 : 0; raw[i * 6 + 2] = raw[i * 6 + 3] = drums; raw[i * 6 + 4] = raw[i * 6 + 5] = bass; raw[i * 6] = raw[i * 6 + 1] = voc; orig[i] = (drums + bass + voc) / 32768 + (b === 3 ? .2 : 0); }
    const l = await stemBarLevels(raw, frames, rate, 0, bar, bars, { left: orig, right: orig, rate });
    expect(l.drums[0]).toBeLessThan(-80); expect(l.drums[2]).toBeGreaterThan(-15); expect(l.vocals[1]).toBeGreaterThan(-12); expect(l.vocals[2]).toBeLessThan(-80);
    expect(l.instruments[3]).toBeGreaterThan(-16); expect(l.instruments[0]).toBeLessThan(-60);
    const series = stemLayers({ schemaVersion: 1, gridKey: "k", computedAt: 0, stems: l }); expect(series.find((s) => s.id === "drums")!.present).toEqual([false, false, true, true]);
  });
  it("can be cancelled", async () => {
    const c = new AbortController(); c.abort(); await expect(stemBarLevels(new Int16Array(60), 10, 10, 0, 1, 1, undefined, c.signal)).rejects.toMatchObject({ name: "AbortError" });
  });
  it("survives migration and drops malformed cached levels", () => {
    const base = { schemaVersion: 1, id: docIdFor("sha256:x"), hash: "sha256:x", ref: "/a.wav", title: "A", artist: "B", duration: 10, grid: { bpm: 128, firstBeat: 0, beatsPerBar: 4, source: "library", confidence: 1 }, sections: [], analysis: null, offset: 0 };
    const good = { schemaVersion: 1, gridKey: "k", computedAt: 1, stems: { drums: [1], bass: [1], vocals: [1], instruments: [1] } };
    expect(migrateReference({ ...base, layers: good })?.layers?.stems.drums).toEqual([1]); expect(migrateReference({ ...base, layers: { ...good, stems: { drums: "x" } } })?.layers).toBeNull();
  });
});

/** Four-on-the-floor kick, a clap on 2 and 4, and 16th hats whose off-beat 16ths are delayed by `late` of a 16th. */
function pattern(bars: number, late = 0): Float32Array {
  const out = new Float32Array(Math.round(bars * BAR * RATE)); const step = BAR / 16; let seed = 3; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296 * 2 - 1;
  for (let b = 0; b < bars; b++) for (let s = 0; s < 16; s++) {
    const t = b * BAR + s * step; const i0 = Math.round(t * RATE);
    if (s % 4 === 0) for (let n = 0, len = Math.round(.15 * RATE); n < len; n++) { const x = n / RATE; out[i0 + n] += .8 * Math.sin(2 * Math.PI * (50 + 80 * Math.exp(-x * 30)) * x) * Math.exp(-x * 14); }
    if (s % 8 === 4) for (let n = 0, len = Math.round(.08 * RATE); n < len; n++) out[i0 + n] += .5 * rnd() * Math.exp(-n / RATE * 35) * Math.sin(2 * Math.PI * 1200 * n / RATE);
    const j0 = Math.round((t + (s % 2 ? late * step : 0)) * RATE); let prev = 0; for (let n = 0, len = Math.round(.03 * RATE); n < len; n++) { const v = rnd(); out[j0 + n] += .25 * (v - prev) * Math.exp(-n / RATE * 120); prev = v; }
  }
  return out;
}
describe("groove", () => {
  it("finds kicks on the quarter notes, claps on 2 and 4 and hats on every step", async () => {
    const g = await grooveGrid(pattern(8), RATE, grid, 0, 8);
    expect(g.stepsPerBar).toBe(16); const kick = g.average.low, clap = g.average.mid, hat = g.average.high;
    for (const s of [0, 4, 8, 12]) expect(kick[s]).toBeGreaterThan(.5); for (const s of [1, 2, 3, 5, 6, 7]) expect(kick[s]).toBeLessThan(.35);
    expect(clap[4]).toBeGreaterThan(.4); expect(clap[12]).toBeGreaterThan(.4); expect(clap[4]).toBeGreaterThan(clap[2] + .1); // hats bleed into the mid region, so compare rather than threshold
    expect(Math.min(...hat)).toBeGreaterThan(.3); expect(g.repetition).toBeGreaterThan(.9);
  });
  it("measures swing, and calls straight hats straight", async () => {
    const straight = await grooveGrid(pattern(8, 0), RATE, grid, 0, 8); expect(Math.abs(straight.swing ?? 9)).toBeLessThan(.08); expect(swingLabel(straight.swing)).toBe("straight");
    const swung = await grooveGrid(pattern(8, .33), RATE, grid, 0, 8); expect(swung.swing).toBeGreaterThan(.2); expect(swung.swing).toBeLessThan(.45);
  });
  it("does not report swing when the off-beat 16ths are empty", async () => {
    const g = await grooveGrid(synth([{ name: "d", bars: 8, kind: "drop" }]).mono, RATE, grid, 0, 8); expect(g.swing).toBeNull(); expect(swingLabel(null)).toMatch(/not enough/);
  });
  it("reads a section that starts later in the track, and refuses too little audio", async () => {
    const g = await grooveGrid(pattern(12), RATE, grid, 4, 4); expect(g.startBar).toBe(4); expect(g.lanes.low.length).toBe(4 * 16);
    await expect(grooveGrid(new Float32Array(RATE / 10), RATE, grid, 0, 1)).rejects.toThrow(/enough audio/);
    void BEAT;
  });
});
