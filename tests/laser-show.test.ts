/** LS2C + LS3A: rehearsal clock, stage preview driver, thumbnail scheduler, show model/timeline/evaluator/compat/library. Virtual only. */
import { describe, expect, it } from "vitest";
import { MemDocs, makeStudio } from "./helpers/laserHarness";
import { DocStore } from "../src/setstudio/DocStore";
import { EffectLibrary } from "../src/laser/effects/EffectLibrary";
import { effectPresets } from "../src/laser/effects/presets";
import { evaluateEffect } from "../src/laser/effects/evaluator";
import { migrateEffect, type EffectDoc } from "../src/laser/effects/model";
import { LaserRehearsal, type RehearsalDeps } from "../src/laser/rehearsal";
import { StagePreviewDriver, lookFromState, type StagePort } from "../src/laser/stagePreview";
import { ThumbnailScheduler, type ThumbItem } from "../src/laser/thumbnails";
import { migrateShow, newShow, type ShowDoc } from "../src/laser/show/model";
import { beatToSeconds, clipEndSec, clipStartSec, copyClips, duplicateClips, findOverlaps, makeClip, moveClip, pasteClips, removeClips, resizeClip, secondsToBeat, showTempo, snapSeconds, withClip } from "../src/laser/show/timeline";
import { evaluateShow, showDuration } from "../src/laser/show/evaluator";
import { showCompatibility } from "../src/laser/show/compat";
import { SHOW_TEMPLATES, showFromTemplate } from "../src/laser/show/templates";
import { ShowLibrary } from "../src/laser/show/ShowLibrary";
import { PES_MULTI_PROFILE } from "../src/laser/pes";

const presets = Object.fromEntries(effectPresets(0).map((p) => [p.id, p.doc]));
const eff = (id: string): EffectDoc => presets[id];

// ───────────── rehearsal ─────────────
function fakeDeps(over: Partial<RehearsalDeps> = {}, state = { t: 0, started: [] as { when: number; offset: number }[], stopped: 0 }) {
  const ctx = { get currentTime() { return state.t; }, state: "running", resume: async () => undefined, createBufferSource: () => { const s = { buffer: null as unknown, loop: false, loopStart: 0, loopEnd: 0, onended: null as null | (() => void), connect() {}, disconnect() {}, start(when: number, offset: number) { state.started.push({ when, offset }); }, stop() { state.stopped++; } }; return s; } } as unknown as AudioContext;
  const buffer = { duration: 120, sampleRate: 100, length: 12000, numberOfChannels: 1, getChannelData: () => Float32Array.from({ length: 12000 }, (_, i) => Math.sin(i / 50)) } as unknown as AudioBuffer;
  const deps: RehearsalDeps = { readBytes: async () => new ArrayBuffer(8), decode: async () => ({ buffer, duration: 120 }), hash: async () => "hash1", output: async () => ({ context: ctx, input: {} as AudioNode }), libraryGrid: () => ({ bpm: 120, firstBeat: 0.5, confidence: 0.9, manual: false }), now: () => state.t, ...over };
  return { deps, state };
}

