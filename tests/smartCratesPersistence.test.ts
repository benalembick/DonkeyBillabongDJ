import { afterAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

vi.mock("electron", () => ({ app: { getPath: () => (globalThis as unknown as { __smartDir: string }).__smartDir } }));
(globalThis as unknown as { __smartDir: string }).__smartDir = fs.mkdtempSync(path.join(os.tmpdir(), "dbdj-smart-"));

import * as db from "../electron/library/db";
import { CollectionStore } from "../src/library/CollectionStore";
import { buildContext } from "../src/library/query/context";
import { newSmart, smartMembers } from "../src/library/query/smart";
import { emptyQuery, type Query } from "../src/library/query/model";
import type { CollectionPersistence, CollectionRow } from "../src/platform";
import type { TrackInfo } from "../src/core/engine/types";

afterAll(() => { try { fs.rmSync((globalThis as unknown as { __smartDir: string }).__smartDir, { recursive: true, force: true }); } catch { /* temp */ } });

const sqlite: CollectionPersistence = { load: async () => db.loadCollections() as unknown as CollectionRow[], save: async (c) => db.saveCollection(c as never), remove: async (id) => db.removeCollection(id) };
const fallback = (): CollectionPersistence & { raw: () => string } => { const rows = new Map<string, CollectionRow>(); return { raw: () => JSON.stringify([...rows.values()]), load: async () => JSON.parse(JSON.stringify([...rows.values()])), save: async (r) => { rows.set(r.id, JSON.parse(JSON.stringify(r))); }, remove: async (id) => { rows.delete(id); } }; };
const tracks: TrackInfo[] = Array.from({ length: 40 }, (_, i) => ({ ref: `t${i}`, title: `S${i}`, artist: "A", album: "", source: "local", bpm: 100 + i, key: null, energy: i % 10 + 1 } as TrackInfo));
const query: Query = { ...emptyQuery(), conditions: [{ field: "energy", operator: "gte", value: 7 }, { operator: "OR", conditions: [{ field: "bpm", operator: "between", value: [105, 120] }, { field: "title", operator: "startsWith", value: "S3" }] }], sort: [{ field: "bpm", dir: "desc" }] };
const run = (store: CollectionStore, id: string) => smartMembers(store.get(id)!.smart!, tracks, buildContext({ tracks, collections: store.getState().collections, playlists: [], intel: { records: {}, tags: [], loaded: true, revision: 0 }, now: 0 })).tracks.map((t) => t.ref);

describe("SQLite and browser-fallback parity", () => {
  it("persists Smart Crates, overrides and saved searches in SQLite and evaluates identically to the fallback after a restart", async () => {
    const out: string[][] = [];
    for (const persist of [sqlite, fallback()]) {
      const a = new CollectionStore(persist); await a.load();
      const folder = a.createFolder("Smart"); const manual = a.createCrate("Manual", ["t1", "t2"]);
      const s = a.createSmart("Peak", newSmart(query), folder.id); a.setOverride(s.id, ["t0"], "include"); a.setOverride(s.id, ["t37"], "exclude");
      const search = a.createSmart("Search", newSmart(query, "search"));
      await a.flush();
      const b = new CollectionStore(persist); await b.load();      // "restart"
      expect(b.get(manual.id)!.smart).toBeNull();
      expect(b.get(manual.id)!.refs).toEqual(["t1", "t2"]);
      expect(b.get(s.id)!.smart!.excludes).toEqual(["t37"]);
      expect(b.get(s.id)!.parentId).toBe(folder.id);
      expect(b.searches().map((c) => c.id)).toEqual([search.id]);
      out.push(run(b, s.id));
    }
    expect(out[0]).toEqual(out[1]);
    expect(out[0]).toContain("t0");
    expect(out[0]).not.toContain("t37");
  });
  it("rejects a malformed definition at the SQLite boundary and leaves manual crates unaffected", () => {
    const base = { kind: "crate" as const, name: "x", parent_id: null, position: 0, color: null, icon: null, description: "", pinned: 0, favorite: 0, created_at: 1, updated_at: 1 };
    expect(() => db.saveCollection({ ...base, id: "crt_a", refs: [], smart: "{oops" })).toThrow();
    expect(() => db.saveCollection({ ...base, id: "crt_b", refs: ["t1"], smart: "{}" })).toThrow();   // smart crates hold no stored members
    db.saveCollection({ ...base, id: "crt_c", refs: ["t1"], smart: null });
    expect(db.loadCollections().find((c) => c.id === "crt_c")).toMatchObject({ refs: ["t1"], smart: null });
  });
  it("migrates a pre-Phase-3 collections table additively and idempotently", () => {
    const d = new DatabaseSync(":memory:");
    d.exec(`CREATE TABLE collections(id TEXT PRIMARY KEY,kind TEXT NOT NULL CHECK(kind IN ('folder','crate')),name TEXT NOT NULL,parent_id TEXT,position INTEGER NOT NULL DEFAULT 0,color TEXT,icon TEXT,description TEXT NOT NULL DEFAULT '',pinned INTEGER NOT NULL DEFAULT 0,favorite INTEGER NOT NULL DEFAULT 0,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
      INSERT INTO collections VALUES('crt_old','crate','Old',NULL,0,NULL,NULL,'',0,0,1,1);
      CREATE TABLE tracks(ref TEXT PRIMARY KEY,title TEXT NOT NULL,artist TEXT NOT NULL DEFAULT '',album TEXT NOT NULL DEFAULT '',genre TEXT,year INTEGER,duration_ms INTEGER,isrc TEXT,bpm REAL,key TEXT,tags_read INTEGER NOT NULL DEFAULT 0,added_at INTEGER NOT NULL DEFAULT 0,source TEXT NOT NULL DEFAULT 'local');`);
    db.migrate(d); db.migrate(d);
    expect(d.prepare("SELECT name,smart_json FROM collections").get()).toEqual({ name: "Old", smart_json: null });
    d.close();
  });
});
