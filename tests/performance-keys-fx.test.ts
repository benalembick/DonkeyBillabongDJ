/** Performance Keys WP6: zones, the DJ FX keyboard and performance macros. No hardware; actions are recorded, not run. */
import { describe, expect, it } from "vitest";
import { PerformanceKeys } from "../src/performance-keys";
import { FACTORY_SPLITS, FX_KEYS, ZoneEngine, fxAction, resolveDeck, sanitiseSplit, sanitiseZone, zoneOverlaps, type Zone } from "../src/performance-keys/fx/zones";
import { MacroEngine, factoryMacros, sanitiseMacro, shape, targetValue, type Macro, type MacroHost } from "../src/performance-keys/fx/macros";

const mem = () => { const s = { v: null as string | null, get: () => s.v, set: (x: string) => { s.v = x; return true; } }; return s; };
const decks = { master: () => 0 as number | null, count: () => 2 };

describe("zones", () => {
  it("no zones means every key plays", () => { const z = new ZoneEngine(mem(), decks); expect(z.resolve(60)).toBeNull(); });
  it("bass + lead split gives each side its own octave and Smart Play choice", () => {
    const z = new ZoneEngine(mem(), decks); z.select("split.bass-lead");
    expect(z.resolve(50)).toMatchObject({ kind: "play", shift: -12, smart: false }); expect(z.resolve(65)).toMatchObject({ kind: "play", shift: 0, smart: true });
  });
  it("keys outside every zone are silent, not guessed", () => { const z = new ZoneEngine(mem(), decks); z.saveAs("Mid only", [{ ...FACTORY_SPLITS[1]!.zones[0]!, lo: 55, hi: 60 }]); expect(z.resolve(70)!.kind).toBe("off"); });
  it("FX keys map to the right deck action and unresolvable decks give nothing", () => {
    const z = new ZoneEngine(mem(), decks); z.select("split.fx-all");
    const hit = z.resolve(0)!; expect(hit.kind).toBe("fx"); if (hit.kind === "fx") { expect(z.actionFor(hit)).toBe("deck1.fx.echo"); }
    const other = new ZoneEngine(mem(), { master: () => null, count: () => 2 }); other.select("split.fx-all"); const h2 = other.resolve(0)!; if (h2.kind === "fx") expect(other.actionFor(h2)).toBeNull();
    expect(resolveDeck("other", { master: () => 1, count: () => 2 })).toBe(1); expect(resolveDeck("deck4", decks)).toBeNull(); expect(resolveDeck("deck4", { ...decks, count: () => 4 })).toBe(4);
  });
  it("every FX key is a real deck action name", () => { for (const k of FX_KEYS) expect(fxAction(k, 2)).toMatch(/^deck2\.(fx|motion|beatloop\.roll|pitchshift)\./); });
  it("factory splits can't be edited in place; user ones persist and can be removed", () => {
    const store = mem(); const z = new ZoneEngine(store, decks); expect(z.update([])).toBe(false);
    const s = z.saveAs("Mine", FACTORY_SPLITS[2]!.zones); expect(z.activeId()).toBe(s.id);
    const again = new ZoneEngine(store, decks); expect(again.activeId()).toBe(s.id); expect(again.current().length).toBe(2);
    again.remove(s.id); expect(again.activeId()).toBe("split.whole"); expect(new ZoneEngine(store, decks).all().length).toBe(FACTORY_SPLITS.length);
  });
  it("hostile data is cleaned and overlaps are reported", () => {
    expect(sanitiseZone({ lo: 200, hi: -5, octave: 9, role: "bogus", fx: ["echo", "nope", 3] })).toMatchObject({ lo: 0, hi: 127, octave: 3, role: "play", fx: ["echo"] });
    expect(sanitiseSplit({ id: "", zones: [] })).toBeNull(); expect(sanitiseSplit(null)).toBeNull();
    const a = { ...FACTORY_SPLITS[1]!.zones[0]!, hi: 62 } as Zone, b = FACTORY_SPLITS[1]!.zones[1]!; expect(zoneOverlaps([a, b]).length).toBe(1); expect(zoneOverlaps(FACTORY_SPLITS[1]!.zones)).toEqual([]);
    const bad = mem(); bad.v = "{nope"; expect(new ZoneEngine(bad, decks).activeId()).toBe("split.whole");
  });
});

