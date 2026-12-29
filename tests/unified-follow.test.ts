import { describe, expect, it } from "vitest";
import { LightingFollow, sanitiseFollow, type FollowHost } from "../src/unified/lightingToVisual";
import { UnifiedControl, type UnifiedDeps } from "../src/unified/UnifiedControl";

function host(o: { bo?: boolean; sources?: { id: string; colour: string | null; level: number }[] } = {}) {
  const layers = new Map<string, { colour: string; opacity: number }>([["L1", { colour: "#222222", opacity: 0.8 }], ["L2", { colour: "#333333", opacity: 1 }]]);
  const st = { bo: !!o.bo, sources: o.sources ?? [{ id: "a", colour: "#ff0000", level: 1 }] };
  const h: FollowHost = { sources: () => st.sources, getColour: (id) => layers.get(id)?.colour ?? null, setColour: (id, c) => { const l = layers.get(id); if (l) l.colour = c; }, getOpacity: (id) => layers.get(id)?.opacity ?? null, setOpacity: (id, v) => { const l = layers.get(id); if (l) l.opacity = v; }, isBlackout: () => st.bo };
  return { h, layers, st };
}
const run = (f: LightingFollow, from: number, n: number, step = 150) => { for (let k = 0; k < n; k++) f.feed(from + k * step); };

describe("LightingFollow", () => {
  it("makes linked layers follow the lights and leaves other layers alone", () => {
    const x = host(); const f = new LightingFollow(x.h, () => 0); f.setConfig({ enabled: true, layers: ["L1"], hz: 15, attackMs: 40 }); run(f, 100, 30);
    expect(x.layers.get("L1")!.colour).toMatch(/^#f[0-9a-f]0[0-9a-f]0[0-9a-f]$|^#[ef]/); expect(x.layers.get("L2")!.colour).toBe("#333333");
  });
  it("restores the original colour and opacity when switched off", () => {
    const x = host(); const f = new LightingFollow(x.h, () => 0); f.setConfig({ enabled: true, layers: ["L1"], opacityLayers: ["L1"], hz: 15 }); run(f, 100, 10); f.setConfig({ enabled: false });
    expect(x.layers.get("L1")).toEqual({ colour: "#222222", opacity: 0.8 });
  });
  it("a manual edit of a linked layer releases it (manual override wins) and relink returns it", () => {
    const x = host(); const f = new LightingFollow(x.h, () => 0); f.setConfig({ enabled: true, layers: ["L1"], hz: 15 }); run(f, 100, 6);
    x.layers.get("L1")!.colour = "#00ff00"; run(f, 2000, 6); expect(x.layers.get("L1")!.colour).toBe("#00ff00"); expect(f.status().overridden).toEqual(["L1"]);
    f.relink("L1"); run(f, 5000, 6); expect(x.layers.get("L1")!.colour).not.toBe("#00ff00");
  });
  it("intensity response only dims a layer below its own opacity, never above, and bottoms out at minOpacity", () => {
    const x = host({ sources: [{ id: "a", colour: "#ffffff", level: 0 }] }); const f = new LightingFollow(x.h, () => 0); f.setConfig({ enabled: true, opacityLayers: ["L1"], hz: 15, attackMs: 40, releaseMs: 40, minOpacity: 0.4 });
    run(f, 100, 40); expect(x.layers.get("L1")!.opacity).toBeCloseTo(0.8 * 0.4, 1);
    x.st.sources = [{ id: "a", colour: "#ffffff", level: 1 }]; run(f, 10000, 40); expect(x.layers.get("L1")!.opacity).toBeLessThanOrEqual(0.8 + 1e-9); expect(x.layers.get("L1")!.opacity).toBeGreaterThan(0.75);
  });
  it("holds during blackout and with no readable lights; never throws", () => {
    const x = host({ bo: true }); const f = new LightingFollow(x.h, () => 0); f.setConfig({ enabled: true, layers: ["L1"] }); f.feed(100); expect(x.layers.get("L1")!.colour).toBe("#222222"); expect(f.status().message).toMatch(/Blackout/);
    x.st.bo = false; x.st.sources = []; f.feed(1000); expect(f.status().message).toMatch(/No lights/);
  });
  it("is bounded when loaded and never persisted as on", () => { const c = sanitiseFollow({ enabled: true, hz: 999, layers: ["ok", 5, "bad id"], minOpacity: 9 }); expect(c.enabled).toBe(false); expect(c.hz).toBe(15); expect(c.layers).toEqual(["ok"]); expect(c.minOpacity).toBe(1); });
});

function rig() {
  const store = new Map<string, string>(); const calls: string[] = []; const lit = { bo: false };
  const d: UnifiedDeps = {
    storage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v) }, noTimers: true, now: () => 0, addFrameTap: () => () => {},
    lx: { fixtures: () => [{ id: "a", name: "A", universe: 1, address: 1, type: "par", canColour: true }], groups: () => [], automate: () => null, releaseFixtures: () => {}, ownedBy: () => null, isBlackout: () => lit.bo, isArmed: () => false, scenes: () => [], launchScene: () => null, activeSceneId: () => null },
    lighting: { isBlackout: () => lit.bo, setBlackout: (on) => { lit.bo = on; }, isArmed: () => false, onBlackoutChange: () => () => {} },
    visual: { blackoutActive: () => false, operatorBlackout: () => false, blackout: () => {}, restore: () => ({ ok: true, reason: null }), onChange: () => () => {}, saveScene: async () => "n", recall: (id) => calls.push("recall:" + id), prepare: () => {}, hasScene: () => true, sceneName: () => "x", programSceneId: () => null },
    follow: { sources: () => [{ id: "a", colour: "#ff0000", level: 1 }], layers: () => [], getColour: () => "#000000", setColour: () => {}, getOpacity: () => 1, setOpacity: () => {} },
    movement: { presets: () => [{ id: "mv", name: "Circle" }], heads: () => (heads.length ? heads : []), start: (id, hs) => { calls.push(`move:${id}:${hs.join(",")}`); return null; } },
  }; const heads: string[] = [];
  return { u: new UnifiedControl(d), calls, heads };
}

