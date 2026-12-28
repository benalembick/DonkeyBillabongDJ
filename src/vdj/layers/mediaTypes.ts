/**
 * VML-2: shared media-library types and the pure checks that decide what may be imported. Used by the main process (store, protocol) and the
 * renderer (library UI), and unit-tested without Electron. The renderer never receives a file path; it works with asset ids only.
 */
export const IMAGE_EXTS = [".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".svg"] as const;
export const VIDEO_EXTS = [".mp4", ".m4v", ".webm", ".mov", ".ogv"] as const;
export type MediaKind = "image" | "video";
export const MAX_IMAGE_BYTES = 120 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 6 * 1024 * 1024 * 1024;
export const MAX_IMPORT_BATCH = 500;
export const MAX_THUMB_BYTES = 300 * 1024;

export type AssetStatus = "pending" | "ok" | "unsupported";
export interface MediaAsset {
  id: string;
  kind: MediaKind;
  name: string;
  ext: string;
  /** Display-only: just the file name of the source (never a directory), so the UI can say which file a missing asset was. */
  fileName: string;
  managed: boolean;
  size: number;
  hash: string;
  width: number | null;
  height: number | null;
  duration: number | null;
  format: string;
  status: AssetStatus;
  statusNote: string | null;
  missing: boolean;
  tags: string[];
  favourite: boolean;
  collection: string | null;
  hasThumb: boolean;
  addedAt: number;
  /** Ids of saved scenes that use this asset (computed by the store). */
  usedBy: string[];
}

export function extOf(name: string): string { const i = name.lastIndexOf("."); return i < 0 ? "" : name.slice(i).toLowerCase(); }
export function kindOfExt(ext: string): MediaKind | null { return (IMAGE_EXTS as readonly string[]).includes(ext) ? "image" : (VIDEO_EXTS as readonly string[]).includes(ext) ? "video" : null; }
export const MIME: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".bmp": "image/bmp", ".svg": "image/svg+xml", ".mp4": "video/mp4", ".m4v": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime", ".ogv": "video/ogg" };

/** Cheap content sniff on the first bytes: the extension must agree with what the file really is (so a renamed executable or HTML is refused). */
export function sniffMatchesExt(head: Uint8Array, ext: string): boolean {
  const at = (s: string, o = 0) => s.split("").every((c, i) => head[o + i] === c.charCodeAt(0));
  const text = () => new TextDecoder("utf-8", { fatal: false }).decode(head.slice(0, 1024)).toLowerCase();
  switch (ext) {
    case ".png": return head.length > 8 && head[0] === 0x89 && at("PNG", 1);
    case ".jpg": case ".jpeg": return head.length > 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
    case ".webp": return head.length > 12 && at("RIFF") && at("WEBP", 8);
    case ".gif": return at("GIF8");
    case ".bmp": return at("BM");
    case ".svg": { const t = text(); return t.includes("<svg"); }
    case ".mp4": case ".m4v": case ".mov": return head.length > 12 && at("ftyp", 4) || (ext === ".mov" && head.length > 12 && (at("moov", 4) || at("mdat", 4) || at("wide", 4) || at("free", 4)));
    case ".webm": return head.length > 4 && head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3;
    case ".ogv": return at("OggS");
    default: return false;
  }
}

export type ImportCheck = { ok: true; kind: MediaKind } | { ok: false; reason: string };
export function checkImport(name: string, size: number, head: Uint8Array): ImportCheck {
  const ext = extOf(name), kind = kindOfExt(ext);
  if (!kind) return { ok: false, reason: `Unsupported file type ${ext || "(none)"}` };
  if (!(size > 0)) return { ok: false, reason: "Empty file" };
  if (kind === "image" && size > MAX_IMAGE_BYTES) return { ok: false, reason: "Image is larger than 120 MB" };
  if (kind === "video" && size > MAX_VIDEO_BYTES) return { ok: false, reason: "Video is larger than 6 GB" };
  if (!sniffMatchesExt(head, ext)) return { ok: false, reason: "The file contents do not match its extension" };
  return { ok: true, kind };
}

export const ASSET_ID_RE = /^[a-f0-9]{20}$/;
export const COLLECTION_RE = /^[^\u0000-\u001f<>]{1,40}$/;
export function cleanTags(x: unknown): string[] {
  if (!Array.isArray(x)) return [];
  const out: string[] = [];
  for (const t of x) { if (typeof t !== "string") continue; const s = t.trim().toLowerCase().replace(/[\u0000-\u001f<>]/g, "").slice(0, 24); if (s && !out.includes(s)) out.push(s); if (out.length >= 12) break; }
  return out;
}

/** Filter + sort used by the Media Library panel (pure, so it can be tested). */
export interface MediaQuery { text: string; kind: MediaKind | "all"; collection: string | "all" | "none"; favouritesOnly: boolean; tag: string | null; sort: "newest" | "name" | "kind" | "size"; showMissingOnly: boolean }
export const DEFAULT_MEDIA_QUERY: MediaQuery = { text: "", kind: "all", collection: "all", favouritesOnly: false, tag: null, sort: "newest", showMissingOnly: false };
export function queryAssets(all: MediaAsset[], q: MediaQuery): MediaAsset[] {
  const t = q.text.trim().toLowerCase();
  const out = all.filter((a) =>
    (q.kind === "all" || a.kind === q.kind) &&
    (q.collection === "all" || (q.collection === "none" ? !a.collection : a.collection === q.collection)) &&
    (!q.favouritesOnly || a.favourite) && (!q.tag || a.tags.includes(q.tag)) && (!q.showMissingOnly || a.missing) &&
    (!t || a.name.toLowerCase().includes(t) || a.tags.some((x) => x.includes(t)) || (a.collection ?? "").toLowerCase().includes(t) || a.format.toLowerCase().includes(t)));
  const cmp: Record<MediaQuery["sort"], (a: MediaAsset, b: MediaAsset) => number> = {
    newest: (a, b) => b.addedAt - a.addedAt, name: (a, b) => a.name.localeCompare(b.name), kind: (a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name), size: (a, b) => b.size - a.size,
  };
  return out.sort(cmp[q.sort]);
}
