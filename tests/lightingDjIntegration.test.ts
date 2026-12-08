/**
 * Lighting Phase L5B: integrated DJ & lighting automation.
 *
 *  - Defaults: integration and Auto DJ lighting OFF; nothing contributes until enabled; output is never armed.
 *  - Blend maths: audible / crossfader / Auto DJ weights, two- and four-deck focus, continuous blend, discrete
 *    switch, movement handover (never two patterns at once), conservative presets (13, no blackout dips).
 *  - The Auto DJ transition lifecycle from ACTUAL Auto DJ state (armed → queued → started → progressing → held →
 *    resumed → completed; cancelled; manual takeover), progress remapped across a resume.
 *  - Track Shows: the outgoing and incoming decks' shows blend on the real output path; manual overrides win.
 *  - Triggers: only real events, cooldown, momentary release, bounded accents, recursion guard, history.
 *  - Lighting failures never propagate (audio callers are never interrupted).
 */
import { beforeEach, describe, expect, it } from "vitest";
import { createLightingRig, type LightingRig } from "./helpers/lightingHarness";
import { timingAt } from "./helpers/musicPorts";
import { ShowStudio, type ShowPorts } from "../src/lighting/show/ShowStudio";
import { newClip, target } from "../src/lighting/show/model";
import { DjLightingIntegration, type AutoDjSnapshot, type DjDeckSnapshot } from "../src/lighting/integration/DjLightingIntegration";
import { applyCurve, BUILT_IN_TRANSITION_PRESETS, envelope, MIN_TRANSITION_BRIGHTNESS, sanitisePreset } from "../src/lighting/integration/presets";
import { blendLook, composeOver, deckWeights, focusWeights } from "../src/lighting/integration/blend";
import { sanitiseIntegration, sanitiseTransitionLighting } from "../src/lighting/integration/config";
import { TriggerEngine } from "../src/lighting/integration/triggers";
import { DEFAULT_INTEGRATION, type IntegrationConfig, type LightingTrigger } from "../src/lighting/integration/types";
import { migrateTransition } from "../src/setstudio/transitionModel";
import type { DeckTiming } from "../src/core/engine/timing";
import type { TrackLightingMeta } from "../src/lighting/intelligence/types";

let r: LightingRig;
let shows: ShowStudio;
let dj: DjLightingIntegration;
let front: string;
let timing: (DeckTiming | null)[];
let tracks: ({ ref: string | null; title: string | null } | null)[];
let decks: DjDeckSnapshot[];
let auto: AutoDjSnapshot;
let cross: number;
let meta: Record<string, TrackLightingMeta>;

const deck = (ref: string | null, playing = true, gain = 1): DjDeckSnapshot => ({ ready: !!ref, playing, ref, title: ref, outputGain: gain, assign: "A", hotcues: [1, null, 30, null, null, null, null, null], loop: false, roll: null, slipping: false, stemsMuted: [false, false, false, false] });
const run = (s: number) => {
  for (let i = 0; i < Math.round(s * 40); i++) {
    r.h.timers.advance(25);
    r.tick();
  }
};
const showPorts = (): ShowPorts => ({
  deckTiming: (i) => timing[i] ?? null,
  slipBeat: () => null,
  deckTrack: (i) => tracks[i] ?? null,
  masterDeck: () => auto.deck,
  deckCount: () => 4,
  sections: () => [],
  deckBeats: () => 256,
});
const enable = (patch: Partial<IntegrationConfig> = {}) => dj.update({ enabled: true, ...patch });

