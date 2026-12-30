import { describe, expect, it } from "vitest";
import { KeysAudioRecorder, fileOffsetsSec, type TapSound } from "../src/performance-keys/record/audioRecorder";
import type { TapCapture } from "../src/performance-keys/record/tapCapture";
import type { MixRecordingBridge, MixRecordingEntry } from "../src/recording/types";
import { KEYS_TAPS } from "../src/performance-keys/audio/PerformanceSound";
import { PublishedLibrary, loadPublished, notesToChords, notesToDrumPattern, openTakeInProduction, parseKey, publishAudio, publishSynth, type ProductionPort, type StudioNote } from "../src/performance-keys/record/production";
import { PerformanceRecorder, sanitiseTake, type AudioSession, type Take } from "../src/performance-keys/record/recorder";
import { PresetLibrary } from "../src/performance-keys/audio/library";
import { SamplerLibrary } from "../src/performance-keys/sampler/library";

// ───────── fakes ─────────
function fakeBridge() {
  const files = new Map<string, { name: string; tap?: { id: string; label: string; group: string }; chunks: number; frames: number }>(); let n = 0; const starts: unknown[] = [];
  const bridge: MixRecordingBridge = {
    async start(c) { starts.push(c); const id = `rec${++n}`; files.set(id, { name: c.name, tap: c.tap, chunks: 0, frames: 0 }); return { id, path: `/rec/${id}.wav`, destination: "/rec", availableBytes: 1e9 }; },
    chunk(id, _d, frames) { const f = files.get(id)!; f.chunks++; f.frames += frames; },
    async status() { return { bufferedBytes: 0, droppedSamples: 0, error: null, availableBytes: 1e9 }; },
    async stop(id, m) { const f = files.get(id)!; return { id, name: f.name, path: `/rec/${id}.wav`, createdAt: 1, durationMs: m.durationMs, sampleRate: 48000, channels: 2, format: "wav", bytes: f.frames * 4, peak: m.peak, droppedSamples: 0, ...(f.tap ? { tap: f.tap } : {}) } as MixRecordingEntry; },
    async list() { return []; }, async remove() { return true; }, async reveal() { /* none */ },
  };
  return { bridge, files, starts };
}
function fakeCapture(startFrame: number) {
  let listener: ((d: Float32Array, f: number) => void) | null = null; let disposed = false;
  const cap: TapCapture = { getStatus: () => ({ sampleRate: 48000 }), startMasterCapture: (l) => { listener = l; }, pauseMasterCapture: () => undefined, resumeMasterCapture: () => undefined, stopMasterCapture: async () => { listener = null; }, dispose: () => { disposed = true; } };
  return { cap, push: (frames: number, amp = 0.5) => { const d = new Float32Array(frames * 2).fill(amp); listener?.(d, startFrame); startFrame += frames; }, get disposed() { return disposed; }, get live() { return listener !== null; } };
}
function rig(opts: { missing?: string[]; ctxTime?: number } = {}) {
  const { bridge, files, starts } = fakeBridge(); const caps: ReturnType<typeof fakeCapture>[] = []; const ctx = { sampleRate: 48000, currentTime: opts.ctxTime ?? 10 };
  const sound: TapSound = { tapContext: () => ctx as unknown as BaseAudioContext, tapNode: (id) => (opts.missing?.includes(id) ? null : ({ id } as unknown as AudioNode)), prepare: async () => undefined, graphGen: 1 };
  let t = 1000;
  const rec = new KeysAudioRecorder(sound, bridge, () => { const c = fakeCapture(480000 + caps.length * 128); caps.push(c); return c.cap; }, () => t);
  return { rec, files, starts, caps, ctx, sound, advance: (ms: number) => { t += ms; } };
}

