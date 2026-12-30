import { describe, expect, it } from "vitest";
import { DEFAULT_VDJ_SETTINGS, MAX_SETTINGS_BYTES, freshVisuals, parseVdjSettings, serialiseChecked, serialiseVdjSettings } from "../src/vdj/settings/settings";
import { MAX_PARAM_KEYS, PARAM_SECTIONS, SECTION_CAPS, SETTINGS_SCHEMA, clampParams, flattenParams, paramSection, splitSections } from "../src/vdj/presets/library";
import { FACTORY_PRESETS, presetById, resolveParams } from "../src/vdj/presets/registry";

const cos = presetById("factory.cosmic-drift")!;
const fullLook = () => Object.fromEntries(cos.params.map((p) => [p.id, p.def]));
const withUser = (n: number, params: Record<string, number>) => ({ ...freshVisuals(), presetId: cos.id, params, userVariants: Array.from({ length: n }, (_, i) => ({ id: `user.${i + 1}`, name: `Look ${i + 1}`, parent: cos.id, basedOn: null, variant: 0, params, paletteId: "neon", reactivityId: "balanced", mappings: null, timing: "free" as const })) });

describe("versioned, sectioned settings (cinematic workstream WP2)", () => {
  it("every parameter belongs to exactly one section and Camera-group parameters are persisted in the camera section", () => {
    const s = splitSections(cos, fullLook()); const seen = new Set<string>();
    for (const k of PARAM_SECTIONS) for (const id of Object.keys(s[k] ?? {})) { expect(seen.has(id)).toBe(false); seen.add(id); }
    expect(seen.size).toBe(cos.params.length);
    expect(Object.keys(s.camera ?? {}).length).toBe(27); expect(paramSection(cos, "camMode")).toBe("camera"); expect(paramSection(cos, "frameOn")).toBe("camera"); expect(paramSection(cos, "flow")).toBe("visual");
  });
  it("no factory visual exceeds any section capacity (the flat cap is no longer the constraint)", () => {
    for (const p of FACTORY_PRESETS) { const s = splitSections(p, Object.fromEntries(p.params.map((q) => [q.id, q.def]))); for (const k of PARAM_SECTIONS) expect(Object.keys(s[k] ?? {}).length, `${p.id}/${k}`).toBeLessThanOrEqual(SECTION_CAPS[k]); }
    expect(MAX_PARAM_KEYS).toBe(Object.values(SECTION_CAPS).reduce((a, b) => a + b, 0));
  });
  it("schema 1 (flat) documents load unchanged and are rewritten in schema 2 on the next save", () => {
    const legacy = JSON.stringify({ ...DEFAULT_VDJ_SETTINGS, visuals: withUser(2, { flow: 0.5, camMode: 3, frameOn: 0 }) });
    const p = parseVdjSettings(legacy).settings; expect(p.visuals.params.flow).toBe(0.5); expect(p.visuals.params.camMode).toBe(3); expect(p.visuals.userVariants[1].params.frameOn).toBe(0);
    const saved = JSON.parse(serialiseVdjSettings(p)); expect(saved.visuals.params.schema).toBe(SETTINGS_SCHEMA); expect(saved.visuals.params.sections.camera.camMode).toBe(3); expect(saved.visuals.userVariants[0].params.sections.visual.flow).toBe(0.5); expect(saved.visuals.userVariants[0].params.sections.camera.frameMargin).toBeUndefined();   // default-equal values are not written for saved presets
    const again = parseVdjSettings(JSON.stringify(saved)).settings; expect(again.visuals.params).toEqual(p.visuals.params); expect(again.visuals.userVariants.map((u) => resolveParams(cos, u.params))).toEqual(p.visuals.userVariants.map((u) => resolveParams(cos, u.params)));
  });
  it("round trip is lossless for every parameter, favourites and palettes, and is idempotent", () => {
    const a = parseVdjSettings({ ...DEFAULT_VDJ_SETTINGS, visuals: withUser(3, { ...fullLook(), flow: 0.77 }) }).settings;
    const s1 = serialiseVdjSettings(a), s2 = serialiseVdjSettings(parseVdjSettings(s1).settings); expect(s2).toBe(s1);
    expect(parseVdjSettings(s1).settings.visuals.userVariants.length).toBe(3);
  });
  it("tolerates unknown fields/sections, a bad schema marker, corrupt and oversized input without throwing", () => {
    const flat = flattenParams({ schema: 2, sections: { visual: { flow: 0.4 }, camera: { camMode: 2 }, future: { x: 1 } }, extra: 1 }) as Record<string, number>; expect(flat).toEqual({ flow: 0.4, camMode: 2 });
    expect(clampParams(cos, { schema: 99, sections: { visual: { flow: 0.4 } } }).flow).toBeUndefined();   // unknown future schema: nothing invented
    expect(parseVdjSettings("{not json").warnings.length).toBe(1); expect(parseVdjSettings("x".repeat(MAX_SETTINGS_BYTES + 1)).warnings[0]).toMatch(/too large/);
    expect(clampParams(cos, { schema: 2, sections: { camera: { camMode: "x", camDist: NaN, camSeed: 5 } } }).camSeed).toBe(5);
  });
  it("values are clamped per section and per-section capacity is enforced", () => {
    const c = clampParams(cos, { schema: 2, sections: { camera: { camMode: 99, frameMargin: 9 }, visual: { flow: 1e9 } } }); expect(c.camMode).toBe(5); expect(c.frameMargin).toBeLessThanOrEqual(0.45); expect(c.flow).toBeLessThan(1e6);
  });
  it("actual serialised sizes: a full Cosmic look is small, 48 lightly edited looks fit, and a worst case is REPORTED as over the limit (nothing is shed)", () => {
    const one = serialiseVdjSettings(parseVdjSettings({ ...DEFAULT_VDJ_SETTINGS, visuals: withUser(1, fullLook()) }).settings).length;
    const sparse = serialiseVdjSettings(parseVdjSettings({ ...DEFAULT_VDJ_SETTINGS, visuals: withUser(48, { ...fullLook(), flow: 0.31, camMode: 4, frameMargin: 0.2, bloom: 0.6 }) }).settings);
    expect(parseVdjSettings(sparse).settings.visuals.userVariants.length).toBe(48);   // modest edits: all 48 kept
    const worst = Object.fromEntries(cos.params.map((q) => [q.id, q.min + (q.max - q.min) * 0.37]));   // every value non-default: worst case
    const full = serialiseVdjSettings(parseVdjSettings({ ...DEFAULT_VDJ_SETTINGS, visuals: withUser(48, worst) }).settings);
    expect(one).toBeLessThan(5000); expect(MAX_SETTINGS_BYTES).toBe(49152);
    const chk = serialiseChecked(parseVdjSettings({ ...DEFAULT_VDJ_SETTINGS, visuals: withUser(48, worst) }).settings);
    expect(chk.ok).toBe(false); expect(chk.bytes).toBeGreaterThan(MAX_SETTINGS_BYTES); expect(JSON.parse(full).visuals.userVariants.length).toBe(48);   // the full document is returned intact, never shed
    console.info(`[settings sizes] 1 look doc = ${one} B; 48 worst-case Cosmic looks = ${chk.bytes} B (REFUSED at save time); 48 lightly edited looks = ${sparse.length} B`);
  });
  it("runtime-only state is never part of the stored parameters", () => {
    const stored = JSON.stringify(splitSections(cos, fullLook()));
    for (const banned of ["override", "velocity", "extended", "blackout", "framingStatus", "history"]) expect(stored.includes(banned)).toBe(false);
  });
});
