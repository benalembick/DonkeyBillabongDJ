/**
 * Phase L2 advanced lighting performance on the real LightingService / DmxEngine / LightingPerformance:
 * parameter registry (from definitions only), colour-wheel matching, effects (deterministic generators,
 * composition and ownership, latched / momentary, master-deck timing, rapid-flashing limits), moving heads
 * (calibration gate, envelope, speed-limited slew, restricted areas, arming), fades from the resolved state,
 * stable fixture slots, presets, scenes with advanced data, profile migration and catalogue parity.
 *
 * Channel map (universe 1): par1 R1 G2 B3 D4 S5 · par2 D10 R11 G12 B13 W14 S15 · bar1 20–31 (4 × RGB) · dim1 40
 * · head1 (generic spot) pan 50/51 tilt 52/53 speed 54 dimmer 55 strobe 56 wheel 57 gobo 58 (no documented ranges)
 * · spot1 (test definition with documented ranges) @70: pan 70/71 tilt 72/73 dimmer 74 wheel 75 gobo 76 zoom 77 prism 78 reset 79.
 * Nothing here touches real lighting hardware (the bridge is fake).
 */
import { beforeEach, describe, expect, it } from "vitest";
import { createLightingRig, RIG, type LightingRig } from "./helpers/lightingHarness";
import { buildParams, continuousToDmx, nearestWheelSlot, PARAMS } from "../src/lighting/performance/parameters";
import { EFFECTS, effectSettings, modulationHz, sampleEffect, shapeToLevel } from "../src/lighting/performance/effects";
import { DEFAULT_CALIBRATION, patternPoint, slew, toAbsolute, toRelative, validateCalibration } from "../src/lighting/performance/movement";
import { assignFixtureSlots } from "../src/lighting/performance/registry";
import { FLASH_GUARD_S } from "../src/lighting/LightingService";
import { LIGHTING_EFFECT_IDS, LIGHTING_PARAM_IDS, actionCatalog } from "../src/core/actions";
import { FACTORY_VERSIONS, PROFILE_IDS, factoryProfile, migrateProfile } from "../src/controllers/launchpad/profiles";
import { padId } from "../src/controllers/launchpad/surface";
import { LAYER_DESK } from "../src/lighting/DmxEngine";
import type { FixtureDef, PatchedFixture } from "../src/lighting/fixtures";
import type { BeatGrid } from "../src/core/engine/DJEngine";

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
        {
          name: "Colour",
          type: "colorWheel",
          capabilities: [
            { min: 0, max: 9, name: "White", colour: "#ffffff" },
            { min: 10, max: 19, name: "Red", colour: "#ff0000" },
            { min: 20, max: 29, name: "Blue", colour: "#0000ff" },
            { min: 30, max: 39, name: "Light green" },
            { min: 40, max: 255, name: "Rainbow auto program" },
          ],
        },
        { name: "Gobo", type: "gobo", capabilities: [{ min: 0, max: 7, name: "Open" }, { min: 8, max: 15, name: "Gobo 1" }, { min: 16, max: 23, name: "Gobo 2" }, { min: 200, max: 255, name: "Gobo shake" }] },
        { name: "Zoom", type: "zoom", reversed: true },
        { name: "Prism", type: "prism", capabilities: [{ min: 0, max: 127, name: "No prism" }, { min: 128, max: 255, name: "3-facet prism" }] },
        { name: "Reset", type: "maintenance", capabilities: [{ min: 0, max: 199, name: "No function" }, { min: 200, max: 255, name: "Reset" }] },
      ],
    },
  ],
};
const SPOT: PatchedFixture = { id: "spot1", name: "Spot 1", defId: "test/spot", mode: "10ch", universe: 1, address: 70, channelCount: 10 };

