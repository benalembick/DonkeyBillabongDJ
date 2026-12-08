/**
 * Lighting Phase L4A: sequencing foundation — the show data model (strict sanitising), step patterns (directions,
 * seeded probability, gates, chains, templates), automation sampling, the pure show evaluator, the ShowStudio
 * runtime on the real lighting engine (live patterns, standalone transport, overrides, preview isolation,
 * persistence, undo / redo) and the Step Sequencer / Pattern Performance Launchpad profiles.
 *
 * Rig (tests/helpers/lightingHarness.ts): par1 RGB+dim @1 (R1 G2 B3 dim4 strobe5) · par2 @10 · bar1 @20 · dim1 @40 ·
 * head1 @50. Output is never armed.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { createLightingRig, type LightingRig } from "./helpers/lightingHarness";
import { padId, sideId, topId, TOP } from "../src/controllers/launchpad/surface";
import { factoryProfile, lightingSubcategory, PROFILE_IDS, profileCategory } from "../src/controllers/launchpad/profiles";
import { ShowStudio } from "../src/lighting/show/ShowStudio";
import { newClip, newPattern, newShow, newStep, newTrack, sanitiseShow, sanitiseStudio, splitClip, target } from "../src/lighting/show/model";
import { chainPosition, evaluatePattern, patternBeats, patternTemplate, PATTERN_TEMPLATES, stepFires, stepPosition } from "../src/lighting/show/patterns";
import { ease, sampleLane, simplifyKeyframes } from "../src/lighting/show/automation";
import { ShowEvaluator, clipAt, type ShowEnv } from "../src/lighting/show/evaluator";
import { ALL_GROUP } from "../src/lighting/performance/LightingPerformance";
import type { LightingPattern, LightingShow } from "../src/lighting/show/types";
import type { LaunchpadPerformance } from "../src/controllers/launchpad/LaunchpadPerformance";

// ───────────── pure model / pattern / automation / evaluator ─────────────

const pat = (rows: string[], over: Partial<LightingPattern> = {}): LightingPattern => {
  const length = rows[0].length;
  const p = newPattern({ length, ...over }, 0);
  p.lanes = rows.map((row, i) => ({ ...newPattern({ length }, 1).lanes[0], id: `l${i}`, steps: [...row].map((ch) => newStep({ on: ch !== "." })) }));
  return p;
};

describe("show model sanitising", () => {
  it("drops unknown clip / track kinds, clamps numbers, bounds lists, never restores record-arm", () => {
    const raw = {
      id: "s1",
      name: "x".repeat(500),
      mode: "warp",
      tempo: { source: "fixed", bpm: 9999 },
      tracks: [
        { id: "t1", kind: "laser-show", armed: true, priority: 1e9, intensity: 7, clips: [{ id: "c1", start: 4, length: 4, data: { kind: "scene", sceneId: "sc" } }, { id: "bad", data: { kind: "dmx", channels: [1, 2] } }, { id: "c0", start: 0, length: 2, data: { kind: "colour", colour: "#FF0000" } }] },
        "garbage",
      ],
      slots: [{ row: 3, trackId: "missing", clip: { data: { kind: "colour", colour: "#00ff00" } } }],
    };
    const s = sanitiseShow(raw)!;
    expect(s.name).toHaveLength(80);
    expect(s.mode).toBe("standalone");
    expect(s.tempo).toEqual({ source: "fixed", bpm: 300 });
    expect(s.tracks).toHaveLength(1);
    const t = s.tracks[0];
    expect(t.kind).toBe("group");
    expect(t.armed).toBe(false);
    expect(t.priority).toBe(100);
    expect(t.intensity).toBe(1);
    expect(t.clips.map((c) => c.id)).toEqual(["c0", "c1"]); // unknown kind dropped, sorted by start
    expect(t.clips[0].data).toEqual({ kind: "colour", colour: "#ff0000", paletteId: null });
    expect(s.slots).toEqual([]); // a launcher slot must point at an existing track
  });

  it("discrete automation lanes always hold; colour lanes keep their shape; bad keyframes are dropped", () => {
    const s = sanitiseShow({ tracks: [{ lanes: [
      { param: "gobo", keyframes: [{ t: 0, v: "Open", interp: "linear" }, { t: 4, v: 3, interp: "linear" }] },
      { param: "colour", keyframes: [{ t: 0, v: "#ff0000", interp: "linear" }, { t: 4, v: "nope" }] },
      { param: "strobe", keyframes: [{ t: 0, v: 1 }] },
    ] }] })!;
    const lanes = s.tracks[0].lanes;
    expect(lanes.map((l) => l.param)).toEqual(["gobo", "colour"]); // no strobe lane: never automatable
    expect(lanes[0].keyframes).toEqual([{ t: 0, v: "Open", interp: "hold" }]);
    expect(lanes[1].keyframes).toEqual([{ t: 0, v: "#ff0000", interp: "linear" }]);
  });

  it("studio: chains keep only existing patterns; garbage becomes an empty studio", () => {
    expect(sanitiseStudio("nope").shows).toEqual([]);
    const p = newPattern({ id: "p1" });
    const c = sanitiseStudio({ patterns: [p], chains: [{ id: "c", entries: [{ patternId: "p1" }, { patternId: "ghost" }] }] });
    expect(c.chains[0].entries.map((e) => e.patternId)).toEqual(["p1"]);
    expect(c.patterns[0].lanes).toHaveLength(8);
  });

  it("splitting a clip continues its content and clip automation where the first half stopped", () => {
    const c = newClip("brightness", 8, 8, { lanes: [{ id: "a", param: "dimmer", enabled: true, keyframes: [{ t: 0, v: 0, interp: "linear" }, { t: 8, v: 1, interp: "linear" }] }] });
    const [a, b] = splitClip(c, 12)!;
    expect([a.start, a.length, b.start, b.length, b.offset]).toEqual([8, 4, 12, 4, 4]);
    expect(sampleLane(b.lanes[0], 0)).toBeCloseTo(sampleLane(c.lanes[0], 4) as number);
    expect(splitClip(c, 8)).toBeNull();
  });
});

describe("step patterns", () => {
  it("directions: forward, reverse, ping-pong, seeded random — a pure function of the beat", () => {
    const p = pat(["x..."], { resolution: "1/4" });
    const idx = (dir: LightingPattern["direction"]) => Array.from({ length: 8 }, (_, b) => stepPosition({ ...p, direction: dir }, b + 0.5)!.index);
    expect(idx("forward")).toEqual([0, 1, 2, 3, 0, 1, 2, 3]);
    expect(idx("reverse")).toEqual([3, 2, 1, 0, 3, 2, 1, 0]);
    expect(idx("pingpong")).toEqual([0, 1, 2, 3, 2, 1, 0, 1]);
    const r1 = idx("random");
    expect(idx("random")).toEqual(r1); // same seed → same order (and after any seek)
    expect(r1.every((i) => i >= 0 && i < 4)).toBe(true);
    expect(stepPosition(p, -1)).toBeNull();
  });

  it("resolutions map to beats; a pattern's length in beats follows", () => {
    expect(patternBeats(pat(["x".repeat(16)], { resolution: "1/16" }))).toBe(4);
    expect(patternBeats(pat(["x".repeat(8)], { resolution: "1/8" }))).toBe(4);
    expect(patternBeats(pat(["x".repeat(4)], { resolution: "1" }))).toBe(16);
  });

  it("gate length, intensity and fade-in shape the lane output; muted lanes stay off", () => {
    const p = pat(["x...", "x..."]);
    p.lanes[0].steps[0] = newStep({ on: true, intensity: 0.5, duration: 0.5 });
    p.lanes[1].mute = true;
    const at = (beat: number) => evaluatePattern(p, beat, 120);
    expect(at(0.2)[0]).toMatchObject({ on: true, level: 0.5 });
    expect(at(0.7)[0].on).toBe(false); // past the half gate
    expect(at(0.2)[1].on).toBe(false);
    p.lanes[0].steps[0] = newStep({ on: true, fadeMs: 500 }); // 500 ms = 1 beat at 120 BPM
    expect(evaluatePattern(p, 0.25, 120)[0].level).toBeCloseTo(0.25);
  });

  it("probability is seeded per lane and absolute step: reproducible, and roughly the asked rate", () => {
    const p = pat(["x"]);
    p.lanes[0].steps[0].probability = 0.5;
    const fires = Array.from({ length: 2000 }, (_, k) => stepFires(p, 0, p.lanes[0].steps[0], k));
    expect(Array.from({ length: 2000 }, (_, k) => stepFires(p, 0, p.lanes[0].steps[0], k))).toEqual(fires);
    const rate = fires.filter(Boolean).length / fires.length;
    expect(rate).toBeGreaterThan(0.44);
    expect(rate).toBeLessThan(0.56);
    expect(Array.from({ length: 50 }, (_, k) => stepFires({ ...p, seed: 99 }, 0, p.lanes[0].steps[0], k))).not.toEqual(fires.slice(0, 50));
  });

  it("chains: repeats, loop wrap, stop after an entry, manual entries hold", () => {
    const a = pat(["xxxx"]); // 4 beats
    const b = pat(["xx"]); // 2 beats
    const byId = new Map([[a.id, a], [b.id, b]]);
    const e = (patternId: string, repeats = 1, next: "continue" | "stop" | "manual" = "continue") => ({ patternId, repeats, launch: "pattern" as const, intensity: 1, transitionMs: 0, next });
    const c = { id: "c", name: "C", loop: true, entries: [e(a.id, 2), e(b.id)] };
    expect(chainPosition(c, byId, 5)).toMatchObject({ entry: 0, repeat: 1, local: 1 });
    expect(chainPosition(c, byId, 9)).toMatchObject({ entry: 1, local: 1 });
    expect(chainPosition(c, byId, 10.5)).toMatchObject({ entry: 0, local: 0.5 }); // looped
    expect(chainPosition({ ...c, entries: [e(a.id, 1, "stop"), e(b.id)] }, byId, 5).done).toBe(true);
    expect(chainPosition({ ...c, entries: [e(a.id, 1, "manual"), e(b.id)] }, byId, 41)).toMatchObject({ entry: 0, local: 1, done: false });
  });

  it("templates hold rhythm only: no template targets a fixture or group", () => {
    for (const t of PATTERN_TEMPLATES) {
      const p = t.build();
      expect(p.lanes.length).toBeGreaterThan(0);
      for (const l of p.lanes) expect(l.target).toEqual({ groups: [], fixtures: [] });
    }
    expect(patternTemplate("pingpong")!.build().direction).toBe("pingpong");
  });
});

describe("automation sampling", () => {
  const lane = (interp: "hold" | "linear" | "smooth" | "easeIn" | "easeOut" | "easeInOut") => ({ id: "l", param: "dimmer" as const, enabled: true, keyframes: [{ t: 0, v: 0, interp }, { t: 4, v: 1, interp }] });
  it("shapes between keyframes; holds before the first and after the last", () => {
    expect(sampleLane(lane("linear"), 2)).toBeCloseTo(0.5);
    expect(sampleLane(lane("hold"), 3.9)).toBe(0);
    expect(sampleLane(lane("easeIn"), 2)).toBeCloseTo(0.25);
    expect(sampleLane(lane("easeOut"), 2)).toBeCloseTo(0.75);
    expect(sampleLane(lane("smooth"), 2)).toBeCloseTo(0.5);
    expect(sampleLane(lane("linear"), -5)).toBe(0);
    expect(sampleLane(lane("linear"), 99)).toBe(1);
    expect(ease("easeInOut", 0.25)).toBeCloseTo(0.125);
  });
  it("colours blend in RGB; option names never blend", () => {
    expect(sampleLane({ id: "c", param: "colour", enabled: true, keyframes: [{ t: 0, v: "#000000", interp: "linear" }, { t: 2, v: "#ff0000", interp: "linear" }] }, 1)).toBe("#800000");
    expect(sampleLane({ id: "g", param: "gobo", enabled: true, keyframes: [{ t: 0, v: "Open", interp: "hold" }, { t: 2, v: "Dots", interp: "hold" }] }, 1.9)).toBe("Open");
  });
  it("simplifying keeps the shape within tolerance", () => {
    const ks = Array.from({ length: 101 }, (_, i) => ({ t: i / 10, v: i / 100, interp: "linear" as const }));
    const s = simplifyKeyframes(ks, 0.001);
    expect(s.length).toBe(2);
  });
});

describe("show evaluator (pure)", () => {
  const env = (patterns: LightingPattern[] = []): ShowEnv => ({
    resolve: (t) => [...t.groups.flatMap((g) => (g === "front" ? ["a", "b"] : g === ALL_GROUP ? ["a", "b", "c"] : [])), ...t.fixtures],
    scene: () => undefined,
    effectPreset: () => undefined,
    positionPreset: () => undefined,
    pattern: (id) => patterns.find((p) => p.id === id),
    flashingDisabled: () => false,
  });
  const show = (tracks: LightingShow["tracks"]): LightingShow => newShow({ tracks, duration: 64 }, 0);

  it("higher priority composes over lower; solo and mute; show and track intensity scale brightness", () => {
    const lo = newTrack(0, { id: "lo", target: target(["front"]), clips: [newClip("brightness", 0, 16, { data: { kind: "brightness", from: 1, to: 1, curve: "linear" } })] });
    const hi = newTrack(1, { id: "hi", priority: 5, intensity: 0.5, target: target([], ["a"]), clips: [newClip("brightness", 0, 16, { data: { kind: "brightness", from: 0.8, to: 0.8, curve: "linear" } })] });
    const ev = new ShowEvaluator(env());
    const f = ev.evaluate(show([hi, lo]), 2, 120);
    expect(f.looks.get("a")!.dimmer!.v).toBeCloseTo(0.4);
    expect(f.looks.get("b")!.dimmer!.v).toBe(1);
    expect(f.looks.get("a")!.tracks).toEqual(["lo", "hi"]);
    const solo = ev.evaluate(show([{ ...hi, solo: true }, lo]), 2, 120);
    expect(solo.looks.has("b")).toBe(false);
    const muted = ev.evaluate({ ...show([hi, { ...lo, mute: true }]), intensity: 0.5 }, 2, 120);
    expect(muted.looks.get("a")!.dimmer!.v).toBeCloseTo(0.2);
  });

  it("end behaviours: restore ends, hold keeps the final value, fade-out decays, continue keeps running", () => {
    const mk = (end: "restore" | "hold" | "fadeOut" | "continue") => newTrack(0, { clips: [newClip("brightness", 0, 4, { end, fadeOutMs: 1000, data: { kind: "brightness", from: 0, to: 1, curve: "linear" } })] });
    expect(clipAt(mk("restore"), 5, 120)).toBeNull();
    expect(clipAt(mk("hold"), 10, 120)!.since).toBeCloseTo(4, 3);
    const fade = clipAt(mk("fadeOut"), 5, 120)!; // 1 s = 2 beats at 120
    expect(fade.w).toBeCloseTo(0.5);
    expect(clipAt(mk("fadeOut"), 6.1, 120)).toBeNull();
    expect(clipAt(mk("continue"), 30, 120)!.since).toBe(30);
  });

  it("seek reconstruction: evaluating at t gives the same frame as playing up to t", () => {
    const p = pat(["x.x.", ".x.x"], { id: "p", resolution: "1/8" });
    p.lanes[0].target = target(["front"]);
    p.lanes[1].target = target([], ["c"]);
    const t = newTrack(0, { target: target([ALL_GROUP]), clips: [newClip("pattern", 0, 32, { data: { kind: "pattern", patternId: "p", intensity: 1, speed: 1 } })], lanes: [{ id: "x", param: "colour", enabled: true, keyframes: [{ t: 0, v: "#ff0000", interp: "linear" }, { t: 32, v: "#0000ff", interp: "linear" }] }] });
    const s = show([t]);
    const ev = new ShowEvaluator(env([p]));
    const snap = (x: number) => JSON.stringify([...ev.evaluate(s, x, 128).looks.entries()]);
    const direct = snap(13.37);
    for (let x = 0; x < 13.37; x += 0.025) ev.evaluate(s, x, 128);
    expect(snap(13.37)).toBe(direct);
  });

  it("many clips: the clip at t is found by binary search (no scan), including gaps", () => {
    const clips = Array.from({ length: 512 }, (_, i) => newClip("colour", i * 2, 1, { id: `c${i}`, data: { kind: "colour", colour: "#ffffff", paletteId: null } }));
    const tr = newTrack(0, { clips });
    expect(clipAt(tr, 600.5, 120)!.clip.id).toBe("c300");
    expect(clipAt(tr, 601.5, 120)).toBeNull();
  });
});

// ───────────── runtime on the real lighting engine ─────────────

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

beforeEach(async () => {
  r = await createLightingRig();
  show = new ShowStudio({ lx: r.lx, host: r.svc, scheduler: r.h.scheduler, log: r.h.log, now: () => r.h.timers.now() });
  lp = r.makeLaunchpad(undefined, show);
  const g = r.lx.createGroup("Front", ["par1", "par2"]);
  if (typeof g === "string") throw new Error(g);
  front = g.id;
});

/** A 4-step quarter-note pattern: lane 1 on step 1 only, on the Front group. */
const simplePattern = () => {
  const p = show.createPattern(null, { name: "Pulse", length: 4 })!;
  show.setLane(p.id, 0, { target: target([front]), lightColour: "#ff0000" });
  show.toggleStep(p.id, 0, 0);
  return show.pattern(p.id)!;
};

