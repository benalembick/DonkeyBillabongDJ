/**
 * Lighting Phase L5C: AI Set Studio lighting preparation.
 *
 *  - Local, explainable generation of editable TRACK shows (stable track refs) from set order, prepared sections,
 *    grids, energy and track preferences — three combinable modes; brightness limits; movement only when allowed.
 *  - The DJ set is never modified; an existing saved set lighting is never silently replaced.
 *  - Set Show mode resolves lighting from the ACTUAL track on the deck (skipped tracks' shows never run).
 *  - Transition lighting per pair; Blend Steering Group lighting optional and backward compatible.
 *  - Readiness keeps audio, lighting and hardware separate.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { createLightingRig, type LightingRig } from "./helpers/lightingHarness";
import { timingAt } from "./helpers/musicPorts";
import { ShowStudio } from "../src/lighting/show/ShowStudio";
import { DjLightingIntegration, type AutoDjSnapshot, type DjDeckSnapshot } from "../src/lighting/integration/DjLightingIntegration";
import { DEFAULT_SET_LIGHTING, generateSetLighting, setLightingReadiness, setTrackInputs, transitionKey, type SetTrackInput } from "../src/lighting/integration/setLighting";
import { groupTransitionLighting, sanitiseBlendGroupLighting, sanitiseIntegration } from "../src/lighting/integration/config";
import { trackSections } from "../src/lighting/intelligence/structure";
import { migrateGroup } from "../src/setstudio/BlendGroups";
import { DEFAULT_INTEGRATION } from "../src/lighting/integration/types";
import { BUILT_IN_PALETTES } from "../src/lighting/performance/colours";
import type { DeckTiming } from "../src/core/engine/timing";

const env = {
  palette: (id: string) => BUILT_IN_PALETTES.find((p) => p.id === id)?.colours.slice() ?? null,
  styleExists: (id: string) => id === "club",
  sceneExists: (id: string) => id === "sc-drop",
  movementGroups: [] as string[],
  allGroup: "all",
};
const sec = (label: string, start: number, end: number) => ({ label: label as never, start, end, confidence: 0.8, source: "analysed" as const });
const track = (ref: string, energy: number | null, over: Partial<SetTrackInput> = {}): SetTrackInput => ({
  slotId: `s-${ref}`,
  ref,
  title: ref.toUpperCase(),
  bpm: 120,
  firstBeat: 0,
  durationSec: 128,
  hasGrid: true,
  sections: [sec("intro", 0, 16), sec("build", 16, 32), sec("drop", 32, 64), sec("breakdown", 64, 96), sec("outro", 96, 128)],
  energy,
  meta: null,
  ...over,
});

describe("set lighting generation (local, explainable)", () => {
  it("one editable track show per set track, sections → colour / brightness / effect clips + markers (stable refs)", () => {
    const plan = generateSetLighting([track("a", 4), track("b", 8)], { modes: ["energy"] }, env);
    expect(plan.tracks.map((t) => t.ref)).toEqual(["a", "b"]);
    const s = plan.tracks[1].show!;
    expect(s.mode).toBe("track");
    expect(s.trackRef).toBe("b");
    expect(s.category).toBe("set");
    expect(s.markers.map((m) => m.label)).toEqual(["intro", "build", "drop", "breakdown", "outro"]);
    expect(s.markers[2].t).toBe(64); // 32 s × 2 beats/s
    const names = s.tracks.map((t) => t.name);
    expect(names).toEqual(["Colour", "Brightness", "Effects"]);
    expect(s.tracks[2].clips.every((c) => c.data.kind === "effect" && !["strobe"].includes(String((c.data as { type: string }).type)))).toBe(true);
    // No effects in breakdowns / intros / outros.
    const fxStarts = s.tracks[2].clips.map((c) => c.start);
    expect(fxStarts).toEqual([32, 64]); // build (buildUp) and drop
    expect(plan.summary.join(" ")).toMatch(/not changed/);
  });

  it("Energy Journey: brighter for higher-energy tracks; breakdowns dimmer; always inside the brightness limits", () => {
    const plan = generateSetLighting([track("lo", 2), track("hi", 9)], { modes: ["energy"], brightness: { min: 0.3, max: 0.9 } }, env);
    const level = (i: number, label: string) => {
      const s = plan.tracks[i].show!;
      const m = s.markers.find((x) => x.label === label)!;
      const c = s.tracks[1].clips.find((x) => x.start === m.t)!;
      return (c.data as { to: number }).to;
    };
    expect(level(1, "drop")).toBeGreaterThan(level(0, "drop"));
    expect(level(1, "breakdown")).toBeLessThan(level(1, "drop"));
    for (const t of plan.tracks) for (const c of t.show!.tracks[1].clips) {
      const d = c.data as { from: number; to: number };
      expect(d.from).toBeGreaterThanOrEqual(0.3);
      expect(d.to).toBeLessThanOrEqual(0.9);
    }
    // Palette by energy band: low → ocean, high → fire.
    expect(plan.tracks[0].notes.join(" ")).toMatch(/ocean/);
    expect(plan.tracks[1].notes.join(" ")).toMatch(/fire/);
  });

  it("Consistent Style: one palette + style; Track Personality: each track's own preferences", () => {
    const cons = generateSetLighting([track("a", 3), track("b", 9)], { modes: ["consistent"], palettes: ["ice"], style: "club" }, env);
    expect(cons.tracks.every((t) => t.notes.some((n) => /set's palette/.test(n)))).toBe(true);
    expect(cons.tracks[0].show!.tracks.find((t) => t.name === "Director")!.clips[0].data).toMatchObject({ kind: "director", style: "club" });
    const pers = generateSetLighting([track("a", 5, { meta: { palette: "neon", style: "club" } }), track("b", 5)], { modes: ["personality"] }, env);
    expect(pers.tracks[0].notes.join(" ")).toMatch(/own palette/);
    expect(pers.tracks[0].show!.tracks.some((t) => t.name === "Director")).toBe(true);
    expect(pers.tracks[1].show!.tracks.some((t) => t.name === "Director")).toBe(false);
  });

  it("no grid → no show (fallback, audio unaffected); movement only when permitted and calibrated; scenes only if they exist", () => {
    const plan = generateSetLighting([track("x", 6, { hasGrid: false, bpm: null }), track("y", 8)], { modes: ["energy"], movement: true, drop: { sceneId: "sc-drop", boost: 0.1 }, breakdown: { sceneId: "missing", dim: 0.3 } }, env);
    expect(plan.tracks[0].show).toBeNull();
    expect(plan.tracks[0].notes[0]).toMatch(/fallback/);
    const y = plan.tracks[1].show!;
    expect(y.tracks.some((t) => t.name === "Movement")).toBe(false); // no calibrated group
    const scenes = y.tracks[2].clips.filter((c) => c.data.kind === "scene");
    expect(scenes.map((c) => (c.data as { sceneId: string }).sceneId)).toEqual(["sc-drop"]);
    const withMove = generateSetLighting([track("y", 8)], { modes: ["energy"], movement: true }, { ...env, movementGroups: ["heads"] });
    const mv = withMove.tracks[0].show!.tracks.find((t) => t.name === "Movement")!;
    expect(mv.target.groups).toEqual(["heads"]);
    // Clips on one lighting track never overlap (Show Studio's rule).
    for (const t of y.tracks) for (let i = 1; i < t.clips.length; i++) expect(t.clips[i - 1].start + t.clips[i - 1].length).toBeLessThanOrEqual(t.clips[i].start);
  });

  it("transitions by stable pair refs: energy up → Build and Release, down → Breakdown, similar → Smooth", () => {
    const plan = generateSetLighting([track("a", 4), track("b", 8), track("c", 8), track("d", 3)], { modes: ["energy"] }, env);
    expect(plan.transitions.map((t) => [t.key, t.lighting.presetId])).toEqual([
      [transitionKey("a", "b"), "build-release"],
      [transitionKey("b", "c"), "smooth-colour"],
      [transitionKey("c", "d"), "breakdown"],
    ]);
  });

  it("inputs come from the set ORDER and preparation records — read-only", () => {
    const slots = [
      { id: "2", position: 1, track: { ref: "b", title: "B", durationSec: 200 }, targetEnergy: 7, actualEnergy: 6 },
      { id: "1", position: 0, track: { ref: "a", title: "A", durationSec: 180 }, targetEnergy: null, actualEnergy: 5 },
      { id: "3", position: 2, track: null, targetEnergy: 8, actualEnergy: null },
    ];
    const frozen = JSON.stringify(slots);
    const prep = (ref: string) => (ref === "a" ? { bpm: 124, duration: 181, beatGrid: { bpm: 124, firstBeat: 0.2 }, sections: [{ kind: "drop", start: 30, end: 60, confidence: 0.7 }], lighting: { palette: "warm" } } : undefined);
    const ins = setTrackInputs(slots, prep, (u, a) => trackSections(u as never, a));
    expect(ins.map((x) => [x.ref, x.energy, x.hasGrid])).toEqual([["a", 5, true], ["b", 7, false]]);
    expect(ins[0].sections[0]).toMatchObject({ label: "drop", start: 30 });
    expect(ins[0].meta).toEqual({ palette: "warm" });
    expect(JSON.stringify(slots)).toBe(frozen);
  });
});

describe("readiness: audio, lighting and hardware are separate", () => {
  it("a lighting gap never marks audio unavailable; hardware is never 'verified'", () => {
    const tracks = [{ ...track("a", 5), audioOk: true }, { ...track("b", 5, { hasGrid: false, sections: [] }), audioOk: true }];
    const r = setLightingReadiness(tracks, { showFor: (ref) => (ref === "a" ? ({ id: "s1" } as never) : null), missing: () => ["scene \"X\""], unsupported: () => [], hasTransitionLighting: () => false, movingHeadsUncalibrated: 2 });
    expect(r.rows[0]).toMatchObject({ audio: "ready", lighting: "missing" });
    expect(r.rows[1].audio).toBe("ready");
    expect(r.rows[1].lighting).toBe("none");
    expect(r.rows[1].issues).toEqual(expect.arrayContaining(["no beat grid", "no prepared sections", "no track / set show"]));
    expect(r.hardware).toMatch(/not verified/);
    expect(r.hardware).toMatch(/2 moving head/);
  });
});

describe("Blend Steering Group lighting (optional, backward compatible)", () => {
  it("old groups load unchanged; lighting survives migration and converts to transition lighting", () => {
    const base = { id: "g1", name: "Peak", tracks: [{ ref: { ref: "a" } }] };
    expect("lighting" in migrateGroup(base)).toBe(false);
    const g = migrateGroup({ ...base, lighting: { enabled: true, presetId: "palette-exchange", brightness: "dip", movement: "hold", directorStyle: "club", triggers: "suppressed", junk: 1 } });
    expect(g.lighting).toMatchObject({ enabled: true, presetId: "palette-exchange", brightness: "dip", movement: "hold", colour: "preset", triggers: "suppressed" });
    expect(sanitiseBlendGroupLighting(42)).toBeUndefined();
    const tl = groupTransitionLighting(g.lighting!);
    expect(tl).toMatchObject({ enabled: true, presetId: "palette-exchange", movement: "hold", suppressTriggers: true });
    expect(tl.lanes.map((l) => l.param).sort()).toEqual(["brightness", "directorStyle"]);
    expect(Math.min(...tl.lanes.find((l) => l.param === "brightness")!.keyframes.map((k) => Number(k.v)))).toBeGreaterThanOrEqual(0.35);
  });
});

describe("saving and Set Show playback", () => {
  let r: LightingRig;
  let shows: ShowStudio;
  let dj: DjLightingIntegration;
  let timing: (DeckTiming | null)[];
  let tracks: ({ ref: string | null; title: string | null } | null)[];
  let decks: DjDeckSnapshot[];
  let auto: AutoDjSnapshot;
  let setId: string | null;
  const deck = (ref: string | null): DjDeckSnapshot => ({ ready: !!ref, playing: !!ref, ref, title: ref, outputGain: 1, assign: "A", hotcues: [], loop: false, roll: null, slipping: false, stemsMuted: [false, false, false, false] });
  const run = (s: number) => {
    for (let i = 0; i < Math.round(s * 40); i++) {
      r.h.timers.advance(25);
      r.tick();
    }
  };
  beforeEach(async () => {
    r = await createLightingRig();
    timing = [timingAt(0, 40, 120), timingAt(1, 0, 120)];
    tracks = [{ ref: "a", title: "A" }, { ref: "b", title: "B" }];
    decks = [deck("a"), deck("b")];
    auto = { status: "ACTIVE", deck: 0, current: "a", next: "b", transition: null, nextSeconds: 60, message: "" };
    setId = "set1";
    shows = new ShowStudio({ lx: r.lx, host: r.svc, scheduler: r.h.scheduler, now: () => r.h.timers.now(), ports: { deckTiming: (i) => timing[i] ?? null, deckTrack: (i) => tracks[i] ?? null, masterDeck: () => auto.deck, deckCount: () => 2 } });
    dj = new DjLightingIntegration({ host: r.svc, lx: r.lx, shows, now: () => r.h.timers.now(), ports: { decks: () => decks, crossfader: () => 0, masterDeck: () => auto.deck, autoDj: () => auto, trackLighting: () => null, setId: () => setId } });
  });

  it("saves shows (one undo step) + mapping; never replaces silently; the old shows are kept", () => {
    const plan = generateSetLighting([track("a", 5), track("b", 8)], { modes: ["energy"] }, env);
    const before = shows.config.shows.length;
    expect(dj.saveSetLighting("set1", "My set", plan, { ...DEFAULT_SET_LIGHTING, modes: ["energy"] })).toBeNull();
    expect(shows.config.shows.length).toBe(before + 2);
    expect(dj.setLighting("set1")!.shows).toEqual({ a: plan.tracks[0].show!.id, b: plan.tracks[1].show!.id });
    expect(sanitiseIntegration(r.svc.getConfig().performance.integration).sets.set1.transitions[transitionKey("a", "b")].presetId).toBe("build-release");
    const plan2 = generateSetLighting([track("a", 5), track("b", 8)], { modes: ["consistent"] }, env);
    expect(dj.saveSetLighting("set1", "My set", plan2, DEFAULT_SET_LIGHTING)).toMatch(/already has saved lighting/);
    expect(dj.saveSetLighting("set1", "My set", plan2, DEFAULT_SET_LIGHTING, { replace: true })).toBeNull();
    expect(shows.config.shows.length).toBe(before + 4); // the first version's shows are still there
    shows.undo();
    expect(shows.config.shows.length).toBe(before + 2);
  });

  it("Set Show: the ACTUAL track on the deck picks its set show; a different set or no set → none", () => {
    const plan = generateSetLighting([track("a", 5), track("b", 8)], { modes: ["energy"] }, env);
    dj.saveSetLighting("set1", "My set", plan, DEFAULT_SET_LIGHTING);
    dj.update({ enabled: true, autoDj: { ...DEFAULT_INTEGRATION.autoDj, mode: "setShow" } });
    expect(dj.showFor("a")).toBe(plan.tracks[0].show!.id);
    expect(dj.showFor("zzz")).toBeNull(); // skipped / unknown track: nothing from the set
    setId = "other";
    expect(dj.showFor("a")).toBeNull();
    setId = "set1";
    expect(dj.readiness("b").state).toBe("ready");
    // Transition b → a? Not a set pair: no set transition lighting is used.
    auto = { ...auto, status: "TRANSITIONING", transition: { outDeck: 0, inDeck: 1, progress: 0.1, incoming: "b", preparedId: null } };
    run(0.05);
    expect(dj.transition().lighting?.presetId).toBe("build-release");
    expect(r.svc.isArmed()).toBe(false);
  });
});
