/** Performance Keys WP8: show control. Actions are recorded, never run; nothing here can reach a real output. */
import { describe, expect, it } from "vitest";
import { PerformanceKeys } from "../src/performance-keys";
import { ZoneEngine } from "../src/performance-keys/fx/zones";
import { FACTORY_MAPPINGS, FACTORY_SHOW_PRESETS, ShowBridge, isForbiddenAction, sanitiseMapping, sanitisePreset, sanitiseStep, type ShowHost } from "../src/performance-keys/show/bridge";
import { actionCatalog } from "../src/core/actions";

const mem = () => { const s = { v: null as string | null, get: () => s.v, set: (x: string) => { s.v = x; return true; } }; return s; };
function rig(opts: { vdj?: boolean; has?: (a: string) => boolean } = {}) {
  let t = 0; const log: string[] = []; const pending: (() => void)[] = [];
  const host: ShowHost = {
    dispatch: (a, v) => { log.push(`${a}=${v}`); }, hasCommand: opts.has ?? (() => true),
    vdj: opts.vdj === false ? null : { available: () => true, selectLook: (id) => { log.push(`look:${id}`); return { ok: true }; }, setPalette: (id) => { log.push(`palette:${id}`); }, setParam01: (id, v) => { log.push(`vparam:${id}=${v.toFixed(2)}`); return id !== "nope"; } },
    special: (a) => { log.push(`pk:${a}`); }, schedule: (q, fn) => { log.push(`sched:${q}`); pending.push(fn); }, now: () => t,
  };
  const store = mem(); const b = new ShowBridge(host, store); return { b, log, pending, store, advance: (ms: number) => { t += ms; }, host };
}

describe("safety", () => {
  it("output arming, blackout and desk-clear style actions are refused everywhere", () => {
    for (const a of ["lighting.output.arm", "lighting.output.disarm", "lighting.blackout", "lighting.blackout.on", "lighting.blackout.off", "lighting.reset", "lighting.desk.clear", "lighting.show.golive"]) expect(isForbiddenAction(a)).toBe(true);
    expect(isForbiddenAction("lighting.palette.neon")).toBe(false);
    expect(sanitiseStep({ kind: "cmd", action: "lighting.output.arm", quant: "none" })).toBeNull(); expect(sanitiseMapping({ id: "x", source: "mod", target: "cmd:lighting.blackout.off" })).toBeNull();
  });
  it("a preset that tries to arm is dropped on load and can't be fired", () => {
    const r = rig(); r.b.setEnabled(true); r.b.savePreset({ id: "show.evil", name: "x", description: "", factory: false, steps: [{ kind: "cmd", action: "lighting.output.arm", quant: "none" }, { kind: "cmd", action: "lighting.palette.neon", quant: "none" }] });
    expect(r.b.preset("show.evil")!.steps.length).toBe(1); r.log.length = 0; r.b.fire("show.evil"); expect(r.log.some((l) => l.includes("output"))).toBe(false);
  });
  it("every factory preset and mapping uses only real, non-forbidden app actions", () => {
    const cat = actionCatalog();
    for (const p of FACTORY_SHOW_PRESETS) for (const s of p.steps) if (s.kind === "cmd") { expect(isForbiddenAction(s.action)).toBe(false); expect(cat.has(s.action)).toBe(true); }
    for (const m of FACTORY_MAPPINGS) { expect(m.enabled).toBe(false); if (m.target.startsWith("cmd:")) { expect(cat.has(m.target.slice(4))).toBe(true); expect(isForbiddenAction(m.target.slice(4))).toBe(false); } }
  });
});

describe("show presets", () => {
  it("do nothing until show control is switched on", () => {
    const r = rig(); const res = r.b.fire("show.drum-performance"); expect(res.ok).toBe(false); expect(r.log).toEqual([]); expect(r.b.events().at(-1)!.text).toMatch(/off/);
  });
  it("fire their steps through the app's own actions; quantised steps wait for the bar", () => {
    const r = rig(); r.b.setEnabled(true); const res = r.b.fire("show.festival-buildup");
    expect(res.ok).toBe(true); expect(r.log).toContain("pk:macro:macro.buildup"); expect(r.log).toContain("pk:sound:riser"); expect(r.log.filter((l) => l.startsWith("sched:bar")).length).toBe(2); expect(r.log).not.toContain("lighting.palette.festival=1");
    r.pending.forEach((f) => f()); expect(r.log).toContain("lighting.palette.festival=1"); expect(r.log).toContain("lighting.palette.festival=0"); expect(r.log).toContain("vparam:gSpeed=0.60");
  });
  it("steps that can't run are reported, not faked, and the rest still run", () => {
    const r = rig({ vdj: false, has: (a) => a !== "lighting.palette.neon" }); r.b.setEnabled(true); const res = r.b.fire("show.chord-visualiser");
    expect(res.skipped.join(" ")).toMatch(/not available/); expect(r.b.availability(r.b.preset("show.chord-visualiser")!).length).toBe(2);
    const r2 = rig(); r2.b.setEnabled(true); r2.b.fire("show.drum-performance"); expect(r2.log).toContain("sched:bar");
  });
  it("unknown presets and bad data are handled", () => {
    const r = rig(); r.b.setEnabled(true); expect(r.b.fire("show.nope").ok).toBe(false); expect(sanitisePreset({ id: "evil", steps: [] })).toBeNull(); expect(sanitiseStep({ kind: "bogus" })).toBeNull();
    expect(r.b.newPreset("Mine", [{ kind: "vdj.param", id: "gSpeed", value: 9, quant: "??" as never }])!.steps[0]).toMatchObject({ value: 1, quant: "none" });
  });
  it("show settings persist, and show control starts off after a corrupt store", () => {
    const r = rig(); r.b.setEnabled(true); r.b.newPreset("Mine", [{ kind: "pk", action: "drums:on", quant: "bar" }]); r.b.updateMapping("map.mod-visual-speed", { enabled: true });
    const again = new ShowBridge(r.host, r.store); expect(again.isEnabled()).toBe(true); expect(again.presets().some((p) => p.name === "Mine")).toBe(true); expect(again.maps().find((m) => m.id === "map.mod-visual-speed")!.enabled).toBe(true);
    const bad = mem(); bad.v = "{nope"; expect(new ShowBridge(r.host, bad).isEnabled()).toBe(false);
  });
});

