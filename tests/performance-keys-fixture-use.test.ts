import { describe, expect, it } from "vitest";
import { fixtureUse, type FixtureUseInput } from "../src/performance-keys/show/fixtureUse";

const base = (o: Partial<FixtureUseInput>): FixtureUseInput => ({ id: "a", name: "PAR 1", type: "par", excluded: null, hasDimmer: false, canColour: true, canDim: true, outputOk: true, warnings: [], groups: [], colourBlack: false, selected: true, owner: null, dimmerOverride: false, colourOverride: false, ...o });
const ctx = { brightnessFromKeys: true, colourOn: true, hasMap: true, regionTargets: [{ kind: "fixture" as const, id: "a" }], skipped: [], driven: ["a"] };

describe("which lights respond", () => {
  it("marks a selected, driven fixture as responding", () => {
    const [r] = fixtureUse([base({})], ctx);
    expect(r.brightness.ok).toBe(true); expect(r.colour?.ok).toBe(true);
  });
  it("explains an unselected PAR, one outside every region and one owned by sound-to-light", () => {
    const rows = fixtureUse([base({ id: "p", selected: false }), base({ id: "q", owner: "Sound-to-light is controlling this fixture" })], { ...ctx, driven: [] });
    expect(rows[0].brightness.text).toMatch(/Not selected/);
    expect(rows[0].colour?.text).toMatch(/Not in any Unified region/);
    expect(rows[1].brightness.text).toMatch(/Sound-to-light/);
  });
  it("uses group targets and skip reasons, and hides colour when sync is off", () => {
    const g = fixtureUse([base({ id: "g", groups: ["grp"] })], { ...ctx, regionTargets: [{ kind: "group", id: "grp" }], driven: [] });
    expect(g[0].colour?.text).toMatch(/not being driven/);
    const s = fixtureUse([base({})], { ...ctx, skipped: [{ id: "a", reason: "Owned by X" }], driven: [] });
    expect(s[0].colour?.text).toBe("Owned by X");
    expect(fixtureUse([base({})], { ...ctx, colourOn: false })[0].colour).toBeNull();
  });
  it("flags an RGB fixture whose colour is black, unless colour sync is driving it", () => {
    const black = fixtureUse([base({ colourBlack: true })], { ...ctx, driven: [] })[0];
    expect(black.brightness.ok).toBe(false); expect(black.brightness.text).toMatch(/black/);
    expect(fixtureUse([base({ colourBlack: true })], ctx)[0].brightness.ok).toBe(true);
  });
});
