/**
 * Portable package format (`.dbdjpack`, a ZIP).
 *
 *   manifest.json   what is inside, enough to preview an import without reading the rest
 *   data.json       tracks (library info, track intelligence, preparation: cues / beat grid / analysis), tags and every
 *                   exported playlist / crate / Smart Crate / folder / Blend Group / AI Set / Event Set
 *   audio/<n> - <name>.<ext>   the music, stored (not re-compressed)
 *
 * Machine-specific values never travel as-is: file paths and entity ids inside the exported documents are replaced by tokens
 * (`@@t:<key>` for a track, `@@i:<id>` for an entity id) and swapped back for the importing machine's own paths / fresh ids.
 * Because this is a generic walk over the JSON, every present and future document type is remapped without special cases.
 */
export const PACKAGE_FORMAT = "dbdj-package";
export const PACKAGE_VERSION = 1;
export const PACKAGE_EXTENSION = "dbdjpack";

export type EntityKind = "collection" | "playlist" | "blendGroup" | "set" | "event";
export const ENTITY_KINDS: EntityKind[] = ["collection", "playlist", "blendGroup", "set", "event"];
export interface EntityRef { kind: EntityKind; id: string }

export interface PackedTrack {
  key: string;
  /** Path of the track on the exporting machine; used only as a last-resort fallback when the audio is not in the package. */
  originalRef: string;
  /** Entry name inside the zip, or null when the file could not be included (missing / unreadable). */
  file: string | null;
  size: number;
  /** `sha256:<hex>` content id (same id the preparation database uses) — lets an import reuse a copy you already own. */
  trackId: string | null;
  /** The library's own record for the track (title, artist, rating …) minus machine-specific fields. */
  info: Record<string, unknown>;
  intelligence: Record<string, unknown> | null;
  preparation: Record<string, unknown> | null;
}

export interface PackageManifest {
  format: typeof PACKAGE_FORMAT;
  version: number;
  appVersion: string;
  createdAt: number;
  name: string;
  counts: { tracks: number; audioFiles: number; audioBytes: number; playlists: number; crates: number; smartCrates: number; folders: number; blendGroups: number; sets: number; events: number; tags: number };
  /** Everything that was asked for but could not be included, in plain words. */
  warnings: string[];
  /** Short names of what was exported (for the import preview). */
  items: { kind: EntityKind | "folder" | "smart"; name: string }[];
  /** Present when the package carries Performance Keys resources. */
  pk?: { resources: number; names: string[] };
}

export interface PackageData {
  tracks: PackedTrack[];
  tags: Record<string, unknown>[];
  collections: Record<string, unknown>[];
  playlists: Record<string, unknown>[];
  blendGroups: Record<string, unknown>[];
  sets: Record<string, unknown>[];
  events: Record<string, unknown>[];
  /** Performance Keys resources (instruments, sound sets, samples, patterns, macros, sessions…): a PkBundle, validated when read. */
  pk?: unknown;
}
export const emptyData = (): PackageData => ({ tracks: [], tags: [], collections: [], playlists: [], blendGroups: [], sets: [], events: [] });

// ── token substitution ───────────────────────────────────────────────────────────────────
const T = "@@t:", I = "@@i:", S = "@@s:";
export interface TokenMaps { refToKey: ReadonlyMap<string, string>; ids: ReadonlySet<string> }

function mapStrings(value: unknown, fn: (s: string) => string): unknown {
  if (typeof value === "string") return fn(value);
  if (Array.isArray(value)) return value.map((v) => mapStrings(v, fn));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[fn(k)] = mapStrings(v, fn);
    return out;
  }
  return value;
}

/** Deep copy with this machine's track paths and entity ids replaced by portable tokens. */
export function tokenise<V>(value: V, maps: TokenMaps): V {
  return mapStrings(value, (s) => {
    const key = maps.refToKey.get(s);
    if (key !== undefined) return T + key;
    if (maps.ids.has(s)) return I + s;
    return s.startsWith("@@") ? S + s : s;
  }) as V;
}

export interface RestoreMaps {
  /** package track key → this machine's ref */
  keyToRef: ReadonlyMap<string, string>;
  /** exported id → freshly created id */
  idMap: ReadonlyMap<string, string>;
  /** fallback when a key has no local ref (audio not packaged) */
  originalRef: (key: string) => string | undefined;
}
/** Inverse of tokenise. An id that was not part of the package keeps its original value, so a missing link stays visibly missing (never silently widened). */
export function detokenise<V>(value: V, maps: RestoreMaps): V {
  return mapStrings(value, (s) => {
    if (s.startsWith(T)) { const k = s.slice(T.length); return maps.keyToRef.get(k) ?? maps.originalRef(k) ?? s; }
    if (s.startsWith(I)) { const id = s.slice(I.length); return maps.idMap.get(id) ?? id; }
    if (s.startsWith(S)) return s.slice(S.length);
    return s;
  }) as V;
}

/** Calls `visit` for every string value (and key) inside a document. */
export function scanStrings(value: unknown, visit: (s: string) => void): void {
  if (typeof value === "string") visit(value);
  else if (Array.isArray(value)) for (const v of value) scanStrings(v, visit);
  else if (value && typeof value === "object") for (const [k, v] of Object.entries(value as Record<string, unknown>)) { visit(k); scanStrings(v, visit); }
}