let r: LightingRig;
const grid = (): BeatGrid => ({ bpm: 120, firstBeat: 0, confidence: 2, source: "analysis" });
/** Advance the clock in 25 ms output ticks. */
const run = (ms: number) => {
  for (let t = 0; t < ms; t += 25) {
    r.h.timers.advance(25);
    r.tick();
  }
};
const stored = (extra: Record<string, unknown> = {}) => ({ version: 1, universes: [{ universe: 1, output: "artnet" }], fixtures: [...RIG, SPOT], customDefs: [SPOT_DEF], armAtStart: false, ...extra });
const led = (id: string) => {
  r.h.frame();
  return r.lp.getFrame()[id];
};
const enableSpot = () => {
  expect(r.lx.saveCalibration("spot1", { enabled: true, panMin: 0.2, panMax: 0.8, tiltMin: 0.3, tiltMax: 0.7, maxSpeed: 4 })).toBeNull();
};

beforeEach(async () => {
  r = await createLightingRig({ stored: stored() });
});

describe("parameter registry (definitions only)", () => {
  it("builds continuous and discrete parameters, excluding service / auto / strobe ranges", () => {
    const spot = r.lx.fixture("spot1")!;
    const ids = spot.params.map((p) => p.id);
    expect(ids).toEqual(["pan", "tilt", "dimmer", "colorWheel", "gobo", "zoom", "prism"]);
    const pan = spot.params.find((p) => p.id === "pan")!;
    expect(pan).toMatchObject({ coarse: 70, fine: 71, kind: "continuous" });
    const wheel = spot.params.find((p) => p.id === "colorWheel")!;
    expect(wheel.options.map((o) => o.name)).toEqual(["White", "Red", "Blue", "Light green"]); // "Rainbow auto program" excluded
    expect(wheel.options[3]).toMatchObject({ colour: "#80ff80", colourFromName: true });
    const gobo = spot.params.find((p) => p.id === "gobo")!;
    expect(gobo.options.map((o) => o.name)).toEqual(["Open", "Gobo 1", "Gobo 2"]); // shake excluded
    expect(gobo.safe).toBe(0);
    expect(spot.params.find((p) => p.id === "zoom")!.reversed).toBe(true);
    // Maintenance (reset) never becomes a parameter.
    expect(ids).not.toContain("maintenance" as never);
  });

  it("undocumented wheels / gobos are unsupported, never invented", () => {
    const head = r.lx.fixture("head1")!;
    expect(head.params.map((p) => p.id)).toEqual(["pan", "tilt", "movementSpeed", "dimmer"]);
    r.lx.selectFixture("head1");
    expect(r.lx.setOption("gobo", 0)).toMatch(/no gobo/i);
  });

  it("16-bit pan/tilt and reversed channels map correctly", () => {
    const [pan] = buildParams([{ address: 1, type: "pan", label: "Pan" }, { address: 2, type: "panFine", label: "Pan fine" }]);
    expect(continuousToDmx(pan, 0.5)).toEqual([[1, 128], [2, 0]]);
    expect(continuousToDmx(pan, 1)).toEqual([[1, 255], [2, 255]]);
    const [zoom] = buildParams([{ address: 5, type: "zoom", label: "Zoom", reversed: true }]);
    expect(continuousToDmx(zoom, 1)).toEqual([[5, 0]]);
  });

  it("nearest colour-wheel slot is flagged approximate when far", () => {
    const wheel = r.lx.fixture("spot1")!.params.find((p) => p.id === "colorWheel")!;
    expect(nearestWheelSlot(wheel, "#ff0000")).toEqual({ index: 1, approximate: false });
    expect(nearestWheelSlot(wheel, "#ff8000")).toMatchObject({ approximate: true });
  });

  it("setParam / setOption change only supporting fixtures and reach the right channels", () => {
    r.lx.selectAll();
    expect(r.lx.setParam("zoom", 1)).toBeNull();
    expect(r.out(77)).toBe(0); // reversed: wide = 0
    expect(r.lx.setOption("gobo", 1)).toBeNull();
    expect(r.out(76)).toBe(12); // middle of "Gobo 1" (8–15)
    expect(r.lx.setOption("prism", "3-facet prism")).toBeNull();
    expect(r.out(78)).toBe(192);
    expect(r.out(79)).toBe(0); // reset channel never driven
    const st = r.lx.paramStatus("zoom");
    expect(st.supported.map((f) => f.id)).toEqual(["spot1"]);
    expect(st.value).toBe(1);
    r.lx.resetParam("gobo");
    expect(r.out(76)).toBe(4); // "Open"
  });

  it("a colour on a colour-wheel fixture picks the nearest documented slot (discrete, no sweep)", () => {
    r.lx.selectFixture("spot1");
    expect(r.lx.setColour("red")).toBeNull();
    expect(r.out(75)).toBe(15); // "Red" 10–19
    r.lx.setColour("orange");
    expect(r.lx.recentMessages()[0]).toMatch(/approximate/);
  });

  it("UV respects the UV limit", () => {
    r.svc.setSafety({ uvMax: 0.5 });
    r.svc.saveFixture({ id: "uv1", name: "UV PAR", defId: "generic/rgbwauv-par", mode: "8-channel (dimmer + RGBWA-UV + strobe)", universe: 1, address: 100, channelCount: 8 }, true);
    r.lx.selectFixture("uv1");
    r.lx.setParam("uv", 1);
    expect(r.out(106)).toBe(128);
  });

  it("parameter ids stay in step with the catalogue", () => {
    const continuous = PARAMS.filter((p) => p.kind === "continuous" && !["dimmer", "red", "green", "blue"].includes(p.id)).map((p) => p.id);
    expect(LIGHTING_PARAM_IDS.map(([id]) => id).sort()).toEqual([...continuous].sort());
    expect(LIGHTING_EFFECT_IDS.map(([id]) => id)).toEqual(EFFECTS.map((e) => e.type));
    const cat = actionCatalog();
    for (const id of ["lighting.scene128", "lighting.group64.select", "lighting.fixture128.select", "lighting.fixture1.dimmer", "lighting.fx.rainbow", "lighting.fxpreset64", "lighting.position64", "lighting.param.zoom", "lighting.move.centre"]) expect(cat.has(id), id).toBe(true);
  });
});