beforeEach(async () => {
  r = await createLightingRig();
  timing = [timingAt(0, 0, 120), timingAt(1, 0, 120), null, null];
  tracks = [{ ref: "lib:out", title: "Out" }, { ref: "lib:in", title: "In" }, null, null];
  decks = [deck("lib:out"), { ...deck("lib:in"), assign: "B" }, deck(null, false), deck(null, false)];
  auto = { status: "OFF", deck: 0, current: "lib:out", next: "lib:in", transition: null, nextSeconds: null, message: "" };
  cross = 0;
  meta = {};
  shows = new ShowStudio({ lx: r.lx, host: r.svc, scheduler: r.h.scheduler, log: r.h.log, now: () => r.h.timers.now(), ports: showPorts() });
  const g = r.lx.createGroup("Front", ["par1", "par2"]);
  if (typeof g === "string") throw new Error(g);
  front = g.id;
  dj = new DjLightingIntegration({
    host: r.svc,
    lx: r.lx,
    shows,
    log: r.h.log,
    now: () => r.h.timers.now(),
    ports: {
      decks: () => decks,
      crossfader: () => cross,
      masterDeck: () => auto.deck,
      autoDj: () => auto,
      trackLighting: (ref) => meta[ref] ?? null,
      msPerBeat: () => 500,
      msToBoundary: () => 0,
    },
  });
});

/** Track shows for both decks: outgoing all red @ full, incoming all blue @ full, made the tracks' preferred shows. */
const trackShows = () => {
  const mk = (d: number, colour: string) => {
    const s = shows.createTrackShow(d, 2)!;
    for (const t of s.tracks) shows.setTrack(s.id, t.id, { target: target([front]) });
    expect(shows.addClip(s.id, s.tracks[0].id, newClip("colour", 0, 256, { data: { kind: "colour", colour, paletteId: null } }))).toBeNull();
    expect(shows.addClip(s.id, s.tracks[1].id, newClip("brightness", 0, 256, { data: { kind: "brightness", from: 1, to: 1, curve: "linear" } }))).toBeNull();
    return s;
  };
  const a = mk(0, "#ff0000");
  const b = mk(1, "#0000ff");
  return { a, b };
};
const par1 = () => ({ r: r.out(1), g: r.out(2), b: r.out(3), dim: r.out(4) });

describe("defaults and safety", () => {
  it("everything is off by default; enabling persists in the lighting configuration; output is never armed", () => {
    expect(dj.config()).toEqual(DEFAULT_INTEGRATION);
    expect(DEFAULT_INTEGRATION.enabled).toBe(false);
    expect(DEFAULT_INTEGRATION.autoDj.mode).toBe("disabled");
    expect(DEFAULT_INTEGRATION.triggersEnabled).toBe(false);
    run(0.2);
    expect(shows.integrationActive()).toBe(false);
    enable({ autoDj: { ...DEFAULT_INTEGRATION.autoDj, mode: "trackShows" } });
    expect(r.svc.getConfig().performance.integration?.enabled).toBe(true);
    expect(sanitiseIntegration(r.svc.getConfig().performance.integration).autoDj.mode).toBe("trackShows");
    auto = { ...auto, status: "TRANSITIONING", transition: { outDeck: 0, inDeck: 1, progress: 0.5, incoming: "lib:in", preparedId: null } };
    trackShows();
    run(0.5);
    expect(r.svc.isArmed()).toBe(false);
  });

  it("sanitising: garbage falls back to the safe default; fades / cooldowns never below the safety minimum", () => {
    expect(sanitiseIntegration(null)).toEqual(DEFAULT_INTEGRATION);
    const c = sanitiseIntegration({ enabled: true, autoDj: { mode: "nonsense" }, decks: { focus: "pair", pair: [2, 2] }, triggers: [{ id: "t", event: "hotcue", fadeInMs: 0, cooldownMs: 0 }] });
    expect(c.autoDj.mode).toBe("disabled");
    expect(c.decks.pair).toEqual([0, 1]);
    expect(c.triggers[0].fadeInMs).toBeGreaterThanOrEqual(120);
    expect(c.triggers[0].cooldownMs).toBeGreaterThanOrEqual(250);
    expect(c.triggers[0].enabled).toBe(false);
  });

  it("saved transitions without lighting load unchanged; with lighting it's sanitised (discrete lanes hold)", () => {
    const base = { id: "t1", outgoingTrackId: "a", incomingTrackId: "b", crossfader: [] };
    expect("lighting" in migrateTransition(base)).toBe(false);
    const t = migrateTransition({ ...base, lighting: { enabled: true, presetId: "palette-exchange", lanes: [{ id: "l", param: "scene", keyframes: [{ t: 0.5, v: "s1", interp: "linear" }] }, { id: "m", param: "brightness", keyframes: [{ t: 2, v: 7 }] }] } });
    expect(t.lighting!.lanes[0].keyframes[0].interp).toBe("hold");
    expect(t.lighting!.lanes[1].keyframes[0]).toMatchObject({ t: 1, v: 1 });
    expect(sanitiseTransitionLighting("x")).toBeUndefined();
  });
});

