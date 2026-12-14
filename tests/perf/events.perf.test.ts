import { describe, expect, it } from "vitest";
import type { TrackInfo } from "../../src/core/engine/types";
import type { DocPersistence } from "../../src/setstudio/DocStore";
import type { IntelligenceState, TrackIntelligence } from "../../src/library/TrackIntelligenceStore";
import type { Collection } from "../../src/library/CollectionStore";
import { EventService } from "../../src/library/events/EventStore";
import { newSmart } from "../../src/library/query/smart";
import { emptyQuery } from "../../src/library/query/model";

// Pure in-memory engine measurements (Node). No UI, no disk, no audio: they do NOT include rendering or scrolling.
const none: DocPersistence = { list: async () => [], save: async () => undefined, remove: async () => undefined };
function lib(n: number) {
  const tracks: TrackInfo[] = [], records: Record<string, TrackIntelligence> = {};
  for (let i = 0; i < n; i++) { const ref = `C:/M/t${i}.mp3`; tracks.push({ ref, title: `T${i}`, artist: `A${i % 900}`, album: "", source: "local", bpm: 80 + (i % 90), key: "8A", durationMs: 200000, energy: (i % 10) + 1 } as TrackInfo);
    records[ref] = { ref, genre: "Pop", year: 1970 + (i % 50), energy: (i % 10) + 1, danceability: i % 10 + 1, familiarity: (i * 7) % 10 + 1, singalong: 5, contentStatus: i % 4 ? "clean" : "unverified", familySuitability: i % 3 ? "approved" : "unreviewed", trackVersion: null, color: null, notes: "", reviewNotes: "", reviewStatus: "unreviewed", lastReviewed: null, updatedAt: 1, provenance: {}, tagIds: [] } as TrackIntelligence; }
  return { tracks, records };
}
const t = (f: () => unknown) => { const s = performance.now(); f(); return performance.now() - s; };

describe("Event Set engine scaling (engine only — not UI, scrolling or playback)", () => {
  for (const [n, budget] of [[1_000, 300], [10_000, 1500], [50_000, 6000], [100_000, 12000]] as const) {
    it(`${n.toLocaleString()} tracks: 7-stage event, 3 pools per stage, readiness, cache hit, invalidation`, () => {
      const { tracks, records } = lib(n); let intel: IntelligenceState = { records, tags: [], loaded: true, revision: 1 };
      const smart = (id: string, lo: number): Collection => ({ id, kind: "crate", name: id, parentId: null, position: 0, color: null, icon: null, description: "", pinned: false, favorite: false, refs: [], smart: newSmart({ ...emptyQuery(), conditions: [{ field: "energy", operator: "gte", value: lo }] }, "crate"), createdAt: 1, updatedAt: 1 } as unknown as Collection);
      const cols = [smart("s1", 4), smart("s2", 7)], noLists: { id: string; refs: string[] }[] = [], byRef = new Map(tracks.map((x) => [x.ref, x]));
      const svc = new EventService(none, { tracks: () => tracks, byRef: (r) => byRef.get(r) ?? null, intel: () => intel, collections: () => cols, playlists: () => noLists });
      const e = svc.create("Perf", "scouts-xmas"); svc.addStage(e.id, { name: "Recovery", minutes: 10, min: 4, target: 5, max: 6 });
      for (const s of svc.get(e.id)!.stages) { svc.addPool(e.id, s.id, { label: "a", role: "candidate", mode: "dynamic", source: { kind: "collection", id: "s1" } }); svc.addPool(e.id, s.id, { label: "b", role: "candidate", mode: "dynamic", source: { kind: "collection", id: "s2" } }); svc.addPool(e.id, s.id, { label: "q", role: "backup", mode: "dynamic", source: { kind: "query", query: { ...emptyQuery(), conditions: [{ field: "familiarity", operator: "gte", value: 8 }] } } }); }
      const first = t(() => svc.readiness(e.id)), cached = t(() => svc.readiness(e.id));
      intel = { ...intel, revision: 2, records: { ...records, [tracks[5]!.ref]: { ...records[tracks[5]!.ref]!, energy: 9 } } };
      const inval = t(() => svc.readiness(e.id)), edit = t(() => { svc.patchStage(e.id, svc.get(e.id)!.stages[0]!.id, { minutes: 20 }); svc.readiness(e.id); });
      const heap = process.memoryUsage().heapUsed / 1048576;
      console.info(`[events perf, engine] n=${n} firstReadiness=${first.toFixed(0)}ms cachedReadiness=${cached.toFixed(2)}ms afterMetadataChange=${inval.toFixed(0)}ms afterStageEdit=${edit.toFixed(0)}ms evaluations=${svc.evaluations} heapMB=${heap.toFixed(0)}`);
      expect(first).toBeLessThan(budget); expect(cached).toBeLessThan(5); expect(inval).toBeLessThan(budget); expect(svc.evaluations).toBe(3);
    }, 120_000);
  }
});
