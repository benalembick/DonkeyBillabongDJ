import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { rewriteRefs, transferFiles } from "../electron/library/relocate";
import { matchMissing, replaceRefsInText, rootOf, summariseFolders, summariseLocations } from "../src/library/fileLocations";

describe("rewriting file paths", () => {
  const old = "C:\\m\\a.mp3", next = "D:\\home\\a.mp3";
  const make = () => {
    const db = new DatabaseSync(":memory:");
    db.exec(`CREATE TABLE tracks (ref TEXT PRIMARY KEY, rating INTEGER);
      CREATE TABLE playlist_tracks (playlist_id TEXT, position INTEGER, ref TEXT, PRIMARY KEY (playlist_id, position));
      CREATE TABLE collection_tracks (collection_id TEXT, ref TEXT, position INTEGER, PRIMARY KEY (collection_id, ref));
      CREATE TABLE track_preparation (track_id TEXT PRIMARY KEY, data TEXT)`);
    db.prepare("INSERT INTO tracks VALUES (?, 4)").run(old);
    db.prepare("INSERT INTO playlist_tracks VALUES ('p', 0, ?)").run(old);
    db.prepare("INSERT INTO collection_tracks VALUES ('c', ?, 0)").run(old);
    db.prepare("INSERT INTO track_preparation VALUES ('h', ?)").run(JSON.stringify({ refs: [old], title: "a" }));
    return db;
  };
  it("follows the file in the library, playlists, crates and cue records", () => {
    const db = make();
    rewriteRefs(db, new Map([[old, next]]));
    expect(db.prepare("SELECT ref, rating FROM tracks").all()).toEqual([{ ref: next, rating: 4 }]);
    expect((db.prepare("SELECT ref FROM playlist_tracks").get() as { ref: string }).ref).toBe(next);
    expect(JSON.parse((db.prepare("SELECT data FROM track_preparation").get() as { data: string }).data).refs).toEqual([next]);
  });
  it("merges with an entry already added at the new path, keeping the original's rating", () => {
    const db = make();
    db.prepare("INSERT INTO tracks VALUES (?, 0)").run(next);
    db.prepare("INSERT INTO collection_tracks VALUES ('c', ?, 1)").run(next);
    rewriteRefs(db, new Map([[old, next]]));
    expect(db.prepare("SELECT ref, rating FROM tracks").all()).toEqual([{ ref: next, rating: 4 }]);
    expect(db.prepare("SELECT ref FROM collection_tracks").all()).toEqual([{ ref: next }]);
  });
  it("only replaces whole paths", () => {
    expect(replaceRefsInText(JSON.stringify({ [old]: [old, `${old}.bak`] }), new Map([[old, next]]))).toBe(JSON.stringify({ [next]: [next, `${old}.bak`] }));
  });
});

describe("moving files into the home folder", () => {
  let dir = "";
  const at = (...p: string[]) => path.join(dir, ...p);
  const gone = (p: string) => stat(p).then(() => false, () => true);
  beforeEach(async () => { dir = await mkdtemp(path.join(tmpdir(), "dbdj-home-")); await writeFile(at("a.mp3"), "audio"); });
  afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

  it("moves, records the new path, and reuses an identical file already there", async () => {
    let seen = new Map<string, string>();
    await transferFiles([{ from: at("a.mp3"), subfolder: "AC/DC" }], at("home"), "move", (m) => { seen = m; });
    expect(seen.get(at("a.mp3"))).toBe(at("home", "AC_DC", "a.mp3"));
    expect(await gone(at("a.mp3"))).toBe(true);
    await writeFile(at("a.mp3"), "audio");
    const [again] = await transferFiles([{ from: at("a.mp3"), subfolder: "AC/DC" }], at("home"), "copy", null);
    expect(again.to).toBe(at("home", "AC_DC", "a.mp3"));
  });
  it("keeps the original and drops the copy if the database can't be updated", async () => {
    await expect(transferFiles([{ from: at("a.mp3") }], at("home"), "move", () => { throw new Error("locked"); })).rejects.toThrow("locked");
    expect(await readFile(at("a.mp3"), "utf8")).toBe("audio");
    expect(await gone(at("home", "a.mp3"))).toBe(true);
  });
});

describe("finding and summarising files", () => {
  it("matches a renamed file by its contents and a retagged one by its name", async () => {
    const found = [{ path: "D:/x/renamed.mp3", name: "renamed.mp3", size: 10 }, { path: "D:/x/b.mp3", name: "b.mp3", size: 99 }];
    const links = await matchMissing([{ ref: "C:/m/a.mp3", size: 10, contentId: "h" }, { ref: "C:/m/b.mp3", size: 20, contentId: "i" }], found, async () => "h");
    expect(links).toEqual([{ from: "C:/m/a.mp3", to: "D:/x/renamed.mp3", how: "same file" }, { from: "C:/m/b.mp3", to: "D:/x/b.mp3", how: "same name" }]);
  });
  it("rolls folders up into broad locations", () => {
    expect(["C:\\Users\\b\\Music\\Contents\\A", "D:\\DJ\\x\\y", "E:", "/Users/b/Downloads/p", "\\\\nas\\share\\m\\n"].map(rootOf))
      .toEqual(["C:\\Users\\b\\Music", "D:\\DJ", "E:", "/Users/b/Downloads", "\\\\nas\\share\\m"]);
    const rows = summariseLocations(summariseFolders(["C:\\Users\\b\\Music\\a\\1.mp3", "C:\\Users\\b\\Music\\2.mp3", "C:\\Users\\b\\Downloads\\3.mp3"], {}, null));
    expect(rows.map((r) => [r.root, r.tracks, r.folders.length])).toEqual([["C:\\Users\\b\\Music", 2, 2], ["C:\\Users\\b\\Downloads", 1, 1]]);
  });
  it("groups by folder and marks what is already home", () => {
    const rows = summariseFolders(["C:\\Home\\A\\1.mp3", "C:\\Else\\2.mp3", "c:\\else\\3.mp3"], { "C:\\Else\\2.mp3": null }, "c:\\home");
    expect(rows.map((r) => [r.refs.length, r.inHome, r.missing])).toEqual([[2, false, 1], [1, true, 0]]);
  });
});
