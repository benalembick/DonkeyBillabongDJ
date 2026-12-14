import { describe, expect, it } from "vitest";
import type { TrackInfo } from "../src/core/engine/types";
import { LibraryStore } from "../src/library/LibraryStore";
import { CollectionStore } from "../src/library/CollectionStore";
import { findDuplicateGroups, normaliseName } from "../src/library/duplicates";

const t = (ref: string, title: string, artist: string, extra: Partial<TrackInfo> = {}): TrackInfo => ({ ref, title, artist, album: "", source: "local", bpm: null, key: null, ...extra });

describe("findDuplicateGroups", () => {
  it("groups the same artist and title regardless of case, accents and feat. credits", () => {
    const g = findDuplicateGroups([t("a.mp3", "Déjà Vu", "Beyoncé feat. Jay-Z"), t("b.mp3", "deja vu", "BEYONCE"), t("c.mp3", "Other", "X")]);
    expect(g).toHaveLength(1);
    expect(g[0].tracks.map((x) => x.ref).sort()).toEqual(["a.mp3", "b.mp3"]);
  });
  it("keeps different mixes and clearly different lengths apart", () => {
    expect(findDuplicateGroups([t("a", "Song (Extended Mix)", "A"), t("b", "Song", "A")])).toHaveLength(0);
    expect(findDuplicateGroups([t("a", "Song", "A", { durationMs: 180000 }), t("b", "Song", "A", { durationMs: 300000 })])).toHaveLength(0);
    expect(findDuplicateGroups([t("a", "Song", "A", { durationMs: 180000 }), t("b", "Song", "A", { durationMs: 181500 })])).toHaveLength(1);
  });
  it("suggests the highest rated, most complete copy first", () => {
    const g = findDuplicateGroups([t("a", "S", "A"), t("b", "S", "A", { rating: 4 }), t("c", "S", "A", { rating: 4, bpm: 120, tagsRead: true })]);
    expect(g[0].tracks.map((x) => x.ref)).toEqual(["c", "b", "a"]);
  });
  it("ignores empty titles and non-local tracks", () => {
    expect(findDuplicateGroups([t("a", "", "A"), t("b", "", "A"), t("c", "S", "A", { source: "spotify" as never }), t("d", "S", "A", { source: "spotify" as never })])).toHaveLength(0);
  });
  it("normalises names", () => { expect(normaliseName("  Rock & Roll!! ")).toBe("rock and roll"); });
});

describe("removing a duplicate", () => {
  it("LibraryStore.removeTracks drops only the named tracks", () => {
    const lib = new LibraryStore(); lib.hydrate([t("a", "1", "x"), t("b", "2", "x")]);
    lib.removeTracks(["a"]);
    expect(lib.getState().tracks.map((x) => x.ref)).toEqual(["b"]);
  });
  it("CollectionStore.replaceTrack swaps in place, or just drops when the keeper is already there", () => {
    const c = new CollectionStore(null as never, () => undefined);
    const one = c.createCrate("One", ["x", "dup", "y"]), two = c.createCrate("Two", ["dup", "keep"]);
    expect(c.replaceTrack("dup", "keep")).toBe(2);
    expect(c.get(one.id)!.refs).toEqual(["x", "keep", "y"]);
    expect(c.get(two.id)!.refs).toEqual(["keep"]);
  });
});
