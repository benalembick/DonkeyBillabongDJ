import { describe, expect, it } from "vitest";
import { VariantCache, detectRoot, processChannels, processFormant, resample, wsolaStretch } from "../src/performance-keys/sampler/stretch";

const RATE = 22050;
const sine = (hz: number, secs: number, amp = 0.6) => { const x = new Float32Array(Math.round(RATE * secs)); for (let i = 0; i < x.length; i++) x[i] = amp * Math.sin((2 * Math.PI * hz * i) / RATE); return x; };
/** Frequency from rising zero crossings over the middle of the signal (ignores the grain edges). */
const freq = (x: Float32Array) => { const a = Math.floor(x.length * 0.2), b = Math.floor(x.length * 0.8); let n = 0, first = -1, last = -1; for (let i = a + 1; i < b; i++) if (x[i - 1]! < 0 && x[i]! >= 0) { n++; if (first < 0) first = i; last = i; } return n > 1 ? ((n - 1) * RATE) / (last - first) : 0; };
const rms = (x: Float32Array) => { let s = 0; for (const v of x) s += v * v; return Math.sqrt(s / x.length); };
/** A voiced-ish tone: harmonics with an envelope, so the pitch tracker has something to lock to. */
const vowel = (hz: number, secs: number) => { const x = new Float32Array(Math.round(RATE * secs)); for (let h = 1; h <= 8; h++) for (let i = 0; i < x.length; i++) x[i] += (0.3 / h) * Math.sin((2 * Math.PI * hz * h * i) / RATE); return x; };

describe("wsola stretch and pitch shift", () => {
  it("changes duration without changing pitch", () => {
    for (const s of [0.6, 1.25, 1.8]) {
      const out = wsolaStretch(sine(440, 1.5), RATE, s);
      expect(Math.abs(out.length / (RATE * 1.5) - s)).toBeLessThan(0.01);
      expect(Math.abs(freq(out) - 440)).toBeLessThan(6);
      expect(rms(out)).toBeGreaterThan(0.3); // level preserved (a 0.6 sine is ~0.424)
    }
  });
  it("leaves the audio untouched at stretch 1", () => {
    const x = sine(300, 0.5); const out = wsolaStretch(x, RATE, 1);
    expect(out.length).toBe(x.length); expect(out[1234]).toBe(x[1234]);
  });
  it("shifts pitch without changing duration", () => {
    for (const semis of [-5, 3, 7, 12]) {
      const [out] = processChannels([sine(300, 1.5)], RATE, { semis, stretch: 1 });
      expect(Math.abs(out!.length / (RATE * 1.5) - 1)).toBeLessThan(0.01);
      expect(Math.abs(freq(out!) / 300 - Math.pow(2, semis / 12))).toBeLessThan(0.02);
    }
  });
  it("changes tempo and pitch together, each independently", () => {
    const [out] = processChannels([sine(300, 1.5)], RATE, { semis: 12, stretch: 2 });
    expect(Math.abs(out!.length / (RATE * 1.5) - 2)).toBeLessThan(0.02);
    expect(Math.abs(freq(out!) - 600)).toBeLessThan(10);
  });
  it("keeps both channels in step", () => {
    const l = sine(300, 1), r = sine(300, 1);
    const [a, b] = processChannels([l, r], RATE, { semis: 4, stretch: 1.3 });
    expect(a!.length).toBe(b!.length); let diff = 0; for (let i = 0; i < a!.length; i++) diff = Math.max(diff, Math.abs(a![i]! - b![i]!)); expect(diff).toBe(0);
  });
  it("resample is the classic varispeed path", () => {
    const out = resample(sine(200, 1), 2); expect(Math.abs(out.length / RATE - 0.5)).toBeLessThan(0.002); expect(Math.abs(freq(out) - 400)).toBeLessThan(6);
  });
  it("quality presets all work", () => {
    for (const q of ["fast", "balanced", "high"] as const) { const out = wsolaStretch(sine(440, 1), RATE, 1.4, q); expect(Math.abs(freq(out) - 440)).toBeLessThan(8); }
  });
});

describe("root detection", () => {
  it("finds the note of a held tone with high confidence", async () => {
    const r = await detectRoot([vowel(220, 1)], RATE);
    expect(r).not.toBeNull(); expect(r!.note).toBe(57); expect(Math.abs(r!.cents)).toBeLessThan(15); expect(r!.confidence).toBeGreaterThan(0.5);
  });
  it("reports low confidence (or nothing) for noise", async () => {
    const x = new Float32Array(RATE); let s = 1; for (let i = 0; i < x.length; i++) { s = (s * 16807) % 2147483647; x[i] = (s / 2147483647 - 0.5) * 0.6; }
    const r = await detectRoot([x], RATE); expect(r === null || r.confidence < 0.4).toBe(true);
  });
});

