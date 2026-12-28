import { describe, expect, it } from "vitest";
import { FACTORY_PRESETS, CLASSIC_DYNAMIC_PARAM_IDS, effectiveMax, resolveParams, presetById } from "../src/vdj/presets/registry";
import { validateConfig } from "../src/vdj/safety/configGuard";
import { PresetRuntime } from "../src/vdj/presets/runtime";

const classic = FACTORY_PRESETS.filter((p) => p.category === "Classic Visualizers");
const legacy = FACTORY_PRESETS.filter((p) => p.category !== "Classic Visualizers");

describe("Unassessed range (opt-in, every visual)", () => {
  it("is off by default: classic response sliders stay inside the assessed envelope", () => {
    for (const p of classic) for (const s of p.params.filter((x) => CLASSIC_DYNAMIC_PARAM_IDS.has(x.id))) expect(effectiveMax(s, p.id, "performance")).toBeLessThan(s.max + 1e-9);
    const p = classic[0], s = p.params.find((x) => x.id === "bassMove")!;
    expect(effectiveMax(s, p.id, "performance")).toBeLessThan(s.max);
  });
  it("opens the full schema range for classic dynamic params only", () => {
    for (const p of classic) for (const s of p.params) {
      const m = effectiveMax(s, p.id, "performance", 1, true);
      if (CLASSIC_DYNAMIC_PARAM_IDS.has(s.id)) expect(m).toBe(s.max); else expect(m).toBe(effectiveMax(s, p.id, "performance", 1, false));
    }
  });
  it("also applies to the other visuals: their dynamic response sliders open to the full range, non-dynamic ones are unchanged", () => {
    for (const p of legacy) for (const s of p.params) {
      const on = effectiveMax(s, p.id, "performance", 1, true), off = effectiveMax(s, p.id, "performance", 1, false);
      expect(on).toBeGreaterThanOrEqual(off);
      expect(on).toBeLessThanOrEqual(s.max);
    }
    expect(legacy.some((p) => p.params.some((s) => effectiveMax(s, p.id, "performance", 1, true) > effectiveMax(s, p.id, "performance", 1, false)))).toBe(true);
  });
  it("the guard honours it only under the Performance profile", () => {
    const p = classic[0], v = p.variations[0];
    const params = { bassMove: 2 };
    const on = validateConfig({ presetId: p.id, variant: v.variant, params, profile: "performance", extendedRange: true });
    const off = validateConfig({ presetId: p.id, variant: v.variant, params, profile: "performance" });
    const other = validateConfig({ presetId: p.id, variant: v.variant, params, profile: "standard", extendedRange: true });
    expect(on.params.bassMove).toBe(2);
    expect(off.params.bassMove).toBeLessThan(2);
    expect(other.params.bassMove).toBeLessThan(2);
  });
  it("global boosts are lifted for every visual; brightness response stays bounded", () => {
    const p = classic[0];
    const r = validateConfig({ presetId: p.id, variant: p.variations[0].variant, params: { gBeat: 4, gReactivity: 4, lumResp: 5 }, profile: "performance", extendedRange: true });
    expect(r.params.lumResp).toBeLessThanOrEqual(1);
    expect(r.params.gBeat).toBe(4); // the assessed boost ceiling is lifted for classic looks in this mode
    const legacyP = validateConfig({ presetId: legacy[0].id, variant: legacy[0].variations[0].variant, params: { gBeat: 4 }, profile: "performance", extendedRange: true });
    
    expect(legacyP.params.gBeat).toBe(4);
  });
  it("resolveParams and the runtime clamp the same way, and default to the envelope", () => {
    const p = presetById(classic[0].id)!;
    expect(resolveParams(p, { bassMove: 2 }).bassMove).toBeLessThan(2);
    expect(resolveParams(p, { bassMove: 2 }, true).bassMove).toBe(2);
    const rt = new PresetRuntime(p);
    expect(rt.extendedRange).toBe(false);
  });
});
