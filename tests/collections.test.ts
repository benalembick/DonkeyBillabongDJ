import { describe, expect, it } from "vitest";
import { CollectionStore } from "../src/library/CollectionStore";
import type { CollectionPersistence, CollectionRow } from "../src/platform";

function memory(initial: CollectionRow[] = []): CollectionPersistence & { rows: Map<string, CollectionRow> } {
  const rows = new Map(initial.map((r) => [r.id, structuredClone(r)]));
  return {
    rows,
    load: async () => [...rows.values()].map((r) => structuredClone(r)),
    save: async (r) => { rows.set(r.id, structuredClone(r)); },
    remove: async (id) => { const drop = new Set([id]); let changed = true; while (changed) { changed = false; for (const r of rows.values()) if (r.parent_id && drop.has(r.parent_id) && !drop.has(r.id)) { drop.add(r.id); changed = true; } } for (const key of drop) rows.delete(key); },
  };
}

describe("virtual folders and crates", () => {
  it("persists one membership per track while allowing the same track in several crates", async () => {
    const persist = memory(), store = new CollectionStore(persist); await store.load();
    const a = store.createCrate("Dance"), b = store.createCrate("Wedding");
    expect(store.addTracks(a.id, ["track-1", "track-1", "track-2"])).toBe(2);
    expect(store.addTracks(b.id, ["track-1"])).toBe(1);
    await store.flush();
    expect(persist.rows.get(a.id)?.refs).toEqual(["track-1", "track-2"]);
    expect(store.containing("track-1").map((c) => c.name)).toEqual(["Dance", "Wedding"]);
  });

  it("removing membership or a crate never invokes library/file deletion", async () => {
    const persist = memory(), store = new CollectionStore(persist); await store.load();
    const crate = store.createCrate("Safe", ["C:/Music/song.mp3"]); await store.flush();
    store.removeTracks(crate.id, ["C:/Music/song.mp3"]); await store.flush();
    expect(store.get(crate.id)?.refs).toEqual([]);
    await store.remove(crate.id);
    expect(persist.rows.has(crate.id)).toBe(false);
  });

  it("supports nested folders and rejects circular or non-folder parents", async () => {
    const store = new CollectionStore(memory()); await store.load();
    const parent = store.createFolder("Genres"), child = store.createFolder("House", parent.id), crate = store.createCrate("Deep", [], child.id);
    expect(store.move(parent.id, child.id)).toBe(false);
    expect(store.move(crate.id, crate.id)).toBe(false);
    expect(store.move(child.id, crate.id)).toBe(false);
    expect(store.get(parent.id)?.parentId).toBeNull();
  });

  it("deletes a folder subtree but leaves unrelated collections", async () => {
    const persist = memory(), store = new CollectionStore(persist); await store.load();
    const folder = store.createFolder("Event"), nested = store.createFolder("Stages", folder.id), crate = store.createCrate("Warm-up", ["a"], nested.id), other = store.createCrate("Keep", ["a"]); await store.flush();
    await store.remove(folder.id);
    expect(store.get(nested.id)).toBeUndefined(); expect(store.get(crate.id)).toBeUndefined(); expect(store.get(other.id)?.refs).toEqual(["a"]);
  });

  it("copies by default and only removes source membership for explicit moves", async () => {
    const store = new CollectionStore(memory()); await store.load();
    const a = store.createCrate("A", ["1", "2"]), b = store.createCrate("B");
    store.copyTracks(a.id, b.id, ["1"]);
    expect(store.get(a.id)?.refs).toEqual(["1", "2"]); expect(store.get(b.id)?.refs).toEqual(["1"]);
    store.moveTracks(a.id, b.id, ["2"]);
    expect(store.get(a.id)?.refs).toEqual(["1"]); expect(store.get(b.id)?.refs).toEqual(["1", "2"]);
  });
});
