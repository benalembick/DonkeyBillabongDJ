/** WP7B: show-design documents (Show Studio, lighting libraries, laser creative docs). Automated + simulated link only; no hardware, no output. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { ROLE_CAPS } from "../src/distributed/contracts";
import { HostRouter, type Session } from "../src/distributed/host";
import { RemoteAdapter } from "../src/distributed/remoteAdapter";
import { connectLoopback } from "../src/distributed/loopback";
import { OperationRegistry } from "../src/distributed/registry";
import { Executor } from "../src/distributed/service";
import { createDesktopRegistry } from "../src/distributed/live/ops";
import { defineShowOps, DOC_KEY } from "../src/distributed/shows/ops";
import { showsHost } from "../src/distributed/shows/host";
import { RemoteShows } from "../src/distributed/shows/client";
import { DocStore } from "../src/setstudio/DocStore";
import { migrateEffect, newEffect, type EffectDoc } from "../src/laser/effects/model";
import { migrateShow, type ShowDoc } from "../src/laser/show/model";
import { migratePreview, type SavedPreview } from "../src/laser/preview";
import { migrateCatalogue, type PatternCatalogueDoc } from "../src/laser/patterns";
import { defaultPerformanceConfig } from "../src/lighting/performance/types";
import { migratePerformance } from "../src/lighting/LightingService";

/** The master's lighting as the documents host sees it: a performance config and one way to change it. Nothing that arms or outputs. */
class FakeLighting {
  cfg = { universes: [{ universe: 0, ip: "192.168.1.77" }], fixtures: [], safety: { maxOutput: 0.5 }, armAtStart: false, performance: defaultPerformanceConfig() };
  patches: string[][] = [];
  getConfig() { return this.cfg as never; }
  patchPerformance(p: Record<string, unknown>) { this.patches.push(Object.keys(p)); this.cfg = { ...this.cfg, performance: { ...this.cfg.performance, ...p } } as never; }
}
function world() {
  const lighting = new FakeLighting();
  const effects = new DocStore<EffectDoc>("lasereffect", null, migrateEffect);
  const shows = new DocStore<ShowDoc>("lasershow", null, migrateShow);
  const previews = new DocStore<SavedPreview>("laserpreview", null, migratePreview);
  const patterns = new DocStore<PatternCatalogueDoc>("laserpattern", null, migrateCatalogue);
  const host = showsHost({ lighting: lighting as never, laser: { lasereffect: effects, lasershow: shows, laserpreview: previews, laserpattern: patterns } as never, log: { info() {}, warn() {} } });
  const executor = new Executor({ registry: defineShowOps(new OperationRegistry()), handlers: host.handlers, topics: {}, env: () => ({ deckCount: 2 }) });
  const router = new HostRouter({ executor, host: { name: "Master Mac", platform: "darwin", appVersion: "0.1.73", deckCount: 2 } });
  return { lighting, effects, router };
}
async function remote(w: ReturnType<typeof world>, role: keyof typeof ROLE_CAPS = "operator", id = "sessA") {
  const session: Session = { id, name: "Windows PC", role, kind: "desktop", caps: new Set(ROLE_CAPS[role]) };
  const svc = new RemoteAdapter<never>({ connect: async () => connectLoopback(w.router, session).client, client: { name: "Windows PC", kind: "desktop" } } as never);
  await svc.connect();
  const link = { service: svc, isLive: () => svc.connection().status === "live", connection: () => svc.connection(), confirmer: async () => true };
  return { svc, shows: new RemoteShows(link as never) };
}
afterEach(() => vi.unstubAllGlobals());

