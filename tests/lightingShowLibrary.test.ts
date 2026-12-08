/**
 * Lighting Phase L4D: show library (search, tags, save as, track association, missing resources), the portable
 * versioned export / import (schema checks, conflicts, group remapping, replacements, never overwriting, never
 * enabling or arming), fixture-group remapping with capability compatibility, the built-in templates (generic, no
 * strobe / laser, nothing invented) and the isolated preview / rehearsal with its explicit go-live.
 *
 * Rig: tests/helpers/lightingHarness.ts. Output is never armed here.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { createLightingRig, type LightingRig } from "./helpers/lightingHarness";
import { ShowStudio } from "../src/lighting/show/ShowStudio";
import { newClip, target } from "../src/lighting/show/model";
import { SHOW_TEMPLATES } from "../src/lighting/show/templates";
import { compatibility, remapShow } from "../src/lighting/show/library";
import { buildActionCatalog } from "../src/core/actions";
import { BUILT_IN_STYLES } from "../src/lighting/intelligence/styles";

let r: LightingRig;
let show: ShowStudio;
let front: string;
let spots: string;
const run = (seconds: number) => {
  for (let i = 0; i < Math.round(seconds * 40); i++) {
    r.h.timers.advance(25);
    r.tick();
  }
};
const rgb = () => [r.out(1), r.out(2), r.out(3)];

beforeEach(async () => {
  r = await createLightingRig();
  show = new ShowStudio({ lx: r.lx, host: r.svc, scheduler: r.h.scheduler, log: r.h.log, now: () => r.h.timers.now() });
  const g = r.lx.createGroup("Front", ["par1", "par2"]);
  const h = r.lx.createGroup("Spots", ["head1"]);
  if (typeof g === "string" || typeof h === "string") throw new Error("group");
  front = g.id;
  spots = h.id;
});

const colourClip = (hex: string, len = 16) => newClip("colour", 0, len, { name: hex, colour: hex, data: { kind: "colour", colour: hex, paletteId: null } });

/** A show with one Front colour track (red) and a scene clip referring to a scene that exists here. */
const sampleShow = (name = "Club night") => {
  const s = show.createShow({ name, tempo: { source: "fixed", bpm: 120 } }, 0)!;
  show.addTrack(s.id, { target: target([front]), name: "Front", role: "Front wash" });
  const tid = show.show(s.id)!.tracks[0].id;
  expect(show.addClip(s.id, tid, colourClip("#ff0000"))).toBeNull();
  return { s: show.show(s.id)!, tid };
};

describe("library", () => {
  it("search by name, tag, category and associated track title; tags are cleaned", () => {
    const { s } = sampleShow("Friday warm-up");
    const other = show.createShow({ name: "Drum and bass" }, 0)!;
    expect(show.setTags(s.id, [" chill ", "chill", "", "opening"])).toBeNull();
    expect(show.show(s.id)!.tags).toEqual(["chill", "opening"]);
    expect(show.allTags()).toEqual(["chill", "opening"]);
    expect(show.findShows({ text: "warm" }).map((x) => x.id)).toEqual([s.id]);
    expect(show.findShows({ tag: "chill" }).map((x) => x.id)).toEqual([s.id]);
    expect(show.findShows({ text: "bass" }).map((x) => x.id)).toEqual([other.id]);
    expect(show.associateTrack(other.id, { ref: "lib:42", title: "Amen Break Anthem" })).toBeNull();
    expect(show.show(other.id)!.mode).toBe("track");
    expect(show.findShows({ text: "amen" }).map((x) => x.id)).toEqual([other.id]);
    expect(show.findShows({ category: "track" }).map((x) => x.id)).toEqual([other.id]);
  });

  it("save as copies under a new name; the original is unchanged", () => {
    const { s } = sampleShow();
    const before = JSON.stringify(show.show(s.id));
    const copy = show.saveShowAs(s.id, "Club night v2")!;
    expect(copy.id).not.toBe(s.id);
    expect(copy.name).toBe("Club night v2");
    expect(copy.tracks[0].clips[0].data).toEqual(show.show(s.id)!.tracks[0].clips[0].data);
    expect(JSON.stringify(show.show(s.id))).toBe(before);
  });

  it("missing resources are flagged; the clip referring to them is kept, never removed", () => {
    const { s, tid } = sampleShow();
    show.addClip(s.id, tid, newClip("scene", 16, 8, { data: { kind: "scene", sceneId: "gone-scene" } }));
    const miss = show.missingResources(s.id);
    expect(miss.map((m) => `${m.kind}:${m.id}`)).toContain("scene:gone-scene");
    expect(show.show(s.id)!.tracks[0].clips).toHaveLength(2);
  });
});

