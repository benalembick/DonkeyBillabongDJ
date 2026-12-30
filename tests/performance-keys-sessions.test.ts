import { describe, expect, it } from "vitest";
import { PresetLibrary } from "../src/performance-keys/audio/library";
import { SamplerLibrary } from "../src/performance-keys/sampler/library";
import { ZoneEngine } from "../src/performance-keys/fx/zones";
import { MacroEngine } from "../src/performance-keys/fx/macros";
import { ShowBridge } from "../src/performance-keys/show/bridge";
import { PublishedLibrary } from "../src/performance-keys/record/production";
import { makeAdapters } from "../src/performance-keys/packs/adapters";
import { applyImport, buildBundle, PkRegistry, previewImport, parseBundle } from "../src/performance-keys/packs/bundle";
import { FACTORY_SESSIONS, SessionLibrary, mergeLive, requiresOf, type SessionHost, type SessionState } from "../src/performance-keys/packs/sessions";
import type { Pattern } from "../src/performance-keys/rhythm/patterns";

const mem = () => { let v: string | null = null; return { get: () => v, set: (x: string) => { v = x; return true; } }; };
function install() {
  const presets = new PresetLibrary(mem()), sampler = new SamplerLibrary(mem()), zones = new ZoneEngine(mem(), { master: () => 0, count: () => 2 });
  const macros = new MacroEngine({ getParam: () => 0, setParam: () => undefined, dispatch: () => undefined, hasCommand: () => true, special: () => undefined, schedule: (_q, fn) => fn(), now: () => 0 }, mem());
  const show = new ShowBridge({ dispatch: () => undefined, hasCommand: () => true, vdj: null, special: () => undefined, schedule: (_q, fn) => fn(), now: () => 0 }, mem());
  const published = new PublishedLibrary(mem()); const custom: Pattern[] = [];
  const rhythm = { allPatterns: () => custom, putPattern: (p: unknown) => { custom.push({ ...(p as Pattern), factory: false }); return true; }, deletePattern: () => undefined };
  const calls: string[] = []; let state: SessionState = { live: { instrument: "factory.house-piano" }, sampler: null, zones: "split.whole", macros: [], wheelMacro: null, mix: {}, mappings: null, showEnabled: null, launchpad: null };
  let holder: PkRegistry; let scheduled: (() => void) | null = null;
  const host: SessionHost = { capture: () => JSON.parse(JSON.stringify(state)) as SessionState, apply: (s) => { calls.push("apply"); state = s; return []; }, has: (r) => holder.has(r), releaseTransient: () => { calls.push("release"); }, schedule: (_q, fn) => { scheduled = fn; } };
  const sessions = new SessionLibrary(host, mem());
  holder = new PkRegistry(makeAdapters({ presets, sampler, rhythm, macros, zones, show, published, sessions }));
  return { presets, sampler, zones, macros, show, published, sessions, reg: holder, calls, run: () => scheduled?.(), get state() { return state; } };
}

describe("performance sessions", () => {
  it("ships the six factory sessions, all of whose built-in needs exist", () => {
    const x = install(); expect(FACTORY_SESSIONS.map((s) => s.name)).toEqual(["Festival Keys", "Vocal Remix", "Disco Keys", "Ambient Breakdown", "Drum Performance", "Beginner Easy Play"]);
    for (const s of FACTORY_SESSIONS) expect(x.sessions.validate(s.id).missing, s.name).toEqual([]);
  });
  it("saves, renames, favourites, searches, duplicates and removes", () => {
    const x = install(); const s = x.sessions.save("Warm up")!; x.sessions.rename(s.id, "Warm-up set"); x.sessions.setNote(s.id, "start", ["opener"]); x.sessions.setFavourite(s.id, true);
    expect(x.sessions.search("warm")[0]!.name).toBe("Warm-up set"); expect(x.sessions.search("", { favourites: true })).toHaveLength(1); expect(x.sessions.search("", { tag: "opener" })).toHaveLength(1);
    const d = x.sessions.duplicate(s.id)!; expect(d.name).toMatch(/copy/); x.sessions.remove(d.id); expect(x.sessions.get(d.id)).toBeNull();
  });
  it("releases transient state before applying, and reports missing parts instead of faking them", () => {
    const x = install(); const s = x.sessions.save("Needs a kit")!; (x.sessions as unknown as { user: { id: string; state: SessionState }[] }).user[0]!.state.sampler = "user.gone";
    const r = x.sessions.activate(s.id); expect(x.calls).toEqual(["release", "apply"]); expect(r.missing).toEqual([{ kind: "sampler", id: "user.gone" }]);
    expect(r.warnings.join(" ")).toMatch(/not installed/); expect(x.state.sampler).toBeNull(); expect(x.sessions.activeId()).toBe(s.id);
  });
  it("beat/bar activation waits, and a newer choice wins", () => {
    const x = install(); const a = x.sessions.save("A")!, b = x.sessions.save("B")!;
    expect(x.sessions.activate(a.id, "bar").scheduled).toBe(true); expect(x.calls).toEqual([]);
    x.sessions.activate(b.id, "now"); x.run(); expect(x.sessions.activeId()).toBe(b.id);
  });
  it("exports and imports a session file with a fresh id", () => {
    const x = install(); const s = x.sessions.save("Mine")!; const text = x.sessions.export(s.id)!;
    const r = x.sessions.import(text); expect(r.ok && r.session.id).not.toBe(s.id); expect(x.sessions.import("{}").ok).toBe(false);
    expect(x.sessions.import(JSON.stringify({ format: "dbdj.pk-session", version: 9, session: {} })).ok).toBe(false);
  });
  it("merges a partial live patch over the current setup", () => {
    const cur = { smart: { mode: "traditional", snap: "nearest" }, rhythm: { mode: "off", styleId: "house" }, instrument: "a", follow: { kind: "master" }, manualKey: null, timing: "now" } as never;
    const m = mergeLive(cur, { smart: { mode: "easy-play" }, rhythm: { styleId: "disco" } } as never) as never as { smart: { mode: string; snap: string }; rhythm: { mode: string; styleId: string }; instrument: string };
    expect(m.smart).toEqual({ mode: "easy-play", snap: "nearest" }); expect(m.rhythm).toEqual({ mode: "off", styleId: "disco" }); expect(m.instrument).toBe("a");
  });
  it("lists needs once each", () => { expect(requiresOf({ live: { instrument: "i" }, sampler: "k", zones: "z", macros: ["m", "m"], wheelMacro: "m", mix: {}, mappings: ["x"], showEnabled: null, launchpad: null }).map((r) => r.kind).sort()).toEqual(["instrument", "macro", "mapping", "sampler", "zones"]); });
});

