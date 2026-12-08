/**
 * Lighting Phase L4B: arrangement editing (overlap rule, move / resize / split / duplicate / copy-paste, undo),
 * capability-aware automation lanes and keyframes, seek reconstruction without intermediate frames, track-following
 * shows (deck authoritative: seek, pause, wrong track, slip), live-clock shows, musical-section markers (lighting-only,
 * the track's data untouched), reactive / Director clips through the runtime overlay (performer takeover wins),
 * automatic show selection and the Lighting Automation Launchpad profile.
 *
 * Rig: tests/helpers/lightingHarness.ts + spot1 (documented gobo / prism / wheel / zoom, moving head @70).
 * Output is armed only on the fake bridge where frames are inspected.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { createLightingRig, RIG, type LightingRig } from "./helpers/lightingHarness";
import { deckSnap, fakePorts, timingAt, type FakePorts } from "./helpers/musicPorts";
import { padId, sideId, topId, TOP } from "../src/controllers/launchpad/surface";
import { factoryProfile, lightingSubcategory, PROFILE_IDS } from "../src/controllers/launchpad/profiles";
import { ShowStudio, type ShowPorts } from "../src/lighting/show/ShowStudio";
import { newClip, target } from "../src/lighting/show/model";
import { IntelligentLighting } from "../src/lighting/intelligence/IntelligentLighting";
import type { DeckTiming } from "../src/core/engine/timing";
import type { FixtureDef, PatchedFixture } from "../src/lighting/fixtures";
import type { LightingClip } from "../src/lighting/show/types";
import type { LaunchpadPerformance } from "../src/controllers/launchpad/LaunchpadPerformance";

const SPOT_DEF: FixtureDef = {
  id: "test/spot",
  manufacturer: "Test",
  model: "Spot",
  category: "moving-head",
  modes: [
    {
      name: "10ch",
      channels: [
        { name: "Pan", type: "pan" },
        { name: "Pan fine", type: "panFine" },
        { name: "Tilt", type: "tilt" },
        { name: "Tilt fine", type: "tiltFine" },
        { name: "Dimmer", type: "intensity" },
        { name: "Colour", type: "colorWheel", capabilities: [{ min: 0, max: 9, name: "White", colour: "#ffffff" }, { min: 10, max: 19, name: "Red", colour: "#ff0000" }] },
        { name: "Gobo", type: "gobo", capabilities: [{ min: 0, max: 7, name: "Open" }, { min: 8, max: 15, name: "Gobo 1" }, { min: 16, max: 23, name: "Gobo 2" }] },
        { name: "Zoom", type: "zoom" },
        { name: "Prism", type: "prism", capabilities: [{ min: 0, max: 127, name: "No prism" }, { min: 128, max: 255, name: "3-facet prism" }] },
        { name: "Reset", type: "maintenance", capabilities: [{ min: 0, max: 199, name: "No function" }, { min: 200, max: 255, name: "Reset" }] },
      ],
    },
  ],
};
const SPOT: PatchedFixture = { id: "spot1", name: "Spot 1", defId: "test/spot", mode: "10ch", universe: 1, address: 70, channelCount: 10 };

/** Controllable deck ports: what the show reads (it has no way to write a deck). */
interface Decks {
  timing: (DeckTiming | null)[];
  slip: (number | null)[];
  track: ({ ref: string | null; title: string | null } | null)[];
  master: number | null;
  sections: ReturnType<NonNullable<ShowPorts["sections"]>>;
}
const deckPorts = (d: Decks): ShowPorts => ({
  deckTiming: (i) => d.timing[i] ?? null,
  slipBeat: (i) => d.slip[i] ?? null,
  deckTrack: (i) => d.track[i] ?? null,
  masterDeck: () => d.master,
  deckCount: () => 2,
  sections: () => d.sections,
  deckBeats: () => 512,
});
/** Timing at a beat (120 BPM). */
const at = (deck: number, beat: number, playing = true) => timingAt(deck, beat * 0.5, 120, playing);

