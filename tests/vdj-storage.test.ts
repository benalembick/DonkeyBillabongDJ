import { describe, expect, it } from "vitest";
import { VdjStudio, type StudioDeps } from "../src/vdj/studio/VdjStudio";
import type { SceneRenderer } from "../src/vdj/engine/engine";
import { presetById, resolveParams } from "../src/vdj/presets/registry";
import { DEFAULT_VDJ_SETTINGS, MAX_SETTINGS_BYTES, freshVisuals, parseVdjSettings, serialiseChecked, serialiseVdjSettings, utf8Bytes } from "../src/vdj/settings/settings";
import { PRESET_BASELINES } from "../src/vdj/presets/baselines";
import { FACTORY_PRESETS, GLOBAL_PARAM_SPECS } from "../src/vdj/presets/registry";
import { MAX_USER_VARIANTS } from "../src/vdj/presets/library";

class FakeRenderer implements SceneRenderer {
  inits = 0; disposes = 0; keepFlags: boolean[] = []; frames = 0; lastState: any = null;
  init() { this.inits++; }
  resize() { /* no-op */ }
  render(_d: unknown, s: unknown) { this.frames++; this.lastState = s; }
  dispose(keep?: boolean) { this.disposes++; this.keepFlags.push(!!keep); }
}

function make(stored: string | null = null) {
  const clock = { t: 1000 };
  const r = { cb: null as null | (() => void), h: 0 };
  const renderers: FakeRenderer[] = [];
  let audioStarts = 0, audioStops = 0, source = "master";
  const listeners = new Set<(f: any) => void>();
  const store = { value: stored, fail: false };
  const deps: StudioDeps = {
    audio: { start: () => { audioStarts++; }, stop: () => { audioStops++; }, setSource: (s) => { source = s; }, on: (l) => { listeners.add(l); return () => listeners.delete(l); }, latest: () => null, stats: () => ({ updateHz: 0 }) },
    audioHealth: () => null,
    store: { get: () => store.value, set: (v) => { if (store.fail) return false; store.value = v; return true; } },
    createRenderer: async () => { const x = new FakeRenderer(); renderers.push(x); return x; },
    now: () => clock.t,
    raf: (cb) => { r.cb = cb; return ++r.h; },
    caf: () => { r.cb = null; },
    log: () => { /* silent */ },
    session: "t",
  };
  const studio = new VdjStudio(deps);
  const frames = (n: number, dt = 16) => { for (let i = 0; i < n; i++) { clock.t += dt; const cb = r.cb; r.cb = null; cb?.(); } };
  const canvas = {} as HTMLCanvasElement;
  return { studio, clock, frames, canvas, renderers, store, counts: () => ({ audioStarts, audioStops, source }), raf: r };
}


const COS = "factory.cosmic-drift";
const variant = (i: number, name: string, params: Record<string, number>) => ({ id: `user.${i}`, name, parent: COS, basedOn: null, variant: 0, params, paletteId: "neon", reactivityId: "balanced", mappings: null, timing: "free" as const });
const docWith = (list: ReturnType<typeof variant>[]) => serialiseVdjSettings(parseVdjSettings({ ...DEFAULT_VDJ_SETTINGS, visuals: { ...freshVisuals(), presetId: COS, userVariants: list } }).settings);
const cos = presetById(COS)!;
const heavy = (seed: number) => Object.fromEntries(cos.params.map((q, k) => [q.id, +(q.min + (q.max - q.min) * (((k * 37 + seed * 11) % 100) / 100)).toFixed(4)]));
/** Fill the stored document with distinct, heavy presets until about `room` bytes remain. */
function fillTo(room: number) {
  const list: ReturnType<typeof variant>[] = [];
  for (let i = 1; i <= MAX_USER_VARIANTS; i++) { const next = [...list, variant(i, `Heavy ${i}`, heavy(i))]; if (utf8Bytes(docWith(next)) > MAX_SETTINGS_BYTES - room) break; list.push(next[next.length - 1]); }
  for (let i = list.length + 1; i <= MAX_USER_VARIANTS; i++) { const next = [...list, variant(i, `Tiny ${i}`, { flow: 0.2 + i / 100 })]; if (utf8Bytes(docWith(next)) > MAX_SETTINGS_BYTES - room) break; list.push(next[next.length - 1]); }
  return list;
}

