/**
 * Lighting Phase L4C: the clip launcher (quantised through the shared scheduler, cancellable, stale-safe, follow
 * actions, one-shots, row launches), the live recorder (semantic actions only, requested / scheduled / executed
 * times, capture / overdub / replace / automation / retrospective, non-destructive quantise, save / discard) and the
 * Clip Launcher, Live Recorder and Show Performance profiles.
 *
 * Rig: tests/helpers/lightingHarness.ts. Output is armed only on the fake bridge, and only where a test checks that
 * arming is never recorded.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { createLightingRig, type LightingRig } from "./helpers/lightingHarness";
import { fakePorts, deckSnap } from "./helpers/musicPorts";
import { padId, sideId, topId, TOP } from "../src/controllers/launchpad/surface";
import { factoryProfile, lightingSubcategory, PROFILE_IDS } from "../src/controllers/launchpad/profiles";
import { ShowStudio } from "../src/lighting/show/ShowStudio";
import { newClip, newTrack, target } from "../src/lighting/show/model";
import { actionTime, clearRegion, quantiseBeat, recordingToTracks } from "../src/lighting/show/recording";
import { IntelligentLighting } from "../src/lighting/intelligence/IntelligentLighting";
import { LIMITS, type LightingPerformanceRecording, type RecordedAction } from "../src/lighting/show/types";
import type { LaunchpadPerformance } from "../src/controllers/launchpad/LaunchpadPerformance";

const act = (at: number, kind: RecordedAction["kind"], fixtures: string[], data: Record<string, unknown>, extra: Partial<RecordedAction> = {}): RecordedAction => ({ at, requested: at, kind, fixtures, data, source: "ui", ...extra });
const rec = (actions: RecordedAction[], to = 16, over: Partial<LightingPerformanceRecording> = {}): LightingPerformanceRecording => ({ id: "rec1", name: "R", mode: "capture", createdAt: 0, from: 0, to, bpm: 120, actions, ...over });
const opts = { quantise: "off" as const, stepBeats: 0.25, timing: "executed" as const, maxTracks: 64 };

describe("recording → tracks (pure)", () => {
  it("looks become per-fixture segments: each fixture has one recorded look at a time; release ends them", () => {
    const r = rec(
      [
        act(0, "look", ["par1", "par2"], { looks: { par1: { colour: "#ff0000", dimmer: 1 }, par2: { colour: "#ff0000", dimmer: 1 } }, fadeMs: 0 }),
        act(4, "look", ["par1"], { looks: { par1: { colour: "#0000ff", dimmer: 1 } }, fadeMs: 500 }),
        act(8, "override", [], { release: true }),
      ],
      12,
    );
    const before = JSON.stringify(r);
    const out = recordingToTracks(r, opts);
    expect(JSON.stringify(r)).toBe(before); // the recording itself never changes
    const one = out.tracks.find((t) => t.target.fixtures.join() === "par1")!;
    const two = out.tracks.find((t) => t.target.fixtures.join() === "par2")!;
    expect(one.clips.map((c) => [c.start, c.length])).toEqual([
      [0, 4],
      [4, 4],
    ]);
    expect(one.clips[1].fadeInMs).toBe(500); // the look's fade is kept
    expect(one.clips[1].lanes.find((l) => l.param === "colour")!.keyframes[0].v).toBe("#0000ff");
    expect(two.clips.map((c) => [c.start, c.length])).toEqual([[0, 8]]);
    expect(out.tracks.every((t) => t.clips.every((c) => c.fromRecording === "rec1"))).toBe(true);
  });

  it("effects keep their start / stop (momentary durations) and FX fader moves become clip lanes", () => {
    const settings = { intensity: 1, spread: 0, phase: 0, speed: { unit: "beats", value: 1 }, min: 0, max: 1, fadeInMs: 0, fadeOutMs: 0, direction: 1, waveform: "sine", movement: { ampPan: 0.3, ampTilt: 0.3, centrePan: 0.5, centreTilt: 0.5, smoothing: 0 } };
    const r = rec([
      act(2, "effectStart", ["par1"], { effectId: "fx1", type: "pulse", settings, mode: "momentary", presetId: null }),
      act(3, "fx", [], { effectId: "fx1", settings: { ...settings, intensity: 0.5 } }),
      act(6.5, "effectStop", [], { effectIds: ["fx1"] }),
    ]);
    const fx = recordingToTracks(r, opts).tracks.find((t) => t.kind === "effect")!;
    expect(fx.clips).toHaveLength(1);
    expect([fx.clips[0].start, fx.clips[0].length]).toEqual([2, 4.5]);
    const lane = fx.clips[0].lanes.find((l) => l.param === "fx.intensity")!;
    expect(lane.keyframes.map((k) => [k.t, k.v])).toEqual([
      [0, 1],
      [1, 0.5],
    ]);
  });

  it("scenes, reactive mapping and Director changes, markers", () => {
    const r = rec([
      act(0, "scene", ["par1"], { sceneId: "sc1", fadeMs: 0 }),
      act(1, "reactive", [], { mappingId: "m1", enabled: true, depth: 0.7 }),
      act(2, "director", [], { style: "club" }),
      act(5, "director", [], { energyBias: 0.5 }),
      act(6, "marker", [], { label: "Drop" }),
      act(8, "reactive", [], { mappingId: "m1", enabled: false, depth: 0.7 }),
    ]);
    const out = recordingToTracks(r, opts);
    const scene = out.tracks.find((t) => t.kind === "scene")!;
    expect(scene.clips[0].data).toEqual({ kind: "scene", sceneId: "sc1" });
    expect(out.tracks.indexOf(scene)).toBe(0); // lowest priority: later looks compose over it
    const rx = out.tracks.find((t) => t.kind === "reactive")!;
    expect(rx.clips.map((c) => [c.start, (c.data as { enable: boolean }).enable])).toEqual([
      [1, true],
      [8, false],
    ]);
    const dir = out.tracks.find((t) => t.kind === "director")!;
    // Director changes accumulate: the second clip keeps the style and adds the bias.
    expect(dir.clips[1].data).toEqual({ kind: "director", style: "club", mode: null, energyBias: 0.5 });
    expect(out.markers.map((m) => [m.t, m.label])).toEqual([[6, "Drop"]]);
  });

  it("quantise is non-destructive: original, beat, bar, step — and requested / scheduled / executed timing", () => {
    const a = act(5.3, "marker", [], {}, { requested: 4.6, scheduled: 5.25 });
    expect(actionTime(a, { quantise: "off", stepBeats: 0.25, timing: "executed" })).toBeCloseTo(5.3);
    expect(actionTime(a, { quantise: "beat", stepBeats: 0.25, timing: "executed" })).toBe(5);
    expect(actionTime(a, { quantise: "bar", stepBeats: 0.25, timing: "executed" })).toBe(4);
    expect(actionTime(a, { quantise: "step", stepBeats: 0.5, timing: "executed" })).toBe(5.5);
    expect(actionTime(a, { quantise: "off", stepBeats: 0.25, timing: "requested" })).toBeCloseTo(4.6);
    expect(actionTime(a, { quantise: "off", stepBeats: 0.25, timing: "scheduled" })).toBe(5.25);
    expect(quantiseBeat(-0.2, "beat")).toBeCloseTo(0);
  });

  it("limits: tracks beyond the allowance are dropped and counted, never silently", () => {
    const looks = Array.from({ length: 6 }, (_, i) => act(i, "look", [`f${i}`], { looks: { [`f${i}`]: { dimmer: 1 } }, fadeMs: 0 }));
    const out = recordingToTracks(rec(looks), { ...opts, maxTracks: 4 });
    expect(out.tracks).toHaveLength(4);
    expect(out.dropped).toBe(2);
  });

  it("clearRegion keeps what's outside the region (split clips keep their automation)", () => {
    const tr = newTrack(0, { clips: [newClip("brightness", 0, 16, { lanes: [{ id: "l", param: "dimmer", enabled: true, keyframes: [{ t: 0, v: 0, interp: "linear" }, { t: 16, v: 1, interp: "linear" }] }] })] });
    const out = clearRegion(tr, 4, 8);
    expect(out.clips.map((c) => [c.start, c.length])).toEqual([
      [0, 4],
      [8, 8],
    ]);
    expect(out.clips[1].lanes[0].keyframes[0].v).toBeCloseTo(0.5); // the value at the cut
    expect(clearRegion(tr, 20, 30)).toBe(tr);
  });
});

// ───────────── runtime ─────────────

let r: LightingRig;
let show: ShowStudio;
let lp: LaunchpadPerformance;
let front: string;
const press = (id: string) => lp.input(id, true, "hardware");
const release = (id: string) => lp.input(id, false, "hardware");
const tap = (id: string) => {
  press(id);
  release(id);
};
const MIXER = topId(TOP.mixer);
const withMixer = (id: string) => {
  press(MIXER);
  tap(id);
  release(MIXER);
};
const led = (id: string) => {
  r.h.frame();
  return lp.getFrame()[id];
};
const run = (seconds: number) => {
  for (let i = 0; i < Math.round(seconds * 40); i++) {
    r.h.timers.advance(25);
    r.tick();
  }
};
const rgb = () => [r.out(1), r.out(2), r.out(3)];
/** Deck A master, playing, on a 120 BPM grid at `pos` seconds. */
const masterPlaying = (pos: number) => {
  r.h.engine.setBeatGrid(0, { bpm: 120, firstBeat: 0, confidence: 2, source: "analysis" });
  r.h.bus.send("deck1.master");
  r.h.bus.send("deck1.play");
  r.h.audio.positions[0] = pos;
};