let r: LightingRig;
let show: ShowStudio;
let decks: Decks;
let front: string;
let spots: string;
const run = (s: number) => {
  for (let i = 0; i < Math.round(s * 40); i++) {
    r.h.timers.advance(25);
    r.tick();
  }
};
const clipOn = (trackId: string, c: LightingClip, showId: string) => expect(show.addClip(showId, trackId, c)).toBeNull();
const brightness = (start: number, length: number, from = 1, to = from, over: Partial<LightingClip> = {}) => newClip("brightness", start, length, { data: { kind: "brightness", from, to, curve: "linear" }, ...over });
/** A standalone show (fixed 120 BPM) with one Front track. */
const oneTrackShow = (duration = 64) => {
  const s = show.createShow({ name: "S", tempo: { source: "fixed", bpm: 120 }, duration }, 0)!;
  show.addTrack(s.id, { target: target([front]) });
  return { id: s.id, track: show.show(s.id)!.tracks[0].id };
};

beforeEach(async () => {
  r = await createLightingRig({ stored: { version: 1, universes: [{ universe: 1, output: "artnet" }], fixtures: [...RIG, SPOT], customDefs: [SPOT_DEF], armAtStart: false } });
  decks = { timing: [null, null], slip: [null, null], track: [null, null], master: null, sections: [] };
  show = new ShowStudio({ lx: r.lx, host: r.svc, scheduler: r.h.scheduler, log: r.h.log, now: () => r.h.timers.now(), ports: deckPorts(decks) });
  const g = r.lx.createGroup("Front", ["par1", "par2"]);
  const h = r.lx.createGroup("Spots", ["spot1"]);
  if (typeof g === "string" || typeof h === "string") throw new Error("group");
  front = g.id;
  spots = h.id;
});

describe("arrangement editing", () => {
  it("overlap rule: the placed clip wins its range (covered → removed, partly → trimmed, inside → split around)", () => {
    const a = brightness(0, 8, 1, 1, { id: "a" });
    const b = brightness(10, 2, 1, 1, { id: "b" });
    const c = brightness(14, 4, 1, 1, { id: "c" });
    let clips = [a, b, c];
    clips = ShowStudio.place(clips, brightness(4, 12, 0.5, 0.5, { id: "n" }));
    expect(clips.map((x) => [x.id, x.start, x.length, x.offset])).toEqual([["a", 0, 4, 0], ["n", 4, 12, 0], ["c", 16, 2, 2]]);
    const inside = ShowStudio.place([brightness(0, 16, 1, 1, { id: "big" })], brightness(4, 4, 0, 0, { id: "in" }));
    expect(inside.map((x) => [x.start, x.length])).toEqual([[0, 4], [4, 4], [8, 8]]);
    expect(inside[2].offset).toBe(8);
  });

  it("move (snapped), resize / trim, split, duplicate, copy-paste, delete — each undoable", () => {
    const s = oneTrackShow();
    clipOn(s.track, brightness(0, 4, 1, 1, { id: "x" }), s.id);
    const ref = { trackId: s.track, clipId: "x" };
    show.snapBeats = 1;
    expect(show.moveClips(s.id, [ref], 2.4)).toBeNull();
    expect(show.clipOf(s.id, ref)!.start).toBe(2);
    expect(show.moveClips(s.id, [ref], 100)).toMatch(/outside the show/);
    expect(show.resizeClip(s.id, ref, { start: 3 })).toBeNull();
    expect([show.clipOf(s.id, ref)!.start, show.clipOf(s.id, ref)!.length, show.clipOf(s.id, ref)!.offset]).toEqual([3, 3, 1]);
    expect(show.splitClipAt(s.id, ref, 4)).toBeNull();
    expect(show.show(s.id)!.tracks[0].clips).toHaveLength(2);
    show.undo();
    expect(show.show(s.id)!.tracks[0].clips).toHaveLength(1);
    expect(show.duplicateClips(s.id, [ref])).toBeNull();
    expect(show.show(s.id)!.tracks[0].clips.map((c) => c.start)).toEqual([3, 6]);
    expect(show.copyClips(s.id, [ref])).toBe(1);
    expect(show.pasteClips(s.id, s.track, 20)).toBeNull();
    expect(show.show(s.id)!.tracks[0].clips.map((c) => c.start)).toEqual([3, 6, 20]);
    expect(show.deleteClips(s.id, [ref])).toBeNull();
    expect(show.show(s.id)!.tracks[0].clips).toHaveLength(2);
    show.undo();
    expect(show.show(s.id)!.tracks[0].clips).toHaveLength(3);
  });

  it("mute / solo / arm are performance state (no undo step); a clip may not run past the show", () => {
    const s = oneTrackShow(16);
    const before = show.canUndo();
    show.setTrack(s.id, s.track, { mute: true });
    expect(show.canUndo()).toBe(before);
    expect(show.addClip(s.id, s.track, brightness(12, 8))).toMatch(/end after the show/);
    expect(show.setShowProps(s.id, { duration: 8 })).toBeNull();
    clipOn(s.track, brightness(0, 8), s.id);
    expect(show.setShowProps(s.id, { duration: 4 })).toMatch(/Clips run past/);
  });
});

