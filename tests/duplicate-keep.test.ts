import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { moveToDelete } from "../electron/library/toDelete";
import type { TrackInfo } from "../src/core/engine/types";
import { rankCopies, type CopyFacts } from "../src/library/duplicateRating";

const track = (ref: string, extra: Partial<TrackInfo> = {}): TrackInfo => ({ ref, title: "Down Under", artist: "Men At Work", album: "", source: "local", durationMs: 224_000, ...extra }) as TrackInfo;
const none: CopyFacts = { crates: 0, playlists: 0, ownCues: 0, handGrid: false, fileSize: null };

describe("which duplicate to keep", () => {
  it("prefers the copy in your crates over an otherwise equal one", () => {
    const ranked = rankCopies([track("/m/Down Under.mp3"), track("/n/Down Under.mp3")], (t) => ({ ...none, crates: t.ref.startsWith("/n") ? 1 : 0 }));
    expect(ranked[0].track.ref).toBe("/n/Down Under.mp3");
    expect(ranked[0].rating.good).toContain("in 1 crate");
  });
  it("prefers better sound, fuller tags and a clean file name", () => {
    const poor = track("/m/Down_Under (Official Video) (1).mp3");
    const good = track("/m/Men At Work - Down Under.mp3", { album: "Cargo", genre: "Rock", year: 1981 });
    const ranked = rankCopies([poor, good], (t) => ({ ...none, fileSize: t === good ? 9_000_000 : 3_500_000 }));
    expect(ranked[0].track).toBe(good);
    expect(ranked[1].rating.bad).toEqual(expect.arrayContaining(["file name looks like a copy", "clutter in file name"]));
  });
});

describe("moving a rejected copy", () => {
  let dir = "";
  const at = (...p: string[]) => path.join(dir, ...p);
  beforeEach(async () => { dir = await mkdtemp(path.join(tmpdir(), "dbdj-dup-")); await writeFile(at("keep.mp3"), "keep"); await writeFile(at("song.mp3"), "one"); });
  afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

  it("moves it into the folder without overwriting a file of the same name", async () => {
    await moveToDelete(at("song.mp3"), at("keep.mp3"), at("ToDelete"));
    await writeFile(at("song.mp3"), "two");
    const second = await moveToDelete(at("song.mp3"), at("keep.mp3"), at("ToDelete"));
    expect(second).toEqual({ ok: true, path: at("ToDelete", "song (2).mp3") });
    expect(await readFile(at("ToDelete", "song.mp3"), "utf8")).toBe("one");
  });
  it("leaves the file alone when the kept copy is missing or is the same file", async () => {
    expect((await moveToDelete(at("song.mp3"), at("gone.mp3"), at("ToDelete"))).ok).toBe(false);
    expect((await moveToDelete(at("song.mp3"), at("song.mp3"), at("ToDelete"))).ok).toBe(false);
    expect(await readFile(at("song.mp3"), "utf8")).toBe("one");
  });
});
