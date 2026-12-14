import { beforeEach, describe, expect, it } from "vitest";
import { AutoDJ } from "../src/autodj/AutoDJ";
import { CommandBus } from "../src/core/commands";
import { DJEngine } from "../src/core/engine/DJEngine";
import type { TrackInfo } from "../src/core/engine/types";
import { EventLog } from "../src/core/log";
import { activeFilterCount, chipActive, EMPTY_FILTERS, inCollection, passesFilters, QUICK_CHIPS, REVIEW_QUEUES, textMatches, toggleChip } from "../src/library/collectionFilters";
import { LibraryStore } from "../src/library/LibraryStore";
import { PlaylistStore } from "../src/library/PlaylistStore";
import { deckLockedByAutoDJ, findPreparationQueue, PREPARATION_QUEUE_NAME, queueEditLocked } from "../src/library/preparationQueue";
import type { TrackIntelligence } from "../src/library/TrackIntelligenceStore";
import { COLUMNS, COLUMNS_KEY, loadColumns, PRESETS } from "../src/ui/library/columns";
import { clampWidth, DEFAULT_PREFS, getLibraryPrefs, normalizePrefs, pushRecent, QUEUE_LIMITS, recordRecent, resetLibraryPrefsCache, setLibraryPrefs, SIDEBAR_LIMITS } from "../src/ui/library/libraryPrefs";
import { FakeAudioEngine } from "./fakes";

class MemoryStorage {
  private data = new Map<string, string>();
  getItem(k: string) { return this.data.get(k) ?? null; }
  setItem(k: string, v: string) { this.data.set(k, v); }
  removeItem(k: string) { this.data.delete(k); }
}
const NOW = Date.UTC(2026, 11, 13);
const DAY = 86_400_000;
const track = (patch: Partial<TrackInfo> = {}): TrackInfo => ({ ref: "r", title: "Song", artist: "Artist", album: "Album", source: "local", ...patch } as TrackInfo);
const intel = (patch: Partial<TrackIntelligence> = {}): TrackIntelligence => ({ ref: "r", genre: null, year: null, energy: null, danceability: null, familiarity: null, singalong: null, contentStatus: "unverified", familySuitability: "unreviewed", trackVersion: null, color: null, notes: "", reviewNotes: "", reviewStatus: "unreviewed", lastReviewed: null, updatedAt: 0, provenance: {}, tagIds: [], ...patch });

describe("library collections and review queues", () => {
  it("applies the same membership rules the sidebar counts use", () => {
    expect(inCollection("all", track(), undefined, NOW)).toBe(true);
    expect(inCollection("recent", track({ addedAt: NOW - 3 * DAY }), undefined, NOW)).toBe(true);
    expect(inCollection("recent", track({ addedAt: NOW - 45 * DAY }), undefined, NOW)).toBe(false);
    expect(inCollection("rated", track({ rating: 3 }), undefined, NOW, 4)).toBe(false);
    expect(inCollection("rated", track({ rating: 4 }), undefined, NOW, 4)).toBe(true);
    expect(inCollection("needs-review", track(), intel({ reviewStatus: "needs-review" }), NOW)).toBe(true);
    expect(inCollection("missing-energy", track(), intel({ energy: null }), NOW)).toBe(true);
    expect(inCollection("missing-energy", track(), intel({ energy: 0 as never }), NOW)).toBe(false);
    expect(inCollection("missing-genre", track({ genre: "Pop" }), undefined, NOW)).toBe(false);
    expect(inCollection("missing-genre", track(), undefined, NOW)).toBe(true);
    expect(inCollection("missing-key", track({ key: null }), undefined, NOW)).toBe(true);
    expect(inCollection("missing-key", track({ key: "Cm" }), undefined, NOW)).toBe(false);
    expect(inCollection("unverified-content", track(), undefined, NOW)).toBe(true);
    expect(inCollection("unverified-content", track(), intel({ contentStatus: "clean" }), NOW)).toBe(false);
    expect(inCollection("unreviewed-family", track(), intel({ familySuitability: "approved" }), NOW)).toBe(false);
    expect(inCollection("recently-reviewed", track(), intel({ lastReviewed: NOW - 5 * DAY }), NOW)).toBe(true);
    expect(inCollection("recently-reviewed", track(), intel({ lastReviewed: NOW - 90 * DAY }), NOW)).toBe(false);
  });
  it("lists every review queue the sidebar offers, each backed by a rule", () => {
    expect(REVIEW_QUEUES.map((q) => q.id)).toEqual(["needs-review", "missing-energy", "missing-genre", "missing-key", "unverified-content", "unreviewed-family", "recently-reviewed"]);
  });
});

