import { describe, expect, it } from "vitest";
import { buildContext } from "../../src/library/query/context";
import { runQuery } from "../../src/library/query/evaluate";
import { emptyQuery, type Query } from "../../src/library/query/model";
import { matchesText, parseText, textMatchesTokens } from "../../src/library/query/search";
import { newSmart, smartMembers } from "../../src/library/query/smart";
import type { TrackInfo } from "../../src/core/engine/types";
import type { IntelligenceState, TrackIntelligence } from "../../src/library/TrackIntelligenceStore";

const GENRES = ["Pop", "Dance & EDM", "Rock", "Disco", "House", "Funk", "Indie", "Hip-Hop"];
function library(n: number) {
  const tracks: TrackInfo[] = [], records: Record<string, TrackIntelligence> = {};
  for (let i = 0; i < n; i++) {
    const ref = `C:/Music/track-${i}.mp3`;
    tracks.push({ ref, title: `Track number ${i} ${GENRES[i % 8]}`, artist: `Artist ${i % 977}`, album: `Album ${i % 311}`, source: "local", bpm: 80 + (i % 90), key: null, camelot: `${(i % 12) + 1}${i % 2 ? "A" : "B"}`, energy: (i % 10) + 1, addedAt: 1_700_000_000_000 + i * 60_000, rating: i % 6 } as TrackInfo);
    if (i % 3) records[ref] = { ref, genre: GENRES[i % 8], year: 1970 + (i % 55), energy: i % 5 ? (i % 10) + 1 : null, danceability: (i % 10) + 1, familiarity: ((i * 7) % 10) + 1, singalong: ((i * 3) % 10) + 1, contentStatus: i % 4 ? "clean" : "unverified", familySuitability: i % 3 === 1 ? "approved" : "unreviewed", trackVersion: null, color: null, notes: "", reviewNotes: "", reviewStatus: "unreviewed", lastReviewed: null, updatedAt: 1, provenance: {}, tagIds: [`tag${i % 40}`, `tag${(i * 7) % 40}`] };
  }
  const intel: IntelligenceState = { records, tags: [], loaded: true, revision: 1 };
  return { tracks, intel };
}
const nested: Query = { ...emptyQuery(), conditions: [
  { field: "energy", operator: "between", value: [7, 10] }, { field: "familySuitability", operator: "equals", value: "approved" },
  { operator: "OR", conditions: [{ field: "decade", operator: "equals", value: "1990s" }, { field: "decade", operator: "equals", value: "2000s" }, { field: "genre", operator: "contains", value: "disco" }] },
  { field: "contentStatus", operator: "notEquals", value: "explicit" }, { field: "tags", operator: "hasAny", value: ["tag3", "tag9", "tag21"] }],
  sort: [{ field: "energy", dir: "desc" }, { field: "familiarity", dir: "desc" }, { field: "artist", dir: "asc" }] };
const time = (f: () => unknown, runs = 3) => { f(); const t: number[] = []; for (let i = 0; i < runs; i++) { const s = performance.now(); f(); t.push(performance.now() - s); } return Math.min(...t); };

describe("Smart Crate / advanced search scaling (in-memory evaluation of the loaded snapshot)", () => {
  for (const [n, budget] of [[1_000, 60], [10_000, 250], [50_000, 1000], [100_000, 2000]] as const) {
    it(`${n.toLocaleString()} tracks: nested query + 3-level sort, 20 smart crates, text search`, () => {
      const { tracks, intel } = library(n), now = Date.now();
      const ctx = buildContext({ tracks, collections: [], playlists: [], intel, now });
      const single = time(() => runQuery(nested, tracks, ctx));
      const twenty = time(() => { const c = buildContext({ tracks, collections: [], playlists: [], intel, now }); for (let i = 0; i < 20; i++) smartMembers(newSmart({ ...nested, sort: undefined }), tracks, c); }, 2);
      const q = parseText("artist 12 disco");
      const text = time(() => { let k = 0; for (const t of tracks) if (textMatchesTokens(t, q)) k++; return k; });
      const typo = time(() => { let k = 0; for (const t of tracks) if (matchesText(t, "dancee")) k++; return k; }, 2);
      const hits = runQuery(nested, tracks, ctx).length;
      console.log(`[perf] ${String(n).padStart(6)} tracks | nested+sort ${single.toFixed(1)} ms (${hits} hits) | 20 smart crates ${twenty.toFixed(1)} ms | text ${text.toFixed(1)} ms | typo ${typo.toFixed(1)} ms`);
      expect(hits).toBeGreaterThan(0);
      expect(single).toBeLessThan(budget);
      expect(text).toBeLessThan(budget);
    });
  }
});
