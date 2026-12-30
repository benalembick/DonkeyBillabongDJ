import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { promises as fs } from "node:fs";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { zipSync, strToU8 } from "fflate";
import { exportShowPackage, importShowPackage, type PackDeps } from "../electron/media/showPackCore";
import { buildManifest, entryNameOk, neutraliseUnified, parseData, parseManifest, referencedAssets, remapAssets, SHOWPACK_FORMAT } from "../src/unified/showPackage";
import { planImport } from "../src/unified/showPackageApply";
import { buildPack } from "../src/vdj/show/showPack";
import { emptyComposition, makeLayer } from "../src/vdj/layers/types";
import { emptyShow } from "../src/vdj/show/visualShow";

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(120, 7)]);
const A = "a".repeat(20), B = "b".repeat(20);
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
let dir: string;
beforeEach(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), "usc-pack-")); });
afterEach(async () => { await fs.rm(dir, { recursive: true, force: true }); });

/** A fake media store: assets live in `store`; importPaths copies a file in and assigns a NEW id (deduping by content). */
function fakeStore(root: string, seed: Record<string, Buffer> = {}) {
  const files = new Map<string, { path: string; hash: string }>();
  const deps: PackDeps & { files: typeof files } = {
    files,
    assetFileInfo: (id) => { const f = files.get(id); return f ? { path: f.path, ext: ".png", name: `pic-${id.slice(0, 3)}`, kind: "image", size: PNG.length } : null; },
    importPaths: async (paths) => {
      const res = { added: [] as { id: string }[], duplicates: [] as { id: string }[], rejected: [] as { name: string; reason: string }[] };
      for (const p of paths) {
        const b = await fs.readFile(p); const h = sha(b);
        const dup = [...files.entries()].find(([, v]) => v.hash === h);
        if (dup) { res.duplicates.push({ id: dup[0] }); continue; }
        const id = h.slice(0, 20); const dest = path.join(root, `${id}.png`); await fs.copyFile(p, dest); files.set(id, { path: dest, hash: h }); res.added.push({ id });
      }
      return res;
    },
  };
  return { deps, seed: async () => { await fs.mkdir(root, { recursive: true }); for (const [id, b] of Object.entries(seed)) { const p = path.join(root, `${id}.png`); await fs.writeFile(p, b); files.set(id, { path: p, hash: sha(b) }); } } };
}

describe("package container rules", () => {
  it("accepts only media/<20hex>.<ext> entry names", () => {
    expect(entryNameOk(`media/${A}.png`)).toBe(true);
    for (const bad of ["../x.png", `media/../${A}.png`, `/media/${A}.png`, `media/${A}.png/../x`, "media/a.png", `media\\${A}.png`, "C:/x.png", `media/sub/${A}.png`]) expect(entryNameOk(bad)).toBe(false);
  });
  it("rejects a manifest with unsafe entries, bad checksums, duplicates or too much media", () => {
    const ok = buildManifest(sha("d"), [{ id: A, ext: ".png", name: "p", kind: "image", size: 10, sha256: sha("x") }]);
    expect(parseManifest(JSON.stringify(ok)).ok).toBe(true);
    const mut = (f: (m: any) => void) => { const m = JSON.parse(JSON.stringify(ok)); f(m); return parseManifest(JSON.stringify(m)); };
    expect(mut((m) => { m.media[0].entry = "media/../../evil.png"; }).ok).toBe(false);
    expect(mut((m) => { m.media[0].entry = `media/${B}.png`; }).ok).toBe(false);
    expect(mut((m) => { m.media[0].sha256 = "zz"; }).ok).toBe(false);
    expect(mut((m) => { m.media.push(m.media[0]); }).ok).toBe(false);
    expect(mut((m) => { m.media[0].size = 5e12; }).ok).toBe(false);
    expect(mut((m) => { m.format = "other"; }).ok).toBe(false);
    expect(mut((m) => { m.v = 2; }).ok).toBe(false);
  });
  it("finds and remaps asset ids without touching unknown ones", () => {
    const doc = { layers: [{ assetId: A, x: 1 }, { children: [{ maskAsset: B }] }], keep: "abc" };
    expect(referencedAssets(doc).sort()).toEqual([A, B]);
    const out = remapAssets(doc, { [A]: "c".repeat(20) }) as any;
    expect(out.layers[0].assetId).toBe("c".repeat(20)); expect(out.layers[1].children[0].maskAsset).toBe(B); expect(doc.layers[0].assetId).toBe(A);
  });
  it("never lets arming/blackout/auto-run state travel", () => {
    const n = neutraliseUnified({ armed: true, blackout: true, outputs: [1], rulesOn: true, rules: [{ id: "r", enabled: true }], automation: { mode: "automatic" }, sync: { enabled: true }, follow: { enabled: true } }) as any;
    expect(n.armed).toBeUndefined(); expect(n.blackout).toBeUndefined(); expect(n.outputs).toBeUndefined();
    expect(n.rules[0].enabled).toBe(false); expect(n.automation.mode).toBe("off"); expect(n.sync.enabled).toBe(false); expect(n.follow.enabled).toBe(false); expect(n.rulesOn).toBe(false);
  });
});

