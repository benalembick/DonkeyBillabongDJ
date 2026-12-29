import { describe, expect, it } from "vitest";
import { UnifiedControl, UNIFIED_KEY, sanitiseDoc, type UnifiedDeps } from "../src/unified/UnifiedControl";

function rig(opts: { restoreOk?: boolean } = {}) {
  const store = new Map<string, string>(); const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
  const vis = { any: false, op: false, running: true, listeners: new Set<() => void>(), scenes: new Map<string, string>([["s1", "Disco"]]), calls: [] as string[], prog: null as string | null };
  const lit = { bo: false, listeners: new Set<() => void>(), armed: false, launched: [] as number[] };
  const colours: { colours: Record<string, string> }[] = []; let tap: ((f: CanvasImageSource | null) => void) | null = null; let now = 0;
  const notify = (s: Set<() => void>) => s.forEach((f) => f());
  const d: UnifiedDeps = {
    storage, now: () => now, addFrameTap: (fn) => { tap = fn; return () => { tap = null; }; },
    makeSampler: () => ({ draw: () => { const a = new Uint8ClampedArray(64 * 36 * 4); for (let i = 0; i < a.length; i += 4) { a[i] = 255; a[i + 3] = 255; } return a; } }),
    lx: {
      fixtures: () => [{ id: "a", name: "A", universe: 1, address: 1, type: "par", canColour: true }, { id: "b", name: "B", universe: 1, address: 6, type: "par", canColour: true }, { id: "l", name: "Laser", universe: 1, address: 20, type: "laser", canColour: false }],
      groups: () => [], automate: (p) => { colours.push({ colours: p.colours }); return null; }, releaseFixtures: () => {}, ownedBy: () => null, isBlackout: () => lit.bo, isArmed: () => lit.armed,
      scenes: () => [{ id: "ls1", slot: 3, name: "Warm" }], launchScene: (slot) => { lit.launched.push(slot); return null; }, activeSceneId: () => "ls1",
    },
    lighting: { isBlackout: () => lit.bo, setBlackout: (on) => { lit.bo = on; notify(lit.listeners); }, isArmed: () => lit.armed, onBlackoutChange: (fn) => { lit.listeners.add(fn); return () => lit.listeners.delete(fn); } },
    visual: {
      blackoutActive: () => vis.running && vis.any, operatorBlackout: () => vis.running && vis.op,
      blackout: () => { if (!vis.running) return; vis.any = true; vis.op = true; notify(vis.listeners); },
      restore: () => { if (opts.restoreOk === false) return { ok: false, reason: "restricted" }; vis.any = false; vis.op = false; notify(vis.listeners); return { ok: true, reason: null }; },
      onChange: (fn) => { vis.listeners.add(fn); return () => vis.listeners.delete(fn); },
      saveScene: async (name) => { vis.scenes.set("new", name); return "new"; }, recall: (id) => vis.calls.push(`recall:${id}`), prepare: (id) => vis.calls.push(`prepare:${id}`),
      hasScene: (id) => vis.scenes.has(id), sceneName: (id) => vis.scenes.get(id) ?? null, programSceneId: () => vis.prog,
    },
  };
  const u = new UnifiedControl(d); u.start();
  return { u, vis, lit, store, colours, tick: (t: number) => { now = t; tap?.({} as CanvasImageSource); }, notify };
}

describe("UnifiedControl blackout linking", () => {
  it("an operator visual blackout blacks out the lights; restoring the visuals restores lights it blacked out", () => {
    const r = rig(); r.vis.any = r.vis.op = true; r.notify(r.vis.listeners);
    expect(r.lit.bo).toBe(true); r.vis.any = r.vis.op = false; r.notify(r.vis.listeners); expect(r.lit.bo).toBe(false);
  });
  it("a start-up (non-operator) visual blackout never touches the lights, and neither does the studio not running", () => {
    const r = rig(); r.vis.any = true; r.vis.op = false; r.notify(r.vis.listeners); expect(r.lit.bo).toBe(false);
    r.vis.running = false; r.notify(r.vis.listeners); expect(r.lit.bo).toBe(false);
  });
  it("a lighting blackout the operator set stays on when the visuals are restored; it blacks out the visuals", () => {
    const r = rig(); r.lit.bo = true; r.notify(r.lit.listeners); expect(r.vis.op).toBe(true);
    r.u.restoreAll(); expect(r.vis.op).toBe(false); expect(r.lit.bo).toBe(true);   // not ours to release
  });
  it("blackoutAll darkens both; restoreAll restores both", () => {
    const r = rig(); r.u.blackoutAll(); expect(r.lit.bo && r.vis.op).toBe(true); expect(r.u.restoreAll().ok).toBe(true); expect(r.lit.bo || r.vis.op).toBe(false);
  });
  it("if the visual restore is refused, the lights stay dark (restore never bypasses a visual safety refusal)", () => {
    const r = rig({ restoreOk: false }); r.u.blackoutAll(); const res = r.u.restoreAll(); expect(res.ok).toBe(false); expect(r.lit.bo).toBe(true);
  });
  it("with the link off nothing is mirrored", () => {
    const r = rig(); r.u.setLinkBlackout(false); r.vis.any = r.vis.op = true; r.notify(r.vis.listeners); expect(r.lit.bo).toBe(false);
    r.lit.bo = true; r.vis.any = r.vis.op = false; r.notify(r.lit.listeners); expect(r.vis.op).toBe(false);
  });
});

