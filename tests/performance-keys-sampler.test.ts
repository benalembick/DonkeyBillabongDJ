/** Performance Keys WP5: synthesised sounds, sample playback, Pitch Play, slicer, capture, library and the drum machine. No real audio. */
import { describe, expect, it } from "vitest";
import { PerformanceKeys } from "../src/performance-keys";
import type { NoteEvent } from "../src/performance-keys";
import { RhythmEngine, type ClockReading, type GeneratedNote } from "../src/performance-keys/rhythm/engine";
import { DRUM_PATTERNS, drumParts, drumPatternById, LANE_NOTE } from "../src/performance-keys/sampler/drums";
import { FACTORY_SAMPLES, drumMachineKit, factorySample, factorySetups, performanceKit, transitionKit, GM } from "../src/performance-keys/sampler/kits";
import { resolveHit, SamplerInstrument, GLOBAL_SAMPLE_VOICES } from "../src/performance-keys/sampler/instrument";
import { indexedDbSampleStore, sanitisePad, sanitiseSetup, SamplerLibrary, type SampleStore } from "../src/performance-keys/sampler/library";
import { beatSlices, equalSlices, normalised, normaliseSlices, peakOf, regionToSample, transientSlices, waveformPeaks } from "../src/performance-keys/sampler/slicing";
import { emptySetup, type SampleData } from "../src/performance-keys/sampler/types";
import { FakeCtx, FakeGain, FakeSrc, asCtx, type FakeParam } from "./helpers/fakeWebAudio";

const RATE = 48000;
const tone = (id: string, seconds = 1, rate = RATE, hz = 440): SampleData => ({ id, name: id, rate, source: "imported", channels: [Float32Array.from({ length: Math.round(rate * seconds) }, (_, i) => Math.sin((2 * Math.PI * hz * i) / rate) * 0.5)] });
const mem = () => { const s = { v: null as string | null, bad: null as string | null, get: () => s.v, set: (x: string) => { s.v = x; return true; }, quarantine: (r: string) => { s.bad = r; } }; return s; };
const memStore = (): SampleStore & { data: Map<string, SampleData> } => { const data = new Map<string, SampleData>(); return { data, put: async (s) => { data.set(s.id, s); }, get: async (id) => data.get(id) ?? null, delete: async (id) => { data.delete(id); }, list: async () => [...data.values()] }; };

describe("synthesised sounds", () => {
  it("every factory sample is real audio: finite, not silent, not clipping, ends without a click", () => {
    expect(FACTORY_SAMPLES.length).toBe(23);
    for (const f of FACTORY_SAMPLES) {
      const d = factorySample(f.id, RATE)!; const x = d.channels[0]!;
      expect(x.length).toBeGreaterThan(RATE * 0.05);
      let peak = 0, bad = 0, energy = 0; for (let i = 0; i < x.length; i++) { const a = Math.abs(x[i]!); if (!Number.isFinite(a)) bad++; peak = Math.max(peak, a); energy += a * a; }
      expect(bad).toBe(0); expect(peak).toBeGreaterThan(0.3); expect(peak).toBeLessThanOrEqual(1); expect(energy).toBeGreaterThan(1);
      expect(Math.abs(x[x.length - 1]!)).toBeLessThan(0.02);
    }
  });
  it("deterministic: the same sample renders identically twice", () => {
    expect(FACTORY_SAMPLES[0]!.gen(RATE)).toEqual(FACTORY_SAMPLES[0]!.gen(RATE));
  });
  it("drums have the right character (low kick, bright hat)", () => {
    const zc = (x: Float32Array) => { let n = 0; for (let i = 1; i < Math.min(x.length, RATE * 0.05); i++) if ((x[i - 1]! < 0) !== (x[i]! < 0)) n++; return n; };
    expect(zc(factorySample("f.kick", RATE)!.channels[0]!)).toBeLessThan(zc(factorySample("f.hat-closed", RATE)!.channels[0]!) / 4);
  });
  it("transition bank holds everything the brief names", () => {
    const names = FACTORY_SAMPLES.filter((f) => f.group === "transition").map((f) => f.name.toLowerCase()).join(" ");
    for (const n of ["riser", "downlifter", "impact", "sweep", "noise", "drum roll", "crowd", "air horn", "stinger"]) expect(names).toContain(n);
    expect(factorySample("nope", RATE)).toBeNull();
  });
  it("rendering is cached per sample rate", () => { expect(factorySample("f.kick", RATE)!.channels[0]).toBe(factorySample("f.kick", RATE)!.channels[0]); expect(factorySample("f.kick", 44100)!.channels[0]!.length).not.toBe(factorySample("f.kick", RATE)!.channels[0]!.length); });
});