describe("ShowStudio runtime", () => {
  it("a live pattern drives the lane's fixtures step by step (rest = dark), and stopping releases them", () => {
    const p = simplePattern();
    expect(show.launchPattern(p.id, { quantize: "immediate" })).toBeNull();
    run(0.05);
    expect(r.out(4)).toBe(255); // par1 dimmer: step 1 on
    expect([r.out(1), r.out(2), r.out(3)]).toEqual([255, 0, 0]);
    run(0.6); // 120 BPM free clock: step 2 (off → dark)
    expect(r.out(4)).toBe(0);
    expect(r.out(40)).toBe(0); // dim1 isn't in the lane: never touched
    show.stopPatterns();
    run(0.05);
    expect(r.out(4)).toBe(0);
    expect(r.lx.resolvedLook("par1")).toBeNull(); // nothing held after stop
    expect(r.svc.isArmed()).toBe(false);
  });

  it("a manual change while a pattern runs becomes an override: the pattern no longer drives that class", () => {
    const p = simplePattern();
    show.launchPattern(p.id, { quantize: "immediate" });
    run(0.05);
    r.lx.selectGroup(front);
    r.lx.setLevel(0.5);
    run(0.6);
    expect(r.out(4)).toBe(128); // the pattern's dark step no longer wins
    expect(r.lx.hasOverride("par1", "dimmer")).toBe(true);
    expect([r.out(1), r.out(2), r.out(3)]).toEqual([255, 0, 0]); // colour still from the pattern
  });

  it("a standalone show plays, holds on pause, reconstructs on seek, releases on stop — never touching a deck", () => {
    const s = show.createShow({ name: "S", tempo: { source: "fixed", bpm: 120 } }, 0)!;
    show.addTrack(s.id, { target: target([front]) });
    const trackId = show.show(s.id)!.tracks[0].id;
    show.editShow(s.id, (x) => ({ ...x, tracks: x.tracks.map((t) => (t.id === trackId ? { ...t, clips: [newClip("brightness", 0, 8, { data: { kind: "brightness", from: 0, to: 1, curve: "linear" } })] } : t)) }), "clip");
    const decks = JSON.stringify(r.h.engine.getState().decks.map((d) => [d.playing, d.status]));
    expect(show.play(s.id)).toBeNull();
    run(1); // 2 beats of 8
    expect(r.out(4)).toBeGreaterThan(55);
    expect(r.out(4)).toBeLessThan(75);
    show.pause();
    const held = r.out(4);
    run(1);
    expect(r.out(4)).toBe(held);
    show.seek(6);
    run(0.025);
    expect(r.out(4)).toBe(191);
    show.stop();
    run(0.05);
    expect(r.out(4)).toBe(0);
    expect(r.lx.resolvedLook("par1")).toBeNull();
    expect(JSON.stringify(r.h.engine.getState().decks.map((d) => [d.playing, d.status]))).toBe(decks);
  });

  it("preview target: the show is heard only in the preview, the live output never changes", () => {
    const s = show.createShow({ tempo: { source: "fixed", bpm: 120 } }, 0)!;
    show.addTrack(s.id, { target: target([front]) });
    const tid = show.show(s.id)!.tracks[0].id;
    show.editShow(s.id, (x) => ({ ...x, tracks: x.tracks.map((t) => (t.id === tid ? { ...t, clips: [newClip("colour", 0, 32, { data: { kind: "colour", colour: "#00ff00", paletteId: null } })] } : t)) }), "clip");
    r.lx.setPreview(true);
    show.load(s.id, { target: "preview" });
    show.play();
    run(0.1);
    expect([r.out(1), r.out(2), r.out(3)]).toEqual([0, 0, 0]);
    expect(r.lx.resolvedLook("par1", "preview")?.colour).toEqual({ r: 0, g: 1, b: 0 });
    expect(show.active()).toBe(false); // a rehearsal never records overrides on the live output
  });

  it("persists in the lighting configuration; a reload is sanitised and nothing plays by itself", async () => {
    simplePattern();
    show.createShow({ name: "Saved" }, 2);
    await new Promise((res) => setTimeout(res, 350));
    const saved = r.bridge.saved as { performance: { shows: unknown } };
    expect((saved.performance.shows as { patterns: unknown[] }).patterns).toHaveLength(1);
    const r2 = await createLightingRig({ stored: saved });
    const s2 = new ShowStudio({ lx: r2.lx, host: r2.svc, scheduler: r2.h.scheduler, now: () => r2.h.timers.now() });
    expect(s2.patterns()).toHaveLength(1);
    expect(s2.shows()[0].name).toBe("Saved");
    expect(s2.active()).toBe(false);
    expect(s2.transport.playing).toBe(false);
  });

  it("undo / redo walk edits back and forth; out-of-range steps are refused", () => {
    const p = simplePattern();
    expect(show.pattern(p.id)!.lanes[0].steps[0].on).toBe(true);
    show.undo(); // the toggle
    expect(show.pattern(p.id)!.lanes[0].steps[0].on).toBe(false);
    show.redo();
    expect(show.pattern(p.id)!.lanes[0].steps[0].on).toBe(true);
    expect(show.setStep(p.id, 0, 4, { on: true })).toMatch(/past the pattern's 4 steps/);
    expect(show.resizePattern(p.id, 65)).toMatch(/1 to 64/);
  });

  it("quantised launch through the shared scheduler: queued until the bar, cancellable by pressing again", () => {
    const p = simplePattern();
    r.h.engine.setBeatGrid(0, { bpm: 120, firstBeat: 0, confidence: 2, source: "analysis" });
    r.h.bus.send("deck1.master");
    r.h.bus.send("deck1.play");
    r.h.audio.positions[0] = 10.1;
    show.launchPattern(p.id, { quantize: "1bar" });
    expect(show.queuedLaunch(p.id)).toBe(true);
    expect(show.isLive(p.id)).toBe(false);
    show.launchPattern(p.id, { quantize: "1bar" });
    expect(show.queuedLaunch(p.id)).toBe(false);
    show.launchPattern(p.id, { quantize: "1bar" });
    expect(show.queuedLaunch(p.id)).toBe(true);
    r.h.play(2000); // the bar at 12 s (beat 24)
    expect(show.isLive(p.id)).toBe(true);
    expect(r.h.engine.getState().decks[0].playing).toBe(true); // the lighting never touched the deck
  });

  it("a fast 1/16 on/off pattern is limited below 3 flashes a second when rapid flashing is disabled (transmitted frames)", () => {
    /** Flashes (pairs of opposite swings ≥ 20 %) in the worst 1 s window. */
    const worstRate = (values: number[]) => {
      let worst = 0;
      for (let s = 0; s + 40 <= values.length; s += 4) {
        let dir = 0;
        let peak = values[s];
        let turns = 0;
        for (const v of values.slice(s, s + 40)) {
          if (dir === 0) {
            if (Math.abs(v - peak) >= 51) (dir = Math.sign(v - peak)), (peak = v);
          } else if ((dir > 0 && v > peak) || (dir < 0 && v < peak)) peak = v;
          else if (Math.abs(v - peak) >= 51) (dir = -dir), (peak = v), turns++;
        }
        worst = Math.max(worst, turns / 2);
      }
      return worst;
    };
    const p = show.createPattern(null, { length: 2, resolution: "1/16" })!;
    show.setLane(p.id, 0, { target: target([], ["dim1"]) });
    show.toggleStep(p.id, 0, 0);
    const capture = (guard: boolean) => {
      r.svc.setSafety({ noRapidFlashing: guard });
      r.svc.arm(); // the fake bridge only — nothing leaves the test
      show.stopPatterns();
      show.launchPattern(p.id, { quantize: "immediate" }); // 120 BPM: 1/16 = 125 ms → 4 flashes a second
      const sent: number[] = [];
      let last = 0;
      for (let i = 0; i < 160; i++) {
        const before = r.bridge.frames.length;
        r.h.timers.advance(25);
        r.tick();
        const fresh = r.bridge.frames.slice(before).filter((f) => f.universe === 1);
        if (fresh.length) last = fresh[fresh.length - 1].data[39];
        sent.push(last);
      }
      return sent;
    };
    expect(worstRate(capture(false))).toBeGreaterThanOrEqual(3.5); // unguarded: the pattern really flashes
    const guarded = capture(true);
    expect(Math.max(...guarded) - Math.min(...guarded)).toBeGreaterThan(51); // it still moves
    expect(worstRate(guarded)).toBeLessThan(3);
  });
});

describe("Launchpad: Step Sequencer and Pattern Performance", () => {
  it("both profiles: Lighting category, sequencing sub-category, side button 8 = blackout on every page", () => {
    for (const id of [PROFILE_IDS.stepSequencer, PROFILE_IDS.patternPerformance]) {
      const prof = factoryProfile(id)!;
      expect(profileCategory(prof)).toBe("lighting");
      expect(lightingSubcategory(prof)).toBe("sequencing");
      for (const b of prof.banks) expect(b.side?.[7]).toMatchObject({ action: "lighting.control", params: { control: "blackout.on" } });
    }
    expect(lightingSubcategory(factoryProfile(PROFILE_IDS.spectrumReactive)!)).toBe("reactive");
    expect(lightingSubcategory(factoryProfile(PROFILE_IDS.dj)!)).toBeNull();
  });

  it("step pads toggle steps of the focused pattern; LEDs show on / off / past-the-end", () => {
    const p = simplePattern();
    show.focusPattern(p.id);
    lp.selectProfile(PROFILE_IDS.stepSequencer);
    expect(led(padId(0, 0)).colour).not.toBe("#000000");
    tap(padId(0, 2));
    expect(show.pattern(p.id)!.lanes[0].steps[2].on).toBe(true);
    expect(led(padId(0, 5))).toEqual({ colour: "#000000", mode: "static" }); // past 4 steps
    tap(padId(0, 5)); // unavailable: nothing changes, the pattern isn't grown
    expect(show.pattern(p.id)!.length).toBe(4);
  });

  it("lanes 1–7 mute from the side; lane 8 via Mixer + side 7; side 8 is blackout", () => {
    const p = simplePattern();
    show.focusPattern(p.id);
    lp.selectProfile(PROFILE_IDS.stepSequencer);
    tap(sideId(0));
    expect(show.pattern(p.id)!.lanes[0].mute).toBe(true);
    withMixer(sideId(6));
    expect(show.pattern(p.id)!.lanes[7].mute).toBe(true);
    expect(show.pattern(p.id)!.lanes[6].mute).toBe(false);
    tap(sideId(7));
    expect(r.lx.isBlackout()).toBe(true);
  });

  it("Pattern Performance: launch / stop, layer with Mixer, intensity; nothing arms output", () => {
    const a = simplePattern();
    const b = show.createPattern("chase-4", { name: "Chase" })!;
    lp.selectProfile(PROFILE_IDS.patternPerformance);
    tap(padId(5, 0)); // timing: immediately
    tap(padId(0, a.slot! - 1));
    expect(show.isLive(a.id)).toBe(true);
    withMixer(padId(0, b.slot! - 1));
    expect(show.livePatterns().map((x) => x.id).sort()).toEqual([a.id, b.id].sort());
    tap(padId(6, 3));
    expect(show.liveIntensity).toBeCloseTo(0.5);
    tap(padId(5, 6)); // STOP
    expect(show.livePatterns()).toEqual([]);
    for (let row = 0; row < 8; row++) for (let col = 0; col < 8; col++) tap(padId(row, col));
    expect(r.svc.isArmed()).toBe(false);
  });

  it("a profile change releases held patterns (hold mode) but keeps latched ones", () => {
    const a = simplePattern();
    show.launchPattern(a.id, { quantize: "immediate", hold: true, owner: "launchpad:hardware" });
    const b = show.createPattern(null, { name: "Latched" })!;
    show.launchPattern(b.id, { quantize: "immediate", layer: true });
    lp.selectProfile(PROFILE_IDS.patternPerformance);
    expect(show.isLive(a.id)).toBe(false);
    expect(show.isLive(b.id)).toBe(true);
  });
});
