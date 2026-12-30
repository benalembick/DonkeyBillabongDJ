/** Where the library's files live: folder summaries, moving references, and finding files that have moved. Pure. */

const parts = (p: string) => p.split(/[\\/]/);
export const baseName = (p: string): string => parts(p).pop() || p;
export const folderOf = (p: string): string => p.slice(0, Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\")));
/** Comparable form of a path (Windows paths are case-insensitive; macOS ones usually are too). */
export const pathKey = (p: string): string => p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
export const isInside = (file: string, folder: string): boolean => pathKey(file).startsWith(`${pathKey(folder)}/`);

export interface FolderSummary { folder: string; refs: string[]; bytes: number; missing: number; inHome: boolean }

/** One row per folder that holds library files, biggest first. */
export function summariseFolders(refs: string[], sizes: Record<string, number | null>, home: string | null): FolderSummary[] {
  const by = new Map<string, FolderSummary>();
  for (const ref of refs) {
    const folder = folderOf(ref);
    let row = by.get(pathKey(folder));
    if (!row) by.set(pathKey(folder), (row = { folder, refs: [], bytes: 0, missing: 0, inHome: !!home && isInside(ref, home) }));
    row.refs.push(ref);
    if (sizes[ref] === null) row.missing++;
    else row.bytes += sizes[ref] ?? 0;
  }
  return [...by.values()].sort((a, b) => b.refs.length - a.refs.length || a.folder.localeCompare(b.folder));
}

/**
 * The broad place a folder belongs to: the first folder inside a user's profile (Music, Downloads, …),
 * otherwise the first folder on the drive or network share.
 */
export function rootOf(folder: string): string {
  const m = /^([A-Za-z]:[\\/]Users[\\/][^\\/]+|\/(?:Users|home)\/[^/]+|\\\\[^\\]+\\[^\\]+|\/Volumes\/[^/]+|[A-Za-z]:)([\\/][^\\/]+)?/.exec(folder);
  return m ? m[0] : folder;
}

export interface LocationSummary { root: string; folders: FolderSummary[]; tracks: number; bytes: number; missing: number }

/** Folder rows rolled up into their broad locations, biggest first. */
export function summariseLocations(folders: FolderSummary[]): LocationSummary[] {
  const by = new Map<string, LocationSummary>();
  for (const f of folders) {
    const root = rootOf(f.folder);
    let row = by.get(pathKey(root));
    if (!row) by.set(pathKey(root), (row = { root, folders: [], tracks: 0, bytes: 0, missing: 0 }));
    row.folders.push(f);
    row.tracks += f.refs.length; row.bytes += f.bytes; row.missing += f.missing;
  }
  return [...by.values()].sort((a, b) => b.tracks - a.tracks || a.root.localeCompare(b.root));
}

export interface MissingFile { ref: string; size: number | null; contentId: string | null }
export interface FoundFile { path: string; name: string; size: number }
export interface Relink { from: string; to: string; how: "same file" | "same name" }

/**
 * Pairs missing tracks with files found elsewhere. A file with identical contents wins, even if renamed;
 * otherwise a single file of the same name is offered (it may have had its tags edited).
 */
export async function matchMissing(missing: MissingFile[], found: FoundFile[], contentIdOf: (path: string) => Promise<string | null>): Promise<Relink[]> {
  const out: Relink[] = [], used = new Set<string>(), ids = new Map<string, string | null>();
  const idOf = async (p: string) => { if (!ids.has(p)) ids.set(p, await contentIdOf(p).catch(() => null)); return ids.get(p)!; };
  for (const m of missing) {
    const name = baseName(m.ref).toLowerCase();
    const free = found.filter((f) => !used.has(f.path));
    const named = free.filter((f) => f.name.toLowerCase() === name);
    let hit: FoundFile | undefined, how: Relink["how"] = "same file";
    if (m.size !== null) {
      const sized = free.filter((f) => f.size === m.size).sort((a, b) => Number(b.name.toLowerCase() === name) - Number(a.name.toLowerCase() === name));
      for (const f of sized) if (!m.contentId || (await idOf(f.path)) === m.contentId) { hit = f; break; }
    }
    if (!hit && named.length === 1) { hit = named[0]; how = "same name"; }
    if (hit) { used.add(hit.path); out.push({ from: m.ref, to: hit.path, how }); }
  }
  return out;
}

/** Replaces exact old paths anywhere inside a stored value (including object keys). */
export function replaceRefs(value: unknown, map: ReadonlyMap<string, string>): unknown {
  if (typeof value === "string") return map.get(value) ?? value;
  if (Array.isArray(value)) return value.map((v) => replaceRefs(v, map));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [map.get(k) ?? k, replaceRefs(v, map)]));
  return value;
}

/** The same for a stored string, which may be a bare path or JSON. Returns it unchanged if nothing matched. */
export function replaceRefsInText(text: string, map: ReadonlyMap<string, string>): string {
  const direct = map.get(text);
  if (direct !== undefined) return direct;
  if (text[0] !== "{" && text[0] !== "[") return text;
  try {
    const before = JSON.parse(text) as unknown;
    const after = JSON.stringify(replaceRefs(before, map));
    return after === JSON.stringify(before) ? text : after;
  } catch {
    return text;
  }
}