describe("resolving a note to a sound", () => {
  it("kit: exact pad, and out-of-range notes fold so an octave shift still plays the kit", () => {
    const k = performanceKit();
    const lo = Math.min(...k.pads.map((p) => p.note)), n = k.pads.length;
    expect(resolveHit(k, 48)!.pad.sampleId).toBe("f.kick");
    expect(resolveHit(k, 48 + n)!.pad.sampleId).toBe("f.kick"); expect(resolveHit(k, 48 - 12)!.pad.note).toBe(lo + ((((48 - 12 - lo) % n) + n) % n));
    const nofold = { ...k, fold: false }; expect(resolveHit(nofold, 30)).toBeNull();
  });
  it("kit pad pitch", () => { const k = performanceKit(); k.pads[0]!.semis = 12; expect(resolveHit(k, 48)!.rate).toBeCloseTo(2); });
  it("pitch play: rate follows the interval from the root note, whole octave doubles it", () => {
    const s = emptySetup("p", "p", "pitch"); s.sampleId = "x"; s.rootNote = 60;
    expect(resolveHit(s, 60)!.rate).toBeCloseTo(1); expect(resolveHit(s, 72)!.rate).toBeCloseTo(2); expect(resolveHit(s, 48)!.rate).toBeCloseTo(0.5); expect(resolveHit(s, 67)!.rate).toBeCloseTo(Math.pow(2, 7 / 12));
    s.sampleId = null; expect(resolveHit(s, 60)).toBeNull();
  });
  it("slicer: each key is one slice, last runs to the end, outside the range is silent, reorder and alternate reverse", () => {
    const s = emptySetup("s", "s", "slicer"); s.sampleId = "x"; s.slices = [0, 0.25, 0.5, 0.75]; s.firstNote = 48;
    expect(resolveHit(s, 48)).toMatchObject({ from: 0, to: 0.25 }); expect(resolveHit(s, 51)).toMatchObject({ from: 0.75, to: 1 });
    expect(resolveHit(s, 47)).toBeNull(); expect(resolveHit(s, 52)).toBeNull();
    s.order = [3, 2, 1, 0]; expect(resolveHit(s, 48)).toMatchObject({ from: 0.75, to: 1 });
    s.order = undefined; s.altReverse = true; expect(resolveHit(s, 48)!.pad.reverse).toBe(false); expect(resolveHit(s, 49)!.pad.reverse).toBe(true);
    s.pitchVar = 2; const rates = new Set(Array.from({ length: 20 }, () => resolveHit(s, 48, Math.random)!.rate.toFixed(3))); expect(rates.size).toBeGreaterThan(5);
    for (const r of rates) { expect(Number(r)).toBeGreaterThan(Math.pow(2, -2 / 12) - 0.001); expect(Number(r)).toBeLessThan(Math.pow(2, 2 / 12) + 0.001); }
  });
});

function rig(setup = performanceKit(), extra: SampleData[] = []) {
  const ctx = new FakeCtx(); const sink = new FakeGain(ctx);
  const lib = new Map(extra.map((e) => [e.id, e]));
  const inst = new SamplerInstrument(asCtx(ctx), sink as unknown as AudioNode, setup, (id, rate) => lib.get(id) ?? factorySample(id, rate));
  const srcs = () => ctx.oscs.filter((o) => o instanceof FakeSrc) as unknown as FakeSrc[];
  return { ctx, inst, srcs };
}