describe("DJ FX keys through Performance Keys", () => {
  const rig = () => {
    const sent: [string, number][] = []; const z = new ZoneEngine(mem(), decks); z.select("split.fx-all");
    const pk = new PerformanceKeys({ store: mem(), dispatch: (a: string, v: number) => { sent.push([a, v]); }, hasCommand: () => true } as never);
    pk.setZones(z); return { pk, sent, z };
  };
  it("key down holds the effect, key up releases it, and notes make no sound", () => {
    const { pk, sent } = rig(); const ev: unknown[] = []; pk.on("note", (e) => ev.push(e));
    pk.virtualNote(true, 2, 100); expect(sent).toEqual([["deck1.fx.reverb", 1]]); pk.virtualNote(false, 2); expect(sent[1]).toEqual(["deck1.fx.reverb", 0]); expect(ev.length).toBe(0);
  });
  it("Panic and disconnect release a held effect", () => {
    const { pk, sent } = rig(); pk.virtualNote(true, 0); pk.virtualNote(true, 1); pk.panic();
    expect(sent.filter((s) => s[1] === 0).map((s) => s[0]).sort()).toEqual(["deck1.fx.delay", "deck1.fx.echo"]);
  });
  it("an action the app doesn't have is refused, not sent", () => {
    const sent: string[] = []; const z = new ZoneEngine(mem(), decks); z.select("split.fx-all");
    const pk = new PerformanceKeys({ store: mem(), dispatch: (a: string) => { sent.push(a); }, hasCommand: () => false } as never); pk.setZones(z); pk.virtualNote(true, 0); expect(sent).toEqual([]);
  });
  it("a zone's octave moves notes and Smart Play can be bypassed per zone", () => {
    const z = new ZoneEngine(mem(), decks); z.select("split.bass-lead");
    const pk = new PerformanceKeys({ store: mem() } as never); pk.setZones(z); pk.setSmartPlay({ map: (n) => ({ pitches: [n + 7], label: "x" }), resetVoicing: () => undefined });
    const on: number[] = []; pk.on("note", (e) => { if (e.kind === "on") on.push(e.pitch); });
    pk.virtualNote(true, 50); pk.virtualNote(true, 65); expect(on).toEqual([50 - 12, 65 + 7]);
  });
});

function host() {
  const params = new Map<string, number>([["pk.filter.cutoff", 0.9], ["pk.reverb", 0.3], ["pk.delay", 0.1], ["pk.arp.rate", 0.5], ["pk.release", 0.5], ["pk.volume", 0.5], ["pk.fx.mix", 0], ["pk.mod", 0]]);
  const log: string[] = []; const pending: (() => void)[] = [];
  const h: MacroHost = { getParam: (id) => params.get(id) ?? null, setParam: (id, v) => { params.set(id, v); }, dispatch: (a, v) => { log.push(`${a}=${v}`); }, hasCommand: (a) => !a.includes("missing"), special: (a) => { log.push(`special:${a}`); }, schedule: (q, fn) => { log.push(`sched:${q}`); pending.push(fn); }, now: () => 0 };
  return { h, params, log, pending };
}

describe("macro maths", () => {
  it("curves, inversion and ranges", () => {
    expect(shape(0.5, "linear", false)).toBe(0.5); expect(shape(0.5, "ease-in", false)).toBe(0.25); expect(shape(0.5, "ease-out", false)).toBe(0.75); expect(shape(0.5, "s", false)).toBe(0.5); expect(shape(0.25, "linear", true)).toBe(0.75); expect(shape(9, "linear", false)).toBe(1);
    expect(targetValue({ target: "pk.reverb", min: 0.2, max: 0.8, curve: "linear", invert: false, smoothing: 0, rest: 0 }, 0.5)).toBeCloseTo(0.5);
  });
});

