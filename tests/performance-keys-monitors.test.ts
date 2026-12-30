import { describe, expect, it } from "vitest";
import { fitToScreens, nextScreen, screenOf, type Screen } from "../src/performance-keys/acceptance/monitors";

const A: Screen = { left: 0, top: 0, width: 1920, height: 1080 }; const B: Screen = { left: 1920, top: 0, width: 2560, height: 1440 }; const L: Screen = { left: -1280, top: 0, width: 1280, height: 1024 };
describe("pop-out placement across monitors", () => {
  it("keeps a window that is on a connected screen where it is", () => {
    expect(fitToScreens({ x: 2200, y: 100, w: 600, h: 400 }, [A, B]).moved).toBe(false); expect(screenOf({ x: 2200, y: 100, w: 600, h: 400 }, [A, B])).toBe(1);
  });
  it("brings a window remembered on a disconnected monitor back to the primary screen", () => {
    const r = fitToScreens({ x: 2200, y: 100, w: 600, h: 400 }, [A]); expect(r.moved).toBe(true); expect(r.rect.x).toBeGreaterThanOrEqual(0); expect(r.rect.x + r.rect.w).toBeLessThanOrEqual(1920);
    expect(fitToScreens({ x: -5000, y: -3000, w: 500, h: 300 }, [A, B]).rect).toEqual({ x: 40, y: 40, w: 500, h: 300 });
  });
  it("handles a monitor to the left (negative coordinates), and nudges a window hanging off an edge back inside", () => {
    expect(screenOf({ x: -900, y: 50, w: 500, h: 400 }, [A, L])).toBe(1); const r = fitToScreens({ x: 1700, y: 900, w: 600, h: 400 }, [A]); expect(r.rect.x + r.rect.w).toBeLessThanOrEqual(1920); expect(r.rect.y + r.rect.h).toBeLessThanOrEqual(1080);
  });
  it("limits an oversized window to the screen; with no screen list it changes nothing", () => {
    expect(fitToScreens({ x: 0, y: 0, w: 5000, h: 4000 }, [A]).rect.w).toBe(1920); expect(fitToScreens({ x: 9, y: 9, w: 50, h: 50 }, []).moved).toBe(false);
  });
  it("next monitor cycles and wraps; one screen stays on 0", () => {
    expect(nextScreen({ x: 100, y: 100, w: 400, h: 300 }, [A, B])).toBe(1); expect(nextScreen({ x: 2100, y: 100, w: 400, h: 300 }, [A, B])).toBe(0); expect(nextScreen({ x: 100, y: 100, w: 400, h: 300 }, [A])).toBe(0);
  });
});
