/**
 * Phase L5E: output latency compensation (advance only known-ahead content), the calibration test pulse, and the
 * §47 safety requirements for the DJ ↔ lighting integration. The fake bridge is never armed by L5 code.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { createLightingRig, type LightingRig } from "./helpers/lightingHarness";
import { timingAt } from "./helpers/musicPorts";
import { ShowStudio } from "../src/lighting/show/ShowStudio";
import { DjLightingIntegration, type AutoDjSnapshot, type DjDeckSnapshot } from "../src/lighting/integration/DjLightingIntegration";
import { advanceBeat, advanceProgress, compensation } from "../src/lighting/integration/latency";
import { DEFAULT_INTEGRATION, TRIGGER_MIN_COOLDOWN_MS } from "../src/lighting/integration/types";
import type { DeckTiming } from "../src/core/engine/timing";
import { CombinedRecorder } from "../src/lighting/integration/CombinedRecorder";

const LAT = { artnet: 30, sacn: 10, usb: 0, universes: {} as Record<string, number> };

describe("latency compensation (pure)", () => {
  it("uses the largest offset among OUTPUTTING universes and reports the spread", () => {
    expect(compensation(LAT, [{ universe: 1, output: "none" }]).ms).toBe(0);
    const c = compensation({ ...LAT, universes: { "2": 5 } }, [
      { universe: 1, output: "artnet" },
      { universe: 2, output: "sacn" },
    ]);
    expect(c.ms).toBe(30);
    expect(c.perUniverse.map((u) => u.ms)).toEqual([30, 15]);
    expect(c.spreadMs).toBe(15);
    expect(c.warning).toBeNull(); // within one frame
    expect(compensation({ ...LAT, artnet: 200 }, [{ universe: 1, output: "artnet" }, { universe: 2, output: "usb-pro" }]).warning).toMatch(/early/);
    expect(compensation({ ...LAT, artnet: 999 }, [{ universe: 1, output: "artnet" }]).ms).toBe(250); // capped
  });

  it("advances only while playing; transition progress clamps", () => {
    expect(advanceBeat(10, 120, 500, true)).toBeCloseTo(11);
    expect(advanceBeat(10, 120, 500, false)).toBe(10);
    expect(advanceProgress(0.5, 10, 1000)).toBeCloseTo(0.6);
    expect(advanceProgress(0.99, 10, 1000)).toBe(1);
    expect(advanceProgress(0.5, null, 1000)).toBe(0.5);
  });
});

describe("integration with compensation and safety", () => {
  let r: LightingRig;
  let shows: ShowStudio;
  let dj: DjLightingIntegration;
  let snap: AutoDjSnapshot;
  let decks: DjDeckSnapshot[];
  let timing: (DeckTiming | null)[];
  let boundary: number | null;
  let throwing = false;
  const deck = (ref: string | null): DjDeckSnapshot => ({ ready: !!ref, playing: !!ref, ref, title: ref, outputGain: 1, assign: "A", hotcues: [1, 2, null, null, null, null, null, null], loop: false, roll: null, slipping: false, stemsMuted: [false, false, false, false] });
  const run = (s: number) => {
    for (let i = 0; i < Math.round(s * 40); i++) {
      r.h.timers.advance(25);
      r.tick();
    }
  };
  const dimmer = () => r.out(40); // the 1-channel dimmer fixture

  beforeEach(async () => {
    r = await createLightingRig();
    snap = { status: "ACTIVE", deck: 0, current: "a", next: "b", transition: null, nextSeconds: 60, message: "" };
    decks = [deck("a"), deck("b")];
    timing = [timingAt(0, 40, 120), timingAt(1, 0, 120)];
    boundary = 400;
    throwing = false;
    shows = new ShowStudio({ lx: r.lx, host: r.svc, scheduler: r.h.scheduler, now: () => r.h.timers.now(), ports: { deckTiming: (i) => timing[i] ?? null, deckTrack: (i) => ({ ref: decks[i]?.ref ?? null, title: null }), masterDeck: () => 0, deckCount: () => 2 } });
    dj = new DjLightingIntegration({
      host: r.svc,
      lx: r.lx,
      shows,
      now: () => r.h.timers.now(),
      ports: {
        decks: () => {
          if (throwing) throw new Error("port exploded");
          return decks;
        },
        crossfader: () => 0,
        masterDeck: () => 0,
        autoDj: () => snap,
        trackLighting: () => null,
        msToBoundary: () => boundary,
        msPerBeat: () => 500,
      },
    });
  });

  it("the configured delay reaches ShowStudio (deck-followed shows) and follows universe output changes", () => {
    expect(shows.lookahead()).toBe(0);
    dj.setLatency({ artnet: 40 });
    expect(dj.compensation().ms).toBe(40); // the rig's universe 1 outputs Art-Net
    expect(shows.lookahead()).toBe(40);
    r.svc.setIo(1, { output: "none" });
    expect(dj.compensation().ms).toBe(0);
    expect(shows.lookahead()).toBe(0);
    expect(r.svc.isArmed()).toBe(false);
  });

  it("quantised trigger starts are advanced (never before now); immediate triggers are not", () => {
    dj.setLatency({ artnet: 100 });
    dj.update({ enabled: true, triggersEnabled: true });
    dj.saveTrigger({ name: "Q", event: "hotcue", action: "dim", intensity: 0.5, enabled: true, quantiseBeats: 1, durationBeats: 4 });
    run(0.05); // the first frame records the decks' hot cues (a jump needs an existing cue)
    dj.onCommand({ action: "deck1.hotcue.1", value: 1, source: "midi" });
    const firedAt = dj.triggers.recent()[0].at;
    expect(dj.triggers.active().at(-1)!.startAt).toBe(firedAt + 400 - 100);
    boundary = 50; // boundary nearer than the compensation: starts now, not in the past
    r.h.timers.advance(1100); // past the trigger's (default 1 s) cooldown
    dj.onCommand({ action: "deck1.hotcue.2", value: 1, source: "midi" });
    expect(dj.triggers.active().at(-1)!.startAt).toBe(dj.triggers.recent()[0].at);
  });

  it("test pulse: bar-locked, slow (≤ 1 per bar), never arms; needs a master grid", () => {
    boundary = null;
    expect(dj.startTestSequence(null)).toMatch(/needs a playing master deck/);
    let left = 2000; // ms to the next bar (bar = 2000 ms at 120 BPM)
    dj = new DjLightingIntegration({ host: r.svc, lx: r.lx, shows, now: () => r.h.timers.now(), ports: { decks: () => decks, crossfader: () => 0, masterDeck: () => 0, autoDj: () => snap, trackLighting: () => null, msToBoundary: () => left, msPerBeat: () => 500 } });
    dj.startTestSequence(null, 4);
    const levels: number[] = [];
    for (let i = 0; i < 4 * 80; i++) {
      r.h.timers.advance(25);
      left = left <= 25 ? 2000 : left - 25;
      r.tick();
      levels.push(dimmer());
    }
    const rises = levels.filter((v, i) => i > 0 && v > 0 && levels[i - 1] === 0).length;
    expect(rises).toBeGreaterThanOrEqual(3);
    expect(rises).toBeLessThanOrEqual(5); // one pulse per bar over ~4 bars
    expect(dj.testState().running).toBe(false); // finished on its own
    expect(r.svc.isArmed()).toBe(false);
  });

  it("blackout holds through an Auto DJ transition, set-show playback and DJ triggers; audio state untouched", () => {
    dj.update({ enabled: true, triggersEnabled: true, autoDj: { ...DEFAULT_INTEGRATION.autoDj, mode: "hybrid" } });
    dj.saveTrigger({ name: "Bright", event: "hotcue", action: "dim", intensity: 1, enabled: true, durationBeats: 4 });
    r.h.bus.send("lighting.blackout");
    expect(r.lx.isBlackout()).toBe(true);
    const s = shows.createShow({ name: "Set show" }, 0)!;
    shows.load(s.id);
    shows.play(s.id);
    snap = { ...snap, status: "TRANSITIONING", transition: { outDeck: 0, inDeck: 1, progress: 0.4, incoming: "b", preparedId: null, seconds: 16 } };
    run(0.2);
    dj.onCommand({ action: "deck1.hotcue.1", value: 1, source: "midi" });
    run(0.5);
    expect(r.lx.isBlackout()).toBe(true);
    for (let ch = 1; ch <= 60; ch++) if (ch < 50) expect(r.out(ch)).toBe(0);
    expect(r.svc.isArmed()).toBe(false);
  });

  it("combined contributions never exceed the maximum output", () => {
    r.svc.setSafety({ maxOutput: 0.5 });
    dj.update({ enabled: true, triggersEnabled: true });
    dj.saveTrigger({ name: "Full", event: "hotcue", action: "dim", intensity: 1, enabled: true, durationBeats: 8, fadeInMs: 120 });
    run(0.05);
    dj.onCommand({ action: "deck1.hotcue.1", value: 1, source: "midi" });
    run(0.5);
    expect(dimmer()).toBeGreaterThan(0);
    expect(dimmer()).toBeLessThanOrEqual(Math.ceil(255 * 0.5));
  });

  it("rapid hot cue hammering is rate-limited by the trigger cooldown (no flashing bypass)", () => {
    dj.update({ enabled: true, triggersEnabled: true });
    dj.saveTrigger({ name: "Hit", event: "hotcue", action: "dim", intensity: 1, enabled: true, durationBeats: 1, cooldownMs: 0 });
    run(0.05);
    for (let i = 0; i < 40; i++) {
      dj.onCommand({ action: "deck1.hotcue.1", value: 1, source: "midi" });
      r.h.timers.advance(25);
      r.tick();
    }
    const fired = dj.triggers.recent().filter((h) => h.result === "fired").length;
    expect(fired).toBeLessThanOrEqual(Math.ceil((40 * 25) / TRIGGER_MIN_COOLDOWN_MS) + 1);
  });

  it("a failing integration never interrupts DJ audio or the lighting tick", () => {
    dj.update({ enabled: true, triggersEnabled: true });
    r.h.bus.send("deck1.play");
    throwing = true;
    expect(() => run(0.3)).not.toThrow();
    expect(dj.health().errors).toBeGreaterThan(0);
    expect(r.h.engine.getState().decks[0].playing).toBe(true);
  });

  it("controller reconnection / config reload never activates output; recording and rehearsal never arm", async () => {
    const rec = new CombinedRecorder({ dj, shows, now: () => r.h.timers.now(), every: () => () => undefined });
    dj.setRehearsal(true);
    rec.start();
    run(0.2);
    rec.stop();
    // A config reload (as on reconnect / restart) re-reads the integration but never arms.
    (r.svc as unknown as { emit(e: string, v: unknown): void }).emit("config", undefined);
    expect(r.svc.isArmed()).toBe(false);
    expect(dj.config().enabled).toBe(false); // off by default and never switched on by these
  });
});