describe("direction exclusivity (feedback-loop prevention) and coordinated movement", () => {
  it("enabling one direction switches the other off, in both orders", () => {
    const r = rig(); r.u.setSync({ enabled: true }); expect(r.u.direction()).toBe("visual-to-lighting");
    r.u.setFollow({ enabled: true }); expect(r.u.direction()).toBe("lighting-to-visual"); expect(r.u.sync.config.enabled).toBe(false);
    r.u.setSync({ enabled: true }); expect(r.u.direction()).toBe("visual-to-lighting"); expect(r.u.follow.config.enabled).toBe(false); expect(r.u.message).toMatch(/only one direction/);
  });
  it("neither direction is persisted as on", () => { const r = rig(); r.u.setFollow({ enabled: true, layers: ["x"] }); const saved = JSON.parse(r.u["d"].storage!.getItem("dbdj.unified.v1")!); expect(saved.follow.enabled).toBe(false); expect(saved.follow.layers).toEqual(["x"]); });
  it("a scene's movement preset runs only on calibrated heads, and says so when there are none", async () => {
    const r = rig(); const s = (await r.u.captureScene("S", { visualSceneId: null, lightingSceneId: null }))!; r.u.setSceneMeta(s.id, { movePreset: "mv" });
    expect(r.u.recallScene(s.id, "take").join(" ")).toMatch(/No calibrated moving heads/); expect(r.calls).toEqual([]);
    r.heads.push("h1", "h2"); r.u.recallScene(s.id, "take"); expect(r.calls).toEqual(["move:mv:h1,h2"]);
    r.u.recallScene(s.id, "prepare"); expect(r.calls.length).toBe(1);   // prepare never moves anything
  });
});
