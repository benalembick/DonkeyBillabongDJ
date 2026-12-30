import { describe, expect, it } from "vitest";
// @ts-expect-error plain ESM module shared with the Node runner
import { OPTIONS, PAGE_OPTIONS, SUITES, parseArgs } from "../scripts/vdj-chromium/args.mjs";

describe("VDJ Chromium runner argument contract (evidence integrity)", () => {
  it("accepts the documented combinations", () => {
    const r = parseArgs(["bench", "--preset=factory.cosmic-drift", "--level=standard", "--w=1920", "--h=1080", "--dur=30000", "--frame=0", "--camera=2", "--seed=11", "--audio=beat-events", "--label=run 1", "--out=x.json"]);
    expect(r.suite).toBe("bench"); expect(r.opts.preset).toBe("factory.cosmic-drift"); expect(r.opts.frame).toBe("0");
    expect(parseArgs([]).suite).toBe("engine");
    expect(parseArgs(["assess", "--only=cosmic-drift", "--quick=1", "--res=320x180", "--legacy=treble,orbit", "--frame=0"]).opts.res).toBe("320x180");
  });
  it("rejects unknown options instead of ignoring them (the original defect)", () => {
    expect(() => parseArgs(["bench", "--presett=factory.cosmic-drift"])).toThrow(/unknown option --presett/);
    expect(() => parseArgs(["bench", "--foo"])).toThrow(/unknown option --foo/);
  });
  it("rejects invalid values and missing values", () => {
    expect(() => parseArgs(["bench", "--level=ultra"])).toThrow(/--level=ultra is invalid/);
    expect(() => parseArgs(["bench", "--frame=2"])).toThrow(/--frame=2 is invalid/);
    expect(() => parseArgs(["bench", "--preset=cosmic"])).toThrow(/factory preset id/);
    expect(() => parseArgs(["bench", "--dur=abc"])).toThrow(/--dur=abc is invalid/);
    expect(() => parseArgs(["bench", "--dur="])).toThrow(/needs a value/);
    expect(() => parseArgs(["assess", "--res=big"])).toThrow(/WIDTHxHEIGHT/);
    expect(() => parseArgs(["bench", "--audio=music"])).toThrow(/--audio=music is invalid/);
  });
  it("rejects options a suite does not support and unknown suites", () => {
    expect(() => parseArgs(["engine", "--preset=factory.cosmic-drift"])).toThrow(/not supported by the engine suite/);
    expect(() => parseArgs(["engine", "--level=high"])).toThrow(/not supported by the engine suite/);
    expect(() => parseArgs(["nonsense"])).toThrow(/unknown suite/);
    expect(() => parseArgs(["bench", "extra"])).toThrow(/unexpected extra argument/);
  });
  it("reports every problem at once", () => {
    try { parseArgs(["bench", "--zzz", "--level=x"]); expect.unreachable(); } catch (e) { expect((e as { problems: string[] }).problems).toHaveLength(2); }
  });
  it("every page option is declared, and every declared page option reaches the page", () => {
    for (const k of PAGE_OPTIONS) expect(Object.keys(OPTIONS)).toContain(k);
    for (const [k, v] of Object.entries(OPTIONS) as [string, { suites: string[]; flag?: boolean }][]) { for (const s of v.suites) expect(SUITES).toContain(s); if (!v.flag && !["out", "timeout", "shots", "thumbs", "windows"].includes(k)) expect(PAGE_OPTIONS).toContain(k); }
  });
});