describe("rehearsal clock", () => {
  it("opens a track on the isolated output only, reports identity and a library grid", async () => {
    const { deps } = fakeDeps(); const r = new LaserRehearsal(deps);
    await r.load({ ref: "x.wav", title: "T", artist: "A", bpm: 99 });
    const s = r.getState();
    expect(s.status).toBe("ready"); expect(s.identity!.hash).toBe("hash1"); expect(s.grid).toMatchObject({ bpm: 120, source: "library" }); expect(r.waveform()!.peaks.length).toBeGreaterThan(0);
  });
  it("plays, pauses, seeks and reports musical time from the one clock", async () => {
    const { deps, state } = fakeDeps(); const r = new LaserRehearsal(deps);
    await r.load({ ref: "x", title: "T", artist: "A" });
    await r.play(10); state.t = 0.03; expect(r.position()).toBeCloseTo(10); state.t = 2.03; expect(r.position()).toBeCloseTo(12);
    expect(r.timing().beat).toBeCloseTo((12 - 0.5) * 2); expect(r.timing().reliable).toBe(true);
    r.pause(); state.t = 50; expect(r.position()).toBeCloseTo(12);
    r.seek(30); expect(r.position()).toBe(30); expect(r.getState().playing).toBe(false);
    r.seek(1e6); expect(r.position()).toBe(120);
  });
  it("loops a region on the same clock", async () => {
    const { deps, state, } = fakeDeps(); const r = new LaserRehearsal(deps);
    await r.load({ ref: "x", title: "T", artist: "A" });
    r.setLoop({ enabled: true, start: 10, end: 14 }); await r.play(10); state.t = 0.03 + 5; expect(r.position()).toBeCloseTo(11);
  });
  it("missing or undecodable files are reported, never invented", async () => {
    const miss = new LaserRehearsal(fakeDeps({ readBytes: async () => { throw new Error("gone"); } }).deps); await miss.load({ ref: "x", title: "T", artist: "A" });
    expect(miss.getState().status).toBe("missing"); expect(miss.getState().error).toMatch(/gone/);
    const bad = new LaserRehearsal(fakeDeps({ decode: async () => { throw new Error("corrupt"); } }).deps); await bad.load({ ref: "x", title: "T", artist: "A" });
    expect(bad.getState().status).toBe("missing"); await bad.play(); expect(bad.getState().playing).toBe(false);
  });
  it("no grid → manual BPM fallback is flagged unreliable; library BPM without a grid is not beat-exact", async () => {
    const r = new LaserRehearsal(fakeDeps({ libraryGrid: () => null }).deps);
    await r.load({ ref: "x", title: "T", artist: "A" });
    expect(r.timing().bpm).toBeNull(); expect(r.timing().reliable).toBe(false);
    r.setManualBpm(128); expect(r.timing(10)).toMatchObject({ bpm: 128, reliable: false, gridSource: "manual-bpm" });
    const r2 = new LaserRehearsal(fakeDeps({ libraryGrid: () => null }).deps); await r2.load({ ref: "x", title: "T", artist: "A", bpm: 100 });
    expect(r2.getState().grid!.source).toBe("manual-bpm");
  });
  it("uses Track Tracer's saved document read-only for grid and structure when the library has none", async () => {
    const tdoc = { id: "tracerref_hash1", updatedAt: 1, grid: { bpm: 126, firstBeat: 0.2, beatsPerBar: 4, source: "manual", confidence: 1 }, sections: [{ id: "s1", name: "Drop", type: "drop", start: 30, end: 60, origin: "detected", review: "suggested" }, { id: "s2", name: "Nope", type: "verse", start: 0, end: 5, origin: "detected", review: "rejected" }] };
    const store = { get: (id: string) => (id === "tracerref_hash1" ? tdoc : undefined) } as unknown as DocStore<never>;
    const r = new LaserRehearsal(fakeDeps({ libraryGrid: () => null, tracer: store as never }).deps); await r.load({ ref: "x", title: "T", artist: "A" });
    expect(r.getState().grid).toMatchObject({ bpm: 126, source: "tracer-manual" });
    expect(r.getState().markers).toEqual([expect.objectContaining({ name: "Drop", origin: "analysed-tracer" })]);
    r.addMarker({ name: "Mine", type: "chorus", start: 12 });
    expect(r.getState().markers.map((m) => m.origin).sort()).toEqual(["analysed-tracer", "user"]);
  });
  it("synthetic clock works without audio and never opens an output", async () => {
    let outputs = 0; let t = 0; const r = new LaserRehearsal(fakeDeps({ output: async () => { outputs++; throw new Error("no"); }, now: () => t }).deps);
    r.useSynthetic(120, 60); await r.play(0); t = 2; expect(r.position()).toBeCloseTo(2); expect(r.timing().beat).toBeCloseTo(4); r.pause(); t = 9; expect(r.position()).toBeCloseTo(2);
    expect(outputs).toBe(0);
  });
  it("switching tracks stops the previous one and ignores a stale load", async () => {
    const { deps, state } = fakeDeps(); const r = new LaserRehearsal(deps);
    await r.load({ ref: "a", title: "A", artist: "" }); await r.play(); r.close(); expect(state.stopped).toBeGreaterThan(0); expect(r.getState().status).toBe("none");
  });
});

