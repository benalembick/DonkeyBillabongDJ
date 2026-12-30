import { describe, expect, it } from "vitest";
import { CalibrationStore, FixtureIdentify, IDENTIFY_DIMMER, IDENTIFY_MS, calPatternAt, diagnoseFixtures, type DiagInput, type IdentifyHost } from "../src/unified/hardwareTest";

const base = (): DiagInput => ({
  fixtures: [{ id: "a", name: "PAR A", type: "par", universe: 1, address: 1, channelCount: 5, canColour: true, profile: "rgb" }, { id: "b", name: "PAR B", type: "par", universe: 1, address: 4, channelCount: 5, canColour: true }, { id: "c", name: "Dimmer", type: "par", universe: 2, address: 1, channelCount: 1, canColour: false, profile: "dim" }, { id: "L", name: "Laser", type: "laser", universe: 1, address: 100, channelCount: 8, canColour: true, profile: "l" }],
  groups: [{ id: "g1", name: "Front", fixtureIds: ["a"] }], regions: [{ id: "r1", name: "Left", fixtureIds: ["a", "c"] }, { id: "r2", name: "Right", fixtureIds: ["a"] }],
  owners: { a: "sound-to-light" }, requested: { a: "#ff0000" }, armed: false, blackout: false, syncOn: true, sampleAgeMs: 9000, staleMs: 2500,
  universes: [{ universe: 1, output: "artnet" }, { universe: 2, output: "none" }], lastUpdate: { a: 900 }, now: 1000,
});
describe("fixture diagnostics (IHA-09)", () => {
  const rows = diagnoseFixtures(base()); const by = (id: string) => rows.find((r) => r.id === id)!;
  it("never lists lasers and never claims physical confirmation", () => { expect(rows.map((r) => r.id)).toEqual(["a", "b", "c"]); expect(rows.every((r) => r.physical === "unconfirmed")).toBe(true); });
  it("finds overlaps, missing profiles, duplicate regions, unsupported colour, ownership, stale samples and bad outputs", () => {
    const t = (id: string) => by(id).issues.map((x) => x.text).join(" | ");
    expect(t("a")).toMatch(/overlaps PAR B/); expect(t("b")).toMatch(/No fixture profile/); expect(t("b")).toMatch(/not assigned to any screen region/i);
    expect(t("a")).toMatch(/2 regions/); expect(t("c")).toMatch(/no colour channels/); expect(t("a")).toMatch(/Owned by sound-to-light/); expect(t("a")).toMatch(/stale/);
    expect(t("a")).toMatch(/no destination address/); expect(t("c")).toMatch(/no output destination/);
    expect(by("a").issues.every((x) => x.fix.length > 5)).toBe(true);
  });
  it("describes the intended and resolved state honestly", () => {
    expect(by("a").resolved).toBe("simulated only (disarmed)"); expect(by("a").lastUpdateMs).toBe(100); expect(by("b").resolved).toBe("no requested colour");
    expect(diagnoseFixtures({ ...base(), blackout: true }).find((r) => r.id === "a")!.resolved).toMatch(/blackout/); expect(diagnoseFixtures({ ...base(), armed: true }).find((r) => r.id === "a")!.resolved).toBe("transmitting");
  });
});
function idHost(over: Partial<IdentifyHost> = {}) {
  const calls: any[] = [], released: string[][] = [];
  const h: IdentifyHost = { fixtures: () => base().fixtures, automate: (p) => { calls.push(p); return null; }, releaseFixtures: (ids) => { released.push(ids); }, ownedBy: () => null, isBlackout: () => false, isArmed: () => false, ...over };
  return { h, calls, released };
}
describe("fixture identification", () => {
  it("lights exactly one fixture at a conservative static level and releases it on stop, confirm and timeout", () => {
    const timers: (() => void)[] = []; const { h, calls, released } = idHost(); const id = new FixtureIdentify(h, undefined, () => 5, ((f: () => void) => { timers.push(f); return timers.length as never; }) as never, (() => { /* */ }) as never);
    expect(id.start("a")).toBeNull(); expect(calls[0]).toMatchObject({ fixtureIds: ["a"], dimmer: IDENTIFY_DIMMER, fadeMs: 0 }); expect(IDENTIFY_DIMMER).toBeLessThanOrEqual(0.4); expect(IDENTIFY_MS).toBeLessThanOrEqual(30000);
    id.confirm("this-one"); expect(released).toEqual([["a"]]); expect(id.active()).toBeNull(); expect(id.answers[0]).toMatchObject({ fixtureId: "a", answer: "this-one" });
    id.start("c"); expect(id.active()).toBeNull();                          // c has no colour channels: refused
    id.start("a"); timers.at(-1)!(); expect(id.active()).toBeNull(); expect(released.at(-1)).toEqual(["a"]);
  });
  it("starting a second fixture releases the first; refuses lasers, blackout and owned fixtures; never arms", () => {
    const { h, released } = idHost(); const id = new FixtureIdentify(h); id.start("a"); id.start("b"); expect(released).toEqual([["a"]]); expect(id.active()).toBe("b");
    expect(new FixtureIdentify(idHost().h).start("L")).toMatch(/Lasers/); expect(new FixtureIdentify(idHost({ isBlackout: () => true }).h).start("a")).toMatch(/Blackout/); expect(new FixtureIdentify(idHost({ ownedBy: () => "x" }).h).start("a")).toMatch(/Owned/);
    expect(Object.keys(idHost().h)).not.toContain("arm");
  });
});
describe("latency calibration (IHA-10)", () => {
  const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } }; };
  it("software timing is simulated and cannot be validated; manual measurements can, and applying is bounded 0..250", () => {
    const c = new CalibrationStore(mem()); const s = c.add({ method: "software", transport: "artnet", samplingMs: 80, transportMs: 5 }); expect(s.status).toBe("simulated"); expect(c.validate(s.id, "Op").ok).toBe(false);
    const m = c.add({ method: "external", transport: "sacn", displayMs: 40, transportMs: 30, fixtureMs: 400, equipment: "phone 120fps", operator: "Op" }); expect(m.totalMs).toBe(470);
    expect(c.validate(m.id, "").ok).toBe(false); expect(c.validate(m.id, "Op").ok).toBe(true);
    let set: any = null; const r = c.apply(m.id, (p) => { set = p; }); expect(r.ms).toBe(250); expect(set).toEqual({ sacn: 250 });
  });
  it("imported calibration is never applied until reviewed, and survives a reload", () => {
    const a = new CalibrationStore(mem()); a.add({ method: "manual", transport: "artnet", transportMs: 20, fixtureMs: 60, operator: "Op" });
    const b = new CalibrationStore(mem()); expect(b.importJson(a.exportJson()).added).toBe(1); const rec = b.list()[0]!; expect(rec.status).toBe("needs-review"); expect(rec.appliedMs).toBeNull();
    let called = false; expect(b.apply(rec.id, () => { called = true; }).ok).toBe(false); expect(called).toBe(false);
    b.validate(rec.id, "Op"); expect(b.apply(rec.id, () => { called = true; }).ms).toBe(80); expect(b.importJson("nope").error).toBeTruthy();
    const store = mem(); const x = new CalibrationStore(store); x.add({ method: "manual", transport: "usb", fixtureMs: 5 }); expect(new CalibrationStore(store).list()).toHaveLength(1);
  });
  it("the calibration pattern is slow and never flashes", () => { const a = calPatternAt(0), b = calPatternAt(3100); expect(a.hex).not.toBe(b.hex); expect(a.nextInMs).toBeGreaterThanOrEqual(2000); });
});