describe("export / import", () => {
  it("exports versioned JSON with the patterns used and rig requirements (no patch addresses)", () => {
    const { s } = sampleShow();
    const text = show.exportShows([s.id])!;
    const pkg = JSON.parse(text);
    expect(pkg.format).toBe("dbdj-lighting-show");
    expect(pkg.schema).toBe(1);
    expect(pkg.shows).toHaveLength(1);
    expect(pkg.requirements.groups.map((g: { id: string }) => g.id)).toContain(front);
    expect(text).not.toMatch(/"address"|"universe"/);
    expect(show.exportShows([])).toBeNull();
  });

  it("rejects invalid files, foreign formats and newer schemas without changing anything", () => {
    const before = show.shows().length;
    expect(show.analyseImport("not json").errors[0]).toMatch(/valid JSON/);
    expect(show.analyseImport(JSON.stringify({ format: "other" })).errors[0]).toMatch(/isn't a DonkeyBillabongDJ/);
    expect(show.analyseImport(JSON.stringify({ format: "dbdj-lighting-show", schema: 99, shows: [{}] })).errors[0]).toMatch(/newer version/);
    expect(show.analyseImport(JSON.stringify({ format: "dbdj-lighting-show", schema: 1, shows: [] })).errors[0]).toMatch(/no shows/);
    const bad = show.analyseImport("{}");
    expect(show.importShows(bad, { groupMap: {} }).error).not.toBeNull();
    expect(show.shows()).toHaveLength(before);
  });

  it("round-trip into another rig: groups are remapped, nothing plays, nothing is armed, addresses untouched", async () => {
    const { s } = sampleShow();
    const text = show.exportShows([s.id])!;
    const r2 = await createLightingRig();
    const s2 = new ShowStudio({ lx: r2.lx, host: r2.svc, scheduler: r2.h.scheduler, now: () => r2.h.timers.now() });
    const wash = r2.lx.createGroup("Wash", ["par1", "par2", "bar1"]);
    if (typeof wash === "string") throw new Error(wash);
    const patch = JSON.stringify(r2.lx.fixtures().map((f) => [f.id, f.universe, f.address]));
    const a = s2.analyseImport(text);
    expect(a.errors).toEqual([]);
    expect(a.shows[0].conflict).toBe("none");
    expect(a.groups).toHaveLength(1);
    expect(a.groups[0].roles).toEqual(["Front wash"]);
    expect(a.groups[0].capabilities).toEqual(["colour"]);
    expect(s2.shows()).toHaveLength(0); // analysing changes nothing
    expect(s2.importShows(a, { groupMap: { [a.groups[0].id]: ["nope"] } }).error).toMatch(/existing fixture groups/);
    const res = s2.importShows(a, { groupMap: { [a.groups[0].id]: [wash.id] } });
    expect(res.error).toBeNull();
    const imp = s2.show(res.imported[0])!;
    expect(imp.tracks[0].target.groups).toEqual([wash.id]);
    expect(imp.tracks.every((t) => !t.armed)).toBe(true);
    expect(s2.transport.playing).toBe(false);
    expect(s2.transport.showId).toBeNull();
    expect(s2.active()).toBe(false);
    expect(r2.svc.isArmed()).toBe(false);
    expect(JSON.stringify(r2.lx.fixtures().map((f) => [f.id, f.universe, f.address]))).toBe(patch);
  });

  it("conflicts: same id imports as a renamed copy (or is skipped); the existing show is never overwritten", () => {
    const { s } = sampleShow();
    const text = show.exportShows([s.id])!;
    show.renameShow(s.id, "Mine");
    const before = JSON.stringify(show.show(s.id));
    const a = show.analyseImport(text);
    expect(a.shows[0].conflict).toBe("id");
    const skip = show.importShows(a, { groupMap: { [front]: [front] }, onConflict: "skip" });
    expect(skip.imported).toEqual([]);
    expect(skip.skipped[0]).toMatch(/already here/);
    const copy = show.importShows(a, { groupMap: { [front]: [front] } });
    expect(copy.imported).toHaveLength(1);
    expect(copy.imported[0]).not.toBe(s.id);
    expect(show.show(copy.imported[0])!.name).toBe("Club night (imported)");
    expect(JSON.stringify(show.show(s.id))).toBe(before);
  });

  it("missing references are reported and can be replaced; included scene copies are added on free pads", () => {
    r.lx.selectGroup(front);
    r.lx.setColour("#00ff00", { quantize: "immediate" });
    expect(r.lx.captureScene(1, { name: "Green" })).toBeNull();
    const sc = r.lx.scenes()[0];
    const { s, tid } = sampleShow();
    show.addClip(s.id, tid, newClip("scene", 16, 8, { data: { kind: "scene", sceneId: sc.id } }));
    const withRes = show.exportShows([s.id], { includeResources: true })!;
    const plain = show.exportShows([s.id])!;
    // Another rig without the scene.
    return createLightingRig().then((r2) => {
      const s2 = new ShowStudio({ lx: r2.lx, host: r2.svc, scheduler: r2.h.scheduler, now: () => r2.h.timers.now() });
      const a = s2.analyseImport(plain);
      expect(a.missing.map((m) => [m.kind, m.id, m.included])).toEqual([["scene", sc.id, false]]);
      const res = s2.importShows(a, { groupMap: {} });
      expect(res.error).toBeNull();
      // The clip is kept and flagged — never silently removed.
      expect(s2.show(res.imported[0])!.tracks[0].clips).toHaveLength(2);
      expect(s2.missingResources(res.imported[0]).some((m) => m.kind === "scene")).toBe(true);
      // With the copies included the scene arrives too (on a free pad), and nothing is flagged.
      const b = s2.analyseImport(withRes);
      expect(b.missing[0].included).toBe(true);
      const res2 = s2.importShows(b, { groupMap: {} }, { includeResources: true });
      expect(r2.lx.scenes().map((x) => x.id)).toContain(sc.id);
      expect(s2.missingResources(res2.imported[0]).filter((m) => m.kind === "scene")).toEqual([]);
      // Replacement: a scene that exists here instead.
      const r2sc = r2.lx.scenes()[0];
      const res3 = s2.importShows(a, { groupMap: {}, replacements: { [`scene:${sc.id}`]: r2sc.id } });
      const clip = s2.show(res3.imported[0])!.tracks[0].clips.find((c) => c.data.kind === "scene")!;
      expect(clip.data).toEqual({ kind: "scene", sceneId: r2sc.id });
    });
  });
});

describe("remapping and capability compatibility", () => {
  it("movement on static PARs is reported as incompatible; colour on mixed fixtures as partial", () => {
    const s = show.createShow({ name: "Move" }, 0)!;
    show.addTrack(s.id, { target: target([spots]), name: "Heads", role: "Left moving heads" });
    const tid = show.show(s.id)!.tracks[0].id;
    show.addClip(s.id, tid, newClip("movement", 0, 8, { data: { kind: "movement", positionPresetId: null, effect: "circle", size: 0.5 } }));
    const res = show.remapShow(s.id, { roles: { "Left moving heads": [front] } });
    expect(res.error).toBeNull();
    expect(show.show(s.id)!.tracks[0].target.groups).toEqual([front]);
    expect(res.issues.join()).toMatch(/none of its 2 fixture\(s\) support movement/);
    // Pure helpers: partial is named.
    const env = { supports: (id: string) => id === "par1" };
    expect(compatibility(["par1", "dim1"], ["colour"], env)[0]).toMatchObject({ status: "partial", supported: 1, total: 2 });
    expect(compatibility([], ["colour"], env)[0].status).toBe("none");
    expect(show.remapShow(s.id, { groups: { [front]: ["missing"] } }).error).toMatch(/existing fixture groups/);
  });

  it("remapShow is pure: an unmatched map returns the same show", () => {
    const { s } = sampleShow();
    expect(remapShow(s, { groups: { other: ["x"] } })).toBe(s);
    expect(remapShow(s, { roles: { "Front wash": ["g2"] } }).tracks[0].target).toEqual({ groups: ["g2"], fixtures: [] });
  });
});

describe("templates", () => {
  it("nine built-in templates: generic roles, no fixtures or groups, no strobe / laser, conservative intensity", () => {
    expect(SHOW_TEMPLATES).toHaveLength(9);
    for (const t of SHOW_TEMPLATES) {
      const { show: s, patterns } = t.build();
      expect(s.intensity).toBeLessThanOrEqual(0.8);
      for (const tr of s.tracks) expect(tr.target).toEqual({ groups: [], fixtures: [] });
      for (const p of patterns) for (const l of p.lanes) expect(l.target).toEqual({ groups: [], fixtures: [] });
      const clips = [...s.tracks.flatMap((x) => x.clips), ...s.slots.map((x) => x.clip)];
      for (const c of clips) if (c.data.kind === "effect" || c.data.kind === "movement") expect(String((c.data as { type?: unknown; effect?: unknown }).type ?? (c.data as { effect?: unknown }).effect)).not.toMatch(/strobe|laser/i);
      expect(JSON.stringify(clips.map((c) => c.lanes)) + JSON.stringify(patterns)).not.toMatch(/strobe|laser/i);
      // Every Director style a template names is a real built-in style (nothing flagged missing on a fresh rig).
      for (const c of clips) if (c.data.kind === "director" && c.data.style) expect(BUILT_IN_STYLES.map((x) => x.id)).toContain(c.data.style);
    }
  });

  it("a show from a template drives nothing until remapped; then it is an ordinary editable show", () => {
    const s = show.createFromTemplate("club", "Saturday")!;
    expect(s.name).toBe("Saturday");
    expect(show.missingResources(s.id).filter((m) => m.kind !== "group" && m.kind !== "fixture")).toEqual([]);
    show.play(s.id);
    run(0.2);
    expect(rgb()).toEqual([0, 0, 0]); // no fixtures until roles are mapped
    show.stop();
    const res = show.remapShow(s.id, { roles: { "Front wash": [front] } });
    expect(res.error).toBeNull();
    const t = show.show(s.id)!.tracks.find((x) => x.role === "Front wash")!;
    expect(t.target.groups).toEqual([front]);
    // The template's pattern (on Rear wash) drives nothing until its role is mapped; then its empty lanes are
    // spread over the role's fixtures in patch order (never touching lanes that already have fixtures).
    const rear = show.show(s.id)!.tracks.find((x) => x.role === "Rear wash")!;
    const pid = (rear.clips.find((c) => c.data.kind === "pattern")!.data as { patternId: string }).patternId;
    expect(show.pattern(pid)!.lanes.every((l) => !l.target.groups.length && !l.target.fixtures.length)).toBe(true);
    show.remapShow(s.id, { roles: { "Rear wash": [front] } });
    expect(show.pattern(pid)!.lanes.map((l) => l.target.fixtures[0])).toEqual(show.pattern(pid)!.lanes.map((_, i) => ["par1", "par2"][i % 2]));
    expect(show.renameShow(s.id, "Edited")).toBeNull();
    // Your own templates.
    const mine = show.saveAsTemplate(s.id, "My template")!;
    expect(mine.category).toBe("template");
    expect(show.templates().some((x) => x.id === mine.id && !x.builtIn)).toBe(true);
    const fromMine = show.createFromTemplate(mine.id)!;
    expect(fromMine.category).not.toBe("template");
    expect(show.createFromTemplate("nope")).toBeNull();
  });
});

describe("preview and rehearsal", () => {
  it("clip preview is heard only in the preview; the live output never changes; go-live is explicit", () => {
    const { s, tid } = sampleShow();
    const clip = show.show(s.id)!.tracks[0].clips[0];
    expect(show.previewClip(s.id, { trackId: tid, clipId: clip.id })).toBeNull();
    run(0.1);
    expect(rgb()).toEqual([0, 0, 0]);
    expect(r.lx.resolvedLook("par1", "preview")?.colour).toEqual({ r: 1, g: 0, b: 0 });
    expect(show.shows().some((x) => x.id.startsWith("preview:"))).toBe(false); // never saved
    show.goLive(); // a transient clip preview can't go live
    expect(show.transport.target).toBe("preview");
    // A whole section: rehearse, then go live explicitly.
    const mk = show.addMarker(s.id, 0, "Intro", "intro")!;
    expect(show.previewSection(s.id, mk.id)).toBeNull();
    run(0.1);
    expect(rgb()).toEqual([0, 0, 0]);
    show.goLive();
    expect(show.transport.target).toBe("live");
    run(0.1);
    expect(rgb()).toEqual([255, 0, 0]);
    expect(r.svc.isArmed()).toBe(false);
  });

  it("pattern preview stays in the preview", () => {
    const p = show.createPattern("chase-4")!;
    expect(show.previewPattern(p.id)).toBeNull();
    run(0.5);
    expect(rgb()).toEqual([0, 0, 0]);
    expect(show.transport.showId).toBe(`preview:${p.id}`);
  });

  it("launcher rehearsal: clips launched on the preview target don't reach the live output until go-live", () => {
    const { s, tid } = sampleShow();
    show.assignSlot(s.id, tid, 0, colourClip("#0000ff", 4), { quantize: "immediate" });
    show.focusLauncher({ showId: s.id });
    show.setLauncherTarget("preview");
    expect(show.launchSlot(0, 0)).toBeNull();
    run(0.1);
    expect(rgb()).toEqual([0, 0, 0]);
    expect(r.lx.resolvedLook("par1", "preview")?.colour).toEqual({ r: 0, g: 0, b: 1 });
    show.goLive();
    run(0.1);
    expect(rgb()).toEqual([0, 0, 255]);
  });

  it("rehearsal recording captures preview actions (and only those); takes are named as rehearsals", () => {
    show.setRehearsal(true);
    expect(show.startRecording("capture")).toBeNull();
    r.lx.selectGroup(front);
    r.lx.setColour("#ff0000", { quantize: "immediate" }); // live: not part of a rehearsal
    r.lx.setPreview(true);
    r.lx.setColour("#00ff00", { quantize: "immediate" });
    run(0.5);
    expect(show.stopRecording()).toMatch(/Recorded 1 action/);
    expect(show.saveTake()).toBeNull();
    const saved = show.shows().find((x) => x.category === "recorded")!;
    expect(saved.name).toMatch(/Rehearsal/);
    expect(show.setRehearsal(false)).toBeUndefined();
  });
});

describe("catalogue actions (MIDI Learn, keyboard, custom mappings)", () => {
  it("every Show Studio catalogue action has a bus handler", () => {
    show.registerBusActions(r.h.bus);
    const ids = buildActionCatalog().map((a) => a.id).filter((id) => /^lighting\.(show|pattern|sequencer|clip|automation|recording)[.\d]/.test(id));
    expect(ids.length).toBeGreaterThan(60);
    expect(ids.filter((id) => !r.h.bus.has(id))).toEqual([]);
  });

  it("the show transport over the bus plays / pauses / stops the lighting show and never touches a deck", () => {
    show.registerBusActions(r.h.bus);
    const { s } = sampleShow();
    show.load(s.id);
    const decks = JSON.stringify(r.h.engine.getState().decks.map((d) => [d.playing, d.status]));
    r.h.bus.send("lighting.show.play");
    run(0.1);
    expect(show.transport.playing).toBe(true);
    expect(rgb()).toEqual([255, 0, 0]);
    r.h.bus.send("lighting.show.play", 0); // releases do nothing
    expect(show.transport.playing).toBe(true);
    r.h.bus.send("lighting.show.play"); // pause
    expect(show.transport.playing).toBe(false);
    r.h.bus.send("lighting.show.stop");
    run(0.1);
    expect(rgb()).toEqual([0, 0, 0]);
    expect(JSON.stringify(r.h.engine.getState().decks.map((d) => [d.playing, d.status]))).toBe(decks);
    r.h.bus.send("lighting.show1");
    expect(show.transport.showId).toBe(s.id);
    r.h.bus.send("lighting.recording.capture");
    expect(show.recorder.recording).toBe(true);
    r.h.bus.send("lighting.recording.capture");
    expect(show.recorder.recording).toBe(false);
    expect(r.svc.isArmed()).toBe(false);
  });
});

describe("rapid-flashing default (L4D safety migration)", () => {
  it("new setups start with rapid flashing restricted and no notice", () => {
    expect(r.svc.getConfig().safety.noRapidFlashing).toBe(true);
    expect(r.svc.safetyNotice()).toBeNull();
    r.svc.strobe(true);
    expect(r.svc.sound.manualStrobe).toBe(false); // refused while restricted
  });

  it("setups saved before L4D keep their stored choice (absent = allowed) and see a one-time notice", async () => {
    const preL1 = await createLightingRig({ stored: { version: 1, fixtures: [] } });
    expect(preL1.svc.getConfig().safety.noRapidFlashing).toBe(false);
    expect(preL1.svc.safetyNotice()).toMatch(/not certified/);
    const l1 = await createLightingRig({ stored: { version: 1, fixtures: [], safety: { noRapidFlashing: false, maxOutput: 0.8, uvMax: 1 } } });
    expect(l1.svc.getConfig().safety).toMatchObject({ noRapidFlashing: false, maxOutput: 0.8 });
    expect(l1.svc.safetyNotice()).not.toBeNull();
    l1.svc.dismissSafetyNotice(false); // keep flashing allowed — the performer's choice
    expect(l1.svc.getConfig().safety.noRapidFlashing).toBe(false);
    expect(l1.svc.safetyNotice()).toBeNull();
    // Someone who had already switched it on sees nothing.
    const on = await createLightingRig({ stored: { version: 1, fixtures: [], safety: { noRapidFlashing: true, maxOutput: 1, uvMax: 1 } } });
    expect(on.svc.safetyNotice()).toBeNull();
    // Dismissing with "restrict" switches it on; changing the switch directly also ends the notice.
    const a = await createLightingRig({ stored: { version: 1, fixtures: [] } });
    a.svc.dismissSafetyNotice(true);
    expect(a.svc.getConfig().safety.noRapidFlashing).toBe(true);
    const b = await createLightingRig({ stored: { version: 1, fixtures: [] } });
    b.svc.setSafety({ noRapidFlashing: false });
    expect(b.svc.safetyNotice()).toBeNull();
  });
});
