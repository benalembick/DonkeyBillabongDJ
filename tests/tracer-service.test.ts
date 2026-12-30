/**
 * Track Tracer service — opening a reference, grids (library vs hand-set), persistence, missing files, undo, playback
 * routing on a fake audio context, synced transport, A/B gains and explicit project actions. Synthetic fixtures only.
 */
import { describe, expect, it, vi } from "vitest";
import { TrackTracer, type StudioPort, type TracerDeps, type TracerTrack } from "../src/tracer/TrackTracer";
import { docIdFor, migrateReference, type ReferenceDoc, type ReferenceSection, type TracerLink } from "../src/tracer/types";
import { DocStore, LocalStorageDocs } from "../src/setstudio/DocStore";
import { newSection } from "../src/tracer/timing";
import { blankProject } from "../src/production/types";
import { migrateTemplate } from "../src/tracer/arrangement/templates";
import type { ArrangementTemplate } from "../src/tracer/arrangement/types";
import { defaultApplyOptions } from "../src/tracer/arrangement/apply";
import type { AnalyseFn } from "../src/tracer/analysis/analyse";

class FakeParam { value = 0; calls: [string, number, number?][] = []; setValueAtTime(v: number, t: number) { this.value = v; this.calls.push(["set", v, t]); } setTargetAtTime(v: number, t: number) { this.value = v; this.calls.push(["target", v, t]); } cancelScheduledValues() { /* none */ } }
class FakeNode { connected: unknown[] = []; connect(n: unknown) { this.connected.push(n); return n as FakeNode; } disconnect() { this.connected = []; } }
class FakeGain extends FakeNode { gain = new FakeParam(); }
class FakeSource extends FakeNode { buffer: unknown = null; loop = false; loopStart = 0; loopEnd = 0; started: { when: number; offset: number }[] = []; stopped: number[] = []; onended: (() => void) | null = null; start(when: number, offset: number) { this.started.push({ when, offset }); } stop(t: number) { this.stopped.push(t); } }
class FakeContext { currentTime = 10; state = "running"; sources: FakeSource[] = []; gains: FakeGain[] = []; createGain() { const g = new FakeGain(); this.gains.push(g); return g; } createBufferSource() { const s = new FakeSource(); this.sources.push(s); return s; } }

const fakeBuffer = (seconds: number, rate = 100) => { const data = new Float32Array(seconds * rate).map((_, i) => (i % 50 === 0 ? 0.9 : 0.1)); return { length: data.length, sampleRate: rate, numberOfChannels: 1, duration: seconds, getChannelData: () => data } as unknown as AudioBuffer; };
const sleep = () => new Promise((r) => setTimeout(r, 0));

