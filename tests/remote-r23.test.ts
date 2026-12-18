import { describe, expect, it } from "vitest";
import { CollectionStore } from "../src/library/CollectionStore";
import { PlaylistStore } from "../src/library/PlaylistStore";
import { TrackIntelligenceStore } from "../src/library/TrackIntelligenceStore";
import { ResolvedTrackIntelligenceService } from "../src/library/ResolvedTrackIntelligence";
import { emptyQuery } from "../src/library/query/model";
import { buildContext } from "../src/library/query/context";
import { collectionDetail, collectionRefs, isCollectionId, listCollections, trackDetail, type OrganiseSources } from "../src/remote/organise";
import { searchLibrary, toRemoteTrack } from "../src/remote/librarySearch";
import { TrackIdIndex } from "../src/remote/trackIds";
import { MAX_QUEUE_BATCH, PROFILES, commandCap, parseCommand } from "../src/remote/protocol";
import { DEFAULT_PREFS, sanitizePrefs } from "../src/remote/web/prefs";
import type { TrackInfo } from "../src/core/engine/types";

const PRIVATE = "C:\\Users\\ben\\Music\\Secret";
const tracks: TrackInfo[] = Array.from({ length: 40 }, (_, i) => ({
  ref: `${PRIVATE}\\Song ${i}.mp3`, title: `Song ${i}`, artist: `Artist ${i % 5}`, album: "A", source: "local" as const,
  bpm: 100 + i, key: "8A", camelot: "8A", genre: i % 2 ? "House" : "Disco", year: 1990 + i, durationMs: 200_000, energy: 1 + (i % 10),
  ...(i === 7 ? { unavailableReason: "File missing" } : {}),
}) as TrackInfo);

async function rig() {
  const collections = new CollectionStore(null); await collections.load();
  const playlists = new PlaylistStore(null);
  const intel = new TrackIntelligenceStore(null as never); 
  const byRef = new Map(tracks.map((t) => [t.ref, t]));
  const resolved = new ResolvedTrackIntelligenceService({ library: { getByRef: (r) => byRef.get(r) ?? null }, preparation: { forRef: () => undefined, on: () => () => undefined } as never, intelligence: intel });
  const src: OrganiseSources = {
    tracks: () => tracks, byRef: (r) => byRef.get(r) ?? null, collections: () => collections.getState().collections, playlists: () => playlists.getState().playlists,
    intel: () => intel.getState(), resolved: (r) => resolved.resolve(r),
  };
  return { collections, playlists, intel, src, ids: new TrackIdIndex(9) };
}
const ALL = { events: true }, NOEV = { events: false };