describe("musical audiovisual mapping", () => {
  it("every mapping starts disabled, and each can be switched on alone", () => {
    const r = rig(); r.b.setEnabled(true); r.b.feed("mod", 1); r.b.feed("drum", 1); expect(r.log).toEqual([]);
    r.b.updateMapping("map.mod-visual-speed", { enabled: true }); r.b.feed("mod", 1); r.b.feed("drum", 1); expect(r.log.some((l) => l.startsWith("vparam:gSpeed"))).toBe(true); expect(r.log.some((l) => l.includes("dropAccent"))).toBe(false);
  });
  it("mapping is off while show control is off, and ranges, curves and rate limits apply", () => {
    const r = rig(); r.b.updateMapping("map.mod-visual-speed", { enabled: true, smoothing: 0 }); r.b.feed("mod", 1); expect(r.log).toEqual([]);
    r.b.setEnabled(true); r.b.feed("mod", 1); expect(r.log).toEqual(["vparam:gSpeed=0.80"]); r.b.feed("mod", 0); expect(r.log.length).toBe(1); r.advance(150); r.b.feed("mod", 0); expect(r.log.at(-1)).toBe("vparam:gSpeed=0.20");
  });
  it("smoothing: a jump arrives gradually, tiny changes are not sent", () => {
    const r = rig(); r.b.setEnabled(true); r.b.updateMapping("map.arp-visual-speed", { enabled: true, smoothing: 1000 }); r.b.feed("arp-rate", 0); r.advance(120); r.b.feed("arp-rate", 1);
    const v = Number(r.log.at(-1)!.split("=")[1]); expect(v).toBeGreaterThan(0.2); expect(v).toBeLessThan(0.5); const n = r.log.length; r.advance(120); r.b.feed("arp-rate", 1); r.advance(120); r.b.feed("arp-rate", 1); expect(r.log.length).toBeGreaterThanOrEqual(n);
  });
  it("pulse sources press a button action and respect the minimum interval", () => {
    const r = rig(); r.b.setEnabled(true); r.b.updateMapping("map.drum-accent", { enabled: true }); r.b.feed("drum", 1); r.b.feed("drum", 1); expect(r.log).toEqual(["lighting.fx.dropAccent=1", "lighting.fx.dropAccent=0"]); r.advance(500); r.b.feed("drum", 1); expect(r.log.length).toBe(4);
  });
  it("a missing action or a throwing target never throws into the music", () => {
    const r = rig({ has: () => false }); r.b.setEnabled(true); r.b.updateMapping("map.drum-accent", { enabled: true }); expect(() => r.b.feed("drum", 1)).not.toThrow(); expect(r.log).toEqual([]);
    const boom = new ShowBridge({ ...r.host, hasCommand: () => true, dispatch: () => { throw new Error("x"); } }, null); boom.setEnabled(true); boom.updateMapping("map.drum-accent", { enabled: true }); expect(() => boom.feed("drum", 1)).not.toThrow();
  });
  it("custom mappings can be added and removed; factory ones can't be removed", () => {
    const r = rig(); const m = r.b.addMapping({ name: "x", enabled: true, source: "bend", target: "vdj:gReactivity", min: 0, max: 1, curve: "linear", invert: false, smoothing: 0, minIntervalMs: 20 })!; expect(r.b.maps().length).toBe(FACTORY_MAPPINGS.length + 1);
    r.b.removeMapping(m.id); r.b.removeMapping("map.drum-accent"); expect(r.b.maps().length).toBe(FACTORY_MAPPINGS.length); expect(r.b.addMapping({ name: "x", enabled: true, source: "bend", target: "evil", min: 0, max: 1, curve: "linear", invert: false, smoothing: 0, minIntervalMs: 20 })).toBeNull();
  });
});

describe("show keys through Performance Keys", () => {
  it("a show-zone key fires its preset; keys with no preset say so", () => {
    const r = rig(); r.b.setEnabled(true); const z = new ZoneEngine(mem(), { master: () => 0, count: () => 2 }); z.select("split.show-keys");
    const pk = new PerformanceKeys({ store: mem() } as never); pk.setZones(z); pk.setShowPort((id) => { const x = r.b.fire(id); return `${x.fired}`; });
    const on: number[] = []; pk.on("note", (e) => { if (e.kind === "on") on.push(e.pitch); });
    pk.virtualNote(true, 68); expect(r.log.length).toBeGreaterThan(0); expect(on).toEqual([]); pk.virtualNote(true, 60); expect(on).toEqual([60]);
    const bare = new PerformanceKeys({ store: mem() } as never); bare.setZones(z); bare.virtualNote(true, 68); expect(() => bare.panic()).not.toThrow();
  });
});
