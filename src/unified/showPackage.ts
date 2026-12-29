/**
 * Portable show package (WP8): a zip holding `manifest.json`, `data.json` and `media/<assetId><ext>` entries. This module is the pure,
 * dependency-free half: names, limits, manifest validation and id remapping. Both the main process (which touches files) and the renderer
 * (which builds/applies the payload) use it, so the rules are written once and tested without Electron.
 *
 * Security: entry names are matched against a strict allow-list (no separators beyond `media/`, no `..`, no drive letters); counts and sizes
 * are bounded; every media entry must carry a sha256 that the importer verifies; hardware arming state is never part of the payload.
 */
export const SHOWPACK_FORMAT = "dbdj-unified-show-package";
export const SHOWPACK_VERSION = 1;
export const SHOWPACK_MAX_JSON = 8 * 1024 * 1024;
export const SHOWPACK_MAX_MEDIA_FILES = 400;
export const SHOWPACK_MAX_MEDIA_BYTES = 4 * 1024 * 1024 * 1024;
export const MEDIA_ENTRY_RE = /^media\/[a-f0-9]{20}\.[a-z0-9]{2,5}$/;
const SHA_RE = /^[a-f0-9]{64}$/;
const ID_RE = /^[a-f0-9]{20}$/;

export interface ManifestMedia { id: string; entry: string; name: string; kind: "image" | "video"; size: number; sha256: string }
export interface ShowPackManifest { format: typeof SHOWPACK_FORMAT; v: 1; created: number; dataSha256: string; media: ManifestMedia[] }

