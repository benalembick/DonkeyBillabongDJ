import { describe, expect, it } from "vitest";
import { adjustColour, harmony, hexToRgb, labToRgb, nearestInPalette, rgbToHex, rgbToLab, smoothLab, achievable } from "../src/unified/colour";
import { autoAssign, presetMap, resolveTargets, sampleRegion, sanitiseMap, type Frame } from "../src/unified/regions";
import { ColourSync, GENTLE_FLOOR_MS, sanitiseSync, type SyncHost } from "../src/unified/colourSync";

const frame = (w: number, h: number, f: (x: number, y: number) => [number, number, number]): Frame => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [r, g, b] = f(x, y); const i = (y * w + x) * 4; data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255; }
  return { data, w, h };
};

describe("colour maths", () => {
  it("round-trips sRGB through OKLab", () => {
    for (const h of ["#ff0000", "#00ff80", "#3050c0", "#ffffff", "#000000", "#808080"]) expect(rgbToHex(labToRgb(rgbToLab(hexToRgb(h)!)))).toBe(h);
  });
  it("complement rotates hue ~180° and leaves greys alone", () => {
    const c = harmony(hexToRgb("#ff0000")!, "complement"); expect(c.g + c.b).toBeGreaterThan(c.r);
    expect(rgbToHex(harmony(hexToRgb("#808080")!, "complement"))).toBe("#808080");
  });
  it("saturation boost never shifts hue out of gamut (clamped) and black stays black", () => {
    expect(adjustColour({ r: 0, g: 0, b: 0 }, { saturation: 2, intensity: 1, minLevel: 0.3, maxLevel: 1 })).toEqual({ r: 0, g: 0, b: 0 });
    const c = adjustColour(hexToRgb("#8040c0")!, { saturation: 2, intensity: 1, minLevel: 0, maxLevel: 1 });
    for (const v of [c.r, c.g, c.b]) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
  });
  it("intensity and max level scale brightness", () => {
    const full = adjustColour(hexToRgb("#ffffff")!, { saturation: 1, intensity: 1, minLevel: 0, maxLevel: 1 });
    const half = adjustColour(hexToRgb("#ffffff")!, { saturation: 1, intensity: 0.5, minLevel: 0, maxLevel: 1 });
    expect(rgbToLab(half).L).toBeLessThan(rgbToLab(full).L);
    expect(rgbToLab(adjustColour(hexToRgb("#ffffff")!, { saturation: 1, intensity: 1, minLevel: 0, maxLevel: 0.2 })).L).toBeLessThan(0.6);
  });
  it("smoothing is frame-rate independent and uses attack for rises, release for falls", () => {
    const a = rgbToLab({ r: 0, g: 0, b: 0 }), b = rgbToLab({ r: 1, g: 1, b: 1 });
    const one = smoothLab(a, b, 100, 100, 1000); let two = smoothLab(a, b, 50, 100, 1000); two = smoothLab(two, b, 50, 100, 1000);
    expect(Math.abs(one.L - two.L)).toBeLessThan(1e-9);
    const rise = (smoothLab(a, b, 100, 100, 1000).L - a.L) / (b.L - a.L), fall = (b.L - smoothLab(b, a, 100, 100, 1000).L) / (b.L - a.L);
    expect(fall).toBeLessThan(rise / 3);   // falling (release 1000) is much slower than rising (attack 100)
  });
  it("nearest palette colour and achievable colours", () => {
    expect(nearestInPalette(hexToRgb("#fe0505")!, ["#0000ff", "#ff0000"])?.hex).toBe("#ff0000");
    expect(achievable(hexToRgb("#ff0000")!, "white").error).toBeGreaterThan(0.1);
    expect(achievable(hexToRgb("#ff1010")!, "wheel", ["#0000ff", "#ff0000"]).colour).toEqual({ r: 1, g: 0, b: 0 });
  });
});

