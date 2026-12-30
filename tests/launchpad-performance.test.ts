/**
 * Launchpad Performance Profile Engine + LED Feedback Engine, driven through the same input() the
 * physical and virtual Launchpads use, against the real DJEngine and command bus.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { createHarness, MemoryStorage, type Harness } from "./helpers/launchpadHarness";
import { padId, sideId, topId, TOP } from "../src/controllers/launchpad/surface";
import { PROFILE_IDS, DJ_LOOP_ROW, factoryProfile, validateProfile } from "../src/controllers/launchpad/profiles";
import { SEMANTIC } from "../src/controllers/launchpad/registry";
import { actionCatalog } from "../src/core/actions";
import { commandChoices } from "../src/controllers/launchpad/djActions";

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

beforeEach(async () => {
  h = await createHarness();
});

describe("DJ Performance: hot cues", () => {
  it("starts on DJ Performance with all eight hot cues per deck A and B mapped", () => {
    expect(h.lp.activeProfile().id).toBe(PROFILE_IDS.dj);
    for (let c = 0; c < 8; c++) {
      expect(h.lp.assignmentFor(padId(0, c))).toMatchObject({ action: "deck.hotcue", params: { deck: 0, slot: c + 1 } });
      expect(h.lp.assignmentFor(padId(1, c))).toMatchObject({ action: "deck.hotcue", params: { deck: 1, slot: c + 1 } });
    }
  });

  it("creates a hot cue on an empty pad at the playhead, then triggers it", () => {
    h.audio.positions[0] = 12.5;
    tap(padId(0, 2));
    expect(deck(0).hotcues[2]).toBe(12.5);
    // Paused deck: holding a set cue previews it, release returns (existing CDJ behaviour).
    h.audio.positions[0] = 40;
    press(padId(0, 2));
    expect(deck(0).previewing).toBe(true);
    expect(h.audio.positions[0]).toBe(12.5);
    release(padId(0, 2));
    expect(deck(0).previewing).toBe(false);
    // Playing deck: jumps.
    h.bus.send("deck1.play");
    h.audio.positions[0] = 60;
    tap(padId(0, 2));
    expect(h.audio.positions[0]).toBe(12.5);
    expect(deck(0).playing).toBe(true);
  });

  it("deletes a hot cue only with the modifier held, and a quick modifier tap opens the selector instead", () => {
    h.audio.positions[1] = 5;
    tap(padId(1, 7));
    expect(deck(1).hotcues[7]).toBe(5);
    withModifier(() => tap(padId(1, 7)));
    expect(deck(1).hotcues[7]).toBeNull();
    expect(h.lp.getSnapshot().selectorOpen).toBe(false); // the modifier was used, so its release isn't a tap
    tap(MIXER);
    expect(h.lp.getSnapshot().selectorOpen).toBe(true);
  });

  it("lights set hot cues in their pad colour and empty ones dim; follows changes made elsewhere", () => {
    h.lp.setColours({ hotcues: ["#ff0000", "#00ff00", "#0000ff", "#ffff00", "#00ffff", "#ff00ff", "#ffffff", "#808080"] });
    const empty = led(padId(0, 1));
    expect(empty.colour).not.toBe("#000000");
    // Mouse / DDJ-SB set the cue through the same bus: the Launchpad follows.
    h.bus.send("deck1.hotcue.2", 1, "ui");
    h.bus.send("deck1.hotcue.2", 0, "ui");
    expect(led(padId(0, 1))).toEqual({ colour: "#00ff00", mode: "static" });
    h.bus.send("deck1.hotcue.2.clear", 1, "midi");
    expect(led(padId(0, 1))).toEqual(empty);
  });

  it("keeps an empty deck's pads dark and inert", async () => {
    h.bus.send("deck2.eject");
    expect(led(padId(1, 0)).colour).toBe("#000000");
    tap(padId(1, 0));
    expect(deck(1).hotcues[0]).toBeNull();
    expect(h.lp.getEvents()[0]).toMatchObject({ result: "unavailable", detail: "Deck B: no track loaded" });
  });
});

describe("DJ Performance: loops", () => {
  it("maps ⅛ … 16 beats and activates/deactivates the pressed length", () => {
    expect(DJ_LOOP_ROW).toEqual([0.125, 0.25, 0.5, 1, 2, 4, 8, 16]);
    tap(padId(2, 3)); // deck A, 1 beat
    expect(deck(0).loop).toMatchObject({ beats: 1, active: true });
    expect(led(padId(2, 3)).colour).toBe(SEMANTIC.playing);
    expect(led(padId(2, 4)).colour).not.toBe(SEMANTIC.playing);
    tap(padId(2, 5)); // change to 4 beats
    expect(deck(0).loop).toMatchObject({ beats: 4, active: true });
    tap(padId(2, 5)); // the active length again exits
    expect(deck(0).loop?.active).toBe(false);
    tap(padId(3, 0)); // deck B, 1/8 beat
    expect(deck(1).loop).toMatchObject({ beats: 0.125, active: true });
  });

  it("side button loop exit leaves an active loop but never re-enters one", () => {
    tap(padId(2, 6)); // 8 beats
    tap(sideId(3)); // deck A loop exit
    expect(deck(0).loop?.active).toBe(false);
    tap(sideId(3));
    expect(deck(0).loop?.active).toBe(false);
  });

  it("refuses unsupported loop lengths instead of substituting another", () => {
    const p = structuredClone(h.lp.activeProfile());
    p.banks[0].pads[16] = { action: "deck.beatloop", params: { deck: 0, beats: 3 } };
    const res = h.lp.saveProfile(p);
    expect(res.ok).toBe(false);
    expect(!res.ok && res.errors.join()).toMatch(/loop length/);
  });

  it("keeps reserved pads inactive and dark (a profile that still has them)", () => {
    const p = structuredClone(h.lp.activeProfile());
    p.banks[0].pads[32] = { action: "reserved", params: { feature: "Deck A beat jumps" } };
    expect(h.lp.saveProfile(p).ok).toBe(true);
    h.audio.positions[0] = 10;
    tap(padId(4, 0));
    expect(h.audio.positions[0]).toBe(10);
    expect(led(padId(4, 0)).colour).toBe("#000000");
    expect(h.lp.describe(padId(4, 0)).unavailable).toMatch(/Reserved for Phase 2: Deck A beat jumps/);
  });
});

describe("side buttons and transport", () => {
  it("play / cue / sync for decks A and B, with state-driven LEDs", () => {
    tap(sideId(0));
    expect(deck(0).playing).toBe(true);
    expect(led(sideId(0)).colour).toBe(SEMANTIC.playing);
    h.bus.send("deck1.play", 1, "midi"); // the DDJ-SB pauses it
    expect(led(sideId(0)).colour).not.toBe(SEMANTIC.playing);
    tap(sideId(6));
    expect(deck(1).sync).toBe(true);
  });
});

describe("profiles, banks, selector, lock", () => {
  it("switches profiles from the top row without touching playback", () => {
    tap(sideId(0));
    expect(deck(0).playing).toBe(true);
    const before = h.audio.calls.length;
    tap(topId(TOP.user2));
    expect(h.lp.activeProfile().id).toBe(PROFILE_IDS.sampler);
    tap(topId(TOP.right));
    expect(h.lp.activeProfile().kind).toBe("performance");
    tap(topId(TOP.user1));
    expect(h.lp.activeProfile().id).toBe(PROFILE_IDS.dj);
    expect(deck(0).playing).toBe(true);
    expect(h.audio.calls.slice(before)).toEqual([]); // no audio engine call at all
  });

  it("switches banks (DJ bank 2 = decks C/D, only usable in 4 DECK mode)", async () => {
    await h.engine.loadTrack(2, { ref: "c", title: "c", artist: "", album: "", source: "local", bpm: 120, key: null });
    tap(topId(TOP.down));
    expect(h.lp.getSnapshot().bank).toBe(1);
    expect(h.lp.assignmentFor(padId(0, 0))).toMatchObject({ params: { deck: 2 } });
    tap(padId(0, 0));
    expect(deck(2).hotcues[0]).toBeNull(); // hidden in 2 DECK mode
    h.workspace.setDeckMode(4);
    tap(padId(0, 0));
    expect(deck(2).hotcues[0]).not.toBeNull();
    tap(topId(TOP.down)); // no bank 3
    expect(h.lp.getSnapshot().bank).toBe(1);
    tap(topId(TOP.up));
    expect(h.lp.getSnapshot().bank).toBe(0);
  });

  it("selects a profile from the on-grid selector", () => {
    tap(topId(TOP.session));
    expect(h.lp.getSnapshot().selectorOpen).toBe(true);
    expect(led(padId(1, 0)).colour).not.toBe("#000000");
    tap(padId(1, 3)); // row 2 = Sampler Performance
    expect(h.lp.activeProfile().id).toBe(PROFILE_IDS.sampler);
    expect(h.lp.getSnapshot().selectorOpen).toBe(false);
  });

  it("lock blocks every profile change from the controller and studio following", () => {
    h.lp.updatePrefs({ locked: true, followStudio: true });
    tap(topId(TOP.user2));
    tap(topId(TOP.right));
    tap(topId(TOP.session));
    h.lp.setActiveStudio("production");
    expect(h.lp.activeProfile().id).toBe(PROFILE_IDS.dj);
    expect(h.lp.getSnapshot().selectorOpen).toBe(false);
  });

  it("follows the active studio only when opted in", () => {
    h.lp.setActiveStudio("production");
    expect(h.lp.activeProfile().id).toBe(PROFILE_IDS.dj);
    h.lp.updatePrefs({ followStudio: true });
    h.lp.setActiveStudio("dj");
    h.lp.setActiveStudio("production");
    expect(h.lp.activeProfile().id).toBe(PROFILE_IDS.sampler);
  });

  it("sends a release to the action its press went to, even after a profile change", () => {
    press(padId(0, 0)); // creates hot cue 1 (deck paused)
    release(padId(0, 0));
    h.audio.positions[0] = 50;
    press(padId(0, 0)); // preview
    expect(deck(0).previewing).toBe(true);
    tap(topId(TOP.user2)); // profile change while held
    release(padId(0, 0));
    expect(deck(0).previewing).toBe(false);
  });
});

describe("modifier, long press and duplicates", () => {
  it("ignores a duplicate press of a button already down, and releases without presses", () => {
    h.bus.send("deck1.play");
    h.audio.positions[0] = 0;
    press(sideId(0));
    press(sideId(0)); // duplicate
    release(sideId(0));
    release(sideId(0)); // stray
    expect(deck(0).playing).toBe(false); // toggled once (was playing)
    const ignored = h.lp.getEvents().filter((e) => e.result === "ignored");
    expect(ignored).toHaveLength(2);
  });

  it("treats hardware and virtual presses of the same button independently", () => {
    press(sideId(4), "hardware");
    press(sideId(4), "virtual");
    expect(deck(1).playing).toBe(false); // toggled twice
  });

  it("fires a long-press action after the configured time", () => {
    const p = structuredClone(h.lp.activeProfile());
    p.banks[0].pads[16] = { action: "deck.beatloop", params: { deck: 0, beats: 4 }, longPress: { action: "deck.loop.exit", params: { deck: 0 } } };
    expect(h.lp.saveProfile(p).ok).toBe(true);
    press(padId(2, 0));
    expect(deck(0).loop?.active).toBe(true);
    h.timers.advance(700);
    expect(deck(0).loop?.active).toBe(false);
    release(padId(2, 0));
  });

  it("the virtual modifier latch applies to the next press only", () => {
    tap(padId(0, 4), "virtual");
    expect(deck(0).hotcues[4]).not.toBeNull();
    h.lp.setModifierLatched(true);
    tap(padId(0, 4), "virtual");
    expect(deck(0).hotcues[4]).toBeNull();
    expect(h.lp.getSnapshot().modifierLatched).toBe(false);
  });

  it("validation keeps destructive actions behind the modifier", () => {
    const p = structuredClone(h.lp.activeProfile());
    p.banks[0].pads[0] = { action: "deck.hotcue.delete", params: { deck: 0, slot: 1 } };
    const res = h.lp.saveProfile(p);
    expect(res.ok).toBe(false);
  });
});

describe("Sampler Performance", () => {
  beforeEach(() => {
    tap(topId(TOP.user2));
  });

  it("maps all 64 slots and plays/releases them through the Sampler's bus actions", () => {
    expect(h.lp.assignmentFor(padId(0, 0))).toMatchObject({ action: "sampler.pad", params: { pad: 1 } });
    expect(h.lp.assignmentFor(padId(7, 7))).toMatchObject({ params: { pad: 64 } });
    h.sampler.load(9, "Snare", "gate");
    press(padId(1, 1)); // slot 10 = A10
    release(padId(1, 1));
    expect(h.sampler.calls).toEqual(["down:9", "up:9"]);
  });

  it("does nothing for empty slots and shows empty / loaded / playing / looping / silenced states", () => {
    tap(padId(0, 0));
    expect(h.sampler.calls).toEqual([]);
    expect(led(padId(0, 0)).colour).toBe(SEMANTIC.empty);
    h.sampler.load(0, "Kick");
    h.sampler.load(1, "Loop", "loop");
    expect(led(padId(0, 0)).colour).toBe("#ff4030"); // row 1 colour
    h.sampler.setPlaying([0, 1]);
    expect(led(padId(0, 0))).toEqual({ colour: SEMANTIC.playing, mode: "static" });
    expect(led(padId(0, 1)).mode).toBe("pulse");
    const pads = h.sampler.state.project.sampler.pads;
    pads[0].params.muted = true;
    h.sampler.setPlaying([]);
    expect(led(padId(0, 0)).colour).not.toBe("#ff4030");
    expect(h.lp.describe(padId(0, 0)).unavailable).toMatch(/muted/);
  });

  it("modifier + pad stops a slot; the bottom side button stops all", () => {
    h.sampler.load(2, "Hat", "loop");
    tap(padId(0, 2));
    withModifier(() => tap(padId(0, 2)));
    tap(sideId(7));
    expect(h.sampler.calls).toEqual(["down:2", "up:2", "stop:2", "stopall"]);
  });

  it("registers fixed-slot Sampler actions in the application catalogue", () => {
    expect(actionCatalog().get("sampler.pad1.play")?.label).toMatch(/A1/);
    expect(actionCatalog().get("sampler.pad64.stop")?.label).toMatch(/D16/);
  });
});

describe("persistence, import and export", () => {
  it("persists custom mappings, lock and bank and restores them in a new session", async () => {
    const copy = h.lp.duplicateProfile(PROFILE_IDS.dj, "My Set")!;
    const edited = structuredClone(copy);
    edited.banks[0].pads[63] = { action: "app.command", params: { command: "deck1.keylock" }, colour: "#00ffff" };
    expect(h.lp.saveProfile(edited).ok).toBe(true);
    h.lp.updatePrefs({ locked: true, defaultProfileId: copy.id });
    const again = await createHarness({ storage: h.storage as MemoryStorage });
    expect(again.lp.activeProfile().id).toBe(copy.id);
    expect(again.lp.getPrefs().locked).toBe(true);
    expect(again.lp.assignmentFor(padId(7, 7))).toMatchObject({ action: "app.command" });
    again.lp.input(padId(7, 7), true, "hardware");
    expect(again.engine.getState().decks[0].keylock).toBe(true);
  });

  it("renames, deletes and restores defaults; factory profiles can't be renamed or deleted", () => {
    const copy = h.lp.duplicateProfile(PROFILE_IDS.sampler)!;
    expect(h.lp.renameProfile(copy.id, "Pads")).toBe(true);
    expect(h.lp.renameProfile(PROFILE_IDS.dj, "x")).toBe(false);
    expect(h.lp.deleteProfile(PROFILE_IDS.dj)).toBe(false);
    const dj = structuredClone(h.lp.activeProfile());
    dj.banks[0].pads[0] = null;
    h.lp.saveProfile(dj);
    expect(h.lp.isModified(PROFILE_IDS.dj)).toBe(true);
    h.lp.restoreDefaultMappings();
    expect(h.lp.isModified(PROFILE_IDS.dj)).toBe(false);
    expect(h.lp.getProfiles().some((p) => p.id === copy.id)).toBe(true);
    h.lp.selectProfile(copy.id);
    expect(h.lp.deleteProfile(copy.id)).toBe(true);
    expect(h.lp.activeProfile().id).toBe(PROFILE_IDS.dj);
  });

  it("exports and re-imports a profile as a new custom profile", () => {
    const json = h.lp.exportProfile(PROFILE_IDS.dj)!;
    const res = h.lp.importProfile(json);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.profile.id).not.toBe(PROFILE_IDS.dj);
      expect(res.profile.factory).toBeNull();
    }
  });

  it("rejects malformed or unsafe imports", () => {
    expect(h.lp.importProfile("{not json").ok).toBe(false);
    const p = JSON.parse(h.lp.exportProfile(PROFILE_IDS.dj)!);
    p.profile.banks[0].pads[0] = { action: "audio.formatDisk" };
    const bad = h.lp.importProfile(JSON.stringify(p));
    expect(bad.ok).toBe(false);
    expect(!bad.ok && bad.errors[0]).toMatch(/unknown action/);
    p.profile.banks[0].pads = [];
    expect(h.lp.importProfile(JSON.stringify(p)).ok).toBe(false);
  });

  it("factory profiles are valid", () => {
    for (const id of Object.values(PROFILE_IDS)) {
      // The real application action list (the Hybrid Creative looper-mute pad is an application action).
      const env = { deckCount: 4, profileIds: Object.values(PROFILE_IDS), commandIds: new Set<string>(commandChoices()) };
      expect(validateProfile(factoryProfile(id)!, h.lp.registry, env)).toEqual([]);
    }
  });
});

describe("Hardware Diagnostics", () => {
  it("never triggers performance actions and restores the previous profile on exit", () => {
    tap(topId(TOP.user2));
    h.lp.enterDiagnostics();
    expect(h.lp.activeProfile().kind).toBe("diagnostics");
    tap(padId(0, 0));
    tap(sideId(4));
    expect(deck(1).playing).toBe(false);
    expect(h.sampler.calls).toEqual([]);
    // per-LED stepping: first press red
    expect(led(padId(0, 0)).colour).toBe("#ff0000");
    tap(padId(0, 0));
    expect(led(padId(0, 0)).colour).toBe("#00ff00");
    expect(h.lp.getSnapshot().diagnostics.tested).toBe(2);
    h.lp.exitDiagnostics();
    expect(h.lp.activeProfile().id).toBe(PROFILE_IDS.sampler);
  });

  it("leaves diagnostics when a top button is held for a second", () => {
    h.lp.enterDiagnostics();
    press(topId(0));
    h.timers.advance(1100);
    release(topId(0));
    expect(h.lp.activeProfile().id).toBe(PROFILE_IDS.dj);
  });

  it("runs LED tests (full grid, flash) and clears", () => {
    h.lp.runDiagnosticTest("grid");
    expect(led(padId(3, 3)).colour).toBe("#ff0000");
    h.timers.advance(1000);
    expect(h.lp.getFrame()[padId(3, 3)].colour).toBe("#00ff00");
    h.lp.runDiagnosticTest("flash");
    expect(led(padId(3, 3)).mode).toBe("flash");
    h.lp.runDiagnosticTest("clear");
    expect(led(padId(3, 3)).colour).toBe("#000000");
  });
});

describe("LED feedback engine", () => {
  it("throttles frames and emits only when something changed", () => {
    let frames = 0;
    h.lp.on("frame", () => frames++);
    for (let i = 0; i < 20; i++) h.bus.send("deck1.keylock"); // 20 state changes
    h.frame();
    expect(frames).toBeLessThanOrEqual(1);
    h.frame();
    expect(frames).toBeLessThanOrEqual(1);
  });

  it("software beat lighting turns hardware flash/pulse into app-driven static frames", () => {
    tap(topId(TOP.user2));
    h.sampler.load(0, "Loop", "loop");
    h.sampler.setPlaying([0]);
    h.lp.updatePrefs({ beatLighting: "software" });
    expect(led(padId(0, 0)).mode).toBe("static");
  });
});

describe("profile selector edge cases", () => {
  it("side buttons are inert (and dark) while the selector is open", () => {
    tap(topId(TOP.session));
    tap(sideId(0)); // would be deck A play
    expect(deck(0).playing).toBe(false);
    expect(led(sideId(0)).colour).toBe("#000000");
    tap(topId(TOP.session));
    tap(sideId(0));
    expect(deck(0).playing).toBe(true);
  });
});

describe("Reset Launchpad", () => {
  it("closes the selector, drops the modifier latch, puts banks back to the first and returns to DJ Performance", () => {
    tap(topId(TOP.user2)); // Sampler
    expect(h.lp.activeProfile().id).toBe(PROFILE_IDS.sampler);
    h.lp.stepBank(1);
    h.lp.toggleSelector();
    h.lp.setModifierLatched(true);
    const message = h.lp.resetSurface();
    const snap = h.lp.getSnapshot();
    expect(snap.profile.id).toBe(PROFILE_IDS.dj);
    expect(snap.bank).toBe(0);
    expect(snap.selectorOpen).toBe(false);
    expect(snap.modifierLatched).toBe(false);
    expect(h.lp.getPrefs().banks).toEqual({});
    expect(message).toMatch(/Launchpad reset/);
  });

  it("leaves diagnostics, and keeps a locked profile where it is", () => {
    h.lp.enterDiagnostics();
    h.lp.resetSurface();
    expect(h.lp.activeProfile().kind).toBe("performance");
    tap(topId(TOP.user2));
    h.lp.updatePrefs({ locked: true });
    h.lp.resetSurface();
    expect(h.lp.activeProfile().id).toBe(PROFILE_IDS.sampler);
  });

  it("is an assignable action", () => {
    expect(h.lp.registry.get("controller.reset")).toBeTruthy();
  });
});

describe("Hardware Diagnostics isolation from the Unified Show profile (IHA-11)", () => {
  it("pressing every one of the 80 controls in diagnostics runs no Unified Show action, and leaving restores the profile and its LED state", async () => {
    const { ALL_BUTTONS } = await import("../src/controllers/launchpad/surface");
    const { registerUnifiedActions } = await import("../src/controllers/launchpad/unifiedActions");
    if (!h.lp.registry.get("unified.blackout")) registerUnifiedActions(h.lp.registry);
    h.lp.selectProfile(PROFILE_IDS.unifiedShow, "system");
    expect(h.lp.activeProfile().id).toBe(PROFILE_IDS.unifiedShow);
    const before = JSON.stringify(Object.entries(led(padId(0, 0))));
    const ran: string[] = [];
    const reg = h.lp.registry as unknown as { get(id: string): { press: (c: never) => unknown } | undefined };
    const origGet = reg.get.bind(reg); (reg as { get: typeof origGet }).get = ((id: string) => { const a = origGet(id); if (a && /^unified\./.test(id)) ran.push(id); /* any lookup of a Unified action is a dispatch attempt */ return a; }) as typeof origGet;
    // Control: outside diagnostics a Unified pad DOES reach the action registry, so the guard below can detect a leak.
    const unifiedPad = ALL_BUTTONS.find((id) => h.lp.assignmentFor(id)?.action.startsWith("unified."))!; expect(unifiedPad).toBeTruthy(); tap(unifiedPad); expect(ran.length).toBeGreaterThan(0); ran.length = 0;
    h.lp.enterDiagnostics(); expect(h.lp.activeProfile().kind).toBe("diagnostics");
    for (const id of ALL_BUTTONS) if (!id.startsWith("top:")) tap(id);            // top buttons held for 1 s leave diagnostics: tap is a short press
    for (const id of ALL_BUTTONS.filter((x) => x.startsWith("top:"))) tap(id);
    expect(ran).toEqual([]);
    expect(h.lp.activeProfile().kind).toBe("diagnostics");
    h.lp.exitDiagnostics();
    expect(h.lp.activeProfile().id).toBe(PROFILE_IDS.unifiedShow);
    expect(JSON.stringify(Object.entries(led(padId(0, 0))))).toBe(before);
    (reg as { get: typeof origGet }).get = origGet;
  });
});