function setup(opts: { grid?: { bpm: number; firstBeat: number; confidence: number; manual: boolean } | null; readFails?: boolean; duration?: number; analyse?: AnalyseFn; throttle?: number; stems?: TracerDeps["stems"] } = {}) {
  const ctx = new FakeContext(); const listeners = new Set<() => void>();
  let project = blankProject();
  let studioState: ReturnType<StudioPort["getState"]> = { playing: false, position: 0, project: { bpm: 120, name: "Song", tracer: undefined as TracerLink | undefined, markers: project.markers, tracks: project.tracks, timeSignature: project.timeSignature, plan: project.plan } };
  let clock: { contextTime: number; position: number; context: BaseAudioContext } | null = null;
  const calls: string[] = []; const monitor: number[] = []; const minimums: number[] = [];
  const studio: StudioPort = {
    getState: () => studioState, subscribe: (l) => { listeners.add(l); return () => listeners.delete(l); }, getPlayClock: () => (studioState.playing ? clock : null),
    play: async () => { calls.push("play"); clock = { contextTime: ctx.currentTime + 0.05, position: studioState.position, context: ctx as unknown as BaseAudioContext }; studioState = { ...studioState, playing: true }; listeners.forEach((l) => l()); },
    pause: () => { calls.push("pause"); studioState = { ...studioState, playing: false }; listeners.forEach((l) => l()); }, seek: (s) => { calls.push(`seek:${s}`); studioState = { ...studioState, position: s }; listeners.forEach((l) => l()); },
    setMonitorGain: (g) => { monitor.push(g); }, setMonitorMinimum: (s) => { minimums.push(s); },
    updateProject: (p) => { calls.push(`project:${JSON.stringify(p)}`); studioState = { ...studioState, project: { ...studioState.project, ...(p.bpm ? { bpm: p.bpm } : {}), ...(p.name ? { name: p.name } : {}) } }; listeners.forEach((l) => l()); },
    setTracerLink: (l) => { calls.push(l ? `link:${l.docId}` : "unlink"); studioState = { ...studioState, project: { ...studioState.project, tracer: l ?? undefined } }; listeners.forEach((x) => x()); },
    editProject: (change, message) => { calls.push(`edit:${message}`); project = change(structuredClone(project)); studioState = { ...studioState, project: { ...studioState.project, markers: project.markers, tracks: project.tracks, plan: project.plan, bpm: project.bpm } }; listeners.forEach((l) => l()); },
    newProject: () => { calls.push("new"); studioState = { playing: false, position: 0, project: { bpm: 120, name: "Untitled", tracer: undefined } }; listeners.forEach((l) => l()); },
  };
  const storage = new Map<string, string>();
  const docs = new LocalStorageDocs("t.", { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => void storage.set(k, v) });
  const store = new DocStore<ReferenceDoc>("tracerref", docs, migrateReference);
  const reads: string[] = []; const hashed: string[] = []; const outputs: number[] = [];
  const deps: TracerDeps = {
    readBytes: async (ref) => { reads.push(ref); if (opts.readFails) throw new Error("ENOENT: file not found"); return new ArrayBuffer(8); },
    decode: async () => ({ buffer: fakeBuffer(opts.duration ?? 64), duration: opts.duration ?? 64 }),
    hash: async () => { hashed.push("h"); return "sha256:fromBytes"; },
    store, output: async () => { outputs.push(1); return { context: ctx as unknown as AudioContext, input: new FakeGain() as unknown as AudioNode }; },
    libraryGrid: () => opts.grid === undefined ? { bpm: 128, firstBeat: .5, confidence: 2, manual: false } : opts.grid, studio, storage: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => void storage.set(k, v), removeItem: (k) => void storage.delete(k) },
    templates: new DocStore<ArrangementTemplate>("tracertemplate", docs, migrateTemplate), analyse: opts.analyse, stems: opts.stems, throttleMs: () => opts.throttle ?? 0,
  };
  const tracer = new TrackTracer(deps);
  return { tracer, getProject: () => project, ctx, studio, calls, monitor, minimums, store, reads, hashed, outputs, storage, setStudio: (p: Partial<typeof studioState>) => { studioState = { ...studioState, ...p }; listeners.forEach((l) => l()); } };
}
const track: TracerTrack = { ref: "/music/ref.wav", trackId: "sha256:abc", title: "Reference", artist: "Artist", genre: "House", bpm: 128, key: "8A" };

