import { describe, expect, it } from "vitest";
import { allowedBoost, boostLimits, firstAvailableVariation, validateConfig, variationAvailability, describeAdjustment } from "../src/vdj/safety/configGuard";
import { variationFingerprint } from "../src/vdj/presets/fingerprint";
import { BOOSTABLE_PARAM_IDS, BOOST_CEILING, SPEED_CEILING, DYNAMIC_PARAM_IDS, boostHeadroom, FACTORY_PRESETS, GLOBAL_PARAM_SPECS, effectiveMax, resolveParams } from "../src/vdj/presets/registry";
import { clampParams } from "../src/vdj/presets/library";
import type { AssessedVariation } from "../src/vdj/presets/assessmentStatus";

const allVars = FACTORY_PRESETS.flatMap((p) => p.variations);
const passAll = (): Record<string, AssessedVariation> =>
  Object.fromEntries(allVars.map((v) => [v.id, { fp: variationFingerprint(v.id) as string, profiles: { standard: "pass", family: "pass", reducedMotion: "pass", ambient: "pass", performance: "pass" }, boost: { standard: [[1.5, 1], [2, 1], [1, 1.5], [1, 2], [1.5, 1.5]], family: [[1.5, 1], [1, 1.5]], performance: [[4, 1], [1, 3], [2, 2], [3, 3]] }, reasons: [] } as AssessedVariation]));

describe("combined-parameter envelope", () => {
  it("never lets a dynamic parameter exceed its envelope maximum, and never below its default", () => {
    for (const p of FACTORY_PRESETS) for (const s of p.params) {
      const m = effectiveMax(s, p.id);
      expect(m).toBeLessThanOrEqual(s.max);
      if (DYNAMIC_PARAM_IDS.has(s.id)) expect(m).toBeGreaterThanOrEqual(s.def); else expect(m).toBe(s.max);
    }
  });
  it("resolveParams and clampParams enforce the envelope for all-max requests", () => {
    for (const p of FACTORY_PRESETS) {
      const maxed = Object.fromEntries(p.params.map((s) => [s.id, s.max]));
      const r = resolveParams(p, maxed);
      for (const s of p.params) expect(r[s.id]).toBeLessThanOrEqual(effectiveMax(s, p.id));
      const c = clampParams(p, maxed);
      for (const s of p.params) expect(c[s.id]).toBeLessThanOrEqual(effectiveMax(s, p.id));
    }
  });
  it("global controls: reactivity, beat and speed may boost within per-profile ceilings", () => {
    for (const g of GLOBAL_PARAM_SPECS) {
      expect(g.min).toBe(0); expect(g.def).toBe(1);
      expect(g.max).toBe(g.id === "gSpeed" ? 3 : BOOSTABLE_PARAM_IDS.has(g.id) ? 4 : 1);
    }
    expect(BOOST_CEILING.performance).toBeGreaterThan(BOOST_CEILING.standard);
    expect(BOOST_CEILING.standard).toBeGreaterThanOrEqual(BOOST_CEILING.family);
    for (const prof of ["reducedMotion", "ambient", "custom"]) { expect(BOOST_CEILING[prof]).toBe(1); expect(SPEED_CEILING[prof]).toBe(1); }
  });
  it("allowedBoost never exceeds a recorded passing combination in either coordinate", () => {
    const p = FACTORY_PRESETS[0]; const t = passAll(); const id = p.variations[0].id; const d = { table: t };
    expect(allowedBoost(id, "standard", 2, 1, d)).toEqual({ b: 2, s: 1 });
    expect(allowedBoost(id, "standard", 2, 2, d)).toEqual({ b: 2, s: 1 }); // (2,2) not recorded for standard: nearest passing combo
    expect(allowedBoost(id, "standard", 3, 3, d).b).toBeLessThanOrEqual(2);
    expect(allowedBoost(id, "family", 4, 4, d)).toEqual({ b: 1.5, s: 1 });
    expect(allowedBoost(id, "reducedMotion", 4, 4, d)).toEqual({ b: 1, s: 1 });
    expect(allowedBoost(id, "performance", 4, 3, d)).toEqual({ b: 3, s: 3 }); // (4,3) not recorded: nearest passing combo, never above it
    expect(allowedBoost(id, "performance", 3, 3, d)).toEqual({ b: 3, s: 3 });
    expect(allowedBoost(id, "standard", 2, 1, { table: {} })).toEqual({ b: 1, s: 1 }); // unassessed => none
    expect(boostLimits(id, "performance", 1, 1, d)).toEqual({ maxB: 4, maxS: 3 });
    expect(boostLimits(id, "performance", 4, 1, d).maxS).toBe(1);
  });
  it("validateConfig applies the allowed boost and reports the difference; headroom shrinks scene sliders", () => {
    const p = FACTORY_PRESETS[0]; const t = passAll(); const v = p.variations[0];
    const r = validateConfig({ presetId: p.id, variant: v.variant, params: { gReactivity: 4, gBeat: 4, gSpeed: 3 }, profile: "standard" }, { table: t });
    expect(r.params.gReactivity).toBeLessThanOrEqual(2); expect(r.params.gSpeed).toBeLessThanOrEqual(2);
    expect(r.adjustments.some((x) => x.param === "gReactivity")).toBe(true);
    const ok = validateConfig({ presetId: p.id, variant: v.variant, params: { gReactivity: 3, gBeat: 3, gSpeed: 3 }, profile: "performance" }, { table: t });
    expect(ok.params.gReactivity).toBe(3); expect(ok.params.gSpeed).toBe(3);
    const none = validateConfig({ presetId: p.id, variant: v.variant, params: { gReactivity: 2 }, profile: "standard" }, { table: (() => { const x = passAll(); x[v.id] = { ...x[v.id], boost: {} }; return x; })() });
    expect(none.params.gReactivity).toBe(1);
    expect(boostHeadroom(1)).toBe(1); expect(boostHeadroom(2)).toBe(0); expect(boostHeadroom(1.5)).toBeCloseTo(0.5);
    const spec = p.params.find((s) => DYNAMIC_PARAM_IDS.has(s.id) && effectiveMax(s, p.id) > s.def)!;
    expect(effectiveMax(spec, p.id, "standard", 2)).toBe(spec.def);
    expect(effectiveMax(spec, p.id, "standard", 1)).toBeGreaterThan(spec.def);
  });
});