beforeEach(async () => {
  r = await createLightingRig();
  show = new ShowStudio({ lx: r.lx, host: r.svc, scheduler: r.h.scheduler, log: r.h.log, now: () => r.h.timers.now() });
  lp = r.makeLaunchpad(undefined, show);
  const g = r.lx.createGroup("Front", ["par1", "par2"]);
  if (typeof g === "string") throw new Error(g);
  front = g.id;
});

/** A show with two Front tracks and colour clips in slots (row 0: red / green, row 1: blue on track 1). */
const launcherShow = () => {
  const s = show.createShow({ name: "Live set", tempo: { source: "fixed", bpm: 120 } }, 0)!;
  show.addTrack(s.id, { target: target([front]), name: "Front" });
  show.addTrack(s.id, { target: target([], ["dim1"]), name: "Dimmer" });
  const [t1, t2] = show.show(s.id)!.tracks;
  const colour = (hex: string) => newClip("colour", 0, 4, { name: hex, colour: hex, data: { kind: "colour", colour: hex, paletteId: null } });
  expect(show.assignSlot(s.id, t1.id, 0, colour("#ff0000"), { quantize: "immediate" })).toBeNull();
  expect(show.assignSlot(s.id, t1.id, 1, colour("#0000ff"), { quantize: "immediate" })).toBeNull();
  expect(show.assignSlot(s.id, t2.id, 0, newClip("brightness", 0, 4, { data: { kind: "brightness", from: 0.5, to: 0.5, curve: "hold" } }), { quantize: "immediate" })).toBeNull();
  return { s: show.show(s.id)!, t1, t2 };
};