// ───────────── stage preview ─────────────
function fakeStage(kinds: string[]) {
  const looks = new Map<string, unknown>(); let sets = 0;
  const port: StagePort = { renderState: () => kinds.map((k, i) => ({ id: `f${i}`, kind: k })), setTestLook: (id, p) => { sets++; looks.set(id, p); }, clearTestLook: (id) => { looks.delete(id); } };
  return { port, looks, sets: () => sets };
}
describe("Virtual Stage preview driver", () => {
  const st = evaluateEffect(eff("rotating-star"), { seconds: 0.5, bpm: 120 });
  it("drives only laser fixtures, skips unchanged looks and cleans up", () => {
    const f = fakeStage(["par", "laser", "laser"]); const d = new StagePreviewDriver(f.port);
    expect(d.apply(st)).toBe(2); expect(f.looks.size).toBe(2); const n = f.sets(); d.apply(st); expect(f.sets()).toBe(n);
    d.stop(); expect(f.looks.size).toBe(0);
  });
  it("reports no stage laser, supports a selected fixture, blackout is dark", () => {
    expect(new StagePreviewDriver(fakeStage(["par"]).port).apply(st)).toBe(0);
    const f = fakeStage(["laser", "laser"]); const d = new StagePreviewDriver(f.port); expect(d.apply(st, ["f1"])).toBe(1); expect(f.looks.has("f0")).toBe(false);
    expect(lookFromState(evaluateEffect(eff("darkness"), { seconds: 0, bpm: 120 })).intensity).toBe(0);
  });
  it("follows a state source on a timer and stops on request", async () => {
    const f = fakeStage(["laser"]); const d = new StagePreviewDriver(f.port, 5); let x = 0;
    d.start(() => evaluateEffect(eff("slow-drift"), { seconds: (x += 1), bpm: 120 })); await new Promise((r) => setTimeout(r, 40));
    expect(f.sets()).toBeGreaterThan(1); expect(d.running).toBe(true); d.stop(); expect(d.running).toBe(false); expect(f.looks.size).toBe(0);
  });
});

// ───────────── thumbnails ─────────────
describe("animated thumbnail scheduler", () => {
  function make(mode: "static" | "hover" | "visible", hidden = false) {
    let cb: ((t: number) => void) | null = null; let id = 0; const cancelled: number[] = [];
    const s = new ThumbnailScheduler({ raf: (f) => { cb = f; return ++id; }, caf: (h) => { cancelled.push(h); cb = null; }, hidden: () => hidden });
    s.setMode(mode);
    const items: ThumbItem[] = Array.from({ length: 12 }, (_, i) => ({ id: `i${i}`, visible: true, hover: false, draw: () => undefined }));
    items.forEach((i) => s.register(i));
    return { s, items, step: (t = 16) => cb?.(t), hasFrame: () => cb !== null, cancelled };
  }
  it("static mode never schedules a frame; hover animates only the hovered one", () => {
    const a = make("static"); expect(a.hasFrame()).toBe(false);
    const b = make("hover"); expect(b.hasFrame()).toBe(false); b.s.update("i3", { hover: true }); expect(b.hasFrame()).toBe(true); expect(b.s.animating()).toHaveLength(1);
    b.s.update("i3", { hover: false }); expect(b.hasFrame()).toBe(false);
  });
  it("visible mode is capped, ignores off-screen items and stops when the workspace is hidden", () => {
    const a = make("visible"); expect(a.s.animating()).toHaveLength(8);
    a.items.slice(0, 10).forEach((i) => a.s.update(i.id, { visible: false })); expect(a.s.animating()).toHaveLength(2);
    a.s.setActive(false); expect(a.hasFrame()).toBe(false); a.s.setActive(true); expect(a.hasFrame()).toBe(true);
    expect(make("visible", true).hasFrame()).toBe(false);
  });
  it("owns no frame when empty and runs a single shared loop", () => {
    const a = make("visible"); a.step(); a.step(); expect(a.s.frames).toBe(2);
    const un = a.s.register({ id: "z", visible: true, hover: false, draw: () => undefined }); un(); expect(a.s.size()).toBe(12);
    a.items.forEach((i) => a.s.update(i.id, { visible: false })); expect(a.hasFrame()).toBe(false);
  });
});

