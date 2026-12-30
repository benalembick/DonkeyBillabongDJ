import { describe, expect, it } from "vitest";
import { actsOnSelection, FACTORY_MAPPINGS, ShowBridge, type ShowHost } from "../src/performance-keys/show/bridge";

const rig = (has: (a: string) => boolean = () => true) => {
  let t = 1000; const log: string[] = [];
  const host: ShowHost = { dispatch: (a, v) => { log.push(`${a}=${v}`); }, hasCommand: has, vdj: null, special: () => undefined, schedule: (_q, fn) => fn(), now: () => t };
  return { b: new ShowBridge(host, null), log, tick: (ms: number) => { t += ms; } };
};

describe("lighting integration clarity", () => {
  it("knows which lighting actions depend on the Lighting selection", () => {
    for (const a of ["cmd:lighting.fx.set.intensity", "cmd:lighting.fx.dropAccent", "cmd:lighting.dimmer", "cmd:lighting.palette.festival", "lighting.rgb.red"]) expect(actsOnSelection(a), a).toBe(true);
    for (const a of ["cmd:lighting.master", "cmd:lighting.sound.brightness", "cmd:lighting.strobe", "vdj:gSpeed"]) expect(actsOnSelection(a), a).toBe(false);
  });

  it("ships two mappings that work without selecting fixtures, both off by default", () => {
    const easy = FACTORY_MAPPINGS.filter((m) => !actsOnSelection(m.target) && m.target.startsWith("cmd:lighting."));
    expect(easy.map((m) => m.id).sort()).toEqual(["map.mod-stl-brightness", "map.velocity-master"]);
    for (const m of FACTORY_MAPPINGS) expect(m.enabled).toBe(false);
  });

  it("reports what a mapping last did, including why it could not send", () => {
    const r = rig((a) => a !== "lighting.master"); r.b.setEnabled(true);
    r.b.updateMapping("map.velocity-master", { enabled: true }); r.b.feed("velocity", 1);
    expect(r.b.status("map.velocity-master").last).toMatchObject({ ok: false }); expect(r.b.status("map.velocity-master").last!.text).toMatch(/not available/);
    r.b.updateMapping("map.mod-stl-brightness", { enabled: true }); r.tick(500); r.b.feed("mod", 1);
    expect(r.b.status("map.mod-stl-brightness").last).toMatchObject({ ok: true }); expect(r.log.some((l) => l.startsWith("lighting.sound.brightness="))).toBe(true);
  });

  it("Test sends through the same path, and refuses while show control is off", () => {
    const r = rig();
    expect(r.b.test("map.velocity-master")).toMatchObject({ ok: false }); expect(r.log).toEqual([]);
    r.b.setEnabled(true); expect(r.b.test("map.velocity-master").ok).toBe(true); expect(r.log[0]).toBe("lighting.master=1");
    expect(r.b.test("map.nope").ok).toBe(false);
  });

  it("a test or mapping can never reach arm, blackout, reset or go-live", () => {
    const r = rig(); r.b.setEnabled(true);
    expect(r.b.putMapping({ id: "map.evil", name: "x", source: "mod", target: "cmd:lighting.output.arm" })).toBe(false);
    expect(r.b.putMapping({ id: "map.evil2", name: "x", source: "drum", target: "cmd:lighting.blackout" })).toBe(false);
  });

  it("lights follow the playing: up on a key, held while it is down, back to dark after release", () => {
    const r = rig(); r.b.setEnabled(true); r.b.updateMapping("map.velocity-brightness", { enabled: true });
    const m = r.b.maps().find((x) => x.id === "map.velocity-brightness")!; expect(m).toMatchObject({ min: 0, release: "return" });
    expect(actsOnSelection(m.target)).toBe(true);
    r.b.setKeysHeld(1); r.b.feed("velocity", 1); expect(r.log.at(-1)).toMatch(/^lighting\.dimmer=/); const up = r.log.length;
    r.tick(5000); r.b.tick(); expect(r.log.length).toBe(up); // key still down: nothing eases back
    r.b.setKeysHeld(0); r.tick(100); r.b.tick(); expect(r.log.length).toBe(up); // inside the release time
    r.tick(400); for (let i = 0; i < 30; i++) { r.tick(100); r.b.tick(); }
    const last = Number(r.log.at(-1)!.split("=")[1]); expect(r.log.length).toBeGreaterThan(up); expect(last).toBeLessThan(0.05);
  });

  it("hold-the-last-value keeps the level after the keys are released", () => {
    const r = rig(); r.b.setEnabled(true); r.b.updateMapping("map.velocity-brightness", { enabled: true, release: "stay" });
    r.b.setKeysHeld(1); r.b.feed("velocity", 1); const n = r.log.length; r.b.setKeysHeld(0); for (let i = 0; i < 60; i++) { r.tick(100); r.b.tick(); }
    expect(r.log.length).toBe(n);
  });
});
