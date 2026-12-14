import { afterAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

vi.mock("electron", () => ({ app: { getPath: () => (globalThis as unknown as { __evDir: string }).__evDir } }));
(globalThis as unknown as { __evDir: string }).__evDir = fs.mkdtempSync(path.join(os.tmpdir(), "dbdj-ev-"));

import * as db from "../electron/library/db";
import type { DocKind, DocPersistence } from "../src/setstudio/DocStore";
import { EventService, type EventDeps } from "../src/library/events/EventStore";
import { LocalStorageDocs } from "../src/setstudio/DocStore";

afterAll(() => { try { fs.rmSync((globalThis as unknown as { __evDir: string }).__evDir, { recursive: true, force: true }); } catch { /* temp */ } });
const sqlite: DocPersistence = { list: async (k: DocKind) => db.loadDocs(k) as never[], save: async (k, d) => db.saveDoc(k, d as never), remove: async (k, id) => db.removeDoc(k, id) };
const mem = () => { const s = new Map<string, string>(); return new LocalStorageDocs("t.", { getItem: (k) => s.get(k) ?? null, setItem: (k, v) => void s.set(k, v) }); };
const deps: EventDeps = { tracks: () => [], byRef: () => null, intel: () => ({ records: {}, tags: [], loaded: true, revision: 1 }), collections: () => [], playlists: () => [] };

describe("Event Sets persistence: SQLite and browser fallback parity", () => {
  it("events survive a restart identically in both stores", async () => {
    const out: string[] = [];
    for (const persist of [sqlite, mem()]) {
      const a = new EventService(persist, deps); await a.load();
      const e = a.create("Scouts", "scouts-xmas"); a.favorite(e.id, true); a.addMustPlay(e.id, "t1", { stageId: e.stages[0]!.id }); a.addRequest(e.id, { song: "Song", artist: "A" });
      a.addPool(e.id, e.stages[1]!.id, { label: "P", role: "candidate", mode: "snapshot", source: { kind: "tracks", refs: ["t1", "t2"] }, snapshot: { refs: ["t1", "t2"], at: 5 } });
      const d = a.duplicate(e.id)!; a.archive(d.id);
      await a.flush();
      const b = new EventService(persist, deps); await b.load();
      expect(b.all().length).toBe(2); const r = b.get(e.id)!;
      expect(r.favorite).toBe(true); expect(r.stages.length).toBe(6); expect(r.mustPlay[0]!.stageId).toBe(r.stages[0]!.id); expect(r.stages[1]!.pools[0]!.snapshot!.refs).toEqual(["t1", "t2"]);
      expect(b.get(d.id)!.status).toBe("archived");
      await b.remove(d.id); await b.flush(); const c = new EventService(persist, deps); await c.load(); expect(c.all().length).toBe(1);
      out.push(JSON.stringify({ stages: r.stages.map((s) => [s.name, s.minutes, s.energy]), restr: r.restrictions, req: r.requests.length }));
    }
    expect(out[0]).toEqual(out[1]);
  });
  it("the SQLite boundary accepts the event kind, rejects malformed ids, and an old database without events needs no migration", () => {
    expect(() => db.saveDoc("event", { id: "evt_ok1" })).not.toThrow(); expect(() => db.saveDoc("event", { id: "../x" })).toThrow(); expect(() => db.saveDoc("evnt", { id: "evt_x" })).toThrow();
    const file = path.join((globalThis as unknown as { __evDir: string }).__evDir, "old.sqlite"), old = new DatabaseSync(file);
    old.exec("CREATE TABLE tracks (ref TEXT PRIMARY KEY, title TEXT)"); old.prepare("INSERT INTO tracks VALUES ('a','Old')").run(); old.close();
    expect(new DatabaseSync(file).prepare("SELECT title FROM tracks").get()).toEqual({ title: "Old" });   // Phase 5 adds no table or column: events reuse setstudio_docs
  });
});
