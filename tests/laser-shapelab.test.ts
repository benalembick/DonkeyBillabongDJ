import { describe, expect, it } from "vitest";
import { colourDmx, dmxForState, LaserLiveDriver, PES_COLOURS } from "../src/laser/liveOutput";
import { builtinProfile, PES_MULTI_ID } from "../src/laser/pes";
import { migrateMeta, emptyMeta } from "../src/laser/patterns";

describe("PES colours (owner-observed CH9)", () => {
  it("maps to the observed ranges", () => {
    for (const [hex, id] of [["#ff0000", "red"], ["#00ff00", "green"], ["#0000ff", "blue"], ["all", "all"]] as const) {
      const c = PES_COLOURS.find((x) => x.id === id)!;
      const v = colourDmx(hex);
      expect(v).toBeGreaterThanOrEqual(c.min);
      expect(v).toBeLessThanOrEqual(c.max);
    }
  });
  it("sends them on CH9", () => {
    const p = builtinProfile(PES_MULTI_ID)!;
    const m = dmxForState(p, { params: { colour: "#00ff00", blackout: false }, pattern: `${PES_MULTI_ID}#3` } as never);
    expect(m.get(9)).toBe(71);
  });
});

describe("Shape Lab driver + captures", () => {
  it("writes raw channel values and goes dark on null", () => {
    const writes: [number, number][][] = [];
    const port = { engine: { setChannels: (_l: string, _u: number, v: [number, number][]) => writes.push(v) }, getConfig: () => ({ fixtures: [{ id: "a", universe: 1, address: 66, channelCount: 9, defId: PES_MULTI_ID }] }), isArmed: () => true };
    const d = new LaserLiveDriver(port as never);
    d.applyRaw(new Map([[1, 96], [4, 60]]));
    expect(writes[0]).toContainEqual([66, 96]);
    expect(writes[0]).toContainEqual([69, 60]);
    d.applyRaw(null);
    expect(writes[1].every(([, v]) => v === 0)).toBe(true);
  });
  it("sanitises stored captures", () => {
    const m = migrateMeta({ shapes: [{ id: "x", label: "Initial", baseline: true, dmx: [96, 300, -5], note: "circle", image: "javascript:1" }, 5] }, "p");
    expect(m.shapes).toHaveLength(1);
    expect(m.shapes[0].dmx).toEqual([96, 255, 0]);
    expect(m.shapes[0].image).toBeNull();
    expect(emptyMeta("p").shapes).toEqual([]);
  });
});

import { tracePhoto } from "../src/laser/trace";

function ringImage(n = 120, r = 40, thick = 3) {
  const data = new Uint8ClampedArray(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const d = Math.hypot(x - n / 2, y - n / 2);
    const lit = Math.abs(d - r) < thick / 2;
    const i = (y * n + x) * 4;
    data[i] = 10; data[i + 1] = lit ? 255 : 12; data[i + 2] = 10; data[i + 3] = 255;
  }
  return { width: n, height: n, data };
}

describe("photo tracing", () => {
  it("traces a photographed ring into one closed round path", () => {
    const t = tracePhoto(ringImage());
    expect(t.paths.length).toBeGreaterThanOrEqual(1);
    const p = t.paths[0];
    expect(p.closed).toBe(true);
    const radii = p.pts.map(([x, y]) => Math.hypot(x, y));
    expect(Math.min(...radii)).toBeGreaterThan(0.7);
    expect(Math.max(...radii)).toBeLessThan(0.95);
  });
  it("traces an open line and rejects a blank photo", () => {
    const n = 100, data = new Uint8ClampedArray(n * n * 4);
    for (let i = 0; i < n * n; i++) { data[i * 4] = 8; data[i * 4 + 1] = 8; data[i * 4 + 2] = 8; data[i * 4 + 3] = 255; }
    expect(tracePhoto({ width: n, height: n, data }).paths).toHaveLength(0);
    for (let x = 10; x < 90; x++) for (let y = 48; y < 52; y++) { const i = (y * n + x) * 4; data[i] = 255; data[i + 1] = 40; }
    const t = tracePhoto({ width: n, height: n, data });
    expect(t.paths[0].closed).toBe(false);
    expect(t.paths[0].pts.length).toBeLessThanOrEqual(4);
  });
});

