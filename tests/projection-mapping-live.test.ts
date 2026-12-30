import { describe, expect, it } from "vitest";
import { Director, MIN_SECONDS, themeById } from "../src/mapping/director";
import { DEMOS } from "../src/mapping/demos";
import { EFFECTS, effectById, paletteStops, vdjProgram } from "../src/mapping/effects";
import { liveDemos } from "../src/mapping/liveDemos";
import { videoAllowed } from "../src/mapping/media";
import { makeSurface, defaultSource, newProject, rectPoints, sanitiseProject } from "../src/mapping/model";
import { clockAt, followSignals, modulate, SILENT, ZERO_SIGNALS, type MusicInput } from "../src/mapping/music";
import { buildPackage, mediaIds, readPackage, remapMedia } from "../src/mapping/pack";
import { applyScene, captureScene, due, duplicateScene, mix } from "../src/mapping/scenes";
import { ShowRunner } from "../src/mapping/showRunner";
import { MappingStore } from "../src/mapping/store";

const memory = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } }; };
const music = (beat: number | null, extra: Partial<MusicInput> = {}): MusicInput => ({ ...SILENT, silent: false, bass: 0.8, level: 0.7, mid: 0.4, treble: 0.3, beat, bpm: beat === null ? null : 120, ...extra });
const project = () => { const p = newProject("t"); for (let i = 0; i < 3; i++) p.surfaces.push(makeSurface("rect", rectPoints(i * 0.3, 0.1, 0.25, 0.5), `s${i}`, defaultSource("effect"))); return p; };

describe("effect library", () => {
  it("has unique ids, and every VDJ entry resolves to a shader with its parameters", () => {
    expect(new Set(EFFECTS.map((e) => e.id)).size).toBe(EFFECTS.length);
    for (const e of EFFECTS.filter((x) => x.kind === "vdj")) { const v = vdjProgram(e.code); expect(v, e.id).not.toBeNull(); expect(v!.fragment.startsWith("#version 300 es")).toBe(true); expect(v!.params.length).toBeGreaterThan(0); }
    expect(effectById("no-such-effect").id).toBe(EFFECTS[0]!.id);
  });
  it("makes eight finite palette stops from two colours or a VDJ palette", () => {
    for (const s of [paletteStops({ palette: "custom", color: "#000000", color2: "#ffffff" }), paletteStops({ palette: "neon", color: "#000000", color2: "#000000" })]) {
      expect(s).toHaveLength(24); expect([...s].every((v) => v >= 0 && v <= 1)).toBe(true);
    }
    expect(paletteStops({ palette: "custom", color: "#000000", color2: "#ffffff" })[23]).toBeCloseTo(1);
  });
});

describe("music response", () => {
  it("counts bars and phrases from the anchor", () => {
    const c = clockAt({ beat: 21.5, bpm: 120 }, 0, 0.03, 0);
    expect([c.synced, c.bar, c.beatInBar, c.phrase, c.barInPhrase]).toEqual([true, 5, 1, 1, 1]);
    expect(clockAt({ beat: 21.5, bpm: 120 }, 0, 0.03, 4).barInPhrase).toBe(0);
    expect(clockAt({ beat: null, bpm: null }, 10, 0.5).beat).toBeCloseTo(11);
  });
  it("smooths towards the target and settles to zero in silence", () => {
    let s = followSignals(ZERO_SIGNALS, music(0), clockAt({ beat: 0, bpm: 120 }, 0, 0), 0.033, 1, 0.4);
    expect(s.bass).toBeGreaterThan(0); expect(s.bass).toBeLessThan(0.8);
    for (let i = 0; i < 200; i++) s = followSignals(s, SILENT, clockAt(SILENT, 0, 0.033), 0.033, 1, 0.4);
    expect(s.bass).toBeLessThan(0.001);
  });
  it("never modulates brightness or visibility below half", () => {
    for (const target of ["brightness", "visibility"] as const) {
      const low = modulate({ band: "bass", target, amount: 1 }, ZERO_SIGNALS, 1);
      expect(Math.min(low.bright, low.alpha)).toBeGreaterThanOrEqual(0.5);
    }
    expect(modulate({ band: "off", target: "zoom", amount: 1 }, { ...ZERO_SIGNALS, bass: 1 }, 1).zoom).toBe(1);
    expect(modulate({ band: "bass", target: "zoom", amount: 1 }, { ...ZERO_SIGNALS, bass: 1 }, 0).zoom).toBe(1);
  });
});