describe("effect generators", () => {
  it("are deterministic (same seed, phase and fixture → same value) and bounded", () => {
    for (const e of EFFECTS) {
      const s = effectSettings(e.type, { seed: 7 });
      for (const c of [0, 0.13, 0.5, 2.7]) {
        const a = sampleEffect(e.type, s, 1, 4, c, c);
        const b = sampleEffect(e.type, s, 1, 4, c, c);
        expect(a).toEqual(b);
        if (a.shape !== undefined) expect(a.shape).toBeGreaterThanOrEqual(0), expect(a.shape).toBeLessThanOrEqual(1);
        if (a.move) expect(Math.abs(a.move.x)).toBeLessThanOrEqual(1), expect(Math.abs(a.move.y)).toBeLessThanOrEqual(1);
      }
    }
  });

  it("brightness stays within min..max; intensity 0 = steady max", () => {
    const s = effectSettings("pulse", { min: 0.2, max: 0.8 });
    for (let x = 0; x <= 1; x += 0.1) {
      const v = shapeToLevel(s, x);
      expect(v).toBeGreaterThanOrEqual(0.2 - 1e-9);
      expect(v).toBeLessThanOrEqual(0.8 + 1e-9);
    }
    expect(shapeToLevel({ ...s, intensity: 0 }, 0)).toBe(0.8);
  });

  it("default speeds keep brightness modulation slow (no strobe-like defaults)", () => {
    for (const e of EFFECTS) expect(modulationHz(e.type, effectSettings(e.type), 140)).toBeLessThanOrEqual(5);
  });
});

