import { beforeEach, describe, expect, it } from "vitest";
import { createLightingRig, type LightingRig } from "./helpers/lightingHarness";

/** Colours come from the VDJ visuals (colour sync -> automate) while brightness comes from the keys (lighting.dimmer): neither may overwrite the other. */
let r: LightingRig;
beforeEach(async () => { r = await createLightingRig({ armed: true }); });

describe("colours from VDJ, brightness from the keys", () => {
  it("without the option, colour sync still sets full brightness as before", () => {
    r.lx.selectAll(); r.lx.setLevel(0.3); r.lx.automate({ fixtureIds: ["par1"], colours: { par1: "#ff0000" }, dimmer: 1, fadeMs: 0 }); r.tick(); expect(r.out(4)).toBe(255);
  });
  it("the keys' level survives colour sync updates, and the synced colour survives level changes", () => {
    r.lx.selectAll();
    r.lx.setLevel(0.3); r.tick();
    const dim = r.out(4); expect(dim).toBeGreaterThan(60); expect(dim).toBeLessThan(95); // par1 dimmer channel ~30%
    for (const hex of ["#ff0000", "#00ff00", "#0000ff"]) { r.lx.automate({ fixtureIds: ["par1"], colours: { par1: hex }, dimmer: 1, fadeMs: 0, keepDimmer: true }); r.tick(); expect(r.out(4)).toBe(dim); }
    expect([r.out(1), r.out(2), r.out(3)]).toEqual([0, 0, 255]);
    r.lx.setLevel(0); r.tick(); expect(r.out(4)).toBe(0); expect(r.out(3)).toBe(255); // dark but the colour is still the VDJ's
    r.lx.automate({ fixtureIds: ["par1"], colours: { par1: "#ffff00" }, dimmer: 1, fadeMs: 0, keepDimmer: true }); r.tick(); expect(r.out(4)).toBe(0);
    r.lx.setLevel(1); r.tick(); expect(r.out(4)).toBe(255); expect([r.out(1), r.out(2), r.out(3)]).toEqual([255, 255, 0]);
  });
});
