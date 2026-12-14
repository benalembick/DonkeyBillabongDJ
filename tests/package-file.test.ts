import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { extractAudio, hashFile, originalName, readPackage, statFiles, writePackage } from "../electron/package/packageFile";

let dir = "";
beforeEach(async () => { dir = await mkdtemp(path.join(tmpdir(), "dbdj-pack-")); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

const bytes = (n: number, seed: number) => Buffer.from(Array.from({ length: n }, (_, i) => (i * 31 + seed) & 255));

describe("package zip", () => {
  it("round-trips documents and audio byte-for-byte, and never overwrites an existing file", async () => {
    const a = path.join(dir, "Song A.mp3"), b = path.join(dir, "Song B.flac");
    await writeFile(a, bytes(3_000_000, 1)); await writeFile(b, bytes(10, 2));
    const pack = path.join(dir, "x.dbdjpack");
    const size = await writePackage(pack, '{"m":1}', '{"d":2}', [{ entry: "audio/0001 - Song A.mp3", src: a }, { entry: "audio/0002 - Song B.flac", src: b }]);
    expect(size).toBeGreaterThan(3_000_000);
    const r = await readPackage(pack);
    expect(r).toMatchObject({ manifest: '{"m":1}', data: '{"d":2}', size });
    const out = path.join(dir, "out");
    const got = await extractAudio(pack, out, ["audio/0001 - Song A.mp3", "audio/0002 - Song B.flac"]);
    expect(got.map((g) => path.basename(g.file))).toEqual(["Song A.mp3", "Song B.flac"]);
    expect(Buffer.compare(await readFile(got[0].file), await readFile(a))).toBe(0);
    expect(Buffer.compare(await readFile(got[1].file), await readFile(b))).toBe(0);
    const again = await extractAudio(pack, out, ["audio/0001 - Song A.mp3"]);
    expect(path.basename(again[0].file)).toBe("Song A (2).mp3");
    expect((await readdir(out)).sort()).toEqual(["Song A (2).mp3", "Song A.mp3", "Song B.flac"]);
  });

  it("refuses unsafe entries and rolls back what it already copied", async () => {
    const a = path.join(dir, "a.mp3"); await writeFile(a, bytes(100, 3));
    const pack = path.join(dir, "y.dbdjpack");
    await writePackage(pack, "{}", "{}", [{ entry: "audio/0001 - a.mp3", src: a }]);
    const out = path.join(dir, "out2");
    await expect(extractAudio(pack, out, ["audio/0001 - a.mp3", "audio/../../evil.mp3"])).rejects.toThrow(/Unsafe/);
    expect(await readdir(out)).toEqual([]);
    await expect(extractAudio(pack, out, ["audio/0009 - missing.mp3"])).rejects.toThrow(/missing/);
  });

  it("leaves nothing behind when a source file is missing, and rejects non-packages clearly", async () => {
    const pack = path.join(dir, "z.dbdjpack");
    await expect(writePackage(pack, "{}", "{}", [{ entry: "audio/0001 - gone.mp3", src: path.join(dir, "gone.mp3") }])).rejects.toThrow();
    expect(await readdir(dir)).toEqual([]);
    await writeFile(path.join(dir, "notzip.dbdjpack"), "hello");
    await expect(readPackage(path.join(dir, "notzip.dbdjpack"))).rejects.toThrow(/not a readable package/);
  });

  it("stats, hashes and names files", async () => {
    const a = path.join(dir, "h.mp3"); await writeFile(a, "abc");
    expect(await statFiles([a, path.join(dir, "nope")])).toEqual([{ path: a, size: 3 }, { path: path.join(dir, "nope"), size: null }]);
    expect(await hashFile(a)).toBe("sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(await hashFile(path.join(dir, "nope"))).toBeNull();
    expect(originalName("audio/0007 - My - Song.mp3")).toBe("My - Song.mp3");
  });
});
