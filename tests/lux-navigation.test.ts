import { describe, expect, it } from "vitest";
import { SUBVIEWS, WORKSPACES, helpFor, patchSection, resolveTarget, targetId } from "../src/ui/lighting/lightingNav";

const OLD_TABS = ["console", "performance", "studio", "dj", "stage", "pixel", "review", "academy", "laser", "desk", "fixtures", "io"];

describe("LUX navigation", () => {
  it("has the ten approved workspaces", () => {
    expect(WORKSPACES).toHaveLength(10);
  });

  it("gives every pre-redesign tab id its own home", () => {
    const homes = OLD_TABS.map((id) => `${targetId(resolveTarget(id)!)}#${patchSection(id) ?? ""}`);
    expect(new Set(homes).size).toBe(OLD_TABS.length);
    expect(targetId(resolveTarget("console")!)).toBe("live/console");
    expect(targetId(resolveTarget("performance")!)).toBe("live/looks");
    expect(targetId(resolveTarget("review")!)).toBe("dj/recording");
    expect(targetId(resolveTarget("io")!)).toBe("fixtures/patch");
    expect(patchSection("io")).toBe("io");
    expect(targetId(resolveTarget("fixtures/groups")!)).toBe("fixtures/patch");
    expect(patchSection("fixtures/calibration")).toBe("calibration");
    expect(targetId(resolveTarget("fixtures")!)).toBe("fixtures/patch");
  });

  it("round-trips every view, falls back inside a workspace and rejects unknown ids", () => {
    for (const [ws] of WORKSPACES) {
      for (const [sub] of SUBVIEWS[ws] ?? [[""]]) {
        const t = { ws, sub };
        expect(resolveTarget(targetId(t))).toEqual(t);
        expect(helpFor(t)).toBeTruthy();
      }
    }
    expect(resolveTarget("live/nope")).toEqual({ ws: "live", sub: "console" });
    expect(resolveTarget("nope")).toBeNull();
    expect(resolveTarget(null)).toBeNull();
  });
});
