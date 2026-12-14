/** Track-table column definitions, presets and persistence (pure: unit-tested without the UI). */

export type SortKey = "position" | "title" | "artist" | "album" | "genre" | "bpm" | "gridRank" | "key" | "camelot" | "energy" | "durationMs" | "rating" | "addedAt" | "stems";
export type ColumnId = "art" | "title" | "artist" | "album" | "genre" | "bpm" | "grid" | "key" | "camelot" | "energy" | "match" | "time" | "rating" | "source" | "stems" | "added" | "tags" | "load";
export const COLUMNS: { id: ColumnId; key: SortKey | null; label: string; cls?: string; menu?: string }[] = [
  { id: "art", key: null, label: "", cls: "col-art", menu: "Artwork" },
  { id: "title", key: "title", label: "Title" },
  { id: "artist", key: "artist", label: "Artist" },
  { id: "album", key: "album", label: "Album" },
  { id: "genre", key: "genre", label: "Genre" },
  { id: "bpm", key: "bpm", label: "BPM", cls: "num" },
  { id: "grid", key: "gridRank", label: "Grid", menu: "Beat grid" },
  { id: "key", key: "key", label: "Key" },
  { id: "camelot", key: "camelot", label: "Camelot" },
  { id: "energy", key: "energy", label: "Energy", cls: "num" },
  { id: "match", key: null, label: "Match", cls: "num" },
  { id: "time", key: "durationMs", label: "Time", cls: "num" },
  { id: "rating", key: "rating", label: "Rating" },
  { id: "source", key: null, label: "Source" },
  { id: "stems", key: "stems", label: "Stems" },
  { id: "added", key: "addedAt", label: "Added" },
  { id: "tags", key: null, label: "Tags" },
  { id: "load", key: null, label: "Load" },
];
export const PRESETS: { label: string; cols: ColumnId[] }[] = [
  { label: "DJ prep", cols: ["art", "title", "artist", "genre", "bpm", "grid", "key", "camelot", "energy", "match", "time", "rating", "tags", "load"] },
  { label: "Event review", cols: ["art", "title", "artist", "album", "genre", "energy", "time", "rating", "tags", "added"] },
  { label: "Compact", cols: ["title", "artist", "bpm", "grid", "key", "energy", "load"] },
];
/** v1 stored positional indices into the first 16 columns (no Tags yet). */
const V1_ORDER: ColumnId[] = ["art", "title", "artist", "album", "genre", "bpm", "key", "camelot", "energy", "match", "time", "rating", "source", "stems", "added", "load"];
export const COLUMNS_KEY = "dbdj.library.columns.v2";

export function loadColumns(storage: Pick<Storage, "getItem"> | null = typeof localStorage === "undefined" ? null : localStorage): Set<ColumnId> {
  const valid = new Set<ColumnId>(COLUMNS.map((c) => c.id));
  try {
    if (!storage) return new Set(PRESETS[0].cols);
    const v2 = JSON.parse(storage.getItem(COLUMNS_KEY) ?? "null") as unknown;
    if (Array.isArray(v2)) { const ids = v2.filter((x): x is ColumnId => valid.has(x as ColumnId)); if (ids.length) return new Set(ids); }
    const v1 = JSON.parse(storage.getItem("dbdj.library.columns.v1") ?? "null") as unknown;
    if (Array.isArray(v1)) { const ids = v1.map((i) => V1_ORDER[i as number]).filter((x): x is ColumnId => !!x); if (ids.length) return new Set(ids); }
  } catch { /* fall through to the default */ }
  return new Set(PRESETS[0].cols);
}
