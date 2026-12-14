import { describe, expect, it } from "vitest";
import type { TrackInfo } from "../../src/core/engine/types";
import type { DocKind, DocPersistence } from "../../src/setstudio/DocStore";
import type { IntelligencePersistence, IntelligenceSnapshot, TagRow, TrackIntelligenceRow } from "../../src/platform";
import { TrackIntelligenceStore } from "../../src/library/TrackIntelligenceStore";
import { SuggestionStore } from "../../src/library/assistant/SuggestionStore";
import { AssistantJobs } from "../../src/library/assistant/jobs";
import { simulatedProvider } from "../../src/library/assistant/simulated";
import { DEFAULT_SETTINGS } from "../../src/library/assistant/settings";
import { defaultJobConfig } from "../../src/library/assistant/types";
import { buildContext } from "../../src/library/query/context";
import { computeHealth } from "../../src/library/assistant/health";
import { interpretLocal } from "../../src/library/assistant/nlq";

// All figures here are LOCAL rules + the SIMULATED provider (no network, no real model). They say nothing about real-provider latency or cost.
class NullIntel implements IntelligencePersistence {
  async load(): Promise<IntelligenceSnapshot> { return { records: [], tags: [], trackTags: [] } as unknown as IntelligenceSnapshot; }
  async saveRecords(_r: TrackIntelligenceRow[]) { /* discard */ }
  async saveTag(_t: TagRow) { /* discard */ }
  async removeTag(_id: string) { /* discard */ }
  async mergeTags() { /* discard */ }
}
class CountingDocs implements DocPersistence {
  saved = 0; data = new Map<string, unknown>();
  async list(_k: DocKind) { return []; }
  async save(_k: DocKind, d: { id: string }) { this.saved++; this.data.set(d.id, d); }
  async remove() { /* none */ }
}
const GENRES = ["Pop", "Dance & EDM", "Rock", "Disco", "House", "Funk", "Indie", "Hip-Hop"];
const library = (n: number): TrackInfo[] => Array.from({ length: n }, (_, i) => ({ ref: `C:/Music/track-${i}.mp3`, title: `Track ${i} (Radio Edit)`, artist: `Artist ${i % 977}`, album: `Album ${i % 311}`, source: "local", genre: i % 4 ? GENRES[i % 8] : undefined, year: i % 3 ? 1970 + (i % 55) : undefined, bpm: 80 + (i % 90), key: null, energy: (i % 10) + 1, analysisConfidence: 0.8 } as unknown as TrackInfo));

describe("AI Assistant scaling (local rules + simulated provider only)", () => {
  for (const [n, budgetMs] of [[1_000, 3_000], [10_000, 15_000], [50_000, 60_000]] as const) {
    it(`${n.toLocaleString()} tracks: local classification job, suggestion writes, health, NL parse`, async () => {
      const tracks = library(n), byRef = new Map(tracks.map((t) => [t.ref, t]));
      const intel = new TrackIntelligenceStore(new NullIntel()); await intel.load();
      const docs = new CountingDocs(), suggestions = new SuggestionStore(docs, intel); await suggestions.load();
      const jobs = new AssistantJobs({ library: { getByRef: (r) => byRef.get(r) ?? null }, intel, suggestions, persist: docs, provider: () => ({ ...simulatedProvider(() => "ok"), remote: false }), settings: () => DEFAULT_SETTINGS, sleep: async () => { /* none */ }, yieldFn: () => Promise.resolve(), autoAccept: async (ref, item) => (await suggestions.accept(ref, item.id)).ok });
      const t0 = performance.now();
      const { job } = jobs.create(tracks.map((t) => t.ref), { ...defaultJobConfig() });
      await jobs.start(job.id);
      const classify = performance.now() - t0;
      const t1 = performance.now(); await suggestions.flush(); const flush = performance.now() - t1;
      const pending = suggestions.items("pending").length;
      const t2 = performance.now(); computeHealth(tracks, buildContext({ tracks, collections: [], playlists: [], intel: intel.getState(), now: Date.now() }), intel.getState(), suggestions); const health = performance.now() - t2;
      const t3 = performance.now(); interpretLocal("high energy 90s dance tracks missing a year", []); const nl = performance.now() - t3;
      console.info(`[assistant perf, simulated] n=${n} classify=${classify.toFixed(0)}ms (${(n / classify * 1000).toFixed(0)}/s) flush=${flush.toFixed(0)}ms docs=${docs.saved} pending=${pending} health=${health.toFixed(0)}ms nlParse=${nl.toFixed(1)}ms heapMB=${(process.memoryUsage().heapUsed / 1048576).toFixed(0)}`);
      expect(pending).toBeGreaterThan(0);
      expect(classify + flush).toBeLessThan(budgetMs);
      expect(health).toBeLessThan(2_000);
      expect(nl).toBeLessThan(500);
    }, 120_000);
  }
});