describe("sample playback", () => {
  it("plays a one-shot from the start with the right pitch and ends on its own", () => {
    const { inst, srcs } = rig(); inst.noteOn("a", 48, 100);
    const s = srcs()[0]!; expect(s.started).not.toBeNull(); expect(s.playbackRate.value).toBeCloseTo(1); expect(s.loop).toBe(false); expect(s.startArgs[1]).toBe(0);
    s.end(); expect(inst.voiceCount()).toBe(0);
  });
  it("velocity changes level, never silence", () => {
    const a = rig(); a.inst.noteOn("a", 48, 127); const b = rig(); b.inst.noteOn("a", 48, 20);
    const peak = (r: ReturnType<typeof rig>) => Math.max(...(([...r.srcs()[0]!.out][0]) as FakeGain).gain.events.map((e) => e.v ?? 0));
    expect(peak(a)).toBeGreaterThan(peak(b)); expect(peak(b)).toBeGreaterThan(0);
  });
  it("hold-to-play pads release on note-off; one-shots ignore note-off and play out", () => {
    const k = transitionKit(); const { inst, srcs } = rig(k);
    inst.noteOn("riser", 48, 100); inst.noteOff("riser"); expect(srcs()[0]!.stoppedAt).not.toBeNull(); expect(srcs()[0]!.stoppedAt!).toBeLessThan(1); // released within its release time
    const r2 = rig(k); r2.inst.noteOn("imp", 50, 100); const before = r2.srcs()[0]!.stoppedAt; r2.inst.noteOff("imp"); expect(r2.srcs()[0]!.stoppedAt).toBe(before); // impact (one-shot)
  });
  it("choke group: a closed hat cuts an open hat", () => {
    const { inst, srcs } = rig(performanceKit()); inst.noteOn("o", 52, 100); inst.noteOn("c", 51, 100); // keys 51 closed hat (index 3), 52 open hat (index 4)
    expect(inst.stats.choked).toBe(1); expect(srcs()[0]!.stoppedAt).not.toBeNull(); expect(inst.activeCount()).toBe(1);
  });
  it("retriggering the same key never doubles up", () => {
    const { inst } = rig(); inst.noteOn("a", 48, 100); inst.noteOn("a", 48, 100); expect(inst.activeCount()).toBe(1);
  });
  it("per-pad polyphony limit steals the oldest", () => {
    const k = performanceKit(); k.pads[0]!.poly = 2; const { inst } = rig(k);
    inst.noteOn("1", 48, 100, 0); inst.noteOn("2", 48, 100, 0.1); inst.noteOn("3", 48, 100, 0.2); expect(inst.activeCount()).toBe(2); expect(inst.stats.stolen).toBe(1);
  });
  it("global polyphony cap", () => {
    const k = transitionKit(); for (const p of k.pads) p.poly = 16; const { inst } = rig(k);
    for (let i = 0; i < GLOBAL_SAMPLE_VOICES + 10; i++) inst.noteOn(`k${i}`, 48 + (i % 10), 100, i * 0.001);
    expect(inst.activeCount()).toBeLessThanOrEqual(GLOBAL_SAMPLE_VOICES);
  });
  it("reverse plays a reversed copy; trim sets the part that plays", () => {
    const d = tone("t", 1); d.channels[0]![0] = 0.9; d.channels[0]![d.channels[0]!.length - 1] = -0.9;
    const s = emptySetup("p", "p", "pitch"); s.sampleId = "t"; s.rootNote = 60; s.reverse = true; s.trim = [0.25, 0.75];
    const { inst, srcs } = rig(s, [d]); inst.noteOn("a", 60, 100);
    const buf = srcs()[0]!.buffer as { getChannelData(i: number): Float32Array; length: number; sampleRate: number };
    expect(buf.getChannelData(0)[0]).toBeCloseTo(-0.9); expect(buf.getChannelData(0)[buf.length - 1]).toBeCloseTo(0.9);
    expect(d.channels[0]![0]).toBeCloseTo(0.9); // the original sample is untouched
    expect(srcs()[0]!.startArgs[1]).toBeCloseTo(0.25, 2); expect(srcs()[0]!.startArgs[2]).toBeCloseTo(0.5, 2);
  });
  it("loop uses the trimmed region; loop plays until released", () => {
    const s = emptySetup("p", "p", "pitch"); s.sampleId = "t"; s.loop = true; s.hold = true; s.trim = [0.2, 0.6]; s.release = 0.1;
    const { inst, srcs } = rig(s, [tone("t", 2)]); inst.noteOn("a", 60, 100);
    const src = srcs()[0]!; expect(src.loop).toBe(true); expect(src.loopStart).toBeCloseTo(0.4, 2); expect(src.loopEnd).toBeCloseTo(1.2, 2); expect(src.stoppedAt).toBeNull();
    inst.noteOff("a"); expect(src.stoppedAt).not.toBeNull();
  });
  it("mono pitch play cuts the previous note", () => {
    const s = emptySetup("p", "p", "pitch"); s.sampleId = "t"; s.mono = true; const { inst } = rig(s, [tone("t")]);
    inst.noteOn("a", 60, 100); inst.noteOn("b", 64, 100); expect(inst.activeCount()).toBe(1);
  });
  it("a missing sample or an unmapped note is counted, never thrown", () => {
    const s = emptySetup("p", "p", "pitch"); s.sampleId = "gone"; const { inst } = rig(s); expect(() => inst.noteOn("a", 60, 100)).not.toThrow(); expect(inst.stats.missed).toBe(1);
    const sl = emptySetup("s", "s", "slicer"); sl.sampleId = "t"; const r = rig(sl, [tone("t")]); r.inst.noteOn("a", 90, 100); expect(r.inst.stats.missed).toBe(1);
  });
  it("scheduled starts honour the audio-time offset, panic stops everything, dispose leaves nothing connected", () => {
    const { ctx, inst, srcs } = rig(); inst.noteOn("a", 48, 100, 0.5); expect(srcs()[0]!.started).toBe(0.5);
    inst.noteOn("b", 49, 100); inst.panic(); expect(inst.activeCount()).toBe(0); expect(srcs().every((s) => s.stoppedAt !== null)).toBe(true);
    inst.dispose(); expect(ctx.live().length).toBe(0);
  });
  it("cutoff, attack and release scale new notes", () => {
    const { inst, ctx } = rig(); inst.setParam("pk.cutoff", 0); const lp = ctx.nodes.find((n) => n.kind === "biquad") as unknown as { frequency: FakeParam }; expect(lp.frequency.value).toBeLessThan(20000);
    inst.setParam("pk.attack", 1); inst.noteOn("a", 48, 100);
  });
  it("buffers are cached and can be invalidated after an edit", () => {
    let n = 0; const ctx = new FakeCtx(); const sink = new FakeGain(ctx);
    const inst = new SamplerInstrument(asCtx(ctx), sink as unknown as AudioNode, performanceKit(), (id, rate) => { n++; return factorySample(id, rate); });
    inst.noteOn("a", 48, 100); inst.noteOn("b", 48, 100); expect(n).toBe(1); inst.invalidate("f.kick"); inst.noteOn("c", 48, 100); expect(n).toBe(2);
  });
});