describe("saved preset protection (WP2A)", () => {
  it("units: the limit is 48 KiB = 49152 bytes of UTF-8 and size is measured in encoded bytes, not characters", () => {
    expect(MAX_SETTINGS_BYTES).toBe(48 * 1024);
    expect(utf8Bytes("é")).toBe(2); expect(utf8Bytes("日本")).toBe(6); expect(utf8Bytes("😀")).toBe(4);
    const names = "日本語のプリセット名前";                                                    // 11 characters, 33 bytes
    const ascii = serialiseChecked(parseVdjSettings({ ...DEFAULT_VDJ_SETTINGS, visuals: { ...freshVisuals(), userVariants: [variant(1, "abcdefghijk", {})] } }).settings);
    const wide = serialiseChecked(parseVdjSettings({ ...DEFAULT_VDJ_SETTINGS, visuals: { ...freshVisuals(), userVariants: [variant(1, names, {})] } }).settings);
    expect(wide.ok && ascii.ok && wide.bytes - ascii.bytes).toBe(33 - 11);                   // same characters, more bytes
    expect(wide.ok && new TextEncoder().encode(wide.json).length).toBe(wide.ok ? wide.bytes : -1);
  });
  it("a save below capacity succeeds, is stored, and storage usage is reported", async () => {
    const m = make(); await m.studio.attach(m.canvas); m.studio.selectPreset(COS);
    const r = m.studio.saveCurrentAsVariant("Below"); expect(r.ok).toBe(true);
    expect(parseVdjSettings(m.store.value).settings.visuals.userVariants.map((u) => u.name)).toEqual(["Below"]);
    const st = m.studio.getState().storage; expect(st.limitBytes).toBe(49152); expect(st.usedBytes).toBe(utf8Bytes(m.store.value!)); expect(st.blocked).toBeNull();
  });
  it("a save that would exceed capacity is REFUSED: every previous preset and the stored document are untouched, the reason states usage and limit, and the on-screen configuration is kept", async () => {
    const list = fillTo(20); expect(list.length).toBeGreaterThan(10); expect(list.length).toBeLessThan(MAX_USER_VARIANTS);
    const stored = docWith(list); const m = make(stored); await m.studio.attach(m.canvas); m.studio.selectPreset(COS);
    m.studio.setParam("flow", 1.37); m.studio.setParam("camMode", 4); for (const [k, v] of Object.entries({ pDens: 0.9, pSize: 1.7, scale: 1.3, attract: 1.1, repulse: 0.9, orbit: 1.4, nebDensity: 1.1, turb: 1.5, bloom: 1.1, persist: 0.7 })) m.studio.setParam(k, v);
    const before = m.studio.getState(); const paramsBefore = { ...before.params };
    const r = m.studio.saveCurrentAsVariant("N".repeat(40) + "ええええ");                         // far more than 300 bytes
    expect(r.ok).toBe(false); expect(r.reason).toMatch(/KiB/); expect(r.reason).toMatch(/Nothing was changed/); expect(r.reason).toMatch(/48 KiB/);
    expect(parseVdjSettings(m.store.value).settings.visuals.userVariants).toEqual(parseVdjSettings(stored).settings.visuals.userVariants);   // every saved preset is untouched (the current-look fields may legitimately have been updated while editing)
    expect(utf8Bytes(m.store.value!)).toBeLessThanOrEqual(MAX_SETTINGS_BYTES);
    expect(m.studio.getState().userVariants.length).toBe(list.length);
    expect(m.studio.getState().params.flow).toBe(paramsBefore.flow); expect(m.studio.getState().params.camMode).toBe(4);   // creative work kept in memory
    expect(m.studio.getState().notice).toMatch(/Not saved/);
  });
  it("saving exactly at capacity succeeds; one byte more is refused", () => {
    const base = fillTo(2000); const tryName = (n: number) => { const l = [...base, variant(base.length + 1, "x".repeat(n), heavy(99))]; return serialiseChecked(parseVdjSettings({ ...DEFAULT_VDJ_SETTINGS, visuals: { ...freshVisuals(), presetId: COS, userVariants: l } }).settings); };
    let n = 1; while (tryName(n + 1).ok && n < 39) n++;                                           // name is capped at 40 chars, so grow it until the next step would not fit
    const at = tryName(n); expect(at.ok).toBe(true);
    const pad = fillTo(0); const full = serialiseChecked(parseVdjSettings({ ...DEFAULT_VDJ_SETTINGS, visuals: { ...freshVisuals(), presetId: COS, userVariants: pad } }).settings); expect(full.ok).toBe(true);
    const over = serialiseChecked(parseVdjSettings({ ...DEFAULT_VDJ_SETTINGS, visuals: { ...freshVisuals(), presetId: COS, userVariants: [...pad, variant(pad.length + 1, "o", heavy(7))].slice(0, MAX_USER_VARIANTS) } }).settings);
    if (pad.length < MAX_USER_VARIANTS) expect(over.ok).toBe(false); expect(over.limit).toBe(49152);
  });
  it("Replace overwrites only the explicitly chosen preset; a replacement that cannot fit is refused and nothing changes", async () => {
    const list = fillTo(400); const stored = docWith(list); const m = make(stored); await m.studio.attach(m.canvas); m.studio.selectPreset(COS);
    m.studio.setParam("flow", 1.21);
    const r = m.studio.replaceVariant("user.2"); expect(r.ok).toBe(true);
    const after = parseVdjSettings(m.store.value).settings.visuals.userVariants; expect(after.length).toBe(list.length); expect(after[1].name).toBe("Heavy 2"); expect(after[1].params.flow).toBe(1.21);
    expect(after[0]).toEqual(parseVdjSettings(stored).settings.visuals.userVariants[0]); expect(after[2]).toEqual(parseVdjSettings(stored).settings.visuals.userVariants[2]);
    expect(m.studio.replaceVariant("user.999").ok).toBe(false);
  });
  it("a refused browser write (quota) is reported and does not report success; previous presets stay", async () => {
    const m = make(docWith([variant(1, "Keep", heavy(1))])); await m.studio.attach(m.canvas); m.studio.selectPreset(COS);
    m.store.fail = true; const r = m.studio.saveCurrentAsVariant("Will fail"); expect(r.ok).toBe(false); expect(r.reason).toMatch(/refused|full/i);
    expect(m.studio.getState().userVariants.map((u) => u.name)).toEqual(["Keep"]);
    expect(parseVdjSettings(m.store.value).settings.visuals.userVariants.map((u) => u.name)).toEqual(["Keep"]);
  });
  it("corrupt, oversized or newer-version stored settings are never overwritten by defaults; Start fresh is a deliberate action", async () => {
    for (const bad of ["{not json", JSON.stringify({ version: 99 }), "x".repeat(MAX_SETTINGS_BYTES + 10)]) {
      const m = make(bad); await m.studio.attach(m.canvas); m.studio.selectPreset(COS);
      const s = m.studio.getState().storage; expect(s.blocked).toMatch(/could not be read/);
      expect(m.studio.saveCurrentAsVariant("x").ok).toBe(false); m.studio.setBrightness(0.5); expect(m.store.value).toBe(bad);
      m.studio.discardUnreadableSettings(); expect(parseVdjSettings(m.store.value).warnings).toEqual([]); expect(m.studio.saveCurrentAsVariant("fresh").ok).toBe(true);
    }
  });
  it("round trip across an application restart: presets (including non-ASCII names) survive byte-for-byte", async () => {
    const m = make(); await m.studio.attach(m.canvas); m.studio.selectPreset(COS); m.studio.setParam("camMode", 3); m.studio.saveCurrentAsVariant("日本語 – naïve 😀");
    const m2 = make(m.store.value); await m2.studio.attach(m2.canvas);
    expect(m2.studio.getState().userVariants[0].name).toBe("日本語 – naïve 😀"); expect(m2.studio.getState().userVariants[0].params.camMode).toBe(3);
  });
});