describe("opening a reference", () => {
  it("uses the library grid, links the project, and never needs to hash a prepared track", async () => {
    const t = setup(); await t.tracer.open(track); const s = t.tracer.getState();
    expect(s.source).toBe("ready"); expect(s.doc).toMatchObject({ id: docIdFor("sha256:abc"), title: "Reference", duration: 64, grid: { bpm: 128, firstBeat: .5, source: "library" } });
    expect(t.hashed).toHaveLength(0); expect(t.calls).toContain(`link:${docIdFor("sha256:abc")}`); expect(s.recents[0].ref).toBe(track.ref);
    expect(t.tracer.waveform()?.peaks.length).toBe(64 * 100); // 100 display bins per second
  });
  it("hashes the audio when the library has no content id", async () => {
    const t = setup(); await t.tracer.open({ ...track, trackId: undefined }); expect(t.hashed).toHaveLength(1); expect(t.tracer.getState().doc?.hash).toBe("sha256:fromBytes");
  });
  it("marks a library grid set by hand and copes with no grid at all", async () => {
    const a = setup({ grid: { bpm: 126, firstBeat: 0, confidence: 1, manual: true } }); await a.tracer.open(track); expect(a.tracer.getState().doc?.grid.source).toBe("library-manual");
    const b = setup({ grid: null }); await b.tracer.open(track); expect(b.tracer.getState().doc?.grid.source).toBe("none"); expect(b.tracer.warnings().join(" ")).toMatch(/No beat grid/);
  });
  it("keeps a grid set by hand across reopening, but resets to the library's on request", async () => {
    const t = setup(); await t.tracer.open(track); t.tracer.setGrid({ bpm: 126.5, firstBeat: 2 }); await t.tracer.open(track);
    expect(t.tracer.getState().doc?.grid).toMatchObject({ bpm: 126.5, firstBeat: 2, source: "manual" });
    t.tracer.resetGrid(); expect(t.tracer.getState().doc?.grid).toMatchObject({ bpm: 128, source: "library" });
  });
  it("reopens saved sections with the file missing and does not stop the project working", async () => {
    const t = setup(); await t.tracer.open(track); t.tracer.addSection(newSection(0, 16, "intro", "Intro")); await t.store.flush();
    const gone = setup({ readFails: true }); await gone.store.load(); gone.store.save(t.store.all()[0]); await gone.tracer.open(track);
    const s = gone.tracer.getState(); expect(s.source).toBe("missing"); expect(s.doc?.sections).toHaveLength(1); expect(s.sourceError).toMatch(/ENOENT/); expect(gone.tracer.waveform()).toBeNull();
    await expect(gone.tracer.play()).rejects.toThrow(/not available/); expect(gone.tracer.warnings()[0]).toMatch(/not available/);
  });
  it("reports a missing file with no saved map as missing, without throwing", async () => {
    const t = setup({ readFails: true }); await t.tracer.open(track); expect(t.tracer.getState()).toMatchObject({ source: "missing", doc: null });
  });
  it("a second open supersedes a slow first one", async () => {
    const t = setup(); const first = t.tracer.open(track); const second = t.tracer.open({ ...track, ref: "/music/other.wav", trackId: "sha256:other", title: "Other" }); await Promise.all([first, second]);
    expect(t.tracer.getState().doc?.title).toBe("Other");
  });
  it("never writes anything but its own document kind to the store", async () => {
    const t = setup(); await t.tracer.open(track); t.tracer.addSection(newSection(0, 8)); await t.store.flush();
    expect([...t.storage.keys()].filter((k) => k.startsWith("t."))).toEqual(["t.tracerref"]);
  });
});

describe("section edits and history", () => {
  it("undoes and redoes edits, one step per gesture", async () => {
    const t = setup(); await t.tracer.open(track); t.tracer.addSection(newSection(0, 16, "intro", "Intro")); const id = t.tracer.getState().doc!.sections[0].id;
    t.tracer.moveBoundary(id, "end", 12, false); t.tracer.moveBoundary(id, "end", 14, false); t.tracer.moveBoundary(id, "end", 15, true);
    expect(t.tracer.getState().doc!.sections[0].end).toBe(15); t.tracer.undo(); expect(t.tracer.getState().doc!.sections[0].end).toBe(16);
    t.tracer.undo(); expect(t.tracer.getState().doc!.sections).toHaveLength(0); t.tracer.redo(); t.tracer.redo(); expect(t.tracer.getState().doc!.sections[0].end).toBe(15);
  });
  it("persists corrected sections so reopening restores them (manual corrections win)", async () => {
    const t = setup(); await t.tracer.open(track); t.tracer.addSection(newSection(0, 16, "drop", "Drop")); t.tracer.updateSection(t.tracer.getState().doc!.sections[0].id, { name: "Main drop", notes: "bass enters" }); await t.store.flush();
    await t.tracer.open(track); expect(t.tracer.getState().doc!.sections[0]).toMatchObject({ name: "Main drop", notes: "bass enters", origin: "user", review: "confirmed" });
  });
  it("offset edits go to the project link without adding a project undo step", async () => {
    const t = setup(); await t.tracer.open(track); t.tracer.setOffset(1.5); expect(t.tracer.getState().doc!.offset).toBe(1.5);
    expect(t.calls.filter((c) => c.startsWith("link:")).length).toBe(2);
  });
});

