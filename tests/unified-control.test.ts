import { describe, expect, it } from "vitest";
import { UnifiedControl, UNIFIED_KEY, sanitiseDoc, type UnifiedDeps } from "../src/unified/UnifiedControl";

function rig(opts: { restoreOk?: boolean; extra?: Partial<UnifiedDeps> } = {}) {
  const store = new Map<string, string>(); const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
  const vis = { any: false, op: false, running: true, listeners: new Set<() => void>(), scenes: new Map<string, string>([["s1", "Disco"]]), calls: [] as string[], prog: null as string | null };
  const lit = { bo: false, listeners: new Set<() => void>(), armed: false, launched: [] as number[] };
  const colours: { colours: Record<string, string> }[] = []; let tap: ((f: CanvasImageSource | null) => void) | null = null; let now = 0;
  const notify = (s: Set<() => void>) => s.forEach((f) => f());
  const d: UnifiedDeps = {
    storage, noTimers: true, now: () => now, addFrameTap: (fn) => { tap = fn; return () => { tap = null; }; },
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
  const u = new UnifiedControl({ ...d, ...opts.extra }); u.start();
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

import { ActionLimiter, BeatTracker, matchRules, sanitiseGrid, sanitiseRules } from "../src/unified/musicalEvents";

describe("musical events", () => {
  it("emits beat, bar and phrase on the grid and ignores seeks", () => {
    const b = new BeatTracker(); const c = { pos: 0, run: true, bpm: 120, bt: 0 };   // 500 ms per beat
    expect(b.update(c, 0)).toEqual([]);
    c.pos = 520; expect(b.update(c, 1).map((e) => e.type)).toEqual(["beat"]);
    c.pos = 2020; expect(b.update(c, 2)).toEqual([]);                       // jump of 3 beats: silent resync
    c.pos = 2520; expect(b.update(c, 3).map((e) => e.type)).toEqual(["beat"]);   // beat 5 is not a bar line
  });
  it("bar every 4th beat and phrase every 4th bar", () => {
    const b = new BeatTracker(); const c = { pos: 0, run: true, bpm: 60, bt: 0 }; b.update(c, 0); const seen: string[] = [];
    for (let beat = 1; beat <= 16; beat++) { c.pos = beat * 1000 + 10; for (const e of b.update(c, beat)) seen.push(e.type + e.index); }
    expect(seen.filter((x) => x.startsWith("bar"))).toEqual(["bar1", "bar2", "bar3", "bar4"]); expect(seen).toContain("phrase1");
  });
  it("paused clock emits nothing and resets", () => { const b = new BeatTracker(); expect(b.update({ pos: 5000, run: false, bpm: 120, bt: 0 }, 0)).toEqual([]); });
  it("rules are bounded; every matching rule fires for one event", () => {
    const rules = sanitiseRules([{ on: "bar", every: 9999, sceneId: "x" }, { sceneId: "" }, 5, { on: "bar", every: 2, sceneId: "y" }]); expect(rules.length).toBe(2); expect(rules[0].every).toBe(64);
    expect(matchRules(rules, [{ type: "bar", index: 128, at: 0 }]).length).toBe(2); expect(matchRules(rules, [{ type: "bar", index: 3, at: 0 }]).length).toBe(0);
  });
  it("the action limiter allows a bar line at normal tempo but stops runaway rules", () => {
    const l = new ActionLimiter(); expect(l.allow(0, 120)).toBe(true); expect(l.allow(100, 120)).toBe(false); expect(l.allow(520, 120)).toBe(true);   // one beat later is fine
    const b = new ActionLimiter(); let ok = 0; for (let k = 0; k < 40; k++) if (b.allow(k * 500, 120)) ok++; expect(ok).toBeLessThanOrEqual(12);   // at most 6 per 10 s
    const s2 = new ActionLimiter(); expect([0, 2000, 4000, 6000].every((t) => s2.allow(t, 120))).toBe(true);   // a bar every 2 s is never suppressed
  });
  it("the bar / phrase grid is configurable (3/4 time, 2-bar phrases)", () => {
    const b = new BeatTracker({ beatsPerBar: 3, barsPerPhrase: 2 }); const c = { pos: 0, run: true, bpm: 60, bt: 0 }; b.update(c, 0); const seen: string[] = [];
    for (let beat = 1; beat <= 6; beat++) { c.pos = beat * 1000 + 5; for (const e of b.update(c, beat)) seen.push(e.type + e.index); }
    expect(seen).toContain("bar1"); expect(seen).toContain("bar2"); expect(seen).toContain("phrase1"); expect(sanitiseGrid({ beatsPerBar: 99, barsPerPhrase: 0 })).toEqual({ beatsPerBar: 12, barsPerPhrase: 1 });
  });
  it("detected sections fire section rules only; counting never does", async () => {
    const c = { pos: 0, run: true, bpm: 120, bt: 0 }; const r = rig({ extra: { clock: () => c } });
    const sc = await r.u.captureScene("S", { visualSceneId: "s1", lightingSceneId: null }); r.u.addRule({ on: "section", every: 1, sceneId: sc!.id, mode: "prepare" }); r.u.setRulesOn(true);
    r.tick(0); c.pos = 4000; r.tick(10); expect(r.vis.calls).toEqual([]); r.u.onSection("drop", 1); expect(r.vis.calls).toEqual(["prepare:s1"]);
  });
  it("rules report why they are idle (no clock / stopped / no tempo)", async () => {
    const c = { pos: 0, run: false, bpm: 0, bt: 0 }; const r = rig({ extra: { clock: () => c } }); const sc = await r.u.captureScene("S", { visualSceneId: "s1", lightingSceneId: null }); r.u.addRule({ sceneId: sc!.id }); r.u.setRulesOn(true);
    r.tick(0); expect(r.u.ruleStatus).toMatch(/stopped/); c.run = true; r.tick(10); expect(r.u.ruleStatus).toMatch(/No tempo/); c.bpm = 120; r.tick(20); expect(r.u.ruleStatus).toMatch(/grid/);
  });
  const grid = (r: ReturnType<typeof rig>, _c: unknown) => r;
  it("a rule prepares a scene on the bar only while rules are on, and never during a blackout", async () => {
    const c = { pos: 0, run: true, bpm: 60, bt: 0 };
    const r = rig({ extra: { clock: () => c } }); grid(r, c);
    const sc = await r.u.captureScene("S", { visualSceneId: "s1", lightingSceneId: "ls1" }); r.u.addRule({ on: "bar", every: 1, sceneId: sc!.id, mode: "prepare" });
    r.tick(0); c.pos = 4010; r.tick(10); expect(r.vis.calls).toEqual([]);          // rules off
    r.u.setRulesOn(true); c.pos = 4500; r.tick(20000); c.pos = 7500; r.tick(30000); c.pos = 8010; r.tick(40000); expect(r.vis.calls).toEqual(["prepare:s1"]);
    r.u.blackoutAll(); c.pos = 11500; r.tick(50000); c.pos = 12010; r.tick(60000); expect(r.vis.calls).toEqual(["prepare:s1"]);  // blackout wins
  });
  it("rules are never persisted as on", () => { const r = rig(); r.u.setRulesOn(true); r.u.addRule({ sceneId: "z" }); expect(JSON.stringify(JSON.parse(r.store.get(UNIFIED_KEY)!))).not.toContain("rulesOn"); });
  it("a coordinated take launches lighting first and the picture lead ms later; no lead means a plain take", async () => {
    const later: (() => void)[] = [];
    const r = rig({ extra: { leadMs: () => 90, after: (_m, fn) => later.push(fn) } });
    const sc = await r.u.captureScene("S", { visualSceneId: "s1", lightingSceneId: "ls1" });
    r.u.takeCoordinated(sc!.id); expect(r.lit.launched).toEqual([3]); expect(r.vis.calls).toEqual([]); later.forEach((f) => f()); expect(r.vis.calls).toEqual(["recall:s1"]);
    const p = rig({ extra: { leadMs: () => 0 } }); const s2 = await p.u.captureScene("S", { visualSceneId: "s1", lightingSceneId: "ls1" }); p.u.takeCoordinated(s2!.id); expect(p.vis.calls).toEqual(["recall:s1"]);
  });
});

describe("test pattern and latency report", () => {
  it("the region test pattern colours regions distinctly, ends by itself, never runs during blackout and never arms", () => {
    let timer: (() => void) | null = null; const realSet = globalThis.setTimeout; (globalThis as { setTimeout: unknown }).setTimeout = ((fn: () => void) => { timer = fn; return 1; }) as never;
    try {
      const r = rig(); r.u.quickStart("left-right"); expect(r.u.testPattern()).toMatch(/disarmed/); const used = r.colours[r.colours.length - 1].colours; expect(new Set(Object.values(used)).size).toBeGreaterThan(1);
      expect(r.lit.armed).toBe(false); timer!(); expect(r.u.testActive).toBe(false);
      r.vis.any = r.vis.op = true; r.notify(r.vis.listeners); expect(r.u.testPattern()).toMatch(/Blackout/);
    } finally { (globalThis as { setTimeout: unknown }).setTimeout = realSet; }
  });
  it("latency inputs are bounded to 250 ms and the report adds the pieces up", () => {
    let lat = { artnet: 0, sacn: 0, usb: 0 }; const r = rig({ extra: { latency: { get: () => lat, set: (p) => { lat = { ...lat, ...p }; } }, leadMs: () => lat.artnet } });
    r.u.setOutputLatency({ artnet: 9999, sacn: -5 }); expect(lat).toEqual({ artnet: 250, sacn: 0, usb: 0 });
    const rep = r.u.latencyReport(); expect(rep.leadMs).toBe(250); expect(rep.totalMs).toBe(rep.sampleMs + rep.smoothingMs + rep.engineMs + 250);
  });
});

describe("choosing the active layout again resets the areas, not your lights", () => {
  it("keeps every assigned light, region name and id; moves only the areas; a different layout still makes a new map", () => {
    const r = rig(); r.u.addPreset("three-zone", true); const m = r.u.activeMap()!; const before = m.regions.map((x) => ({ id: x.id, name: x.name, targets: JSON.stringify(x.targets) }));
    r.u.updateRegion(m.id, m.regions[0].id, { x: 0.1, y: 0.2, w: 0.3, h: 0.4, name: "Mine", targets: [{ kind: "fixture", id: "custom" }] as never });
    expect(r.u.presetResetsActive("three-zone")).toBe(true); expect(r.u.presetResetsActive("left-right")).toBe(false);
    const maps = r.u.getState().doc.maps.length; r.u.addPreset("three-zone", true);
    const a = r.u.activeMap()!; expect(r.u.getState().doc.maps.length).toBe(maps); expect(a.id).toBe(m.id);
    expect(a.regions[0]).toMatchObject({ id: before[0].id, name: "Mine", x: 0, y: 0 }); expect(a.regions[0].w).toBeCloseTo(1 / 3); expect(a.regions[0].h).toBe(1);
    expect(a.regions[0].targets).toEqual([{ kind: "fixture", id: "custom" }]); expect(a.regions.slice(1).map((x) => JSON.stringify(x.targets))).toEqual(before.slice(1).map((x) => x.targets));
    r.u.addPreset("left-right", true); expect(r.u.getState().doc.maps.length).toBe(maps + 1);
  });
});