describe("Keys audio recording", () => {
  it("records several taps together as separate files, none until started", async () => {
    const r = rig(); expect(r.starts.length).toBe(0); expect(r.rec.state().state).toBe("idle");
    expect(await r.rec.start(["keys-post", "synth-dry", "synth-wet", "drums"], "Gig")).toBeNull();
    expect(r.rec.isRecording()).toBe(true); expect(r.starts.length).toBe(4);
    expect((r.starts as { tap: { id: string; group: string } }[]).map((s) => s.tap.id).sort()).toEqual(["drums", "keys-post", "synth-dry", "synth-wet"]);
    expect(new Set((r.starts as { tap: { group: string } }[]).map((s) => s.tap.group)).size).toBe(1); // one session
    r.caps.forEach((c) => c.push(4096)); r.advance(2000);
    r.ctx.currentTime = 10; r.rec.markTake();
    const s = (await r.rec.stop())!;
    expect(s.files.map((f) => f.tap).sort()).toEqual(["drums", "keys-post", "synth-dry", "synth-wet"]);
    expect(s.files.find((f) => f.tap === "synth-dry")).toMatchObject({ wet: "dry", fader: "pre" }); expect(s.files.find((f) => f.tap === "keys-post")).toMatchObject({ wet: "mixed", fader: "post" });
    expect(r.caps.every((c) => c.disposed && !c.live)).toBe(true); expect(r.rec.state().state).toBe("idle");
  });
  it("shares one timebase: per-file start frames and the take's lead into the audio", async () => {
    const r = rig({ ctxTime: 10.5 }); await r.rec.start(["keys-post", "sampler"], "x"); r.caps.forEach((c) => c.push(4096)); r.rec.markTake();
    const s = (await r.rec.stop())!; const a = s.files.find((f) => f.tap === "keys-post")!, b = s.files.find((f) => f.tap === "sampler")!;
    expect(a.startFrame).toBe(480000); expect(b.startFrame).toBe(480128);
    const off = fileOffsetsSec(s); expect(off.get(a.recordingId)).toBe(0); expect(off.get(b.recordingId)).toBeCloseTo(128 / 48000, 6);
    expect(s.takeLeadSec).toBeCloseTo(10.5 - 480000 / 48000, 3); // the take began 0.5 s into the audio
  });
  it("skips unavailable taps with a message, and refuses to start with nothing to record", async () => {
    const r = rig({ missing: ["drums"] }); await r.rec.start(["keys-post", "drums"], "x"); r.caps[0]!.push(2048); const s = (await r.rec.stop())!;
    expect(s.files.length).toBe(1); expect(s.warnings.join(" ")).toMatch(/Drum machine: not available/);
    const none = rig({ missing: ["drums"] }); expect(await none.rec.start(["drums"], "x")).toMatch(/not available|Nothing/); expect(none.rec.state().state).toBe("idle");
    expect(await rig().rec.start([], "x")).toMatch(/at least one/);
  });
  it("needs the desktop writer, rejects a second start, and warns when the graph was rebuilt", async () => {
    const noBridge = new KeysAudioRecorder({ tapContext: () => ({ sampleRate: 48000, currentTime: 0 }) as unknown as BaseAudioContext, tapNode: () => ({}) as AudioNode, prepare: async () => undefined, graphGen: 1 }, null, () => null);
    expect(await noBridge.start(["keys-post"], "x")).toMatch(/desktop/);
    const r = rig(); await r.rec.start(["keys-post"], "x"); expect(await r.rec.start(["keys-post"], "x")).toMatch(/already/);
    r.sound.graphGen = 2; await new Promise((res) => setTimeout(res, 300)); r.caps[0]!.push(2048); const s = (await r.rec.stop())!; expect(s.warnings.join(" ")).toMatch(/rebuilt/);
  });
  it("without a take mark the audio says it has no shared start", async () => {
    const r = rig(); await r.rec.start(["keys-post"], "x"); r.caps[0]!.push(2048); const s = (await r.rec.stop())!; expect(s.takeLeadSec).toBe(0); expect(s.warnings.join(" ")).toMatch(/No take/);
  });
  it("lists the wet/dry and fader position of every tap", () => { for (const t of KEYS_TAPS) { expect(t.includes.length).toBeGreaterThan(10); expect(["dry", "wet", "mixed"]).toContain(t.wet); } expect(KEYS_TAPS.length).toBe(6); });
});

