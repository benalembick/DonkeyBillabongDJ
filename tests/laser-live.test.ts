import { describe, expect, it } from "vitest";
import { createLightingRig } from "./helpers/lightingHarness";
import { LaserOutputPolicy, type LaserRigFixture } from "../src/laser/policy";
import { LaserLiveDriver, dmxForState } from "../src/laser/liveOutput";
import { PES_MULTI_PROFILE, PES_MONO_PROFILE } from "../src/laser/pes";
import { DmxEngine, LAYER_DESK, LAYER_INPUT, LAYER_LASER } from "../src/lighting/DmxEngine";
import type { EvalState } from "../src/laser/effects/evaluator";

const fx: LaserRigFixture = { id: "L1", name: "PES", universe: 1, address: 10, channelCount: 9, defId: "x", profileId: PES_MULTI_PROFILE.id, dark: [], conflict: false };
const st = (over: Partial<EvalState["params"]> = {}, pattern: string | null = `${PES_MULTI_PROFILE.id}#5`): EvalState =>
  ({ params: { pattern: "", colour: "#ff0000", rotation: 90, flipH: false, flipV: false, posH: 0, posV: 0, size: 0.8, zoom: 0.5, patternAnim: 1, blackout: false, ...over } as EvalState["params"], pattern, activeLayers: [], warnings: [], local: 0, phase: 0, beat: 0 });

describe("operator-managed laser output", () => {
  it("opens for a patched laser once armed + output configured, with no verification or authorisation", () => {
    const p = new LaserOutputPolicy({ emissionSupported: true, operatorManaged: true });
    p.setRig([fx], "k", [1]);
    expect(p.isOpen("L1")).toBe(false); // not armed yet
    p.noteArmed(true);
    expect(p.isOpen("L1")).toBe(true);
    expect(p.statusOf("L1")?.authorised).toBe(true);
  });

  it("lets the desk layer drive laser channels, and blackout still darkens them", () => {
    const e = new DmxEngine();
    const p = new LaserOutputPolicy({ emissionSupported: true, operatorManaged: true });
    p.setRig([fx], "k", [1]);
    p.noteArmed(true);
    e.setChannels(LAYER_DESK, 1, [[10, 100], [11, 50]]);
    const out = p.apply(1, e.compute(1).slice(), e, false);
    expect(out[9]).toBe(100);
    expect(out[10]).toBe(50);
    const dark = p.apply(1, e.compute(1).slice(), e, true);
    expect(dark[9]).toBe(0);
  });

  it("the default policy stays closed (tests and any caller that does not opt in)", () => {
    const p = new LaserOutputPolicy();
    p.setRig([fx], "k", [1]);
    p.noteArmed(true);
    expect(p.isOpen("L1")).toBe(false);
  });
});

describe("LaserLiveDriver mapping", () => {
  it("never sends the ambiguous CH1 value 64 and uses pattern control (96) when emitting", () => {
    const m = dmxForState(PES_MULTI_PROFILE, st());
    expect(m.get(1)).toBe(96);
    expect(m.get(1)).not.toBe(64);
  });
  it("blackout / no state → every channel at its dark value", () => {
    for (const s of [null, st({ blackout: true })]) {
      const m = dmxForState(PES_MULTI_PROFILE, s);
      expect([...m.values()].every((v) => v === 0)).toBe(true);
      expect(m.size).toBe(9);
    }
  });
  it("maps pattern slot, rotation, colour into the documented ranges", () => {
    const m = dmxForState(PES_MULTI_PROFILE, st());
    expect(m.get(2)).toBeGreaterThan(30); // slot 5 of 25 → ≈ 46
    expect(m.get(2)).toBeLessThan(60);
    expect(m.get(3)).toBe(32); // 90° of 360 → 0–127 select range
    expect(m.get(9)).toBeLessThanOrEqual(127);
  });
  it("mono profile has no colour channel and still emits CH1 pattern control", () => {
    const m = dmxForState(PES_MONO_PROFILE, st({}, `${PES_MONO_PROFILE.id}#1`));
    expect(m.get(1)).toBe(96);
    expect(m.has(9)).toBe(false);
  });
  it("driver writes to the laser layer at the patched address and goes dark on stop", () => {
    const e = new DmxEngine();
    const d = new LaserLiveDriver({ engine: e, isArmed: () => true, getConfig: () => ({ fixtures: [{ id: "L1", universe: 1, address: 10, channelCount: 9, defId: PES_MULTI_PROFILE.id }] }) });
    expect(d.apply(st())).toBe(1);
    expect(e.getLayerValue(LAYER_LASER, 1, 10)).toBe(96);
    d.stop();
    expect(e.getLayerValue(LAYER_LASER, 1, 10)).toBe(0);
  });
});

describe("operator-managed: what can reach a patched laser (the wording in the UI states this)", () => {
  const laser = { id: "L1", name: "PES", defId: "pes/motoreightm01-multi-9ch", mode: "", universe: 1, address: 100, channelCount: 9 };
  const make = async () => {
    const policy = new LaserOutputPolicy({ emissionSupported: true, operatorManaged: true });
    const rig = await createLightingRig({ fixtures: [], laserPolicy: policy });
    const def = rig.svc.defs.find((d) => d.id === laser.defId)!;
    expect(rig.svc.saveFixture({ ...laser, mode: def.modes[0].name }, true).ok).toBe(true);
    rig.svc.arm();
    const sent = () => { rig.tick(); return rig.bridge.frames.at(-1)!.data; };
    return { rig, sent };
  };

  it("desk faders and incoming Art-Net reach the output; blackout darkens both", async () => {
    const { rig, sent } = await make();
    rig.svc.setDesk(1, 101, 80);
    const input = new Uint8Array(512);
    input[101] = 90;
    rig.svc.engine.writeLayer(LAYER_INPUT, 1, input);
    expect([sent()[100], sent()[101]]).toEqual([80, 90]);
    rig.svc.engine.setBlackout(true);
    expect([sent()[100], sent()[101]]).toEqual([0, 0]);
  });

  it("Full On skips lasers and the performance controls exclude them", async () => {
    const { rig, sent } = await make();
    rig.svc.deskFullOn(1);
    expect([...sent().slice(99, 108)]).toEqual(new Array(9).fill(0));
    expect(rig.lx.fixtures().find((f) => f.id === "L1")?.excluded).toMatch(/Laser/);
  });
});
