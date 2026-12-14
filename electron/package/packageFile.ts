/**
 * ZIP reading/writing for portable packages. Audio is streamed (never held whole in memory) and stored without
 * re-compression; the JSON documents are deflated. Reading uses the zip's central directory, so any entry can be
 * pulled out on its own and a damaged archive fails with a clear message instead of half-importing.
 */
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { promises as fs } from "node:fs";
import { once } from "node:events";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { Zip, ZipDeflate, ZipPassThrough } from "fflate";
import unzipper from "unzipper";

export interface PackFile { entry: string; src: string }
export type Progress = (p: { phase: string; done: number; total: number; name: string }) => void;

export async function statFiles(paths: string[]): Promise<{ path: string; size: number | null }[]> {
  return Promise.all(paths.map(async (p) => { try { const s = await fs.stat(p); return { path: p, size: s.isFile() ? s.size : null }; } catch { return { path: p, size: null }; } }));
}

/** `sha256:<hex>` of the whole file — the same id the preparation database uses to recognise audio content. */
export async function hashFile(p: string): Promise<string | null> {
  try {
    const h = createHash("sha256");
    for await (const chunk of createReadStream(p)) h.update(chunk as Buffer);
    return `sha256:${h.digest("hex")}`;
  } catch { return null; }
}

/** Writes `dest` atomically (`dest.part` then rename); returns the archive size. Throws on any read/write error and removes the partial file. */
export async function writePackage(dest: string, manifest: string, data: string, files: PackFile[], progress?: Progress): Promise<number> {
  const part = `${dest}.part`, out = createWriteStream(part);
  let needDrain = false, failure: Error | null = null, closed = false;
  const finished = new Promise<void>((res, rej) => { out.on("finish", res); out.on("error", rej); });
  // When packing fails early nothing awaits `finished`; a late stream error must not surface as an unhandled rejection.
  finished.catch(() => undefined);
  const zip = new Zip((err, chunk, final) => {
    if (closed) return; // the archive was abandoned (error path): never write to the destroyed stream
    if (err) { failure = err; return; }
    if (!out.write(chunk)) needDrain = true;
    if (final) out.end();
  });
  const drain = async () => { if (failure) throw failure; if (needDrain) { needDrain = false; await once(out, "drain"); } };
  try {
    for (const [name, text] of [["manifest.json", manifest], ["data.json", data]] as const) {
      const f = new ZipDeflate(name, { level: 6 }); zip.add(f); f.push(new TextEncoder().encode(text), true); await drain();
    }
    let done = 0;
    for (const file of files) {
      progress?.({ phase: "Packing", done, total: files.length, name: path.basename(file.src) });
      const entry = new ZipPassThrough(file.entry); zip.add(entry);
      for await (const chunk of createReadStream(file.src, { highWaterMark: 1 << 20 })) { entry.push(chunk as Buffer, false); await drain(); }
      entry.push(new Uint8Array(0), true); await drain(); done++;
    }
    progress?.({ phase: "Packing", done: files.length, total: files.length, name: "" });
    zip.end(); await finished;
    if (failure) throw failure;
    await fs.rename(part, dest);
    return (await fs.stat(dest)).size;
  } catch (e) {
    closed = true; out.destroy(); await fs.rm(part, { force: true }).catch(() => undefined);
    throw e;
  }
}

export async function readPackage(file: string): Promise<{ manifest: string; data: string; size: number }> {
  let dir;
  try { dir = await unzipper.Open.file(file); } catch { throw new Error("This file is not a readable package (it is not a valid zip archive)."); }
  const read = async (name: string) => {
    const entry = dir.files.find((f: { path: string }) => f.path === name);
    if (!entry) throw new Error(`This is not a Donkey Billabong DJ package (${name} is missing).`);
    return (await entry.buffer()).toString("utf8") as string;
  };
  return { manifest: await read("manifest.json"), data: await read("data.json"), size: (await fs.stat(file)).size };
}

const exists = (p: string) => fs.access(p).then(() => true, () => false);
/** `name (2).ext` style — an import never overwrites a file that is already there. */
async function freeName(dir: string, name: string): Promise<string> {
  const ext = path.extname(name), stem = name.slice(0, name.length - ext.length);
  for (let n = 1; ; n++) { const candidate = path.join(dir, n === 1 ? name : `${stem} (${n})${ext}`); if (!(await exists(candidate))) return candidate; }
}
/** Original file name from an entry like `audio/0007 - Song.mp3`. */
export const originalName = (entry: string) => path.posix.basename(entry).replace(/^\d{4} - /, "") || "track";

/** Extracts only the requested `audio/…` entries into `destDir`. Returns where each one landed. */
export async function extractAudio(file: string, destDir: string, entries: string[], progress?: Progress): Promise<{ entry: string; file: string }[]> {
  const dir = await unzipper.Open.file(file);
  await fs.mkdir(destDir, { recursive: true });
  const written: { entry: string; file: string }[] = [];
  try {
    for (const [i, name] of entries.entries()) {
      // Only audio entries from the package's own audio/ folder; no path can climb out of the destination.
      if (!/^audio\/[^/\\]+$/.test(name) || name.includes("..")) throw new Error(`Unsafe entry in package: ${name}`);
      const entry = dir.files.find((f: { path: string }) => f.path === name);
      if (!entry) throw new Error(`The package is missing ${name}.`);
      progress?.({ phase: "Copying music", done: i, total: entries.length, name: originalName(name) });
      const target = await freeName(destDir, originalName(name)), tmp = `${target}.part`;
      await pipeline(entry.stream(), createWriteStream(tmp));
      await fs.rename(tmp, target);
      written.push({ entry: name, file: target });
    }
  } catch (e) {
    // Roll back this run's files so a failed import leaves nothing half-copied behind.
    await Promise.all(written.map((w) => fs.rm(w.file, { force: true }))); throw e;
  }
  progress?.({ phase: "Copying music", done: entries.length, total: entries.length, name: "" });
  return written;
}