describe("toolbar filters", () => {
  it("filters by BPM, energy (user value first), rating, tag, family and content", () => {
    const t = track({ bpm: 124, energy: 3, rating: 4, genre: "House", key: "Am", camelot: "8A" });
    const r = intel({ energy: 8, tagIds: ["tag-peak"], familySuitability: "approved", contentStatus: "clean", genre: "Pop" });
    expect(passesFilters(t, r, { ...EMPTY_FILTERS, minBpm: "120", maxBpm: "128" })).toBe(true);
    expect(passesFilters(t, r, { ...EMPTY_FILTERS, minBpm: "125" })).toBe(false);
    expect(passesFilters(t, r, { ...EMPTY_FILTERS, minEnergy: "7" })).toBe(true); // the user's 8 beats the analysed 3
    expect(passesFilters(t, undefined, { ...EMPTY_FILTERS, minEnergy: "7" })).toBe(false);
    expect(passesFilters(t, r, { ...EMPTY_FILTERS, genre: "pop" })).toBe(true);
    expect(passesFilters(t, r, { ...EMPTY_FILTERS, minRating: "5" })).toBe(false);
    expect(passesFilters(t, r, { ...EMPTY_FILTERS, tag: "tag-peak" })).toBe(true);
    expect(passesFilters(t, r, { ...EMPTY_FILTERS, tag: "tag-other" })).toBe(false);
    expect(passesFilters(t, r, { ...EMPTY_FILTERS, family: "approved", content: "clean" })).toBe(true);
    expect(passesFilters(t, undefined, { ...EMPTY_FILTERS, family: "unreviewed", content: "unverified" })).toBe(true);
    expect(passesFilters(t, r, { ...EMPTY_FILTERS, key: "8a" })).toBe(true);
  });
  it("treats unknown energy as unknown, never zero: any energy bound excludes it", () => {
    expect(passesFilters(track(), undefined, { ...EMPTY_FILTERS, maxEnergy: "5" })).toBe(false);
    expect(passesFilters(track(), undefined, { ...EMPTY_FILTERS, minEnergy: "1" })).toBe(false);
    expect(passesFilters(track(), undefined, EMPTY_FILTERS)).toBe(true);
  });
  it("quick chips toggle their fields and report active state; clear resets everything", () => {
    const warm = QUICK_CHIPS.find((c) => c.id === "warm")!;
    const on = toggleChip(EMPTY_FILTERS, warm);
    expect(on.minEnergy).toBe("4"); expect(on.maxEnergy).toBe("6"); expect(chipActive(on, warm)).toBe(true);
    expect(activeFilterCount(on)).toBe(2);
    expect(toggleChip(on, warm)).toEqual(EMPTY_FILTERS);
    expect(activeFilterCount(EMPTY_FILTERS)).toBe(0);
  });
  it("text search covers title, artist, album, genre and key", () => {
    expect(textMatches(track({ artist: "ABBA" }), "abba")).toBe(true);
    expect(textMatches(track({ genre: "Disco" }), " disco ")).toBe(true);
    expect(textMatches(track(), "nothing like it")).toBe(false);
    expect(textMatches(track(), "")).toBe(true);
  });
});

describe("preparation queue safety", () => {
  it("finds the queue by its reserved name", () => {
    const store = new PlaylistStore(null);
    store.create("Friday");
    expect(findPreparationQueue(store.getState().playlists)).toBeUndefined();
    const q = store.create(PREPARATION_QUEUE_NAME);
    expect(findPreparationQueue(store.getState().playlists)?.id).toBe(q.id);
  });
  it("locks editing only while Auto DJ is running from that same playlist", () => {
    expect(queueEditLocked({ status: "OFF", playlistId: "q" }, "q")).toBe(false);
    expect(queueEditLocked({ status: "ACTIVE", playlistId: "other" }, "q")).toBe(false);
    expect(queueEditLocked({ status: "ACTIVE", playlistId: "q" }, "q")).toBe(true);
    expect(queueEditLocked({ status: "TRANSITIONING", playlistId: "q" }, "q")).toBe(true);
    expect(queueEditLocked({ status: "ACTIVE", playlistId: "q" }, undefined)).toBe(false);
  });
  it("keeps decks A/B for Auto DJ while it is on, and C/D always free", () => {
    expect(deckLockedByAutoDJ({ status: "OFF" }, 0)).toBe(false);
    expect(deckLockedByAutoDJ({ status: "PAUSED" }, 1)).toBe(true);
    expect(deckLockedByAutoDJ({ status: "ACTIVE" }, 2)).toBe(false);
  });
  it("staging, reordering and clearing the queue never touches a running Auto DJ", async () => {
    const bus = new CommandBus(), audio = new FakeAudioEngine(), library = new LibraryStore(), playlists = new PlaylistStore(null);
    library.addFiles(["a", "b", "c", "d", "e"].map((ref) => ({ ref, name: ref + ".wav" })));
    const engine = new DJEngine({ bus, audio, log: new EventLog(), browser: library, loadBytes: async () => new ArrayBuffer(180) });
    const auto = new AutoDJ({ engine, bus, audio, library, playlists, analysis: { get: () => null } });
    const live = playlists.create("Live Set", ["a", "b", "c"]);
    await auto.start(live.id);
    const before = JSON.stringify({ ...auto.getState(), message: "" });
    const decksBefore = engine.getState().decks.map((d) => [d.track?.ref, d.playing]);
    const q = playlists.create(PREPARATION_QUEUE_NAME);
    playlists.addTracks(q.id, ["d", "e", "a"]);
    playlists.move(q.id, 0, 3);
    playlists.removeAt(q.id, [1]);
    playlists.removeAt(q.id, [0, 1]);
    expect(JSON.stringify({ ...auto.getState(), message: "" })).toBe(before);
    expect(engine.getState().decks.map((d) => [d.track?.ref, d.playing])).toEqual(decksBefore);
    expect(playlists.get(live.id)?.refs).toEqual(["a", "b", "c"]);
    expect(queueEditLocked(auto.getState(), q.id)).toBe(false);
  });
});

