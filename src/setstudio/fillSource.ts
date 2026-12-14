/**
 * "Fill from" source for Auto Fill: restricts which library tracks Auto Fill may place to a playlist, crate,
 * Smart Crate or folder. A missing source resolves to null and callers treat that as an empty pool — it never widens to the whole library.
 */
import type { Collection } from "../library/CollectionStore";
import type { FillSource } from "./types";

export interface FillSourceEnv {
  collections: readonly Collection[];
  playlists: readonly { id: string; name: string; refs: string[] }[];
  /** Members of a crate / Smart Crate / playlist (Smart Crate rules and overrides already applied). */
  members: (id: string) => ReadonlySet<string> | undefined;
}
export interface FillSourceOption { value: string; label: string; group: "Playlists" | "Crates" | "Smart Crates" | "Folders" }
export interface FillSourceResolution { name: string; refs: Set<string> }

export const fillSourceValue = (s: FillSource) => `${s.kind}:${s.id}`;
export function parseFillSource(v: string): FillSource | null {
  const i = v.indexOf(":"), kind = v.slice(0, i), id = v.slice(i + 1);
  return (kind === "playlist" || kind === "collection") && id ? { kind, id } : null;
}
const isSearch = (c: Collection) => c.smart?.placement === "search";

export function fillSourceOptions(env: FillSourceEnv): FillSourceOption[] {
  const byName = (a: { label: string }, b: { label: string }) => a.label.localeCompare(b.label);
  const cols = env.collections.filter((c) => !isSearch(c));
  const make = (group: FillSourceOption["group"], list: { value: string; label: string }[]) => list.sort(byName).map((o) => ({ ...o, group }));
  return [
    ...make("Playlists", env.playlists.map((p) => ({ value: fillSourceValue({ kind: "playlist", id: p.id }), label: p.name }))),
    ...make("Crates", cols.filter((c) => c.kind === "crate" && !c.smart).map((c) => ({ value: fillSourceValue({ kind: "collection", id: c.id }), label: c.name }))),
    ...make("Smart Crates", cols.filter((c) => c.kind === "crate" && c.smart).map((c) => ({ value: fillSourceValue({ kind: "collection", id: c.id }), label: c.name }))),
    ...make("Folders", cols.filter((c) => c.kind === "folder").map((c) => ({ value: fillSourceValue({ kind: "collection", id: c.id }), label: c.name }))),
  ];
}

/** Playlist refs, crate refs, Smart Crate matches, or — for a folder — the union of everything inside it (subfolders included). */
export function resolveFillSource(src: FillSource, env: FillSourceEnv): FillSourceResolution | null {
  if (src.kind === "playlist") {
    const p = env.playlists.find((x) => x.id === src.id);
    return p ? { name: p.name, refs: new Set(p.refs) } : null;
  }
  const c = env.collections.find((x) => x.id === src.id);
  if (!c) return null;
  if (c.kind !== "folder") { const m = env.members(c.id); return m ? { name: c.name, refs: new Set(m) } : null; }
  const refs = new Set<string>(), seen = new Set<string>();
  const visit = (folderId: string) => {
    if (seen.has(folderId)) return; seen.add(folderId);
    for (const k of env.collections) {
      if (k.parentId !== folderId || isSearch(k)) continue;
      if (k.kind === "folder") visit(k.id);
      else for (const r of env.members(k.id) ?? []) refs.add(r);
    }
  };
  visit(c.id);
  return { name: c.name, refs };
}