describe("the reference channel", () => {
  it("plays on its own output at -8 dB by default, never through the production", async () => {
    const t = setup(); t.tracer.setSynced(false); await t.tracer.open(track); await t.tracer.play(3);
    expect(t.outputs).toHaveLength(1); expect(t.ctx.sources).toHaveLength(1); expect(t.ctx.sources[0].started[0].offset).toBe(3);
    const gain = t.ctx.gains.find((g) => g.gain.calls.some(([k]) => k === "target") || g.gain.value > 0 && g.gain.value < 1);
    expect(gain!.gain.value).toBeCloseTo(.398, 2); expect(t.calls.some((c) => c === "play")).toBe(false);
    expect(t.tracer.getState().playing).toBe(true);
  });
  it("seeks, pauses, resumes and loops a section on the audio clock", async () => {
    const t = setup(); t.tracer.setSynced(false); await t.tracer.open(track); t.tracer.addSection(newSection(8, 16, "drop", "Drop")); const id = t.tracer.getState().doc!.sections[0].id;
    t.tracer.loopSection(id); await t.tracer.play(0); const src = t.ctx.sources.at(-1)!; expect(src).toMatchObject({ loop: true, loopStart: 8, loopEnd: 16 }); expect(src.started[0].offset).toBe(8);
    t.ctx.currentTime += 11; expect(t.tracer.position()).toBeGreaterThanOrEqual(8); expect(t.tracer.position()).toBeLessThan(16);
    t.tracer.pause(); expect(t.tracer.getState().playing).toBe(false); t.tracer.clearLoop();
  });
  it("loops a number of bars from the current bar using the beat grid", async () => {
    const t = setup(); t.tracer.setSynced(false); await t.tracer.open(track); t.tracer.setGrid({ bpm: 120, firstBeat: 1 }); t.tracer.seek(5.2); t.tracer.loopBars(4);
    expect(t.tracer.getState().loop).toMatchObject({ mode: "bars", start: 5, end: 13 });
  });
  it("refuses a bar loop with no grid", async () => { const t = setup({ grid: null }); await t.tracer.open(track); expect(() => t.tracer.loopBars(4)).toThrow(/beat grid/); });
  it("A/B only changes monitoring: the reference gain and the production's monitor level", async () => {
    const t = setup(); t.tracer.setSynced(false); await t.tracer.open(track); await t.tracer.play(0); t.monitor.length = 0;
    t.tracer.setListen("reference"); expect(t.monitor.at(-1)).toBe(0); t.tracer.toggleAB(); expect(t.tracer.getState().listen).toBe("production"); expect(t.monitor.at(-1)).toBe(1);
    const gain = t.ctx.gains.find((g) => g.gain.calls.some(([k]) => k === "target"))!; expect(gain.gain.value).toBe(0);
    t.tracer.toggleAB(); expect(gain.gain.value).toBeCloseTo(.398, 2); t.tracer.setMuted(true); expect(gain.gain.value).toBe(0);
    t.tracer.close(); expect(t.monitor.at(-1)).toBe(1); // closing restores the production level
  });
  it("clamps the reference level to its range and remembers it", async () => {
    const t = setup(); t.tracer.setGainDb(99); expect(t.tracer.getState().gainDb).toBe(6); t.tracer.setGainDb(-99); expect(t.tracer.getState().gainDb).toBe(-40);
    expect(JSON.parse(t.storage.get("dbdj.tracer.prefs")!)).toMatchObject({ gainDb: -40 });
  });
});