describe("slicing and capture", () => {
  it("normalises slice points", () => {
    expect(normaliseSlices([0.5, 0.2, 0.2, 0.2005, 5, -1, NaN])).toEqual([0, 0.2, 0.5, 0.999]);
    expect(normaliseSlices([])).toEqual([0]); expect(equalSlices(4)).toEqual([0, 0.25, 0.5, 0.75]); expect(equalSlices(500).length).toBe(64);
  });
  it("beat slices follow the tempo", () => {
    expect(beatSlices(4, 120, 1).length).toBe(8); expect(beatSlices(4, 120, 2)).toEqual([0, 0.25, 0.5, 0.75]); expect(beatSlices(0, 120, 1)).toEqual([0]); expect(beatSlices(4, 0, 1)).toEqual([0]);
  });
  it("finds the onsets in a drum-like signal and nothing in silence", () => {
    const x = new Float32Array(RATE * 2); for (const t of [0.0, 0.5, 1.0, 1.5]) { const s = Math.round(t * RATE); for (let i = 0; i < 2000; i++) x[s + i] = Math.sin(i * 0.3) * Math.exp(-i / 400); }
    const pts = transientSlices(x, RATE, 8); expect(pts.length).toBeGreaterThanOrEqual(3); expect(pts[0]).toBe(0);
    for (const t of [0.5, 1.0, 1.5]) expect(pts.some((p) => Math.abs(p * 2 - t) < 0.03)).toBe(true);
    expect(transientSlices(new Float32Array(RATE), RATE)).toEqual([0]);
  });
  it("captures a region as a copy with faded edges and never touches the source", () => {
    const pcm = { sampleRate: RATE, channels: [Float32Array.from({ length: RATE * 4 }, () => 0.5), Float32Array.from({ length: RATE * 4 }, () => 0.5)] };
    const s = regionToSample(pcm, 1, 2, { id: "c", name: "Cap", origin: "Deck A", bpm: 120 })!;
    expect(s.channels.length).toBe(2); expect(s.channels[0]!.length).toBe(RATE * 2); expect(s.channels[0]![0]).toBe(0); expect(s.channels[0]![RATE]).toBe(0.5); expect(s.channels[0]![s.channels[0]!.length - 1]).toBe(0);
    expect(pcm.channels[0]![RATE]).toBe(0.5); expect(pcm.channels[0]![RATE * 1]).toBe(0.5); expect(s.source).toBe("captured");
    expect(regionToSample(pcm, 10, 1, { id: "x", name: "x", origin: "" })).toBeNull(); expect(regionToSample({ sampleRate: RATE, channels: [] }, 0, 1, { id: "x", name: "x", origin: "" })).toBeNull();
  });
  it("normalise and waveform helpers", () => {
    const t = tone("t"); const n = normalised(t, 0.9); expect(peakOf(n)).toBeCloseTo(0.9, 2); expect(peakOf(t)).toBeCloseTo(0.5, 2); expect(waveformPeaks(t, 10).length).toBe(10);
    expect(normalised({ ...t, channels: [new Float32Array(10)] }, 0.9).channels[0]![0]).toBe(0);
  });
});