// ───────────── show model / timeline ─────────────
const base = (): ShowDoc => { const s = newShow("show-t", 1, "T"); s.tempo = { bpm: 120, firstBeat: 0, source: "manual-bpm" }; return s; };
describe("timeline operations", () => {
  it("beat maths and snapping (beat / bar / time / off)", () => {
    const t = { bpm: 120, firstBeat: 1 };
    expect(beatToSeconds(t, 4)).toBe(3); expect(secondsToBeat(t, 3)).toBe(4);
    expect(snapSeconds(t, "beat", 0.5, 1.26)).toBeCloseTo(1.5); expect(snapSeconds(t, "bar", 0.5, 3.6)).toBeCloseTo(3); expect(snapSeconds(t, "time", 0.5, 1.3)).toBeCloseTo(1.5); expect(snapSeconds(t, "off", 0.5, 1.3)).toBe(1.3);
  });
  it("add / move / resize / duplicate / delete / copy / paste", () => {
    let s = base(); const c = makeClip(s, eff("beat-pulse"), "lane1", 4, { now: 1 }); s = withClip(s, c);
    expect(clipStartSec(showTempo(s), c)).toBeCloseTo(4); expect(c.unit).toBe("beats"); expect(c.duration).toBeCloseTo(1);
    s = moveClip(s, c.id, 6.2); expect(clipStartSec(showTempo(s), s.clips[0])).toBeCloseTo(6.2);
    s = resizeClip(s, c.id, 8.2); expect(clipEndSec(showTempo(s), s.clips[0])).toBeCloseTo(8.2);
    s = resizeClip(s, c.id, 0); expect(s.clips[0].duration).toBeGreaterThan(0);
    const d = duplicateClips(s, [c.id], 2, 2); expect(d.show.clips).toHaveLength(2); expect(d.show.clips[1].snapshot).toEqual(d.show.clips[0].snapshot);
    const text = copyClips(s, [c.id]); const p = pasteClips(s, text, 20, "lane1", 3)!; expect(p.show.clips).toHaveLength(2); expect(clipStartSec(showTempo(p.show), p.show.clips[1])).toBeCloseTo(20);
    expect(pasteClips(s, "junk", 0, "lane1")).toBeNull();
    expect(removeClips(s, [c.id]).clips).toHaveLength(0);
  });
  it("time-based effects drop as time clips; beat-based as beat clips", () => {
    const s = base(); const timeEffect = { ...eff("beat-pulse"), timing: { ...eff("beat-pulse").timing, mode: "time" as const, duration: 3 } };
    const c = makeClip(s, timeEffect, "lane1", 2); expect(c.unit).toBe("time"); expect(c.duration).toBe(3);
  });
  it("finds overlaps on the same lane only", () => {
    let s = base(); s = withClip(s, makeClip(s, eff("beat-pulse"), "lane1", 0, { durationSec: 4, now: 1 })); s = withClip(s, makeClip(s, eff("heartbeat"), "lane1", 2, { durationSec: 4, now: 2 }));
    expect(findOverlaps(s)).toHaveLength(1);
    s = { ...s, lanes: [...s.lanes, { id: "lane2", name: "L2", target: "all", muted: false }] }; s = withClip(s, makeClip(s, eff("orbit"), "lane2", 0, { durationSec: 4, now: 3 }));
    expect(findOverlaps(s)).toHaveLength(1);
  });
  it("migration sanitises garbage and keeps every clip on a real lane", () => {
    const m = migrateShow({ id: "x", lanes: [{ id: "a" }], clips: [{ laneId: "zzz", snapshot: { id: "e" }, start: -5, duration: 0 }, { nope: 1 }], blackouts: [{ start: 5, end: 1 }], tempo: { bpm: 9999 } });
    expect(m.clips).toHaveLength(1); expect(m.clips[0].laneId).toBe("a"); expect(m.clips[0].start).toBe(0); expect(m.blackouts[0].end).toBeGreaterThan(m.blackouts[0].start); expect(m.tempo.bpm).toBe(240);
    expect(() => migrateShow({})).toThrow();
  });
});