describe("take audio persistence", () => {
  it("keeps and sanitises the audio session on a take", () => {
    const store = { v: "" as string | null, get() { return this.v; }, set(x: string) { this.v = x; return true; } };
    const rec = new PerformanceRecorder({ on: () => () => undefined } as never, { beat: () => 0, bpm: () => 120, key: () => "8A", deck: () => 0, instrument: () => "Piano" }, store, { get: () => null, set: () => true });
    rec.start("t"); const t = rec.stop()!;
    const session: AudioSession = { id: "s", sampleRate: 48000, startedAt: 1, takeLeadSec: 0.25, files: [{ tap: "keys-post", label: "Keys", includes: "all", wet: "mixed", fader: "post", recordingId: "r1", path: "/a.wav", startFrame: 10, frames: 100, durationMs: 5, peak: 0.5, droppedSamples: 0 }], warnings: ["w"] };
    expect(rec.attachAudio(t.id, session)).toBe(true);
    const again = new PerformanceRecorder({ on: () => () => undefined } as never, { beat: () => 0, bpm: () => 120, key: () => null, deck: () => null, instrument: () => "" }, store, { get: () => null, set: () => true });
    expect(again.get(t.id)!.audio!.files[0]).toMatchObject({ tap: "keys-post", recordingId: "r1", startFrame: 10 }); expect(again.get(t.id)!.audio!.takeLeadSec).toBe(0.25);
    expect(sanitiseTake({ id: "x", audio: { id: "a", files: [{ nope: 1 }] } })!.audio!.files).toEqual([]);
    expect(sanitiseTake({ id: "x", audio: "bad" })!.audio).toBeUndefined();
  });
});

// ───────── Production Studio hand-off ─────────
function fakeStudio() {
  const log: string[] = []; const tracks: { id: string; name: string; kind: string; clips: { start: number; duration: number; id?: string; muted?: boolean; offset?: number; notes?: StudioNote[] }[] }[] = [];
  const project = { bpm: 100, name: "Old", tracks, markers: [] as { id: string; time: number; label: string }[], key: undefined as unknown }; let sel: string | null = null; let n = 0; const clips = new Map<string, { start: number; duration: number; muted?: boolean; offset?: number }>(); const stored = new Map<string, number>();
  const port: ProductionPort = {
    getState: () => ({ project, selectedClipId: sel }),
    newProject() { log.push("new"); tracks.length = 0; project.markers = []; project.bpm = 120; project.name = "Untitled"; },
    updateProject(p) { log.push(`update ${JSON.stringify(p)}`); Object.assign(project, p); },
    addInstrumentTrack(_t, o) { const id = `t${++n}`; tracks.push({ id, name: o?.name ?? "Synth", kind: "instrument", clips: [] }); return id; },
    addMidiClip(trackId, c) { const id = `m${++n}`; const t = tracks.find((x) => x.id === trackId)!; const clip = { id, start: c.start, duration: c.duration, notes: c.notes }; t.clips.push(clip); clips.set(id, clip); return id; },
    addTrack(name) { const id = `t${++n}`; tracks.push({ id, name: name ?? "Audio", kind: "audio", clips: [] }); return id; },
    async storeAudio(ref, wav) { stored.set(ref, wav.byteLength); },
    async addAudio(trackId, item, start) { const id = `a${++n}`; const clip = { id, start, duration: 4, offset: 0 }; tracks.find((x) => x.id === trackId)!.clips.push(clip); clips.set(id, clip); sel = id; log.push(`audio ${item.ref}`); },
    editClip(id, patch) { Object.assign(clips.get(id)!, patch); },
    editProject(change) { Object.assign(project, change(project)); },
  };
  return { port, project, tracks, clips, log, stored };
}
const mkTake = (over: Partial<Take> = {}): Take => ({ id: "take.1", name: "Gig take", createdAt: Date.UTC(2026, 11, 30), durationMs: 8000, bpm: 126, barOffset: 0, key: "8A", instrument: "Soft Piano", deck: 0,
  notes: [{ id: 1, start: 0, len: 1, pitch: 60, vel: 90, src: "played" }, { id: 2, start: 1, len: 0.5, pitch: 64, vel: 80, src: "generated" }], input: [{ id: 1, start: 0, len: 1, pitch: 48, vel: 90, src: "played" }],
  events: [{ ms: 0, kind: "marker", text: "Recording started" }, { ms: 1000, kind: "marker", text: "Instrument: Organ" }, { ms: 500, kind: "cc", text: "pk.cutoff", target: "pk.cutoff", value: 0.4 }, { ms: 900, kind: "cc", text: "pk.cutoff", target: "pk.cutoff", value: 0.6 }], ...over });
