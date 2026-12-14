import { describe, expect, it } from "vitest";
import type { DocKind, DocPersistence } from "../../src/setstudio/DocStore";
import type { IntelligencePersistence, IntelligenceSnapshot, TagRow, TrackIntelligenceRow } from "../../src/platform";
import { TrackIntelligenceStore } from "../../src/library/TrackIntelligenceStore";
import { SuggestionStore } from "../../src/library/assistant/SuggestionStore";
import type { SuggestionItem } from "../../src/library/assistant/types";

// Whole-operation timing of bulk-accepting suggestions (engine only, in-memory persistence; real SQLite/IPC cost is NOT included).
class CountingIntel implements IntelligencePersistence {
  writes = 0; rows = 0;
  async load(): Promise<IntelligenceSnapshot> { return { records: [], tags: [], trackTags: [] } as unknown as IntelligenceSnapshot; }
  async saveRecords(r: TrackIntelligenceRow[]) { this.writes++; this.rows += r.length; }
  async saveTag(_t: TagRow) { /* none */ }
  async removeTag(_id: string) { /* none */ }
  async mergeTags() { /* none */ }
}
class Docs implements DocPersistence { saved = 0; async list(_k: DocKind) { return []; } async save() { this.saved++; } async remove() { /* none */ } }
const item = (ref: string, field: string, v: number): SuggestionItem => ({ id: `${field}`, field: field as never, kind: "scalar", current: null, suggested: v, strength: "moderate", source: "analysis", deterministic: false, explanation: "", evidence: [], model: "t", createdAt: 1, fingerprint: `${ref}|${field}|${v}`, evidenceFp: "e", status: "pending", conflict: false, protectedValue: false });

describe("bulk accept (whole operation)", () => {
  for (const tracks of [1_000, 6_000]) {
    it(`${tracks} tracks × 2 fields`, async () => {
      const p = new CountingIntel(), intel = new TrackIntelligenceStore(p); await intel.load();
      const docs = new Docs(), s = new SuggestionStore(docs, intel); await s.load();
      const entries: { ref: string; itemId: string }[] = [];
      for (let i = 0; i < tracks; i++) { const ref = `C:/m/${i}.mp3`; s.upsert(ref, [item(ref, "danceability", (i % 9) + 1), item(ref, "familiarity", (i % 7) + 1)], "ev"); entries.push({ ref, itemId: "danceability" }, { ref, itemId: "familiarity" }); }
      let changes = 0; intel.on("change", () => changes++); let sugChanges = 0; s.on("change", () => sugChanges++);
      const t0 = performance.now();
      const r = await s.acceptMany(entries);
      const accept = performance.now() - t0;
      const t1 = performance.now(); await s.flush(); await intel.flush(); const flush = performance.now() - t1;
      console.info(`[bulk accept] tracks=${tracks} suggestions=${entries.length} accepted=${r.accepted} accept=${accept.toFixed(0)}ms flush=${flush.toFixed(0)}ms intelChangeEvents=${changes} suggestionChangeEvents=${sugChanges} intelWrites=${p.writes} docSaves=${docs.saved}`);
      expect(r.accepted).toBe(entries.length);
      expect(intel.get("C:/m/5.mp3").danceability).toBe(6);
    }, 300_000);
  }
});
