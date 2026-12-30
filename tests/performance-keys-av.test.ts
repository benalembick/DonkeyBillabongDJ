import { describe, expect, it } from "vitest";
import { ShowBridge, sanitiseMapping } from "../src/performance-keys/show/bridge";
import { buildTargets, claimantsOf, searchTargets } from "../src/performance-keys/targets";
import { LX_KINDS, PK_KINDS, prepareShow, sanitiseShow, validateShow } from "../src/vdj/show/visualShow";
import { applyLx, lxHas, type ShowLxDeps } from "../src/unified/showHost";

const mem = () => { let v: string | null = null; return { get: () => v, set: (x: string) => { v = x; return true; } }; };
function bridge() {
  let t = 0; const sent: [string, number][] = []; const waiting: (() => void)[] = [];
  const b = new ShowBridge({ dispatch: (a, v) => { sent.push([a, v]); }, hasCommand: () => true, vdj: null, special: () => undefined, schedule: (_q, fn) => { waiting.push(fn); }, now: () => t }, mem());
  b.setEnabled(true);
  return { b, sent, waiting, at: (ms: number) => { t = ms; } };
}
const base = { name: "t", enabled: true, target: "cmd:deck1.fx.mix", min: 0, max: 1, curve: "linear" as const, invert: false, smoothing: 0, minIntervalMs: 20 };

describe("mapping editor behaviour", () => {
  it("ignores values outside the event filter", () => {
    const { b, sent, at } = bridge(); b.addMapping({ ...base, source: "velocity", lo: 0.5, hi: 1 }); at(1000); b.feed("velocity", 0.2); expect(sent).toHaveLength(0); at(1100); b.feed("velocity", 0.8); expect(sent.length).toBeGreaterThan(0);
  });
  it("holds pulses until the next beat when quantised", () => {
    const { b, sent, waiting, at } = bridge(); b.addMapping({ ...base, source: "drum", quant: "beat", target: "cmd:deck1.play" }); at(1000); b.feed("drum", 1);
    expect(sent).toHaveLength(0); expect(waiting).toHaveLength(1); waiting[0]!(); expect(sent.length).toBe(2); // press and release
  });
  it("eases back after the source goes quiet when set to return", () => {
    const { b, sent, at } = bridge(); const m = b.addMapping({ ...base, source: "mod", release: "return", releaseMs: 500 })!; at(1000); b.feed("mod", 1); const n = sent.length;
    at(1200); b.tick(); expect(sent.length).toBe(n); // not quiet long enough
    at(1700); b.tick(); expect(sent.length).toBe(n + 1); expect(sent[sent.length - 1]![1]).toBeLessThan(1); expect(m.id).toBeTruthy();
  });
  it("still refuses forbidden lighting targets and keeps defaults for old mappings", () => {
    expect(sanitiseMapping({ id: "x", name: "x", enabled: true, source: "mod", target: "cmd:lighting.output.arm" })).toBeNull();
    const old = sanitiseMapping({ id: "x", name: "x", enabled: true, source: "mod", target: "cmd:deck1.fx.mix" })!; expect([old.lo, old.hi, old.quant, old.release]).toEqual([0, 1, "none", "stay"]);
  });
});