describe("automation lanes", () => {
  it("only parameters the target's fixtures document; movement only on calibrated heads; no strobe / reset", () => {
    const fp = show.availableParams(target([front]));
    expect(fp).toEqual(expect.arrayContaining(["dimmer", "colour", "red", "white"]));
    expect(fp).not.toContain("gobo");
    expect(fp).not.toContain("pan");
    const sp = show.availableParams(target([spots]));
    expect(sp).toEqual(expect.arrayContaining(["dimmer", "gobo", "prism", "zoom", "colorWheel", "colour"]));
    expect(sp).not.toContain("pan"); // not calibrated yet
    expect(r.lx.saveCalibration("spot1", { enabled: true, panMin: 0.2, panMax: 0.8, tiltMin: 0.3, tiltMax: 0.7, maxSpeed: 4 })).toBeNull();
    expect(show.availableParams(target([spots]))).toEqual(expect.arrayContaining(["pan", "tilt", "move.size"]));
    expect(show.optionsFor(target([spots]), "gobo")).toEqual(["Open", "Gobo 1", "Gobo 2"]);
  });

  it("discrete keyframes: documented options only, always hold; clearing needs confirmation", () => {
    const s = show.createShow({ tempo: { source: "fixed", bpm: 120 } }, 0)!;
    show.addTrack(s.id, { target: target([spots]) });
    const tr = show.show(s.id)!.tracks[0].id;
    const lane = show.addLane(s.id, tr, "gobo")!;
    expect(show.addLane(s.id, tr, "pan")).toBeNull(); // uncalibrated
    expect(show.setKeyframe(s.id, tr, lane.id, { t: 0, v: "Gobo 9" })).toMatch(/documented options/);
    expect(show.setKeyframe(s.id, tr, lane.id, { t: 0, v: 200 })).toMatch(/documented options/);
    expect(show.setKeyframe(s.id, tr, lane.id, { t: 0, v: "Gobo 1", interp: "linear" })).toBeNull();
    expect(show.show(s.id)!.tracks[0].lanes[0].keyframes[0].interp).toBe("hold");
    expect(show.setKeyframeInterp(s.id, tr, lane.id, 0, "smooth")).toMatch(/only switch/);
    expect(show.clearLaneKeys(s.id, tr, lane.id, false)).toMatch(/confirmation/);
    expect(show.clearLaneKeys(s.id, tr, lane.id, true)).toBeNull();
    expect(show.show(s.id)!.tracks[0].lanes[0].keyframes).toEqual([]);
  });

  it("a brightness lane drives the output along its curve; the gobo lane switches by documented option", () => {
    const s = oneTrackShow();
    const lane = show.addLane(s.id, s.track, "dimmer")!;
    show.setKeyframe(s.id, s.track, lane.id, { t: 0, v: 0, interp: "linear" });
    show.setKeyframe(s.id, s.track, lane.id, { t: 8, v: 1 });
    show.load(s.id);
    show.seek(4);
    run(0.025);
    expect(r.out(4)).toBe(128);
    show.seek(8);
    run(0.025);
    expect(r.out(4)).toBe(255);
  });
});

