import { describe, expect, it } from "vitest";
import { createLightingRig, type LightingRig } from "../helpers/lightingHarness";
import type { PatchedFixture } from "../../src/lighting/fixtures";
import { VirtualStage } from "../../src/lighting/stage/VirtualStage";
import { PixelStudio } from "../../src/lighting/pixel/PixelStudio";

function time(n: number, fn: (i: number) => void): number {
  for (let i = 0; i < Math.min(100, n); i++) fn(i);
  const t0 = performance.now();
  for (let i = 0; i < n; i++) fn(i);
  return ((performance.now() - t0) / n) * 1000;
}

async function rigOf(n: number): Promise<LightingRig> {
  const rig = await createLightingRig({ fixtures: [] });
  const fixtures: PatchedFixture[] = [];
  for (let i = 0; i < n; i++) {
    const universe = Math.floor(i / 32) + 1;
    fixtures.push({ id: `p${i}`, name: `PAR ${i}`, defId: "generic/rgbw-par", mode: "6-channel (dimmer + RGBW + strobe)", universe, address: (i % 32) * 12 + 1, channelCount: 6 });
  }
  for (let universe = 2; universe <= Math.ceil(n / 32); universe++) rig.svc.addUniverse();
  for (const fixture of fixtures) rig.svc.saveFixture(fixture, true);
  return rig;
}

describe("Phase L6 visual performance budgets", () => {
  for (const n of [16, 64, 128]) {
    it(`renders a Virtual Stage logical snapshot (${n} fixtures)`, async () => {
      const rig = await rigOf(n);
      const stage = new VirtualStage(rig.svc);
      const layout = stage.active();
      layout.fixtures = rig.svc.getConfig().fixtures.slice(0, n).map((fixture, i) => ({ id: `virtual-${i}`, fixtureId: fixture.id, name: fixture.name, category: "fixture", kind: "par" as const, mount: "truss" as const, position: { x: i % 16, y: Math.floor(i / 16), z: 2 }, rotation: { x: 0, y: 0, z: 0 }, target: { x: 0, y: 0, z: 0 }, beamAngle: 24, beamCount: 1, colourMixing: "rgb" as const, approximatePanRange: 540, approximateTiltRange: 270 }));
      stage.importLayout(JSON.stringify(layout));
      const us = time(500, () => stage.renderState());
      console.log(`L6 Virtual Stage snapshot (${n} fixtures): ${us.toFixed(1)} µs`);
      expect(stage.renderState()).toHaveLength(n);
      expect(us).toBeLessThan(n <= 64 ? 10_000 : 20_000);
    });
  }

  it("renders music-reactive 8x8 pixel frames within the MIDI frame cap", () => {
    let sends = 0;
    const pixels = new PixelStudio(() => { sends++; });
    const us = time(5000, (i) => pixels.reactive("spectrum", Array.from({ length: 8 }, (_, band) => ((i + band) % 9) / 8)));
    console.log(`L6 reactive pixel frame: ${us.toFixed(1)} µs (${sends} bounded sends during synchronous benchmark)`);
    expect(pixels.snapshot().frame).toHaveLength(64);
    expect(us).toBeLessThan(500);
  });
});