// ───────────── show evaluation ─────────────
describe("show evaluator", () => {
  const show = (): ShowDoc => {
    let s = base();
    s = withClip(s, { ...makeClip(s, eff("rotating-star"), "lane1", 0, { durationSec: 8, now: 1 }), id: "c1" });
    s = withClip(s, { ...makeClip(s, eff("breakdown"), "lane1", 8, { durationSec: 8, now: 2 }), id: "c2" });
    return { ...s, blackouts: [{ id: "b", start: 12, end: 13 }] };
  };
  it("is deterministic and seeking equals stepping", () => {
    const s = show(); const times = Array.from({ length: 200 }, (_, i) => i * 0.083);
    const fwd = times.map((t) => evaluateShow(s, t));
    for (const i of [...times.keys()].reverse()) expect(evaluateShow(s, times[i])).toEqual(fwd[i]);
  });
  it("picks the active clip, and nothing outside clips", () => {
    const s = show(); expect(evaluateShow(s, 3).primary!.clipId).toBe("c1"); expect(evaluateShow(s, 9).primary!.clipId).toBe("c2"); expect(evaluateShow(s, 20).primary).toBeNull();
  });
  it("matches the effect evaluator at the clip-local time (beat clips follow the grid)", () => {
    const s = show(); const e = evaluateShow(s, 3); const direct = evaluateEffect(eff("rotating-star"), { seconds: 3, beat: 6, bpm: 120 });
    expect(e.primary!.params).toEqual(direct.params);
    const s2 = { ...s, tempo: { ...s.tempo, bpm: 60 } }; // beat-based clips keep their beats when the tempo changes
    expect(clipStartSec(showTempo(s2), s2.clips[1])).toBeCloseTo(16);
  });
  it("blackout regions force blackout; muted clips and lanes are silent", () => {
    const s = show(); expect(evaluateShow(s, 12.5)).toMatchObject({ blackout: true, blackoutBy: "region" }); expect(evaluateShow(s, 12.5).primary!.params.blackout).toBe(true);
    const m = { ...s, clips: s.clips.map((c) => ({ ...c, muted: true })) }; expect(evaluateShow(m, 3).primary).toBeNull();
    const l = { ...s, lanes: s.lanes.map((x) => ({ ...x, muted: true })) }; expect(evaluateShow(l, 3).primary).toBeNull();
  });
  it("same-lane overlap: latest start wins and is reported; lanes on one target never merge", () => {
    let s = base(); s = withClip(s, { ...makeClip(s, eff("rotating-star"), "lane1", 0, { durationSec: 8, now: 1 }), id: "a" }); s = withClip(s, { ...makeClip(s, eff("orbit"), "lane1", 2, { durationSec: 8, now: 2 }), id: "b" });
    const e = evaluateShow(s, 3); expect(e.primary!.clipId).toBe("b"); expect(e.conflicts.join(" ")).toMatch(/overlap/); expect(e.active.find((a) => a.clipId === "a")!.covered).toBe(true);
    s = { ...s, lanes: [...s.lanes, { id: "lane2", name: "L2", target: "all", muted: false }] }; s = withClip(s, { ...makeClip(s, eff("heartbeat"), "lane2", 0, { durationSec: 8, now: 3 }), id: "c" });
    const f = evaluateShow(s, 3); expect(f.primary!.clipId).toBe("c"); expect(f.conflicts.join(" ")).toMatch(/compete/);
  });
  it("per-clip overrides replace base values; clip loop override applies", () => {
    let s = base(); const c = { ...makeClip(s, eff("breakdown"), "lane1", 0, { durationSec: 8, now: 1 }), id: "c" }; c.overrides = { colour: "#ff0000" }; s = withClip(s, c);
    expect(evaluateShow(s, 1).primary!.params.colour).toBe("#ff0000");
  });
  it("duration covers clips, blackouts and the track", () => { const s = show(); expect(showDuration(s)).toBeCloseTo(16); expect(showDuration({ ...s, track: { ref: "x", trackId: "h", title: "", artist: "", durationSec: 200, bpm: 120, firstBeat: 0, gridSource: "library", analysisVersion: "" } })).toBe(200); });
  it("never writes DMX or requires audio: pure data in, data out", () => { expect(Object.keys(evaluateShow(show(), 1)).sort()).toEqual(["active", "bar", "beat", "blackout", "blackoutBy", "conflicts", "primary", "seconds", "warnings"]); });
});