describe("seek and state reconstruction", () => {
  it("jumping anywhere reconstructs the look directly; only the final state is transmitted (no replay)", () => {
    const s = oneTrackShow(256);
    clipOn(s.track, brightness(0, 64, 0.2, 0.2), s.id);
    clipOn(s.track, brightness(64, 64, 0.6, 0.6), s.id);
    clipOn(s.track, brightness(128, 128, 1, 1), s.id);
    r.svc.arm(); // the fake bridge only
    show.load(s.id);
    show.seek(10);
    run(0.05);
    expect(r.out(4)).toBe(51);
    for (const [beat, want] of [[200, 255], [70, 153], [10, 51], [200, 255], [200, 255]] as const) {
      const before = r.bridge.frames.length;
      show.seek(beat);
      run(0.025);
      const fresh = r.bridge.frames.slice(before).filter((f) => f.universe === 1);
      expect(fresh.length).toBeLessThanOrEqual(1);
      if (fresh.length) expect(fresh[0].data[3]).toBe(want);
      expect(r.out(4)).toBe(want);
    }
  });

  it("an effect clip's phase comes from the position: the same look after a seek as after playing there", () => {
    const s = oneTrackShow();
    clipOn(s.track, newClip("effect", 0, 32, { data: { kind: "effect", type: "pulse", presetId: null, settings: { speed: { unit: "beats", value: 2 } } } }), s.id);
    show.play(s.id);
    run(2.5); // 5 beats at 120
    show.pause();
    const played = JSON.stringify(r.lx.resolvedLook("par1"));
    const pos = show.transport.position;
    show.stop();
    show.seek(pos);
    run(0.025);
    expect(JSON.stringify(r.lx.resolvedLook("par1"))).toBe(played);
  });
});

describe("track-following shows (the deck is authoritative; nothing here can move a deck)", () => {
  const trackShow = () => {
    decks.track[0] = { ref: "lib:1", title: "Song" };
    decks.timing[0] = at(0, 0);
    decks.master = 0;
    const s = show.createTrackShow(0, 1)!;
    show.setTrack(s.id, s.tracks[0].id, { target: target([front]) });
    clipOn(s.tracks[0].id, brightness(0, 32, 0.2, 0.2), s.id);
    clipOn(s.tracks[0].id, brightness(32, 32, 1, 1), s.id);
    return s;
  };

  it("follows the deck's position: play, seek / hot cue / beat jump (a new position), pause holds", () => {
    const s = trackShow();
    expect(s.mode).toBe("track");
    expect(show.config.preferred["lib:1"]).toBe(s.id);
    expect(show.openTrackShow(0)).toBeNull();
    decks.timing[0] = at(0, 4);
    run(0.025);
    expect(r.out(4)).toBe(51);
    decks.timing[0] = at(0, 40); // the DJ jumped
    run(0.025);
    expect(show.transport.position).toBe(40);
    expect(r.out(4)).toBe(255);
    decks.timing[0] = at(0, 40, false); // paused: hold
    run(0.5);
    expect(r.out(4)).toBe(255);
    expect(show.transport.waiting).toBe("Deck paused");
    expect(show.seek(2)).toBeUndefined();
    expect(show.transport.position).toBe(40); // can't move a followed deck's show from here
  });

  it("another track, an unloaded deck or a missing grid: the show lets go (no stale look)", () => {
    trackShow();
    show.openTrackShow(0);
    decks.timing[0] = at(0, 40);
    run(0.025);
    expect(r.out(4)).toBe(255);
    decks.track[0] = { ref: "lib:2", title: "Other" };
    run(0.05);
    expect(r.out(4)).toBe(0);
    expect(show.transport.waiting).toMatch(/different track/);
    decks.track[0] = null;
    run(0.025);
    expect(show.transport.waiting).toMatch(/No track/);
    decks.track[0] = { ref: "lib:1", title: "Song" };
    decks.timing[0] = null;
    run(0.025);
    expect(show.transport.waiting).toMatch(/beat grid/);
    expect(r.out(4)).toBe(0);
  });

  it("slip: audible by default; with follow = slip the underlying slip timeline drives the show", () => {
    const s = trackShow();
    show.openTrackShow(0);
    decks.timing[0] = at(0, 4); // audible: a loop / roll at beat 4
    decks.slip[0] = 40; // the slip shadow has moved on
    run(0.025);
    expect(show.transport.position).toBe(4);
    show.setShowProps(s.id, { follow: "slip" });
    run(0.025);
    expect(show.transport.position).toBe(40);
    decks.slip[0] = null; // slip released
    run(0.025);
    expect(show.transport.position).toBe(4);
  });

  it("automatic selection (off by default) loads the preferred show when the master deck's track changes", () => {
    const s = trackShow();
    decks.master = 0;
    run(0.05);
    expect(show.transport.showId).toBeNull();
    show.setStudio({ autoTrackShows: true });
    run(0.05);
    expect(show.transport.showId).toBe(s.id);
    expect(show.transport.playing).toBe(true);
    expect(r.svc.isArmed()).toBe(false); // selecting a show never arms output
  });
});

