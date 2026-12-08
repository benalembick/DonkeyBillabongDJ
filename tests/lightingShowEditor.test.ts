/**
 * Lighting Phase L5A §8–9: the software arrangement and automation editors. The editors are thin React over the
 * ShowStudio editing API (no second model), so the tests cover (1) the pure gesture maths that decides what a drag
 * commits and (2) the exact API sequences the editors issue — each a single shared undo step, the same data the
 * Launchpad profiles edit, documented option values only.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { createLightingRig, RIG, type LightingRig } from "./helpers/lightingHarness";
import { ShowStudio } from "../src/lighting/show/ShowStudio";
import { newClip, target } from "../src/lighting/show/model";
import { keyframeGesture, keyframeHeight, keyframeValueAt, loopGesture, moveGesture, trimGesture, ROW_PX } from "../src/lighting/show/editorMath";
import type { FixtureDef, PatchedFixture } from "../src/lighting/fixtures";

const SPOT_DEF: FixtureDef = {
  id: "test/spot",
  manufacturer: "Test",
  model: "Spot",
  category: "moving-head",
  modes: [
    {
      name: "6ch",
      channels: [
        { name: "Pan", type: "pan" },
        { name: "Tilt", type: "tilt" },
        { name: "Dimmer", type: "intensity" },
        { name: "Gobo", type: "gobo", capabilities: [{ min: 0, max: 7, name: "Open" }, { min: 8, max: 15, name: "Gobo 1" }, { min: 16, max: 23, name: "Gobo 2" }] },
        { name: "Zoom", type: "zoom" },
        { name: "Reset", type: "maintenance", capabilities: [{ min: 0, max: 199, name: "No function" }, { min: 200, max: 255, name: "Reset" }] },
      ],
    },
  ],
};
const SPOT: PatchedFixture = { id: "spot1", name: "Spot 1", defId: "test/spot", mode: "6ch", universe: 1, address: 90, channelCount: 6 };

let r: LightingRig;
let st: ShowStudio;
let front: string;
let spots: string;
const snap1 = (b: number) => Math.round(b);

beforeEach(async () => {
  r = await createLightingRig({ stored: { version: 1, universes: [{ universe: 1, output: "artnet" }], fixtures: [...RIG, SPOT], customDefs: [SPOT_DEF], armAtStart: false } });
  st = new ShowStudio({ lx: r.lx, host: r.svc, scheduler: r.h.scheduler, log: r.h.log, now: () => r.h.timers.now() });
  const g = r.lx.createGroup("Front", ["par1", "par2"]);
  const h = r.lx.createGroup("Spots", ["spot1"]);
  if (typeof g === "string" || typeof h === "string") throw new Error("group");
  front = g.id;
  spots = h.id;
});

const twoTracks = () => {
  const s = st.createShow({ name: "Ed", tempo: { source: "fixed", bpm: 120 }, duration: 64 }, 0)!;
  st.addTrack(s.id, { name: "A", target: target([front]) });
  st.addTrack(s.id, { name: "B", target: target([front]) });
  const [a, b] = st.show(s.id)!.tracks.map((t) => t.id);
  return { id: s.id, a, b };
};
const brightness = (start: number, length: number, id: string) => newClip("brightness", start, length, { id, data: { kind: "brightness", from: 1, to: 1, curve: "linear" } });

describe("gesture maths", () => {
  it("move: pixels → snapped beats; vertical rows → whole tracks", () => {
    expect(moveGesture(30, 0, 12, snap1)).toEqual({ beats: 3, tracks: 0 }); // 2.5 beats snaps to 3
    expect(moveGesture(-13, ROW_PX * 1.4, 12, snap1)).toEqual({ beats: -1, tracks: 1 });
    expect(moveGesture(0, -ROW_PX * 0.6, 12, snap1).tracks).toBe(-1);
  });

  it("trim: a click commits nothing; left moves the start, right changes the length (never below 1/16)", () => {
    const c = { start: 8, length: 4 };
    expect(trimGesture(c, "left", 1, 12)).toBeNull();
    expect(trimGesture(c, "left", 24, 12)).toEqual({ start: 10 });
    expect(trimGesture(c, "right", -24, 12)).toEqual({ length: 2 });
    expect(trimGesture(c, "right", -1000, 12)).toEqual({ length: 1 / 16 });
  });

  it("loop region: drawn either direction, ≥ 1 beat, ends never cross", () => {
    const loop = { enabled: true, start: 8, end: 16 };
    expect(loopGesture("loop-new", 12.2, 4.1, loop, snap1)).toEqual({ enabled: true, start: 4, end: 12 });
    expect(loopGesture("loop-new", 4, 4.3, loop, snap1)).toBeNull();
    expect(loopGesture("loop-start", 8, 20, loop, snap1)).toEqual({ start: 15 });
    expect(loopGesture("loop-end", 16, 2, loop, snap1)).toEqual({ end: 9 });
  });

  it("keyframe drag: time snapped and clamped to the lane; value only for continuous lanes", () => {
    expect(keyframeGesture(4, 0.5, 1, 1, 12, 16, snap1, true)).toBeNull();
    expect(keyframeGesture(4, 0.5, 24, -48, 12, 16, snap1, true)).toEqual({ t: 6, v: 1 });
    expect(keyframeGesture(4, 0.5, 2400, 0, 12, 16, snap1, true)).toEqual({ t: 16, v: null });
    expect(keyframeGesture(4, 0.5, 12, 40, 12, 16, snap1, false)).toEqual({ t: 5, v: null });
  });

  it("click values: continuous 0..1, the nearest DOCUMENTED option (none → null, never a guess), colour white", () => {
    expect(keyframeValueAt(0.333, "continuous", [])).toBe(0.33);
    expect(keyframeValueAt(1.4, "continuous", [])).toBe(1);
    expect(keyframeValueAt(0.9, "option", ["Open", "Gobo 1", "Gobo 2"])).toBe("Gobo 2");
    expect(keyframeValueAt(0.5, "option", [])).toBeNull();
    expect(keyframeValueAt(0.2, "colour", [])).toBe("#ffffff");
    expect(keyframeHeight("Gobo 1", "option", ["Open", "Gobo 1", "Gobo 2"])).toBe(0.5);
    expect(keyframeHeight(2, "continuous", [])).toBe(1);
  });
});

describe("arrangement editor operations", () => {
  it("a multi-selection drag to another track is ONE undo step; the edit is visible to every editor (same data)", () => {
    const s = twoTracks();
    expect(st.addClip(s.id, s.a, brightness(0, 4, "x"))).toBeNull();
    expect(st.addClip(s.id, s.a, brightness(8, 4, "y"))).toBeNull();
    const refs = [{ trackId: s.a, clipId: "x" }, { trackId: s.a, clipId: "y" }];
    const g = moveGesture(48, ROW_PX, 12, (b) => st.snap(b));
    expect(st.moveClips(s.id, refs, g.beats, g.tracks)).toBeNull();
    const tracks = st.show(s.id)!.tracks;
    expect(tracks[0].clips).toHaveLength(0);
    expect(tracks[1].clips.map((c) => c.start)).toEqual([4, 12]);
    st.undo();
    expect(st.show(s.id)!.tracks[0].clips.map((c) => c.start)).toEqual([0, 8]);
    st.redo();
    expect(st.show(s.id)!.tracks[1].clips).toHaveLength(2);
  });

  it("trim via the edge handles keeps the content aligned (offset) and is undoable", () => {
    const s = twoTracks();
    st.addClip(s.id, s.a, brightness(8, 8, "x"));
    const ref = { trackId: s.a, clipId: "x" };
    st.snapBeats = 1;
    st.resizeClip(s.id, ref, trimGesture(st.clipOf(s.id, ref)!, "left", 24, 12)!);
    expect([st.clipOf(s.id, ref)!.start, st.clipOf(s.id, ref)!.length, st.clipOf(s.id, ref)!.offset]).toEqual([10, 6, 2]);
    st.resizeClip(s.id, ref, trimGesture(st.clipOf(s.id, ref)!, "right", -36, 12)!);
    expect(st.clipOf(s.id, ref)!.length).toBe(3);
    st.undo();
    st.undo();
    expect([st.clipOf(s.id, ref)!.start, st.clipOf(s.id, ref)!.length]).toEqual([8, 8]);
  });

  it("clip loop toggle, mute, split at the playhead, loop region — all undoable", () => {
    const s = twoTracks();
    st.addClip(s.id, s.a, brightness(0, 8, "x"));
    const ref = { trackId: s.a, clipId: "x" };
    expect(st.setClip(s.id, s.a, "x", { loop: 4 })).toBeNull();
    expect(st.clipOf(s.id, ref)!.loop).toBe(4);
    expect(st.setClip(s.id, s.a, "x", { muted: true })).toBeNull();
    expect(st.splitClipAt(s.id, ref, 4)).toBeNull();
    expect(st.show(s.id)!.tracks[0].clips).toHaveLength(2);
    expect(st.setLoopRegion(s.id, loopGesture("loop-new", 16, 8, st.show(s.id)!.loop, (b) => st.snap(b))!)).toBeNull();
    expect(st.show(s.id)!.loop).toMatchObject({ enabled: true, start: 8, end: 16 });
    for (let i = 0; i < 4; i++) st.undo();
    const c = st.clipOf(s.id, ref)!;
    expect([c.loop, c.muted, st.show(s.id)!.tracks[0].clips.length]).toEqual([null, false, 1]);
  });

  it("tracks: create, rename, reorder, delete — undo restores the track with its clips", () => {
    const s = twoTracks();
    st.addClip(s.id, s.b, brightness(0, 4, "z"));
    expect(st.setTrack(s.id, s.a, { name: "Wash" })).toBeNull();
    expect(st.moveTrack(s.id, s.b, 0)).toBeNull();
    expect(st.show(s.id)!.tracks.map((t) => t.name)).toEqual(["B", "Wash"]);
    expect(st.removeTrack(s.id, s.b)).toBeNull();
    expect(st.show(s.id)!.tracks.map((t) => t.name)).toEqual(["Wash"]);
    st.undo();
    expect(st.show(s.id)!.tracks.find((t) => t.id === s.b)!.clips.map((c) => c.id)).toEqual(["z"]);
  });

  it("copy / paste onto the selected track at the playhead, duplicate, delete", () => {
    const s = twoTracks();
    st.addClip(s.id, s.a, brightness(0, 4, "x"));
    const ref = { trackId: s.a, clipId: "x" };
    expect(st.copyClips(s.id, [ref])).toBe(1);
    expect(st.canPaste()).toBeTruthy();
    expect(st.pasteClips(s.id, s.b, 16)).toBeNull();
    expect(st.show(s.id)!.tracks[1].clips.map((c) => c.start)).toEqual([16]);
    expect(st.duplicateClips(s.id, [ref])).toBeNull();
    expect(st.show(s.id)!.tracks[0].clips.map((c) => c.start)).toEqual([0, 4]);
    expect(st.deleteClips(s.id, [ref])).toBeNull();
    expect(st.show(s.id)!.tracks[0].clips.map((c) => c.start)).toEqual([4]);
  });
});

describe("automation editor operations", () => {
  it("lane add / remove only for documented parameters; keyframe add, drag, numeric edit, interpolation, delete", () => {
    const s = twoTracks();
    expect(st.availableParams(target([front]))).not.toContain("gobo");
    const lane = st.addLane(s.id, s.a, "dimmer")!;
    expect(lane).toBeTruthy();
    expect(st.setKeyframe(s.id, s.a, lane.id, { t: 0, v: keyframeValueAt(0.25, "continuous", []) as number })).toBeNull();
    expect(st.setKeyframe(s.id, s.a, lane.id, { t: 8, v: 1 })).toBeNull();
    const g = keyframeGesture(8, 1, 48, 48, 12, 64, (b) => st.snap(b), true)!;
    expect(st.moveKeyframe(s.id, s.a, lane.id, 8, g.t)).toBeNull();
    expect(st.setKeyframe(s.id, s.a, lane.id, { t: g.t, v: g.v! })).toBeNull();
    const keys = () => st.show(s.id)!.tracks[0].lanes[0].keyframes;
    expect(keys().map((k) => [k.t, k.v])).toEqual([[0, 0.25], [12, 0.5]]);
    expect(st.setKeyframeInterp(s.id, s.a, lane.id, 0, "easeIn")).toBeNull();
    expect(keys()[0].interp).toBe("easeIn");
    expect(st.deleteKeyframe(s.id, s.a, lane.id, 12)).toBeNull();
    expect(keys()).toHaveLength(1);
    st.undo();
    expect(keys()).toHaveLength(2);
    expect(st.removeLane(s.id, s.a, lane.id)).toBeNull();
    expect(st.show(s.id)!.tracks[0].lanes).toHaveLength(0);
    st.undo();
    expect(st.show(s.id)!.tracks[0].lanes).toHaveLength(1);
  });

  it("discrete lanes: the option list is the fixture's documentation; no strobe / reset lanes", () => {
    const s = st.createShow({ tempo: { source: "fixed", bpm: 120 } }, 0)!;
    st.addTrack(s.id, { target: target([spots]) });
    const tr = st.show(s.id)!.tracks[0].id;
    const params = st.availableParams(target([spots]));
    expect(params).toContain("gobo");
    expect(params.some((p) => /strobe|reset|maintenance/i.test(p))).toBe(false);
    const opts = st.optionsFor(target([spots]), "gobo");
    expect(opts).toEqual(["Open", "Gobo 1", "Gobo 2"]);
    const lane = st.addLane(s.id, tr, "gobo")!;
    expect(st.setKeyframe(s.id, tr, lane.id, { t: 0, v: keyframeValueAt(0.6, "option", opts)! })).toBeNull();
    expect(st.show(s.id)!.tracks[0].lanes[0].keyframes[0]).toMatchObject({ v: "Gobo 1", interp: "hold" });
  });

  it("clip lanes use clip-relative times; copy / paste (duplicate) keyframes", () => {
    const s = twoTracks();
    st.addClip(s.id, s.a, newClip("colour", 8, 8, { id: "c" }));
    const lane = st.addLane(s.id, s.a, "dimmer", { clipId: "c" })!;
    st.setKeyframe(s.id, s.a, lane.id, { t: 0, v: 0 }, "c");
    st.setKeyframe(s.id, s.a, lane.id, { t: 2, v: 1 }, "c");
    expect(st.copyKeyframes(s.id, s.a, lane.id, 0, 2, "c")).toBe(2);
    expect(st.pasteKeyframes(s.id, s.a, lane.id, 4, "c")).toBeNull();
    const ks = st.clipOf(s.id, { trackId: s.a, clipId: "c" })!.lanes[0].keyframes;
    expect(ks.map((k) => k.t)).toEqual([0, 2, 4, 6]);
    expect(st.show(s.id)!.tracks[0].lanes).toHaveLength(0);
  });
});