describe("blend maths (pure)", () => {
  it("audible weights follow fader × crossfader × gain; crossfader by assignment; Auto DJ by progress", () => {
    const d = [
      { playing: true, outputGain: 0.8, assign: "A" },
      { playing: true, outputGain: 0.01, assign: "B" },
      { playing: false, outputGain: 1, assign: "A" },
      { playing: true, outputGain: 0.5, assign: "thru" },
    ];
    expect(deckWeights(d, "audible", 0, null)).toEqual([0.8, 0, 0, 0.5]);
    expect(deckWeights(d, "crossfader", 0.25, null)).toEqual([0.75, 0.25, 0, 1]);
    expect(deckWeights(d, "autodj", 0, { outDeck: 0, inDeck: 1, progress: 0.3 })).toEqual([0.7, 0.3, 0, 0]);
  });

  it("four-deck focus: master, dominant, a selected pair, combined — only genuinely audible decks", () => {
    const raw = [0.2, 0.9, 0, 0.6];
    expect([...focusWeights(raw, "master", 0, [0, 1])]).toEqual([[0, 1]]);
    expect([...focusWeights(raw, "master", 2, [0, 1])]).toEqual([[1, 1]]); // master silent → loudest
    expect([...focusWeights(raw, "dominant", 0, [0, 1])]).toEqual([[1, 1]]);
    const pair = focusWeights(raw, "pair", null, [1, 3]);
    expect([...pair.keys()]).toEqual([1, 3]);
    expect(pair.get(1)! + pair.get(3)!).toBeCloseTo(1);
    expect(focusWeights(raw, "combined", null, [0, 1]).size).toBe(3);
    expect(focusWeights([0, 0, 0, 0], "combined", null, [0, 1]).size).toBe(0);
  });

  it("continuous fields blend; discrete options switch once; movement hands over (never both patterns)", () => {
    const a = { dimmer: { v: 1, w: 1 }, colour: { v: "#ff0000", w: 1 }, options: { gobo: { v: "Gobo 1", w: 1 } }, params: { pan: { v: 0.1, w: 1 }, zoom: { v: 0, w: 1 } }, fx: [], tracks: ["a"] } as never;
    const b = { dimmer: { v: 0, w: 1 }, colour: { v: "#0000ff", w: 1 }, options: { gobo: { v: "Gobo 2", w: 1 } }, params: { pan: { v: 0.9, w: 1 }, zoom: { v: 1, w: 1 } }, fx: [], tracks: ["b"] } as never;
    const o = { switchAt: 0.5, colour: "blend" as const, movement: "handover" as const, allowMovement: true, brightness: 1, fx: 1 };
    const q = blendLook(a, b, { ...o, w: 0.25 }, "t");
    expect(q.dimmer!.v).toBeCloseTo(0.75);
    expect(q.colour!.v).toBe("#bf0040");
    expect(q.options!.gobo!.v).toBe("Gobo 1");
    expect(q.params!.zoom!.v).toBeCloseTo(0.25);
    expect(q.params!.pan).toEqual({ v: 0.1, w: 0.5 }); // outgoing pattern fading out — the incoming one not yet
    const h = blendLook(a, b, { ...o, w: 0.75 }, "t");
    expect(h.options!.gobo!.v).toBe("Gobo 2");
    expect(h.params!.pan).toEqual({ v: 0.9, w: 0.5 });
    expect(blendLook(a, b, { ...o, w: 0.5 }, "t").params?.pan).toBeUndefined(); // the handover point: neither
    expect(blendLook(a, b, { ...o, w: 0.75, allowMovement: false }, "t").params!.pan!.v).toBe(0.1); // not authorised: holds
    expect(blendLook(a, b, { ...o, w: 0.4, colour: "exchange" }, "t").colour!.v).toBe("#ff0000");
    expect(blendLook(a, b, { ...o, w: 0.6, brightness: 0.6 }, "t").scale).toBe(0.6);
    const over = composeOver(q, { fx: [], tracks: ["acc"], dimmer: { v: 0.2, w: 1 }, scale: 0.5 });
    expect(over.dimmer!.v).toBeCloseTo(0.2);
    expect(over.dimmer!.w).toBe(1);
    expect(over.tracks).toEqual(["t", "acc"]);
  });

  it("13 conservative presets: no blackout dips, curves monotonic 0 → 1", () => {
    expect(BUILT_IN_TRANSITION_PRESETS.map((p) => p.name)).toEqual(["Smooth Colour Blend", "Brightness Crossfade", "Palette Exchange", "Bass Exchange Accent", "Vocal Carryover", "Drum Exchange", "Build and Release", "Breakdown Transition", "Ambient Handover", "Coordinated Drop", "Movement Handover", "Hold Current Look", "Custom Transition"]);
    for (const p of BUILT_IN_TRANSITION_PRESETS) {
      for (let x = 0; x <= 1; x += 0.05) expect(envelope(p.brightness, x)).toBeGreaterThanOrEqual(MIN_TRANSITION_BRIGHTNESS);
      expect(JSON.stringify(p)).not.toMatch(/strobe|laser/i);
      let prev = -1;
      for (let x = 0; x <= 1.0001; x += 0.05) {
        const y = applyCurve(p.curve, x);
        expect(y).toBeGreaterThanOrEqual(prev - 1e-9);
        prev = y;
      }
      expect(applyCurve(p.curve, 0)).toBeCloseTo(0);
      expect(applyCurve(p.curve, 1)).toBeCloseTo(1);
    }
    expect(sanitisePreset({ id: "u", brightness: [{ t: 0.5, v: 0, interp: "linear" }] })!.brightness[0].v).toBe(MIN_TRANSITION_BRIGHTNESS);
  });
});

