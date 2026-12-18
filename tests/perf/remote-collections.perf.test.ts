/** R2.3: the remote read model on a 100,000-track library. Measures search, collection open, smart evaluation, payload size, memory and concurrent clients. */
import { describe, expect, it } from "vitest";
import type { TrackInfo } from "../../src/core/engine/types";
import type { Collection } from "../../src/library/CollectionStore";
import type { IntelligenceState, TrackIntelligence } from "../../src/library/TrackIntelligenceStore";
import { ResolvedTrackIntelligenceService } from "../../src/library/ResolvedTrackIntelligence";
import { emptyQuery } from "../../src/library/query/model";
import { buildContext } from "../../src/library/query/context";
import { collectionDetail, collectionRefs, listCollections, type OrganiseSources } from "../../src/remote/organise";
import { searchLibrary } from "../../src/remote/librarySearch";
import { TrackIdIndex } from "../../src/remote/trackIds";

const N = 100_000;
const GENRES = ["Pop", "Dance & EDM", "Rock", "Disco", "House", "Funk", "Indie", "Hip-Hop"];
const tracks: TrackInfo[] = Array.from({ length: N }, (_, i) => ({ ref: `C:/Music/a${i % 900}/track-${i}.mp3`, title: `Track number ${i}`, artist: `Artist ${i % 977}`, album: `Album ${i % 311}`, source: "local", bpm: 80 + (i % 90), key: "8A", camelot: `${(i % 12) + 1}A`, genre: GENRES[i % 8], year: 1970 + (i % 55), durationMs: 200_000, energy: (i % 10) + 1 }) as TrackInfo);
const records: Record<string, TrackIntelligence> = {};
for (let i = 0; i < N; i += 3) records[tracks[i].ref] = { ref: tracks[i].ref, genre: GENRES[i % 8], year: 1970 + (i % 55), energy: (i % 10) + 1, danceability: (i % 10) + 1, familiarity: 5, singalong: 5, contentStatus: "unverified", familySuitability: "unreviewed", tagIds: [], provenance: {}, updatedAt: 1 } as unknown as TrackIntelligence;
const intel: IntelligenceState = { records, tags: [], loaded: true, revision: 1 } as IntelligenceState;
const by = new Map(tracks.map((t) => [t.ref, t]));
const col = (id: string, name: string, kind: "folder" | "crate", parentId: string | null, refs: string[], smart: Collection["smart"] = null) => ({ id, name, kind, parentId, position: 0, color: null, icon: null, description: "", pinned: false, favorite: false, refs, smart, createdAt: 1, updatedAt: 1 }) as unknown as Collection;
const cols: Collection[] = [col("root", "Root", "folder", null, [])];
for (let i = 0; i < 400; i++) cols.push(col(`k${i}`, `Crate ${i}`, "crate", i < 40 ? "root" : null, tracks.slice(i * 250, i * 250 + 250).map((t) => t.ref)));
cols.push(col("sm", "Smart", "crate", null, [], { v: 1, query: { ...emptyQuery(), conditions: [{ field: "genre", operator: "equals", value: "Disco" }, { field: "energy", operator: "gte", value: 6 }] }, includes: [], excludes: [], placement: "crate" }));
const resolver = new ResolvedTrackIntelligenceService({ library: { getByRef: (r) => by.get(r) ?? null }, preparation: { forRef: () => undefined, on: () => () => undefined } as never, intelligence: { getState: () => intel, on: () => () => undefined } as never });
const src: OrganiseSources = {
  tracks: () => tracks, byRef: (r) => by.get(r) ?? null, collections: () => cols, playlists: () => [], intel: () => intel,
  resolved: (r) => resolver.resolve(r),
};
const ids = new TrackIdIndex(1);
const time = <T,>(f: () => T): [T, number] => { const t = performance.now(); const v = f(); return [v, performance.now() - t]; };
const rss = () => Math.round(process.memoryUsage().heapUsed / 1048576);

describe("remote collections at 100,000 tracks", () => {
  it("measures the read model", () => {
    const m: Record<string, number | string> = {};
    searchLibrary({ tracks }, { q: "warm" }, ids);
    const [page, search] = time(() => searchLibrary({ tracks }, { q: "track number 99", genre: "disco", bpmMin: 100, limit: 30 }, ids));
    m["search ms"] = Math.round(search); m["search bytes"] = JSON.stringify(page).length;
    const [list, listMs] = time(() => listCollections(src, { events: true }, 1));
    m["collection list ms"] = Math.round(listMs); m["collection list bytes"] = JSON.stringify(list).length; m["collections"] = list.items.length;
    const [open, openMs] = time(() => collectionRefs(src, "c:k7", { events: true }));
    const [pg, openPage] = time(() => searchLibrary({ tracks, only: new Set(open.refs) }, { limit: 30 }, ids));
    m["open crate ms"] = Math.round(openMs + openPage); m["open crate rows"] = pg.total;
    const [folder, folderMs] = time(() => collectionRefs(src, "c:root", { events: true }));
    m["open folder (40 crates) ms"] = Math.round(folderMs); m["folder tracks"] = folder.refs.length;
    const [sm, smMs] = time(() => collectionRefs(src, "c:sm", { events: true }));
    m["smart crate eval ms"] = Math.round(smMs); m["smart members"] = sm.refs.length;
    const [, detailMs] = time(() => collectionDetail(src, "c:sm", { events: true }, 1, ids));
    m["smart detail ms"] = Math.round(detailMs);
    const ctx = () => buildContext({ tracks, collections: cols, playlists: [], intel, resolved: src.resolved });
    const rich = { resolved: src.resolved };
    const [adv, advMs] = time(() => searchLibrary({ tracks }, { energyMax: 3, limit: 30 }, ids, undefined, undefined, { rich, ctx }));
    m["advanced-filter search (cold, whole library) ms"] = Math.round(advMs); m["advanced matches"] = adv.total;
    const [, advWarm] = time(() => searchLibrary({ tracks }, { energyMax: 3, limit: 30 }, ids, undefined, undefined, { rich, ctx }));
    m["advanced-filter search (warm) ms"] = Math.round(advWarm);
    const [narrow, narrowMs] = time(() => searchLibrary({ tracks }, { q: "track number 5", energyMax: 3, limit: 30 }, ids, undefined, undefined, { rich, ctx }));
    m["advanced filter after a text search ms"] = Math.round(narrowMs); m["narrow matches"] = narrow.total;
    // Four phones browsing at once (the host is single-threaded, so this is the serial cost).
    const [, multi] = time(() => { for (let c = 0; c < 4; c++) { searchLibrary({ tracks }, { q: `track ${c}` }, ids); collectionRefs(src, `c:k${c}`, { events: true }); } });
    m["4 clients ms"] = Math.round(multi);
    m["heap MB"] = rss();
    console.log("R2.3 PERF 100k:", JSON.stringify(m));
    expect(search).toBeLessThan(400);
    expect(openMs + openPage).toBeLessThan(150);
    expect(smMs).toBeLessThan(2000);
    expect(advWarm).toBeLessThan(3000);
    expect(JSON.stringify(page).length).toBeLessThan(60_000);
    expect(JSON.stringify(list).length).toBeLessThan(400_000);
  });
});