describe("R2.3 collection read model", () => {
  it("lists every kind with namespaced ids, hierarchy and counts, and never a file path", async () => {
    const r = await rig();
    const pl = r.playlists.create("Warm up", tracks.slice(0, 3).map((t) => t.ref));
    const folder = r.collections.createFolder("Wedding");
    const sub = r.collections.createFolder("Dinner", folder.id);
    const crate = r.collections.createCrate("Slow", tracks.slice(4, 6).map((t) => t.ref), sub.id);
    const smart = r.collections.createSmart("House", { v: 1, query: { ...emptyQuery(), conditions: [{ field: "genre", operator: "equals", value: "House" }] }, includes: [], excludes: [], placement: "crate" }, folder.id);
    const search = r.collections.createSmart("Fast", { v: 1, query: { ...emptyQuery(), conditions: [{ field: "bpm", operator: "gte", value: 130 }] }, includes: [], excludes: [], placement: "search" });
    const page = listCollections(r.src, ALL, 5);
    const by = new Map(page.items.map((c) => [c.id, c]));
    expect(by.get(`pl:${pl.id}`)).toMatchObject({ kind: "playlist", count: 3, name: "Warm up" });
    expect(by.get(`c:${sub.id}`)).toMatchObject({ kind: "folder", parent: `c:${folder.id}` });
    expect(by.get(`c:${folder.id}`)?.children).toBe(2);
    expect(by.get(`c:${crate.id}`)).toMatchObject({ kind: "crate", count: 2, parent: `c:${sub.id}`, dynamic: false });
    expect(by.get(`c:${smart.id}`)).toMatchObject({ kind: "smart", dynamic: true });
    expect(by.get(`c:${search.id}`)).toMatchObject({ kind: "search", parent: null, dynamic: true });
    expect(page.rev).toBe(5);
    for (const c of page.items) expect(isCollectionId(c.id), c.id).toBe(true);
    expect(JSON.stringify(page)).not.toMatch(/Users|Secret|\.mp3/);
  });

  it("flattens folders in manual order, evaluates smart crates with the shared engine, and keeps playlist order", async () => {
    const r = await rig();
    const folder = r.collections.createFolder("F");
    const a = r.collections.createCrate("A", [tracks[3].ref, tracks[1].ref], folder.id);
    r.collections.createCrate("B", [tracks[1].ref, tracks[9].ref], folder.id);
    const smart = r.collections.createSmart("Disco 130+", { v: 1, query: { ...emptyQuery(), operator: "AND", conditions: [{ field: "genre", operator: "equals", value: "Disco" }, { field: "bpm", operator: "gte", value: 130 }] }, includes: [], excludes: [], placement: "crate" });
    const pl = r.playlists.create("Order", [tracks[8].ref, tracks[2].ref, tracks[5].ref]);
    expect(collectionRefs(r.src, `c:${folder.id}`, ALL).refs).toEqual([tracks[3].ref, tracks[1].ref, tracks[9].ref]);
    expect(collectionRefs(r.src, `pl:${pl.id}`, ALL).refs).toEqual([tracks[8].ref, tracks[2].ref, tracks[5].ref]);
    const sm = collectionRefs(r.src, `c:${smart.id}`, ALL);
    expect(sm.dynamic).toBe(true);
    const direct = tracks.filter((t) => t.genre === "Disco" && (t.bpm ?? 0) >= 130).map((t) => t.ref);
    expect(sm.refs.sort()).toEqual(direct.sort());
    // Same answer the desktop engine gives: no remote-specific query semantics, no stored copy.
    expect(r.collections.get(smart.id)?.refs).toEqual([]);
    expect(a.refs).toHaveLength(2);
  });

  it("raw playlist ids still work, and a deleted collection is simply gone", async () => {
    const r = await rig();
    const pl = r.playlists.create("Old", [tracks[0].ref]);
    expect(collectionRefs(r.src, pl.id, ALL).found).toBe(true);
    expect(collectionDetail(r.src, `pl:${pl.id}`, ALL, 1, r.ids)?.total).toBe(1);
    r.playlists.remove(pl.id);
    expect(collectionDetail(r.src, `pl:${pl.id}`, ALL, 2, r.ids)).toBeNull();
    expect(collectionRefs(r.src, `c:nope`, ALL).found).toBe(false);
  });

  it("shows blends read-only with a limitation, and hides prepared sets and events without the permission", async () => {
    const r = await rig();
    r.src.blends = {
      all: () => [{ id: "b1", name: "Peak", description: "", colour: null, tracks: [{ ref: { ref: tracks[1].ref }, position: 0, isAnchor: true, notes: "opener" }, { ref: { ref: tracks[2].ref }, position: 1, isAnchor: false, notes: "" }], energyMin: 6, energyMax: 9, bpmMin: null, bpmMax: null, orderingMode: "flexible", locked: false, updatedAt: 1 } as never],
      get: (id) => (id === "b1" ? r.src.blends!.all()[0] : undefined), journeys: () => [], members: () => [],
    };
    const d = collectionDetail(r.src, "bg:b1", NOEV, 1, r.ids)!;
    expect(d.collection).toMatchObject({ kind: "blend", readOnly: true });
    expect(d.extra?.kind).toBe("blend");
    expect(d.extra && "limitation" in d.extra && d.extra.limitation).toMatch(/read-only/i);
    expect(d.extra?.kind === "blend" && d.extra.members[0].anchor).toBe(true);
    expect(JSON.stringify(d)).not.toMatch(/Users|Secret|\.mp3/);
    expect(collectionRefs(r.src, "bg:b1", NOEV).refs).toEqual([tracks[1].ref, tracks[2].ref]);
    // events/sets are invisible without events.view
    r.src.events = { all: () => [{ id: "e1", name: "Gala", status: "draft", stages: [], pools: [], updatedAt: 1 } as never], get: (id) => (id === "e1" ? r.src.events!.all()[0] : undefined), readiness: () => null, preview: () => [] };
    expect(listCollections(r.src, NOEV, 1).items.some((c) => c.kind === "event")).toBe(false);
    expect(listCollections(r.src, ALL, 1).items.some((c) => c.id === "ev:e1" && c.readOnly)).toBe(true);
    expect(collectionRefs(r.src, "ev:e1", NOEV).found).toBe(false);
  });

  it("track details distinguish unknown, unrated and unanalysed, and never substitute audio danceability for DJ danceability", async () => {
    const r = await rig();
    const rich = { resolved: r.src.resolved };
    const t = toRemoteTrack({ ...tracks[0], bpm: null, key: null } as TrackInfo, r.ids, rich);
    expect(t.analysed).toBe(false);
    expect(t.dance).toBeNull();
    const d = trackDetail(r.src, tracks[0].ref, (x) => toRemoteTrack(x, r.ids, rich), ALL)!;
    expect(d.track.id).toBe(r.ids.idFor(tracks[0].ref));
    expect(d.track.dance).toBeNull();
    expect(JSON.stringify(d)).not.toMatch(/Users|Secret|\.mp3/);
  });
});