const session: AudioSession = { id: "S1", sampleRate: 48000, startedAt: 1, takeLeadSec: 0.5, warnings: ["an audio warning"], files: [
  { tap: "keys-post", label: "Keys output", includes: "all", wet: "mixed", fader: "post", recordingId: "r1", path: "/r1.wav", startFrame: 1000, frames: 10, durationMs: 100, peak: 0.5, droppedSamples: 0 },
  { tap: "synth-dry", label: "Instrument, dry", includes: "dry", wet: "dry", fader: "pre", recordingId: "r2", path: "/r2.wav", startFrame: 1000 + 4800, frames: 10, durationMs: 100, peak: 0.5, droppedSamples: 3 }] };

describe("Open in Production Studio", () => {
  const read = async (id: string) => new ArrayBuffer(id === "r1" ? 100 : 200);
  it("creates a project with the take's tempo and key, editable MIDI, aligned audio and provenance", async () => {
    const s = fakeStudio();
    const res = await openTakeInProduction(s.port, mkTake({ audio: session }), { mode: "new", midi: "sounded", audio: "all", readAudio: read });
    expect(res.ok).toBe(true); expect(s.log[0]).toBe("new");
    expect(s.project.bpm).toBe(126); expect(s.project.name).toBe("Gig take"); expect(s.project.key).toEqual({ root: 9, scale: "minor" }); // 8A = A minor
    const midi = s.tracks.find((t) => t.kind === "instrument")!; expect(midi.clips[0]!.notes!.length).toBe(2); expect(midi.clips[0]!.notes![0]).toMatchObject({ pitch: 60, start: 0, duration: 1, velocity: 90 });
    expect(midi.clips[0]!.notes![1]!.channel).toBe(1); // generated notes are flagged on channel 2, still ordinary notes
    const audio = s.tracks.filter((t) => t.kind === "audio"); expect(audio.length).toBe(2); expect(s.stored.get("production-recording://pk-S1-keys-post")).toBe(100);
    // the take's beat 0 is 0.5 s into the first file → the clip starts 0.5 s in; the second file starts 0.1 s later so it is 0.4 s in
    expect(audio[0]!.clips[0]).toMatchObject({ start: 0, offset: 0.5 }); expect(audio[1]!.clips[0]!.offset).toBeCloseTo(0.4, 3);
    expect(s.project.markers.some((m) => m.label.includes("Performance Keys: Gig take") && m.label.includes("126 BPM") && m.label.includes("Soft Piano"))).toBe(true);
    expect(s.project.markers.some((m) => m.label === "Instrument: Organ")).toBe(true); expect(s.project.markers.some((m) => m.label === "Recording started")).toBe(false);
  });
  it("says what could not be carried over instead of dropping it silently", async () => {
    const s = fakeStudio(); const res = await openTakeInProduction(s.port, mkTake({ audio: session }), { mode: "new", midi: "both", audio: "all", readAudio: read });
    const text = res.notTransferred.join(" | "); expect(text).toMatch(/2 knob/); expect(text).toMatch(/Soft Piano/); expect(text).toMatch(/Deck A/);
    expect(res.warnings.join(" ")).toMatch(/an audio warning/); expect(res.warnings.join(" ")).toMatch(/3 samples were dropped/); expect(res.warnings.join(" ")).toMatch(/arpeggiator, rhythm or drum/);
    const pressed = s.tracks.find((t) => t.name.startsWith("Keys pressed"))!; expect(pressed.clips[0]!.muted).toBe(true); // raw presses kept separately, muted
    const unknownKey = fakeStudio(); const r2 = await openTakeInProduction(unknownKey.port, mkTake({ key: "H#" }), { mode: "new", midi: "sounded", audio: "none" }); expect(r2.notTransferred.join(" ")).toMatch(/“H#” could not be read/);
  });
  it("adds after existing material and warns when the tempo differs; audio files that fail are reported", async () => {
    const s = fakeStudio(); s.tracks.push({ id: "x", name: "Old", kind: "audio", clips: [{ start: 0, duration: 20 }] });
    const res = await openTakeInProduction(s.port, mkTake({ audio: session }), { mode: "add", midi: "sounded", audio: ["keys-post"], readAudio: async () => { throw new Error("gone"); } });
    expect(s.log).not.toContain("new"); expect(s.project.bpm).toBe(100); expect(res.warnings.join(" ")).toMatch(/100 BPM.*played at 126/);
    expect(s.tracks.find((t) => t.name.startsWith("Keys:"))!.clips[0]!.start).toBe(20); expect(res.warnings.join(" ")).toMatch(/could not be opened \(gone\)/);
  });
  it("brings MIDI only when audio can't be read, and reports a take with no audio", async () => {
    const s = fakeStudio(); const r = await openTakeInProduction(s.port, mkTake({ audio: session }), { mode: "new", midi: "sounded", audio: "all" }); expect(r.ok).toBe(true); expect(r.warnings.join(" ")).toMatch(/only the MIDI/);
    const r2 = await openTakeInProduction(fakeStudio().port, mkTake(), { mode: "new", midi: "sounded", audio: ["keys-post"] }); expect(r2.warnings.join(" ")).toMatch(/no recorded audio/);
  });
  it("parses Camelot and named keys, and nothing else", () => { expect(parseKey("8B")).toEqual({ root: 0, scale: "major" }); expect(parseKey("A minor")).toEqual({ root: 9, scale: "minor" }); expect(parseKey("nope")).toBeNull(); expect(parseKey(null)).toBeNull(); });
});

// ───────── publish to Performance Keys ─────────
const mem = () => { const st = { v: null as string | null }; return { get: () => st.v, set: (x: string) => { st.v = x; return true; }, st }; };
const notes = (list: [number, number, number][]) => list.map(([start, duration, pitch]) => ({ start, duration, pitch, velocity: 100 }));
describe("Publish to Performance Keys", () => {
  it("publishes MIDI kinds with metadata, patterns and provenance, and persists them", () => {
    const store = mem(); const lib = new PublishedLibrary(store);
    const arp = lib.publishMidi("arpeggio", "Up arp", notes([[0, 0.25, 60], [0.25, 0.25, 64], [0.5, 0.25, 67], [0.75, 0.25, 72]]), { bpm: 124, key: "A minor", project: "Song", clipId: "c1" });
    expect(arp.ok && arp.resource.pattern!.role === "arp" && arp.resource.pattern!.steps.length >= 4).toBe(true); if (arp.ok) expect(arp.resource).toMatchObject({ kind: "arpeggio", bpm: 124, key: "A minor", provenance: { project: "Song", item: "c1" } });
    const drums = lib.publishMidi("drum-pattern", "Beat", notes([[0, 0.1, 36], [1, 0.1, 38], [2, 0.1, 36], [2, 0.1, 42]]), { bpm: 120, key: null, project: "S", clipId: "c2" });
    if (drums.ok) { const p = drums.resource.pattern!; expect(p.role).toBe("drum"); expect(p.steps[0]!.pitch).toBe(36); expect(p.steps[4]!.pitch).toBe(38); expect(p.steps[8]!.rest).toBeFalsy(); }
    const ch = lib.publishMidi("chord-progression", "Prog", notes([[0, 4, 60], [0, 4, 64], [0, 4, 67], [4, 4, 65], [4, 4, 69], [4, 4, 72]]), { bpm: 120, key: null, project: "S", clipId: "c3" });
    if (ch.ok) expect(ch.resource.chords).toEqual([{ start: 0, len: 4, pitches: [60, 64, 67] }, { start: 4, len: 4, pitches: [65, 69, 72] }]);
    expect(lib.publishMidi("chord-progression", "x", notes([[0, 1, 60], [1, 1, 62]]), { bpm: 120, key: null, project: "S", clipId: "c" })).toMatchObject({ ok: false });
    expect(lib.publishMidi("midi-clip", "x", [], { bpm: 1, key: null, project: "S", clipId: "c" })).toMatchObject({ ok: false });
    expect(lib.publishMidi("audio-loop", "x", notes([[0, 1, 60]]), { bpm: 1, key: null, project: "S", clipId: "c" })).toMatchObject({ ok: false });
    expect(new PublishedLibrary(store).list().length).toBe(3); // survives a restart
    expect(notesToChords(notes([[0, 1, 60], [0.01, 1, 64]]).map((n) => ({ start: n.start, len: n.duration, pitch: n.pitch }))).length).toBe(1);
    expect(notesToDrumPattern([], "x")).toBeNull();
  });
  it("loads published resources into Rhythm and the Recorder, and refuses when a dependency is gone", () => {
    const lib = new PublishedLibrary(mem()); const r = lib.publishMidi("melody", "Lead", notes([[0, 0.5, 60], [0.5, 0.5, 62], [1, 1, 64]]), { bpm: 128, key: "C major", project: "Song", clipId: "c" }); if (!r.ok) throw new Error("x");
    const saved: unknown[] = [], takes: Take[] = [];
    const ports = { savePattern: (p: never) => { saved.push(p); return p; }, addTake: (t: Take) => takes.push(t), hasSample: () => true, hasPreset: () => true };
    const out = loadPublished(r.resource, ports as never); expect(out.ok).toBe(true); expect(saved.length).toBe(1); expect(takes[0]).toMatchObject({ bpm: 128, key: "C major", name: "Lead" }); expect(takes[0]!.notes.length).toBe(3);
    const needs = { ...r.resource, deps: ["u.gone"] }; expect(loadPublished(needs, { ...ports, hasSample: () => false, hasPreset: () => false } as never)).toMatchObject({ ok: false, message: expect.stringMatching(/u\.gone/) });
  });
  it("publishes audio as a loop that follows the deck tempo and as a pad kit cut at its hits", async () => {
    const samples = new SamplerLibrary(mem()); const lib = new PublishedLibrary(mem()); const rate = 22050;
    const clip = new Float32Array(rate * 2); for (const t of [0, 0.5, 1, 1.5]) for (let i = 0; i < 2000; i++) clip[Math.round(t * rate) + i] = 0.8 * Math.exp(-i / 400) * Math.sin(i * 0.3);
    const loop = await publishAudio("audio-loop", samples, lib, { sampleRate: rate, channels: [clip, clip] }, { name: "Loop", bpm: 120, key: "8A", project: "Song", clipId: "c", beats: 4 });
    expect(loop.ok).toBe(true); if (loop.ok) { const setup = samples.setup(loop.resource.setupId!)!; expect(setup).toMatchObject({ kind: "pitch", loop: true, remix: { mode: "independent", sampleBpm: 120, targetBpm: "deck" } }); expect(samples.getSample(loop.resource.sampleId!)!.info!.captureKind).toBe("file"); expect(loop.resource.deps).toEqual([loop.resource.sampleId]); }
    const kit = await publishAudio("sample-kit", samples, lib, { sampleRate: rate, channels: [clip] }, { name: "Hits", bpm: null, key: null, project: "Song", clipId: "c2" });
    expect(kit.ok).toBe(true); if (kit.ok) { const k = samples.setup(kit.resource.setupId!)!; expect(k.kind).toBe("kit"); expect(k.pads.length).toBeGreaterThanOrEqual(3); expect(k.pads.every((p) => p.sampleId === kit.resource.sampleId)).toBe(true); expect(samples.allSetups().filter((s) => s.name.includes("(slices)")).length).toBe(0); }
    expect(await publishAudio("audio-loop", samples, lib, { sampleRate: rate, channels: [] }, { name: "x", bpm: null, key: null, project: "p", clipId: "c" })).toMatchObject({ ok: false });
  });
  it("publishes a Studio synth track as a Keys instrument that sounds like its settings", () => {
    const presets = new PresetLibrary(mem()); const lib = new PublishedLibrary(mem());
    const r = publishSynth(presets, lib, { oscillator: "sawtooth", attack: 0.02, decay: 0.3, sustain: 0.6, release: 0.5, cutoff: 3000, resonance: 4, detune: 12, glide: 0, volume: 0.8 }, "Studio saw", { project: "Song", trackId: "t1" });
    expect(r.ok).toBe(true); if (r.ok) { const p = presets.get(r.resource.presetId!)!; expect(p.name).toBe("Studio saw"); expect(p.layers[0]).toMatchObject({ wave: "sawtooth", wave2: "sawtooth", detune2: 12 }); expect(p.layers[0]!.env).toMatchObject({ a: 0.02, s: 0.6, r: 0.5 }); expect(p.layers[0]!.filter.cutoff).toBe(3000); expect(p.factory).toBe(false); expect(r.resource.deps).toEqual([p.id]); }
  });
});
