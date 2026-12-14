import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { TrackInfo } from "../src/core/engine/types";
import type { PackageBridge } from "../src/platform";
import type { IntelligencePersistence, IntelligenceSnapshot, TagRow, TrackIntelligenceRow } from "../src/platform";
import { CollectionStore } from "../src/library/CollectionStore";
import { PlaylistStore } from "../src/library/PlaylistStore";
import { LibraryStore } from "../src/library/LibraryStore";
import { TrackIntelligenceStore } from "../src/library/TrackIntelligenceStore";
import { PreparationStore } from "../src/preparation/PreparationStore";
import type { TrackPreparation } from "../src/preparation/types";
import { SetStore, migrateSet } from "../src/setstudio/SetStore";
import { EventService } from "../src/library/events/EventStore";
import { PackageService } from "../src/package/PackageService";
import { extractAudio, hashFile, readPackage, statFiles, writePackage } from "../electron/package/packageFile";

class MemIntel implements IntelligencePersistence {
  data: IntelligenceSnapshot = { records: [], tags: [], trackTags: [] };
  async load() { return structuredClone(this.data); }
  async saveRecords(rows: TrackIntelligenceRow[]) { for (const row of rows) { const i = this.data.records.findIndex((x) => x.ref === row.ref); if (i < 0) this.data.records.push(structuredClone(row)); else this.data.records[i] = structuredClone(row); } }
  async saveTag(tag: TagRow) { const i = this.data.tags.findIndex((x) => x.id === tag.id); if (i < 0) this.data.tags.push(structuredClone(tag)); else this.data.tags[i] = structuredClone(tag); }
  async removeTag(id: string) { this.data.tags = this.data.tags.filter((x) => x.id !== id); }
  async mergeTags() {}
}
const memDocs = () => { const m = new Map<string, Map<string, unknown>>(); return { async list(k: string) { return [...(m.get(k)?.values() ?? [])]; }, async save(k: string, d: { id: string }) { (m.get(k) ?? m.set(k, new Map()).get(k)!).set(d.id, structuredClone(d)); }, async remove(k: string, id: string) { m.get(k)?.delete(id); } }; };

