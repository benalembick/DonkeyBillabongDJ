import { describe, expect, it } from "vitest";
import { checkReadiness, readinessSummary, type ReadinessInput } from "../src/unified/readiness";

const base = (o: Partial<ReadinessInput> = {}): ReadinessInput => ({
  fixtures: [{ id: "a", name: "A", type: "par", universe: 1, address: 1, channelCount: 5, canColour: true }, { id: "b", name: "B", type: "par", universe: 1, address: 6, channelCount: 5, canColour: true }],
  universes: [{ universe: 1, output: "artnet", host: "192.168.1.50" }], mappedFixtureIds: ["a", "b"], hasMap: true, noRapidFlashing: true, maxOutput: 0.6, armed: false, latency: { artnet: 40, sacn: 0, usb: 0 }, stageFixtureIds: ["a", "b"], blackout: false, ...o,
});
const ids = (c: ReturnType<typeof checkReadiness>, level: string) => c.filter((x) => x.level === level).map((x) => x.id);

describe("physical readiness checks", () => {
  it("a good setup is ready with no failures or warnings", () => { const c = checkReadiness(base()); expect(readinessSummary(c)).toMatchObject({ fail: 0, warn: 0, ready: true }); });
  it("no fixtures fails; lasers do not count", () => { expect(ids(checkReadiness(base({ fixtures: [] })), "fail")).toContain("patch"); expect(ids(checkReadiness(base({ fixtures: [{ id: "z", name: "Z", type: "laser", universe: 1, address: 1, channelCount: 8, canColour: true }] })), "fail")).toContain("patch"); });
  it("address overlap and out-of-range are failures with a fix", () => {
    const c = checkReadiness(base({ fixtures: [{ id: "a", name: "A", type: "par", universe: 1, address: 1, channelCount: 5, canColour: true }, { id: "b", name: "B", type: "par", universe: 1, address: 3, channelCount: 5, canColour: true }, { id: "c", name: "C", type: "par", universe: 1, address: 510, channelCount: 5, canColour: true }] }));
    expect(c.some((x) => x.id.startsWith("overlap") && x.level === "fail" && x.fix)).toBe(true); expect(c.some((x) => x.id === "range:c")).toBe(true);
  });
  it("same address on different universes is fine", () => { expect(ids(checkReadiness(base({ fixtures: [{ id: "a", name: "A", type: "par", universe: 1, address: 1, channelCount: 5, canColour: true }, { id: "b", name: "B", type: "par", universe: 2, address: 1, channelCount: 5, canColour: true }], universes: [{ universe: 1, output: "sacn", host: "multicast" }, { universe: 2, output: "sacn" }] })), "fail")).toEqual([]); });
  it("warns about no output, no map entries, missing latency, 100% output limit, flashing and stage", () => {
    const c = checkReadiness(base({ universes: [{ universe: 1, output: "none" }], mappedFixtureIds: ["a"], latency: { artnet: 0, sacn: 0, usb: 0 }, maxOutput: 1, noRapidFlashing: false, stageFixtureIds: [] }));
    expect(ids(c, "warn")).toEqual(expect.arrayContaining(["out:1", "unmapped", "flash", "max", "stage"]));
  });
  it("latency warning only applies to outputs in use", () => { expect(ids(checkReadiness(base({ universes: [{ universe: 1, output: "none" }], latency: { artnet: 0, sacn: 0, usb: 0 } })), "warn")).not.toContain("latency"); });
  it("armed output and blackout are called out", () => { const c = checkReadiness(base({ armed: true, blackout: true })); expect(ids(c, "warn")).toEqual(expect.arrayContaining(["arm", "blackout"])); });
  it("fixtures that cannot move say why", () => { expect(checkReadiness(base({ fixtures: [{ id: "m", name: "Head", type: "moving-head", universe: 1, address: 1, channelCount: 16, canColour: true, moveReason: "Not calibrated" }] })).some((x) => x.id === "move:m")).toBe(true); });
});
