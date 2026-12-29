import { describe, expect, it } from "vitest";
import { ColourSync, sanitiseSync, type SyncHost } from "../src/unified/colourSync";
import { presetMap, type Frame } from "../src/unified/regions";
import { DirectColourTest, DIRECT_COLOURS } from "../src/unified/hardwareTest";
import { createLightingRig, type LightingRig } from "./helpers/lightingHarness";

const strip = (cols: [number, number, number][]): Frame => { const w = 30, h = 10, d = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = cols[Math.min(2, Math.floor(x / 10))], i = (y * w + x) * 4; d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = 255; } return { data: d, w, h }; };
const RGB = strip([[255, 0, 0], [0, 255, 0], [0, 0, 255]]), BLUE = strip([[0, 0, 255], [0, 0, 255], [0, 0, 255]]);
const IDS = ["L", "C1", "C2", "R"];
function rig(cfg: Record<string, unknown> = {}) {
  const sent: Record<string, string>[] = [];
  const host: SyncHost = { fixtures: () => IDS.map((id, i) => ({ id, name: id, universe: 1, address: 1 + i * 10, type: "par", canColour: true, hasDimmer: true })), groups: () => [], ownedBy: () => null, isBlackout: () => false, isArmed: () => false, automate: (p) => { sent.push({ ...p.colours }); return null; }, releaseFixtures: () => { /* */ } };
  const s = new ColourSync(host, () => 0); const m = presetMap("three-zone");
  m.regions[0].targets = [{ kind: "fixture", id: "L" }]; m.regions[1].targets = [{ kind: "fixture", id: "C1" }, { kind: "fixture", id: "C2" }]; m.regions[2].targets = [{ kind: "fixture", id: "R" }];
  s.setMap(m); s.setConfig({ enabled: true, saturation: 1, intensity: 1, minLevel: 0, maxLevel: 1, holdMs: 0, minChange: 0, gentle: true, ...cfg });
  let t = 0; const run = (f: Frame, n: number, each?: () => void) => { for (let i = 0; i < n; i++) { t += 100; s.feed(f, t); each?.(); } };
  return { s, sent, run };
}
const ch = (hex: string) => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
/** The largest value on a channel whose target is 0 (an "off" channel) across every step of a transition. */
function offChannelExcursion(cfg: Record<string, unknown>) {
  const { run, sent } = rig(cfg); run(BLUE, 40); sent.length = 0; run(RGB, 40);
  // Blue starts everywhere, so the channels that start AT 0 and must stay there are: Left green, Centre red (and Right red/green).
  const stay: Record<string, number[]> = { L: [1], C1: [0], C2: [0], R: [0, 1] }; let worst = 0;
  for (const frame of sent) for (const id of IDS) { const c = ch(frame[id]); for (const k of stay[id]) worst = Math.max(worst, c[k]); }
  return worst;
}

