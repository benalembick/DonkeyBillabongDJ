import { describe, expect, it } from "vitest";
import { searchLibrary, toRemoteTrack } from "../src/remote/librarySearch";
import { TrackIdIndex } from "../src/remote/trackIds";
import { diffState } from "../src/remote/snapshot";
import type { TrackInfo } from "../src/core/engine/types";
import type { RemoteState } from "../src/remote/protocol";

const mk = (n: number): TrackInfo[] => Array.from({ length: n }, (_, i) => ({
  ref: `/Users/ben/Music/Album ${i % 500}/Track ${i}.mp3`, title: `Track ${i}`, artist: `Artist ${i % 997}`, album: `Album ${i % 500}`, source: "local" as const,
  bpm: 80 + (i % 90), key: "8A", camelot: `${1 + (i % 12)}${i % 2 ? "A" : "B"}`, genre: ["House", "Disco", "Pop", "Techno"][i % 4], year: 1980 + (i % 45), addedAt: i, durationMs: 200_000, energy: 1 + (i % 10),
}));

describe("remote library search", () => {
  const ids = new TrackIdIndex(42);
  const tracks = mk(100_000);
  it("handles 100,000 tracks: paginated, bounded, fast", () => {
    searchLibrary({ tracks }, { q: "warmup" }, ids); // builds + caches the haystack
    const t0 = performance.now();
    const page = searchLibrary({ tracks }, { q: "track 99", bpmMin: 100, bpmMax: 120, limit: 30 }, ids);
    const ms = performance.now() - t0;
    expect(page.items.length).toBeLessThanOrEqual(30);
    expect(page.total).toBeGreaterThan(0);
    expect(ms).toBeLessThan(250);
    const all = searchLibrary({ tracks }, { limit: 500, offset: 99_990 }, ids);
    expect(all.items).toHaveLength(10); expect(all.nextOffset).toBeNull();
  });
  it("filters by artist, genre, key, year and energy; sorts", () => {
    const p = searchLibrary({ tracks }, { genre: "disco", yearMin: 2000, energyMin: 9, sort: "bpm", dir: "desc", limit: 5 }, ids);
    expect(p.items.length).toBe(5);
    expect(p.items.every((t) => t.genre === "Disco" && (t.year ?? 0) >= 2000 && (t.energy ?? 0) >= 9)).toBe(true);
    expect(p.items[0].bpm! >= p.items[4].bpm!).toBe(true);
  });
  it("a cancelled scan stops early", () => {
    let n = 0;
    const p = searchLibrary({ tracks }, { q: "zzzz-no-match" }, ids, undefined, () => ++n > 1);
    expect(p.total).toBe(0);
    expect(n).toBeLessThan(10);
  });
  it("restricts to a collection while keeping its order", () => {
    const only = new Set([tracks[5].ref, tracks[2].ref, tracks[9].ref]);
    const p = searchLibrary({ tracks, only }, {}, ids);
    expect(p.items.map((t) => t.title)).toEqual(["Track 5", "Track 2", "Track 9"]);
  });
  it("never leaks the ref / path and ids are stable, opaque and collision-free", () => {
    const t = toRemoteTrack(tracks[10], ids);
    expect(JSON.stringify(t)).not.toMatch(/Users|Music|\.mp3/);
    expect(ids.idFor(tracks[10].ref)).toBe(t.id);
    expect(ids.refFor(t.id)).toBe(tracks[10].ref);
    const seen = new Set(tracks.slice(0, 20_000).map((x) => ids.idFor(x.ref)));
    expect(seen.size).toBe(20_000);
    expect(new TrackIdIndex(1).idFor("a")).not.toBe(new TrackIdIndex(2).idFor("a"));
  });
});

describe("state diffing", () => {
  const base = { decks: [], mixer: { channels: [], crossfader: 0.5, master: 0.8, headMix: 0, headLevel: 0 }, autodj: { status: "OFF" }, meta: {} } as unknown as RemoteState;
  it("sends only the changed sections", () => {
    expect(diffState(base, base)).toBeNull();
    const next = { ...base, mixer: { ...base.mixer, crossfader: 0.1 } };
    expect(Object.keys(diffState(base, next)!)).toEqual(["mixer"]);
    expect(diffState(null, base)).toBe(base);
  });
});
