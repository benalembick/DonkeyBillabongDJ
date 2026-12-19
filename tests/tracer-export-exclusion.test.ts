/**
 * Track Tracer must never put reference audio into a production export, the arrangement or a recording.
 * Covers: the real ProductionStudio's offline mix export with a reference open (including playing), the reference
 * link being a pointer only, monitor-only A/B gain, and the engine's routing (speakers only, after the recorder tap).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ProductionStudio } from "../src/production/ProductionStudio";
import { blankProject, migrateProject } from "../src/production/types";
import { DocStore, LocalStorageDocs } from "../src/setstudio/DocStore";
import { TrackTracer } from "../src/tracer/TrackTracer";
import { migrateReference, type ReferenceDoc } from "../src/tracer/types";
import { applyGenerated, defaultApplyOptions } from "../src/tracer/arrangement/apply";
import { generate } from "../src/tracer/arrangement/generate";
import { planFromTemplate } from "../src/tracer/arrangement/plan";
import { STARTER_TEMPLATES } from "../src/tracer/arrangement/templates";

class Param { value = 1; setValueAtTime() { /* */ } linearRampToValueAtTime() { /* */ } setTargetAtTime() { /* */ } cancelScheduledValues() { /* */ } }
class Node { connect(n: unknown) { return n as Node; } disconnect() { /* */ } }
const rendered: { sources: { buffer: unknown }[] } = { sources: [] };
class OfflineContext {
  destination = new Node(); currentTime = 0;
  constructor(public channels: number, public length: number, public sampleRate: number) { rendered.sources = []; }
  createBufferSource() { const s = Object.assign(new Node(), { buffer: null as unknown, start() { /* */ }, stop() { /* */ } }); rendered.sources.push(s); return s; }
  createGain() { return Object.assign(new Node(), { gain: new Param() }); }
  createStereoPanner() { return Object.assign(new Node(), { pan: new Param() }); }
  async startRendering() { const d = new Float32Array(this.length).fill(0.25); return { getChannelData: () => d, numberOfChannels: 2 }; }
}
(globalThis as unknown as { OfflineAudioContext: unknown }).OfflineAudioContext = OfflineContext;

const buffer = (seconds: number) => { const data = new Float32Array(seconds * 100).fill(0.5); return { length: data.length, sampleRate: 100, numberOfChannels: 1, duration: seconds, getChannelData: () => data } as unknown as AudioBuffer; };

function rig() {
  const reads: string[] = []; const saved: { name: string; bytes: number }[] = []; const live = { productionOutputs: 0 };
  const decoded = new Map<ArrayBuffer, AudioBuffer>();
  const audio = {
    decode: async (bytes: ArrayBuffer) => ({ handle: decoded.get(bytes) ?? buffer(4) }),
    createProductionOutput: async () => { live.productionOutputs++; throw new Error("not available in tests"); },
  };
  const platform = {
    readAudio: async (ref: string) => { reads.push(ref); const b = new ArrayBuffer(4); decoded.set(b, buffer(ref.includes("reference") ? 120 : 4)); return b; },
    saveAudioFile: async (name: string, data: ArrayBuffer) => { saved.push({ name, bytes: data.byteLength }); return name; },
  };
  const studio = new ProductionStudio(audio as never, platform as never, {} as never, "tracer-test");
  const storage = new Map<string, string>();
  const tracer = new TrackTracer({
    readBytes: (ref) => studio.sourceBytes(ref), decode: async (bytes) => { const d = await audio.decode(bytes); return { buffer: d.handle, duration: d.handle.duration }; }, hash: async () => "sha256:ref",
    store: new DocStore<ReferenceDoc>("tracerref", new LocalStorageDocs("x.", { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => void storage.set(k, v) }), migrateReference),
    output: async () => { throw new Error("no audio in tests"); }, libraryGrid: () => ({ bpm: 128, firstBeat: 0, confidence: 2, manual: false }), studio, storage: null,
  });
  return { studio, tracer, reads, saved, live };
}
const withoutInstruments = (studio: ProductionStudio) => { for (const t of studio.getState().project.tracks.filter((x) => x.kind === "instrument")) studio.removeTrack(t.id); };

