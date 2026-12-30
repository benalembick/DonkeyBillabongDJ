/** Library file check: deleted vs offline vs present, on a real temp folder. */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkFiles } from "../electron/library/fileCheck";

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "dbdj-filecheck-"));
});
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

describe("checkFiles", () => {
  it("separates deleted files (folder still there) from offline ones (folder gone)", async () => {
    const kept = path.join(dir, "kept.mp3");
    const deleted = path.join(dir, "deleted.m4a");
    const offline = path.join(dir, "unplugged-drive", "Music", "set.flac");
    await fs.writeFile(kept, "x");
    expect(await checkFiles([kept, deleted, offline])).toEqual({ deleted: [deleted], offline: [offline] });
  });
  it("ignores anything that isn't an absolute path, and duplicates", async () => {
    const deleted = path.join(dir, "gone.mp3");
    expect(await checkFiles([deleted, deleted, "relative.mp3", 42, null, "blob:abc"])).toEqual({ deleted: [deleted], offline: [] });
    expect(await checkFiles("not a list")).toEqual({ deleted: [], offline: [] });
  });
  it("never drops a track on a doubtful answer (permission errors count as present)", async () => {
    const denied = Object.assign(new Error("EACCES"), { code: "EACCES" });
    const r = await checkFiles([path.join(dir, "locked.mp3")], async () => { throw denied; });
    expect(r).toEqual({ deleted: [], offline: [] });
  });
  it("checks many files with bounded concurrency", async () => {
    let active = 0, peak = 0;
    const stat = async (p: string) => {
      active++; peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 1));
      active--;
      if (p.endsWith(".mp3")) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
      return { isFile: () => false, isDirectory: () => true };
    };
    const refs = Array.from({ length: 200 }, (_, i) => path.join(dir, `t${i}.mp3`));
    const r = await checkFiles(refs, stat, 8);
    expect(r.deleted.length).toBe(200);
    expect(peak).toBeLessThanOrEqual(9); // 8 workers (+ the shared folder lookup)
  });
});