describe("clip launcher", () => {
  it("launch plays the clip live (no transport needed), pressing it again stops it and releases the look", () => {
    const { s, t1 } = launcherShow();
    expect(show.launchSlot(0, 0)).toBeNull();
    run(0.05);
    expect(rgb()).toEqual([255, 0, 0]);
    expect(show.isSlotPlaying(s.id, t1.id, 0)).toBe(true);
    expect(show.slotState(0, 0)).toBe("playing");
    expect(show.launchSlot(0, 0)).toBeNull(); // pressed again = stop
    run(0.05);
    expect(rgb()).toEqual([0, 0, 0]);
    expect(show.slotState(0, 0)).toBe("stopped");
    expect(r.svc.isArmed()).toBe(false);
  });

  it("launching another clip on the same track replaces it; rows launch every clip on them", () => {
    launcherShow();
    show.launchSlot(0, 0);
    show.launchSlot(1, 0);
    run(0.05);
    expect(rgb()).toEqual([0, 0, 255]);
    expect(show.slotState(0, 0)).toBe("stopped");
    expect(show.launchRow(0)).toBeNull();
    run(0.05);
    expect(rgb()).toEqual([255, 0, 0]);
    expect(r.out(40)).toBe(128); // track 2's brightness clip
  });

  it("quantised launch goes through the shared scheduler: queued, cancellable, and replaced by a newer launch on the track", () => {
    const { s, t1 } = launcherShow();
    show.setSlot(s.id, t1.id, 0, { quantize: "bar" });
    show.setSlot(s.id, t1.id, 1, { quantize: "bar" });
    masterPlaying(10.1);
    show.launchSlot(0, 0);
    expect(show.slotState(0, 0)).toBe("queued");
    show.launchSlot(0, 0); // again = cancel
    expect(show.slotState(0, 0)).toBe("available");
    show.launchSlot(0, 0);
    show.launchSlot(1, 0); // quantised replacement: the queued red launch is replaced
    expect(show.slotState(0, 0)).toBe("available");
    expect(show.slotState(1, 0)).toBe("queued");
    r.h.play(2000);
    run(0.05);
    expect(show.slotState(1, 0)).toBe("playing");
    expect(rgb()).toEqual([0, 0, 255]);
    expect(r.h.engine.getState().decks[0].playing).toBe(true); // never touches a deck
  });

  it("stale-safe: a clip whose slot or resources change before the boundary is not launched", () => {
    const { s, t1 } = launcherShow();
    r.lx.selectGroup(front);
    r.lx.setColour("#ffff00", { quantize: "immediate" });
    const scene = r.lx.captureScene(1, { name: "Look" });
    expect(scene).toBeNull();
    const sceneId = r.lx.sceneBySlot(1)!.id;
    show.assignSlot(s.id, t1.id, 2, newClip("scene", 0, 4, { data: { kind: "scene", sceneId } }), { quantize: "bar" });
    show.setSlot(s.id, t1.id, 0, { quantize: "bar" });
    masterPlaying(10.1);
    show.launchSlot(2, 0);
    show.launchSlot(0, 1); // track 2 has no clip on row 1 → nothing
    r.lx.deleteScene(sceneId);
    r.h.play(2000);
    run(0.05);
    expect(show.isSlotPlaying(s.id, t1.id, 2)).toBe(false);
    expect(show.slotState(2, 0)).toBe("unavailable");
    // A re-assigned slot isn't launched either.
    show.launchSlot(0, 0);
    show.assignSlot(s.id, t1.id, 0, newClip("colour", 0, 4, { data: { kind: "colour", colour: "#00ff00", paletteId: null } }), { quantize: "bar" });
    r.h.play(2000);
    expect(show.isSlotPlaying(s.id, t1.id, 0)).toBe(false);
    expect(show.getMessages().join(" ")).toMatch(/not launched|can't play/);
  });

  it("a playing clip whose slot is cleared stops on the next tick", () => {
    const { s, t1 } = launcherShow();
    show.launchSlot(0, 0);
    run(0.05);
    show.editShow(s.id, (x) => ({ ...x, slots: x.slots.filter((z) => !(z.trackId === t1.id && z.row === 0)) }), "clear");
    run(0.05);
    expect(show.playingSlots()).toEqual([]);
    expect(rgb()).toEqual([0, 0, 0]);
  });

  it("one-shots end after their length; follow actions move to the next clip at the boundary", () => {
    const { s, t1 } = launcherShow();
    show.setSlot(s.id, t1.id, 0, { mode: "oneShot" });
    show.launchSlot(0, 0);
    run(1.9); // 3.8 beats at the free 120 BPM clock
    expect(show.isSlotPlaying(s.id, t1.id, 0)).toBe(true);
    run(0.2);
    expect(show.isSlotPlaying(s.id, t1.id, 0)).toBe(false);
    show.setSlot(s.id, t1.id, 0, { mode: "loop", follow: { after: 4, action: "next" } });
    show.launchSlot(0, 0);
    run(2.1);
    expect(show.isSlotPlaying(s.id, t1.id, 1)).toBe(true);
    run(0.05);
    expect(rgb()).toEqual([0, 0, 255]);
    show.setSlot(s.id, t1.id, 1, { follow: { after: 2, action: "stop" } });
    run(1.1);
    expect(show.playingSlots()).toEqual([]);
  });

  it("launched clips in the playing show replace its arrangement on their track only", () => {
    const { s, t1 } = launcherShow();
    show.editShow(s.id, (x) => ({ ...x, tracks: x.tracks.map((t) => (t.id === t1.id ? { ...t, clips: [newClip("colour", 0, 64, { data: { kind: "colour", colour: "#ffffff", paletteId: null } })] } : t)) }), "arr");
    show.play(s.id);
    run(0.05);
    expect(rgb()).toEqual([255, 255, 255]);
    show.launchSlot(1, 0);
    run(0.05);
    expect(rgb()).toEqual([0, 0, 255]);
    show.stopAllClips();
    run(0.05);
    expect(rgb()).toEqual([255, 255, 255]); // the arrangement is back
  });

  it("duplicate copies a clip to the next empty row; clearing a slot removes it", () => {
    const { s, t1 } = launcherShow();
    expect(show.duplicateSlot(s.id, t1.id, 0)).toBeNull();
    expect(show.slotOf(s.id, t1.id, 2)?.clip.data).toEqual({ kind: "colour", colour: "#ff0000", paletteId: null });
    expect(show.slotOf(s.id, t1.id, 2)?.clip.id).not.toBe(show.slotOf(s.id, t1.id, 0)?.clip.id);
    show.clearSlot(s.id, t1.id, 2);
    expect(show.slotOf(s.id, t1.id, 2)).toBeNull();
  });
});

describe("Lighting Clip Launcher profile", () => {
  it("grid LEDs: dark empty, clip colour available, bright playing, side buttons launch rows, side 8 = blackout", () => {
    launcherShow();
    lp.selectProfile(PROFILE_IDS.clipLauncher);
    expect(led(padId(0, 1))?.colour).toBeTruthy();
    expect(led(padId(7, 7))).toEqual(expect.objectContaining({ colour: expect.any(String) }));
    const idle = led(padId(0, 0))!;
    tap(padId(0, 0));
    run(0.05);
    const playing = led(padId(0, 0))!;
    expect(playing.colour).not.toBe(idle.colour); // bright vs dim clip colour
    expect(rgb()).toEqual([255, 0, 0]);
    tap(sideId(1)); // launch row 2
    run(0.05);
    expect(rgb()).toEqual([0, 0, 255]);
    withMixer(padId(1, 0)); // Mixer + pad = stop that track
    run(0.05);
    expect(rgb()).toEqual([0, 0, 0]);
    tap(sideId(7));
    expect(r.lx.isBlackout()).toBe(true);
    expect(lightingSubcategory(factoryProfile(PROFILE_IDS.clipLauncher)!)).toBe("sequencing");
  });

  it("Mixer + side 7 launches row 8; queued clips flash amber", () => {
    const { s, t1 } = launcherShow();
    show.assignSlot(s.id, t1.id, 7, newClip("colour", 0, 4, { data: { kind: "colour", colour: "#00ff00", paletteId: null } }), { quantize: "bar" });
    masterPlaying(10.1);
    lp.selectProfile(PROFILE_IDS.clipLauncher);
    withMixer(sideId(6));
    expect(show.slotState(7, 0)).toBe("queued");
    expect(led(padId(7, 0))?.mode).toBe("flash");
  });
});

describe("live recorder", () => {
  it("live capture records semantic actions (never arming, blackout or preview) and saves a new show that replays them", () => {
    expect(show.startRecording("capture")).toBeNull();
    expect(show.recorder.recording).toBe(true);
    r.lx.selectGroup(front);
    r.lx.setColour("#ff0000", { quantize: "immediate" });
    r.lx.setLevel(1);
    run(1); // 2 beats
    r.lx.setColour("#0000ff", { quantize: "immediate" });
    r.svc.arm(); // fake bridge only: arming is never recorded
    r.lx.control("blackout.on");
    r.lx.control("blackout.off");
    r.lx.setPreview(true);
    r.lx.setColour("#00ff00", { quantize: "immediate" }); // a preview change is never recorded
    r.lx.setPreview(false);
    run(1);
    expect(show.stopRecording()).toMatch(/Recorded 3 action/);
    const take = show.recorder.take!;
    expect(take.actions.map((a) => a.kind)).toEqual(["look", "look", "look"]);
    expect(JSON.stringify(take.actions)).not.toMatch(/arm|blackout|dmx/i);
    expect(show.saveTake()).toBeNull();
    const saved = show.shows().find((x) => x.category === "recorded")!;
    expect(saved.recordings).toHaveLength(1);
    expect(saved.tracks.length).toBeGreaterThan(0);
    expect(show.recorder.take).toBeNull();
    // Replay it on a clean look: the recorded colour comes back at the recorded time.
    r.lx.release("all");
    show.play(saved.id);
    run(0.3);
    expect(rgb()).toEqual([255, 0, 0]);
    run(1);
    expect(rgb()).toEqual([0, 0, 255]);
  });

  it("requested, scheduled and executed times are kept apart for quantised actions", () => {
    masterPlaying(10.1);
    show.startRecording("capture");
    r.lx.selectGroup(front);
    r.lx.setColour("#ff0000", { quantize: "1bar" });
    r.h.play(2000);
    show.stopRecording();
    const a = show.recorder.take!.actions[0];
    expect(a.at - a.requested).toBeGreaterThan(2); // asked ~3.8 beats before it ran
    expect(Math.abs((a.scheduled ?? 0) - a.at)).toBeLessThan(0.1); // executed on (just after) the boundary
  });

  it("overdub adds recorded tracks to the loaded show; the original tracks are untouched and undo removes them", () => {
    const s = show.createShow({ tempo: { source: "fixed", bpm: 120 } }, 1)!;
    const before = JSON.stringify(show.show(s.id)!.tracks);
    show.play(s.id);
    expect(show.startRecording("overdub")).toBeNull();
    expect(show.recorder.clock).toBe("show");
    run(0.5);
    r.lx.selectGroup(front);
    r.lx.setColour("#ff8000", { quantize: "immediate" });
    run(0.5);
    show.stopRecording();
    show.saveTake();
    const after = show.show(s.id)!;
    expect(JSON.stringify(after.tracks.slice(0, 1))).toBe(before);
    expect(after.tracks.length).toBeGreaterThan(1);
    expect(after.tracks[1].clips[0].start).toBeCloseTo(1, 0); // at the show position it was played
    show.undo();
    expect(show.show(s.id)!.tracks).toHaveLength(1);
  });

  it("replace needs an explicit region and a confirming second press; only content inside the region is replaced", () => {
    const s = show.createShow({ tempo: { source: "fixed", bpm: 120 }, duration: 32 }, 0)!;
    const old = newTrack(0, { target: target([front]), clips: [newClip("colour", 0, 16, { fromRecording: "old", data: { kind: "colour", colour: "#ffffff", paletteId: null } })] });
    show.editShow(s.id, (x) => ({ ...x, tracks: [old] }), "seed");
    show.play(s.id);
    expect(show.startRecording("replace")).toMatch(/needs a region/);
    show.setLoopRegion(s.id, { enabled: true, start: 4, end: 8 });
    expect(show.startRecording("replace")).toMatch(/press again/);
    expect(show.recorder.recording).toBe(false);
    expect(show.startRecording("replace")).toBeNull();
    r.lx.selectGroup(front);
    r.lx.setColour("#ff0000", { quantize: "immediate" });
    run(0.5);
    show.stopRecording();
    show.saveTake();
    const t = show.show(s.id)!.tracks.find((x) => x.id === old.id)!;
    expect(t.clips.map((c) => [c.start, c.length])).toEqual([
      [0, 4],
      [8, 8],
    ]);
  });

  it("automation recording writes the chosen parameter of armed tracks as simplified keyframes", () => {
    const s = show.createShow({ tempo: { source: "fixed", bpm: 120 }, duration: 64 }, 0)!;
    show.addTrack(s.id, { target: target([front]) });
    const tid = show.show(s.id)!.tracks[0].id;
    expect(show.startRecording("automation")).toMatch(/Load a show/);
    show.load(s.id);
    expect(show.startRecording("automation")).toMatch(/parameter/);
    show.setRecordOptions({ param: "dimmer" });
    expect(show.startRecording("automation")).toMatch(/Arm a track/);
    show.toggleTrackArm(s.id, tid);
    show.play(s.id);
    expect(show.startRecording("automation")).toBeNull();
    r.lx.selectGroup(front);
    for (const v of [0.2, 0.4, 0.6, 0.8]) {
      r.lx.setLevel(v);
      run(0.5);
    }
    show.stopRecording();
    expect(show.saveTake()).toBeNull();
    const lane = show.show(s.id)!.tracks[0].lanes.find((l) => l.param === "dimmer")!;
    expect(lane.keyframes.length).toBeGreaterThanOrEqual(4);
    expect(lane.keyframes.length).toBeLessThan(40); // simplified, not every sample
    expect(lane.keyframes[lane.keyframes.length - 1].v).toBeCloseTo(0.8, 2);
  });

  it("record arm starts recording when the show plays; discard needs a second press", () => {
    const s = show.createShow({ tempo: { source: "fixed", bpm: 120 } }, 1)!;
    show.load(s.id);
    expect(show.startRecording("overdub")).toMatch(/armed/);
    expect(show.recorder.armed).toBe(true);
    show.play();
    run(0.05);
    expect(show.recorder.recording).toBe(true);
    show.stopRecording();
    expect(show.discardTake()).toMatch(/again/);
    expect(show.recorder.take).not.toBeNull();
    expect(show.discardTake()).toMatch(/discarded/);
    expect(show.recorder.take).toBeNull();
  });

  it("the show stopping ends a show-clock recording", () => {
    const s = show.createShow({ tempo: { source: "fixed", bpm: 120 } }, 1)!;
    show.play(s.id);
    show.startRecording("overdub");
    run(0.2);
    show.stop();
    run(0.05);
    expect(show.recorder.recording).toBe(false);
    expect(show.recorder.take).not.toBeNull();
  });

  it("re-quantising rebuilds the recording's tracks from the stored original", () => {
    show.startRecording("capture");
    r.lx.selectGroup(front);
    run(0.6); // 1.2 beats
    r.lx.setColour("#ff0000", { quantize: "immediate" });
    run(0.5);
    show.stopRecording();
    show.saveTake();
    const s = show.shows().find((x) => x.category === "recorded")!;
    const start = () => show.show(s.id)!.tracks.flatMap((t) => t.clips).map((c) => c.start)[0];
    expect(start()).toBeCloseTo(1.2, 1);
    expect(show.requantiseRecording(s.id, s.recordings[0].id, "beat")).toBeNull();
    expect(start()).toBe(1);
    expect(show.requantiseRecording(s.id, s.recordings[0].id, "off")).toBeNull();
    expect(start()).toBeCloseTo(1.2, 1); // nothing was lost
  });

  it("retrospective capture is bounded and turns recent actions into a take", () => {
    r.lx.selectGroup(front);
    for (let i = 0; i < LIMITS.retroActions + 50; i++) r.lx.setLevel((i % 10) / 10);
    expect(show.retroCount()).toBe(LIMITS.retroActions);
    run(1);
    expect(show.captureRecent(60)).toMatch(/Captured/);
    expect(show.recorder.take!.actions.length).toBe(LIMITS.retroActions);
    show.setStudio({ retroCapture: false });
    show.discardTake(true);
    expect(show.captureRecent(60)).toMatch(/off/);
  });

  it("resolved capture samples brightness / colour at a bounded rate and simplifies it", () => {
    show.setRecordOptions({ resolved: true });
    show.startRecording("capture");
    r.lx.selectGroup(front);
    r.lx.setColour("#ff0000", { quantize: "immediate" });
    r.lx.setLevel(1);
    run(2);
    show.stopRecording();
    const take = show.recorder.take!;
    const lanes = take.resolved?.["fixture:par1"];
    expect(lanes?.map((l) => l.param).sort()).toEqual(["colour", "dimmer"]);
    expect(lanes!.every((l) => l.keyframes.length < 10)).toBe(true); // 4 Hz × 2 s, changes only
    show.saveTake({ resolved: true });
    expect(show.shows().find((x) => x.category === "recorded")!.tracks.some((t) => t.name.startsWith("Resolved"))).toBe(true);
  });

  it("Director style and reactive mapping changes are recorded as recipe actions", () => {
    const ports = fakePorts();
    ports.state.decks[0] = deckSnap({ playing: true });
    const intel = new IntelligentLighting({ lx: r.lx, host: r.svc, ports, log: r.h.log, now: () => r.h.timers.now() });
    const s2 = new ShowStudio({ lx: r.lx, host: r.svc, scheduler: r.h.scheduler, intel, log: r.h.log, now: () => r.h.timers.now() });
    s2.startRecording("capture");
    const style = intel.styles().find((x) => x.id !== intel.config.director.style)!;
    expect(intel.setStyle(style.id)).toBeNull();
    const m = intel.createMapping({ name: "Bass" });
    intel.setMappingEnabled(m.id, false);
    run(0.5);
    s2.stopRecording();
    const kinds = s2.recorder.take!.actions.map((a) => a.kind);
    expect(kinds).toContain("director");
    expect(kinds).toContain("reactive");
    s2.saveTake();
    const saved = s2.shows().find((x) => x.category === "recorded")!;
    expect(saved.tracks.some((t) => t.kind === "director" && t.clips.some((c) => c.data.kind === "director" && c.data.style === style.id))).toBe(true);
  });
});

describe("Live Recorder and Show Performance profiles", () => {
  it("Live Recorder: REC / STOP / SAVE pads drive the recorder; side 8 stays blackout; output is never armed", () => {
    lp.selectProfile(PROFILE_IDS.liveRecorder);
    tap(padId(0, 1)); // ● REC
    expect(show.recorder.recording).toBe(true);
    expect(led(padId(0, 1))?.mode).toBe("pulse");
    r.lx.selectGroup(front);
    tap(padId(5, 0)); // a colour pad
    run(0.2);
    tap(padId(0, 5)); // ■ STOP
    expect(show.recorder.take?.actions.length).toBe(1);
    tap(padId(1, 0)); // SAVE
    expect(show.shows().some((x) => x.category === "recorded")).toBe(true);
    tap(sideId(7));
    expect(r.lx.isBlackout()).toBe(true);
    expect(r.svc.isArmed()).toBe(false);
  });

  it("Show Performance: select, play, sections jump at the next bar (queued, cancellable), intensity", () => {
    const s = show.createShow({ name: "Gig", tempo: { source: "fixed", bpm: 120 }, duration: 64 }, 1)!;
    show.addMarker(s.id, 0, "Intro");
    show.addMarker(s.id, 16, "Drop");
    masterPlaying(10.1);
    lp.selectProfile(PROFILE_IDS.showPerformance);
    tap(padId(0, 0));
    expect(show.transport.showId).toBe(s.id);
    tap(padId(1, 0)); // PLAY
    expect(show.transport.playing).toBe(true);
    tap(padId(2, 1)); // section 2 "Drop" at the next bar
    expect(show.queuedSection()).toBe(show.show(s.id)!.markers[1].id);
    expect(led(padId(2, 1))?.mode).toBe("flash");
    tap(padId(2, 1)); // again = cancel
    expect(show.queuedSection()).toBeNull();
    tap(padId(2, 1));
    r.h.play(2000);
    expect(show.transport.position).toBeGreaterThanOrEqual(16);
    tap(padId(5, 3)); // intensity 3/7
    expect(show.show(s.id)!.intensity).toBeCloseTo(3 / 7);
    tap(sideId(7));
    expect(r.lx.isBlackout()).toBe(true);
    expect(r.h.engine.getState().decks[0].playing).toBe(true); // the show transport never touches the deck
  });

  it("the three new profiles are in the Lighting sequencing sub-category with the blackout on side 8", () => {
    for (const id of [PROFILE_IDS.clipLauncher, PROFILE_IDS.liveRecorder, PROFILE_IDS.showPerformance]) {
      const p = factoryProfile(id)!;
      expect(lightingSubcategory(p)).toBe("sequencing");
      for (const b of p.banks) expect(b.side[7]).toEqual(expect.objectContaining({ action: "lighting.control", params: { control: "blackout.on" } }));
    }
  });
});