describe("live-clock shows", () => {
  it("run on the master deck's accumulated beats: a deck seek doesn't jump the show", () => {
    const s = show.createShow({ mode: "live", tempo: { source: "master", bpm: 120 }, duration: 64 }, 1)!;
    show.load(s.id);
    show.play();
    run(1); // 120 BPM free clock (no deck playing): 2 beats
    expect(show.transport.position).toBeCloseTo(2, 1);
    expect(show.transport.clock).toBe("live");
    // Now with the master deck playing on a 120 BPM grid: the DJ jumps 30 s ahead — the show just keeps going.
    r.h.engine.setBeatGrid(0, { bpm: 120, firstBeat: 0, confidence: 2, source: "analysis" });
    r.h.bus.send("deck1.master");
    r.h.bus.send("deck1.play");
    r.h.audio.positions[0] = 10;
    run(0.1);
    const before = show.transport.position;
    r.h.audio.positions[0] = 40;
    run(0.05);
    expect(show.transport.position - before).toBeLessThan(0.5);
    expect(r.h.engine.getState().decks[0].playing).toBe(true);
  });
});

describe("musical sections and markers", () => {
  it("imports the track's sections as lighting-only markers with their provenance; copy / loop / jump / template", () => {
    decks.track[0] = { ref: "lib:1", title: "Song" };
    decks.master = 0;
    decks.sections = [
      { label: "intro", start: 0, end: 16, provenance: "confirmed" },
      { label: "drop", start: 16, end: 32, provenance: "analysed" },
      { label: "outro", start: 32, end: 48, provenance: "estimated" },
    ];
    const s = oneTrackShow();
    expect(show.importSections(s.id, 0)).toBeNull();
    const ms = show.show(s.id)!.markers;
    expect(ms.map((m) => [m.label, m.t, m.source, m.provenance])).toEqual([["intro", 0, "track", "confirmed"], ["drop", 16, "track", "analysed"], ["outro", 32, "track", "estimated"]]);
    clipOn(s.track, brightness(2, 4, 0.5, 0.5), s.id);
    expect(show.copySection(s.id, ms[0].id, ms[2].id)).toBeNull();
    expect(show.show(s.id)!.tracks[0].clips.map((c) => c.start)).toEqual([2, 34]);
    expect(show.loopSection(s.id, ms[1].id)).toBeNull();
    expect(show.show(s.id)!.loop).toEqual({ enabled: true, start: 16, end: 32 });
    expect(show.jumpToMarker(s.id, ms[1].id)).toBeNull();
    expect(show.transport.position).toBe(16);
    const tpl = show.saveSectionTemplate(s.id, ms[0].id)!;
    expect(tpl.category).toBe("template");
    expect(tpl.tracks[0].clips.map((c) => c.start)).toEqual([2]);
    // Re-importing replaces only the imported markers; the show's own markers stay.
    show.addMarker(s.id, 8, "Mine");
    show.importSections(s.id, 0);
    expect(show.show(s.id)!.markers.filter((m) => m.source === "show").map((m) => m.label)).toEqual(["Mine"]);
  });
});