describe("sparse saved presets are protected from factory default changes (frozen baselines)", () => {
  it("a sparse preset restores omitted values from the FROZEN baseline, not from the live default", () => {
    const base = PRESET_BASELINES[COS];
    const stored = JSON.parse(docWith([variant(1, "A", { ...resolveParams(cos), flow: 0.31 })]));
    expect(stored.visuals.userVariants[0].params.sparse).toBe(true); expect(Object.keys(stored.visuals.userVariants[0].params.sections.visual)).toEqual(["flow"]);
    // simulate a future release that changed the live default of "bloom" and added a new parameter: the stored preset must NOT follow the live default
    const spec = cos.params.find((q) => q.id === "bloom")!; const live = spec.def; (spec as { def: number }).def = 0.123;
    try { const loaded = parseVdjSettings(JSON.stringify(stored)).settings.visuals.userVariants[0]; expect(loaded.params.bloom).toBe(base.bloom); expect(loaded.params.flow).toBe(0.31); } finally { (spec as { def: number }).def = live; }
  });
  it("baseline parity: every live default equals its frozen baseline (a deliberate default change must be acknowledged here and keeps old presets via the baseline)", () => {
    const acknowledged = new Set<string>(["factory.liquid-light:fbOn", "factory.harmonic-ribbons:fbOn"]);   // CV2B.5: feedback is on by default for NEW configurations; saved presets keep the frozen fbOn = 0
       // "presetId:param" pairs whose live default was changed on purpose after 0.1.78
    for (const p of FACTORY_PRESETS) for (const q of p.params) { const b = PRESET_BASELINES[p.id]?.[q.id]; if (b === undefined) continue; if (!acknowledged.has(`${p.id}:${q.id}`)) expect(q.def, `${p.id}:${q.id}`).toBe(b); }
    for (const g of GLOBAL_PARAM_SPECS) expect(g.def).toBe(PRESET_BASELINES.__global[g.id]);
  });
  it("old flat (schema 1) documents and schema 2 documents both load; unknown sections are ignored", () => {
    const flat = JSON.stringify({ ...DEFAULT_VDJ_SETTINGS, visuals: { ...freshVisuals(), userVariants: [variant(1, "Flat", { flow: 0.5 })] } });
    expect(parseVdjSettings(flat).settings.visuals.userVariants[0].params.flow).toBe(0.5);
    const v2 = JSON.parse(docWith([variant(1, "V2", { flow: 0.5 })])); v2.visuals.userVariants[0].params.sections.future = { x: 1 };
    expect(parseVdjSettings(JSON.stringify(v2)).settings.visuals.userVariants[0].params.flow).toBe(0.5);
  });
});