// ── what goes into a package ─────────────────────────────────────────────────────────────
type Doc = Record<string, unknown> & { id: string };
export interface World {
  collections: ReadonlyMap<string, Doc>;
  playlists: ReadonlyMap<string, Doc>;
  blendGroups: ReadonlyMap<string, Doc>;
  sets: ReadonlyMap<string, Doc>;
  events: ReadonlyMap<string, Doc>;
}
export interface Selected {
  collections: Doc[]; playlists: Doc[]; blendGroups: Doc[]; sets: Doc[]; events: Doc[];
  /** Entities pulled in only because something selected refers to them (a Smart Crate rule naming another crate, a set using a Blend Group…). */
  pulledIn: { kind: EntityKind; id: string }[];
}
const MAP_OF: Record<EntityKind, keyof World> = { collection: "collections", playlist: "playlists", blendGroup: "blendGroups", set: "sets", event: "events" };

/**
 * The selected items plus everything they depend on: a folder brings its whole subtree, and any document that mentions the id
 * of another exportable entity brings that entity too (so a Smart Crate that reads "in crate X" or a set built on a Blend Group still works).
 */
export function closure(seeds: EntityRef[], w: World): Selected {
  const picked = new Map<string, EntityRef>(), explicit = new Set(seeds.map((s) => `${s.kind}:${s.id}`));
  const owner = new Map<string, EntityRef>();
  for (const kind of ENTITY_KINDS) for (const id of w[MAP_OF[kind]].keys()) owner.set(id, { kind, id });
  const queue: EntityRef[] = [...seeds];
  const add = (r: EntityRef) => { const k = `${r.kind}:${r.id}`; if (picked.has(k) || !w[MAP_OF[r.kind]].has(r.id)) return; picked.set(k, r); queue.push(r); };
  for (const s of seeds) add(s);
  queue.length = 0; queue.push(...picked.values());
  while (queue.length) {
    const r = queue.shift()!, doc = w[MAP_OF[r.kind]].get(r.id)!;
    if (r.kind === "collection") for (const c of w.collections.values()) if (c.parentId === r.id) add({ kind: "collection", id: c.id });
    // `parentId` is structure, not a dependency: a crate exported on its own must not drag its parent folder along.
    const scan = r.kind === "collection" ? { ...doc, parentId: null } : doc;
    scanStrings(scan, (s) => { const o = owner.get(s); if (o && !(o.kind === r.kind && o.id === r.id)) add(o); });
  }
  const out: Selected = { collections: [], playlists: [], blendGroups: [], sets: [], events: [], pulledIn: [] };
  for (const [k, r] of picked) { out[MAP_OF[r.kind] as "collections"].push(w[MAP_OF[r.kind]].get(r.id)!); if (!explicit.has(k)) out.pulledIn.push(r); }
  return out;
}

/** Every library track path mentioned anywhere in the given documents. */
export function mentionedRefs(docs: unknown[], libraryRefs: ReadonlySet<string>): string[] {
  const seen = new Set<string>(), out: string[] = [];
  for (const d of docs) scanStrings(d, (s) => { if (!seen.has(s) && libraryRefs.has(s)) { seen.add(s); out.push(s); } });
  return out;
}
/** Every id of a known set mentioned anywhere in the given documents. */
export function mentionedIds(docs: unknown[], known: ReadonlySet<string>): string[] {
  const seen = new Set<string>(), out: string[] = [];
  for (const d of docs) scanStrings(d, (s) => { if (!seen.has(s) && known.has(s)) { seen.add(s); out.push(s); } });
  return out;
}

// ── file naming ──────────────────────────────────────────────────────────────────────────
/** A name safe on Windows, macOS and inside a zip: no separators, no control characters, no trailing dots/spaces, bounded length. */
export function safeEntryName(name: string, fallback = "track"): string {
  const base = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_").replace(/^\.+/, "").replace(/[. ]+$/, "").trim();
  if (!base) return fallback;
  const dot = base.lastIndexOf("."), ext = dot > 0 ? base.slice(dot) : "", stem = dot > 0 ? base.slice(0, dot) : base;
  return stem.slice(0, 120) + ext.slice(0, 12);
}
export const audioEntryName = (index: number, fileName: string) => `audio/${String(index + 1).padStart(4, "0")} - ${safeEntryName(fileName)}`;

/** Validates a manifest read from disk. Throws a readable message for anything that is not a package this version understands. */
export function parseManifest(text: string): PackageManifest {
  let m: PackageManifest;
  try { m = JSON.parse(text) as PackageManifest; } catch { throw new Error("This file is not a Donkey Billabong DJ package (its manifest is unreadable)."); }
  if (!m || m.format !== PACKAGE_FORMAT) throw new Error("This file is not a Donkey Billabong DJ package.");
  if (typeof m.version !== "number" || m.version > PACKAGE_VERSION) throw new Error(`This package was made by a newer version of the app (format ${m.version}). Update the app to import it.`);
  return m;
}
export function parseData(text: string): PackageData {
  let d: PackageData;
  try { d = JSON.parse(text) as PackageData; } catch { throw new Error("The package's data file is damaged."); }
  const base = emptyData();
  return { ...base, ...d, tracks: Array.isArray(d?.tracks) ? d.tracks : [] };
}
