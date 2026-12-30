import { describe, expect, it } from "vitest";
import { STEPS, SECTIONS, evaluate, loadStored, sanitise, saveStored, summarise, toMarkdown, type DiagInput } from "../src/performance-keys/acceptance/steps";

const base: DiagInput = { ports: [], keyboards: [], audio: null, loopback: null, liveStretch: null, recordingAvailable: null, screens: null, popout: null, fixtures: null, armed: null, showControl: null, published: null };
const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };
describe("hardware acceptance", () => {
  it("every step has a unique id, a known section and instructions; every section has steps", () => {
    expect(new Set(STEPS.map((s) => s.id)).size).toBe(STEPS.length); for (const s of STEPS) { expect(SECTIONS.some((x) => x.id === s.section)).toBe(true); expect(s.how.length).toBeGreaterThan(10); expect(s.expect.length).toBeGreaterThan(10); }
    for (const sec of SECTIONS) expect(STEPS.some((s) => s.section === sec.id)).toBe(true);
  });
  it("detects real devices by name, and says missing when absent, never guessing", () => {
    const none = evaluate(base); expect(none.find((r) => r.id === "umx")!.status).toBe("missing"); expect(none.find((r) => r.id === "audio")!.status).toBe("missing");
    const r = evaluate({ ...base, ports: [{ name: "UMX 25", connected: true }, { name: "DDJ-SB", connected: true, mappingName: "Pioneer DDJ-SB" }, { name: "Launchpad MK2", connected: true, driverId: "launchpad" }, { name: "Old", connected: false }], keyboards: [{ name: "UMX 25", connected: true, profileId: "factory.umx25" }] });
    expect(["umx", "ddj", "lp", "profile"].map((id) => r.find((x) => x.id === id)!.status)).toEqual(["ok", "ok", "ok", "ok"]);
    expect(evaluate({ ...base, ports: [{ name: "Launchpad MK2", connected: false }] }).find((x) => x.id === "lp")!.status).toBe("missing");
  });
  it("flags a UMX25 on a generic profile and an unusual sample rate", () => {
    const r = evaluate({ ...base, keyboards: [{ name: "UMX 25", connected: true, profileId: "factory.generic-keyboard" }], audio: { state: "ready", sampleRate: 96000, baseLatencyMs: 10, outputLatencyMs: 40 } });
    expect(r.find((x) => x.id === "profile")!.status).toBe("warn"); expect(r.find((x) => x.id === "rate")!.status).toBe("warn"); expect(r.find((x) => x.id === "latency")!.detail).toMatch(/Reported 50 ms/);
  });
  it("latency reading prefers the measurement, and a slow one is a warning", () => {
    expect(evaluate({ ...base, loopback: { roundTripMs: 60, oneWayMs: 30, at: 1 } }).find((x) => x.id === "latency")!.status).toBe("ok");
    expect(evaluate({ ...base, loopback: { roundTripMs: 160, oneWayMs: 80, at: 1 } }).find((x) => x.id === "latency")!.status).toBe("warn");
  });
  it("lighting output is only ever reported, never changed; armed is informational", () => { const r = evaluate({ ...base, armed: true, fixtures: 3 }); expect(r.find((x) => x.id === "armed")!.status).toBe("info"); expect(r.find((x) => x.id === "fixtures")!.detail).toMatch(/3 fixtures/); });
  it("results persist, are sanitised, and drop unknown steps", () => {
    const st = mem(); const s = sanitise({ results: { "umx.keys": { verdict: "pass", notes: "ok", at: 5 }, bogus: { verdict: "pass" }, "umx.oct": { verdict: "maybe", notes: 3 } } });
    expect(Object.keys(s.results).sort()).toEqual(["umx.keys", "umx.oct"]); expect(s.results["umx.oct"]!.verdict).toBe(""); saveStored(s, st); expect(loadStored(st).results["umx.keys"]!.verdict).toBe("pass"); expect(loadStored({ getItem: () => "{not json" }).results).toEqual({});
  });
  it("summary counts only a person's verdicts, and the report says automatic readings are not acceptance", () => {
    const s = sanitise({ results: { "umx.keys": { verdict: "pass" }, "umx.feel": { verdict: "fail", notes: "late" }, "umx.oct": { verdict: "skip" } }, diag: { at: 1, readings: evaluate(base) } });
    expect(summarise(s.results)).toEqual({ total: STEPS.length, pass: 1, fail: 1, skip: 1, open: STEPS.length - 3 });
    const md = toMarkdown(s, { appVersion: "0.1.87", when: new Date(0) }); expect(md).toMatch(/1 passed · 1 failed · 1 skipped/); expect(md).toMatch(/not acceptance/); expect(md).toMatch(/FAIL — late/); expect(md).toMatch(/NOT DONE/);
  });
});