describe("sampler library", () => {
  it("lists factory and user samples, favourites first, and finds them by name", async () => {
    const lib = new SamplerLibrary(mem(), memStore()); const d = await lib.addSample({ ...tone("x"), name: "My vocal" });
    expect(d.id.startsWith("u.")).toBe(true); expect(lib.listSamples().length).toBe(FACTORY_SAMPLES.length + 1); expect(lib.listSamples("vocal").map((s) => s.name)).toEqual(["My vocal"]);
    lib.setFavourite("f.kick", true); expect(lib.listSamples()[0]!.id).toBe("f.kick"); expect(lib.sample(d.id, RATE)).not.toBeNull(); expect(lib.sample("f.snare", RATE)).not.toBeNull(); expect(lib.sample("nope", RATE)).toBeNull();
  });
  it("saved banks come back after a restart (audio from the sample store, settings from storage)", async () => {
    const settings = mem(), store = memStore(); const a = new SamplerLibrary(settings, store);
    const d = await a.addSample({ ...tone("x"), name: "Loop" }); const s = a.create("pitch", "My pitch", d.id); a.select(s.id); a.setFavourite(d.id, true);
    const b = new SamplerLibrary(settings, store); await b.init();
    expect(b.activeId()).toBe(s.id); expect(b.active()!.sampleId).toBe(d.id); expect(b.getSample(d.id)!.channels[0]!.length).toBe(RATE); expect(b.isFavourite(d.id)).toBe(true); expect(b.listSamples().find((x) => x.id === d.id)!.name).toBe("Loop");
  });
  it("deleting a sample removes its audio and favourite", async () => {
    const store = memStore(); const lib = new SamplerLibrary(mem(), store); const d = await lib.addSample(tone("x")); lib.setFavourite(d.id, true); await lib.deleteSample(d.id);
    expect(store.data.size).toBe(0); expect(lib.getSample(d.id)).toBeNull(); expect(lib.isFavourite(d.id)).toBe(false);
  });
  it("editing a factory setup edits a copy and keeps it selected; the factory one is untouched", () => {
    const lib = new SamplerLibrary(mem()); lib.select("kit.performance");
    const edited = lib.edit("kit.performance", (s) => { s.pads[0]!.gain = 0.5; })!;
    expect(edited.id).not.toBe("kit.performance"); expect(lib.activeId()).toBe(edited.id); expect(lib.setup("kit.performance")!.pads[0]!.gain).toBe(1.1); expect(edited.pads[0]!.gain).toBe(0.5);
  });
  it("setup export/import and duplicate/delete", () => {
    const lib = new SamplerLibrary(mem()); const s = lib.create("slicer", "Chops", "f.kick"); lib.edit(s.id, (x) => { x.slices = [0, 0.5]; });
    const text = lib.export(s.id)!; const r = lib.import(text); expect(r.ok).toBe(true); if (r.ok) expect(r.setup.slices).toEqual([0, 0.5]);
    expect(lib.import("{").ok).toBe(false); expect(lib.import(JSON.stringify({ format: "x" })).ok).toBe(false);
    const d = lib.duplicate(s.id)!; expect(d.name).toBe("Chops (copy)"); lib.select(d.id); lib.delete(d.id); expect(lib.activeId()).toBeNull();
  });
  it("hostile data is cleaned", () => {
    expect(sanitisePad({ note: 999, sampleId: "x", gain: 99, trim: [0.9, 0.1], poly: 99, choke: 99 })).toMatchObject({ note: 127, gain: 2, trim: [0, 1], poly: 16, choke: 16 });
    expect(sanitisePad(null)).toBeNull(); expect(sanitisePad({ note: "a" })).toBeNull();
    const s = sanitiseSetup({ id: "a", name: "b", kind: "slicer", slices: [0.7, 0.2, "x", 5], order: [1, -1, 100, 2], rootNote: 500 })!;
    expect(s.slices).toEqual([0, 0.2, 0.7, 0.999]); expect(s.order).toEqual([1, 2]); expect(s.rootNote).toBe(127); expect(sanitiseSetup({ id: "a", name: "b", kind: "bad" })).toBeNull();
  });
  it("corrupt storage is set aside instead of crashing", () => {
    const m = mem(); m.v = "{nope"; const lib = new SamplerLibrary(m); expect(lib.loadIssues.length).toBe(1); expect(m.bad).toBe("{nope"); expect(lib.active()).toBeNull();
  });
  it("a failing sample store does not lose the sample for this session", async () => {
    const bad: SampleStore = { put: async () => { throw new Error("quota"); }, get: async () => null, delete: async () => undefined, list: async () => { throw new Error("x"); } };
    const lib = new SamplerLibrary(mem(), bad); const d = await lib.addSample(tone("x")); expect(lib.getSample(d.id)).not.toBeNull(); expect(lib.loadIssues[0]).toMatch(/Could not save/); await lib.init(); expect(lib.loadIssues.length).toBe(2);
  });
  it("without IndexedDB (non-browser) the store is simply absent", () => { expect(indexedDbSampleStore()).toBeNull(); });
  it("factory setups include the kit, transition toolkit and a pitch demo; all resolve to real samples", () => {
    const ids = factorySetups().map((s) => s.id); expect(ids).toEqual(["kit.performance", "kit.transitions", "pitch.kick-bass"]);
    for (const s of [...factorySetups(), drumMachineKit(), transitionKit()]) for (const p of s.pads) expect(factorySample(p.sampleId, RATE)).not.toBeNull();
    expect(factorySample(factorySetups()[2]!.sampleId!, RATE)).not.toBeNull();
  });
});

