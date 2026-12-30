/**
 * Launchpad Phase 2B: Stems Performance, Stem Swap Performance, Stem Mixer and Stem FX Performance profiles,
 * driven through the same input() as the hardware and the Virtual Launchpad, on the real engine + scheduler.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { createHarness, type Harness } from "./helpers/launchpadHarness";
import { padId, sideId, topId, TOP } from "../src/controllers/launchpad/surface";
import { PROFILE_IDS } from "../src/controllers/launchpad/profiles";
import { SEMANTIC } from "../src/controllers/launchpad/registry";
import type { BeatGrid } from "../src/core/engine/DJEngine";

let h: Harness;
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
const gains = (d: number) => h.engine.stemGains(d);
const MIXER = topId(TOP.mixer);
const grid = (): BeatGrid => ({ bpm: 120, firstBeat: 0, confidence: 2, source: "analysis" });
const STEM_COLOURS = ["#ff4fa3", "#ffcc33", "#3fa9ff", "#5ee07a"];

beforeEach(async () => {
  h = await createHarness({ loadDecks: 4 });
  for (let d = 0; d < 4; d++) h.engine.setBeatGrid(d, grid());
  h.workspace.setDeckMode(4);
  h.lp.setColours({ stems: STEM_COLOURS });
  for (let d = 0; d < 4; d++) {
    h.bus.send(`deck${d + 1}.play`);
    h.audio.positions[d] = 10.1;
  }
});

describe("Stems Performance", () => {
  beforeEach(() => h.lp.selectProfile(PROFILE_IDS.stems));

  it("maps mute | solo, then hold | restore, for all four decks; side = restore all / cancel", () => {
    for (let d = 0; d < 4; d++) {
      for (let k = 0; k < 4; k++) {
        expect(h.lp.assignmentFor(padId(d * 2, k))).toMatchObject({ action: "stem.mute", params: { deck: d, stem: k } });
        expect(h.lp.assignmentFor(padId(d * 2, 4 + k))).toMatchObject({ action: "stem.solo", params: { deck: d, stem: k } });
        expect(h.lp.assignmentFor(padId(d * 2 + 1, k))).toMatchObject({ action: "stem.hold", params: { deck: d, stem: k } });
        expect(h.lp.assignmentFor(padId(d * 2 + 1, 4 + k))).toMatchObject({ action: "stem.restore", params: { deck: d, stem: k } });
      }
      expect(h.lp.assignmentFor(sideId(d * 2))).toMatchObject({ action: "stem.restore", params: { deck: d, stem: "all" } });
      expect(h.lp.assignmentFor(sideId(d * 2 + 1))).toMatchObject({ action: "stems.cancel", params: { deck: d } });
    }
  });

  it("a mute pad queues on the next beat (amber flash), executes, and lights dim; LEDs show stem colours", () => {
    expect(led(padId(0, 0))).toEqual({ colour: STEM_COLOURS[0], mode: "static" });
    tap(padId(0, 0)); // A vocals mute, deck quantise = next beat
    expect(led(padId(0, 0))).toEqual({ colour: SEMANTIC.queued, mode: "flash" });
    expect(gains(0)[0]).toBe(1);
    h.play(600);
    expect(gains(0)[0]).toBe(0);
    expect(led(padId(0, 0)).colour).not.toBe(STEM_COLOURS[0]);
    expect(led(padId(0, 0)).mode).toBe("static");
  });

  it("pressing a queued pad again cancels it; the cancel side button cancels the deck's queue", () => {
    tap(padId(2, 1)); // B drums
    tap(padId(2, 1));
    h.play(600);
    expect(gains(1)[1]).toBe(1);
    tap(padId(4, 2)); // C bass
    tap(padId(4, 6)); // C bass solo
    expect(led(sideId(5)).colour).toBe(SEMANTIC.queued);
    tap(sideId(5)); // C cancel queued
    h.play(600);
    expect(gains(2)).toEqual([1, 1, 1, 1]);
  });

  it("solo shows white; hold isolates while held and restores on release", () => {
    h.stems.updateSettings({ deckQuantize: "immediate" });
    tap(padId(0, 5)); // A drums solo
    expect(led(padId(0, 5)).colour).toBe("#ffffff");
    expect(gains(0)).toEqual([0, 1, 0, 0]);
    tap(padId(0, 5));
    press(padId(1, 0)); // hold A vocals
    press(padId(1, 3)); // and instruments
    expect(gains(0)).toEqual([1, 0, 0, 1]);
    expect(led(padId(1, 0)).colour).toBe("#ffffff");
    release(padId(1, 0));
    expect(gains(0)).toEqual([0, 0, 0, 1]);
    release(padId(1, 3));
    expect(gains(0)).toEqual([1, 1, 1, 1]);
  });

  it("a disconnect mid-hold releases the isolation and cancels the unit's queued actions", () => {
    press(padId(3, 1)); // hold B drums
    tap(padId(4, 0)); // queue C vocals mute
    h.lp.releaseAll("hardware");
    expect(gains(1)).toEqual([1, 1, 1, 1]);
    expect(h.scheduler.pending()).toHaveLength(0);
    h.play(600);
    expect(gains(2)[0]).toBe(1);
  });

  it("queued actions survive a profile switch (they were explicit) and never run early", () => {
    tap(padId(0, 0));
    h.lp.selectProfile(PROFILE_IDS.dj);
    expect(gains(0)[0]).toBe(1);
    h.play(600);
    expect(gains(0)[0]).toBe(0);
  });

  it("unprepared stems: pads explain, never mute; Mixer + pad prepares", () => {
    h.engine.setStemStatus(3, { status: "waiting" });
    expect(led(padId(6, 0)).colour).toBe("#141414");
    tap(padId(6, 0));
    h.play(600);
    expect(gains(3)).toEqual([1, 1, 1, 1]);
    expect(h.lp.describe(padId(6, 0)).unavailable).toMatch(/aren't prepared/);
    press(MIXER);
    tap(padId(6, 0));
    release(MIXER);
    expect(h.prepared).toEqual([3]);
    h.engine.setStemStatus(3, { status: "analysing" });
    expect(led(padId(6, 0)).mode).toBe("pulse");
  });

  it("2 DECK mode: C/D rows dark and inert", () => {
    h.workspace.setDeckMode(2);
    h.stems.updateSettings({ deckQuantize: "immediate" });
    tap(padId(4, 0));
    tap(sideId(4));
    expect(gains(2)).toEqual([1, 1, 1, 1]);
    expect(led(padId(4, 0)).colour).toBe("#000000");
    expect(led(padId(0, 0)).colour).not.toBe("#000000");
  });

  it("virtual and hardware presses do the same", () => {
    h.stems.updateSettings({ deckQuantize: "immediate" });
    tap(padId(0, 1), "virtual");
    expect(gains(0)[1]).toBe(0);
    tap(padId(0, 1), "hardware");
    expect(gains(0)[1]).toBe(1);
  });
});

describe("Stem Swap Performance", () => {
  beforeEach(() => h.lp.selectProfile(PROFILE_IDS.stemSwap));

  it("rows 1–4 pick A / B / both / neither per stem for pair A/B; rows 5–8 for C/D", () => {
    const sources = ["a", "b", "both", "none"];
    for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) {
      expect(h.lp.assignmentFor(padId(r, k))).toMatchObject({ action: "stem.source", params: { pair: "ab", stem: k, source: sources[r] } });
      expect(h.lp.assignmentFor(padId(r + 4, k))).toMatchObject({ action: "stem.source", params: { pair: "cd", stem: k, source: sources[r] } });
    }
    expect(h.lp.assignmentFor(padId(0, 4))).toMatchObject({ action: "stem.blend", params: { pair: "ab", preset: "vocal-swap" } });
    expect(h.lp.assignmentFor(padId(3, 7))).toMatchObject({ action: "stem.pair.cancel", params: { pair: "ab" } });
  });

  it("current source is bright, a queued one flashes amber, and the swap lands on the bar for both decks", () => {
    expect(led(padId(2, 0)).colour).toBe("#ffffff"); // vocals from both (initial state)
    tap(padId(1, 0)); // vocals from B, pair quantise = next bar
    expect(led(padId(1, 0))).toEqual({ colour: SEMANTIC.queued, mode: "flash" });
    h.play(2500);
    expect([gains(0)[0], gains(1)[0]]).toEqual([0, 1]);
    expect(led(padId(1, 0)).mode).toBe("static");
    expect(led(padId(2, 0)).colour).not.toBe("#ffffff");
  });

  it("quantise pads set the pair's swap quantise; blend presets apply all stems", () => {
    tap(padId(2, 6)); // Q immediate
    expect(h.stems.getSettings().pairQuantize.ab).toBe("immediate");
    expect(led(padId(2, 6)).colour).toBe(SEMANTIC.queued);
    tap(padId(0, 7)); // Acapella blend
    expect(gains(0)).toEqual([1, 0, 0, 0]);
    expect(gains(1)).toEqual([0, 1, 1, 1]);
    expect(led(padId(0, 7)).colour).not.toBe("#000000");
    tap(padId(1, 7)); // Restore all
    expect(gains(0)).toEqual([1, 1, 1, 1]);
  });

  it("prepare pads ask for separation", () => {
    tap(padId(6, 4));
    expect(h.prepared).toEqual([2]);
  });
});

describe("Stem Mixer", () => {
  beforeEach(() => h.lp.selectProfile(PROFILE_IDS.stemMixer));

  it("eight columns: A V D B I, then B V D B I; top = full, bottom = silent", () => {
    expect(h.lp.assignmentFor(padId(0, 0))).toMatchObject({ action: "stem.level", params: { deck: 0, stem: 0, level: 7 } });
    expect(h.lp.assignmentFor(padId(7, 5))).toMatchObject({ action: "stem.level", params: { deck: 1, stem: 1, level: 0 } });
    tap(padId(2, 2)); // A bass → −6 dB
    expect(h.engine.getState().decks[0].stems.volume[2]).toBeCloseTo(Math.pow(10, -6 / 20));
    tap(padId(7, 4)); // B vocals → silent
    expect(gains(1)[0]).toBe(0);
  });

  it("the column shows the actual level; the side button resets it", () => {
    tap(padId(3, 1)); // A drums → −10 dB (level 4)
    expect(led(padId(4, 1)).colour).not.toBe("#0a0a0a"); // below: lit
    expect(led(padId(2, 1)).colour).toBe("#0a0a0a"); // above: dark
    tap(sideId(1));
    expect(h.engine.getState().decks[0].stems.volume[1]).toBe(1);
    expect(led(padId(0, 1)).colour).toBe(STEM_COLOURS[1]);
  });

  it("follows level changes made elsewhere (software → hardware)", () => {
    h.bus.send("deck2.stem.bass.volume", 0.25, "ui");
    h.frame();
    expect(led(padId(2, 6)).colour).toBe("#0a0a0a");
  });

  it("Mixer + pad mutes; bank 2 drives decks C/D", () => {
    press(MIXER);
    tap(padId(0, 3));
    release(MIXER);
    expect(gains(0)[3]).toBe(0);
    tap(topId(TOP.down));
    expect(h.lp.assignmentFor(padId(0, 0))).toMatchObject({ params: { deck: 2 } });
  });
});

describe("Stem FX Performance", () => {
  beforeEach(() => h.lp.selectProfile(PROFILE_IDS.stemFx));

  it("echo / reverb / delay on one stem while held; only send effects are offered", () => {
    press(padId(0, 0)); // A vocals echo
    expect(h.engine.getState().fx[0].target).toBe("vocals");
    expect(led(padId(0, 0)).colour).not.toBe("#000000");
    release(padId(0, 0));
    expect(h.engine.getState().fx[0].target).toBe("deck");
    const effects = new Set(h.lp.activeProfile().banks[0].pads.filter((p) => p?.action === "stem.fx").map((p) => p!.params!.effect));
    expect([...effects].sort()).toEqual(["delay", "echo", "reverb"]);
  });

  it("Mixer + pad latches; the side FX-off button clears it", () => {
    press(MIXER);
    tap(padId(2, 5)); // B drums reverb, latched
    release(MIXER);
    expect(h.engine.stemFxActive(1, 1, "reverb")).toBe(true);
    tap(sideId(2)); // B FX off
    expect(h.engine.stemFxActive(1, 1, "reverb")).toBe(false);
  });

  it("a disconnect releases a held stem effect", () => {
    press(padId(4, 2));
    expect(h.engine.stemFxActive(2, 2, "echo")).toBe(true);
    h.lp.releaseAll("hardware");
    expect(h.engine.stemFxActive(2, 2, "echo")).toBe(false);
  });
});

describe("profile selector pages", () => {
  it("fifteen factory profiles: ▲ ▼ page the selector (page 2 = Mixer profiles + Diagnostics)", () => {
    tap(topId(TOP.session));
    expect(h.lp.getSnapshot().selectorPage).toBe(0);
    tap(topId(TOP.down));
    expect(h.lp.getSnapshot().selectorPage).toBe(1);
    expect(h.lp.selectorProfile(0)?.id).toBe(PROFILE_IDS.channelMixer);
    expect(h.lp.selectorProfile(7)?.id).toBe(PROFILE_IDS.diagnostics); // Live Performance FX sits after FX Mixer
    tap(topId(TOP.up));
    tap(padId(4, 0)); // row 5 = Stems Performance
    expect(h.lp.activeProfile().id).toBe(PROFILE_IDS.stems);
  });
});