describe("Auto DJ transition lifecycle (actual Auto DJ state)", () => {
  const at = (progress: number) => ({ outDeck: 0, inDeck: 1, progress, incoming: "lib:in", preparedId: null });

  it("armed → queued → started → progressing → held → resumed (progress continues) → completed", () => {
    enable({ autoDj: { ...DEFAULT_INTEGRATION.autoDj, mode: "intelligent" } });
    auto = { ...auto, status: "ACTIVE", nextSeconds: 90 };
    run(0.05);
    expect(dj.transition().state).toBe("armed");
    auto = { ...auto, nextSeconds: 12 };
    run(0.05);
    expect(dj.transition().state).toBe("queued");
    // A REQUESTED transition doesn't start lighting — only Auto DJ actually transitioning does.
    auto = { ...auto, status: "TRANSITIONING", transition: at(0) };
    run(0.05);
    expect(dj.transition().state).toBe("started");
    auto = { ...auto, transition: at(0.4) };
    run(0.05);
    expect(dj.transition()).toMatchObject({ state: "progressing", progress: 0.4 });
    auto = { ...auto, status: "PAUSED", message: "Automatic transitions paused" };
    run(0.05);
    expect(dj.transition().state).toBe("held");
    // Auto DJ restarts its clock at 0 over the remaining time; lighting carries on from 0.4.
    auto = { ...auto, status: "TRANSITIONING", transition: at(0) };
    run(0.05);
    expect(dj.transition()).toMatchObject({ state: "resumed", progress: 0.4 });
    auto = { ...auto, transition: at(0.5) };
    run(0.05);
    expect(dj.transition().progress).toBeCloseTo(0.7);
    auto = { ...auto, status: "ACTIVE", deck: 1, current: "lib:in", transition: null, nextSeconds: 200 };
    run(0.05);
    expect(dj.transition().state).toBe("completed");
  });

  it("stopping Auto DJ mid-transition cancels its lighting only; a manual takeover is reported; audio untouched", () => {
    enable({ autoDj: { ...DEFAULT_INTEGRATION.autoDj, mode: "intelligent" } });
    auto = { ...auto, status: "TRANSITIONING", transition: at(0.3) };
    run(0.05);
    auto = { ...auto, status: "OFF", transition: null };
    run(0.05);
    expect(dj.transition().state).toBe("cancelled");
    auto = { ...auto, status: "TRANSITIONING", transition: at(0.2) };
    run(0.05);
    auto = { ...auto, status: "PAUSED", message: "Incoming deck changed; check playback before resuming." };
    run(0.05);
    expect(dj.transition().state).toBe("takeover");
    // The integration has no way to send a DJ command: the decks we gave it are untouched.
    expect(decks[0].playing && decks[1].playing).toBe(true);
  });

  it("disabled mode: Auto DJ transitions produce no lighting", () => {
    enable();
    trackShows();
    auto = { ...auto, status: "TRANSITIONING", transition: at(0.5) };
    run(0.1);
    expect(shows.integrationActive()).toBe(false);
  });
});