// ───────────── templates ─────────────
describe("templates", () => {
  it("ships eight, each valid, editable, virtual and honest", () => {
    expect(SHOW_TEMPLATES).toHaveLength(8);
    for (const t of SHOW_TEMPLATES) {
      const s = showFromTemplate(t.id, "show-x", 1)!;
      expect(migrateShow(s)).toEqual(s); expect(s.clips.length).toBeGreaterThan(2); expect(s.source).toEqual({ kind: "template", templateId: t.id }); expect(s.track).toBeNull(); expect(s.tempo.source).toBe("manual-bpm");
      expect(s.markers.every((m) => /placeholder/.test(m.name))).toBe(true);
      expect(findOverlaps(s)).toEqual([]);
      for (let sec = 0; sec < showDuration(s); sec += 7.7) expect(evaluateShow(s, sec).warnings.filter((w) => !/Blackout/.test(w))).toEqual([]);
    }
    expect(showFromTemplate("nope", "x", 1)).toBeNull();
  });
});

// ───────────── compatibility + library ─────────────
async function libs() {
  const p = new MemDocs(); const { s: studio, rig } = await makeStudio(p); let i = 0; let t = 1000;
  const effects = new EffectLibrary({ store: new DocStore<EffectDoc>("lasereffect", p, migrateEffect), studio, now: () => (t += 3), id: () => `e${++i}` });
  const store = new DocStore<ShowDoc>("lasershow", p, migrateShow);
  const shows = new ShowLibrary({ store, studio, effects, now: () => (t += 3), id: () => `s${++i}` });
  await effects.load(); await shows.load();
  return { studio, effects, shows, store, rig, p };
}
describe("show compatibility", () => {
  it("keeps axes separate; virtual presets are not claimed compatible; operation blockers are reported, never resolved", async () => {
    const { shows } = await libs(); const s = shows.createFromTemplate("four-section")!; const c = shows.compat(s);
    expect(c.creativeLevel).toMatch(/virtual-only|provisional|incompatible/); expect(c.creativeLevel).not.toBe("verified");
    expect(c.axes.operation).toBe("block"); expect(c.items.filter((i) => i.axis === "operation").map((i) => i.text).join(" ")).toMatch(/No emission path/);
    expect(c.items.some((i) => /Constant tempo and 4\/4/.test(i.text))).toBe(true);
    expect(shows.compat(shows.create()).creativeLevel).toBe("empty");
  });
  it("flags missing/new effects, missing track, stale profile, overlaps", async () => {
    const { shows, effects } = await libs();
    const e = effects.create("Mine"); let s = shows.create("S");
    shows.update(s.id, (d) => { d.clips.push(makeClip(d, effects.get(e.id)!, "lane1", 0, { now: 1 })); d.clips.push(makeClip(d, effects.get(e.id)!, "lane1", 1, { now: 2 })); d.track = { ref: "gone.wav", trackId: null, title: "T", artist: "", durationSec: 100, bpm: 120, firstBeat: 0, gridSource: "manual-bpm", analysisVersion: "" }; d.profileRef = { id: PES_MULTI_PROFILE.id, baseRevision: 0, stateRevision: 0 }; });
    effects.update(e.id, (d) => (d.name = "Mine v2")); shows.trackAvailable = () => false; s = shows.get(s.id)!;
    const txt = shows.compat(s).items.map((i) => i.text).join(" | ");
    expect(txt).toMatch(/newer version/); expect(txt).toMatch(/could not be found/); expect(txt).toMatch(/identity/); expect(txt).toMatch(/profile changed/); expect(txt).toMatch(/overlap/);
    effects.remove(e.id); expect(shows.compat(s).items.map((i) => i.text).join(" ")).toMatch(/no longer in the effect library/); expect(shows.problems(s)).toEqual(expect.arrayContaining(["Missing track", "Missing effect reference", "Stale profile"]));
  });
  it("a show only reaches 'verified' when every used capability is verified (synthetic profile)", async () => {
    const { shows } = await libs();
    const s = showFromTemplate("four-section", "show-v", 1)!;
    const verified = { ...PES_MULTI_PROFILE, capabilities: PES_MULTI_PROFILE.capabilities.map((c) => ({ ...c, status: "verified" as const })) };
    const c = showCompatibility({ ...s, clips: s.clips.map((k) => ({ ...k, snapshot: { ...k.snapshot, layers: k.snapshot.layers.filter((l) => l.param !== "patternAnim"), basePattern: null } })) }, { profile: verified, patternExists: () => true, effectRevision: () => 1, trackAvailable: null, operationBlockers: [] });
    expect(c.creativeLevel).toBe("verified"); expect(c.axes.operation).toBe("info");
    void shows;
  });
});