describe("export and import through a real zip", () => {
  const data = (extra: object = {}) => JSON.stringify({ v: 1, name: "Gig", show: null, unified: { armed: true, scenes: [], palettes: [], maps: [] }, lighting: null, presets: null, fixtures: [], ...extra });

  it("embeds media, then imports into a FRESH profile without the original files", async () => {
    const src = fakeStore(path.join(dir, "src"), { [A]: PNG, [B]: Buffer.concat([PNG, Buffer.from([1])]) }); await src.seed();
    const out = path.join(dir, "show.dbdjshowpack");
    const e = await exportShowPackage(out, { name: "Gig", data: data(), assetIds: [A, B, "f".repeat(20)] }, src.deps);
    expect(e.ok).toBe(true); expect(e.embedded).toBe(2); expect(e.missing).toEqual(["f".repeat(20)]);
    await fs.rm(path.join(dir, "src"), { recursive: true });          // the original media is gone
    const fresh = fakeStore(path.join(dir, "fresh")); await fresh.seed();
    const r = await importShowPackage(out, path.join(dir, "tmp"), fresh.deps);
    expect(r.ok).toBe(true); expect(r.added).toBe(2); expect(Object.keys(r.idMap!).sort()).toEqual([A, B]);
    for (const nid of Object.values(r.idMap!)) expect((await fs.stat(fresh.deps.files.get(nid)!.path)).size).toBeGreaterThan(100);
    expect(await fs.readdir(path.join(dir, "tmp"))).toEqual([]);      // temp extraction is cleaned up
    const again = await importShowPackage(out, path.join(dir, "tmp"), fresh.deps);   // second import reuses, never duplicates
    expect(again.added).toBe(0); expect(again.reused).toBe(2);
  });

  it("rejects the whole package for a traversal / unknown entry, a tampered file, or tampered data", async () => {
    const man = JSON.stringify({ format: SHOWPACK_FORMAT, v: 1, created: 0, dataSha256: sha("{}"), media: [] });
    const evil = path.join(dir, "evil.zip");
    await fs.writeFile(evil, zipSync({ "manifest.json": strToU8(man), "data.json": strToU8("{}"), "../../evil.txt": strToU8("x") }));
    const fresh = fakeStore(path.join(dir, "fresh")); await fresh.seed();
    const r1 = await importShowPackage(evil, path.join(dir, "tmp"), fresh.deps);
    expect(r1.ok).toBe(false); expect(r1.error).toMatch(/unsafe entry/);
    await fs.writeFile(path.join(dir, "e2.zip"), zipSync({ "manifest.json": strToU8(man), "data.json": strToU8("{}"), "other/x.png": strToU8("x") }));
    expect((await importShowPackage(path.join(dir, "e2.zip"), path.join(dir, "tmp"), fresh.deps)).ok).toBe(false);
    // tampered data
    await fs.writeFile(path.join(dir, "e3.zip"), zipSync({ "manifest.json": strToU8(man), "data.json": strToU8(JSON.stringify({ v: 1, name: "x" })) }));
    expect((await importShowPackage(path.join(dir, "e3.zip"), path.join(dir, "tmp"), fresh.deps)).error).toMatch(/checksum/);
    // tampered media
    const d = data(); const good = buildManifest(sha(d), [{ id: A, ext: ".png", name: "p", kind: "image", size: PNG.length, sha256: sha(PNG) }]);
    await fs.writeFile(path.join(dir, "e4.zip"), zipSync({ "manifest.json": strToU8(JSON.stringify(good)), "data.json": strToU8(d), [`media/${A}.png`]: new Uint8Array(Buffer.concat([PNG, Buffer.from([9])])) }));
    const r4 = await importShowPackage(path.join(dir, "e4.zip"), path.join(dir, "tmp"), fresh.deps);
    expect(r4.ok).toBe(true); expect(r4.added).toBe(0); expect(r4.rejected[0]?.reason).toMatch(/checksum/);
    expect(fresh.deps.files.size).toBe(0);
    // not a zip
    await fs.writeFile(path.join(dir, "junk.dbdjshowpack"), "hello");
    expect((await importShowPackage(path.join(dir, "junk.dbdjshowpack"), path.join(dir, "tmp"), fresh.deps)).ok).toBe(false);
  });
});

