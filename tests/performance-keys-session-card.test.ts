import { describe, expect, it } from "vitest";
import { sessionCard } from "../src/performance-keys/packs/sessionCard";
import type { PerformanceSession } from "../src/performance-keys/packs/sessions";

const base = (state: Partial<PerformanceSession["state"]>): PerformanceSession => ({ id: "s", name: "S", note: "", tags: [], favourite: false, factory: false, at: 0, pack: null, state: { live: {}, sampler: null, zones: null, macros: [], wheelMacro: null, mix: {}, mappings: null, showEnabled: null, launchpad: null, ...state } });
describe("session cards", () => {
  it("lights only what the session contains and counts it", () => {
    const c = sessionCard(base({ live: { smart: { mode: "easy" } as never, instrument: "factory.house-piano" }, macros: ["m1"], mix: { pan: 0 } }));
    expect(c.facets).toMatchObject({ smart: true, instrument: true, macros: true, mix: true, rhythm: false, visuals: false, launchpad: false }); expect(c.count).toBe(4); expect(c.tone).toBe("green");
  });
  it("tone follows visuals first, then rhythm, and an empty session still has a headline", () => {
    expect(sessionCard(base({ mappings: ["a"] })).tone).toBe("pink");
    expect(sessionCard(base({ live: { rhythm: { mode: "arp" } as never } })).tone).toBe("amber");
    const e = sessionCard(base({})); expect(e.count).toBe(0); expect(e.headline).toBe("Mix and settings"); expect(e.tone).toBe("blue");
  });
});
