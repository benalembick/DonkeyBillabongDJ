/**
 * Moving and copying library audio files. The order is always: copy, update the database, then (for a move)
 * remove the original, so a failure part-way never leaves a track pointing at nothing.
 */
import { createHash } from "node:crypto";
import { constants, createReadStream, promises as fs } from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { replaceRefsInText } from "../../src/library/fileLocations";

export type TransferMode = "copy" | "move";
export interface TransferItem { from: string; subfolder?: string }
export interface TransferResult { from: string; to?: string; error?: string; warning?: string }

/** Rewrites every stored reference to the old paths, in every table. Call inside a transaction. */
export function rewriteRefs(db: DatabaseSync, map: ReadonlyMap<string, string>): void {
  if (!map.size) return;
  const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[])
    .map((t) => t.name).filter((name) => name !== "track_waveforms");
  // If the new path was already added as its own entry, the original entry (rating, lists, date added) wins.
  for (const table of ["tracks", "track_intelligence"]) {
    if (!tables.includes(table)) continue;
    const has = db.prepare(`SELECT 1 FROM "${table}" WHERE ref = ?`), drop = db.prepare(`DELETE FROM "${table}" WHERE ref = ?`);
    for (const [from, to] of map) if (has.get(from)) drop.run(to);
  }
  for (const table of tables) {
    const cols = (db.prepare(`PRAGMA table_info("${table}")`).all() as { name: string; type: string }[]).filter((c) => /TEXT/i.test(c.type)).map((c) => c.name);
    if (!cols.length) continue;
    const rows = db.prepare(`SELECT rowid AS _row, ${cols.map((c) => `"${c}"`).join(", ")} FROM "${table}"`).all() as Record<string, unknown>[];
    for (const row of rows) {
      const changed = cols.flatMap((c) => {
        const v = row[c];
        if (typeof v !== "string") return [];
        const next = replaceRefsInText(v, map);
        return next === v ? [] : [[c, next] as const];
      });
      if (!changed.length) continue;
      const r = db.prepare(`UPDATE OR IGNORE "${table}" SET ${changed.map(([c]) => `"${c}" = ?`).join(", ")} WHERE rowid = ?`).run(...changed.map(([, v]) => v), row._row as number);
      // Ignored means the new path is already listed there, so the old row is redundant.
      if (!r.changes) db.prepare(`DELETE FROM "${table}" WHERE rowid = ?`).run(row._row as number);
    }
  }
}

const exists = (p: string) => fs.stat(p).then(() => true, () => false);
const digest = (p: string) => new Promise<string>((resolve, reject) => {
  const h = createHash("sha256");
  createReadStream(p).on("data", (d) => h.update(d)).on("end", () => resolve(h.digest("hex"))).on("error", reject);
});

/** A folder name from free text (an artist), safe on Windows and macOS. */
export const safeFolder = (name: string): string => name.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/^\.+|[. ]+$/g, "").trim().slice(0, 80) || "Unknown Artist";

/** Copies one file into the folder without overwriting. An identical file already there is reused. */
export async function copyInto(from: string, folder: string): Promise<{ to: string; made: boolean }> {
  const source = await fs.stat(from);
  if (!source.isFile()) throw new Error("Not a file");
  await fs.mkdir(folder, { recursive: true });
  const { name, ext } = path.parse(from);
  for (let n = 1; n < 1000; n++) {
    const to = path.join(folder, n === 1 ? `${name}${ext}` : `${name} (${n})${ext}`);
    if (await exists(to)) {
      if ((await fs.stat(to)).size === source.size && (await digest(to)) === (await digest(from))) return { to, made: false };
      continue;
    }
    await fs.copyFile(from, to, constants.COPYFILE_EXCL);
    if ((await fs.stat(to)).size !== source.size) { await fs.unlink(to); throw new Error("The copy was incomplete"); }
    return { to, made: true };
  }
  throw new Error(`Too many files called ${name}${ext}`);
}

/**
 * Brings files into `folder`. `record` (null for files not yet in the library) updates the database with
 * the new paths before any original is removed; if it fails, the new copies are removed again.
 */
export async function transferFiles(items: TransferItem[], folder: string, mode: TransferMode, record: ((map: Map<string, string>) => void) | null): Promise<TransferResult[]> {
  const results: TransferResult[] = [], map = new Map<string, string>(), made: string[] = [];
  for (const item of items) {
    try {
      const { to, made: created } = await copyInto(item.from, item.subfolder ? path.join(folder, safeFolder(item.subfolder)) : folder);
      // Already the same file (a link, or a differently-cased path): leave it where it is.
      const [a, b] = await Promise.all([fs.stat(item.from, { bigint: true }), fs.stat(to, { bigint: true })]);
      if (a.dev === b.dev && a.ino === b.ino) { results.push({ from: item.from, to: item.from }); continue; }
      if (created) made.push(to);
      map.set(item.from, to);
      results.push({ from: item.from, to });
    } catch (e) {
      results.push({ from: item.from, error: e instanceof Error ? e.message : String(e) });
    }
  }
  try {
    record?.(map);
  } catch (e) {
    await Promise.all(made.map((p) => fs.unlink(p).catch(() => undefined)));
    throw e;
  }
  if (mode === "move") {
    for (const r of results) {
      if (!r.to || r.to === r.from) continue;
      await fs.unlink(r.from).catch((e: Error) => { r.warning = `The original is still there: ${e.message}`; });
    }
  }
  return results;
}