describe("colour command accuracy (software, USC-COL)", () => {
  it("steady pure primaries reach the fixtures exactly, in both modes (software command accuracy)", () => {
    for (const accurate of [false, true]) { const { run, sent } = rig({ accurate }); run(RGB, 80); expect(sent.at(-1)).toEqual({ L: "#ff0000", C1: "#00ff00", C2: "#00ff00", R: "#0000ff" }); }
  });
  it("accurate mode never lets a channel whose target is 0 rise during a transition; the creative smoothing does (measured before/after)", () => {
    const before = offChannelExcursion({ accurate: false }), after = offChannelExcursion({ accurate: true });
    expect(before).toBeGreaterThan(40);      // creative: blue→red passes through green; blue→green passes through red
    expect(after).toBe(0);                   // accurate: exactly 0 on every off channel at every step
  });
  it("accurate mode ignores saturation and mode so the sampled colour is what is followed", () => {
    const { run, sent } = rig({ accurate: true, saturation: 2, mode: "complement" }); run(RGB, 80); expect(sent.at(-1)!.L).toBe("#ff0000");
  });
  it("the trace shows every stage and the first stage that differs from the source", () => {
    const { s, run } = rig({ accurate: true }); run(RGB, 60); const t = s.trace("C1")!;
    expect(t).toMatchObject({ region: "Centre", source: "picture", sampled: "#00ff00", processed: "#00ff00", smoothed: "#00ff00", requested: "#00ff00", mode: "accurate", skipped: null });
  });
  it("the deterministic test source replaces the picture (even a contaminated one) and uses the normal pipeline", () => {
    const dirty = strip([[255, 120, 0], [10, 255, 40], [90, 90, 255]]); const { s, run, sent } = rig({ accurate: true });
    s.setTestSource(["#ff0000", "#00ff00", "#0000ff"]); run(dirty, 60);
    expect(sent.at(-1)).toEqual({ L: "#ff0000", C1: "#00ff00", C2: "#00ff00", R: "#0000ff" }); expect(s.trace("L")!.source).toBe("test-source");
    s.setTestSource(null); run(dirty, 80); expect(sent.at(-1)!.L).not.toBe("#ff0000");
  });
  it("a single test colour covers every region (full-frame primaries and secondaries)", () => {
    for (const hex of ["#ff0000", "#00ffff", "#ff00ff", "#ffff00", "#ffffff", "#000000"]) { const { s, run, sent } = rig({ accurate: true }); s.setTestSource([hex]); run(RGB, 60); expect(Object.values(sent.at(-1)!)).toEqual([hex, hex, hex, hex]); }
  });
  it("accurate is opt-in and sanitised", () => { expect(sanitiseSync({}).accurate).toBe(false); expect(sanitiseSync({ accurate: "x" }).accurate).toBe(false); expect(sanitiseSync({ accurate: true }).accurate).toBe(true); });
});

describe("direct fixture colour test and channel report", () => {
  let r: LightingRig;
  const host = (rr: LightingRig) => ({ fixtures: () => rr.lx.fixtures().map((f) => ({ id: f.id, name: f.name, type: f.type, universe: f.universe, address: f.address, channelCount: f.channelCount, canColour: f.canColour })), automate: (p: never) => rr.lx.automate(p), releaseFixtures: (ids: string[], ms: number) => rr.lx.releaseAutomationFor(ids, ms), ownedBy: (id: string) => rr.lx.ownedBy(id), isBlackout: () => rr.svc.engine.isBlackout(), isArmed: () => false });
  it("writes exactly the requested RGB and zero on the other colour channels, then hands back", async () => {
    r = await createLightingRig(); const d = new DirectColourTest(host(r) as never);
    for (const c of DIRECT_COLOURS) {
      expect(d.start("par1", c.hex)).toBeNull();
      const rep = r.lx.channelReport("par1")!; const v = (t: string) => rep.rows.find((x) => x.type === t)?.final ?? 0;
      expect([v("red"), v("green"), v("blue")]).toEqual(ch(c.hex));
    }
    d.stop(); expect(r.lx.channelReport("par1")!.rows.find((x) => x.type === "red")!.final).toBe(0);
  });
  it("refuses under blackout, for owned fixtures and for bad colours; never arms", async () => {
    r = await createLightingRig(); const d = new DirectColourTest(host(r) as never);
    expect(d.start("par1", "red")).toMatch(/not a colour/); r.svc.setSound({ enabled: true, fixtures: ["par1"] }); expect(d.start("par1", "#ff0000")).toMatch(/Owned/);
    r.svc.setSound({ enabled: false, fixtures: [] }); r.svc.engine.setBlackout(true); expect(d.start("par1", "#ff0000")).toMatch(/Blackout/); expect(r.svc.engine.isBlackout()).toBe(true);
  });
  it("the channel report lists the layers that hold each channel", async () => {
    r = await createLightingRig(); r.svc.setDesk(1, 3, 90); r.lx.automate({ fixtureIds: ["par1"], colours: { par1: "#ff0000" }, dimmer: 1, fadeMs: 0 });
    const rep = r.lx.channelReport("par1")!; const blue = rep.rows.find((x) => x.type === "blue")!;
    expect(blue.layers.some((l) => l.layer === "desk" && l.value === 90)).toBe(true); expect(blue.final).toBe(0);   // the performance layer claims blue = 0 over the desk value
    expect(rep.owner).toBeNull();
  });
});