describe("macros", () => {
  const find = (e: MacroEngine, id: string) => e.get(id)!;
  it("does nothing below the dead zone, moves its targets above it, and restores them when it returns to zero", () => {
    const { h, params } = host(); const e = new MacroEngine(h);
    e.set("macro.buildup", 0.01); expect(params.get("pk.reverb")).toBe(0.3); expect(e.isActive("macro.buildup")).toBe(false);
    e.set("macro.buildup", 1); e.tick(1000); e.tick(1000); expect(params.get("pk.reverb")).toBeCloseTo(0.85, 2); expect(params.get("pk.filter.cutoff")).toBeCloseTo(1, 2);
    e.set("macro.buildup", 0); expect(params.get("pk.reverb")).toBe(0.3); expect(params.get("pk.filter.cutoff")).toBe(0.9); expect(e.isActive("macro.buildup")).toBe(false); expect(e.ownerOf("pk.reverb")).toBeNull();
  });
  it("smooths: a jump takes time to arrive", () => {
    const { h, params } = host(); const e = new MacroEngine(h); e.set("macro.buildup", 1); e.tick(10); expect(params.get("pk.reverb")!).toBeLessThan(0.5); for (let i = 0; i < 100; i++) e.tick(30); expect(params.get("pk.reverb")).toBeCloseTo(0.85, 2);
  });
  it("stages fire once as the amount passes them, re-arm after backing off, and honour quantising", () => {
    const { h, log, pending } = host(); const e = new MacroEngine(h);
    e.set("macro.drop", 0.55); expect(log).toContain("special:fill:fill-snare"); e.set("macro.drop", 0.6); expect(log.filter((l) => l === "special:fill:fill-snare").length).toBe(1);
    e.set("macro.drop", 0.97); expect(log.filter((l) => l.startsWith("sched:bar")).length).toBe(2); expect(log).not.toContain("special:drums:on"); pending.forEach((f) => f()); expect(log).toContain("special:drums:on"); expect(log).toContain("special:sound:impact");
    e.set("macro.drop", 0.1); e.set("macro.drop", 0.55); expect(log.filter((l) => l === "special:fill:fill-snare").length).toBe(2);
  });
  it("two macros that want the same parameter: the later one takes it, the conflict is reported, and nothing is left behind", () => {
    const { h, params } = host(); const e = new MacroEngine(h);
    expect(e.sharedTargets(find(e, "macro.buildup"), find(e, "macro.breakdown")).length).toBeGreaterThan(0);
    e.set("macro.buildup", 1); e.tick(5000); e.set("macro.breakdown", 1); expect(e.ownerOf("pk.reverb")).toBe("macro.breakdown"); expect(e.conflicts().join(" ")).toMatch(/took pk\.reverb/);
    e.tick(5000); expect(params.get("pk.reverb")).toBeCloseTo(0.9, 2);
    e.set("macro.breakdown", 0); e.set("macro.buildup", 0); expect(params.get("pk.reverb")).toBe(0.3); expect(params.get("pk.filter.cutoff")).toBe(0.9); expect(params.get("pk.delay")).toBe(0.1);
  });
  it("hold keeps the values on release; Panic always restores", () => {
    const { h, params } = host(); const e = new MacroEngine(h); const m = { ...factoryMacros()[0]!, id: "u1", factory: false, release: "hold" as const }; e.save(m);
    e.set("u1", 1); e.tick(5000); e.set("u1", 0); expect(params.get("pk.reverb")).toBeCloseTo(0.85, 2);
    const e2 = new MacroEngine(host().h); e2.save({ ...m, id: "u2" }); const hh = host(); const e3 = new MacroEngine(hh.h); e3.save(m); e3.set("u1", 1); e3.tick(5000); e3.panic(); expect(hh.params.get("pk.reverb")).toBe(0.3); expect(e3.isActive("u1")).toBe(false);
  });
  it("requires: a macro that needs the beat engine waits for it", () => {
    const { h, params } = host(); const e = new MacroEngine(h); e.save({ ...factoryMacros()[0]!, id: "u3", requires: "pk.arp.rate" });
    params.set("pk.arp.rate", 0.2); e.set("u3", 1); expect(e.isActive("u3")).toBe(false); params.set("pk.arp.rate", 0.8); e.set("u3", 1); expect(e.isActive("u3")).toBe(true);
  });
  it("cmd targets go through dispatch, only if the action exists; a failing stage never stops the macro", () => {
    const { h, log } = host(); const e = new MacroEngine(h);
    e.save({ ...factoryMacros()[0]!, id: "u4", targets: [{ target: "cmd:fx.unit1.mix", min: 0, max: 1, curve: "linear", invert: false, smoothing: 0, rest: 0 }, { target: "cmd:missing.thing", min: 0, max: 1, curve: "linear", invert: false, smoothing: 0, rest: 0 }], stages: [{ id: "a", at: 0.1, action: "cmd:missing.action", quant: "none", label: "x" }, { id: "b", at: 0.2, action: "cmd:fx.unit1.reset", quant: "none", label: "y" }] });
    e.set("u4", 0.5); expect(log).toContain("fx.unit1.mix=0.5"); expect(log.some((l) => l.includes("missing"))).toBe(false); expect(log).toContain("fx.unit1.reset=1"); expect(log).toContain("fx.unit1.reset=0");
    e.set("u4", 0); expect(log).toContain("fx.unit1.mix=0");
  });
  it("trigger fires every stage now; factory macros can't be deleted; user macros persist, duplicate and sanitise", () => {
    const store = mem(); const a = host(); const e = new MacroEngine(a.h, store); e.trigger("macro.transition"); expect(a.log.some((l) => l === "special:sound:sweep")).toBe(true);
    e.remove("macro.drop"); expect(e.get("macro.drop")).toBeDefined();
    const d = e.duplicate("macro.breakdown")!; expect(d.name).toBe("Breakdown (copy)"); const again = new MacroEngine(host().h, store); expect(again.get(d.id)).toBeDefined(); expect(again.list().length).toBe(5);
    expect(sanitiseMacro({ id: "x", targets: [{ target: "evil", min: 5 }, { target: "pk.volume", min: -3, max: 9, smoothing: 1e9 }], stages: [{ action: "" }], release: "??" })).toMatchObject({ targets: [{ target: "pk.volume", min: 0, max: 1, smoothing: 5000 }], stages: [], release: "restore" });
    expect(sanitiseMacro({ name: "no id" })).toBeNull(); const bad = mem(); bad.v = "{nope"; expect(new MacroEngine(host().h, bad).list().length).toBe(4);
  });
  it("every factory macro is valid and only touches known parameters", () => {
    for (const m of factoryMacros() as Macro[]) { expect(sanitiseMacro(m)).not.toBeNull(); expect(m.targets.length).toBeGreaterThan(0); for (const t of m.targets) expect(t.target).toMatch(/^pk\./); }
  });
});