let dir = "";
beforeEach(async () => { dir = await mkdtemp(path.join(tmpdir(), "dbdj-svc-")); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

async function machine(name: string, savedPackage: { path: string | null }) {
  const root = path.join(dir, name); await writeFile(path.join(dir, `${name}.keep`), "");
  const library = new LibraryStore(), playlists = new PlaylistStore(null), collections = new CollectionStore(null), sets = new SetStore(null);
  await playlists.load(); await sets.load();
  const intelligence = new TrackIntelligenceStore(new MemIntel()); await intelligence.load();
  const prepRows: TrackPreparation[] = [];
  const preparation = new PreparationStore({ list: async () => structuredClone(prepRows), save: async (r) => { prepRows.push(r); }, loadWaveform: async () => null, saveWaveform: async () => undefined }); await preparation.ready;
  const dbs = memDocs();
  const events = new EventService(dbs as never, { tracks: () => library.getState().tracks, byRef: (r) => library.getByRef(r), intel: () => intelligence.getState(), collections: () => collections.getState().collections, playlists: () => playlists.getState().playlists });
  await events.load();
  const groupList: Record<string, unknown>[] = [];
  const blendGroups = { all: () => groupList, create: (name: string, patch: Record<string, unknown>) => { const g = { name, ...patch }; groupList.push(g); return g; } };
  const bridge: PackageBridge = {
    stat: (p) => statFiles(p), hash: async (p) => Promise.all(p.map(async (x) => ({ path: x, id: await hashFile(x) }))),
    pickFolder: async () => root,
    write: async (req) => { const dest = path.join(dir, `${req.defaultName}.dbdjpack`); const bytes = await writePackage(dest, req.manifest, req.data, req.files); savedPackage.path = dest; return { path: dest, bytes }; },
    open: async () => (savedPackage.path ? { path: savedPackage.path, ...(await readPackage(savedPackage.path)) } : null),
    read: async (p) => ({ path: p, ...(await readPackage(p)) }),
    extract: (req) => extractAudio(req.path, req.destDir, req.entries), onProgress: () => () => undefined,
  };
  const svc = new PackageService({
    packages: bridge, appVersion: "test", library, persistTracks: async () => undefined,
    addFiles: async (refs) => library.addFiles(refs).length,
    collections, playlists, intelligence, preparation, blendGroups: blendGroups as never, sets, events,
    members: () => (id) => { const c = collections.get(id); return c ? new Set(c.smart ? c.smart.includes : c.refs) : undefined; },
  });
  return { svc, library, playlists, collections, sets, intelligence, preparation, events, blendGroups: groupList, root };
}

describe("portable package: export on one machine, import on another", () => {
  it("recreates folders, crates, Smart Crates, playlists, sets, events, tags, cues and the music itself with new paths and ids", async () => {
    const saved = { path: null as string | null };
    const A = await machine("A", saved), B = await machine("B", saved);
    const files = ["One.mp3", "Two.mp3", "Three.mp3", "Other.mp3"].map((n) => path.join(dir, n));
    const content = files.map((_, i) => Buffer.from(Array.from({ length: 5000 }, (_, j) => (j * 7 + i * 13) & 255)));
    for (const [i, f] of files.entries()) await writeFile(f, content[i]);
    const tracks: TrackInfo[] = files.map((f, i) => ({ ref: f, title: `Song ${i + 1}`, artist: "Band", album: "", source: "local", bpm: 120 + i, key: "8A", rating: i === 0 ? 5 : undefined }));
    A.library.hydrate(tracks);
    const id1 = `sha256:${createHash("sha256").update(content[0]).digest("hex")}`;
    const prep: TrackPreparation = { schemaVersion: 1, trackId: id1, refs: [files[0]], fileSize: 5000, title: "Song 1", artist: "Band", album: "", isrc: null, duration: 200, bpm: 120, key: "8A", keyConfidence: 0.9, energy: 8, energyConfidence: 0.8, sections: [], recommendedCues: [], gain: null, analysisVersion: 1, analysedAt: 1, updatedAt: 1, beatGrid: null, cuePoint: 12, cues: [{ slot: 1, type: "hot", time: 33.5, label: "Drop", colour: "#f00" } as never], savedLoops: [], lastLoop: null };
    await A.preparation.importRecord(prep);
    const tag = await A.intelligence.createTag("mood", "Peak");
    await A.intelligence.update(files[0], { energy: 9, notes: "closer", addTagIds: [tag.id] });

    const folder = A.collections.createFolder("Gigs"), crate = A.collections.createCrate("Set 1", [files[0], files[1]], folder.id);
    const smart = A.collections.createSmart("Bangers", { v: 1, query: { operator: "AND", conditions: [] } as never, includes: [files[2]], excludes: [], placement: "crate" });
    const list = A.playlists.create("Warm", [files[0], files[2]]);
    A.sets.save(migrateSet({ id: "set_a", name: "My Set", slots: [{ id: "s1", track: { ref: files[1], title: "Song 2", artist: "Band", durationSec: 200 } }] }));
    const ev = A.events.create("Gig night");
    A.events.update(ev.id, (e) => ({ ...e, pools: [{ id: "pool1", label: "Main", role: "primary", source: { kind: "collection", id: crate.id }, mode: "dynamic" } as never] }));

    const plan = await A.svc.plan([{ kind: "collection", id: folder.id }, { kind: "collection", id: smart.id }, { kind: "playlist", id: list.id }, { kind: "set", id: "set_a" }, { kind: "event", id: ev.id }]);
    expect(plan.refs.sort()).toEqual([files[0], files[1], files[2]].sort());
    expect(plan.summary).toMatchObject({ folders: 1, crates: 1, smartCrates: 1, playlists: 1, sets: 1, events: 1 });
    const out = await A.svc.export(plan);
    expect(out).toMatchObject({ tracks: 3 });

    const preview = (await B.svc.open())!;
    expect(preview.newTracks).toBe(3);
    const res = await B.svc.import(preview, B.root);
    expect(res).toMatchObject({ tracksAdded: 3, tracksReused: 0, folders: 1, crates: 1, smartCrates: 1, playlists: 1, sets: 1, events: 1, tagsCreated: 1 });

    // music landed on B at B's own paths, byte for byte
    const bTracks = B.library.getState().tracks;
    expect(bTracks).toHaveLength(3);
    for (const t of bTracks) { expect(t.ref.startsWith(B.root)).toBe(true); await access(t.ref); }
    const one = bTracks.find((t) => t.ref.endsWith("One.mp3"))!, two = bTracks.find((t) => t.ref.endsWith("Two.mp3"))!, three = bTracks.find((t) => t.ref.endsWith("Three.mp3"))!;
    expect(Buffer.compare(await readFile(one.ref), content[0])).toBe(0);
    expect(one.rating).toBe(5);
    // cues / grid travelled and are attached to B's copy
    expect(B.preparation.forRef(one.ref)).toMatchObject({ trackId: id1, cuePoint: 12, refs: [one.ref] });
    expect(B.preparation.forRef(one.ref)!.cues[0]).toMatchObject({ time: 33.5, label: "Drop" });
    // track details + tags (created on B)
    expect(B.intelligence.get(one.ref)).toMatchObject({ energy: 9, notes: "closer" });
    const bTag = B.intelligence.getState().tags.find((t) => t.name === "Peak")!;
    expect(B.intelligence.get(one.ref).tagIds).toEqual([bTag.id]);
    // organisation, with new ids and B's paths
    const bFolder = B.collections.getState().collections.find((c) => c.name === "Gigs")!, bCrate = B.collections.getState().collections.find((c) => c.name === "Set 1")!;
    expect(bFolder.id).not.toBe(folder.id);
    expect(bCrate.parentId).toBe(bFolder.id);
    expect(bCrate.refs.sort()).toEqual([one.ref, two.ref].sort());
    const bSmart = B.collections.getState().collections.find((c) => c.name === "Bangers")!;
    expect(bSmart.smart!.includes).toEqual([three.ref]);
    expect(B.playlists.getState().playlists.find((p) => p.name === "Warm")!.refs).toEqual([one.ref, three.ref]);
    expect(B.sets.getState().sets[0]).toMatchObject({ name: "My Set" });
    expect(B.sets.getState().sets[0].id).not.toBe("set_a");
    expect(B.sets.getState().sets[0].slots[0].track!.ref).toBe(two.ref);
    const bEvent = B.events.all()[0];
    expect(bEvent.pools[0].source).toEqual({ kind: "collection", id: bCrate.id });

    // importing the same package again reuses the music (no duplicate files) and never overwrites crates
    const again = (await B.svc.open())!;
    expect(again.newTracks).toBe(0); expect(again.duplicates.size).toBe(3);
    const res2 = await B.svc.import(again, B.root);
    expect(res2).toMatchObject({ tracksAdded: 0, tracksReused: 3 });
    expect(B.library.getState().tracks).toHaveLength(3);
    expect(B.collections.getState().collections.filter((c) => c.kind === "folder").map((c) => c.name).sort()).toEqual(["Gigs", "Gigs 2"]);
    const crates = B.collections.getState().collections.filter((c) => c.name.startsWith("Set 1"));
    expect(crates).toHaveLength(2);
    expect(crates[1].refs.sort()).toEqual([one.ref, two.ref].sort());
  });
});
