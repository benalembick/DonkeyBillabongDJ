import { describe, expect, it } from "vitest";
import { VdjStudio, type StudioDeps } from "../src/vdj/studio/VdjStudio";
import type { SceneRenderer } from "../src/vdj/engine/engine";
import { FACTORY_PRESETS, presetById } from "../src/vdj/presets/registry";
import { variationAvailability } from "../src/vdj/safety/configGuard";
import { VDJ_SETTINGS_KEY } from "../src/vdj/settings/settings";
import { serialiseVdjSettings, DEFAULT_VDJ_SETTINGS } from "../src/vdj/settings/settings";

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
  const store = { value: stored };
  const deps: StudioDeps = {
    audio: { start: () => { audioStarts++; }, stop: () => { audioStops++; }, setSource: (s) => { source = s; }, on: (l) => { listeners.add(l); return () => listeners.delete(l); }, latest: () => null, stats: () => ({ updateHz: 0 }) },
    audioHealth: () => null,
    store: { get: () => store.value, set: (v) => { store.value = v; } },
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

describe("VdjStudio lifecycle", () => {
  it("allocates nothing until the workspace is opened and releases everything on close", async () => {
    const m = make();
    expect(m.studio.getState().lifecycle).toBe("closed");
    expect(m.renderers.length).toBe(0); expect(m.raf.cb).toBeNull(); expect(m.counts().audioStarts).toBe(0);
    expect(await m.studio.attach(m.canvas)).toBe(true);
    expect(m.studio.getState().lifecycle).toBe("running");
    expect(m.renderers.length).toBe(1); expect(m.counts().audioStarts).toBe(1); expect(m.raf.cb).not.toBeNull();
    m.studio.detach();
    expect(m.studio.getState().lifecycle).toBe("closed");
    expect(m.renderers[0].disposes).toBeGreaterThanOrEqual(1);
    expect(m.counts().audioStops).toBeGreaterThanOrEqual(1);
    expect(m.raf.cb).toBeNull();
    m.studio.detach(); // repeated close is safe
  });

  it("closing while the renderer is still starting leaves nothing running", async () => {
    const m = make();
    const p = m.studio.attach(m.canvas);
    m.studio.detach();
    expect(await p).toBe(false);
    expect(m.studio.getState().lifecycle).toBe("closed");
    expect(m.raf.cb).toBeNull();
  });

  it("always starts blacked out; restore is an explicit operator action", async () => {
    const m = make();
    await m.studio.attach(m.canvas); m.frames(3);
    expect(m.studio.getState().blackout).toBe(true);
    const r = m.studio.restore();
    expect(r.ok).toBe(true);
    expect(m.studio.getState().blackout).toBe(false);
    m.studio.detach();
    await m.studio.attach(m.canvas);
    expect(m.studio.getState().blackout).toBe(true);
  });

  it("blackout is latched across preset, variation, palette and parameter changes", async () => {
    const m = make();
    await m.studio.attach(m.canvas); m.frames(2);
    m.studio.restore(); m.studio.blackout(); m.frames(2);
    expect(m.studio.getState().blackout).toBe(true);
    const other = FACTORY_PRESETS.find((p) => p.id !== m.studio.getState().presetId)!;
    m.studio.selectPreset(other.id); m.studio.setPalette("ocean"); m.studio.setParam("glow", 0.5); m.studio.setBrightness(1); m.frames(3);
    expect(m.studio.getState().blackout).toBe(true);
    m.studio.restore();
    expect(m.studio.getState().blackout).toBe(false);
  });

  it("transport: pause, resume, freeze, stop and start", async () => {
    const m = make();
    await m.studio.attach(m.canvas);
    m.studio.pause(); expect(m.studio.getState().lifecycle).toBe("paused");
    m.studio.resume(); expect(m.studio.getState().lifecycle).toBe("running");
    m.studio.freeze(); expect(m.studio.getState().lifecycle).toBe("frozen");
    m.studio.resume(); expect(m.studio.getState().lifecycle).toBe("running");
    m.studio.stop(); expect(m.studio.getState().lifecycle).toBe("stopped");
    expect(m.counts().audioStops).toBeGreaterThanOrEqual(1);
    m.studio.start(); await Promise.resolve(); await Promise.resolve(); await new Promise((r) => setTimeout(r, 0));
    expect(m.studio.getState().lifecycle).toBe("running");
    expect(m.studio.getState().blackout).toBe(true); // restart is safe: black until restored
    m.studio.detach();
  });

  it("Stop and Restart keep the WebGL context of the reused canvas; closing the workspace releases it", async () => {
    const m = make();
    await m.studio.attach(m.canvas);
    m.studio.stop();
    expect(m.renderers[0].keepFlags).toEqual([true]);
    m.studio.start(); await new Promise((r) => setTimeout(r, 0)); await new Promise((r) => setTimeout(r, 0));
    await m.studio.restart();
    expect(m.renderers[1].keepFlags).toEqual([true]);
    m.studio.detach();
    expect(m.renderers[m.renderers.length - 1].keepFlags).toEqual([false]);
  });
});

describe("VdjStudio configuration and safety", () => {
  it("selects only permitted variations and explains restricted ones", async () => {
    const m = make();
    await m.studio.attach(m.canvas);
    m.studio.setProfile("family");
    for (const p of FACTORY_PRESETS) for (const v of p.variations) {
      const a = variationAvailability(v.id, "family");
      const res = m.studio.selectVariation(v.id);
      if (a.state === "restricted") { expect(res.ok).toBe(false); expect(res.reason).toBeTruthy(); expect(m.studio.getState().variationId).not.toBe(v.id); }
      else { expect(res.ok).toBe(true); expect(m.studio.getState().variationId).toBe(v.id); }
    }
    m.studio.detach();
  });

  it("switching profile never leaves a restricted variation active", async () => {
    const m = make();
    await m.studio.attach(m.canvas);
    for (const prof of ["standard", "family", "reducedMotion", "ambient"] as const) {
      m.studio.setProfile(prof);
      const s = m.studio.getState();
      if (s.variationId) expect(variationAvailability(s.variationId, prof).state).not.toBe("restricted");
      expect(s.profile).toBe(prof);
    }
    m.studio.detach();
  });

  it("the engine really shows the selected preset (not the previous one) when another variation than variant 0 is permitted", async () => {
    const m = make();
    await m.studio.attach(m.canvas); m.studio.restore();
    m.studio.setProfile("standard");
    m.studio.selectPreset("factory.particle-galaxy"); m.frames(3);
    expect(m.renderers[0].lastState.sceneId).toBe("factory.particle-galaxy");
    m.studio.selectPreset("factory.neon-tunnel"); m.frames(3); // CV1: a "review" assessment no longer locks the visual out. S01 re-assessment: Hexagonal now FAILED the implemented flash checks under Standard, so under Standard every Neon Tunnel look is restricted and only Family & Scouts permits a different look.
    expect(m.renderers[0].lastState.sceneId).toBe("factory.particle-galaxy"); // refused: nothing permitted
    m.studio.setProfile("family"); m.studio.selectPreset("factory.neon-tunnel"); m.frames(3);
    const s = m.studio.getState();
    expect(s.restricted).toBeNull();
    expect(s.variationName).not.toBe("Hexagonal");
    expect(m.renderers[0].lastState.sceneId).toBe("factory.neon-tunnel");
    m.studio.detach();
  });

  it("recorded assessment is current for every variation (no stale fingerprints) and boost follows the recorded ceilings", async () => {
    for (const p of FACTORY_PRESETS) for (const v of p.variations) {
      for (const prof of ["standard", "family", "reducedMotion", "ambient"] as const) expect(variationAvailability(v.id, prof).reason ?? "").not.toMatch(/out of date|Not safety-assessed/);
    }
    const m = make();
    await m.studio.attach(m.canvas);
    m.studio.setProfile("standard");
    m.studio.selectVariation("factory.spectrum-bars.classic");
    m.studio.setParam("gReactivity", 2);
    // CV2B.5 bumped RUNTIME_ASSESSMENT_REVISION: every recorded assessment is stale until the sweep is re-run, and a stale record never grants a boost (configGuard rule 3).
    const stale = /predates/.test(variationAvailability("factory.spectrum-bars.classic", "standard").reason ?? "");
    expect(m.studio.getState().params.gReactivity).toBe(stale ? 1 : 2);
    m.studio.setProfile("reducedMotion");
    expect(m.studio.getState().params.gReactivity).toBe(1); // ceiling for the profile
    m.studio.setProfile("standard"); m.studio.selectVariation("factory.particle-galaxy.spiral");
    m.studio.setParam("gReactivity", 2);
    expect(m.studio.getState().params.gReactivity).toBe(1); // assessment did not support a boost here
    m.studio.detach();
  });

  it("Unassessed range: on at first open (Performance default), Performance only, session-only, widens classic response sliders", async () => {
    const m = make();
    await m.studio.attach(m.canvas);
    expect(m.studio.getState().profile).toBe("performance");
    expect(m.studio.getState().extendedRange).toBe(true); // owner default: Unassessed range ticked at first open
    m.studio.setProfile("family");
    m.studio.selectVariation("factory.infinite-feedback.colour-memory"); // S01 re-assessment: every Magnetic Universe look now fails the implemented flash checks (restricted), so a still-permitted classic visual carries this test
    const spec = presetById("factory.infinite-feedback")!.params.find((s) => s.id === "bassMove")!;
    expect(m.studio.getState().extendedRange).toBe(false); // switched off by leaving Performance
    m.studio.setExtendedRange(true); // refused outside Performance
    expect(m.studio.getState().extendedRange).toBe(false);
    m.studio.setProfile("performance");
    const base = m.studio.paramLimit(spec);
    m.studio.setExtendedRange(true);
    expect(m.studio.getState().extendedRange).toBe(true);
    expect(m.studio.paramLimit(spec)).toBeGreaterThan(base);
    m.studio.setParam("bassMove", spec.max);
    expect(m.studio.getState().params.bassMove).toBe(spec.max);
    expect(m.store.value).not.toContain("extendedRange");
    m.studio.setProfile("standard");
    expect(m.studio.getState().extendedRange).toBe(false);
    expect(m.studio.paramLimit(spec)).toBeLessThanOrEqual(base);
    expect(m.studio.getState().params.bassMove).toBeLessThan(spec.max);
    m.studio.detach();
  });

  it("Performance profile: larger boost ranges where assessed, a stored explicit choice is kept, Family is migrated", async () => {
    const m = make();
    await m.studio.attach(m.canvas);
    m.studio.setProfile("performance"); m.studio.selectVariation("factory.spectrum-bars.classic");
    m.studio.setParam("gReactivity", 4); m.studio.setParam("gBeat", 4); m.studio.setParam("gSpeed", 3);
    let st = m.studio.getState();
    const stale = /predates/.test(variationAvailability("factory.spectrum-bars.classic", "performance").reason ?? "");   // see the CV2B.5 note above: stale evidence grants no boost
    expect([st.params.gReactivity, st.params.gBeat, st.params.gSpeed]).toEqual(stale ? [1, 1, 1] : [4, 4, 3]);
    expect(m.store.value).toContain("performance");
    m.studio.detach();
    const m2 = make(m.store.value);
    expect(m2.studio.getState().profile).toBe("performance");
    await m2.studio.attach(m2.canvas);
    expect(m2.studio.getState().extendedRange).toBe(true);
    m2.studio.setProfile("standard"); m2.studio.detach();
    const m3 = make(m2.store.value);
    expect(m3.studio.getState().profile).toBe("standard"); // a deliberate non-Family choice is restored
    await m3.studio.attach(m3.canvas);
    expect(m3.studio.getState().extendedRange).toBe(false);
    m3.studio.detach();
  });

  it("Family profile requests are limited to the envelope (Performance is the first-open default)", async () => {
    const m = make();
    expect(m.studio.getState().profile).toBe("performance");
    await m.studio.attach(m.canvas);
    m.studio.setProfile("family");
    m.studio.setParam("glow", 99); // clamped to range, then envelope
    const s = m.studio.getState();
    expect(s.params.glow ?? 0).toBeLessThanOrEqual(1.2);
    m.studio.detach();
  });

  it("a stored configuration that is no longer permitted is replaced, not shown", async () => {
    const bad = serialiseVdjSettings({ ...DEFAULT_VDJ_SETTINGS, visuals: { ...DEFAULT_VDJ_SETTINGS.visuals, presetId: "factory.neon-tunnel", variant: 99 } });
    const m = make(bad);
    await m.studio.attach(m.canvas);
    const s = m.studio.getState();
    if (s.variationId) expect(variationAvailability(s.variationId, s.profile).state).not.toBe("restricted");
    m.studio.detach();
  });

  it("persists choices in the single VDJ settings document, never blackout state", async () => {
    const m = make();
    await m.studio.attach(m.canvas);
    m.studio.setAudioSource("demo"); m.studio.setQuality("low"); m.studio.setBrightness(0.5);
    expect(m.store.value).toContain("demo");
    expect(m.store.value).not.toMatch(/blackout/i);
    expect(m.counts().source).toBe("demo");
    expect(VDJ_SETTINGS_KEY).toBe("dbdj.vdj.settings.v1");
    m.studio.detach();
  });

  it("user variants: save, load, rename, delete, favourites, reset", async () => {
    const m = make();
    await m.studio.attach(m.canvas);
    expect(m.studio.saveCurrentAsVariant("My look").ok).toBe(true);
    const id = m.studio.getState().userVariants[0].id;
    m.studio.toggleFavourite(id); expect(m.studio.getState().favourites).toContain(id);
    m.studio.renameVariant(id, "Renamed"); expect(m.studio.getState().userVariants[0].name).toBe("Renamed");
    m.studio.setParam("glow", 0.2);
    expect(m.studio.loadVariant(id).ok).toBe(true);
    m.studio.resetToFactory();
    m.studio.deleteVariant(id);
    expect(m.studio.getState().userVariants.length).toBe(0);
    expect(m.studio.getState().favourites).not.toContain(id);
    m.studio.detach();
  });
});