describe("ShowLibrary", () => {
  it("create/edit/undo/redo/favourite/delete with revisions", async () => {
    const { shows } = await libs(); const s = shows.create("A");
    shows.update(s.id, (d) => (d.name = "B")); expect(shows.get(s.id)!.revision).toBe(2);
    shows.undo(); expect(shows.get(s.id)!.name).toBe("A"); shows.redo(); expect(shows.get(s.id)!.name).toBe("B");
    shows.setFavourite(s.id, true); expect(shows.get(s.id)!.favourite).toBe(true);
    shows.remove(s.id); expect(shows.all()).toHaveLength(0); shows.undo(); expect(shows.all()).toHaveLength(1);
  });
  it("editing a reusable effect never changes a prepared show until updated on purpose", async () => {
    const { shows, effects } = await libs(); const e = effects.create("Fx"); const s = shows.create("S");
    shows.update(s.id, (d) => { d.clips.push(makeClip(d, effects.get(e.id)!, "lane1", 0, { now: 1 })); });
    effects.update(e.id, (d) => { d.layers.push({ id: "x", name: "x", param: "size", enabled: true, order: 0, generator: { kind: "constant", value: 1.2 }, startOffset: 0, duration: null, loop: "loop", loopCount: 0, combine: "replace" }); });
    expect(shows.get(s.id)!.clips[0].snapshot.layers).toHaveLength(0);
    shows.updateClipFromLibrary(s.id, shows.get(s.id)!.clips[0].id); expect(shows.get(s.id)!.clips[0].snapshot.layers).toHaveLength(1); expect(shows.get(s.id)!.clips[0].effectRevision).toBe(effects.get(e.id)!.revision);
  });
  it("save as, duplicate, search, filters, export/import (track path reduced to a file name), never overwrite", async () => {
    const { shows } = await libs(); const s = shows.createFromTemplate("ambient")!;
    shows.update(s.id, (d) => { d.tags = ["calm"]; d.category = "Chill"; d.track = { ref: "C:\\Music\\song.wav", trackId: "h", title: "Song", artist: "", durationSec: 100, bpm: 120, firstBeat: 0, gridSource: "library", analysisVersion: "" }; });
    expect(shows.duplicate(s.id, "Copy")!.name).toBe("Copy"); expect(shows.saveAs(shows.get(s.id)!, "Saved as").id).not.toBe(s.id);
    expect(shows.views({ ...{ text: "song", category: "", tag: "", favouritesOnly: false, track: "all" as const, problems: false } })).toHaveLength(3);
    expect(shows.views({ text: "", category: "", tag: "", favouritesOnly: false, track: "without", problems: false })).toHaveLength(0);
    const out = shows.exportShows(); expect(out).not.toMatch(/Music/); expect(shows.importShows(out)).toMatchObject({ ok: true, imported: 3 }); expect(shows.all()).toHaveLength(6);
    expect(shows.importShows("x").ok).toBe(false); expect(shows.importShows('{"format":"nope"}').ok).toBe(false);
  });
  it("persists across a reload; writes no DMX", async () => {
    const { shows, store, p, studio, rig } = await libs(); const s = shows.createFromTemplate("dance-track")!; await store.flush();
    const store2 = new DocStore<ShowDoc>("lasershow", p, migrateShow); await store2.load(); expect(store2.get(s.id)!.clips.length).toBe(s.clips.length); expect(store2.get(s.id)).toEqual(s);
    expect(rig.bridge.frames?.length ?? 0).toBe(0); void studio;
  });
});
