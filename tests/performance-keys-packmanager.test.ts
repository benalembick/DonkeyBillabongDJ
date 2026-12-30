import { describe, expect, it } from "vitest";
import { PkRegistry, type PackMeta, type PkBundle, type PkResource, type ResKind, type Adapter } from "../src/performance-keys/packs/bundle";
import { PackManager, memoryPackStore } from "../src/performance-keys/packs/manager";
import { pickLayer, resolveHit } from "../src/performance-keys/sampler/instrument";
import { sanitiseLayers, sanitiseSetup } from "../src/performance-keys/sampler/library";
import { emptySetup } from "../src/performance-keys/sampler/types";

const mem = () => { let v: string | null = null; return { get: () => v, set: (x: string) => { v = x; return true; } }; };
function adapter(kind: ResKind): Adapter & { m: Map<string, PkResource> } { const m = new Map<string, PkResource>(); return { kind, m, list: () => [...m.values()].map((r) => ({ id: r.id, name: r.name, builtin: false })), get: (id) => m.get(id) ?? null, put: (r) => { m.set(r.id, r); return true; }, remove: (id) => m.delete(id) }; }
const kinds: ResKind[] = ["sample", "instrument", "sampler", "pattern", "macro", "zones", "mapping", "showpreset", "published", "session", "launchpad"];
function setup(version = "0.1.84") { const reg = new PkRegistry(kinds.map(adapter)); const store = memoryPackStore(); const mgr = new PackManager(reg, mem(), store, version); return { reg, store, mgr }; }
const res = (kind: ResKind, id: string, data: unknown, requires: PkResource["requires"] = []): PkResource => ({ kind, id, name: id, data, requires });
const meta = (o: Partial<PackMeta> = {}): PackMeta => ({ id: "pack.a", name: "Pack A", version: "1.0.0", author: "Me", description: "d", licence: null, provenance: "made here", ...o });
const bundle = (resources: PkResource[], pack: PackMeta | undefined = meta()): PkBundle => ({ format: "dbdj.pk-bundle", version: 1, appVersion: "0.1.84", createdAt: 1, name: "b", ...(pack ? { pack } : {}), resources, warnings: [] });

