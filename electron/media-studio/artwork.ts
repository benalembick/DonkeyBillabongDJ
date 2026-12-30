/**
 * Artwork for downloaded items: one small JPEG per item, taken from the source's own picture, or failing that
 * from the file (a video frame or its embedded cover). Audio downloads also carry it inside the file, so the
 * Music Library shows it too.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { ffmpegRun } from "./convert";
import { guardedBuffer } from "./net";

/** Longest side kept: big enough for a deck, small enough to list hundreds. */
const SCALE = ["-frames:v", "1", "-vf", "scale='min(480,iw)':-2", "-pix_fmt", "yuvj420p", "-q:v", "4", "-f", "image2"];

export const artFile = (dir: string, id: string) => path.join(dir, `${id.replace(/[^A-Za-z0-9_-]/g, "")}.jpg`);

async function scaled(input: string, out: string, before: string[] = [], signal?: AbortSignal): Promise<boolean> {
  try {
    await fs.mkdir(path.dirname(out), { recursive: true });
    await ffmpegRun([input], [...before, ...SCALE], out, signal);
    return (await fs.stat(out)).size > 0;
  } catch {
    await fs.rm(out, { force: true }).catch(() => undefined);
    return false;
  }
}

/** The site's own picture. `fetch` is replaceable for tests. */
export async function artFromUrl(url: string | null, out: string, fetch = guardedBuffer): Promise<boolean> {
  if (!url) return false;
  const tmp = `${out}.src`;
  try {
    const r = await fetch(url.replace(/^http:/, "https:"), 5 * 1024 * 1024, { timeoutMs: 15_000 });
    if (!/^image\/(jpeg|png|webp|gif)/.test(r.contentType)) return false;
    await fs.mkdir(path.dirname(out), { recursive: true });
    await fs.writeFile(tmp, r.data);
    return await scaled(tmp, out);
  } catch {
    return false;
  } finally {
    await fs.rm(tmp, { force: true }).catch(() => undefined);
  }
}

/** A frame a little way into a video (the first is often black), or an audio file's embedded cover. */
export function artFromFile(file: string, kind: "audio" | "video", durationS: number | null, out: string): Promise<boolean> {
  const at = kind === "video" ? Math.min(10, (durationS ?? 0) * 0.1) : 0;
  return scaled(file, out, ["-an", ...(at > 0 ? ["-ss", at.toFixed(2)] : [])]);
}

/** Ogg and Opus hold a cover as a base64 FLAC picture block in their comments. */
function pictureComment(jpeg: Buffer): string {
  const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
  const mime = Buffer.from("image/jpeg");
  return Buffer.concat([u32(3), u32(mime.length), mime, u32(0), u32(0), u32(0), u32(0), u32(0), u32(jpeg.length), jpeg]).toString("base64");
}

/** Changes a conversion so the cover ends up inside the output. Formats that can't hold one are left alone. */
export async function withCover(plan: { args: string[]; ext: string }, art: string, scratch: string): Promise<{ inputs: string[]; args: string[] }> {
  if ([".mp3", ".m4a", ".flac"].includes(plan.ext)) {
    return { inputs: [art], args: [...plan.args.filter((a) => a !== "-vn"), "-map", "1:v:0", "-c:v", "copy", "-disposition:v:0", "attached_pic"] };
  }
  if (plan.ext === ".opus" || plan.ext === ".ogg") {
    // Far too long for a command line, so it goes through a metadata file.
    const meta = path.join(scratch, "cover.ffmeta");
    const value = pictureComment(await fs.readFile(art)).replace(/[=;#\\]/g, "\\$&");
    await fs.writeFile(meta, `;FFMETADATA1\nMETADATA_BLOCK_PICTURE=${value}\n`);
    return { inputs: [meta], args: [...plan.args, "-map_metadata", "1"] };
  }
  return { inputs: [], args: plan.args };
}
