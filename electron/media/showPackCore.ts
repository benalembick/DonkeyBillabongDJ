/** Show-package file handling with no Electron imports (dependencies injected), so it is unit-testable. */
import { promises as fs, createWriteStream } from "node:fs";
import { createHash } from "node:crypto";
import { pipeline } from "node:stream/promises";
import path from "node:path";
import unzipper from "unzipper";
import { writePackage, hashFile } from "../package/packageFile";
import { SHOWPACK_MAX_JSON, SHOWPACK_MAX_MEDIA_BYTES, buildManifest, entryNameOk, parseData, parseManifest } from "../../src/unified/showPackage";
import { ASSET_ID_RE } from "../../src/vdj/layers/mediaTypes";

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
export interface AssetFileInfo { path: string; ext: string; name: string; kind: "image" | "video"; size: number }
export interface PackDeps {
  assetFileInfo(id: string): AssetFileInfo | null;
  importPaths(paths: string[], o: { managed: boolean; collection: string | null }): Promise<{ added: { id: string }[]; duplicates: { id: string }[]; rejected: { name: string; reason: string }[] }>;
}
export interface ExportRequest { name: string; data: string; assetIds: string[] }
export interface ExportResult { ok: boolean; path?: string; bytes?: number; embedded: number; missing: string[]; error?: string }
export interface ImportResultPack { ok: boolean; data?: string; idMap?: Record<string, string>; added: number; reused: number; missingMedia: string[]; rejected: { name: string; reason: string }[]; error?: string }

export async function exportShowPackage(dest: string, req: ExportRequest, deps: PackDeps): Promise<ExportResult> {
  if (typeof req.data !== "string" || req.data.length > SHOWPACK_MAX_JSON) return { ok: false, embedded: 0, missing: [], error: "The show data is too large to package." };
  const ids = [...new Set((Array.isArray(req.assetIds) ? req.assetIds : []).filter((x): x is string => typeof x === "string" && ASSET_ID_RE.test(x)))];
  const files: { entry: string; src: string }[] = []; const media = []; const missing: string[] = []; let total = 0;
  for (const id of ids) {
    const info = deps.assetFileInfo(id);
    if (!info) { missing.push(id); continue; }
    const hash = (await hashFile(info.path).catch(() => null))?.replace(/^sha256:/, "") ?? null;
    if (!hash) { missing.push(id); continue; }
    total += info.size; if (total > SHOWPACK_MAX_MEDIA_BYTES) return { ok: false, embedded: 0, missing, error: "The media is larger than the package limit." };
    media.push({ id, ext: info.ext, name: info.name, kind: info.kind, size: info.size, sha256: hash });
    files.push({ entry: `media/${id}${info.ext}`, src: info.path });
  }
  const manifest = buildManifest(sha256(req.data), media);
  const bytes = await writePackage(dest, JSON.stringify(manifest), req.data, files);
  return { ok: true, path: dest, bytes, embedded: files.length, missing };
}

export async function importShowPackage(file: string, tmpRoot: string, deps: PackDeps, managed = true): Promise<ImportResultPack> {
  const none = (error: string): ImportResultPack => ({ ok: false, added: 0, reused: 0, missingMedia: [], rejected: [], error });
  let dir; try { dir = await unzipper.Open.file(file); } catch { return none("This file is not a readable package."); }
  const find = (n: string) => dir.files.find((f: { path: string }) => f.path === n);
  if (dir.files.length > 1000) return none("The package has too many entries.");
  // Only the three kinds of entry we know; anything else (traversal, absolute, nested) rejects the whole package.
  for (const f of dir.files as unknown as { path: string; type?: string }[]) {
    if (f.type === "Directory") continue;
    if (f.path !== "manifest.json" && f.path !== "data.json" && !entryNameOk(f.path)) return none(`The package contains an unsafe entry (${String(f.path).slice(0, 60)}) and was not imported.`);
  }
  const mEntry = find("manifest.json"), dEntry = find("data.json");
  if (!mEntry || !dEntry) return none("This is not a Unified show package (manifest or data is missing).");
  const m = parseManifest((await mEntry.buffer()).toString("utf8")); if (!m.ok) return none(m.error);
  const dataText = (await dEntry.buffer()).toString("utf8");
  if (sha256(dataText) !== m.manifest.dataSha256) return none("The package data failed its checksum and was not imported.");
  const pd = parseData(dataText); if (!pd.ok) return none(pd.error);

  const work = path.join(tmpRoot, `usc-import-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`);
  await fs.mkdir(work, { recursive: true });
  const idMap: Record<string, string> = {}; const rejected: { name: string; reason: string }[] = []; const missingMedia: string[] = []; let added = 0, reused = 0;
  try {
    for (const item of m.manifest.media) {
      const entry = find(item.entry);
      if (!entry) { missingMedia.push(item.id); continue; }
      const sub = path.join(work, item.id); await fs.mkdir(sub, { recursive: true });
      const ext = path.extname(item.entry); const target = path.join(sub, `${item.name.replace(/[^\w .-]/g, "_").slice(0, 60) || "media"}${ext}`);
      if (path.dirname(path.resolve(target)) !== path.resolve(sub)) { rejected.push({ name: item.name, reason: "Unsafe name" }); continue; }
      await pipeline(entry.stream(), createWriteStream(target));
      const got = (await hashFile(target).catch(() => null))?.replace(/^sha256:/, "") ?? null;
      if (got !== item.sha256) { rejected.push({ name: item.name, reason: "Failed its checksum" }); continue; }
      const r = await deps.importPaths([target], { managed, collection: null });
      const a = r.added[0] ?? r.duplicates[0];
      if (a) { idMap[item.id] = a.id; if (r.added[0]) added++; else reused++; } else rejected.push(...r.rejected);
    }
  } finally { await fs.rm(work, { recursive: true, force: true }).catch(() => undefined); }
  return { ok: true, data: dataText, idMap, added, reused, missingMedia, rejected };
}