describe("pack manager", () => {
  it("installs a pack, records ownership and keeps the bundle in the pack store", async () => {
    const { reg, store, mgr } = setup(); const out = await mgr.install(bundle([res("pattern", "p1", { a: 1 }), res("session", "s1", {}, [{ kind: "pattern", id: "p1" }])]));
    expect(out.ok).toBe(true); expect(reg.has({ kind: "pattern", id: "p1" })).toBe(true); expect(mgr.get("pack.a")!.resources).toHaveLength(2); expect(store.map.has("pack.a")).toBe(true); expect(mgr.totalBytes()).toBeGreaterThan(0);
  });
  it("needs the licence accepted, refuses plain bundles, newer-app packs and missing pack dependencies", async () => {
    const { mgr } = setup("0.1.84"); const lic = bundle([res("pattern", "p1", {})], meta({ licence: { name: "CC-BY 4.0", url: "https://creativecommons.org/licenses/by/4.0/" } }));
    expect((await mgr.install(lic)).ok).toBe(false); expect((await mgr.install(lic, { acceptLicence: true })).ok).toBe(true);
    expect((await mgr.install(bundle([res("pattern", "p2", {})], undefined))).ok).toBe(false);
    expect(mgr.preview(bundle([res("pattern", "p3", {})], meta({ id: "pack.n", minApp: "9.0.0" }))).action).toBe("incompatible");
    const dep = bundle([res("pattern", "p4", {})], meta({ id: "pack.d", dependsOn: [{ id: "pack.base", minVersion: "2.0.0" }] })); expect((await mgr.install(dep)).ok).toBe(false); expect(mgr.preview(dep).missingPacks).toHaveLength(1);
  });
  it("tells install, update, same and downgrade apart", async () => {
    const { mgr } = setup(); const v = (ver: string) => bundle([res("pattern", "p1", { ver })], meta({ version: ver })); expect(mgr.preview(v("1.0.0")).action).toBe("install"); await mgr.install(v("1.0.0"));
    expect(mgr.preview(v("1.0.0")).action).toBe("same"); expect(mgr.preview(v("1.1.0")).action).toBe("update"); expect(mgr.preview(v("0.9.0")).action).toBe("downgrade");
  });
  it("updates in place: new content, same ids, so what uses them keeps working", async () => {
    const { reg, mgr } = setup(); await mgr.install(bundle([res("pattern", "p1", { v: 1 })], meta({ version: "1.0.0" }))); reg.put(res("session", "mine", {}, [{ kind: "pattern", id: "p1" }]));
    const out = await mgr.install(bundle([res("pattern", "p1", { v: 2 }), res("pattern", "p2", { v: 1 })], meta({ version: "1.1.0" })));
    expect(out.ok).toBe(true); expect(reg.get({ kind: "pattern", id: "p1" })!.data).toEqual({ v: 2 }); expect(reg.has({ kind: "pattern", id: "p2" })).toBe(true); expect(mgr.get("pack.a")!.version).toBe("1.1.0");
  });
  it("switches off and on again from the stored pack, and is blocked while something needs it", async () => {
    const { reg, mgr } = setup(); await mgr.install(bundle([res("pattern", "p1", { v: 1 })]));
    reg.put(res("session", "mine", {}, [{ kind: "pattern", id: "p1" }])); const blocked = await mgr.setEnabled("pack.a", false); expect(blocked.ok).toBe(false); expect(reg.has({ kind: "pattern", id: "p1" })).toBe(true);
    reg.remove({ kind: "session", id: "mine" }); expect((await mgr.setEnabled("pack.a", false)).ok).toBe(true); expect(reg.has({ kind: "pattern", id: "p1" })).toBe(false); expect(mgr.get("pack.a")!.enabled).toBe(false);
    expect((await mgr.setEnabled("pack.a", true)).ok).toBe(true); expect(reg.has({ kind: "pattern", id: "p1" })).toBe(true);
  });
  it("removal keeps anything you edited and reports what still needs the pack", async () => {
    const { reg, store, mgr } = setup(); await mgr.install(bundle([res("pattern", "p1", { v: 1 }), res("pattern", "p2", { v: 1 })]));
    reg.put(res("pattern", "p2", { v: "edited" })); const r = await mgr.remove("pack.a"); expect(r.ok).toBe(true); expect(r.removed).toBe(1); expect(r.kept.map((k) => k.ref.id)).toEqual(["p2"]); expect(reg.has({ kind: "pattern", id: "p1" })).toBe(false); expect(reg.has({ kind: "pattern", id: "p2" })).toBe(true);
    expect(store.map.has("pack.a")).toBe(false); expect(mgr.list()).toHaveLength(0);
    await mgr.install(bundle([res("pattern", "q1", {})], meta({ id: "pack.b" }))); reg.put(res("session", "uses", {}, [{ kind: "pattern", id: "q1" }]));
    const b = await mgr.remove("pack.b"); expect(b.ok).toBe(false); expect(b.blockedBy.map((x) => x.name)).toEqual(["uses"]); expect(reg.has({ kind: "pattern", id: "q1" })).toBe(true); expect((await mgr.remove("pack.b", true)).ok).toBe(true);
  });
  it("remembers installed packs across restarts", async () => {
    const reg = new PkRegistry(kinds.map(adapter)); const m = mem(); const store = memoryPackStore(); const a = new PackManager(reg, m, store, "1"); await a.install(bundle([res("pattern", "p1", {})]));
    expect(new PackManager(reg, m, store, "1").list().map((p) => p.id)).toEqual(["pack.a"]);
  });
});

describe("multisample layers", () => {
  const L = (sampleId: string, root: number, lo: number, hi: number, velLo = 1, velHi = 127) => ({ sampleId, root, lo, hi, velLo, velHi, gain: 1 });
  it("picks by key and velocity range, nearest root first", () => {
    const layers = [L("lowSoft", 48, 36, 59, 1, 80), L("lowHard", 48, 36, 59, 81, 127), L("high", 72, 60, 96)];
    expect(pickLayer(layers, 50, 50)!.sampleId).toBe("lowSoft"); expect(pickLayer(layers, 50, 110)!.sampleId).toBe("lowHard"); expect(pickLayer(layers, 70, 110)!.sampleId).toBe("high");
    expect(pickLayer(layers, 20, 100)!.sampleId).toBe("lowHard"); // outside every key range: nearest root with a matching velocity
    expect(pickLayer([L("x", 60, 0, 127, 1, 40)], 60, 100)).toBeNull();
  });
  it("plays each layer at its own root and ignores the single-sample fields", () => {
    const s = { ...emptySetup("m", "m", "pitch"), sampleId: null, layers: [L("a", 48, 36, 59), L("b", 72, 60, 96)] };
    expect(resolveHit(s, 60, Math.random, 100)).toMatchObject({ pad: { sampleId: "b" }, rate: Math.pow(2, -12 / 12) }); expect(resolveHit(s, 48, Math.random, 100)!.rate).toBeCloseTo(1);
  });
  it("is cleaned when read and kept only for pitch sets", () => {
    expect(sanitiseLayers([{ sampleId: "a", root: 300, lo: 90, hi: 10, velLo: 9, velHi: 2 }, { sampleId: "" }, null])).toEqual([{ sampleId: "a", root: 127, lo: 10, hi: 90, velLo: 2, velHi: 9, gain: 1 }]);
    const base = { ...emptySetup("m", "m", "pitch"), layers: [L("a", 60, 0, 127)] };
    expect(sanitiseSetup(base)!.layers).toHaveLength(1); expect(sanitiseSetup({ ...base, kind: "kit" })!.layers).toBeUndefined();
  });
});