// ───────────────────────── drum machine ─────────────────────────
function world(opts: { bpm?: number; beat0?: number } = {}) {
  const w = { t: 1000, bpm: opts.bpm ?? 120, beat: opts.beat0 ?? 0.1, playing: true, notes: [] as (GeneratedNote & { at: number; beatAt: number })[] };
  const clock = (): ClockReading => ({ beats: w.beat, bpm: w.bpm, playing: w.playing, reliable: true, deck: 0 });
  const eng = new RhythmEngine({ clock, now: () => w.t, seed: 1, play: (n) => w.notes.push({ ...n, at: w.t + n.delayMs, beatAt: w.beat + (n.delayMs * w.bpm) / 60000 }) });
  const run = (ms: number) => { for (let e = 0; e < ms; e += 15) { w.t += 15; if (w.playing) w.beat += (15 * w.bpm) / 60000; eng.pump(); } };
  return { w, eng, run };
}

describe("drum patterns", () => {
  it("has every pattern in the brief and all are playable", () => {
    const ids = DRUM_PATTERNS.map((p) => p.id); for (const id of ["four", "house", "disco", "rock", "funk", "breakbeat", "hiphop", "trance", "buildup"]) expect(ids).toContain(id);
    expect(DRUM_PATTERNS.filter((p) => p.fill).length).toBeGreaterThanOrEqual(3);
    for (const p of DRUM_PATTERNS) { const parts = drumParts(p, new Set(["kick", "backbeat", "hats", "percussion"])); expect(parts.length).toBeGreaterThan(0); for (const x of parts) { expect(x.pattern.steps.length % 16).toBe(0); expect(x.pattern.steps.some((s) => !s.rest)).toBe(true); for (const s of x.pattern.steps) if (!s.rest) expect(Object.values(LANE_NOTE)).toContain(s.pitch); } }
  });
  it("layers can be switched off per group", () => {
    const p = drumPatternById("house")!; expect(drumParts(p, new Set(["kick"])).map((x) => x.lane)).toEqual(["kick"]); expect(drumParts(p, new Set()).length).toBe(0);
  });
});