describe("column configuration", () => {
  beforeEach(() => undefined);
  it("migrates the v1 positional column choice to named columns and keeps v2", () => {
    const v1 = new MemoryStorage(); v1.setItem("dbdj.library.columns.v1", JSON.stringify([1, 2, 5, 6, 8, 15]));
    expect([...loadColumns(v1)]).toEqual(["title", "artist", "bpm", "key", "energy", "load"]);
    const v2 = new MemoryStorage(); v2.setItem(COLUMNS_KEY, JSON.stringify(["title", "tags", "bogus"]));
    expect([...loadColumns(v2)]).toEqual(["title", "tags"]);
  });
  it("falls back to the DJ prep preset when nothing valid is stored", () => {
    expect([...loadColumns(new MemoryStorage())]).toEqual(PRESETS[0].cols);
    expect([...loadColumns(null)]).toEqual(PRESETS[0].cols);
    const bad = new MemoryStorage(); bad.setItem(COLUMNS_KEY, "{not json");
    expect([...loadColumns(bad)]).toEqual(PRESETS[0].cols);
  });
  it("offers presets that only use known columns, and a Tags column", () => {
    const known = new Set(COLUMNS.map((c) => c.id));
    for (const p of PRESETS) for (const c of p.cols) expect(known.has(c)).toBe(true);
    expect(known.has("tags")).toBe(true);
  });
});

describe("persisted library layout", () => {
  beforeEach(() => { Object.defineProperty(globalThis, "localStorage", { value: new MemoryStorage(), configurable: true }); resetLibraryPrefsCache(); });
  it("starts from defaults and remembers panel sizes, collapse state, section and last selections", () => {
    expect(getLibraryPrefs()).toEqual(DEFAULT_PREFS);
    setLibraryPrefs({ sidebarWidth: 300, sidebarCollapsed: true, queueWidth: 340, queueCollapsed: false, section: "crates", crateId: "crt_x" });
    resetLibraryPrefsCache(); // as after a restart: read from storage again
    expect(getLibraryPrefs()).toMatchObject({ sidebarWidth: 300, sidebarCollapsed: true, queueWidth: 340, queueCollapsed: false, section: "crates", crateId: "crt_x" });
  });
  it("clamps widths and rejects damaged data", () => {
    expect(clampWidth(5, SIDEBAR_LIMITS)).toBe(SIDEBAR_LIMITS.min);
    expect(clampWidth(9999, QUEUE_LIMITS)).toBe(QUEUE_LIMITS.max);
    expect(clampWidth("wide", SIDEBAR_LIMITS)).toBe(SIDEBAR_LIMITS.default);
    const n = normalizePrefs({ section: "smart-crates", collection: "nope", sidebarWidth: -4, recents: [{ kind: "crate" }, { kind: "playlist", id: "p" }, 7] });
    expect(n.section).toBe("collection"); expect(n.collection).toBe("all"); expect(n.sidebarWidth).toBe(SIDEBAR_LIMITS.min);
    expect(n.recents).toEqual([{ kind: "playlist", id: "p" }]);
    expect(normalizePrefs(null)).toEqual(DEFAULT_PREFS);
  });
  it("keeps recents most-recent-first without duplicates, capped", () => {
    let list = pushRecent([], { kind: "crate", id: "a" });
    list = pushRecent(list, { kind: "playlist", id: "a" }); // same id, different kind: kept
    list = pushRecent(list, { kind: "crate", id: "a" });
    expect(list).toEqual([{ kind: "crate", id: "a" }, { kind: "playlist", id: "a" }]);
    for (let i = 0; i < 20; i++) list = pushRecent(list, { kind: "crate", id: `c${i}` });
    expect(list).toHaveLength(8);
    recordRecent({ kind: "crate", id: "zzz" });
    expect(getLibraryPrefs().recents[0]).toEqual({ kind: "crate", id: "zzz" });
  });
  it("carries over the earlier last-crate and sidebar choices on first run", () => {
    localStorage.setItem("dbdj.ui.lastCrate", "crt_old"); localStorage.setItem("dbdj.ui.libraryNavCollapsed", "1");
    resetLibraryPrefsCache();
    expect(getLibraryPrefs()).toMatchObject({ crateId: "crt_old", sidebarCollapsed: true });
  });
});