describe("Track Shows: outgoing and incoming shows blend on the real output path", () => {
  const at = (progress: number) => ({ outDeck: 0, inDeck: 1, progress, incoming: "lib:in", preparedId: null });

  it("red → blue follows the transition; the brightness envelope never blacks out; a manual override wins", () => {
    trackShows();
    enable({ autoDj: { ...DEFAULT_INTEGRATION.autoDj, mode: "trackShows" }, blend: { source: "autodj", curve: "linear" } });
    shows.followDeckShow(shows.preferredFor("lib:out")!.id, 0);
    run(0.05);
    expect(par1()).toMatchObject({ r: 255, b: 0 });
    auto = { ...auto, status: "TRANSITIONING", transition: at(0) };
    run(0.05);
    auto = { ...auto, transition: at(0.25) };
    run(0.05);
    const q = par1();
    expect(q.r).toBeGreaterThan(q.b);
    expect(q.b).toBeGreaterThan(0);
    auto = { ...auto, transition: at(0.75) };
    run(0.05);
    const h = par1();
    expect(h.b).toBeGreaterThan(h.r);
    // Manual override: the performer's colour wins over the integration (applyLook's held()).
    r.lx.selectGroup(front);
    r.lx.setColour("#00ff00");
    run(0.05);
    expect(par1()).toMatchObject({ r: 0, g: 255, b: 0 });
    expect(r.svc.isArmed()).toBe(false);
  });

  it("brightness preset envelope dims through the middle (≥ 35 %), back to full at the end", () => {
    trackShows();
    enable({ autoDj: { ...DEFAULT_INTEGRATION.autoDj, mode: "trackShows", presetId: "brightness-crossfade" }, blend: { source: "autodj", curve: "linear" } });
    shows.followDeckShow(shows.preferredFor("lib:out")!.id, 0);
    auto = { ...auto, status: "TRANSITIONING", transition: at(0) };
    run(0.05);
    auto = { ...auto, transition: at(0.5) };
    run(0.05);
    expect(par1().dim).toBeLessThan(200);
    expect(par1().dim).toBeGreaterThanOrEqual(Math.floor(255 * 0.35));
    auto = { ...auto, transition: at(1) };
    run(0.05);
    expect(par1().dim).toBe(255);
  });

  it("completion hands the transport to the incoming deck's show (seamless: it was already at full weight)", () => {
    trackShows();
    enable({ autoDj: { ...DEFAULT_INTEGRATION.autoDj, mode: "trackShows" }, blend: { source: "autodj", curve: "linear" } });
    shows.followDeckShow(shows.preferredFor("lib:out")!.id, 0);
    auto = { ...auto, status: "TRANSITIONING", transition: at(0.99) };
    run(0.05);
    auto = { ...auto, status: "ACTIVE", deck: 1, current: "lib:in", transition: null, nextSeconds: 120 };
    run(0.05);
    expect(shows.transport.showId).toBe(shows.preferredFor("lib:in")!.id);
    expect(par1()).toMatchObject({ r: 0, b: 255 });
  });

  it("manual mixing, combined focus: two audible decks' shows blend by their audible contribution", () => {
    trackShows();
    enable({ decks: { ...DEFAULT_INTEGRATION.decks, focus: "combined" } });
    shows.followDeckShow(shows.preferredFor("lib:out")!.id, 0);
    decks = [deck("lib:out", true, 1), { ...deck("lib:in", true, 1), assign: "B" }, deck(null, false), deck(null, false)];
    run(0.05);
    const both = par1();
    expect(both.r).toBeGreaterThan(0);
    expect(both.b).toBeGreaterThan(0);
    decks[1] = { ...decks[1], outputGain: 0 }; // fader down: not audible
    run(0.05);
    expect(par1()).toMatchObject({ r: 255, b: 0 });
  });
});

