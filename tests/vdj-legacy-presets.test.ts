import { describe, expect, it } from "vitest";
import { DEFAULT_VDJ_SETTINGS, parseVdjSettings, serialiseVdjSettings } from "../src/vdj/settings/settings";

const legacy = (extra: Record<string, unknown> = {}) => ({ id: "user.1", name: "Legacy liquid", parent: "factory.liquid-light", basedOn: "factory.liquid-light.liquid-rainbow", variant: 0,
  params: { schema: 2, sparse: true, sections: { visual: { flow: 0.45 } } }, paletteId: "neon", reactivityId: "balanced", mappings: null, timing: "free", ...extra });
const base = JSON.parse(serialiseVdjSettings(DEFAULT_VDJ_SETTINGS));
const doc = (v: unknown) => JSON.stringify({ ...base, visuals: { ...base.visuals, userVariants: [v] } });
const uv = (j: string) => parseVdjSettings(j).settings.visuals.userVariants;

describe("S01 WP6 legacy presets and feedback provenance", () => {
  it("a sparse legacy preset saved before CV2B.5 restores with its stored values and no warnings", () => {
    const r = parseVdjSettings(doc(legacy()));
    expect(r.warnings).toEqual([]); expect(r.settings.visuals.userVariants.length).toBe(1);
    const u = r.settings.visuals.userVariants[0];
    expect(u.name).toBe("Legacy liquid"); expect(u.reactivityId).toBe("balanced");
    expect(JSON.stringify(u.params)).toContain("0.45");
  });
  it("a preset with no recorded feedback choice is marked ambiguous, not silently changed", () => {
    const u = uv(doc(legacy()))[0];
    expect(u.feedbackRecorded).toBe(false);
  });
  it("an explicit feedback choice is recorded and survives save → load", () => {
    const withFb = legacy({ params: { schema: 2, sparse: true, sections: { visual: { flow: 0.45, fbOn: 1 } } } });
    const u = uv(doc(withFb))[0];
    expect(u.feedbackRecorded).toBe(true);
    const round = uv(serialiseVdjSettings(parseVdjSettings(doc(withFb)).settings))[0];
    expect(round.feedbackRecorded).toBe(true);
    expect(JSON.stringify(round.params)).toMatch(/"fbOn":1/);
  });
  it("a deliberately-off feedback choice is stored explicitly (not dropped as a default)", () => {
    const off = legacy({ params: { schema: 2, sparse: true, sections: { visual: { fbOn: 0 } } } });
    const round = uv(serialiseVdjSettings(parseVdjSettings(doc(off)).settings))[0];
    expect(round.feedbackRecorded).toBe(true); expect(JSON.stringify(round.params)).toMatch(/"fbOn":0/);
  });
  it("ambiguous presets are not stored with an invented feedback value; no calibration history is persisted", () => {
    const text = serialiseVdjSettings(parseVdjSettings(doc(legacy())).settings);
    expect(text).not.toContain("feedbackRecorded"); expect(text).not.toContain("fbOn");
    for (const k of ["rangeDb", "gainDb", "learned"]) expect(text).not.toContain(k);
  });
});
