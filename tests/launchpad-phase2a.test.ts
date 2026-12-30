/**
 * Launchpad Phase 2A: DJ Performance v2 (beat jumps, effects), Four Deck Performance, Beat Roll Performance,
 * factory-profile migration and the new LED states — through the same input() the hardware and the
 * Virtual Launchpad use, against the real DJEngine.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { createHarness, MemoryStorage, type Harness } from "./helpers/launchpadHarness";
import { padId, sideId, topId, TOP } from "../src/controllers/launchpad/surface";
import { FACTORY_VERSIONS, JUMP_ROW, PROFILE_IDS, factoryProfile, migrateProfile } from "../src/controllers/launchpad/profiles";
import { SEMANTIC } from "../src/controllers/launchpad/registry";
import { EFFECT_COLOURS } from "../src/controllers/launchpad/performanceActions";
import type { BeatGrid } from "../src/core/engine/DJEngine";

let h: Harness;
const deck = (i: number) => h.engine.getState().decks[i];
const press = (id: string, source: "hardware" | "virtual" = "hardware") => h.lp.input(id, true, source);
const release = (id: string, source: "hardware" | "virtual" = "hardware") => h.lp.input(id, false, source);
const tap = (id: string, source: "hardware" | "virtual" = "hardware") => {
  press(id, source);
  release(id, source);
};
const led = (id: string) => {
  h.frame();
  return h.lp.getFrame()[id];
};
const MIXER = topId(TOP.mixer);
const withModifier = (fn: () => void) => {
  press(MIXER);
  fn();
  release(MIXER);
};
const grid = (bpm = 120): BeatGrid => ({ bpm, firstBeat: 0, confidence: 2, source: "analysis" });

beforeEach(async () => {
  h = await createHarness({ loadDecks: 4 });
  for (let i = 0; i < 4; i++) h.engine.setBeatGrid(i, grid());
});

describe("DJ Performance v2", () => {
  it("rows 5–6 are beat jumps −16 … +16 for decks A and B", () => {
    expect(JUMP_ROW).toEqual([-16, -8, -4, -1, 1, 4, 8, 16]);
    for (let c = 0; c < 8; c++) {
      expect(h.lp.assignmentFor(padId(4, c))).toMatchObject({ action: "deck.beatjump", params: { deck: 0, beats: JUMP_ROW[c] } });
      expect(h.lp.assignmentFor(padId(5, c))).toMatchObject({ action: "deck.beatjump", params: { deck: 1, beats: JUMP_ROW[c] } });
    }
    h.audio.positions[0] = 20;
    tap(padId(4, 5)); // +4
    expect(h.audio.positions[0]).toBeCloseTo(22);
    tap(padId(4, 0)); // −16
    expect(h.audio.positions[0]).toBeCloseTo(14);
    h.audio.positions[1] = 20;
    tap(padId(5, 7)); // B +16
    expect(h.audio.positions[1]).toBeCloseTo(28);
  });

  it("beat jump pads show amber when the grid is only estimated", () => {
    expect(led(padId(4, 5)).colour).not.toBe("#000000");
    const reliable = led(padId(4, 5)).colour;
    h.engine.setBeatGrid(0, { ...grid(), confidence: 0.3 });
    const estimated = led(padId(4, 5)).colour;
    expect(estimated).not.toBe(reliable);
    expect(h.lp.describe(padId(4, 5)).tooltip).toMatch(/Amber/);
  });

  it("rows 7–8 hold effects on (release off); Mixer + pad latches; the last pad turns all off", () => {
    expect(h.lp.assignmentFor(padId(6, 0))).toMatchObject({ action: "deck.fx", params: { deck: 0, effect: "echo", mode: "hold" } });
    expect(h.lp.assignmentFor(padId(7, 7))).toMatchObject({ action: "deck.fx.off", params: { deck: 1 } });
    press(padId(6, 0));
    expect(h.engine.deckFxActive(0, "echo")).toBe(true);
    expect(led(padId(6, 0)).colour).toBe(EFFECT_COLOURS.echo);
    release(padId(6, 0));
    expect(h.engine.deckFxActive(0, "echo")).toBe(false);
    withModifier(() => tap(padId(7, 4))); // B gate, latched
    expect(h.engine.deckFxActive(1, "gate")).toBe(true);
    tap(padId(7, 7)); // B FX off
    expect(h.engine.deckFxActive(1, "gate")).toBe(false);
  });

  it("an effect switched on elsewhere (FX bar / DDJ-SB) lights the pad", () => {
    h.bus.send("fx.unit1.slot2.toggle"); // reverb on FX1, routed to deck A
    expect(led(padId(6, 1)).colour).toBe(EFFECT_COLOURS.reverb);
  });

  it("keeps bank 2 for decks C/D", () => {
    tap(topId(TOP.down));
    expect(h.lp.assignmentFor(padId(4, 0))).toMatchObject({ params: { deck: 2 } });
    expect(h.lp.assignmentFor(padId(7, 0))).toMatchObject({ action: "deck.fx", params: { deck: 3 } });
  });
});

describe("Four Deck Performance", () => {
  beforeEach(() => {
    h.workspace.setDeckMode(4);
    h.lp.selectProfile(PROFILE_IDS.fourDeck);
  });

  it("maps all 32 hot cues and four loop rows with no banks", () => {
    const p = h.lp.activeProfile();
    expect(p.banks).toHaveLength(1);
    for (let d = 0; d < 4; d++) {
      for (let c = 0; c < 8; c++) {
        expect(h.lp.assignmentFor(padId(d * 2, c))).toMatchObject({ action: "deck.hotcue", params: { deck: d, slot: c + 1 } });
        expect(h.lp.assignmentFor(padId(d * 2 + 1, c))).toMatchObject({ action: "deck.beatloop", params: { deck: d } });
      }
    }
  });

  it("all 32 hot cues work at once and light in each deck's state", () => {
    for (let d = 0; d < 4; d++) for (let c = 0; c < 8; c++) {
      h.audio.positions[d] = 10 + c;
      tap(padId(d * 2, c));
    }
    for (let d = 0; d < 4; d++) expect(deck(d).hotcues).toEqual([10, 11, 12, 13, 14, 15, 16, 17]);
    expect(led(padId(6, 7)).colour).not.toBe("#000000");
  });

  it("loops are independent per deck; Mixer + loop pad holds a roll", () => {
    tap(padId(1, 3)); // A 1 beat
    tap(padId(5, 5)); // C 4 beats
    expect(deck(0).loop).toMatchObject({ beats: 1, active: true });
    expect(deck(2).loop).toMatchObject({ beats: 4, active: true });
    expect(deck(1).loop).toBeNull();
    expect(led(padId(5, 5)).colour).toBe(SEMANTIC.playing);
    press(MIXER);
    press(padId(3, 2)); // B: roll ½
    expect(deck(1).roll).toBe(0.5);
    release(padId(3, 2));
    release(MIXER);
    expect(deck(1).roll).toBeNull();
  });

  it("side buttons: play and sync per deck; Mixer + play = cue, Mixer + sync = slip", () => {
    tap(sideId(4)); // C play
    expect(deck(2).playing).toBe(true);
    tap(sideId(7)); // D sync
    expect(deck(3).sync).toBe(true);
    withModifier(() => tap(sideId(1))); // A slip
    expect(deck(0).slip).toBe(true);
  });

  it("in 2 DECK mode decks C/D are dark, explained and never triggered", () => {
    h.workspace.setDeckMode(2);
    h.audio.positions[2] = 5;
    tap(padId(4, 0));
    tap(sideId(4));
    expect(deck(2).hotcues[0]).toBeNull();
    expect(deck(2).playing).toBe(false);
    expect(led(padId(4, 0)).colour).toBe("#000000");
    expect(h.lp.describe(padId(4, 0)).unavailable).toMatch(/hidden in 2 DECK mode/);
    expect(led(padId(0, 0)).colour).not.toBe("#000000"); // A still fine
  });

  it("switching to it never touches playback", () => {
    h.lp.selectProfile(PROFILE_IDS.dj);
    tap(sideId(0));
    const calls = h.audio.calls.length;
    h.lp.selectProfile(PROFILE_IDS.fourDeck);
    expect(h.audio.calls.length).toBe(calls);
    expect(deck(0).playing).toBe(true);
  });
});

describe("Beat Roll Performance", () => {
  beforeEach(() => {
    h.workspace.setDeckMode(4);
    h.lp.selectProfile(PROFILE_IDS.beatRoll);
    h.bus.send("deck1.play");
  });

  it("rows alternate rolls and jumps for decks A–D; side = slip and exit per deck", () => {
    expect(h.lp.assignmentFor(padId(0, 0))).toMatchObject({ action: "deck.roll", params: { deck: 0, beats: 0.125 } });
    expect(h.lp.assignmentFor(padId(1, 7))).toMatchObject({ action: "deck.beatjump", params: { deck: 0, beats: 16 } });
    expect(h.lp.assignmentFor(padId(6, 7))).toMatchObject({ action: "deck.roll", params: { deck: 3, beats: 16 } });
    expect(h.lp.assignmentFor(sideId(0))).toMatchObject({ action: "deck.slip", params: { deck: 0 } });
    expect(h.lp.assignmentFor(sideId(7))).toMatchObject({ action: "deck.performance.exit", params: { deck: 3 } });
  });

  it("press and hold rolls, the active pad lights, release resumes", () => {
    press(padId(0, 3)); // 1 beat
    expect(deck(0).roll).toBe(1);
    expect(led(padId(0, 3)).colour).toBe(SEMANTIC.playing);
    expect(led(padId(0, 4)).colour).not.toBe(SEMANTIC.playing);
    release(padId(0, 3));
    expect(deck(0).roll).toBeNull();
    expect(deck(0).slipping).toBe(false);
    expect(led(padId(0, 3)).colour).not.toBe(SEMANTIC.playing);
  });

  it("rapid switching between held roll pads", () => {
    press(padId(0, 5)); // 4
    press(padId(0, 2)); // 1/2
    expect(deck(0).roll).toBe(0.5);
    release(padId(0, 5));
    expect(deck(0).roll).toBe(0.5);
    release(padId(0, 2));
    expect(deck(0).roll).toBeNull();
  });

  it("a hardware disconnect mid-roll ends the roll — never stuck", () => {
    press(padId(0, 4));
    expect(deck(0).roll).toBe(2);
    h.lp.releaseAll("hardware");
    expect(deck(0).roll).toBeNull();
    expect(deck(0).slipping).toBe(false);
  });

  it("a profile switch mid-roll keeps it until the pad is released", () => {
    press(padId(0, 4));
    h.lp.selectProfile(PROFILE_IDS.dj);
    expect(deck(0).roll).toBe(2);
    release(padId(0, 4));
    expect(deck(0).roll).toBeNull();
  });

  it("slip LED: dim off, lit on, pulsing while slipping; exit ends everything", () => {
    const off = led(sideId(0));
    tap(sideId(0));
    expect(deck(0).slip).toBe(true);
    const on = led(sideId(0));
    expect(on.colour).not.toBe(off.colour);
    h.bus.send("deck1.beatloop.4");
    expect(led(sideId(0))).toEqual({ colour: SEMANTIC.playing, mode: "pulse" });
    expect(led(sideId(1)).colour).toBe(SEMANTIC.warning); // exit lit: something to exit
    tap(sideId(1));
    expect(deck(0).slipping).toBe(false);
    expect(deck(0).loop?.active).toBe(false);
  });

  it("Mixer + roll pad starts a normal (latched) loop", () => {
    withModifier(() => tap(padId(2, 6))); // B, 8 beats
    expect(deck(1).loop).toMatchObject({ beats: 8, active: true });
    expect(deck(1).roll).toBeNull();
  });
});

describe("temporary effects and holds are released safely", () => {
  it("a held effect turns off on hardware disconnect and after a profile switch", () => {
    press(padId(6, 2)); // A filter, hold
    expect(h.engine.deckFxActive(0, "filter")).toBe(true);
    h.lp.releaseAll("hardware");
    expect(h.engine.deckFxActive(0, "filter")).toBe(false);
    press(padId(6, 3)); // A roll FX
    h.lp.selectProfile(PROFILE_IDS.sampler);
    expect(h.engine.deckFxActive(0, "roll")).toBe(true);
    release(padId(6, 3));
    expect(h.engine.deckFxActive(0, "roll")).toBe(false);
  });

  it("virtual and hardware presses do the same thing", () => {
    h.audio.positions[0] = 20;
    tap(padId(4, 6), "virtual");
    const v = h.audio.positions[0];
    h.audio.positions[0] = 20;
    tap(padId(4, 6), "hardware");
    expect(h.audio.positions[0]).toBe(v);
  });
});

describe("Auto DJ ownership", () => {
  it("pads explain and dim when Auto DJ owns the deck's timing", () => {
    h.engine.setPerformanceGuard((d) => (d < 2 ? "Auto DJ is mid-transition on decks A and B" : null));
    h.audio.positions[0] = 20;
    tap(padId(4, 5));
    expect(h.audio.positions[0]).toBe(20);
    expect(h.lp.describe(padId(4, 5)).unavailable).toMatch(/Auto DJ/);
    expect(led(padId(4, 5)).colour).not.toBe("#000000");
    h.engine.setPerformanceGuard(null);
    tap(padId(4, 5));
    expect(h.audio.positions[0]).toBeCloseTo(22);
  });
});

describe("factory profile migration", () => {
  it("moves an edited v1 DJ Performance to v2, keeping the user's own pads", async () => {
    const v1 = factoryProfile(PROFILE_IDS.dj, 1)!;
    expect(v1.banks[0].pads[32]).toMatchObject({ action: "reserved" });
    delete (v1 as { factoryVersion?: number }).factoryVersion;
    v1.banks[0].pads[0] = { action: "app.command", params: { command: "deck1.keylock" } }; // user edit (row 1)
    v1.banks[0].pads[33] = { action: "deck.hotcue", params: { deck: 0, slot: 5 } }; // user edit in an old reserved row
    const custom = { ...structuredClone(factoryProfile(PROFILE_IDS.dj, 1)!), id: "my-set", name: "My Set" };
    const storage = new MemoryStorage();
    storage.data = { version: 1, profiles: [v1, custom] };
    const again = await createHarness({ storage });
    const dj = again.lp.getProfiles().find((p) => p.id === PROFILE_IDS.dj)!;
    expect(dj.factoryVersion).toBe(FACTORY_VERSIONS[PROFILE_IDS.dj]);
    expect(dj.banks[0].pads[0]).toMatchObject({ action: "app.command" });
    expect(dj.banks[0].pads[33]).toMatchObject({ action: "deck.hotcue", params: { slot: 5 } });
    expect(dj.banks[0].pads[32]).toMatchObject({ action: "deck.beatjump", params: { beats: -16 } });
    expect(dj.banks[0].pads[48]).toMatchObject({ action: "deck.fx" });
    expect(dj.banks[0].rows?.[4]).toMatch(/beat jump/);
    // Custom profiles are the user's own: untouched (Restore defaults brings the new layout).
    const mine = again.lp.getProfiles().find((p) => p.id === "my-set")!;
    expect(mine.banks[0].pads[32]).toMatchObject({ action: "reserved" });
    again.lp.restoreProfileDefaults("my-set");
    expect(again.lp.getProfiles().find((p) => p.id === "my-set")!.banks[0].pads[32]).toMatchObject({ action: "deck.beatjump" });
    // The migration was saved once.
    expect((storage.data as { profiles: { factoryVersion?: number }[] }).profiles[0].factoryVersion).toBe(2);
  });

  it("is a no-op for current profiles", () => {
    const p = factoryProfile(PROFILE_IDS.dj)!;
    expect(migrateProfile(p)).toBe(p);
  });

  it("every factory profile validates and the selector lists them in order", () => {
    expect(h.lp.getProfiles().map((p) => p.id)).toEqual([PROFILE_IDS.dj, PROFILE_IDS.sampler, PROFILE_IDS.fourDeck, PROFILE_IDS.beatRoll, PROFILE_IDS.stems, PROFILE_IDS.stemSwap, PROFILE_IDS.stemMixer, PROFILE_IDS.stemFx, PROFILE_IDS.channelMixer, PROFILE_IDS.eqMixer, PROFILE_IDS.filterPan, PROFILE_IDS.fxMixer, PROFILE_IDS.liveFx, PROFILE_IDS.performanceMixer, PROFILE_IDS.meterBridge, PROFILE_IDS.diagnostics, PROFILE_IDS.lightingDiagnostics, PROFILE_IDS.lightingPerformance, PROFILE_IDS.lightingColours, PROFILE_IDS.lightingDimmer, PROFILE_IDS.lightingScenes, PROFILE_IDS.lightingEffects, PROFILE_IDS.lightingFxMixer, PROFILE_IDS.lightingMixer, PROFILE_IDS.fixtureParameters, PROFILE_IDS.movingHeadPosition, PROFILE_IDS.movingHeadPatterns, PROFILE_IDS.spectrumReactive, PROFILE_IDS.stemReactive, PROFILE_IDS.musicalStructure, PROFILE_IDS.intelligentLighting, PROFILE_IDS.reactiveMixer, PROFILE_IDS.reactivePerformance, PROFILE_IDS.stepSequencer, PROFILE_IDS.patternPerformance, PROFILE_IDS.automation, PROFILE_IDS.clipLauncher, PROFILE_IDS.liveRecorder, PROFILE_IDS.showPerformance, PROFILE_IDS.djLighting, PROFILE_IDS.autoDjLighting, PROFILE_IDS.stemsLighting, PROFILE_IDS.transitionLighting, PROFILE_IDS.setLighting, PROFILE_IDS.hybridCreative, PROFILE_IDS.pixelDisplay, PROFILE_IDS.pixelArtist, PROFILE_IDS.pixelAnimator, PROFILE_IDS.virtualStage, PROFILE_IDS.avPerformance, PROFILE_IDS.laserPerformance, PROFILE_IDS.vdjPerformance, PROFILE_IDS.unifiedShow, PROFILE_IDS.keys]);
    for (const p of h.lp.getProfiles()) expect(h.lp.saveProfile(structuredClone(p))).toEqual({ ok: true });
  });
});