describe("reference audio is excluded from the production", () => {
  it("opening a reference adds no tracks or clips, no undo step, and no project audio", async () => {
    const { studio, tracer } = rig(); const before = JSON.stringify(studio.getState().project.tracks); const undo = studio.getState().undoAvailable;
    await tracer.open({ ref: "/music/reference.wav", trackId: "sha256:ref", title: "Ref", artist: "A" });
    const state = studio.getState();
    expect(JSON.stringify(state.project.tracks)).toBe(before); expect(state.undoAvailable).toBe(undo);
    expect(state.project.tracer).toMatchObject({ ref: "/music/reference.wav", title: "Ref" }); // a pointer only
    expect(JSON.stringify(state.project)).not.toMatch(/"clips":\[\{[^]*reference\.wav/);
  });

  it("the offline mix export renders only arrangement clips even with a reference open and A/B at reference", async () => {
    const { studio, tracer, reads, saved, live } = rig(); withoutInstruments(studio);
    const audioTrack = studio.getState().project.tracks.find((t) => t.kind === "audio")!;
    await studio.addAudio(audioTrack.id, { ref: "/music/my-clip.wav", title: "My clip" }, 0);
    await tracer.open({ ref: "/music/reference.wav", trackId: "sha256:ref", title: "Ref", artist: "A" });
    tracer.setListen("reference"); tracer.setGainDb(6); tracer.setSynced(false); // monitoring state must not matter to a render
    reads.length = 0; await studio.exportMix("wav");
    expect(reads).toEqual([]); // the export never re-reads the reference (the clip was cached)
    expect(rendered.sources).toHaveLength(1); expect(saved).toHaveLength(1); expect(saved[0].bytes).toBeGreaterThan(44);
    expect(live.productionOutputs).toBe(0);
    const clips = studio.getState().project.tracks.flatMap((t) => t.clips); expect(clips.map((c) => c.type === "audio" && c.ref)).toEqual(["/music/my-clip.wav"]);
  });

  it("a project with only a reference exports as an empty arrangement (it is refused, not rendered)", async () => {
    const { studio, tracer } = rig(); withoutInstruments(studio); await tracer.open({ ref: "/music/reference.wav", trackId: "sha256:ref", title: "Ref", artist: "A" });
    await expect(studio.exportMix("wav")).rejects.toThrow(/empty/);
  });

  it("A/B changes only the live monitor level and is not an edit", async () => {
    const { studio } = rig(); const before = JSON.stringify(studio.getState().project); const undo = studio.getState().undoAvailable;
    studio.setMonitorGain(0); studio.setMonitorGain(1);
    expect(JSON.stringify(studio.getState().project)).toBe(before); expect(studio.getState().undoAvailable).toBe(undo);
  });

  it("a long reference lets the transport seek past the arrangement without lengthening the export", () => {
    const { studio } = rig(); const len = studio.duration(); studio.seek(100); expect(studio.getState().position).toBe(len);
    studio.setMonitorMinimum(300); studio.seek(100); expect(studio.getState().position).toBe(100); expect(studio.duration()).toBe(len);
    studio.setMonitorMinimum(0);
  });

  it("a generated arrangement is one undo step, holds no audio, and Undo restores the project exactly", () => {
    const { studio } = rig(); const before = JSON.stringify(studio.getState().project.tracks) + JSON.stringify(studio.getState().project.markers);
    const plan = planFromTemplate(STARTER_TEMPLATES[0], 128); const g = generate(plan, "groove"); const undos = () => (studio as unknown as { undoStack: unknown[] }).undoStack.length; const n = undos();
    studio.editProject((p) => applyGenerated(p, g, defaultApplyOptions()).project, "Arrangement created");
    expect(undos()).toBe(n + 1); const made = studio.getState().project; expect(made.markers.length).toBeGreaterThan(5); expect(made.plan?.sections.length).toBe(plan.sections.length);
    expect(made.tracks.flatMap((t) => t.clips).every((c) => c.type === "midi")).toBe(true); expect(JSON.stringify(made)).not.toMatch(/reference|\.wav/);
    studio.undo(); expect(JSON.stringify(studio.getState().project.tracks) + JSON.stringify(studio.getState().project.markers)).toBe(before); expect(studio.getState().project.plan).toBeUndefined();
  });
  it("ticking a plan task is not an undo step", () => {
    const { studio } = rig(); studio.editProject((p) => applyGenerated(p, generate(planFromTemplate(STARTER_TEMPLATES[0], 128), "guided"), defaultApplyOptions()).project, "make");
    const s = studio.getState().project.plan!.sections[0]; const undos = () => (studio as unknown as { undoStack: unknown[] }).undoStack.length; const n = undos();
    studio.editProject((p) => { p.plan!.sections[0].tasks[0].done = true; return p; }, "tick", false); expect(undos()).toBe(n); expect(studio.getState().project.plan!.sections[0].tasks[0].done).toBe(true); expect(s.tasks[0].done).toBe(false);
  });

  it("Undo and Redo keep what you wrote or ticked in the coach (guide, reference set, plan tasks)", () => {
    const { studio } = rig(); studio.editProject((p) => applyGenerated(p, generate(planFromTemplate(STARTER_TEMPLATES[0], 128), "guided"), defaultApplyOptions()).project, "make");
    studio.editProject((p) => { p.guide = { level: "advanced", steps: {}, notes: [{ id: "n", text: "mine", section: null, at: 1 }], milestones: [], dismissed: [] }; p.references = { items: [{ docId: "tracerref_a", hash: "a", ref: "/a.wav", title: "A", artist: "", role: "primary", addedAt: 1 }] }; p.plan!.sections[1].tasks[0].done = true; return p; }, "tick", false);
    studio.undo(); const undone = studio.getState().project; expect(undone.plan).toBeUndefined(); expect(undone.guide?.notes[0].text).toBe("mine"); expect(undone.references?.items).toHaveLength(1);
    studio.redo(); const redone = studio.getState().project; expect(redone.plan!.sections[1].tasks[0].done).toBe(true); expect(redone.guide?.level).toBe("advanced");
  });
  it("the coach's learning state holds no audio", () => { const { studio } = rig(); studio.editProject((p) => { p.guide = { level: "beginner", steps: {}, notes: [], milestones: [], dismissed: [] }; return p; }, "g", false); expect(JSON.stringify(studio.getState().project)).not.toMatch(/\.wav|sha256/); });
  it("unlinking removes the pointer from the saved project, and old projects load unchanged", async () => {
    const { studio, tracer } = rig(); await tracer.open({ ref: "/music/reference.wav", trackId: "sha256:ref", title: "Ref", artist: "A" });
    expect(migrateProject(JSON.parse(JSON.stringify(studio.getState().project)))?.tracer?.title).toBe("Ref");
    tracer.unlink(); expect(studio.getState().project.tracer).toBeUndefined(); expect(JSON.stringify(studio.getState().project)).not.toContain("reference.wav");
    const legacy = blankProject("Old"); expect(legacy.tracer).toBeUndefined(); expect(migrateProject(JSON.parse(JSON.stringify(legacy)))?.tracer).toBeUndefined();
  });

  it("the reference link survives save and reload of the production project", () => {
    const p = blankProject("Linked"); p.tracer = { docId: "tracerref_x", hash: "x", ref: "/r.wav", title: "R", artist: "A", offset: 1.5, linkedAt: 1 };
    expect(migrateProject(JSON.parse(JSON.stringify(p)))?.tracer).toEqual(p.tracer);
  });
});

describe("engine routing keeps the reference out of recordings and exports", () => {
  const source = readFileSync(join(__dirname, "../src/audio/WebAudioEngine.ts"), "utf8").replace(/\r\n/g, "\n");
  const body = (name: string) => { const start = source.indexOf(`async ${name}(`); const end = source.indexOf("\n  }\n", start); return source.slice(start, end); };
  it("createReferenceOutput connects only to the host speaker gate", () => {
    const ref = body("createReferenceOutput"); expect(ref).toContain("input.connect(this.hostGate)");
    for (const forbidden of ["studioBus", "masterGain", "masterBus", "mixCapture", "cueBus", "headLevel"]) expect(ref).not.toContain(forbidden);
  });
  it("the master recorder and remote-audio tap read the mix before the host gate the reference joins", () => {
    expect(source).toContain("guardOut.connect(this.mixCapture)"); expect(source).toContain("guardOut.connect(hostGate)");
    expect(source.indexOf("guardOut.connect(this.mixCapture)")).toBeLessThan(source.indexOf("guardOut.connect(hostGate)"));
    expect(source).toMatch(/source === "master"\) return this\.guardOut/); // remote taps read guardOut, not the host gate
    expect(source).not.toMatch(/hostGate\.connect\(this\.mixCapture/);
  });
  it("only Track Tracer's wiring uses the reference output, and the production code never imports the service", () => {
    const read = (f: string) => readFileSync(join(__dirname, "..", f), "utf8");
    expect(read("src/app/createApp.ts")).toContain("audio.createReferenceOutput()");
    for (const f of ["src/production/ProductionStudio.ts", "src/production/types.ts"]) { const t = read(f); expect(t).not.toMatch(/createReferenceOutput|from "\.\.\/tracer\/(TrackTracer|timing)"/); expect(t).not.toMatch(/import (?!type)[^;]*from "\.\.\/tracer\//); }
  });
});