describe("photo tracing — glowing bars on a graded wall", () => {
  it("finds four full-height bars, not fragments", () => {
    const W = 430, H = 140, data = new Uint8ClampedArray(W * H * 4);
    const bars = [170, 235, 310, 370];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const wall = 150 + (x / W) * 70; // brighter to the right
      let r = wall, g = wall - 5, b = wall - 12;
      for (const bx of bars) {
        const dx = Math.abs(x - bx), along = y > 20 && y < 120 ? 1 : 0.0;
        const glow = along * Math.exp(-(dx * dx) / 18) * (0.5 + 0.5 * Math.sin(((y - 20) / 100) * Math.PI));
        g = Math.min(255, g + glow * 90); r = Math.max(0, r - glow * 70); b = Math.max(0, b - glow * 50);
      }
      const i = (y * W + x) * 4; data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255;
    }
    const t = tracePhoto({ width: W, height: H, data });
    const tall = t.paths.filter((p) => { const ys = p.pts.map((q) => q[1]); return Math.max(...ys) - Math.min(...ys) > 0.5; });
    expect(tall.length).toBe(4);
  });
});

describe("photo tracing — glowing outlines", () => {
  it("keeps four glowing rings as outlines, not single lines", () => {
    const W = 690, H = 220, data = new Uint8ClampedArray(W * H * 4);
    const cs = [150, 290, 470, 610];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const wall = 160 + (x / W) * 50;
      let g = wall, r = wall, b = wall - 10;
      for (const cx of cs) {
        const d = Math.hypot(x - cx, y - 110);
        const core = Math.exp(-((d - 30) ** 2) / 10);
        const halo = Math.exp(-((d - 30) ** 2) / 220) * 0.55 + (d < 30 ? 0.35 : 0);
        const k = core + halo;
        g = Math.min(255, g + k * 80); r = Math.max(0, r - k * 85); b = Math.max(0, b - k * 40);
      }
      const i = (y * W + x) * 4; data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255;
    }
    const t = tracePhoto({ width: W, height: H, data });
    expect(t.paths.filter((p) => p.closed).length).toBeGreaterThanOrEqual(4);
  });
});

describe("effects use the operator's taught patterns", () => {
  const mk = (res: (p: string, r: string | null) => unknown) => {
    const writes: [number, number][][] = [];
    const port = { engine: { setChannels: (_l: string, _u: number, v: [number, number][]) => writes.push(v) }, getConfig: () => ({ fixtures: [{ id: "a", universe: 1, address: 1, channelCount: 9, defId: PES_MULTI_ID }] }), isArmed: () => true };
    const d = new LaserLiveDriver(port as never);
    d.setLibrary({ resolve: res } as never);
    return { d, writes };
  };
  const st = (pattern: string) => ({ params: { colour: "#ff0000", blackout: false }, pattern, activeLayers: [], warnings: [], local: 0, phase: 0, beat: 0 }) as never;
  it("sends the taught pattern value and size for a mapped built-in shape", () => {
    const { d, writes } = mk(() => ({ slot: 3, pattern: 35, size: 7 }));
    d.apply(st("virtual/star"));
    expect(writes[0]).toContainEqual([2, 35]);
    expect(writes[0]).toContainEqual([8, 7]);
  });
  it("goes dark for a built-in shape with no laser pattern chosen", () => {
    const { d, writes } = mk(() => "unmapped");
    d.apply(st("virtual/star"));
    expect(writes[0].every(([, v]) => v === 0)).toBe(true);
  });
});