describe("effects layer", () => {
  it("runs on the selection, composes over the base look, and stops cleanly", () => {
    r.lx.selectFixture("par1");
    r.lx.setColour("red");
    r.lx.setLevel(1);
    expect(r.lx.startEffect("pulse", { settings: { speed: { unit: "seconds", value: 1 }, min: 0, max: 1 } })).toBeNull();
    const seen = new Set<number>();
    for (let i = 0; i < 40; i++) {
      run(25);
      seen.add(r.out(4));
    }
    expect(seen.size).toBeGreaterThan(10); // the dimmer moves
    expect(r.out(1)).toBe(255); // colour untouched
    r.lx.stopEffects("all");
    run(25);
    expect(r.out(4)).toBe(255); // back to the base level — nothing stale
  });

  it("follows the master deck's beats (half the BPM → half the phase advance)", async () => {
    r.h.engine.setBeatGrid(0, grid());
    r.h.bus.send("deck1.master");
    r.h.bus.send("deck1.play");
    r.lx.selectFixture("par1");
    r.lx.startEffect("pulse", { settings: { speed: { unit: "beats", value: 4 } } });
    const id = r.lx.runningEffects()[0].id;
    const phase = () => (r.lx as unknown as { effectPhase: Map<string, { cycles: number }> }).effectPhase.get(id)!.cycles;
    const p0 = phase();
    // play advances both the deck and the lighting clock together
    for (let i = 0; i < 40; i++) {
      r.h.play(25);
      r.tick();
    }
    expect(phase() - p0).toBeCloseTo(2 / 4, 1); // 1 s at 120 BPM = 2 beats = half a 4-beat cycle
  });

  it("a newer effect replaces older ones driving the same thing; a manual change takes fixtures out", () => {
    r.lx.selectAll();
    r.lx.startEffect("pulse");
    r.lx.startEffect("chase");
    expect(r.lx.runningEffects().map((e) => e.type)).toEqual(["chase"]);
    r.lx.startEffect("rainbow");
    expect(r.lx.runningEffects().map((e) => e.type)).toEqual(["chase", "rainbow"]);
    r.lx.selectFixture("par1");
    r.lx.setColour("blue");
    expect(r.lx.runningEffects().find((e) => e.type === "rainbow")!.targets).not.toContain("par1");
    run(25);
    expect([r.out(1), r.out(2), r.out(3)]).toEqual([0, 0, 255]);
  });

  it("momentary effects stop on release, owner disconnect and profile change — never restoring old values", () => {
    r.lx.selectFixture("par1");
    r.lx.setLevel(0.5);
    r.lx.startEffect("pulse", { mode: "momentary", owner: "launchpad:hardware" });
    expect(r.lx.runningEffects()).toHaveLength(1);
    r.lx.releaseOwner("launchpad:hardware");
    expect(r.lx.runningEffects()).toHaveLength(0);
    run(25);
    expect(r.out(4)).toBe(128);
    // Launchpad hold pad (Lighting Effects, Mixer + pad = hold): released with the pad, and with a profile change.
    r.lp.selectProfile(PROFILE_IDS.lightingEffects);
    r.lx.startEffect("sparkle", { mode: "momentary", owner: "launchpad:virtual" });
    r.lp.selectProfile(PROFILE_IDS.lightingPerformance);
    expect(r.lx.runningEffects()).toHaveLength(0);
  });

  it("Launchpad: press latches, Mixer + press holds while pressed", () => {
    r.lp.selectProfile(PROFILE_IDS.lightingEffects);
    r.lx.selectAll();
    r.lp.input(padId(1, 0), true, "hardware");
    r.lp.input(padId(1, 0), false, "hardware");
    expect(r.lx.runningEffects().map((e) => [e.type, e.mode])).toEqual([["pulse", "latched"]]);
    r.lp.input(padId(1, 0), true, "hardware");
    r.lp.input(padId(1, 0), false, "hardware");
    expect(r.lx.runningEffects()).toHaveLength(0);
    r.lp.input("top:7", true, "hardware"); // Mixer
    r.lp.input(padId(1, 2), true, "hardware");
    expect(r.lx.runningEffects().map((e) => [e.type, e.mode])).toEqual([["chase", "momentary"]]);
    r.lp.input(padId(1, 2), false, "hardware");
    r.lp.input("top:7", false, "hardware");
    expect(r.lx.runningEffects()).toHaveLength(0);
  });

  it("quantised launch waits for the boundary on the shared scheduler", () => {
    r.h.engine.setBeatGrid(0, grid());
    r.h.bus.send("deck1.master");
    r.h.bus.send("deck1.play");
    r.h.audio.positions[0] = 10.1;
    r.lx.setSettings({ quantize: "1bar" });
    r.lx.selectFixture("par1");
    r.lx.startEffect("pulse", { source: "test" });
    expect(r.lx.effectState("pulse")).toBe("queued");
    expect(r.lx.runningEffects()).toHaveLength(0);
    r.h.play(2000);
    expect(r.lx.runningEffects()).toHaveLength(1);
  });

  it("owned fixtures are skipped unless MANUAL; blackout overrides effects", () => {
    r.svc.setSound({ enabled: true, fixtures: ["par1"] });
    r.lx.selectFixture("par1");
    expect(r.lx.startEffect("pulse")).toMatch(/Sound-to-light controls/);
    r.lx.setManualOverride(true);
    expect(r.lx.startEffect("pulse")).toBeNull();
    r.svc.setBlackout(true);
    run(50);
    expect([...r.svc.engine.compute(1)].every((v) => v === 0)).toBe(true);
  });

  it("effects in preview never reach the output", () => {
    r.lx.selectFixture("par1");
    r.lx.setPreview(true);
    r.lx.startEffect("rainbow");
    run(200);
    expect(r.out(1) + r.out(2) + r.out(3)).toBe(0);
    expect(r.lx.resolvedLook("par1", "preview")?.colour).toBeDefined();
    r.lx.setPreview(false);
    expect(r.lx.runningEffects()).toHaveLength(0);
  });

  it("FX Mixer edits the focused effect (or the next one's defaults)", () => {
    r.lx.selectFixture("par1");
    r.lx.setFx("speed", 2);
    r.lx.startEffect("pulse");
    expect(r.lx.focusedFx()!.settings.speed.value).toBe(2);
    r.lx.setFx("intensity", 0.3);
    expect(r.lx.focusedFx()!.settings.intensity).toBe(0.3);
    r.lx.fxControl("speed.double");
    expect(r.lx.focusedFx()!.settings.speed.value).toBe(1);
    r.lx.setFx("min", 0.9);
    expect(r.lx.focusedFx()!.settings.max).toBeGreaterThanOrEqual(0.9);
  });

  it("no rapid flashing slows effects and the final-output guard limits light-channel slew", () => {
    r.svc.setSafety({ noRapidFlashing: true });
    r.lx.selectFixture("par1");
    r.lx.startEffect("pulse", { settings: { speed: { unit: "seconds", value: 0.05 } } }); // 20 Hz requested
    const id = r.lx.runningEffects()[0].id;
    const phase = () => (r.lx as unknown as { effectPhase: Map<string, { cycles: number }> }).effectPhase.get(id)!.cycles;
    const p0 = phase();
    run(1000);
    expect(phase() - p0).toBeLessThanOrEqual(2.05); // ≤ 2 cycles per second
    // Guard: a 0 → 255 jump on a light channel takes ≥ FLASH_GUARD_S.
    const frame = new Uint8Array(512);
    r.svc.guardFlashing(1, frame.slice(), 0.025);
    frame[3] = 255;
    const out = r.svc.guardFlashing(1, frame.slice(), 0.025);
    expect(out[3]).toBeLessThanOrEqual(Math.ceil((255 * 0.025) / FLASH_GUARD_S));
    expect(out[49]).toBe(0);
    // Position channels (not light output) are not limited.
    const pan = new Uint8Array(512);
    pan[49] = 255;
    expect(r.svc.guardFlashing(1, pan, 0.025)[49]).toBe(255);
    // Blackout bypasses the guard.
    r.svc.setBlackout(true);
    expect(r.svc.guardFlashing(1, new Uint8Array(512), 0.025)[3]).toBe(0);
  });
});

