/**
 * Portable show package (WP10): one self-checking JSON file holding a Visual Show, the scene compositions it uses and a media manifest.
 * Media FILES are not embedded (the manifest names them so a missing file is reported and can be relinked) — so a package can never
 * carry an executable, a path, or anything outside JSON. Import is non-destructive: everything is saved as NEW items with fresh ids.
 */
import { validateComposition, type Composition } from "../layers/types";
import { newShowId, prepareShow, sanitiseShow, type VisualShow } from "./visualShow";

export const PACK_FORMAT = "dbdj-show-pack";
export const PACK_VERSION = 1;
export const MAX_PACK_BYTES = 8 * 1024 * 1024;
export const MAX_PACK_SCENES = 100;
export interface PackScene { id: string; name: string; composition: Composition }
export interface PackMedia { id: string; name: string; kind: "image" | "video"; size: number }
export interface PackPayload { show: VisualShow; scenes: PackScene[]; media: PackMedia[] }
export interface PackFile { format: typeof PACK_FORMAT; v: 1; created: number; sha256: string; payload: string }

export async function sha256Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const clean = (s: unknown, n: number): string => (typeof s === "string" ? s.replace(/[\u0000-\u001f<>\\/:*?"|]/g, "").trim().slice(0, n) : "");

export async function buildPack(show: VisualShow, scenes: { id: string; name: string; composition: unknown }[], media: PackMedia[], now = Date.now(), alsoScenes: string[] = []): Promise<string> {
  const used = new Set<string>(alsoScenes); for (const c of show.tracks.flatMap((t) => t.clips)) if (c.kind === "scene" && c.ref) used.add(c.ref);
  const outScenes: PackScene[] = [];
  for (const s of scenes) { if (!used.has(s.id)) continue; const v = validateComposition(s.composition); if (v.ok) outScenes.push({ id: s.id, name: s.name, composition: v.comp }); }
  const assetIds = new Set<string>(); for (const s of outScenes) for (const m of JSON.stringify(s.composition).matchAll(/"(?:assetId|maskAsset|asset)":"([a-f0-9]{20})"/g)) assetIds.add(m[1]);
  const payload: PackPayload = { show, scenes: outScenes, media: media.filter((m) => assetIds.has(m.id)).map((m) => ({ id: m.id, name: clean(m.name, 80), kind: m.kind, size: m.size })) };
  const text = JSON.stringify(payload);
  const f: PackFile = { format: PACK_FORMAT, v: 1, created: now, sha256: await sha256Hex(text), payload: text };
  return JSON.stringify(f);
}

export type PackResult = { ok: true; show: VisualShow; scenes: PackScene[]; missingScenes: number; media: PackMedia[]; warnings: string[]; sceneIdMap: Record<string, string> } | { ok: false; error: string };
/** Verify and sanitise a package. Never touches storage; the caller saves the returned (already re-id'd) items. */
export async function readPack(text: string): Promise<PackResult> {
  if (typeof text !== "string" || text.length > MAX_PACK_BYTES) return { ok: false, error: "That file is too large to be a show package." };
  let f: unknown; try { f = JSON.parse(text); } catch { return { ok: false, error: "That is not a valid show package (not JSON)." }; }
  const o = f as Partial<PackFile>;
  if (!o || o.format !== PACK_FORMAT || o.v !== 1 || typeof o.payload !== "string" || typeof o.sha256 !== "string") return { ok: false, error: "That is not a Donkey Billabong show package, or it is from a newer version." };
  if (!/^[a-f0-9]{64}$/.test(o.sha256) || (await sha256Hex(o.payload)) !== o.sha256) return { ok: false, error: "The package failed its integrity check (it was changed or damaged), so nothing was imported." };
  let p: Partial<PackPayload>; try { p = JSON.parse(o.payload); } catch { return { ok: false, error: "The package contents are damaged." }; }
  const show = sanitiseShow(p.show); if (!show) return { ok: false, error: "The show inside the package is not valid." };
  const warnings: string[] = [];
  const scenes: PackScene[] = []; const idMap = new Map<string, string>();
  for (const s of (Array.isArray(p.scenes) ? p.scenes : []).slice(0, MAX_PACK_SCENES)) {
    const v = validateComposition((s as PackScene)?.composition); const oldId = typeof (s as PackScene)?.id === "string" ? (s as PackScene).id : "";
    if (!v.ok || !oldId) { warnings.push(`A scene in the package was invalid and was skipped${v.ok ? "" : ` (${v.error})`}.`); continue; }
    const id = newShowId("s"); idMap.set(oldId, id); scenes.push({ id, name: clean((s as PackScene).name, 60) || "Imported scene", composition: { ...v.comp, id } });
  }
  // fresh ids everywhere; scene references follow the remap, references to scenes that were not in the package become unassigned
  let missingScenes = 0;
  const remapped = sanitiseShow({
    ...JSON.parse(JSON.stringify(show)), id: newShowId("sh"), name: `${show.name} (imported)`.slice(0, 60),
    tracks: show.tracks.map((t) => ({ ...t, id: newShowId("t"), clips: t.clips.map((c) => { const ref = c.kind === "scene" ? (c.ref && idMap.has(c.ref) ? idMap.get(c.ref)! : (c.ref && missingScenes++, null)) : c.ref; return { ...c, id: newShowId("c"), ref }; }) })),
    markers: show.markers.map((m) => ({ ...m, id: newShowId("m") })),
  });
  if (!remapped) return { ok: false, error: "The show inside the package is not valid." };
  if (missingScenes) warnings.push(`${missingScenes} clip(s) pointed at scenes that were not included; assign scenes to them before going live.`);
  const media: PackMedia[] = (Array.isArray(p.media) ? p.media : []).slice(0, 2000).filter((m) => m && /^[a-f0-9]{20}$/.test(String((m as PackMedia).id)) && ((m as PackMedia).kind === "image" || (m as PackMedia).kind === "video")).map((m) => ({ id: (m as PackMedia).id, name: clean((m as PackMedia).name, 80), kind: (m as PackMedia).kind, size: Math.max(0, Number((m as PackMedia).size) || 0) }));
  if (media.length) warnings.push(`${media.length} media file(s) are referenced but not included; they show as missing until you import or relink them.`);
  void prepareShow;
  return { ok: true, show: remapped, scenes, missingScenes, media, warnings, sceneIdMap: Object.fromEntries(idMap) };
}
