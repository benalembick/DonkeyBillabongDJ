import { afterAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

vi.mock("electron", () => ({ app: { getPath: () => (globalThis as unknown as { __aiDir: string }).__aiDir } }));
(globalThis as unknown as { __aiDir: string }).__aiDir = fs.mkdtempSync(path.join(os.tmpdir(), "dbdj-ai-"));

import * as db from "../electron/library/db";
import type { DocKind, DocPersistence } from "../src/setstudio/DocStore";
import type { IntelligencePersistence, IntelligenceSnapshot, TagRow, TrackIntelligenceRow } from "../src/platform";
import type { TrackInfo } from "../src/core/engine/types";
import { TrackIntelligenceStore } from "../src/library/TrackIntelligenceStore";
import { SuggestionStore } from "../src/library/assistant/SuggestionStore";
import { AssistantJobs } from "../src/library/assistant/jobs";
import { simulatedProvider } from "../src/library/assistant/simulated";
import { DEFAULT_SETTINGS } from "../src/library/assistant/settings";
import { defaultJobConfig } from "../src/library/assistant/types";

afterAll(() => { try { fs.rmSync((globalThis as unknown as { __aiDir: string }).__aiDir, { recursive: true, force: true }); } catch { /* temp */ } });

class MemIntel implements IntelligencePersistence {
  rows = new Map<string, TrackIntelligenceRow>(); tags = new Map<string, TagRow>();
  async load(): Promise<IntelligenceSnapshot> { return { records: [...this.rows.values()], tags: [...this.tags.values()], trackTags: [] } as unknown as IntelligenceSnapshot; }
  async saveRecords(rows: TrackIntelligenceRow[]) { for (const r of rows) this.rows.set(r.ref, r); }
  async saveTag(t: TagRow) { this.tags.set(t.id, t); }
  async removeTag(id: string) { this.tags.delete(id); }
  async mergeTags() { /* not needed */ }
}
const sqliteDocs: DocPersistence = {
  list: async (kind: DocKind) => db.loadDocs(kind) as never[],
  save: async (kind: DocKind, doc: { id: string }) => db.saveDoc(kind, doc as never),
  remove: async (kind: DocKind, id: string) => db.removeDoc(kind, id),
};
const browserDocs = (): DocPersistence => { const m = new Map<string, Map<string, unknown>>(); return {
  list: async (k) => [...(m.get(k)?.values() ?? [])].map((x) => JSON.parse(JSON.stringify(x))),
  save: async (k, d) => { (m.get(k) ?? m.set(k, new Map()).get(k)!).set(d.id, JSON.parse(JSON.stringify(d))); },
  remove: async (k, id) => { m.get(k)?.delete(id); },
}; };
const tracks: TrackInfo[] = Array.from({ length: 30 }, (_, i) => ({ ref: `t${i}`, title: `Song ${i}`, artist: "A", album: "", source: "local", genre: "Pop", bpm: 100 + i, key: null, energy: i % 9 + 1, analysisConfidence: 0.9 } as unknown as TrackInfo));

async function session(docs: DocPersistence, intelPersist: MemIntel) {
  const intel = new TrackIntelligenceStore(intelPersist); await intel.load();
  const suggestions = new SuggestionStore(docs, intel); await suggestions.load();
  const byRef = new Map(tracks.map((t) => [t.ref, t]));
  const jobs = new AssistantJobs({ library: { getByRef: (r) => byRef.get(r) ?? null }, intel, suggestions, persist: docs, provider: () => ({ ...simulatedProvider(() => "ok"), remote: false }), settings: () => DEFAULT_SETTINGS, sleep: async () => { /* no wait */ }, yieldFn: () => Promise.resolve(), autoAccept: async (ref, item) => (await suggestions.accept(ref, item.id)).ok });
  return { intel, suggestions, jobs };
}

describe("AI Assistant persistence: SQLite and browser fallback parity", () => {
  it("suggestions, a rejection and a finished job survive a restart identically in both stores", async () => {
    const out: string[] = [];
    for (const docs of [sqliteDocs, browserDocs()]) {
      const intelPersist = new MemIntel();
      const a = await session(docs, intelPersist);
      const { job } = a.jobs.create(tracks.map((t) => t.ref), { ...defaultJobConfig() });
      await a.jobs.start(job.id);
      const pending = a.suggestions.items("pending");
      expect(pending.length).toBeGreaterThan(0);
      const first = pending[0]!; a.suggestions.reject(first.doc.ref, first.item.id);
      await a.suggestions.flush();
      const b = await session(docs, intelPersist);       // "restart"
      expect(b.suggestions.items("rejected").map((x) => x.item.id)).toContain(first.item.id);
      expect(b.suggestions.items("pending").length).toBe(pending.length - 1);
      out.push(JSON.stringify(b.suggestions.items("pending").map((x) => [x.doc.ref, x.item.field, x.item.suggested]).sort()));
    }
    expect(out[0]).toEqual(out[1]);
  });
  it("the SQLite boundary rejects an unknown document kind and a malformed id", () => {
    expect(() => db.saveDoc("nonsense", { id: "x_1" })).toThrow();
    expect(() => db.saveDoc("aisuggestion", { id: "../evil" })).toThrow();
  });
});