describe("moving heads", () => {
  it("uncalibrated heads never move; calibration must be enabled and valid", () => {
    r.svc.arm();
    r.lx.selectFixture("spot1");
    expect(r.lx.setPosition(1, 1)).toMatch(/Not calibrated/);
    expect(r.lx.saveCalibration("spot1", { enabled: true, panMin: 0.6, panMax: 0.5 })).toMatch(/minimum below the maximum/);
    expect(validateCalibration({ ...DEFAULT_CALIBRATION, enabled: false })).toMatch(/not enabled/);
    expect(r.lx.startEffect("circle")).toMatch(/Not calibrated/);
    expect(r.out(70)).toBe(0);
  });

  it("refuses movement while the output is disarmed", () => {
    enableSpot();
    r.lx.selectFixture("spot1");
    expect(r.lx.setPosition(0.5, 0.5)).toMatch(/output armed/);
  });

  it("positions are envelope-relative, slew at the speed limit and never leave the envelope", () => {
    enableSpot();
    r.svc.arm();
    r.lx.selectFixture("spot1");
    expect(r.lx.setPosition(1, 1)).toBeNull();
    run(25);
    const first = r.out(70);
    expect(first).toBeLessThan(Math.round(0.8 * 255)); // not there yet (slew)
    run(2000);
    const pan16 = (r.out(70) << 8) | r.out(71);
    expect(pan16 / 65535).toBeCloseTo(0.8, 3); // panMax
    const tilt16 = (r.out(72) << 8) | r.out(73);
    expect(tilt16 / 65535).toBeCloseTo(0.7, 3);
    expect(toAbsolute({ ...DEFAULT_CALIBRATION, invertPan: true }, 0, 0.5).pan).toBe(DEFAULT_CALIBRATION.panMax);
    const rel = toRelative(DEFAULT_CALIBRATION, 0.75, 0.3);
    expect(rel).toEqual({ u: 1, v: 0 });
  });

  it("restricted areas are never entered; patterns hold at the edge", () => {
    expect(r.lx.saveCalibration("spot1", { enabled: true, maxSpeed: 4, restricted: [{ u0: 0.8, u1: 1, v0: 0, v1: 1 }] })).toBeNull();
    r.svc.arm();
    r.lx.selectFixture("spot1");
    expect(r.lx.setPosition(0.9, 0.5)).toMatch(/restricted/);
    expect(patternPoint({ u: 0.9, v: 0.5 }, { u: 1, v: 1 }, { x: 1, y: 0 }).constrained).toBe(true);
    expect(slew({ u: 0, v: 0 }, { u: 1, v: 0 }, 0.1)).toEqual({ u: 0.1, v: 0 });
  });

  it("movement patterns stay inside the envelope", () => {
    enableSpot();
    r.svc.arm();
    r.lx.selectFixture("spot1");
    expect(r.lx.startEffect("circle", { settings: { speed: { unit: "seconds", value: 1 } } })).toBeNull();
    for (let i = 0; i < 80; i++) {
      run(25);
      const pan = ((r.out(70) << 8) | r.out(71)) / 65535;
      const tilt = ((r.out(72) << 8) | r.out(73)) / 65535;
      expect(pan).toBeGreaterThanOrEqual(0.2 - 1e-3);
      expect(pan).toBeLessThanOrEqual(0.8 + 1e-3);
      expect(tilt).toBeGreaterThanOrEqual(0.3 - 1e-3);
      expect(tilt).toBeLessThanOrEqual(0.7 + 1e-3);
    }
  });

  it("position presets store and recall calibrated heads; import never moves anything", () => {
    enableSpot();
    r.svc.arm();
    r.lx.selectFixture("spot1");
    r.lx.setPosition(0.25, 0.75);
    run(2000);
    expect(r.lx.capturePositionPreset(1)).toBeNull();
    r.lx.setPosition(0.5, 0.5);
    run(2000);
    expect(r.lx.recallPositionPreset(1)).toBeNull();
    run(2000);
    expect(r.lx.positionOf("spot1")!.u).toBeCloseTo(0.25, 2);
    const text = r.lx.exportPositionPresets();
    const before = r.out(70);
    const res = r.lx.importPositionPresets(text);
    expect(res.added).toBe(1);
    run(25);
    expect(r.out(70)).toBe(before);
  });
});