describe("registry, keys and roles", () => {
  it("registers the document operations behind shows.view / shows.edit and nothing that reaches output", () => {
    const reg = createDesktopRegistry(); const ids = reg.ids();
    for (const id of ["doc.list", "doc.info", "doc.chunk", "doc.putBegin", "doc.putChunk", "doc.putCommit", "doc.remove"]) expect(ids).toContain(id);
    expect(ids.filter((i) => /arm|dmx|output|safety|patch|blackout/i.test(i))).toEqual([]);
  });
  it("only allow-listed keys are valid: no profiles, verification records, paths or patch", () => {
    for (const ok of ["lighting:shows", "lighting:library", "laser:lasereffect:abc-1", "laser:lasershow:x", "laser:laserpreview:p", "laser:laserpattern:c"]) expect(DOC_KEY.test(ok)).toBe(true);
    for (const bad of ["lighting:config", "lighting:safety", "lighting:patch", "laser:laserprofile:x", "laser:laserverify:x", "laser:lasereffect:../x", "../etc/passwd", "lighting:library:x"]) expect(DOC_KEY.test(bad)).toBe(false);
  });
  it("roles: operator and lighting edit, observer views, library gets nothing", () => {
    expect(ROLE_CAPS.operator).toEqual(expect.arrayContaining(["shows.view", "shows.edit"]));
    expect(ROLE_CAPS.lighting).toEqual(expect.arrayContaining(["shows.view", "shows.edit"]));
    expect(ROLE_CAPS.observer).toContain("shows.view"); expect(ROLE_CAPS.observer).not.toContain("shows.edit");
    expect(ROLE_CAPS.library).not.toContain("shows.view");
  });
});