describe("config guard availability", () => {
  const v = allVars[0];
  it("an unassessed variation stays selectable as caution (never described as assessed) but gets no Boost", () => {
    const a = variationAvailability(v.id, "family", { table: {} });
    expect(a.state).toBe("caution"); expect(a.reason).not.toMatch(/safe\b|passed/i);
    expect(allowedBoost(v.id, "performance", 4, 3, { table: {} })).toEqual({ b: 1, s: 1 });
  });
  it("restricts unknown visuals", () => {
    expect(variationAvailability("nope", "family", { table: passAll() }).state).toBe("restricted");
  });
  it("allows a variation that passed; review is caution (selectable); only a recorded failure restricts", () => {
    const t = passAll();
    expect(variationAvailability(v.id, "family", { table: t }).state).toBe("available");
    t[v.id] = { ...t[v.id], profiles: { ...t[v.id].profiles, standard: "review", family: "fail" }, reasons: ["standard: sustained flashing", "family: flash rate"] };
    const s = variationAvailability(v.id, "standard", { table: t });
    expect(s.state).toBe("caution"); expect(s.reason).toMatch(/review/i); expect(s.reason).toMatch(/sustained flashing/);
    expect(variationAvailability(v.id, "family", { table: t }).state).toBe("restricted");
    expect(variationAvailability(v.id, "ambient", { table: t }).state).toBe("available");
  });
  it("treats a stale fingerprint as caution without Boost (not as a failure)", () => {
    const t = passAll(); t[v.id] = { ...t[v.id], fp: "00000000" };
    const a = variationAvailability(v.id, "family", { table: t });
    expect(a.state).toBe("caution"); expect(a.reason).toMatch(/predates/);
  });
  it("custom profile is allowed but flagged caution (never silently available)", () => {
    expect(variationAvailability(v.id, "custom", { table: passAll() }).state).toBe("caution");
  });
  it("firstAvailableVariation skips restricted variations", () => {
    const t = passAll(); const p = FACTORY_PRESETS[0];
    t[p.variations[0].id] = { ...t[p.variations[0].id], profiles: { family: "fail" } };
    expect(firstAvailableVariation(p, "family", { table: t })?.id).toBe(p.variations[1].id);
    expect(firstAvailableVariation(p, "family", { table: {} })?.id).toBe(p.variations[0].id);
  });
});

describe("validateConfig", () => {
  it("reports adjustments for out-of-envelope and invalid values and returns effective params", () => {
    const p = FACTORY_PRESETS[0]; const spec = p.params.find((s) => DYNAMIC_PARAM_IDS.has(s.id))!;
    const r = validateConfig({ presetId: p.id, variant: p.variations[0].variant, params: { [spec.id]: spec.max, bogus: 9, [p.params[0].id]: NaN as number }, profile: "family" }, { table: passAll() });
    expect(r.ok).toBe(true);
    expect(r.params[spec.id]).toBe(effectiveMax(spec, p.id));
    expect("bogus" in r.params).toBe(false);
    expect(r.adjustments.length).toBeGreaterThan(0);
    expect(describeAdjustment(r.adjustments[0], "X")).toMatch(/limited to/);
  });
  it("rejects unknown presets/variants and recorded-failure variations (restored config)", () => {
    expect(validateConfig({ presetId: "x", variant: 0, params: {}, profile: "family" }).ok).toBe(false);
    expect(validateConfig({ presetId: FACTORY_PRESETS[0].id, variant: 99, params: {}, profile: "family" }, { table: passAll() }).ok).toBe(false);
    expect(validateConfig({ presetId: FACTORY_PRESETS[0].id, variant: FACTORY_PRESETS[0].variations[0].variant, params: {}, profile: "family" }, { table: {} }).ok).toBe(true); // unassessed = caution, selectable
    const t = passAll(); const v0 = FACTORY_PRESETS[0].variations[0].id; t[v0] = { ...t[v0], profiles: { family: "fail" } };
    expect(validateConfig({ presetId: FACTORY_PRESETS[0].id, variant: FACTORY_PRESETS[0].variations[0].variant, params: {}, profile: "family" }, { table: t }).ok).toBe(false); // recorded failure = restricted
  });
});

describe("recorded assessment data (production table)", () => {
  it("fingerprints are deterministic and distinct per variation", () => {
    const fps = allVars.map((x) => variationFingerprint(x.id));
    expect(fps.every((f) => typeof f === "string")).toBe(true);
    expect(new Set(fps).size).toBe(fps.length);
    expect(fps).toEqual(allVars.map((x) => variationFingerprint(x.id)));
  });
});