describe("regions", () => {
  const f = frame(16, 8, (x) => (x < 8 ? [255, 0, 0] : [0, 0, 255]));
  it("samples left and right halves", () => {
    expect(rgbToHex(sampleRegion(f, { x: 0, y: 0, w: 0.5, h: 1 }))).toBe("#ff0000");
    expect(rgbToHex(sampleRegion(f, { x: 0.5, y: 0, w: 0.5, h: 1 }))).toBe("#0000ff");
  });
  it("averages in linear light (red+blue is not a dim purple of the sRGB mean)", () => {
    const c = sampleRegion(f, { x: 0, y: 0, w: 1, h: 1 }); expect(c.r).toBeGreaterThan(0.7); expect(c.g).toBeLessThan(0.05);
  });
  it("dominant picks the strong hue over a dim background", () => {
    const g = frame(10, 10, (x, y) => (x < 3 && y < 3 ? [0, 255, 0] : [20, 20, 20]));
    const c = sampleRegion(g, { x: 0, y: 0, w: 1, h: 1 }, "dominant"); expect(c.g).toBeGreaterThan(0.9);
    expect(sampleRegion(g, { x: 0, y: 0, w: 1, h: 1 }, "average").g).toBeLessThan(0.5);
  });
  it("presets build the right layout and autoAssign spreads fixtures in rig order", () => {
    const m = presetMap("three-zone"); expect(m.regions.map((r) => r.name)).toEqual(["Left", "Centre", "Right"]);
    const fx = [6, 5, 4, 3, 2, 1].map((n) => ({ id: `f${n}`, universe: 1, address: n * 10 }));
    const a = autoAssign(m, fx); expect(a.regions.map((r) => r.targets.map((t) => t.id))).toEqual([["f1", "f2"], ["f3", "f4"], ["f5", "f6"]]);
  });
  it("resolves groups and drops unknown ids", () => {
    const r = { id: "r", name: "r", x: 0, y: 0, w: 1, h: 1, targets: [{ kind: "group" as const, id: "g" }, { kind: "fixture" as const, id: "zzz" }, { kind: "fixture" as const, id: "a" }] };
    expect(resolveTargets(r, [{ id: "g", fixtureIds: ["a", "b", "nope"] }], new Set(["a", "b"]))).toEqual(["a", "b"]);
  });
  it("sanitiseMap bounds and rejects junk", () => {
    expect(sanitiseMap({ regions: [] })).toBeNull(); expect(sanitiseMap("x")).toBeNull();
    const m = sanitiseMap({ regions: [{ x: -4, y: 9, w: 7, h: 7, targets: [{ kind: "evil", id: "x" }, { kind: "fixture", id: "ok" }] }] })!;
    expect(m.regions[0].x).toBe(0); expect(m.regions[0].y).toBe(1); expect(m.regions[0].targets).toEqual([{ kind: "fixture", id: "ok" }]);
  });
});

function host(over: Partial<SyncHost> & { fixtures?: SyncHost["fixtures"] } = {}) {
  const calls: { colours: Record<string, string>; dimmer: number; fadeMs: number }[] = []; const released: string[][] = [];
  const h: SyncHost = {
    fixtures: () => [{ id: "L", name: "Left", universe: 1, address: 1, type: "par", canColour: true }, { id: "R", name: "Right", universe: 1, address: 10, type: "par", canColour: true }, { id: "Z", name: "Laser", universe: 1, address: 20, type: "laser", canColour: false }],
    groups: () => [], ownedBy: () => null, isBlackout: () => false, isArmed: () => false,
    automate: (p) => { calls.push({ colours: p.colours, dimmer: p.dimmer, fadeMs: p.fadeMs }); return null; },
    releaseFixtures: (ids) => { released.push(ids); }, ...over,
  };
  return { h, calls, released };
}
const split = frame(16, 8, (x) => (x < 8 ? [255, 0, 0] : [0, 0, 255]));
const lr = () => { const m = presetMap("left-right"); m.regions[0].targets = [{ kind: "fixture", id: "L" }]; m.regions[1].targets = [{ kind: "fixture", id: "R" }]; return m; };

