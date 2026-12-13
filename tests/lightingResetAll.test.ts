/**
 * "Reset all lighting": every source that can hold the lights (desk, performance looks, sound-to-light, the Director,
 * reactive mappings, DJ integration, freeze) is released in one go — and it never arms output or clears blackout.
 */
import { describe, expect, it } from "vitest";
import { createLightingRig } from "./helpers/lightingHarness";
import { fakePorts } from "./helpers/musicPorts";
import { IntelligentLighting } from "../src/lighting/intelligence/IntelligentLighting";
import { ShowStudio } from "../src/lighting/show/ShowStudio";
import { DjLightingIntegration } from "../src/lighting/integration/DjLightingIntegration";
import { resetAllLighting } from "../src/lighting/resetAll";
import { LAYER_DESK } from "../src/lighting/DmxEngine";

async function rig() {
  const r = await createLightingRig({ armed: true });
  const intel = new IntelligentLighting({ lx: r.lx, host: r.svc, ports: fakePorts(), log: r.h.log, now: () => r.h.timers.now() });
  const shows = new ShowStudio({ lx: r.lx, host: r.svc, scheduler: r.h.scheduler, now: () => r.h.timers.now() });
  const dj = new DjLightingIntegration({ host: r.svc, lx: r.lx, shows, now: () => r.h.timers.now(), ports: { decks: () => [], crossfader: () => 0, masterDeck: () => 0, autoDj: () => ({ status: "OFF", deck: 0, current: null, next: null, transition: null, nextSeconds: 0, message: "" }), trackLighting: () => null } });
  const reset = () => resetAllLighting({ lighting: r.svc, lx: r.lx, intel, shows, dj });
  const run = (s: number) => { for (let i = 0; i < s * 40; i++) { r.h.timers.advance(25); r.tick(); } };
  return { ...r, intel, shows, dj, reset, run };
}

describe("resetAllLighting", () => {
  it("clears the desk AND a performance look that the desk RESET can't reach", async () => {
    const r = await rig();
    r.svc.setDesk(1, 40, 200); // dimmer from the desk
    r.lx.setColour("#ff0000");
    r.run(1);
    expect(r.out(40)).toBeGreaterThan(0);
    r.svc.deskClear(); // the DMX desk's own RESET
    r.run(1);
    expect(r.svc.engine.getLayerValue(LAYER_DESK, 1, 40)).toBe(0);
    r.reset();
    r.run(1);
    for (const ch of [1, 2, 3, 4, 10, 11, 12, 40]) expect(r.out(ch)).toBe(0);
  });

  it("switches off sound lights, reactive mappings, the Director and DJ integration, and releases freeze", async () => {
    const r = await rig();
    r.svc.setSound({ enabled: true });
    r.intel.update({ reactiveOn: true });
    r.intel.setMode("automatic");
    r.dj.update({ enabled: true });
    r.svc.setFrozen(true);
    const message = r.reset();
    expect(r.svc.getConfig().sound.enabled).toBe(false);
    expect(r.intel.config.reactiveOn).toBe(false);
    expect(r.intel.config.director.mode).toBe("manual");
    expect(r.dj.config().enabled).toBe(false);
    expect(r.svc.engine.isFrozen()).toBe(false);
    expect(message).toMatch(/sound-responsive lights off/);
  });

  it("never arms output or clears blackout, and says so", async () => {
    const r = await rig();
    r.svc.disarm();
    r.svc.setBlackout(true);
    const message = r.reset();
    expect(r.svc.isArmed()).toBe(false);
    expect(r.svc.engine.isBlackout()).toBe(true);
    expect(message).toMatch(/BLACKOUT is still on/);
    expect(message).toMatch(/output is not armed/);
  });

  it("is available as the lighting.reset action", async () => {
    const r = await rig();
    r.svc.setSound({ enabled: true });
    r.h.bus.handle("lighting.reset", (v) => { if (v > 0) r.reset(); });
    r.h.bus.send("lighting.reset", 1);
    expect(r.svc.getConfig().sound.enabled).toBe(false);
  });
});