describe("applying a package", () => {
  it("remaps picture scenes + media, gives new ids, flags unknown fixtures, and keeps everything off", async () => {
    const show = emptyShow("Gig");
    const comp = { ...emptyComposition("One"), id: "s1", layers: [makeLayer("image", { id: "l1", assetId: A } as never)] } as never;
    const showText = await buildPack(show, [{ id: "s1", name: "One", composition: comp }], [], 1, ["s1"]);
    const unified = { v: 1, scenes: [{ id: "us1", name: "Drop", created: 1, visualSceneId: "s1", lightingSceneId: null, mapId: "m1", sync: {}, syncOn: true, tags: [], favourite: false, movePreset: null, energy: 0.8 }],
      palettes: [{ id: "p1", name: "Warm", colours: ["#ff0000", "#ffaa00"] }], maps: [{ v: 1, id: "m1", name: "Map", regions: [{ id: "r1", name: "L", x: 0, y: 0, w: 0.5, h: 1, targets: [{ kind: "fixture", id: "ghost" }] }] }], rules: [{ id: "r", on: "bar", every: 4, sceneId: "us1", mode: "take", enabled: true }] };
    const pd = parseData(JSON.stringify({ v: 1, name: "Gig", show: showText, unified, lighting: null, presets: null, fixtures: [{ id: "ghost", name: "Ghost PAR", mode: "" }] }));
    expect(pd.ok).toBe(true); if (!pd.ok) return;
    const C = "c".repeat(20);
    const p = await planImport(pd.data, { [A]: C }, { fixtureIds: new Set(["real"]), lightingSceneIds: new Set(), counts: { scenes: 0, palettes: 0, maps: 0 } });
    expect(p.ok).toBe(true); if (!p.ok) return;
    const pl = p.plan;
    expect(JSON.stringify(pl.scenes[0].composition)).toContain(C); expect(JSON.stringify(pl.scenes[0].composition)).not.toContain(A);
    expect(pl.scenes[0].id).not.toBe("s1");
    expect(pl.unified.scenes[0].id).not.toBe("us1"); expect(pl.unified.scenes[0].visualSceneId).toBe(pl.scenes[0].id);
    expect(pl.unified.scenes[0].mapId).toBe(pl.unified.maps[0].id); expect(pl.unified.scenes[0].syncOn).toBe(false);
    expect(pl.warnings.join(" ")).toMatch(/fixture/);
    expect(pl.show).not.toBeNull();
  });
  it("reports media that was not embedded instead of guessing", async () => {
    const showText = await buildPack(emptyShow("G"), [{ id: "s1", name: "One", composition: { ...emptyComposition("One"), id: "s1", layers: [makeLayer("image", { id: "l1", assetId: A } as never)] } as never }], [], 1, ["s1"]);
    const pd = parseData(JSON.stringify({ v: 1, name: "G", show: showText, unified: {}, lighting: null, presets: null, fixtures: [] }));
    if (!pd.ok) throw new Error("x");
    const p = await planImport(pd.data, {}, { fixtureIds: new Set(), lightingSceneIds: new Set(), counts: { scenes: 0, palettes: 0, maps: 0 } });
    expect(p.ok && p.plan.warnings.join(" ")).toMatch(/not in the package/);
  });
});