describe("resource registry over the real libraries", () => {
  it("round-trips a user instrument, keyboard profile and macro into a fresh install via a bundle", () => {
    const a = install();
    const p = a.presets.duplicate("factory.house-piano", "My Piano")!; const z = a.zones.saveAs("My split", []); const m = a.macros.save({ ...a.macros.list()[0]!, id: "user.mymacro", name: "My macro", factory: false })!;
    const s = a.sessions.save("Show")!; (a.sessions as unknown as { user: { state: SessionState }[] }).user[0]!.state = { ...a.state, live: { instrument: p.id }, zones: z.id, macros: [m.id], wheelMacro: m.id };
    const b = buildBundle(a.reg, [{ kind: "session", id: s.id }], { name: "Pack", appVersion: "0.1.84" });
    expect(b.resources.map((r) => r.kind).sort()).toEqual(["instrument", "macro", "session", "zones"]);
    const c = install(); const text = JSON.stringify(b); const parsed = parseBundle(text); expect(parsed.ok).toBe(true); if (!parsed.ok) return;
    expect(previewImport(parsed.bundle, c.reg, "0.1.84").counts.new).toBe(4);
    const out = applyImport(parsed.bundle, c.reg, { resolution: "keep-both" }); expect(out.installed).toHaveLength(4); expect(out.warnings).toEqual([]);
    expect(c.presets.get(p.id)?.name).toBe("My Piano"); expect(c.zones.all().some((x) => x.id === z.id)).toBe(true); expect(c.macros.get("user.mymacro")?.name).toBe("My macro");
    expect(c.sessions.validate(s.id).missing).toEqual([]);
    expect(previewImport(parsed.bundle, c.reg, "0.1.84").counts.same).toBe(4); // importing again changes nothing
  });
  it("carries a sample with its sound set, and does not duplicate it", async () => {
    const a = install(); const smp = await a.sampler.addSample({ id: "u.x", name: "Hit", rate: 44100, channels: [Float32Array.from({ length: 100 }, (_, i) => Math.sin(i / 3) * 0.4)], source: "imported" });
    const kit = a.sampler.create("pitch", "Hit kit", smp.id);
    const b = buildBundle(a.reg, [{ kind: "sampler", id: kit.id }], { name: "k", appVersion: "1" }); expect(b.resources.map((r) => r.kind).sort()).toEqual(["sample", "sampler"]);
    const c = install(); applyImport(b, c.reg, { resolution: "keep-both" }); expect(c.sampler.listSamples().filter((s) => s.source !== "factory")).toHaveLength(1);
    expect(c.sampler.getSample(smp.id)!.channels[0]!.length).toBe(100);
    expect(applyImport(b, c.reg, { resolution: "keep-both" }).installed).toHaveLength(0);
  });
  it("refuses a mapping that targets a forbidden lighting action", () => {
    const a = install(); expect(a.show.putMapping({ id: "map.bad", name: "bad", enabled: true, source: "velocity", target: "cmd:lighting.blackout", min: 0, max: 1 })).toBe(false);
  });
});
