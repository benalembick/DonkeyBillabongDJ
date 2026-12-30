import { describe, expect, it } from "vitest";
import { DEFAULT_SCREEN, sanitiseScreen, screenLayout } from "../src/lighting/stage/screen";
import { ProgramFeed } from "../src/unified/programFeed";

describe("stage screen layout", () => {
  const s = (p: object) => sanitiseScreen({ ...DEFAULT_SCREEN, source: "program", ...p });
  it("contain letterboxes a 16:9 picture on a 2:1 panel (pillarbox) without cropping", () => {
    const l = screenLayout(8, 4, 16 / 9, s({ fit: "contain" })); expect(l.planeH).toBeCloseTo(4); expect(l.planeW).toBeCloseTo(4 * (16 / 9)); expect(l.uv).toMatchObject({ u0: 0, v0: 0, du: 1, dv: 1 });
  });
  it("cover fills the panel and crops the picture instead", () => {
    const l = screenLayout(4, 4, 16 / 9, s({ fit: "cover" })); expect(l.planeW).toBe(4); expect(l.planeH).toBe(4); expect(l.uv.du).toBeCloseTo(9 / 16); expect(l.uv.u0).toBeCloseTo((1 - 9 / 16) / 2);
  });
  it("stretch fills the panel with the whole picture", () => { const l = screenLayout(8, 2, 16 / 9, s({ fit: "stretch" })); expect([l.planeW, l.planeH]).toEqual([8, 2]); expect(l.uv.du).toBe(1); });
  it("aspect override and crop window change the fitted shape", () => {
    const wide = screenLayout(8, 4, 16 / 9, s({ fit: "contain", aspect: 32 / 9 })); expect(wide.planeW).toBe(8); expect(wide.planeH).toBeCloseTo(8 / (32 / 9));
    const crop = screenLayout(8, 4, 16 / 9, s({ fit: "stretch", crop: { x: 0.25, y: 0.5, w: 0.5, h: 0.5 } })); expect(crop.uv).toMatchObject({ u0: 0.25, v0: 0, du: 0.5, dv: 0.5 });
  });
  it("sanitising bounds everything and keeps the crop inside the picture", () => {
    const x = sanitiseScreen({ source: "program", fit: "bogus", aspect: 99, brightness: 50, crop: { x: 0.9, y: 0.9, w: 5, h: 5 } }); expect(x.fit).toBe("contain"); expect(x.aspect).toBe(8); expect(x.brightness).toBe(2); expect(x.crop.x + x.crop.w).toBeLessThanOrEqual(1.0001); expect(x.crop.y + x.crop.h).toBeLessThanOrEqual(1.0001);
    expect(sanitiseScreen(null).source).toBe("off");
  });
});

describe("ProgramFeed", () => {
  it("copies nothing until a viewer retains it, then is throttled and releases cleanly", () => {
    const feed = new ProgramFeed(10, 480, () => t); let t = 0; let tap: ((f: CanvasImageSource | null) => void) | null = null; feed.attach((fn) => { tap = fn; return () => {}; });
    tap!({ width: 100, height: 50 } as unknown as CanvasImageSource); expect(feed.version).toBe(0); expect(feed.active).toBe(false);
    const rel = feed.retain(); expect(feed.active).toBe(true); rel(); rel(); expect(feed.active).toBe(false);
  });
});