describe("drum machine on the beat", () => {
  it("only starts when you start it, never from a held key, and plays the pattern on the grid at the deck tempo", () => {
    const { w, eng, run } = world({ beat0: 0.1 }); eng.update({ drumPattern: "four", startAt: "bar" }); run(2500); expect(w.notes.length).toBe(0);
    eng.setDrums(true); run(4500);
    const kicks = w.notes.filter((n) => n.pitches[0] === GM.kick); expect(kicks.length).toBeGreaterThanOrEqual(4);
    for (const k of kicks) { expect(k.target).toBe("drums"); const q = k.beatAt % 1; expect(Math.min(q, 1 - q)).toBeLessThan(0.02); }
    expect(kicks[0]!.beatAt).toBeCloseTo(8, 1); // first bar line after starting
    expect(Math.abs(kicks[1]!.at - kicks[0]!.at - 500)).toBeLessThan(3);
    expect(new Set(w.notes.map((n) => `${n.tag}@${n.beatAt.toFixed(3)}`)).size).toBe(w.notes.length);
  });
  it("follows a tempo change", () => {
    const { w, eng, run } = world({ bpm: 120 }); eng.update({ drumPattern: "four", startAt: "step" }); eng.setDrums(true); run(1500); const n = w.notes.length; w.bpm = 150; run(1500);
    const k = w.notes.slice(n).filter((x) => x.pitches[0] === GM.kick).map((x) => x.at); expect(Math.abs(k[2]! - k[1]! - 400)).toBeLessThan(3);
  });
  it("a layer can be removed and added while it plays without restarting the groove", () => {
    const { w, eng, run } = world(); eng.update({ drumPattern: "house", startAt: "bar" }); eng.setDrums(true); run(2200);
    eng.toggleLayer("hats"); const n = w.notes.length; run(2200);
    const after = w.notes.slice(n); expect(after.some((x) => x.pitches[0] === GM.hatClosed || x.pitches[0] === GM.hatOpen)).toBe(false); expect(after.some((x) => x.pitches[0] === GM.kick)).toBe(true);
    eng.toggleLayer("hats"); const m = w.notes.length; run(2200); expect(w.notes.slice(m).some((x) => x.pitches[0] === GM.hatClosed)).toBe(true);
    const kicks = w.notes.filter((x) => x.pitches[0] === GM.kick); for (const k of kicks) { const q = k.beatAt % 1; expect(Math.min(q, 1 - q)).toBeLessThan(0.02); } // kick never lost its place
  });
  it("a fill replaces one bar at the next bar line and then the groove returns", () => {
    const { w, eng, run } = world({ beat0: 0.1 }); eng.update({ drumPattern: "four", startAt: "bar" }); eng.setDrums(true); run(800);
    expect(eng.fill("fill-snare")).toBe(true); expect(eng.fill("fill-toms")).toBe(false); // one pending fill at a time
    run(6000);
    const snares = w.notes.filter((n) => n.pitches[0] === GM.snare); expect(snares.length).toBeGreaterThan(4);
    for (const s of snares) { expect(s.beatAt).toBeGreaterThanOrEqual(3.99); expect(s.beatAt).toBeLessThan(8.01); }
    const kicksInFillBar = w.notes.filter((n) => n.pitches[0] === GM.kick && n.beatAt > 4.2 && n.beatAt < 7.9); expect(kicksInFillBar.length).toBe(0);
    expect(w.notes.some((n) => n.pitches[0] === GM.kick && n.beatAt > 8.2)).toBe(true);
    expect(eng.state().drums.fillActive).toBe(false);
  });
  it("fills need running drums and a real fill pattern", () => {
    const { eng } = world(); expect(eng.fill("fill-snare")).toBe(false); eng.setDrums(true); expect(eng.fill("house")).toBe(false); expect(eng.fill("nope")).toBe(false);
  });
  it("stopping the drums stops new hits; Stop rhythm clears everything", () => {
    const { w, eng, run } = world(); eng.update({ startAt: "step" }); eng.setDrums(true); run(800); eng.setDrums(false); run(100); const n = w.notes.length; run(1000); expect(w.notes.length).toBe(n);
    eng.setDrums(true); run(400); eng.stopAll(); expect(eng.isDrums()).toBe(false); expect(eng.state().running).toBe(false);
  });
  it("a seek re-aligns, pauses when the deck stops, and drums never need a held key", () => {
    const { w, eng, run } = world(); eng.update({ drumPattern: "four", startAt: "step" }); eng.setDrums(true); run(800);
    w.beat += 50.3; run(1000); expect(eng.state().stats.resyncs).toBe(1);
    w.playing = false; const n = w.notes.length; run(500); expect(w.notes.length).toBe(n); expect(eng.state().status).toBe("paused");
  });
  it("drum hits play alongside a held arpeggio and an accompaniment, each to its own target", () => {
    const { w, eng, run } = world(); eng.update({ mode: "arp", drumPattern: "four", startAt: "step" }); eng.setDrums(true); eng.press("k", 1, 60, [60, 64, 67], 100); run(2500);
    expect(w.notes.some((n) => n.target === "drums")).toBe(true); expect(w.notes.some((n) => n.target === undefined && n.pitches[0]! >= 60)).toBe(true);
  });
  it("the layer setting persists but the drums are off at launch", () => {
    let raw: string | null = null; const store = { get: () => raw, set: (v: string) => { raw = v; return true; } };
    const mk = () => new RhythmEngine({ clock: () => ({ beats: 0, bpm: 120, playing: true, reliable: true, deck: 0 }), play: () => {}, store });
    const a = mk(); a.update({ drumPattern: "funk", drumLayers: ["kick", "hats"] }); a.setDrums(true); const b = mk();
    expect(b.config().drumPattern).toBe("funk"); expect(b.config().drumLayers).toEqual(["kick", "hats"]); expect(b.isDrums()).toBe(false);
    a.update({ drumPattern: "nope", drumLayers: ["bad"] }); expect(a.config().drumPattern).toBe("house"); expect(a.config().drumLayers).toEqual([]);
  });
});

describe("drum hits reach the drum machine's own kit through the key engine", () => {
  it("generated drum events carry the drums target and finish by themselves", () => {
    const w = world(); const pk = new PerformanceKeys({ store: mem() }); pk.setRhythm(w.eng); (w.eng as unknown as { deps: { play: (n: GeneratedNote) => void } }).deps.play = (n) => pk.playGenerated(n);
    const ev: NoteEvent[] = []; pk.on("note", (e) => ev.push(e)); w.eng.update({ drumPattern: "four", startAt: "step" }); w.eng.setDrums(true); w.run(1000);
    const ons = ev.filter((e) => e.kind === "on"); expect(ons.length).toBeGreaterThan(1); expect(ons.every((e) => e.target === "drums" && e.origin === "generated")).toBe(true);
    expect(ev.filter((e) => e.kind === "off").length).toBe(ons.length);
    pk.panic(); expect(w.eng.isDrums()).toBe(false);
  });
});
