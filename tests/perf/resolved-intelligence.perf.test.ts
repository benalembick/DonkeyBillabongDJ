import { describe, expect, it } from "vitest";
import type { TrackInfo } from "../../src/core/engine/types";
import { ResolvedTrackIntelligenceService } from "../../src/library/ResolvedTrackIntelligence";
import type { IntelligenceState, TrackIntelligence } from "../../src/library/TrackIntelligenceStore";
import type { TrackPreparation } from "../../src/preparation/types";

const make = (n: number) => {
  const tracks = new Map<string, TrackInfo>(), preps = new Map<string, TrackPreparation>(), records: Record<string, TrackIntelligence> = {};
  for (let i = 0; i < n; i++) {
    const ref = `perf/${i}.mp3`;
    tracks.set(ref, { ref, title: `Track ${i}`, artist: `Artist ${i % 500}`, album: "", source: "local", bpm: 90 + i % 70, key: `${i % 12 + 1}A`, genre: i % 2 ? "House" : "Pop" });
    preps.set(ref, { schemaVersion: 1, trackId: `sha256:${i}`, refs: [ref], fileSize: 1, title: `Track ${i}`, artist: "", album: "", isrc: null, duration: 240, bpm: 90 + i % 70, key: `${i % 12 + 1}A`, keyConfidence: .7, energy: i % 10 + 1, energyConfidence: .7, sections: [], recommendedCues: [], gain: null, analysisVersion: 1, analysedAt: 1, updatedAt: 1, beatGrid: null, cuePoint: 0, cues: [], savedLoops: [], lastLoop: null });
    records[ref] = { ref, genre: i % 3 ? null : "House", year: null, energy: i % 4 ? null : i % 10 + 1, danceability: null, familiarity: null, singalong: null, contentStatus: "unverified", familySuitability: "unreviewed", trackVersion: null, color: null, notes: "", reviewNotes: "", reviewStatus: "unreviewed", lastReviewed: null, updatedAt: 1, provenance: {}, tagIds: [] };
  }
  const state: IntelligenceState = { records, tags: [], loaded: true, revision: 1 };
  const service = new ResolvedTrackIntelligenceService({ library: { getByRef: (ref) => tracks.get(ref) ?? null }, preparation: { forRef: (ref) => preps.get(ref), on: () => () => undefined }, intelligence: { getState: () => state, on: () => () => undefined } });
  return { tracks, service };
};

describe("resolved intelligence performance", () => {
  it("constructs lazily, hits cache and invalidates without full-library recomputation", () => {
    const rows: { tracks: number; coldMs: number; cacheMs: number; singleInvalidationUs: number; batch1000Ms: number; heapMb: number }[] = [];
    for (const n of [1_000, 10_000, 50_000, 100_000]) {
      const before = process.memoryUsage().heapUsed, { tracks, service } = make(n), refs = [...tracks.keys()];
      let at = performance.now(); for (const ref of refs) service.resolve(ref); const coldMs = performance.now() - at;
      at = performance.now(); for (const ref of refs) service.resolve(ref); const cacheMs = performance.now() - at;
      at = performance.now(); service.invalidate(refs[0]); const singleInvalidationUs = (performance.now() - at) * 1000;
      at = performance.now(); for (let i = 0; i < Math.min(1000, refs.length); i++) service.invalidate(refs[i]); const batch1000Ms = performance.now() - at;
      const heapMb = (process.memoryUsage().heapUsed - before) / 1024 / 1024;
      rows.push({ tracks: n, coldMs: +coldMs.toFixed(2), cacheMs: +cacheMs.toFixed(2), singleInvalidationUs: +singleInvalidationUs.toFixed(2), batch1000Ms: +batch1000Ms.toFixed(2), heapMb: +heapMb.toFixed(2) });
      expect(coldMs).toBeLessThan(n === 100_000 ? 12_000 : 6_000);
      expect(cacheMs).toBeLessThan(n === 100_000 ? 1_500 : 1_000);
      expect(batch1000Ms).toBeLessThan(100);
    }
    console.table(rows);
  }, 40_000);
});