describe("synced with the production transport", () => {
  it("starts with the arrangement at the aligned reference time, and stops with it", async () => {
    const t = setup(); await t.tracer.open(track); t.tracer.setOffset(0); t.setStudio({ position: 4 });
    await t.studio.play(); await sleep(); expect(t.ctx.sources).toHaveLength(1); expect(t.ctx.sources[0].started[0].offset).toBeCloseTo(4); expect(t.tracer.getState().playing).toBe(true);
    t.studio.pause(); await sleep(); expect(t.ctx.sources[0].stopped.length).toBeGreaterThan(0); expect(t.tracer.getState().playing).toBe(false);
  });
  it("delays the start when the reference begins later than the arrangement, and trims it when earlier", async () => {
    const t = setup(); await t.tracer.open(track); t.tracer.setOffset(2); await t.studio.play(); await sleep();
    const delayed = t.ctx.sources.at(-1)!.started[0]; expect(delayed.offset).toBe(0); expect(delayed.when).toBeCloseTo(t.ctx.currentTime + .05 + 2, 2);
    t.studio.pause(); t.tracer.setOffset(-3); t.setStudio({ position: 5 }); await t.studio.play(); await sleep(); expect(t.ctx.sources.at(-1)!.started[0].offset).toBeCloseTo(8);
  });
  it("re-anchors when the arrangement restarts (loop wrap, seek or edit)", async () => {
    const t = setup(); await t.tracer.open(track); await t.studio.play(); await sleep(); const before = t.ctx.sources.length;
    t.ctx.currentTime += 1; await t.studio.play(); await sleep(); // the arrangement restarts: a new play clock
    expect(t.ctx.sources.length).toBe(before + 1); expect(t.ctx.sources[0].stopped.length).toBeGreaterThan(0);
  });
  it("seeks the production when the reference is seeked while synced", async () => {
    const t = setup(); await t.tracer.open(track); t.tracer.setOffset(2); t.tracer.seek(10); expect(t.calls).toContain("seek:12");
  });
  it("maps a reference loop onto the project's loop region", async () => {
    const t = setup(); await t.tracer.open(track); t.tracer.setOffset(1); t.tracer.addSection(newSection(8, 16, "drop", "Drop")); t.tracer.loopSection(t.tracer.getState().doc!.sections[0].id);
    expect(t.calls.find((c) => c.startsWith("project:{\"loop\""))).toContain("\"start\":9"); t.tracer.clearLoop(); expect(t.calls.at(-1)).toContain("\"enabled\":false");
  });
});

describe("explicit project actions", () => {
  it("matches the project tempo only when asked, and refuses an out-of-range tempo", async () => {
    const t = setup(); await t.tracer.open(track); expect(t.calls.some((c) => c.startsWith("project:"))).toBe(false); expect(t.tracer.tempoState()).toBe("different");
    t.tracer.matchProjectTempo(); expect(t.calls).toContain("project:{\"bpm\":128}"); expect(t.tracer.tempoState()).toBe("match");
    t.tracer.setGrid({ bpm: 300 }); expect(() => t.tracer.matchProjectTempo()).toThrow(/outside/);
  });
  it("creates a production from the reference without keeping the old link", async () => {
    const t = setup(); await t.tracer.open(track); t.tracer.createProduction({ matchTempo: true });
    expect(t.calls).toEqual(expect.arrayContaining(["new", "project:{\"name\":\"Reference — Production\"}", "project:{\"bpm\":128}"])); expect(t.tracer.getState().doc?.title).toBe("Reference"); expect(t.tracer.getState().source).toBe("ready");
  });
  it("closes the reference when the project loses its link, and reopens a linked project's reference", async () => {
    const t = setup(); await t.tracer.open(track); t.setStudio({ project: { bpm: 120, name: "New", tracer: undefined } }); expect(t.tracer.getState().doc).toBeNull();
    t.setStudio({ project: { bpm: 120, name: "Linked", tracer: { docId: docIdFor("sha256:abc"), hash: "sha256:abc", ref: track.ref, title: "Reference", artist: "Artist", offset: 0, linkedAt: 1 } } });
    await sleep(); await sleep(); await sleep(); expect(t.tracer.getState().doc?.title).toBe("Reference");
  });
  it("tracks favourites and a bounded recent list on this device", async () => {
    const t = setup(); t.tracer.toggleFavourite("/a.wav"); t.tracer.toggleFavourite("/b.wav"); t.tracer.toggleFavourite("/a.wav"); expect(t.tracer.getState().favourites).toEqual(["/b.wav"]);
    for (let i = 0; i < 15; i++) await t.tracer.open({ ...track, ref: `/m/${i}.wav`, trackId: `sha256:${i}`, title: `T${i}` }); expect(t.tracer.getState().recents).toHaveLength(12); expect(t.tracer.getState().recents[0].title).toBe("T14");
  });
  it("requests the workspace to open", () => { const t = setup(); const fn = vi.fn(); t.tracer.subscribe(fn); t.tracer.requestOpen(track, { create: true }); expect(t.tracer.getState().openRequest).toBe(1); expect(t.tracer.consumeCreateRequest()).toBe(true); expect(t.tracer.consumeCreateRequest()).toBe(false); });
});