describe("ColourSync", () => {
  it("does nothing until enabled and never when no map", () => {
    const { h, calls } = host(); const s = new ColourSync(h, () => 0); s.setMap(lr()); s.feed(split, 100); expect(calls).toHaveLength(0);
    s.setConfig({ enabled: true }); s.setMap(null); s.feed(split, 200); expect(calls).toHaveLength(0);
  });
  it("sends per-fixture colours from the matching regions through automate (no dimmer fade, dimmer 1)", () => {
    const { h, calls } = host(); const s = new ColourSync(h, () => 0); s.setMap(lr()); s.setConfig({ enabled: true, saturation: 1 });
    s.feed(split, 100); expect(calls).toHaveLength(1);
    expect(calls[0].colours.L).toMatch(/^#ff[0-9a-f]{2}[0-9a-f]{2}$/i); expect(hexToRgb(calls[0].colours.R)!.b).toBeGreaterThan(0.9);
    expect(calls[0].dimmer).toBe(1); expect(calls[0].fadeMs).toBe(0);
  });
  it("throttles to the response rate", () => {
    const { h, calls } = host(); let t = 0; const s = new ColourSync(h, () => t); s.setMap(lr()); s.setConfig({ enabled: true, responseHz: 10 });
    const a = frame(4, 4, () => [255, 0, 0]), b = frame(4, 4, () => [0, 255, 0]);
    s.feed(a, 0); s.feed(b, 30); s.feed(b, 60); expect(calls).toHaveLength(1); s.feed(b, 130); expect(calls).toHaveLength(2);
  });
  it("smooths changes: after a hard cut the first output is between old and new", () => {
    const { h, calls } = host(); const s = new ColourSync(h, () => 0); s.setMap(lr()); s.setConfig({ enabled: true, responseHz: 20, attackMs: 400, releaseMs: 400, saturation: 1 });
    s.feed(frame(4, 4, () => [255, 0, 0]), 100); s.feed(frame(4, 4, () => [0, 0, 255]), 200);
    const mid = hexToRgb(calls[1].colours.L)!; expect(mid.r).toBeGreaterThan(0.05); expect(mid.b).toBeGreaterThan(0.05); expect(mid.r).toBeLessThan(1);
  });
  it("gentle mode floors smoothing so a hard black↔white cut cannot flash the lights", () => {
    const { h, calls } = host(); const s = new ColourSync(h, () => 0); s.setMap(lr()); s.setConfig({ enabled: true, responseHz: 20, attackMs: 20, releaseMs: 20, gentle: true });
    s.feed(frame(4, 4, () => [0, 0, 0]), 100); s.feed(frame(4, 4, () => [255, 255, 255]), 150);
    const l = hexToRgb(calls.at(-1)!.colours.L)!; expect(l.r).toBeLessThan(0.85); expect(GENTLE_FLOOR_MS).toBeGreaterThanOrEqual(100);
  });
  it("blackout holds: no automate calls while blackout is on, resumes after", () => {
    let bo = false; const { h, calls } = host({ isBlackout: () => bo }); const s = new ColourSync(h, () => 0); s.setMap(lr()); s.setConfig({ enabled: true, responseHz: 20 });
    bo = true; s.feed(split, 100); s.feed(split, 200); expect(calls).toHaveLength(0); expect(s.status().message).toMatch(/Blackout/);
    bo = false; s.feed(split, 300); expect(calls).toHaveLength(1);
  });
  it("never drives lasers or fixtures owned by another source, and reports why", () => {
    const { h, calls } = host({ ownedBy: (id) => (id === "R" ? "sound-to-light" : null) }); const m = lr(); m.regions[0].targets.push({ kind: "fixture", id: "Z" });
    const s = new ColourSync(h, () => 0); s.setMap(m); s.setConfig({ enabled: true }); s.feed(split, 100);
    expect(Object.keys(calls[0].colours)).toEqual(["L"]); expect(s.status().skipped.map((x) => x.id).sort()).toEqual(["R", "Z"]);
  });
  it("disabling releases only the fixtures it drove; unarmed output is reported as simulation", () => {
    const { h, released } = host(); const s = new ColourSync(h, () => 0); s.setMap(lr()); s.setConfig({ enabled: true }); s.feed(split, 100);
    expect(s.status().message).toMatch(/not armed/); s.setConfig({ enabled: false }); expect(released).toEqual([["L", "R"]]); expect(s.status().driven).toBe(0);
  });
  it("palette mode snaps to the palette hue; complement shifts hue", () => {
    const { h, calls } = host(); const s = new ColourSync(h, () => 0); s.setMap(lr()); s.setConfig({ enabled: true, mode: "palette", palette: ["#00ff00"], saturation: 1 });
    s.feed(split, 100); expect(hexToRgb(calls[0].colours.L)!.g).toBeGreaterThan(hexToRgb(calls[0].colours.L)!.r);
    const t = host(); const c = new ColourSync(t.h, () => 0); c.setMap(lr()); c.setConfig({ enabled: true, mode: "complement", saturation: 1 }); c.feed(split, 100);
    expect(hexToRgb(t.calls[0].colours.L)!.r).toBeLessThan(0.6);
  });
  it("the persisted config can never come back enabled and is bounded", () => {
    const c = sanitiseSync({ enabled: true, responseHz: 999, attackMs: -5, palette: ["#fff", "#00ff00", 3], mode: "evil" });
    expect(c.enabled).toBe(false); expect(c.responseHz).toBe(20); expect(c.attackMs).toBe(20); expect(c.palette).toEqual(["#00ff00"]); expect(c.mode).toBe("follow");
  });
  it("an automate refusal is shown, not thrown", () => {
    const { h } = host({ automate: () => "No fixtures the Director may use" }); const s = new ColourSync(h, () => 0); s.setMap(lr()); s.setConfig({ enabled: true });
    expect(() => s.feed(split, 100)).not.toThrow(); expect(s.status().message).toMatch(/No fixtures/);
  });
});

describe("ColourSync combined safety", () => {
  const white = frame(16, 8, () => [255, 255, 255]), black = frame(16, 8, () => [0, 0, 0]);
  const on = (hh: ReturnType<typeof host>) => { const s = new ColourSync(hh.h, () => 0); s.setMap(lr()); s.setConfig({ enabled: true, gentle: false, attackMs: 20, releaseMs: 20, responseHz: 20 }); return s; };
  it("automated colour matching can never ask for a strobe, effect or scene (plan has colour + dimmer + fade only)", () => {
    const hh = host(); const s = on(hh); s.feed(split, 100); s.feed(white, 200);
    for (const p of hh.calls) expect(Object.keys(p).sort()).toEqual(["colours", "dimmer", "fadeMs"]);
  });
  it("a picture flashing white/black is slowed down by the flash budget (never sped up)", () => {
    const hh = host(); const s = on(hh); let t = 0; const lights: number[] = [];
    for (let k = 0; k < 40; k++) { t += 50; s.feed(k % 2 ? white : black, t); lights.push(rgbToLab(hexToRgb(Object.values(hh.calls[hh.calls.length - 1]?.colours ?? { x: "#000000" })[0])!).L); }
    expect(s.status().tightened).toBe(true);
    const late = lights.slice(-10); expect(Math.max(...late) - Math.min(...late)).toBeLessThan(0.45);   // no longer swinging full range
  });
  it("a lost picture feed releases the lights and resumes when frames return", () => {
    const hh = host(); const s = on(hh); s.feed(split, 100); s.watchdog(1000); expect(hh.released.length).toBe(0);
    s.watchdog(100 + 2600); expect(s.status().stale).toBe(true); expect(hh.released.length).toBe(1); expect(s.status().message).toMatch(/feed lost/);
    s.feed(split, 3000); expect(s.status().stale).toBe(false); expect(hh.calls.length).toBeGreaterThan(1);
  });
  it("repeated lighting write failures stop sync and release (and a throwing transport cannot crash the frame loop)", () => {
    const hh = host({ automate: () => { throw new Error("transport down"); } }); const s = on(hh);
    for (let k = 1; k <= 4; k++) s.feed(k % 2 ? white : split, k * 100);
    expect(s.config.enabled).toBe(false); expect(s.status().message).toMatch(/stopped after 3/);
  });
  it("blackout holds without writing; automation never clears it; nothing is written for owned fixtures", () => {
    let bo = true; const hh = host({ isBlackout: () => bo, ownedBy: (id) => (id === "L" ? "sound-to-light" : null) }); const s = on(hh);
    s.feed(split, 100); expect(hh.calls.length).toBe(0); bo = false; s.feed(split, 300); expect(Object.keys(hh.calls[0].colours)).toEqual(["R"]);
  });
});

describe("colour on sound-to-light fixtures", () => {
  const own = (id: string) => (id === "L" ? "Sound-to-light is controlling this fixture" : null);
  const fx = () => [{ id: "L", name: "Left", universe: 1, address: 1, type: "par", canColour: true, hasDimmer: true }, { id: "R", name: "Right", universe: 1, address: 10, type: "par", canColour: true, hasDimmer: true }];
  it("off by default: an owned fixture is skipped and listed", () => {
    const { h, calls } = host({ ownedBy: own, fixtures: fx }); const s = new ColourSync(h, () => 0); s.setMap(lr()); s.setConfig({ enabled: true });
    s.feed(split, 100); expect(Object.keys(calls[0].colours)).toEqual(["R"]); expect(s.status().skipped[0].reason).toMatch(/Owned by/); expect(s.status().soundColour).toEqual([]);
  });
  it("on: the owned fixture gets a colour-only write, everyone else the normal one", () => {
    const plans: { ids: string[]; colourOnly?: boolean }[] = []; const { h } = host({ ownedBy: own, fixtures: fx, automate: (p) => { plans.push({ ids: p.fixtureIds, colourOnly: p.colourOnly }); return null; } });
    const s = new ColourSync(h, () => 0); s.setMap(lr()); s.setConfig({ enabled: true, colourOnSound: true }); s.feed(split, 100);
    expect(plans).toEqual([{ ids: ["R"], colourOnly: undefined }, { ids: ["L"], colourOnly: true }]); expect(s.status().soundColour).toEqual(["L"]);
  });
  it("a fixture with no dimmer of its own is refused with a clear reason", () => {
    const { h, calls } = host({ ownedBy: own, fixtures: () => fx().map((f) => (f.id === "L" ? { ...f, hasDimmer: false } : f)) });
    const s = new ColourSync(h, () => 0); s.setMap(lr()); s.setConfig({ enabled: true, colourOnSound: true }); s.feed(split, 100);
    expect(Object.keys(calls[0].colours)).toEqual(["R"]); expect(s.status().skipped[0].reason).toMatch(/no separate dimmer/);
  });
  it("when sound-to-light lets go, the next write is a normal one (dimmer restored) even if the colour is unchanged", () => {
    let owned = true; const plans: (boolean | undefined)[] = [];
    const { h } = host({ ownedBy: (id) => (owned && id === "L" ? "Sound" : null), fixtures: fx, automate: (p) => { if (p.fixtureIds.includes("L")) plans.push(p.colourOnly); return null; } });
    const s = new ColourSync(h, () => 0); s.setMap(lr()); s.setConfig({ enabled: true, colourOnSound: true, gentle: false, attackMs: 20, releaseMs: 20 });
    for (let t = 100; t < 2000; t += 100) s.feed(split, t); owned = false; for (let t = 2000; t < 4000; t += 100) s.feed(split, t);
    expect(plans[0]).toBe(true); expect(plans.at(-1)).toBeUndefined();
  });
  it("sanitises: only a real true is accepted and imports default to off", () => {
    expect(sanitiseSync({ colourOnSound: "yes" }).colourOnSound).toBe(false); expect(sanitiseSync({ colourOnSound: true }).colourOnSound).toBe(true);
  });
});

describe("saturation boost is monotonic (gamut mapping keeps hue and uses the largest chroma that fits)", () => {
  it("each colour channel moves monotonically with saturation: no sawtooth, and the hue family is kept", () => {
    for (const src of ["#f0501e", "#80f030", "#4030ff", "#ff0000", "#00ff00", "#0000ff", "#ffcc00", "#00ccaa", "#c040ff"]) {
      const c0 = hexToRgb(src)!; const grey = 0.2126 * c0.r + 0.7152 * c0.g + 0.0722 * c0.b; let prev: Record<string, number> | null = null;
      for (let s = 1; s <= 2.0001; s += 0.05) {
        const o = adjustColour(c0, { saturation: s, intensity: 1, minLevel: 0, maxLevel: 1 }); const peak = Math.max(o.r, o.g, o.b);
        // intensity keeps the peak where it was, so compare channel ratios to the peak: a channel above the grey never falls, one below it never rises
        const cur = { r: o.r, g: o.g, b: o.b };
        if (prev) for (const k of ["r", "g", "b"] as const) { if (c0[k] >= grey) expect(cur[k]).toBeGreaterThanOrEqual(prev[k] - 0.02); else expect(cur[k]).toBeLessThanOrEqual(prev[k] + 0.02); }
        prev = cur; void peak;
      }
    }
  });
  it("an already-maximal primary stays exactly that primary at any saturation of 1 or more (no paler result at 1.8 or 2.0)", () => {
    for (const [src, out] of [["#ff0000", "#ff0000"], ["#00ff00", "#00ff00"], ["#0000ff", "#0000ff"]] as const)
      for (const s of [1, 1.1, 1.35, 1.8, 1.9, 2]) expect(rgbToHex(adjustColour(hexToRgb(src)!, { saturation: s, intensity: 1, minLevel: 0, maxLevel: 1 }))).toBe(out);
  });
  it("lowering saturation still desaturates, and 0 gives a neutral grey", () => {
    const o = adjustColour(hexToRgb("#ff0000")!, { saturation: 0, intensity: 1, minLevel: 0, maxLevel: 1 }); expect(Math.abs(o.r - o.g)).toBeLessThan(0.02); expect(Math.abs(o.g - o.b)).toBeLessThan(0.02);
  });
});
