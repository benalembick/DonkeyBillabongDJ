// Focused cost of one Unified colour-sync sample (64x36 frame, 12 regions, 3 modes).
import { describe, expect, it } from "vitest";
import { sampleRegion, type Frame } from "../../src/unified/regions";
import { smoothLab, adjustColour, rgbToLab } from "../../src/unified/colour";

describe("unified sync cost", () => {
  it("sampling 12 regions on a 64x36 frame stays well under a frame budget", () => {
    const data = new Uint8ClampedArray(64 * 36 * 4);
    for (let i = 0; i < data.length; i++) data[i] = (i * 31) & 255;
    const f: Frame = { data, w: 64, h: 36 };
    const regions = Array.from({ length: 12 }, (_, i) => ({ x: (i % 4) / 4, y: Math.floor(i / 4) / 3, w: 0.25, h: 1 / 3 }));
    for (const mode of ["average", "dominant", "vibrant"] as const) {
      const N = 400, t0 = performance.now();
      for (let k = 0; k < N; k++) for (const r of regions) sampleRegion(f, r, mode);
      const per = (performance.now() - t0) / N;
      console.log(`sample 12 regions (${mode}): ${per.toFixed(3)} ms/frame`);
      expect(per).toBeLessThan(5); // generous: 12 Hz budget is 83 ms
    }
  });
  it("colour maths for 48 fixtures per tick is negligible", () => {
    const N = 2000, t0 = performance.now();
    let acc = 0;
    for (let k = 0; k < N; k++) for (let i = 0; i < 48; i++) { const l = rgbToLab({ r: i * 5, g: 100, b: 255 - i }); acc += l.L; }
    const per = (performance.now() - t0) / N;
    console.log(`lab convert x48: ${per.toFixed(3)} ms/tick`);
    expect(per).toBeLessThan(2);
    expect(acc).toBeGreaterThan(0);
    expect(typeof smoothLab).toBe("function"); expect(typeof adjustColour).toBe("function");
  });
});