export const entryNameOk = (name: unknown): name is string => typeof name === "string" && MEDIA_ENTRY_RE.test(name) && !name.includes("..");
const cleanName = (s: unknown) => (typeof s === "string" ? s.replace(/[\u0000-\u001f<>\\/:*?"|]/g, "").trim().slice(0, 80) : "") || "media";

export function buildManifest(dataSha256: string, media: { id: string; ext: string; name: string; kind: "image" | "video"; size: number; sha256: string }[], now = Date.now()): ShowPackManifest {
  return { format: SHOWPACK_FORMAT, v: 1, created: now, dataSha256, media: media.map((m) => ({ id: m.id, entry: `media/${m.id}${m.ext}`, name: cleanName(m.name), kind: m.kind, size: m.size, sha256: m.sha256 })) };
}

/** Validates an untrusted manifest. Anything unexpected is a rejection, never a silent fix. */
export function parseManifest(text: unknown): { ok: true; manifest: ShowPackManifest } | { ok: false; error: string } {
  if (typeof text !== "string" || text.length > SHOWPACK_MAX_JSON) return { ok: false, error: "The package manifest is missing or too large." };
  let o: Record<string, unknown>; try { o = JSON.parse(text) as Record<string, unknown>; } catch { return { ok: false, error: "The package manifest is not valid." }; }
  if (!o || o.format !== SHOWPACK_FORMAT) return { ok: false, error: "This is not a Unified show package." };
  if (o.v !== 1) return { ok: false, error: "This package was made by a newer version and cannot be read." };
  if (typeof o.dataSha256 !== "string" || !SHA_RE.test(o.dataSha256)) return { ok: false, error: "The package manifest has no valid checksum." };
  if (!Array.isArray(o.media) || o.media.length > SHOWPACK_MAX_MEDIA_FILES) return { ok: false, error: "The package lists too many media files." };
  const media: ManifestMedia[] = []; const seen = new Set<string>(); let total = 0;
  for (const m of o.media as Record<string, unknown>[]) {
    if (!m || typeof m.id !== "string" || !ID_RE.test(m.id) || !entryNameOk(m.entry) || !String(m.entry).startsWith(`media/${m.id}.`)) return { ok: false, error: "The package lists an unsafe media entry." };
    if (typeof m.sha256 !== "string" || !SHA_RE.test(m.sha256) || (m.kind !== "image" && m.kind !== "video")) return { ok: false, error: "The package lists a media entry without a valid checksum." };
    const size = Number(m.size); if (!Number.isFinite(size) || size < 0) return { ok: false, error: "The package lists an invalid media size." };
    if (seen.has(m.id)) return { ok: false, error: "The package lists the same media twice." }; seen.add(m.id);
    total += size; if (total > SHOWPACK_MAX_MEDIA_BYTES) return { ok: false, error: "The package's media is larger than the allowed limit." };
    media.push({ id: m.id, entry: m.entry as string, name: cleanName(m.name), kind: m.kind, size, sha256: m.sha256 });
  }
  return { ok: true, manifest: { format: SHOWPACK_FORMAT, v: 1, created: Number(o.created) || 0, dataSha256: o.dataSha256, media } };
}

/** Every media asset id a document refers to (layer assetId / maskAsset / asset fields). */
export function referencedAssets(doc: unknown): string[] {
  const out = new Set<string>();
  const walk = (v: unknown, depth: number) => {
    if (depth > 40 || v === null || typeof v !== "object") return;
    if (Array.isArray(v)) { for (const x of v) walk(x, depth + 1); return; }
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if ((k === "assetId" || k === "maskAsset" || k === "asset") && typeof x === "string" && ID_RE.test(x)) out.add(x); else walk(x, depth + 1);
    }
  };
  walk(doc, 0); return [...out];
}

/** Returns a deep copy with media ids replaced by `map` (ids not in the map are left as they are, so they show as missing, never as someone else's file). */
export function remapAssets<T>(doc: T, map: Record<string, string>): T {
  const walk = (v: unknown, depth: number): unknown => {
    if (depth > 40 || v === null || typeof v !== "object") return v;
    if (Array.isArray(v)) return v.map((x) => walk(x, depth + 1));
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      o[k] = (k === "assetId" || k === "maskAsset" || k === "asset") && typeof x === "string" && Object.prototype.hasOwnProperty.call(map, x) ? map[x] : walk(x, depth + 1);
    }
    return o;
  };
  return walk(doc, 0) as T;
}

/** What the package carries. `lighting` and `presets` are the lighting module's own export texts (it validates them on import). */
export interface ShowPackData {
  v: 1; name: string;
  show: string | null;            // the existing visual show pack text (show + scenes), or null
  unified: unknown;               // the Unified doc (scenes, palettes, maps, rules, automation settings)
  lighting: string | null; presets: string | null;
  fixtures: { id: string; name: string; mode: string }[]; // a summary, so a missing fixture can be named on import
}

/** Strips anything that must never travel: output arming, blackout, enabled automation/rules. Applied on export AND import. */
export function neutraliseUnified(doc: unknown): unknown {
  if (!doc || typeof doc !== "object") return doc;
  const d = JSON.parse(JSON.stringify(doc)) as Record<string, unknown>;
  for (const k of ["armed", "arm", "blackout", "outputs", "output"]) delete d[k];
  if (Array.isArray(d.rules)) d.rules = (d.rules as Record<string, unknown>[]).map((r) => ({ ...r, enabled: false }));
  if (d.rulesOn !== undefined) d.rulesOn = false;
  if (d.automation && typeof d.automation === "object") d.automation = { ...(d.automation as object), mode: "off" };
  if (d.follow && typeof d.follow === "object") d.follow = { ...(d.follow as object), enabled: false };
  const sync = d.sync as Record<string, unknown> | undefined; if (sync && typeof sync === "object") d.sync = { ...sync, enabled: false };
  return d;
}
export function parseData(text: string): { ok: true; data: ShowPackData } | { ok: false; error: string } {
  if (text.length > SHOWPACK_MAX_JSON) return { ok: false, error: "The package data is too large." };
  let o: Record<string, unknown>; try { o = JSON.parse(text) as Record<string, unknown>; } catch { return { ok: false, error: "The package data is not valid." }; }
  if (!o || o.v !== 1) return { ok: false, error: "The package data is not recognised." };
  const str = (v: unknown, n: number) => (typeof v === "string" && v.length <= n ? v : null);
  const fixtures = Array.isArray(o.fixtures) ? (o.fixtures as Record<string, unknown>[]).slice(0, 512).map((f) => ({ id: String(f?.id ?? "").slice(0, 80), name: String(f?.name ?? "").slice(0, 80), mode: String(f?.mode ?? "").slice(0, 80) })) : [];
  return { ok: true, data: { v: 1, name: cleanName(o.name), show: str(o.show, SHOWPACK_MAX_JSON), unified: neutraliseUnified(o.unified), lighting: str(o.lighting, SHOWPACK_MAX_JSON), presets: str(o.presets, SHOWPACK_MAX_JSON), fixtures } };
}