describe("formant-preserving shift", () => {
  it("moves the pitch by the requested amount at the original duration", async () => {
    const { channels, voicedFraction } = await processFormant([vowel(200, 1.2)], RATE, { semis: 5, stretch: 1 });
    expect(voicedFraction).toBeGreaterThan(0.5);
    expect(Math.abs(channels[0]!.length / (RATE * 1.2) - 1)).toBeLessThan(0.02);
    const r = await detectRoot(channels, RATE); expect(r).not.toBeNull();
    expect(Math.abs(r!.midi - (55 + 5))).toBeLessThan(0.6); // 200 Hz â‰ˆ MIDI 55.2
  });
  it("falls back to a plain shift for unvoiced material and says so", async () => {
    const x = new Float32Array(RATE); let s = 7; for (let i = 0; i < x.length; i++) { s = (s * 16807) % 2147483647; x[i] = (s / 2147483647 - 0.5) * 0.5; }
    const r = await processFormant([x], RATE, { semis: 3, stretch: 1 }); expect(r.voicedFraction).toBeLessThan(0.2); expect(r.channels[0]!.length).toBeGreaterThan(RATE * 0.9);
  });
});

describe("variant cache", () => {
  it("evicts the oldest entries beyond its byte limit and drops by sample", () => {
    const c = new VariantCache(1000);
    c.set(VariantCache.key("a", 1, 1, false, "q"), [new Float32Array(100)]); c.set(VariantCache.key("b", 1, 1, false, "q"), [new Float32Array(100)]); c.set(VariantCache.key("c", 1, 1, false, "q"), [new Float32Array(100)]);
    expect(c.size).toBe(2); expect(c.has(VariantCache.key("a", 1, 1, false, "q"))).toBe(false); expect(c.usedBytes).toBeLessThanOrEqual(1000);
    c.drop("b"); expect(c.size).toBe(1);
  });
});

// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ instrument, capture and setup integration â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
import { SamplerInstrument } from "../src/performance-keys/sampler/instrument";
import { RemixPrep } from "../src/performance-keys/sampler/variants";
import { captureToSample, mixStemRegion, resolveRegion, partsLabel } from "../src/performance-keys/sampler/capture";
import { slicesToKit, snapToZeroCrossing, gridSlices } from "../src/performance-keys/sampler/slicing";
import { sanitiseSetup, SamplerLibrary } from "../src/performance-keys/sampler/library";
import { DEFAULT_REMIX, emptySetup, type SampleData } from "../src/performance-keys/sampler/types";
import { FakeCtx, FakeGain, FakeSrc, asCtx } from "./helpers/fakeWebAudio";

const sd = (id: string, secs = 1, hz = 220, bpm: number | null = 120): SampleData => ({ id, name: id, rate: RATE, source: "imported", bpm, channels: [sine(hz, secs), sine(hz, secs)] });
const flush = async (prep: RemixPrep) => { for (let i = 0; i < 500 && prep.pending(); i++) await new Promise((r) => setTimeout(r, 0)); };
function irig(setup: ReturnType<typeof emptySetup>, samples: SampleData[], deckBpm: number | null = null) {
  const ctx = new FakeCtx(); const sink = new FakeGain(ctx); const m = new Map(samples.map((s) => [s.id, s]));
  const sample = (id: string) => m.get(id) ?? null;
  const prep = new RemixPrep(sample);
  const inst = new SamplerInstrument(asCtx(ctx), sink as unknown as AudioNode, setup, sample, prep, () => deckBpm);
  return { ctx, inst, prep, srcs: () => ctx.oscs.filter((o) => o instanceof FakeSrc) as unknown as FakeSrc[] };
}