describe("fades, scenes, presets, slots", () => {
  it("a fade starts from what the desk shows (resolved state), not from black", () => {
    r.svc.engine.setChannel(LAYER_DESK, 1, 4, 200); // desk sets par1's dimmer
    r.lx.selectFixture("par1");
    r.lx.setSettings({ fadeMs: 1000 });
    r.lx.setLevel(0);
    r.h.timers.advance(10);
    r.tick();
    expect(r.out(4)).toBeGreaterThan(150); // starts near 200, not 0
    run(1100);
    expect(r.out(4)).toBe(0);
  });

  it("discrete options snap at the start of a scene fade (never sweep)", () => {
    r.lx.selectFixture("spot1");
    r.lx.setOption("gobo", 0);
    r.lx.captureScene(1, { name: "Open" });
    r.lx.setOption("gobo", 2);
    r.lx.captureScene(2, { name: "G2" });
    r.lx.launchScene(1);
    const scenes = r.lx.scenes();
    r.lx.saveScene({ ...scenes.find((s) => s.slot === 2)!, fadeMs: 2000 });
    r.lx.launchScene(2);
    r.h.timers.advance(10);
    r.tick();
    expect(r.out(76)).toBe(20); // already "Gobo 2"
  });

  it("scenes store parameters, options and effects; import validates them", () => {
    r.lx.selectAll();
    r.lx.setParam("zoom", 0.25);
    r.lx.startEffect("rainbow");
    expect(r.lx.captureScene(3, { name: "Rich" })).toBeNull();
    const s = r.lx.sceneBySlot(3)!;
    expect(s.looks.spot1.params?.zoom).toBe(0.25);
    expect(s.fx?.map((e) => e.type)).toEqual(["rainbow"]);
    r.lx.release("all");
    r.lx.launchScene(3);
    expect(r.lx.runningEffects().map((e) => e.type)).toEqual(["rainbow"]);
    const res = r.lx.importScenes(JSON.stringify({ schema: "dbdj.lighting-scenes/1", scenes: [{ name: "Bad", looks: { spot1: { params: { zoom: 7, bogus: 1 }, options: { gobo: 5 } } }, fx: [{ type: "nope" }, { type: "pulse", targets: ["ghost", "par1"], settings: { min: 2 } }] }] }));
    expect(res.added).toBe(1);
    const imported = r.lx.scenes().find((x) => x.name === "Bad")!;
    expect(imported.looks.spot1).toEqual({ params: { zoom: 1 } });
    expect(imported.fx).toHaveLength(1);
    expect(imported.fx![0].targets).toEqual(["par1"]);
    expect(imported.fx![0].settings.min).toBe(1);
  });

  it("old (L1) scenes still launch", () => {
    r.lx.saveScene({ id: "old", slot: 9, name: "Old", category: "Custom", colour: "#ff0000", kind: "full", looks: { par1: { colour: "#ff0000", dimmer: 1 } }, fadeMs: 0 });
    expect(r.lx.launchScene(9)).toBeNull();
    expect(r.out(1)).toBe(255);
  });

  it("effect presets: capture the focused effect into an empty pad, toggle, import without starting", () => {
    r.lx.selectFixture("par1");
    r.lx.startEffect("sine", { settings: { speed: { unit: "beats", value: 8 } } });
    expect(r.lx.captureEffectPreset(1)).toBeNull();
    expect(r.lx.captureEffectPreset(1)).toMatch(/already holds/);
    r.lx.stopEffects("all");
    expect(r.lx.triggerEffectPreset(1)).toBeNull();
    expect(r.lx.runningEffects()[0].settings.speed.value).toBe(8);
    r.lx.triggerEffectPreset(1);
    expect(r.lx.runningEffects()).toHaveLength(0);
    const res = r.lx.importEffectPresets(r.lx.exportEffectPresets());
    expect(res.added).toBe(1);
    expect(r.lx.runningEffects()).toHaveLength(0);
  });

  it("fixture slots are stable when fixtures are added or removed", () => {
    const before = Object.fromEntries(r.lx.fixtures().map((f) => [f.id, f.slot]));
    expect(before).toMatchObject({ par1: 1, par2: 2, bar1: 3, dim1: 4, head1: 5, spot1: 6 });
    r.svc.removeFixture("par2");
    r.svc.saveFixture({ id: "new1", name: "New", defId: "generic/dimmer", mode: "1-channel", universe: 1, address: 200, channelCount: 1 }, true);
    const after = Object.fromEntries(r.lx.fixtures().map((f) => [f.id, f.slot]));
    expect(after).toMatchObject({ par1: 1, bar1: 3, dim1: 4, head1: 5, spot1: 6, new1: 2 });
    expect(r.lx.fixtureBySlot(3)!.id).toBe("bar1");
    expect(assignFixtureSlots(["a", "b"], { b: 1 })).toEqual({ b: 1, a: 2 });
  });
});