describe("readiness", () => {
  it("ready / partial / none / disabled, with the configured fallback named", () => {
    expect(dj.readiness("lib:out").state).toBe("disabled");
    enable({ autoDj: { ...DEFAULT_INTEGRATION.autoDj, mode: "trackShows" } });
    expect(dj.readiness("lib:out")).toMatchObject({ state: "none" });
    expect(dj.readiness("lib:out").plan).toMatch(/Lighting Director/);
    meta["lib:out"] = { style: null, palette: "warm" };
    expect(dj.readiness("lib:out").state).toBe("partial");
    trackShows();
    expect(dj.readiness("lib:out").state).toBe("ready");
    dj.setAutoDj({ mode: "trackPreferences" });
    expect(dj.readiness("lib:in").state).toBe("partial");
  });
});

describe("DJ performance triggers", () => {
  const trig = (over: Partial<LightingTrigger>): Partial<LightingTrigger> => ({ name: "T", enabled: true, event: "hotcue", deck: null, trackRef: null, setId: null, cue: null, stem: null, section: null, groupId: front, action: "look", value: "#00ff00", intensity: 1, quantiseBeats: 0, durationBeats: 4, fadeInMs: 120, fadeOutMs: 120, cooldownMs: 1000, priority: 50, minConfidence: 0.6, release: "release", ...over });

  it("hot cue JUMP fires (an empty slot being set does not); a rejected command on an empty deck never fires", () => {
    enable({ triggersEnabled: true });
    dj.saveTrigger(trig({ id: "cue", cue: 0 }));
    run(0.05); // snapshot
    dj.onCommand({ action: "deck1.hotcue.2", value: 1, source: "midi" }); // slot 2 was empty: setting a cue
    expect(dj.triggers.active()).toHaveLength(0);
    dj.onCommand({ action: "deck1.hotcue.1", value: 1, source: "midi" });
    expect(dj.triggers.active()).toHaveLength(1);
    run(0.3);
    expect(par1()).toMatchObject({ r: 0, g: 255, b: 0 });
    decks[2] = deck(null, false);
    dj.saveTrigger(trig({ id: "any", event: "beatjump" }));
    dj.onCommand({ action: "deck3.beatjump.forward", value: 1, source: "midi" });
    expect(dj.triggers.recent().some((h) => h.triggerId === "any")).toBe(false);
    run(3); // 4 beats @ 120 → 2 s, then release
    expect(dj.triggers.active()).toHaveLength(0);
  });

  it("loops are momentary (released by loop exit); cooldown stops repeated firing; history is kept", () => {
    enable({ triggersEnabled: true });
    dj.saveTrigger(trig({ id: "loop", event: "loop.on", durationBeats: 0, cooldownMs: 2000 }));
    run(0.05);
    decks[0] = { ...decks[0], loop: true };
    run(0.5);
    expect(dj.triggers.active()).toHaveLength(1);
    expect(par1().g).toBe(255);
    decks[0] = { ...decks[0], loop: false };
    run(0.5);
    expect(dj.triggers.active()).toHaveLength(0);
    decks[0] = { ...decks[0], loop: true };
    run(0.05);
    expect(dj.triggers.recent()[0]).toMatchObject({ triggerId: "loop", result: "cooldown" });
  });

  it("stem mute / restore from genuine stem state; swaps only from COMPLETED scheduler actions", () => {
    enable({ triggersEnabled: true });
    dj.saveTrigger(trig({ id: "bass", event: "stem.mute", stem: 2, durationBeats: 0 }));
    dj.saveTrigger(trig({ id: "swap", event: "stem.swap" }));
    run(0.05);
    decks[0] = { ...decks[0], stemsMuted: [false, false, true, false] };
    run(0.05);
    expect(dj.triggers.active().map((a) => a.trigger.id)).toEqual(["bass"]);
    decks[0] = { ...decks[0], stemsMuted: [false, false, false, false] };
    run(0.5);
    expect(dj.triggers.active()).toHaveLength(0);
    dj.onScheduled({ type: "stem.swap", status: "rejected", decks: [0] });
    dj.onScheduled({ type: "stem.swap", status: "cancelled", decks: [0] });
    expect(dj.triggers.active()).toHaveLength(0);
    dj.onScheduled({ type: "stem.swap", status: "completed", decks: [0] });
    expect(dj.triggers.active()).toHaveLength(1);
  });

  it("bounded: re-firing restarts (no stacking), at most 12 accents; recursion refused", () => {
    const cfg = { ...sanitiseIntegration({ enabled: true, triggersEnabled: true }), triggers: Array.from({ length: 20 }, (_, i) => ({ ...(trig({ id: `t${i}`, event: "sampler", cooldownMs: 250 }) as LightingTrigger) })) };
    let now = 0;
    const eng: TriggerEngine = new TriggerEngine({
      now: () => now,
      config: () => cfg,
    });
    eng.handle({ event: "sampler", deck: null, ref: null });
    expect(eng.active().length).toBe(12);
    now = 300;
    eng.handle({ event: "sampler", deck: null, ref: null });
    expect(eng.active().length).toBe(12);
    // Re-entry from inside a handler is refused.
    const re = new TriggerEngine({ now: () => now, config: () => ({ ...cfg, triggers: [trig({ id: "x", event: "sampler", cooldownMs: 250 }) as LightingTrigger] }) });
    (re as unknown as { depth: number }).depth = 1;
    expect(re.handle({ event: "sampler", deck: null, ref: null })).toEqual([]);
    expect(re.recent()[0].result).toBe("suppressed");
  });

  it("section triggers respect the minimum confidence; triggers off → nothing", () => {
    const cfg = { ...sanitiseIntegration({ enabled: true, triggersEnabled: true }), triggers: [trig({ id: "drop", event: "section", section: "drop", minConfidence: 0.7 }) as LightingTrigger] };
    const eng = new TriggerEngine({ now: () => 0, config: () => cfg });
    expect(eng.handle({ event: "section", deck: 0, ref: null, section: "drop", confidence: 0.5 })).toEqual([]);
    expect(eng.handle({ event: "section", deck: 0, ref: null, section: "drop", confidence: 0.9 })).toHaveLength(1);
    const off = new TriggerEngine({ now: () => 0, config: () => ({ ...cfg, triggersEnabled: false }) });
    expect(off.handle({ event: "section", deck: 0, ref: null, section: "drop", confidence: 1 })).toEqual([]);
  });

  it("no flashing from rapid beat rolls: attack / release never shorter than 120 ms", () => {
    const cfg = { ...sanitiseIntegration({ enabled: true, triggersEnabled: true, triggers: [{ ...trig({ id: "roll", event: "roll.on", durationBeats: 0 }), fadeInMs: 1, fadeOutMs: 1 }] }) };
    let now = 0;
    const eng = new TriggerEngine({ now: () => now, config: () => cfg });
    eng.handle({ event: "roll.on", deck: 0, ref: null });
    now = 30;
    expect(eng.levels(now)[0].k).toBeLessThanOrEqual(0.3);
    eng.handle({ event: "roll.off", deck: 0, ref: null });
    now = 60;
    const k = eng.levels(now)[0]?.k ?? 0;
    expect(k).toBeGreaterThan(0); // still fading — no instant on/off
  });
});