describe("reactive and Director clips (runtime overlay — never saved)", () => {
  let intel: IntelligentLighting;
  let ports: FakePorts;
  beforeEach(() => {
    ports = fakePorts();
    ports.state.decks[0] = deckSnap({ playing: true });
    intel = new IntelligentLighting({ lx: r.lx, host: r.svc, ports, log: r.h.log, now: () => r.h.timers.now() });
    show = new ShowStudio({ lx: r.lx, host: r.svc, scheduler: r.h.scheduler, intel, log: r.h.log, now: () => r.h.timers.now(), ports: deckPorts(decks) });
  });

  it("a Director clip sets the mode / style for its duration only; the stored settings never change", () => {
    const s = oneTrackShow();
    clipOn(s.track, newClip("director", 0, 8, { data: { kind: "director", style: null, energyBias: 0.5, mode: "automatic" } }), s.id);
    show.play(s.id);
    run(0.1);
    expect(intel.effectiveMode()).toBe("automatic");
    expect(intel.config.director.mode).toBe("manual");
    run(4.5); // past beat 8
    expect(intel.effectiveMode()).toBe("manual");
  });

  it("the performer's own change during the clip wins for the rest of it", () => {
    const s = oneTrackShow();
    clipOn(s.track, newClip("director", 0, 16, { data: { kind: "director", style: null, energyBias: null, mode: "automatic" } }), s.id);
    show.play(s.id);
    run(0.1);
    intel.setMode("suggest");
    run(0.1);
    expect(intel.effectiveMode()).toBe("suggest");
  });

  it("a reactive clip switches a stored (disabled) mapping on with its depth, only while it plays", () => {
    const m = intel.createMapping({ target: "dimmer", groups: [front], fixtures: [] });
    intel.setMappingEnabled(m.id, false);
    const s = oneTrackShow();
    clipOn(s.track, newClip("reactive", 0, 8, { data: { kind: "reactive", mappingId: m.id, enable: true, depth: 0.4 } }), s.id);
    show.play(s.id);
    run(0.1);
    expect(intel.mapping(m.id)!.enabled).toBe(true);
    expect(intel.config.mappings.find((x) => x.id === m.id)!.enabled).toBe(false);
    show.stop();
    run(0.05);
    expect(intel.mapping(m.id)!.enabled).toBe(false);
  });

  it("a preview rehearsal never touches the Director", () => {
    const s = oneTrackShow();
    clipOn(s.track, newClip("director", 0, 8, { data: { kind: "director", style: null, energyBias: null, mode: "automatic" } }), s.id);
    show.load(s.id, { target: "preview" });
    show.play();
    run(0.1);
    expect(intel.effectiveMode()).toBe("manual");
  });
});

describe("Lighting Automation profile", () => {
  let lp: LaunchpadPerformance;
  const press = (id: string) => lp.input(id, true, "hardware");
  const release = (id: string) => lp.input(id, false, "hardware");
  const tap = (id: string) => {
    press(id);
    release(id);
  };
  const MIXER = topId(TOP.mixer);
  beforeEach(() => {
    lp = r.makeLaunchpad(undefined, show);
  });

  it("sequencing sub-category; side 8 = blackout on both pages", () => {
    const p = factoryProfile(PROFILE_IDS.automation)!;
    expect(lightingSubcategory(p)).toBe("sequencing");
    for (const b of p.banks) expect(b.side?.[7]).toMatchObject({ action: "lighting.control", params: { control: "blackout.on" } });
  });

  it("grid presses write keyframes at time positions (rows = values); Mixer = a fine step; CLEAR needs two presses", () => {
    const s = oneTrackShow();
    const lane = show.addLane(s.id, s.track, "dimmer")!;
    show.focusAuto({ showId: s.id, trackId: s.track, laneId: lane.id, res: 4 });
    lp.selectProfile(PROFILE_IDS.automation);
    tap(padId(0, 0)); // beat 0 = 100 %
    tap(padId(7, 2)); // beat 8 = 0 %
    expect(show.show(s.id)!.tracks[0].lanes[0].keyframes.map((k) => [k.t, k.v])).toEqual([[0, 1], [8, 0]]);
    press(MIXER);
    tap(padId(0, 2)); // fine: one step up from 0
    release(MIXER);
    expect(show.show(s.id)!.tracks[0].lanes[0].keyframes[1].v).toBeCloseTo(1 / 32);
    show.autoClear();
    expect(show.show(s.id)!.tracks[0].lanes[0].keyframes).toHaveLength(2);
    show.autoClear();
    expect(show.show(s.id)!.tracks[0].lanes[0].keyframes).toHaveLength(0);
    tap(sideId(7));
    expect(r.lx.isBlackout()).toBe(true);
    expect(r.svc.isArmed()).toBe(false);
  });

  it("discrete lanes: rows are the documented options", () => {
    const s = show.createShow({ tempo: { source: "fixed", bpm: 120 } }, 0)!;
    show.addTrack(s.id, { target: target([spots]) });
    const tr = show.show(s.id)!.tracks[0].id;
    const lane = show.addLane(s.id, tr, "gobo")!;
    show.focusAuto({ showId: s.id, trackId: tr, laneId: lane.id });
    expect([0, 1, 2, 3].map((row) => show.autoRowValue(row))).toEqual(["Open", "Gobo 1", "Gobo 2", null]);
    expect(show.autoCell(0, 1)).toBeNull();
    expect(show.autoCell(1, 3)).toMatch(/No value/);
  });
});