describe("independent pitch and tempo in the sampler", () => {
  it("plays classic first, then the prepared variant at rate 1 once it exists", async () => {
    const s = emptySetup("p", "p", "pitch"); s.sampleId = "x"; s.rootNote = 60; s.remix = { ...DEFAULT_REMIX, mode: "independent" };
    const { inst, prep, srcs } = irig(s, [sd("x")]);
    inst.noteOn("a", 67, 100); // +7 semitones, variant not ready
    expect(srcs()[0]!.playbackRate.value).toBeCloseTo(Math.pow(2, 7 / 12), 3); expect(inst.stats.fallbacks).toBe(1); expect(prep.pending()).toBeGreaterThan(0);
    await flush(prep);
    inst.noteOn("b", 67, 100);
    const v = srcs()[1]!; expect(v.playbackRate.value).toBe(1); expect(inst.stats.variantPlays).toBe(1);
    expect(Math.abs((v.buffer as { length: number }).length / RATE - 1)).toBeLessThan(0.02); // same duration as the source
  });
  it("classic mode never prepares anything", () => {
    const s = emptySetup("p", "p", "pitch"); s.sampleId = "x"; s.rootNote = 60;
    const { inst, prep, srcs } = irig(s, [sd("x")]); inst.noteOn("a", 67, 100);
    expect(prep.pending()).toBe(0); expect(srcs()[0]!.playbackRate.value).toBeCloseTo(Math.pow(2, 7 / 12), 3);
  });
  it("tempo follows the deck: a 120 BPM loop at 90 BPM becomes a third longer without moving pitch", async () => {
    const s = emptySetup("p", "p", "pitch"); s.sampleId = "x"; s.rootNote = 60; s.loop = false; s.remix = { ...DEFAULT_REMIX, mode: "independent", sampleBpm: 120, targetBpm: "deck" };
    const { inst, prep, srcs } = irig(s, [sd("x", 1, 220, 120)], 90);
    inst.noteOn("a", 60, 100); await flush(prep); inst.noteOn("b", 60, 100);
    const b = srcs()[1]!.buffer as { length: number }; expect(b.length / RATE).toBeCloseTo(120 / 90, 1);
  });
  it("prepares the keyboard nearest the root first and bounds memory", async () => {
    const s = emptySetup("p", "p", "pitch"); s.sampleId = "x"; s.rootNote = 60; s.remix = { ...DEFAULT_REMIX, mode: "independent", quality: "fast" };
    const ctx = new Map([["x", sd("x", 0.4)]]); const prep = new RemixPrep((id) => ctx.get(id) ?? null, 400_000);
    const n = prep.prepareFor(s, Array.from({ length: 25 }, (_, i) => 48 + i), null); expect(n).toBe(25); await flush(prep);
    expect(prep.usedBytes()).toBeLessThanOrEqual(400_000); expect(prep.stats.failed).toBe(0); expect(prep.count()).toBeGreaterThan(3);
  });
  it("dispose stops the queue", () => { const prep = new RemixPrep(() => sd("x")); prep.request({ id: "x", semis: 2, stretch: 1, formant: false, quality: "fast" }); prep.dispose(); expect(prep.pending()).toBeLessThanOrEqual(1); expect(prep.count()).toBe(0); });
  it("remix settings survive sanitising and bad values are clamped", () => {
    const s = sanitiseSetup({ id: "a", name: "a", kind: "pitch", remix: { mode: "independent", sampleBpm: 999, targetBpm: "deck", stretch: 99, fineCents: -500, formant: true, quality: "high" } })!;
    expect(s.remix).toEqual({ mode: "independent", sampleBpm: null, targetBpm: "deck", stretch: 4, fineCents: -100, formant: true, quality: "high" });
    expect(sanitiseSetup({ id: "a", name: "a", kind: "pitch" })!.remix).toBeUndefined();
  });
});

