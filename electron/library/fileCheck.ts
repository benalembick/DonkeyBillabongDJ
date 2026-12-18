/**
 * Which library files are gone? Used so the library follows files deleted outside the app.
 *
 *  - deleted: the file is missing but its folder is still there — it was deleted (or moved away).
 *  - offline: the folder itself is missing too — most likely an unplugged drive or a disconnected
 *    network share, so the track is kept (with its cues and analysis) and only marked unavailable.
 *
 * Anything else (permission errors, a file that is temporarily locked…) counts as present: the
 * library never drops a track on a doubtful answer.
 */
import { promises as fs } from "node:fs";
import path from "node:path";

export interface FileCheckResult {
  deleted: string[];
  offline: string[];
}

type Stat = (p: string) => Promise<{ isFile(): boolean; isDirectory(): boolean }>;

export async function checkFiles(refs: unknown, stat: Stat = fs.stat, concurrency = 32): Promise<FileCheckResult> {
  const list = Array.isArray(refs) ? [...new Set(refs.filter((r): r is string => typeof r === "string" && path.isAbsolute(r)))] : [];
  const deleted: string[] = [];
  const offline: string[] = [];
  const folders = new Map<string, Promise<boolean>>();
  const folderExists = (dir: string) => {
    let p = folders.get(dir);
    if (!p) {
      p = stat(dir).then((s) => s.isDirectory(), () => false);
      folders.set(dir, p);
    }
    return p;
  };
  let next = 0;
  const worker = async () => {
    while (next < list.length) {
      const ref = list[next++];
      const err = await stat(ref).then(() => null, (e: NodeJS.ErrnoException) => e);
      if (!err || (err.code !== "ENOENT" && err.code !== "ENOTDIR")) continue;
      (await folderExists(path.dirname(ref)) ? deleted : offline).push(ref);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, list.length) }, worker));
  return { deleted, offline };
}
