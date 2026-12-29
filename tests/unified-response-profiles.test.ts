import { describe, expect, it } from "vitest";
import { ColourSync, SYNC_PROFILES, sanitiseSync, profileOf, type SyncHost } from "../src/unified/colourSync";
import { presetMap, type Frame } from "../src/unified/regions";
import { hexToRgb } from "../src/unified/colour";

const fr = (rgb: [number, number, number]): Frame => { const d = new Uint8ClampedArray(4 * 4 * 4); for (let i = 0; i < 16; i++) { d[i * 4] = rgb[0]; d[i * 4 + 1] = rgb[1]; d[i * 4 + 2] = rgb[2]; d[i * 4 + 3] = 255; } return { data: d, w: 4, h: 4 }; };
function host() { const calls: Record<string, string>[] = []; const h: SyncHost = { fixtures: () => [{ id: "L", name: "L", universe: 1, address: 1, type: "par", canColour: true }], groups: () => [], ownedBy: () => null, isBlackout: () => false, isArmed: () => false, automate: (p) => { calls.push(p.colours); return null; }, releaseFixtures: () => { /* */ } }; return { h, calls }; }
const map = () => { const m = presetMap("left-right"); m.regions[0].targets = [{ kind: "fixture", id: "L" }]; m.regions[1].targets = []; return m; };

describe("colour response profiles (IHA-07)", () => {
  it("each profile applies bounded values and reads back as itself; hand edits become custom", () => {
    const { h } = host(); const s = new ColourSync(h, () => 0);
    for (const id of Object.keys(SYNC_PROFILES) as (keyof typeof SYNC_PROFILES)[]) { s.setConfig({ profile: id }); expect(s.config.profile).toBe(id); expect(s.config.responseHz).toBe(SYNC_PROFILES[id].values.responseHz); expect(profileOf(s.config)).toBe(id); }
    s.setConfig({ attackMs: 333 }); expect(s.config.profile).toBe("custom");
    expect(sanitiseSync({ minChange: 999, holdMs: -5 })).toMatchObject({ minChange: 30, holdMs: 0 });
    expect(sanitiseSync({ enabled: true }).enabled).toBe(false);
  });
  it("hold keeps a fixture's target for the hold time, then lets it change", () => {
    const { h, calls } = host(); const s = new ColourSync(h, () => 0); s.setMap(map()); s.setConfig({ enabled: true, responseHz: 20, attackMs: 20, releaseMs: 20, gentle: false, holdMs: 1000, saturation: 1 });
    s.feed(fr([255, 0, 0]), 100); s.feed(fr([0, 0, 255]), 400); s.feed(fr([0, 0, 255]), 700);
    expect(hexToRgb(calls.at(-1)!.L)!.b).toBeLessThan(0.2);                 // still red: held
    s.feed(fr([0, 0, 255]), 1400); s.feed(fr([0, 0, 255]), 1500); s.feed(fr([0, 0, 255]), 1700);
    expect(hexToRgb(calls.at(-1)!.L)!.b).toBeGreaterThan(0.2);              // hold over: now moving to blue
  });
  it("a minimum change ignores tiny differences but follows big ones", () => {
    const { h, calls } = host(); const s = new ColourSync(h, () => 0); s.setMap(map()); s.setConfig({ enabled: true, responseHz: 20, attackMs: 20, releaseMs: 20, gentle: false, minChange: 12, saturation: 1 });
    s.feed(fr([200, 0, 0]), 100); const first = calls.at(-1)!.L; s.feed(fr([205, 0, 0]), 200); s.feed(fr([205, 0, 0]), 300);
    expect(calls.at(-1)!.L).toBe(first || calls.at(-1)!.L); s.feed(fr([0, 0, 255]), 400); s.feed(fr([0, 0, 255]), 500); s.feed(fr([0, 0, 255]), 600);
    expect(hexToRgb(calls.at(-1)!.L)!.b).toBeGreaterThan(0.3);
  });
  it("the fastest profile still cannot bypass the flash budget: black/white strobing tightens the slew", () => {
    const { h, calls } = host(); let t = 100; const s = new ColourSync(h, () => t); s.setMap(map()); s.setConfig({ enabled: true, profile: "responsive", saturation: 1 });
    let max = 0; for (let i = 0; i < 40; i++) { s.feed(fr(i % 2 ? [255, 255, 255] : [0, 0, 0]), t); t += 50; const c = calls.at(-1); if (c) max = Math.max(max, hexToRgb(c.L)!.r); }
    expect(s.status().tightened || s.status().message.includes("slowing")).toBe(true); expect(max).toBeLessThan(0.99);
  });
  it("reports measured and estimated timing separately", () => {
    const { h } = host(); let t = 0; const s = new ColourSync(h, () => t); s.setMap(map()); s.setConfig({ enabled: true, profile: "balanced" });
    s.feed(fr([255, 0, 0]), 100); t = 130; const tm = s.timing(130);
    expect(tm.sampleAgeMs).toBe(30); expect(tm.estimatedMs).toBeGreaterThan(tm.smoothingMs); expect(tm.hz).toBe(12); expect(tm.processMs).toBeGreaterThanOrEqual(0);
  });
});