describe("failure isolation", () => {
  it("a throwing port is caught and counted — the lighting tick and its callers carry on", () => {
    enable({ triggersEnabled: true });
    const bad = new DjLightingIntegration({ host: r.svc, lx: r.lx, shows, now: () => r.h.timers.now(), ports: { decks: () => { throw new Error("boom"); }, crossfader: () => 0, masterDeck: () => 0, autoDj: () => auto, trackLighting: () => null } });
    expect(() => run(0.1)).not.toThrow();
    expect(() => bad.onCommand({ action: "deck1.hotcue.1", value: 1, source: "midi" })).not.toThrow();
    expect(bad.health().errors).toBeGreaterThan(0);
  });
});

describe("Transition Lab lighting (same timeline, rehearsed in the preview only)", () => {
  const rebuild = (lab: () => { outDeck: number; inDeck: number; progress: number; lighting: import("../src/lighting/integration/types").TransitionLighting | null } | null) => {
    dj.dispose();
    dj = new DjLightingIntegration({ host: r.svc, lx: r.lx, shows, now: () => r.h.timers.now(), ports: { decks: () => decks, crossfader: () => cross, masterDeck: () => auto.deck, autoDj: () => auto, trackLighting: (ref) => meta[ref] ?? null, labPreview: lab } });
  };

  it("the Lab preview's progress drives the lighting in the lighting PREVIEW; the live output is untouched", () => {
    trackShows();
    let progress = 0.9;
    rebuild(() => ({ outDeck: 0, inDeck: 1, progress, lighting: { enabled: true, presetId: "smooth-colour", lanes: [], groups: [], endBehaviour: "incoming" } }));
    dj.update({ enabled: true });
    shows.followDeckShow(shows.preferredFor("lib:out")!.id, 0);
    r.lx.setPreview(true);
    run(0.05);
    expect(par1()).toMatchObject({ r: 255, b: 0 }); // live: the outgoing show only
    expect(dj.labPreviewActive()).toBe(true);
    const pv = r.lx.resolvedLook("par1", "preview")!;
    expect(pv.colour!.b).toBeGreaterThan(pv.colour!.r); // preview: 90 % into the blend → mostly blue
    progress = 0.1;
    run(0.05);
    const pv2 = r.lx.resolvedLook("par1", "preview")!;
    expect(pv2.colour!.r).toBeGreaterThan(pv2.colour!.b);
  });

  it("saved lanes: a group intensity lane and a scene lane (discrete: switches once) play with Auto DJ", () => {
    trackShows();
    const scene = r.lx.saveScene({ id: "sc1", name: "Green", slot: 1, kind: "partial", category: "Custom", looks: { par1: { dimmer: 1, colour: { r: 0, g: 1, b: 0 } } }, effects: [], createdAt: 0, updatedAt: 0 } as never);
    expect(scene).toBeNull();
    const lighting = sanitiseTransitionLighting({ enabled: true, presetId: "custom", groups: [], lanes: [{ id: "g", param: "groupIntensity", groupId: front, keyframes: [{ t: 0, v: 1, interp: "linear" }, { t: 1, v: 0.2, interp: "linear" }] }, { id: "s", param: "scene", keyframes: [{ t: 0.8, v: "sc1" }] }] })!;
    rebuild(() => null);
    (dj as unknown as { o: { ports: { transitionLighting: (id: string) => unknown } } }).o.ports.transitionLighting = () => lighting;
    dj.update({ enabled: true, autoDj: { ...DEFAULT_INTEGRATION.autoDj, mode: "trackShows" }, blend: { source: "autodj", curve: "linear" } });
    shows.followDeckShow(shows.preferredFor("lib:out")!.id, 0);
    auto = { ...auto, status: "TRANSITIONING", transition: { outDeck: 0, inDeck: 1, progress: 0, incoming: "lib:in", preparedId: "t1" } };
    run(0.05);
    expect(dj.transition().lighting).not.toBeNull();
    auto = { ...auto, transition: { ...auto.transition!, progress: 0.5 } };
    run(0.05);
    expect(par1().dim).toBeLessThan(200); // group intensity lane at 60 %
    expect(par1().g).toBe(0); // scene not yet
    auto = { ...auto, transition: { ...auto.transition!, progress: 0.85 } };
    run(0.05);
    expect(par1().g).toBe(255); // switched to the scene at 80 %
  });
});
