/**
 * LS1 main-thread costs (serial "perf" group). Simulated measurements: fake bridge, no network, USB or fixture —
 * not physical response times. The numbers are logged so they can be quoted; the assertions are generous ceilings
 * that only catch an order-of-magnitude regression.
 */
import { describe, expect, it } from "vitest";
import { createLightingRig } from "../helpers/lightingHarness";
import type { PatchedFixture } from "../../src/lighting/fixtures";
import { PES_MULTI_ID, PES_MULTI_PROFILE } from "../../src/laser/pes";
import { fixturePatternEntries, filterPatterns, EMPTY_QUERY, viewOf, virtualPatternEntries, virtualPaths, VIRTUAL_DEFS } from "../../src/laser/patterns";
import { transformPaths, DEFAULT_TRANSFORM, thumbnailDataUrl } from "../../src/laser/preview";

const PARS: PatchedFixture[] = Array.from({ length: 32 }, (_, i) => ({ id: `p${i}`, name: `PAR ${i + 1}`, defId: "generic/rgbw-par", mode: "6-channel (dimmer + RGBW + strobe)", universe: 1, address: i * 6 + 1, channelCount: 6 }));
const LASER: PatchedFixture = { id: "laser1", name: "PES laser", defId: PES_MULTI_ID, mode: PES_MULTI_PROFILE.mode.name, universe: 1, address: 300, channelCount: 9 };

function time(n: number, fn: (i: number) => void): number {
  for (let i = 0; i < Math.min(200, n); i++) fn(i);
  const t0 = performance.now();
  for (let i = 0; i < n; i++) fn(i);
  return ((performance.now() - t0) / n) * 1000;
}

describe("LS1 laser gate + Laser Studio cost", () => {
  it("tick with and without a patched laser (gate overhead)", async () => {
    const without = await createLightingRig({ fixtures: PARS, armed: true });
    const withLaser = await createLightingRig({ fixtures: [...PARS, LASER], armed: true });
    for (const r of [without, withLaser]) r.svc.engine.writeLayer("desk", 1, new Uint8Array(512).fill(120));
    const a = time(3000, () => without.tick());
    const b = time(3000, () => withLaser.tick());
    console.log(`LS1 tick, 32 PARs, no laser: ${a.toFixed(2)} µs; with 1 patched laser (gate closed): ${b.toFixed(2)} µs; gate overhead: ${(b - a).toFixed(2)} µs (40 Hz → ${(((b - a) * 40) / 1e6 * 100).toFixed(4)}% of one core)`);
    expect(b).toBeLessThan(2000);
  });

  it("catalogue, filter and preview computation", () => {
    const entries = [...fixturePatternEntries(PES_MULTI_PROFILE), ...virtualPatternEntries()];
    const views = entries.map((e) => viewOf(e, undefined));
    const f = time(2000, (i) => filterPatterns(views, { ...EMPTY_QUERY, text: i % 2 ? "ring" : "pattern" }, "name"));
    const ids = VIRTUAL_DEFS.map((d) => d.id);
    const g = time(2000, (i) => transformPaths(virtualPaths(ids[i % ids.length]), { ...DEFAULT_TRANSFORM, rotation: i % 360, flipH: !!(i & 1) }));
    const th = time(1000, (i) => thumbnailDataUrl(virtualPaths(ids[i % ids.length])));
    console.log(`LS1 filter/sort ${views.length} patterns: ${f.toFixed(2)} µs; virtual path + transform: ${g.toFixed(2)} µs; thumbnail: ${th.toFixed(2)} µs`);
    expect(f).toBeLessThan(5000);
    expect(g).toBeLessThan(5000);
  });
});