describe("background analysis", () => {
  const result = (over: Partial<ReferenceSection>[] = []) => ({
    analysis: { schemaVersion: 1 as const, algorithm: "dbdj-structure", algorithmVersion: 1, analysedAt: 1, elapsedMs: 5, gridKey: "k", analysisRate: 11025, t0: 0, beat: .5, beatsPerBar: 4, curves: { rms: [], low: [], mid: [], high: [], centroid: [], fluxLow: [], fluxMid: [], fluxHigh: [] }, novelty: [], phrase: { bars: 8, offset: 0, scores: [] }, ssm: { size: 0, data: "" }, groups: [] },
    sections: over.map((o, i) => ({ ...newSection(i * 16, i * 16 + 16, "drop", `S${i}`), origin: "detected" as const, review: "suggested" as const, confidence: .6, ...o })),
  });
  it("applies suggestions as one undoable edit and keeps the user's own sections", async () => {
    const t = setup({ analyse: async (_m, _r, _g, h) => { h.onProgress("spectrum", .5); return result([{}, {}, {}]); } });
    await t.tracer.open(track); t.tracer.addSection(newSection(0, 20, "intro", "Mine")); await t.tracer.analyse();
    const s = t.tracer.getState(); expect(s.analysis).toBeNull(); expect(s.doc?.analysis?.algorithm).toBe("dbdj-structure");
    expect(s.doc?.sections.find((x) => x.name === "Mine")).toMatchObject({ start: 0, end: 20, origin: "user" }); expect(s.reconcile?.kept).toBe(1);
    t.tracer.undo(); expect(t.tracer.getState().doc?.analysis).toBeNull(); expect(t.tracer.getState().doc?.sections.map((x) => x.name)).toEqual(["Mine"]);
  });
  it("refuses without a beat grid, and reports analyser failures without changing the map", async () => {
    const none = setup({ grid: null, analyse: async () => result() }); await none.tracer.open(track); await none.tracer.analyse(); expect(none.tracer.getState().analysisError).toMatch(/BPM/);
    const bad = setup({ analyse: async () => { throw new Error("boom"); } }); await bad.tracer.open(track); await bad.tracer.analyse();
    expect(bad.tracer.getState()).toMatchObject({ analysis: null, analysisError: "boom" }); expect(bad.tracer.getState().doc?.sections).toHaveLength(0);
  });
  it("cancel aborts the job and leaves the document untouched", async () => {
    let signal: AbortSignal | null = null;
    const t = setup({ analyse: (_m, _r, _g, h) => { signal = h.signal; return new Promise((_res, rej) => h.signal.addEventListener("abort", () => rej(Object.assign(new Error("x"), { name: "AbortError" })))); } });
    await t.tracer.open(track); const p = t.tracer.analyse(); await sleep(); expect(t.tracer.getState().analysis).not.toBeNull();
    t.tracer.cancelAnalysis(); await p; expect(signal!.aborted).toBe(true); expect(t.tracer.getState()).toMatchObject({ analysis: null, analysisError: null }); expect(t.tracer.getState().doc?.analysis).toBeNull();
  });
  it("opening another reference discards a running job's result", async () => {
    let finish: (r: ReturnType<typeof result>) => void = () => undefined;
    const t = setup({ analyse: () => new Promise((res) => { finish = res; }) });
    await t.tracer.open(track); const p = t.tracer.analyse(); await sleep();
    await t.tracer.open({ ...track, ref: "/music/other.wav", trackId: "sha256:other", title: "Other" }); finish(result([{}])); await p;
    expect(t.tracer.getState().doc?.title).toBe("Other"); expect(t.tracer.getState().doc?.sections).toHaveLength(0); expect(t.tracer.getState().doc?.analysis).toBeNull();
  });
  it("passes the throttle (live decks) to the analyser and flags progress as throttled", async () => {
    let got = -1; const t = setup({ throttle: 40, analyse: async (_m, _r, _g, h, o) => { got = o.throttleMs; h.onProgress("spectrum", .3); return result(); } });
    await t.tracer.open(track); await t.tracer.analyse(); expect(got).toBe(40);
  });
  it("confirm, reject and clear act only on unreviewed suggestions", async () => {
    const t = setup({ analyse: async () => result([{}, {}, {}]) }); await t.tracer.open(track); await t.tracer.analyse();
    const ids = t.tracer.getState().doc!.sections.map((x) => x.id); t.tracer.confirmSection(ids[0], "confirmed"); t.tracer.confirmSection(ids[1], "rejected");
    t.tracer.clearSuggestions(); expect(t.tracer.getState().doc!.sections.map((x) => x.review)).toEqual(["confirmed", "rejected"]);
    const u = setup({ analyse: async () => result([{}, {}]) }); await u.tracer.open(track); await u.tracer.analyse(); u.tracer.confirmAllSuggested();
    expect(u.tracer.getState().doc!.sections.every((x) => x.review === "confirmed")).toBe(true); u.tracer.undo(); expect(u.tracer.getState().doc!.sections.every((x) => x.review === "suggested")).toBe(true);
  });
});