describe("R2.3 search inside collections", () => {
  const ids = new TrackIdIndex(3);
  const rich = (() => { const intel = new TrackIntelligenceStore(null as never); const by = new Map(tracks.map((t) => [t.ref, t])); const rs = new ResolvedTrackIntelligenceService({ library: { getByRef: (r) => by.get(r) ?? null }, preparation: { forRef: () => undefined, on: () => () => undefined } as never, intelligence: intel }); return { rs, intel }; })();
  const ctx = () => buildContext({ tracks, collections: [], playlists: [], intel: rich.intel.getState(), resolved: (r) => rich.rs.resolve(r) });
  it("applies the advanced filters with the shared engine", () => {
    const p = searchLibrary({ tracks }, { energyMax: 3, limit: 50 }, ids, undefined, undefined, { rich: { resolved: (r) => rich.rs.resolve(r) }, ctx });
    expect(p.total).toBeGreaterThan(0);
    expect(p.items.every((t) => (t.energy ?? 0) <= 3)).toBe(true);
    const un = searchLibrary({ tracks }, { analysis: "unanalysed", limit: 50 }, ids, undefined, undefined, { rich: { resolved: (r) => rich.rs.resolve(r) }, ctx });
    expect(un.total).toBe(0);
  });
  it("sorting a collection is temporary: stored order is untouched and the default is the stored order", () => {
    const refs = [tracks[9], tracks[2], tracks[5]].map((t) => t.ref);
    const only = new Set(refs);
    expect(searchLibrary({ tracks, only }, {}, ids).items.map((t) => t.title)).toEqual(["Song 9", "Song 2", "Song 5"]);
    expect(searchLibrary({ tracks, only }, { sort: "title" }, ids).items.map((t) => t.title)).toEqual(["Song 2", "Song 5", "Song 9"]);
    expect([...only]).toEqual(refs);
  });
  it("opening a small collection of a 100k library does not scan 100k tracks", () => {
    const big = Array.from({ length: 100_000 }, (_, i) => ({ ...tracks[0], ref: `r${i}`, title: `T${i}` }) as TrackInfo);
    const only = new Set(["r5", "r99999", "r40000"]);
    searchLibrary({ tracks: big, only }, {}, ids); // builds the ref index once
    const t0 = performance.now();
    const p = searchLibrary({ tracks: big, only }, {}, ids);
    expect(p.items.map((t) => t.title)).toEqual(["T5", "T99999", "T40000"]);
    expect(performance.now() - t0).toBeLessThan(50);
  });
});

describe("R2.3 protocol", () => {
  const good = Array.from({ length: 3 }, (_, i) => `abcdefgh${i}0`);
  it("validates queue.addMany", () => {
    expect(parseCommand({ k: "autodj", a: "queue.addMany", tracks: good, next: true }).ok).toBe(true);
    expect(parseCommand({ k: "autodj", a: "queue.addMany", tracks: [] }).ok).toBe(false);
    expect(parseCommand({ k: "autodj", a: "queue.addMany", tracks: Array.from({ length: MAX_QUEUE_BATCH + 1 }, (_, i) => `abcdefgh${String(i).padStart(2, "0")}`) }).ok).toBe(false);
    expect(parseCommand({ k: "autodj", a: "queue.addMany", tracks: ["../../etc/passwd"] }).ok).toBe(false);
    const dup = parseCommand({ k: "autodj", a: "queue.addMany", tracks: [good[0], good[0], good[1]] });
    expect(dup.ok && dup.value.k === "autodj" && dup.value.tracks).toEqual([good[0], good[1]]);
  });
  it("queue.addMany needs only the queue capability", () => {
    const c = parseCommand({ k: "autodj", a: "queue.addMany", tracks: good });
    expect(c.ok && commandCap(c.value, 2)?.cap).toBe("queue");
  });
  it("collection browsing is a separate capability; Read Only gets none of it", () => {
    const caps = (id: string) => PROFILES.find((p) => p.id === id)!.caps;
    expect(caps("readonly")).not.toContain("collections.browse");
    expect(caps("readonly")).not.toContain("events.view");
    expect(caps("assistant")).toContain("collections.browse");
    expect(caps("assistant")).not.toContain("events.view");
    expect(caps("full")).toEqual(expect.arrayContaining(["collections.browse", "events.view"]));
  });
  it("presentation prefs accept only valid recent collection ids and info modes", () => {
    const p = sanitizePrefs({ ...DEFAULT_PREFS, trackInfo: "detail", recent: ["c:abc123", "pl:xyz", "C:\\Users\\x", "../x", 5, "c:abc123"] } as never);
    expect(p.trackInfo).toBe("detail");
    expect(p.recent).toEqual(["c:abc123", "pl:xyz"]);
    expect(sanitizePrefs({ trackInfo: "weird" } as never).trackInfo).toBe("basic");
  });
});
