/** LS5: Virtual Stage laser state — DMX decoding, preview shape, and the stage-fixture render state. No output. */
import { describe, expect, it } from "vitest";
import { decodeLaserDmx, SCAN_HALF_ANGLE_DEG } from "../src/laser/stageState";
import { dmxForState } from "../src/laser/liveOutput";
import { PES_MONO_PROFILE, PES_MULTI_PROFILE } from "../src/laser/pes";
import { lookFromState, StagePreviewDriver, type StagePort } from "../src/laser/stagePreview";
import type { EvalState } from "../src/laser/effects/evaluator";

const st = (over: Partial<EvalState["params"]> = {}, pattern: string | null = "virtual/star"): EvalState =>
  ({ params: { pattern: "", colour: "#ff0000", rotation: 0, flipH: false, flipV: false, posH: 0, posV: 0, size: 0.8, zoom: 0.5, patternAnim: 1, blackout: false, ...over } as EvalState["params"], pattern, activeLayers: [], warnings: [], local: 0, phase: 0, beat: 0 });
const universe = (address: number, vals: Map<number, number>) => { const u = new Uint8Array(512); for (const [off, v] of vals) u[address - 1 + off - 1] = v; return u; };

describe("LS5 laser stage state", () => {
  it("decodes what liveOutput sends (round trip): emitting, slot, position, colour", () => {
    const sent = dmxForState(PES_MULTI_PROFILE, st({ posH: 0.5, posV: -0.5 }, `${PES_MULTI_PROFILE.id}#5`));
    const d = decodeLaserDmx(PES_MULTI_PROFILE, universe(20, sent), 20);
    expect(d.laser.emitting).toBe(true);
    expect(d.brightness).toBe(1);
    expect(d.slot).toBe(5);
    expect(d.pan).toBeGreaterThan(0.5);
    expect(d.tilt).toBeLessThan(0.5);
    expect(d.laser.shapeKnown).toBe(false); // fixture pattern geometry is unknown — never invented
    expect(d.laser.paths).toEqual([]);
    expect(d.laser.scanDeg).toBe(SCAN_HALF_ANGLE_DEG);
  });
  it("CH1 off range, the ambiguous 64 and the auto/sound ranges are not 'emitting' (multicolour)", () => {
    for (const v of [0, 30, 63, 64, 128, 200, 255]) {
      const d = decodeLaserDmx(PES_MULTI_PROFILE, universe(1, new Map([[1, v]])), 1);
      expect(d.laser.emitting, `CH1=${v}`).toBe(false);
      expect(d.brightness).toBe(0);
    }
    expect(decodeLaserDmx(PES_MULTI_PROFILE, universe(1, new Map([[1, 65]])), 1).laser.emitting).toBe(true);
    expect(decodeLaserDmx(PES_MONO_PROFILE, universe(1, new Map([[1, 64]])), 1).laser.emitting).toBe(true);
  });
  it("blackout state decodes as dark", () => {
    const d = decodeLaserDmx(PES_MULTI_PROFILE, universe(5, dmxForState(PES_MULTI_PROFILE, st({ blackout: true }))), 5);
    expect(d.laser.emitting).toBe(false);
  });
  it("mono profile has no colour channel: default green", () => {
    expect(decodeLaserDmx(PES_MONO_PROFILE, universe(1, new Map([[1, 96]])), 1).colour).toBe("#40ff70");
  });
});

describe("LS5 effect shape on the stage", () => {
  const shape = () => [{ pts: [[0, -1], [1, 1], [-1, 1]] as [number, number][], closed: true }];
  it("lookFromState adds the shape only when a shape function is supplied and returns paths", () => {
    expect(lookFromState(st())).not.toHaveProperty("laserShape");
    const l = lookFromState(st({ size: 1 }), shape);
    expect(l.laserShape?.paths).toHaveLength(1);
    expect(l.laserShape?.size).toBe(1);
    expect(lookFromState(st(), () => [])).not.toHaveProperty("laserShape");
    expect(lookFromState(null, shape)).toEqual({ enabled: true, intensity: 0 });
  });
  it("StagePreviewDriver passes the shape into the stage test look", () => {
    const looks: Record<string, unknown> = {};
    const port: StagePort = { renderState: () => [{ id: "s1", kind: "laser" }], setTestLook: (id, p) => { looks[id] = p; }, clearTestLook: () => undefined };
    new StagePreviewDriver(port, 66, shape).apply(st());
    expect((looks.s1 as { laserShape?: unknown }).laserShape).toBeTruthy();
  });
});

// ───────────── integration: a patched laser on a real VirtualStage ─────────────
import { beforeEach } from "vitest";
import { createLightingRig } from "./helpers/lightingHarness";
import { VirtualStage } from "../src/lighting/stage/VirtualStage";
import { PES_MULTI_ID } from "../src/laser/pes";
import type { PatchedFixture } from "../src/lighting/fixtures";

class MemoryStorage { private d = new Map<string, string>(); getItem(k: string) { return this.d.get(k) ?? null; } setItem(k: string, v: string) { this.d.set(k, v); } removeItem(k: string) { this.d.delete(k); } clear() { this.d.clear(); } }
beforeEach(() => Object.defineProperty(globalThis, "localStorage", { value: new MemoryStorage(), configurable: true }));

describe("LS5 VirtualStage draws a patched laser from its real DMX", () => {
  it("shows emitting only while CH1 is in the pattern-control range; blackout darkens it", async () => {
    const f: PatchedFixture = { id: "L", name: "My laser", defId: PES_MULTI_ID, mode: PES_MULTI_PROFILE.mode.name, universe: 1, address: 50, channelCount: 9 };
    const rig = await createLightingRig({ fixtures: [f] });
    const stage = new VirtualStage(rig.svc);
    expect(stage.addPatchedToActive(["L"])).toBe(1);
    const get = () => stage.renderState().find((x) => x.kind === "laser");
    expect(get()?.laser?.emitting).toBe(false);
    rig.svc.engine.setChannel("desk", 1, 50, 96); // CH1
    rig.svc.engine.setChannel("desk", 1, 52, 40); // CH3 rotation
    const on = get();
    expect(on?.status).toBe("logical");
    expect(on?.laser?.emitting).toBe(true);
    expect(on?.laser?.source).toBe("dmx");
    expect(on?.brightness).toBe(1);
    expect(on?.laser?.rotationDeg).toBeGreaterThan(0);
    rig.svc.engine.setBlackout?.(true);
    expect(get()?.brightness).toBe(0);
  });
  it("an effect-preview test look carries its shape to the stage laser", async () => {
    const rig = await createLightingRig({ fixtures: [] });
    const stage = new VirtualStage(rig.svc);
    const l = stage.addFixture(null, "Virtual laser", "laser", { kind: "laser" });
    stage.setTestLook(l.id, { enabled: true, intensity: 1, colour: "#00ff00", laserShape: { paths: [{ pts: [[0, 0], [1, 1]], closed: false }], size: 0.8 } });
    const r = stage.renderState().find((x) => x.id === l.id);
    expect(r?.status).toBe("test");
    expect(r?.laser).toMatchObject({ shapeKnown: true, emitting: true, source: "preview" });
  });
});