describe("profiles", () => {
  it("Lighting Performance v1 edits migrate to v2 (row 4 effects), user changes kept", () => {
    const v1 = structuredClone(factoryProfile(PROFILE_IDS.lightingPerformance, 1)!) as ReturnType<typeof factoryProfile> & object;
    v1.banks[0].pads[3 * 8 + 6] = { action: "lighting.colour", params: { colour: "red" } }; // user edit
    const m = migrateProfile({ ...v1, factoryVersion: 1 });
    expect(m.factoryVersion).toBe(FACTORY_VERSIONS[PROFILE_IDS.lightingPerformance]);
    expect(m.banks[0].pads[3 * 8 + 0]).toMatchObject({ action: "lighting.fx", params: { effect: "static" } });
    expect(m.banks[0].pads[3 * 8 + 6]).toEqual({ action: "lighting.colour", params: { colour: "red" } });
  });

  it("Lighting Colours v1 gains the wheel · special bank", () => {
    const v1 = structuredClone(factoryProfile(PROFILE_IDS.lightingColours, 1)!);
    expect(v1.banks).toHaveLength(1);
    const m = migrateProfile({ ...v1, factoryVersion: 1 });
    expect(m.banks).toHaveLength(2);
    expect(m.banks[1].name).toBe("Wheel · special");
  });

  it("position surface pads move calibrated heads; uncalibrated = dark", () => {
    r.lp.selectProfile(PROFILE_IDS.movingHeadPosition);
    r.lx.selectFixture("spot1");
    expect(led(padId(0, 7)).colour).toBe("#000000");
    enableSpot();
    r.svc.arm();
    r.lp.input(padId(0, 7), true, "hardware");
    r.lp.input(padId(0, 7), false, "hardware");
    expect(r.lx.resolvedLook("spot1")!.params).toMatchObject({ pan: 1, tilt: 1 });
  });

  it("Fixture Parameters: wheel slot pads show the documented slot colour", () => {
    r.lp.selectProfile(PROFILE_IDS.fixtureParameters);
    r.lx.selectFixture("spot1");
    r.lp.input(padId(0, 1), true, "hardware");
    r.lp.input(padId(0, 1), false, "hardware");
    expect(r.out(75)).toBe(15);
    expect(led(padId(0, 1)).colour).toBe("#ff0000");
    expect(led(padId(0, 7)).colour).toBe("#000000"); // no 8th slot documented
  });
});