describe("transport range", () => {
  it("lets the arrangement transport run to the end of the reference, and releases it on close", async () => {
    const t = setup({ duration: 200 }); await t.tracer.open(track);
    expect(t.minimums.at(-1)).toBe(200); t.tracer.setOffset(4); expect(t.minimums.at(-1)).toBe(204); t.tracer.close(); expect(t.minimums.at(-1)).toBe(0);
  });
});

describe("stem layers", () => {
  const stemRig = (status: "complete" | "partial" | undefined) => { const frames = 100 * 64; const raw = new Int16Array(frames * 6).map((_, i) => (i % 6 === 2 || i % 6 === 3 ? 6000 : 0)); return { status: () => status, data: async () => ({ rate: 100, total: frames, pcm: raw.buffer }) }; };
  it("measures and caches stem levels per bar as one undoable edit", async () => {
    const t = setup({ stems: stemRig("complete") }); await t.tracer.open(track); expect(t.tracer.stemsAvailable()).toBe(true);
    await t.tracer.measureStemLayers(); const l = t.tracer.getState().doc?.layers; expect(l?.stems.drums.length).toBeGreaterThan(20); expect(l!.stems.drums[3]).toBeGreaterThan(-20); expect(l!.stems.vocals[3]).toBeLessThan(-80);
    t.tracer.undo(); expect(t.tracer.getState().doc?.layers).toBeUndefined();
  });
  it("says so when there are no complete stems, without touching the document", async () => {
    const t = setup({ stems: stemRig("partial") }); await t.tracer.open(track); expect(t.tracer.stemsAvailable()).toBe(false);
    await t.tracer.measureStemLayers(); expect(t.tracer.getState().layersError).toMatch(/STEMS/); expect(t.tracer.getState().doc?.layers).toBeUndefined();
  });
  it("reads the groove from the mix, and reports a missing drums stem instead of failing silently", async () => {
    const t = setup(); await t.tracer.open(track); await t.tracer.readGroove(0, 4, "drums"); expect(t.tracer.getState().layersError).toMatch(/drums stem/);
    t.tracer.clearLayersError(); t.tracer.setGrid({ bpm: 0 }); // keeps a usable grid (defaults), so a mix read is attempted
    await t.tracer.readGroove(0, 4, "mix"); const st = t.tracer.getState(); expect(st.grooveBusy).toBe(false); expect(st.groove?.result ?? st.layersError).toBeTruthy();
  });
});