describe("scenes and launching", () => {
  it("changes content and leaves calibration alone", () => {
    const p = project(); const sc = captureScene(p, "a", [p.surfaces[0]!.id]);
    const moved = { ...p, surfaces: p.surfaces.map((s) => ({ ...s, points: rectPoints(0, 0, 0.1, 0.1), source: defaultSource("solid") })) };
    const out = applyScene(moved, sc);
    expect(out.surfaces[0]!.source.type).toBe("effect"); expect(out.surfaces[1]!.source.type).toBe("solid");
    expect(out.surfaces[0]!.points).toEqual(moved.surfaces[0]!.points);
    const two = duplicateScene({ ...p, scenes: [sc] }, sc.id); expect(two.scenes).toHaveLength(2); expect(two.scenes[1]!.id).not.toBe(sc.id);
  });
  it("waits for the chosen boundary, and fires after a seek backwards", () => {
    const at = (beat: number) => clockAt({ beat, bpm: 120 }, 0, 0);
    expect(due("bar", 5, at(7.9))).toBe(false); expect(due("bar", 5, at(8))).toBe(true);
    expect(due("phrase", 5, at(15.9))).toBe(false); expect(due("bar", 40, at(3))).toBe(true);
    expect(due("phrase", 5, clockAt({ beat: null, bpm: null }, 5, 0))).toBe(true);
  });
  it("cross-fades without brightening and dips through black", () => {
    expect(mix("fade", 0.5)).toMatchObject({ prev: 1, next: 0.5 }); expect(mix("dip", 0.5)).toMatchObject({ prev: 0, next: 0 }); expect(mix("cut", 0)).toMatchObject({ next: 1 });
  });
  it("queues a launch to the bar, transitions, and does not add undo steps", () => {
    const store = new MappingStore(memory()); store.edit(() => project());
    const p = store.getState().project;
    store.edit((x) => ({ ...x, scenes: [{ ...captureScene(p, "solid"), looks: Object.fromEntries(p.surfaces.map((s) => [s.id, { ...captureScene(p, "x").looks[s.id]!, source: defaultSource("solid") }])) }] }));
    const runner = new ShowRunner(store); runner.tick(music(1), 0.03);
    runner.launch(store.getState().project.scenes[0]!.id);
    expect(runner.tick(music(2), 0.03)).toBeNull(); expect(store.getState().project.surfaces[0]!.source.type).toBe("effect");
    const t = runner.tick(music(4.1), 0.03); expect(t?.kind).toBe("fade"); expect(store.getState().project.surfaces[0]!.source.type).toBe("solid");
    for (let i = 0; i < 100; i++) runner.tick(music(5), 0.03);
    expect(runner.status().transitioning).toBe(false);
  });
});

describe("automatic visuals", () => {
  const run = (d: Director, p: ReturnType<typeof project>, bars: number, m = music(0)) => {
    const out: number[] = [];
    for (let bar = 0; bar < bars; bar++) for (let b = 0; b < 4; b++) { const beat = bar * 4 + b; if (d.update(p, p.show, { ...m, beat }, clockAt({ beat, bpm: 120 }, 0, 0), beat * 0.5, 0.5)) out.push(bar); }
    return out;
  };
  it("changes only on its bar interval, never faster than the minimum", () => {
    const p = project(); p.show.auto.bars = 4;
    const at = run(new Director(() => 0.3), p, 32);
    expect(at.length).toBeGreaterThan(3); for (let i = 1; i < at.length; i++) expect((at[i]! - at[i - 1]!) * 2).toBeGreaterThanOrEqual(MIN_SECONDS);
  });
  it("stays quiet in silence and while the operator has control", () => {
    const p = project();
    expect(run(new Director(() => 0.3), p, 16, SILENT)).toEqual([]);
    const d = new Director(() => 0.3); d.hold(0, 8);
    expect(run(d, p, 16)[0]).toBeGreaterThanOrEqual(8);
  });
  it("leaves media, the VDJ Program and locked surfaces alone", () => {
    const store = new MappingStore(memory()); const p = project();
    p.surfaces[0]!.source = defaultSource("media"); p.surfaces[1]!.locked = true; store.edit(() => p);
    const runner = new ShowRunner(store, () => 0.7); runner.setAuto(true);
    for (let i = 0; i < 400; i++) runner.tick(music(i / 4), 0.125);
    const s = store.getState().project.surfaces;
    expect(s[0]!.source.type).toBe("media"); expect(s[1]!.source.effect).toBe("aurora"); expect(s[2]!.source.effect).not.toBe("aurora");
    expect(themeById("nope").id).toBe("club");
  });
});

