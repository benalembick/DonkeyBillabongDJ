/**
 * Launchpad Phase L1: Lighting Performance, Lighting Colours, Lighting Dimmer, Lighting Scenes and Lighting
 * Diagnostics, driven through the same input() as the hardware and the Virtual Launchpad, on the real lighting
 * engine. Also: deliberate blackout release / output arming, LEDs, momentary release on disconnect, parity,
 * profile navigation and persistence of custom lighting mappings.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { createLightingRig, type LightingRig } from "./helpers/lightingHarness";
import { padId, sideId, topId, TOP } from "../src/controllers/launchpad/surface";
import { PROFILE_IDS, profileCategory, factoryProfileList } from "../src/controllers/launchpad/profiles";
import { SEMANTIC } from "../src/controllers/launchpad/registry";
import { scaleHex } from "../src/controllers/launchpad/palette";
import { LIGHT_VIOLET } from "../src/controllers/launchpad/lightingActions";

let r: LightingRig;
const press = (id: string, source: "hardware" | "virtual" = "hardware") => r.lp.input(id, true, source);
const release = (id: string, source: "hardware" | "virtual" = "hardware") => r.lp.input(id, false, source);
const tap = (id: string, source: "hardware" | "virtual" = "hardware") => {
  press(id, source);
  release(id, source);
};
const MIXER = topId(TOP.mixer);
const withMixer = (id: string) => {
  press(MIXER);
  tap(id);
  release(MIXER);
};
const led = (id: string) => {
  r.h.frame();
  return r.lp.getFrame()[id];
};

beforeEach(async () => {
  r = await createLightingRig();
  const g1 = r.lx.createGroup("Front", ["par1", "par2"]);
  const g2 = r.lx.createGroup("Bars", ["bar1"]);
  if (typeof g1 === "string" || typeof g2 === "string") throw new Error("groups");
});

describe("Lighting Performance", () => {
  beforeEach(() => r.lp.selectProfile(PROFILE_IDS.lightingPerformance));

  it("row 3 selects a group (selection only), row 1 colours it, row 6 sets its level", () => {
    const before = r.svc.engine.compute(1).slice();
    tap(padId(2, 0)); // group pad 1 = Front
    expect([...r.svc.engine.compute(1)]).toEqual([...before]);
    tap(padId(0, 0)); // red
    tap(padId(5, 4)); // 60 %
    expect([r.out(1), r.out(4), r.out(10)]).toEqual([255, 153, 153]);
    expect(r.out(20)).toBe(0); // bars not selected
  });

  it("Mixer + group pad adds a group; All selects everything", () => {
    tap(padId(2, 0));
    withMixer(padId(2, 1));
    expect(r.lx.targets().map((f) => f.id).sort()).toEqual(["bar1", "par1", "par2"]);
    tap(padId(2, 7));
    expect(r.lx.selection().groups).toEqual(["all"]);
  });

  it("LEDs: the colour last applied is bright, the rest are their colour dimmed; the selected group is bright", () => {
    tap(padId(2, 0));
    tap(padId(0, 5)); // blue
    expect(led(padId(0, 5)).colour).toBe("#0000ff");
    expect(led(padId(0, 0)).colour).toBe(scaleHex("#ff0000", 0.4));
    expect(led(padId(2, 0)).colour).toBe("#ff5050");
    expect(led(padId(2, 2)).colour).toBe("#000000"); // no group on pad 3: dark, inert
  });

  it("BLACKOUT: a press switches it on at once; a plain press can't release it; Mixer + press does", () => {
    tap(padId(0, 0));
    tap(padId(7, 7));
    expect(r.lx.isBlackout()).toBe(true);
    expect(led(padId(7, 7))).toMatchObject({ colour: SEMANTIC.warning, mode: "pulse" });
    tap(padId(7, 7));
    expect(r.lx.isBlackout()).toBe(true);
    withMixer(padId(7, 7));
    expect(r.lx.isBlackout()).toBe(false);
    tap(sideId(7)); // side 8 = blackout too, on every lighting profile
    expect(r.lx.isBlackout()).toBe(true);
  });

  it("OUTPUT: a plain press never arms; Mixer + press arms; a press disarms", () => {
    tap(padId(7, 4));
    expect(r.svc.isArmed()).toBe(false);
    expect(led(padId(7, 4)).colour).toBe(scaleHex("#ffffff", 0.12));
    withMixer(padId(7, 4));
    expect(r.svc.isArmed()).toBe(true);
    expect(led(padId(7, 4)).colour).toBe("#00ff30");
    tap(padId(7, 4));
    expect(r.svc.isArmed()).toBe(false);
  });

  it("PREVIEW (cyan) isolates pad changes from the fixtures; Mixer + PREVIEW goes live", () => {
    tap(padId(7, 3));
    expect(led(padId(7, 3)).mode).toBe("pulse");
    tap(padId(2, 7));
    tap(padId(0, 0));
    expect(r.out(1)).toBe(0);
    withMixer(padId(7, 3));
    expect(r.out(1)).toBe(255);
  });

  it("automation-owned selection shows violet and MANUAL takes it over", () => {
    r.svc.setSound({ enabled: true, fixtures: ["par1", "par2"] });
    tap(padId(2, 0));
    expect(led(padId(0, 0)).colour).toBe(scaleHex(LIGHT_VIOLET, 0.3));
    tap(padId(0, 0));
    expect(r.out(1)).toBe(0);
    tap(padId(7, 0)); // MANUAL
    tap(padId(0, 0));
    expect(r.out(1)).toBe(255);
  });

  it("row 7: Mixer + empty scene pad captures; a press launches; launch timing pads show the choice", () => {
    tap(padId(2, 0));
    tap(padId(0, 3)); // green
    withMixer(padId(6, 0));
    expect(r.lx.sceneBySlot(1)).not.toBeNull();
    tap(padId(7, 1)); // AUTO: release
    expect(r.out(2)).toBe(0);
    tap(padId(6, 0));
    expect(r.out(2)).toBe(255);
    tap(padId(4, 2)); // next bar
    expect(r.lx.quantize()).toBe("1bar");
    expect(led(padId(4, 2)).colour).toBe(SEMANTIC.queued);
  });

  it("row 4 (v2) runs real effects: press = latch on / off; sound-to-light toggles moved to Lighting Effects", () => {
    expect(r.lp.assignmentFor(padId(3, 1))).toMatchObject({ action: "lighting.fx", params: { effect: "pulse", mode: "latch" }, modifier: { action: "lighting.fx", params: { effect: "pulse", mode: "hold" } } });
    tap(padId(2, 7)); // All
    tap(padId(3, 1));
    expect(r.lx.runningEffects().map((e) => e.type)).toEqual(["pulse"]);
    tap(padId(3, 1));
    expect(r.lx.runningEffects()).toEqual([]);
    r.lp.selectProfile(PROFILE_IDS.lightingEffects);
    r.svc.setSound({ fixtures: ["par1"] });
    tap(padId(2, 6));
    expect(r.svc.getConfig().sound.enabled).toBe(true);
    expect(led(padId(2, 6)).colour).toBe("#30e0ff");
  });
});

describe("Lighting Colours", () => {
  beforeEach(() => r.lp.selectProfile(PROFILE_IDS.lightingColours));

  it("32 colours, 16 palettes; saved colours on the side; empty saved slots dark", () => {
    tap(padId(6, 7)); // All
    tap(padId(2, 0)); // warm white (row 3 pad 1)
    expect(r.out(14)).toBeGreaterThan(0); // RGBW: white channel lit
    tap(padId(4, 0)); // Fire palette
    expect(r.lx.lastPaletteId()).toBe("fire");
    expect(led(sideId(0)).colour).toBe("#000000");
    r.lx.saveColour("Brand", "#12ab34");
    expect(led(sideId(0)).colour).toBe(scaleHex("#12ab34", 0.4));
    tap(sideId(0));
    expect([r.out(1), r.out(2), r.out(3)]).toEqual([0x12, 0xab, 0x34]);
  });
});

describe("Lighting Dimmer", () => {
  beforeEach(() => r.lp.selectProfile(PROFILE_IDS.lightingDimmer));

  it("group faders set member levels; mixed members show amber; master column scales without changing levels", () => {
    tap(padId(2, 0)); // group pad 1, pad 5 from the bottom = 75 %
    expect(r.lx.groupLevel(r.lx.groupBySlot(1)!.id).value).toBe(0.75);
    r.lx.setFixtureLevel("par1", 0.3);
    expect(led(padId(2, 0))).toMatchObject({ colour: SEMANTIC.queued });
    tap(padId(4, 7)); // master 45 %
    expect(r.svc.getConfig().master).toBe(0.45);
    expect(r.lx.lookOf("par2")?.dimmer).toBe(0.75);
  });

  it("Mixer + fader pad = small step; side buttons hold a group dark; empty group columns are dark", () => {
    tap(padId(0, 0)); // 100 %
    withMixer(padId(7, 0)); // a step down
    expect(r.lx.groupLevel(r.lx.groupBySlot(1)!.id).value).toBeCloseTo(1 - 1 / 64, 3);
    tap(sideId(0));
    expect(r.out(4)).toBe(0);
    expect(led(padId(0, 2)).colour).toBe("#000000");
  });

  it("the master column's top pad is the configured maximum output", () => {
    r.svc.setSafety({ maxOutput: 0.6 });
    tap(padId(0, 7));
    expect(r.svc.getConfig().master).toBe(0.6);
  });
});

describe("Lighting Scenes", () => {
  beforeEach(() => r.lp.selectProfile(PROFILE_IDS.lightingScenes));

  it("an empty pad never creates a scene; Mixer + empty pad captures; Mixer + saved scene previews it", () => {
    r.lx.selectAll();
    r.lx.setColour("red");
    tap(padId(0, 0));
    expect(r.lx.scenes()).toHaveLength(0);
    withMixer(padId(0, 0));
    expect(r.lx.sceneBySlot(1)).not.toBeNull();
    r.lx.release("all");
    withMixer(padId(0, 0));
    expect(r.lx.isPreview()).toBe(true);
    expect(r.out(1)).toBe(0);
    r.lx.setPreview(false);
    tap(padId(0, 0));
    expect(r.out(1)).toBe(255);
    expect(led(padId(0, 0)).colour).toBe("#ff0000");
    expect(led(padId(0, 1)).colour).toBe(scaleHex("#ffffff", 0.04));
  });

  it("â–¼ shows scenes 65â€“128", () => {
    r.lx.saveScene({ id: "s65", slot: 65, name: "Late", category: "Outro", colour: "#0000ff", kind: "full", looks: { par1: { colour: "#0000ff" } }, fadeMs: 0 });
    tap(topId(TOP.down));
    tap(padId(0, 0));
    expect(r.out(3)).toBe(255);
  });
});

describe("Lighting Diagnostics", () => {
  beforeEach(() => r.lp.selectProfile(PROFILE_IDS.lightingDiagnostics));

  it("one pad per fixture with status colours; select changes nothing; identify needs the output armed", () => {
    r.bridge.status(1, { output: "sending", input: "disabled", detail: "" });
    expect(led(padId(0, 0)).colour).toBe(scaleHex("#00ff30", 0.4));
    expect(led(padId(0, 5)).colour).toBe("#000000"); // only five fixtures
    withMixer(padId(0, 0));
    expect(r.lx.identifying()).toBeNull();
    tap(sideId(1)); // OUTPUT plain press: never arms
    expect(r.svc.isArmed()).toBe(false);
    withMixer(sideId(1));
    withMixer(padId(0, 0));
    expect(r.lx.identifying()).toBe("par1");
    tap(sideId(0));
    expect(r.lx.identifying()).toBeNull();
  });
});

describe("navigation, safety and parity", () => {
  it("lighting profiles: category Lighting, selector page 3 (Lighting Diagnostics on page 2)", () => {
    const lighting = factoryProfileList().filter((p) => profileCategory(p) === "lighting").map((p) => p.id);
    expect(lighting).toEqual([PROFILE_IDS.lightingDiagnostics, PROFILE_IDS.lightingPerformance, PROFILE_IDS.lightingColours, PROFILE_IDS.lightingDimmer, PROFILE_IDS.lightingScenes, PROFILE_IDS.lightingEffects, PROFILE_IDS.lightingFxMixer, PROFILE_IDS.lightingMixer, PROFILE_IDS.fixtureParameters, PROFILE_IDS.movingHeadPosition, PROFILE_IDS.movingHeadPatterns, PROFILE_IDS.spectrumReactive, PROFILE_IDS.stemReactive, PROFILE_IDS.musicalStructure, PROFILE_IDS.intelligentLighting, PROFILE_IDS.reactiveMixer, PROFILE_IDS.reactivePerformance, PROFILE_IDS.stepSequencer, PROFILE_IDS.patternPerformance, PROFILE_IDS.automation, PROFILE_IDS.clipLauncher, PROFILE_IDS.liveRecorder, PROFILE_IDS.showPerformance, PROFILE_IDS.pixelDisplay, PROFILE_IDS.pixelArtist, PROFILE_IDS.pixelAnimator, PROFILE_IDS.virtualStage, PROFILE_IDS.laserPerformance]);
    tap(topId(TOP.session));
    tap(topId(TOP.down));
    tap(topId(TOP.down));
    tap(padId(1, 0)); // Live Performance FX (after FX Mixer) pushed Lighting Diagnostics to the first row of page 3
    expect(r.lp.activeProfile().id).toBe(PROFILE_IDS.lightingPerformance);
    tap(topId(TOP.user1));
    expect(r.lp.activeProfile().id).toBe(PROFILE_IDS.dj);
  });

  it("opening / switching lighting profiles never arms the output or changes the lights", () => {
    r.lx.selectAll();
    r.lx.setColour("red");
    const before = r.svc.engine.compute(1).slice();
    for (const id of [PROFILE_IDS.lightingPerformance, PROFILE_IDS.lightingColours, PROFILE_IDS.lightingDimmer, PROFILE_IDS.lightingScenes, PROFILE_IDS.lightingDiagnostics, PROFILE_IDS.dj]) r.lp.selectProfile(id);
    expect([...r.svc.engine.compute(1)]).toEqual([...before]);
    expect(r.svc.isArmed()).toBe(false);
  });

  it("a held strobe pad (custom mapping) is released on disconnect", () => {
    r.svc.setSafety({ noRapidFlashing: false }); // new setups restrict flashing (L4D); this test needs it allowed
    const p = r.lp.duplicateProfile(PROFILE_IDS.lightingPerformance, "Mine")!;
    p.banks[0].pads[31] = { action: "lighting.effect", params: { effect: "strobe" } };
    expect(r.lp.saveProfile(p)).toEqual({ ok: true });
    r.lp.selectProfile(p.id);
    press(padId(3, 7));
    expect(r.svc.sound.manualStrobe).toBe(true);
    r.lp.releaseAll("hardware");
    expect(r.svc.sound.manualStrobe).toBe(false);
  });

  it("physical and virtual presses do the same; custom lighting mappings persist and validate", () => {
    r.lp.selectProfile(PROFILE_IDS.lightingPerformance);
    tap(padId(2, 7), "virtual");
    tap(padId(0, 1), "virtual");
    const v = [...r.svc.engine.compute(1)];
    r.lx.release("all");
    tap(padId(2, 7), "hardware");
    tap(padId(0, 1), "hardware");
    expect([...r.svc.engine.compute(1)]).toEqual(v);
    const p = r.lp.duplicateProfile(PROFILE_IDS.lightingScenes, "Gig scenes")!;
    p.banks[0].pads[0] = { action: "lighting.scene", params: { scene: 300, mode: "launch" } };
    const res = r.lp.saveProfile(p);
    expect(res.ok).toBe(false);
  });

  it("the DDJ-SB side is untouched: lighting pads never dispatch deck or mixer actions", () => {
    const seen: string[] = [];
    r.h.bus.on("dispatched", (c) => seen.push(c.action));
    r.lp.selectProfile(PROFILE_IDS.lightingPerformance);
    for (let row = 0; row < 8; row++) for (let col = 0; col < 8; col++) tap(padId(row, col));
    withMixer(padId(7, 7));
    expect(seen.filter((a) => /^(deck|mixer|fx)\./.test(a))).toEqual([]);
  });
});