describe("UnifiedControl frames and sync", () => {
  it("samples nothing unless sync is on or a preview is watching, then feeds ColourSync", () => {
    const r = rig(); r.tick(1000); expect(r.u.lastFrame).toBeNull();
    r.u.setSync({ enabled: true }); r.tick(2000); expect(r.u.lastFrame).not.toBeNull(); expect(r.colours.length).toBe(1);
    expect(Object.keys(r.colours[0].colours).sort()).toEqual(["a", "b"]);   // laser excluded from the auto map
  });
  it("starting sync with no map builds a map and spreads colour fixtures", () => {
    const r = rig(); r.u.setSync({ enabled: true }); expect(r.u.activeMap()?.regions.flatMap((x) => x.targets).length).toBe(2);
  });
  it("sync is never persisted as enabled and is bounded when loaded", () => {
    const r = rig(); r.u.setSync({ enabled: true, responseHz: 999 }); const saved = JSON.parse(r.store.get(UNIFIED_KEY)!); expect(saved.sync.enabled).toBe(false); expect(saved.sync.responseHz).toBe(20);
    const again = new UnifiedControl({ ...({} as UnifiedDeps), storage: { getItem: () => r.store.get(UNIFIED_KEY)!, setItem: () => {} }, now: () => 0, addFrameTap: () => () => {}, lx: { fixtures: () => [], groups: () => [], automate: () => null, releaseFixtures: () => {}, ownedBy: () => null, isBlackout: () => false, isArmed: () => false, scenes: () => [], launchScene: () => null, activeSceneId: () => null }, lighting: { isBlackout: () => false, setBlackout: () => {}, isArmed: () => false, onBlackoutChange: () => () => {} }, visual: { blackoutActive: () => false, operatorBlackout: () => false, blackout: () => {}, restore: () => ({ ok: true, reason: null }), onChange: () => () => {}, saveScene: async () => null, recall: () => {}, prepare: () => {}, hasScene: () => false, sceneName: () => null, programSceneId: () => null } });
    expect(again.sync.config.enabled).toBe(false); expect(again.doc.maps.length).toBe(1);
  });
  it("sanitiseDoc survives junk", () => {
    expect(sanitiseDoc("junk").scenes).toEqual([]); expect(sanitiseDoc({ scenes: [null, 4, { id: "../x", name: 9 }], maps: [{ regions: [] }], palettes: [{ colours: ["zzz"] }] }).maps).toEqual([]);
    const d = sanitiseDoc({ scenes: Array.from({ length: 500 }, (_, i) => ({ id: `s${i}`, name: "n" })) }); expect(d.scenes.length).toBe(200);
  });
});

describe("UnifiedControl combined scenes", () => {
  it("captures visual + lighting + map + sync and recalls them (take), skipping missing references with a note", async () => {
    const r = rig(); r.vis.prog = "s1"; r.u.setSync({ enabled: true, intensity: 0.4 });
    const s = (await r.u.captureScene("Party"))!; expect(s.visualSceneId).toBe("s1"); expect(s.lightingSceneId).toBe("ls1"); expect(s.syncOn).toBe(true); expect(s.sync.intensity).toBe(0.4);
    r.u.setSync({ enabled: false, intensity: 1 }); const notes = r.u.recallScene(s.id, "take");
    expect(r.vis.calls).toContain("recall:s1"); expect(r.lit.launched).toContain(3); expect(r.u.sync.config.enabled).toBe(true); expect(r.u.sync.config.intensity).toBe(0.4); expect(notes).toEqual([]);
    r.vis.scenes.delete("s1"); const n2 = r.u.recallScene(s.id, "take"); expect(n2.join(" ")).toMatch(/visual scene was deleted/);
  });
  it("prepare only moves the visual to Next: lighting and sync are untouched", async () => {
    const r = rig(); r.vis.prog = "s1"; const s = (await r.u.captureScene("X", { lightingSceneId: "ls1" }))!;
    r.u.recallScene(s.id, "prepare"); expect(r.vis.calls).toEqual(["prepare:s1"]); expect(r.lit.launched).toEqual([]); expect(r.u.sync.config.enabled).toBe(false);
  });
  it("saves the current program as a new visual scene when none is chosen", async () => {
    const r = rig(); const s = (await r.u.captureScene("Fresh"))!; expect(s.visualSceneId).toBe("new");
  });
});