describe("deck capture", () => {
  const facts = { bpm: 120, firstBeat: 0.5, positionSec: 10.2, loop: null, durationSec: 200 };
  it("resolves beat and bar regions on the grid", () => {
    const r = resolveRegion({ kind: "beats", beats: 4 }, facts); expect(typeof r).toBe("object");
    if (typeof r === "object") { expect(r.durSec).toBeCloseTo(2); expect((r.startSec - 0.5) / 0.5).toBeCloseTo(Math.round((r.startSec - 0.5) / 0.5)); expect(r.startSec + r.durSec).toBeLessThanOrEqual(10.2 + 1e-9); expect(r.beats).toBe(4); }
    const b = resolveRegion({ kind: "bars", bars: 2 }, facts); if (typeof b === "object") expect(b.durSec).toBeCloseTo(4);
  });
  it("explains missing grids, loops and short tracks instead of guessing", () => {
    expect(resolveRegion({ kind: "beats", beats: 4 }, { ...facts, bpm: null, firstBeat: null })).toMatch(/beat grid/);
    expect(resolveRegion({ kind: "loop" }, facts)).toMatch(/no active loop/);
    expect(resolveRegion({ kind: "beats", beats: 16 }, { ...facts, positionSec: 2 })).toMatch(/Not enough track/);
    const m = resolveRegion({ kind: "manual", startSec: 3, durSec: 1.5 }, { ...facts, bpm: null, firstBeat: null }); expect(typeof m).toBe("object"); if (typeof m === "object") expect(m.beats).toBeNull();
    const l = resolveRegion({ kind: "loop" }, { ...facts, loop: { start: 4, end: 6 } }); if (typeof l === "object") { expect(l.startSec).toBe(4); expect(l.beats).toBeCloseTo(4); }
  });
  it("sums chosen stems from the cache layout and rebuilds the original from all four", () => {
    const frames = 4410, rate = 44100; const raw = new Int16Array(frames * 6);
    for (let i = 0; i < frames; i++) { raw[i * 6] = 1000; raw[i * 6 + 1] = 1000; raw[i * 6 + 2] = 2000; raw[i * 6 + 3] = 2000; raw[i * 6 + 4] = 4000; raw[i * 6 + 5] = 4000; }
    const orig = { sampleRate: rate, channels: [new Float32Array(frames).fill(0.5), new Float32Array(frames).fill(0.5)] };
    const only = mixStemRegion(raw, rate, ["drums"], 0, 0.1, orig); if (typeof only === "string") throw new Error(only); expect(only.channels[0]![10]).toBeCloseTo(2000 / 32768, 5);
    const two = mixStemRegion(raw, rate, ["vocals", "bass"], 0, 0.1, orig); if (typeof two === "string") throw new Error(two); expect(two.channels[0]![10]).toBeCloseTo(5000 / 32768, 5);
    const all = mixStemRegion(raw, rate, ["vocals", "drums", "bass", "instruments"], 0, 0.1, orig); if (typeof all === "string") throw new Error(all); expect(all.channels[0]![10]).toBeCloseTo(0.5, 4);
    expect(mixStemRegion(raw, rate, ["instruments"], 0, 0.1)).toMatch(/original audio/); expect(mixStemRegion(raw, rate, ["drums"], 50, 1)).toMatch(/don't cover/);
  });
  it("records provenance and marks the sample as a source-region copy", () => {
    const pcm = { sampleRate: RATE, channels: [sine(100, 2)] }; const s = captureToSample(pcm, { startSec: 4, durSec: 2, beats: 4 }, { title: "Song", deckLabel: "Deck A", bpm: 120, key: "8A", parts: ["vocals", "drums"], srcRef: "r1" })!;
    expect(s.info).toMatchObject({ captureKind: "source", stems: ["vocals", "drums"], key: "8A", beats: 4, startSec: 4, srcRef: "r1" }); expect(s.bpm).toBe(120); expect(s.origin).toMatch(/before faders/); expect(s.name).toMatch(/Vocals \+ Drums/);
    expect(partsLabel(undefined)).toBe("Full mix"); expect(partsLabel(["vocals", "drums", "bass", "instruments"])).toBe("All stems");
    expect(s.channels[0]).not.toBe(pcm.channels[0]); // a copy
  });
});

describe("slices and library", () => {
  it("turns slices into pads that only point at regions of the same sample", () => {
    const s = emptySetup("sl", "Chop", "slicer"); s.sampleId = "x"; s.slices = [0, 0.25, 0.5, 0.75]; s.firstNote = 48;
    const k = slicesToKit(s, "k", "Chop pads")!; expect(k.kind).toBe("kit"); expect(k.pads.map((p) => p.note)).toEqual([48, 49, 50, 51]); expect(k.pads[1]!.trim).toEqual([0.25, 0.5]); expect(k.pads[3]!.trim).toEqual([0.75, 1]); expect(new Set(k.pads.map((p) => p.sampleId))).toEqual(new Set(["x"]));
    s.order = [3, 2, 1, 0]; expect(slicesToKit(s, "k", "r")!.pads[0]!.trim).toEqual([0.75, 1]);
    expect(slicesToKit(emptySetup("e", "e", "slicer"), "k", "k")).toBeNull();
  });
  it("snaps a cut to a zero crossing and builds beat-grid slices from a first beat", () => {
    const x = sine(100, 1); const f = snapToZeroCrossing(x, 0.2503, RATE, 6); const i = Math.round(f * x.length); expect(Math.abs(x[i]!)).toBeLessThan(0.05);
    const g = gridSlices(8, 120, 1, 0.25); expect(g[0]).toBe(0); expect(g[1]).toBeCloseTo(0.25 / 8, 3); expect(g.length).toBeGreaterThan(10);
  });
  it("stores a manual root note on a sample and keeps it listed", async () => {
    const lib = new SamplerLibrary({ get: () => null, set: () => true }); const d = await lib.addSample({ ...sd("n"), id: "u.n" });
    expect(lib.setSampleInfo(d.id, { root: { note: 57, cents: 0, confidence: 1, manual: true } })).toBe(true);
    expect(lib.listSamples().find((m) => m.id === d.id)!.info!.root!.note).toBe(57); expect(lib.setSampleInfo("nope", {})).toBe(false);
  });
});