describe("shared target list", () => {
  const acts = [{ id: "deck1.fx.mix", label: "Deck 1 FX mix", valueType: "absolute" as const, implemented: true }, { id: "deck1.play", label: "Deck 1 play", valueType: "button" as const, implemented: true }, { id: "lighting.blackout.on", label: "Blackout", valueType: "button" as const, implemented: true }, { id: "x.todo", label: "Todo", valueType: "absolute" as const, implemented: false }];
  const all = buildTargets(acts, [{ id: "bloom", label: "Bloom" }]);
  it("lists only implemented, safe things", () => { expect(all.some((t) => t.target.includes("blackout"))).toBe(false); expect(all.some((t) => t.target.includes("todo"))).toBe(false); expect(all.some((t) => t.target === "pk.volume")).toBe(true); expect(all.some((t) => t.target === "vdj:bloom")).toBe(true); });
  it("searches by words, group and kind", () => { expect(searchTargets(all, "fx mix").map((t) => t.target)).toEqual(["pk.fx.mix", "cmd:deck1.fx.mix"]); expect(searchTargets(all, "deck 1 fx").map((t) => t.target)).toEqual(["cmd:deck1.fx.mix"]); expect(searchTargets(all, "", { kind: "button" }).every((t) => t.kind === "button")).toBe(true); expect(searchTargets(all, "", { group: "Keys sound" }).length).toBeGreaterThan(3); });
  it("reports who else drives a target", () => {
    const c = claimantsOf("pk.reverb", [{ id: "m1", name: "Wash", targets: [{ target: "pk.reverb" }] }], [{ id: "p1", name: "map", target: "pk.reverb", enabled: false }]);
    expect(c).toEqual([{ kind: "macro", id: "m1", name: "Wash" }]); expect(claimantsOf("pk.reverb", [{ id: "m1", name: "Wash", targets: [{ target: "pk.reverb" }] }], [], { kind: "macro", id: "m1" })).toEqual([]);
  });
});

describe("show designer keys clips", () => {
  const show = (ref: string | null, kind = "pksession") => sanitiseShow({ v: 1, id: "s1", name: "s", durMs: 60000, tracks: [{ id: "t1", name: "T", clips: [{ id: "c1", kind, t: 1000, dur: 4000, label: "x", ref }] }], markers: [] });
  it("accepts keys clip kinds and keeps them through sanitising", () => { for (const k of PK_KINDS) expect(LX_KINDS).toContain(k); const s = show("session.festival-keys")!; expect(s.tracks[0]!.clips[0]!.kind).toBe("pksession"); });
  it("a pattern clip schedules a start and a stop", () => {
    const s = show("stab-house", "pkpattern")!; const r = prepareShow(s, { hasScene: () => true, has: () => true, live: true });
    expect(r.ok).toBe(true); if (!r.ok) return; const lx = r.snapshot.events.filter((e) => e.kind === "lx"); expect(lx.map((e) => (e.kind === "lx" ? [e.t, e.value] : []))).toEqual([[1000, 1], [5000, 0]]);
  });
  it("reports a clip whose session was removed", () => {
    const s = show("session.gone")!; const issues = validateShow(s, { hasScene: () => true, has: () => false, live: true }); expect(issues.some((i) => i.level === "error" && /no longer exists/.test(i.message))).toBe(true);
  });
  const deps = (calls: string[]): ShowLxDeps => ({ unified: { takeCoordinated: () => [], recallScene: () => [], hasScene: () => false, usePalette: () => undefined, hasPalette: () => false }, lx: { fixtures: () => [], groups: () => [], scenes: () => [], effectPresets: () => [], launchScene: () => null, automate: () => null, setGroupLevel: () => null, moveReason: () => null, isMovement: () => false, isArmed: () => true }, pk: { has: () => true, session: (id) => { calls.push(`session:${id}`); return "ok"; }, pattern: (id, on) => { calls.push(`pattern:${id}:${on}`); return "ok"; }, macro: (id) => { calls.push(`macro:${id}`); return "ok"; }, instrument: (id) => { calls.push(`inst:${id}`); return "ok"; } } });
  it("rehearsal never touches the keys, live runs them, and neither touches an armed output", () => {
    const calls: string[] = []; const ev = (op: "pksession" | "pkpattern", value = 1) => ({ t: 0, kind: "lx" as const, op, clipId: "c", ref: "r", value, fadeMs: 0, label: "l" });
    expect(applyLx(deps(calls), ev("pksession"), "preview")).toMatch(/rehearsal/); expect(calls).toEqual([]);
    applyLx(deps(calls), ev("pksession"), "live"); applyLx(deps(calls), ev("pkpattern", 0), "live"); expect(calls).toEqual(["session:r", "pattern:r:false"]);
    expect(lxHas(deps(calls), "pksession", "r")).toBe(true); expect(lxHas({ ...deps(calls), pk: undefined }, "pksession", "r")).toBe(false);
  });
});