describe("documents and packages", () => {
  it("round-trips scenes, masks, colour and reactions, and repairs bad values", () => {
    const p = liveDemos.find((d) => d.id === "gallery")!.build();
    expect(sanitiseProject(JSON.parse(JSON.stringify(p)))).toEqual(p);
    const bad = JSON.parse(JSON.stringify(p)); bad.surfaces[0].colour = { gamma: 0, brightness: 99 }; bad.scenes[0].thumb = "javascript:alert(1)"; bad.show = { seconds: -1, auto: { bars: 1 } };
    const fixed = sanitiseProject(bad)!;
    expect(fixed.surfaces[0]!.colour).toMatchObject({ gamma: 0.4, brightness: 2 }); expect(fixed.scenes[0]!.thumb).toBeNull(); expect(fixed.show).toMatchObject({ seconds: 0.2 }); expect(fixed.show.auto.bars).toBe(4);
  });
  it("opens projects saved before scenes existed", () => {
    const old = JSON.parse(JSON.stringify(project())); delete old.scenes; delete old.show; for (const s of old.surfaces) { delete s.colour; delete s.react; delete s.mask.points; }
    const p = sanitiseProject(old)!; expect(p.scenes).toEqual([]); expect(p.surfaces[0]!.react.band).toBe("off");
  });
  it("carries media in a package, without the photo guide, and remaps ids everywhere", async () => {
    const p = project(); p.surfaces[0]!.source = { ...defaultSource("media"), assetId: "old1" }; p.reference = { assetId: "photo", x: 0, y: 0, scale: 1, opacity: 1, visible: true, surfaceOpacity: 1 };
    p.scenes = [captureScene(p, "a")];
    expect(mediaIds(p)).toEqual(["old1"]);
    const asset = (id: string) => ({ id, name: "clip", ext: ".png", missing: false }) as never;
    const built = await buildPackage(p, asset, true, async () => new Uint8Array([1, 2, 3]));
    expect(built.included).toBe(1); expect(built.json).not.toContain("photo");
    const read = readPackage(built.json)!; expect(read.media[0]!.name).toBe("clip.png");
    const out = remapMedia(read.project, new Map([["old1", "new1"]]));
    expect(out.surfaces[0]!.source.assetId).toBe("new1"); expect(out.scenes[0]!.looks[out.surfaces[0]!.id]!.source.assetId).toBe("new1");
    expect(readPackage(JSON.stringify(p))).toBeNull();
    expect((await buildPackage(p, asset, false)).included).toBe(0);
  });
  it("allows more than four videos only while they are small", () => {
    const hd = { w: 1920, h: 1080 }, small = { w: 640, h: 360 };
    expect(videoAllowed([hd, hd, hd], hd)).toBe(true); expect(videoAllowed([hd, hd, hd, hd], small)).toBe(false);
    expect(videoAllowed([small, small, small, small], small)).toBe(true); expect(videoAllowed(Array(8).fill(small), small)).toBe(false);
  });
  it("ships sixteen demos that all load, six of them shows with working content", () => {
    expect(liveDemos).toHaveLength(6); expect(new Set(DEMOS.map((d) => d.id)).size).toBe(DEMOS.length);
    for (const d of DEMOS) { const p = d.build(); expect(sanitiseProject(JSON.parse(JSON.stringify(p)))!.surfaces.length, d.id).toBe(p.surfaces.length); }
    for (const d of liveDemos) for (const s of d.build().surfaces) if (s.source.type === "effect") expect(effectById(s.source.effect).id, d.id).toBe(s.source.effect);
  });
});

describe("opening another project", () => {
  it("turns automatic visuals off", () => {
    const store = new MappingStore(memory()); store.edit(() => project());
    const runner = new ShowRunner(store); runner.tick(music(0), 0.03); runner.setAuto(true); runner.tick(music(1), 0.03);
    store.openDemo("club-live"); runner.tick(music(2), 0.03);
    expect(runner.status().auto).toBe(false);
  });
});

describe("saved projects", () => {
  const memory = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };
  it("renames, duplicates and deletes without saving other unsaved changes", () => {
    const store = new MappingStore(memory());
    store.save("First");
    const id = store.getState().project.id, surfaces = store.getState().project.surfaces.length;
    store.remove([store.getState().project.surfaces[0]!.id]); // not saved
    store.renameSaved(id, "  Renamed  ");
    expect(store.getState().project.name).toBe("Renamed");
    expect(store.getState().dirty).toBe(true);
    expect(store.savedProjects()[0]).toMatchObject({ name: "Renamed" });
    expect(store.savedProjects()[0]!.surfaces).toHaveLength(surfaces);
    store.duplicateSaved(id);
    expect(store.savedProjects().map((p) => p.name).sort()).toEqual(["Renamed", "Renamed copy"]);
    store.deleteSaved(id);
    expect(store.getState().saved.map((p) => p.name)).toEqual(["Renamed copy"]);
    expect(store.getState().saved[0]!.at).toBeGreaterThan(0);
  });
});
