import { describe, expect, it } from "vitest";
import { PadActionRegistry, type ActionContext } from "../src/controllers/launchpad/registry";
import { registerUnifiedActions, type UnifiedPadControl } from "../src/controllers/launchpad/unifiedActions";
import { factoryProfiles, PROFILE_IDS, unifiedShowProfile } from "../src/controllers/launchpad/profiles";

function fake() {
  const calls: string[] = []; let blackout = false; let dir: ReturnType<UnifiedPadControl["direction"]> = "off"; let held = false; let prepared = false;
  const u: UnifiedPadControl = {
    scene: (n) => (n <= 2 ? { id: "s" + n, name: "Scene" + n, energy: null, favourite: false } : null), sceneState: (id) => (id === "s2" ? "unusable" : "available"),
    take: (id) => calls.push("take:" + id), prepare: (id) => { prepared = true; calls.push("prepare:" + id); }, takePrepared: () => { calls.push("takePrepared"); prepared = false; }, hasPrepared: () => prepared, clearPrepared: () => calls.push("clear"),
    palette: (n) => (n === 1 ? { id: "p1", name: "Warm", colours: ["#ff0000"] } : null), paletteActive: () => false, usePalette: (id) => calls.push("pal:" + id),
    level: () => 1, setLevel: (v) => calls.push("lvl:" + v), preset: (s) => (s === 1 ? { id: "e1", name: "Circle", movement: true, running: false } : null), runPreset: (s) => { calls.push("preset:" + s); return null; },
    direction: () => dir, setDirection: (d) => { dir = d; calls.push("dir:" + d); }, automation: () => ({ mode: "off", held }), setAutomation: (m) => calls.push("auto:" + m), holdAutomation: () => { held = true; calls.push("hold"); }, resumeAutomation: () => { held = false; calls.push("resume"); },
    rulesOn: () => false, setRulesOn: (on) => calls.push("rules:" + on), blackout: () => blackout, blackoutAll: () => { blackout = true; calls.push("bo"); }, restoreAll: () => { blackout = false; calls.push("restore"); return { ok: true, reason: null }; }, armed: () => false, on: () => () => {},
  };
  const reg = new PadActionRegistry(); registerUnifiedActions(reg);
  const ctx = (params: Record<string, unknown>, host: object | null = { unified: u }): ActionContext => ({ host: (host ?? {}) as ActionContext["host"], params: params as ActionContext["params"], colours: {} as ActionContext["colours"], nav: {} as ActionContext["nav"], colour: null });
  return { reg, ctx, calls, u };
}

describe("Unified Launchpad actions", () => {
  it("scene pads take / prepare through the service and report unusable scenes", () => {
    const { reg, ctx, calls } = fake(); const take = reg.get("unified.scene.take")!, prep = reg.get("unified.scene.prepare")!;
    take.press(ctx({ slot: 1 })); prep.press(ctx({ slot: 1 })); expect(calls).toEqual(["take:s1", "prepare:s1"]);
    expect(take.availability(ctx({ slot: 3 }))).toMatch(/No combined scene/); expect(take.availability(ctx({ slot: 2 }))).toMatch(/no longer exists/); expect(take.availability(ctx({ slot: 1 }))).toBeNull();
  });
  it("TAKE needs something prepared, and hold toggles", () => {
    const { reg, ctx, calls } = fake(); const tk = reg.get("unified.takePrepared")!; expect(tk.availability(ctx({}))).toMatch(/Nothing/);
    reg.get("unified.scene.prepare")!.press(ctx({ slot: 1 })); expect(tk.availability(ctx({}))).toBeNull(); tk.press(ctx({})); expect(calls).toContain("takePrepared");
    const h = reg.get("unified.hold")!; h.press(ctx({})); h.press(ctx({})); expect(calls.filter((c) => c === "hold" || c === "resume")).toEqual(["hold", "resume"]);
  });
  it("blackout pad toggles between blackout and restore; the armed pad never changes anything", () => {
    const { reg, ctx, calls } = fake(); const b = reg.get("unified.blackout")!; b.press(ctx({})); b.press(ctx({})); expect(calls).toEqual(["bo", "restore"]); reg.get("unified.armed")!.press(ctx({})); expect(calls.length).toBe(2);
  });
  it("direction, palette, level and preset pads call the service; params are validated", () => {
    const { reg, ctx, calls } = fake(); reg.get("unified.direction")!.press(ctx({ dir: "lighting-to-visual" })); reg.get("unified.direction")!.press(ctx({ dir: "evil" })); reg.get("unified.palette")!.press(ctx({ slot: 1 })); reg.get("unified.level")!.press(ctx({ level: 30 })); reg.get("unified.preset")!.press(ctx({ slot: 1 }));
    expect(calls).toEqual(["dir:lighting-to-visual", "pal:p1", "lvl:0.3", "preset:1"]);
  });
  it("without the service every pad is unavailable and does nothing", () => {
    const { reg, ctx } = fake(); for (const id of ["unified.scene.take", "unified.takePrepared", "unified.blackout", "unified.direction", "unified.palette"]) { const a = reg.get(id)!; expect(a.availability(ctx({ slot: 1 }, null))).toMatch(/isn't available/); expect(() => a.press(ctx({ slot: 1 }, null))).not.toThrow(); }
  });
});

describe("Unified Launchpad profile", () => {
  it("is a factory profile with two banks, every assignment is a registered action, and no pad arms output", () => {
    const p = unifiedShowProfile(); expect(p.id).toBe(PROFILE_IDS.unifiedShow); expect(p.banks.length).toBe(2); expect(factoryProfiles().some((x) => x.id === p.id)).toBe(true);
    const reg = new PadActionRegistry(); registerUnifiedActions(reg); const used = new Set<string>();
    for (const b of p.banks) for (const a of [...b.pads, ...b.side]) if (a) used.add(a.action);
    for (const id of used) expect(reg.get(id), id).toBeTruthy(); expect([...used].filter((id) => /laser|\.arm(?!ed)|disarm/.test(id))).toEqual([]);
  });
  it("existing profiles are untouched", () => { expect(factoryProfiles().some((x) => x.id === PROFILE_IDS.vdjPerformance)).toBe(true); });
});