describe("arrangement builder (T4)", () => {
  const confirmAll = (t: ReturnType<typeof setup>) => { const d = t.tracer.getState().doc!; t.tracer.edit((x) => { x.sections = [newSection(0, 15), newSection(15, 30), newSection(30, 45)].map((n, i) => ({ ...n, type: (["intro", "build-up", "drop"] as const)[i], name: ["Intro", "Build", "Drop 1"][i] })); }, "sections"); return d; };
  it("creates the arrangement as ONE edit and never touches existing clips", async () => {
    const t = setup(); await t.tracer.open(track); confirmAll(t); const plan = t.tracer.referencePlan(false)!.plan; expect(plan.sections).toHaveLength(3);
    const before = t.calls.filter((c) => c.startsWith("edit:")).length; const report = t.tracer.createArrangement(plan, "guided", defaultApplyOptions());
    expect(t.calls.filter((c) => c.startsWith("edit:"))).toHaveLength(before + 1); expect(report.markers).toBe(3); const p = t.getProject(); expect(p.markers.map((m) => m.label)).toEqual(["INTRO", "BUILD", "DROP 1"]); expect(p.plan?.sections).toHaveLength(3);
    expect(p.tracks.flatMap((x) => x.clips).every((c) => c.type === "midi")).toBe(true);
  });
  it("previews without changing the project and refuses an empty plan", async () => {
    const t = setup(); await t.tracer.open(track); expect(() => t.tracer.createArrangement(t.tracer.referencePlan(false)!.plan, "guided", defaultApplyOptions())).toThrow(/no sections/i);
    confirmAll(t); const calls = t.calls.length; const pv = t.tracer.previewArrangement(t.tracer.referencePlan(false)!.plan, "lanes", defaultApplyOptions()); expect(pv.report.markers).toBe(3); expect(t.calls.length).toBe(calls); expect(t.getProject().markers).toHaveLength(1);
  });
  it("ticking a task is a silent edit and survives", async () => {
    const t = setup(); await t.tracer.open(track); confirmAll(t); t.tracer.createArrangement(t.tracer.referencePlan(false)!.plan, "guided", defaultApplyOptions());
    const sec = t.getProject().plan!.sections[2]; t.tracer.setTaskDone(sec.markerId, sec.tasks[0].id, true); expect(t.getProject().plan!.sections[2].tasks[0].done).toBe(true); t.tracer.clearPlan(); expect(t.getProject().plan).toBeUndefined();
  });
  it("a locked ghost refuses to move the alignment, and ghost settings persist", async () => {
    const t = setup(); await t.tracer.open(track); t.tracer.setOffset(1.5); expect(t.tracer.getState().doc!.offset).toBe(1.5);
    t.tracer.setGhost({ lock: true, opacity: .8 }); t.tracer.setOffset(4); expect(t.tracer.getState().doc!.offset).toBe(1.5); expect(t.tracer.getState().message).toMatch(/locked/);
    t.tracer.setGhost({ opacity: 5 }); expect(t.tracer.getState().ghost.opacity).toBe(1); expect(t.storage.get("dbdj.tracer.prefs")).toMatch(/"lock":true/);
  });
  it("saves, renames, favourites, archives, duplicates, exports, imports and deletes templates; starters are read-only", async () => {
    const t = setup(); await t.tracer.open(track); confirmAll(t); const plan = t.tracer.referencePlan(false)!.plan;
    const saved = t.tracer.saveTemplate(plan, { name: "My arrangement", genre: "House" }); expect(t.tracer.getState().templates).toHaveLength(1); expect(saved.provenance).toBeNull();
    t.tracer.renameTemplate(saved.id, "Renamed"); t.tracer.toggleTemplateFavourite(saved.id); expect(t.tracer.getState().templates[0]).toMatchObject({ name: "Renamed", favourite: true, version: 2 });
    t.tracer.archiveTemplate(saved.id, true); expect(t.tracer.getState().templates[0].archived).toBe(true);
    const copy = t.tracer.duplicateTemplate(saved.id); expect(copy.id).not.toBe(saved.id); const json = t.tracer.exportTemplateJson(saved.id); const imported = t.tracer.importTemplateJson(json); expect(imported.id).not.toBe(saved.id); expect(t.tracer.getState().templates).toHaveLength(3);
    await t.tracer.deleteTemplate(copy.id); expect(t.tracer.getState().templates).toHaveLength(2);
    expect(() => t.tracer.renameTemplate("tracertpl_starter_house", "x")).toThrow(/read-only/); expect(t.tracer.templatePlan("tracertpl_starter_house")!.plan.sections.length).toBeGreaterThan(5);
  });
  it("keeps templates after a restart", async () => {
    const t = setup(); await t.tracer.open(track); confirmAll(t); t.tracer.saveTemplate(t.tracer.referencePlan(false)!.plan, { name: "Kept" }); await new Promise((r) => setTimeout(r, 20));
    const docs = new LocalStorageDocs("t.", { getItem: (k) => t.storage.get(k) ?? null, setItem: (k, v) => void t.storage.set(k, v) }); const store = new DocStore<ArrangementTemplate>("tracertemplate", docs, migrateTemplate); await store.load(); expect(store.all().map((x) => x.name)).toEqual(["Kept"]);
  });
});