describe("documents over the link", () => {
  it("lists the lighting documents and laser documents, with titles, revisions and no profiles", async () => {
    const w = world(); w.effects.save(newEffect("e1", 1000, "Sweep"));
    const r = await remote(w); const items = await r.shows.refresh();
    const keys = items.map((i) => i.key);
    expect(keys).toEqual(expect.arrayContaining(["lighting:shows", "lighting:library", "laser:lasereffect:e1"]));
    expect(items.find((i) => i.key === "laser:lasereffect:e1")?.title).toBe("Sweep");
    expect(keys.some((k) => /profile|verify/.test(k))).toBe(false);
    r.svc.disconnect();
  });
  it("fetches and saves a laser effect; the master's own loader validates it", async () => {
    const w = world(); w.effects.save(newEffect("e1", 1000, "Sweep"));
    const r = await remote(w); const d = await r.shows.fetch("laser:lasereffect:e1");
    const doc = JSON.parse(d.text); doc.name = "Sweep (edited remotely)";
    const res = await r.shows.save("laser:lasereffect:e1", d.rev, JSON.stringify(doc));
    expect(res.ok).toBe(true); expect(w.effects.get("e1")?.name).toBe("Sweep (edited remotely)");
    r.svc.disconnect();
  });
  it("a stale save is refused and changes nothing (no silent merge)", async () => {
    const w = world(); w.effects.save(newEffect("e1", 1000, "Sweep"));
    const r = await remote(w); const d = await r.shows.fetch("laser:lasereffect:e1");
    w.effects.save({ ...w.effects.get("e1")!, name: "Changed on master", updatedAt: 2000 });
    const res = await r.shows.save("laser:lasereffect:e1", d.rev, d.text.replace("Sweep", "Mine"));
    expect(res.ok).toBe(false); if (!res.ok) expect(res.reason).toBe("stale");
    expect(w.effects.get("e1")?.name).toBe("Changed on master");
    r.svc.disconnect();
  });
  it("creating a laser document needs no base; a mismatched id or garbage is rejected", async () => {
    const w = world(); const r = await remote(w);
    const fresh = newEffect("n1", 5, "Brand new");
    expect((await r.shows.save("laser:lasereffect:n1", null, JSON.stringify(fresh))).ok).toBe(true);
    expect(w.effects.get("n1")).toBeTruthy();
    const mismatch = await r.shows.save("laser:lasereffect:n2", null, JSON.stringify(fresh)); expect(mismatch.ok).toBe(false);
    expect((await r.shows.save("laser:lasereffect:n3", null, "not json")).ok).toBe(false);
    r.svc.disconnect();
  });
  it("saves Show Studio and library documents through the master's sanitisers, touching only allowed sections", async () => {
    const w = world(); const r = await remote(w);
    const shows = await r.shows.fetch("lighting:shows"); const sj = JSON.parse(shows.text); sj.autoTrackShows = true; sj.evil = "x";
    expect((await r.shows.save("lighting:shows", shows.rev, JSON.stringify(sj))).ok).toBe(true);
    expect(w.lighting.cfg.performance.shows?.autoTrackShows).toBe(true);
    expect((w.lighting.cfg.performance.shows as unknown as Record<string, unknown>).evil).toBeUndefined();
    const lib = await r.shows.fetch("lighting:library");
    const lj = JSON.parse(lib.text);
    lj.colours = [{ id: "c1", name: "Warm", hex: "#ff8800" }, { bogus: true }];
    lj.settings = { quantize: "beat" }; lj.movement = { fx: { enabled: true } }; lj.integration = { enabled: true }; lj.fixtureSlots = { a: 1 };
    lj.intelligence = { reactiveOn: true };
    expect((await r.shows.save("lighting:library", lib.rev, JSON.stringify(lj))).ok).toBe(true);
    const p = w.lighting.cfg.performance as unknown as Record<string, unknown>;
    expect((p.colours as unknown[]).length).toBe(1);
    // Settings, movement calibration, slots and the DJ-lighting integration are never taken from a remote.
    expect(p.settings).toEqual(defaultPerformanceConfig().settings); expect(p.movement).toEqual({}); expect(p.integration).toBeUndefined(); expect(p.fixtureSlots).toEqual({});
    // Music-sync settings are taken, but reactive mode is forced off exactly as after a restart.
    expect((p.intelligence as { reactiveOn: boolean }).reactiveOn).toBe(false);
    expect(w.lighting.patches.flat().every((k) => ["shows", "groups", "colours", "palettes", "scenes", "effectPresets", "positionPresets", "intelligence"].includes(k))).toBe(true);
    // Everything outside the performance libraries is untouched.
    expect(w.lighting.cfg.safety).toEqual({ maxOutput: 0.5 }); expect(w.lighting.cfg.universes[0]).toEqual({ universe: 0, ip: "192.168.1.77" }); expect(w.lighting.cfg.armAtStart).toBe(false);
    r.svc.disconnect();
  });
  it("the library document never contains addresses, safety or integration", async () => {
    const w = world(); const r = await remote(w); const lib = await r.shows.fetch("lighting:library");
    expect(lib.text).not.toMatch(/192\.168|ip|maxOutput|armAtStart|integration/i);
    r.svc.disconnect();
  });
  it("laser documents can be removed with a revision; lighting singletons cannot be removed", async () => {
    const w = world(); w.effects.save(newEffect("e1", 1000, "Sweep"));
    const r = await remote(w); const items = await r.shows.refresh(); const m = items.find((i) => i.key === "laser:lasereffect:e1")!;
    const bad = await r.shows.remove("lighting:shows", items.find((i) => i.key === "lighting:shows")!.rev); expect(bad.ok).toBe(false);
    const old = await r.shows.remove(m.key, "00000000"); expect(old.ok).toBe(false); expect(w.effects.get("e1")).toBeTruthy();
    expect((await r.shows.remove(m.key, m.rev)).ok).toBe(true); expect(w.effects.get("e1")).toBeUndefined();
    r.svc.disconnect();
  });
  it("a view-only role can read but not write", async () => {
    const w = world(); w.effects.save(newEffect("e1", 1000, "Sweep"));
    const r = await remote(w, "observer"); const d = await r.shows.fetch("laser:lasereffect:e1");
    const res = await r.shows.save("laser:lasereffect:e1", d.rev, d.text); expect(res.ok).toBe(false);
    const none = await remote(w, "library", "sessB"); expect((await none.shows.refresh()).length).toBe(0);
    r.svc.disconnect(); none.svc.disconnect();
  });
  it("a large document transfers in chunks and arrives intact", async () => {
    const w = world(); const big = newEffect("big", 1, "Big"); (big as unknown as { name: string }).name = "B".repeat(70);
    w.effects.save(big);
    const r = await remote(w); const d = await r.shows.fetch("laser:lasereffect:big");
    expect(JSON.parse(d.text).id).toBe("big");
    // Library with many colours crosses the chunk size.
    const lib = JSON.parse((await r.shows.fetch("lighting:library")).text); lib.colours = Array.from({ length: 1500 }, (_, i) => ({ id: `c${i}`, name: `Colour number ${i}`, hex: "#102030" }));
    const cur = await r.shows.fetch("lighting:library");
    expect((await r.shows.save("lighting:library", cur.rev, JSON.stringify(lib))).ok).toBe(true);
    expect(migratePerformance(w.lighting.cfg.performance).colours.length).toBe(1500);
    const back = await r.shows.fetch("lighting:library"); expect(back.text.length).toBeGreaterThan(36 * 1024);
    expect(JSON.parse(back.text).colours.length).toBe(1500);
    r.svc.disconnect();
  });
});
