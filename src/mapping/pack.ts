/**
 * Portable mapping packages: one JSON file holding the project and, optionally, the media it uses. Importing adds the media
 * to this profile's library (identical files are recognised, not duplicated) and points the project at the new ids.
 */
import { bridge } from "../vdj/layers/mediaLibrary";
import { mediaUrl } from "../vdj/layers/mediaRuntime";
import type { MediaAsset } from "../vdj/layers/mediaTypes";
import { sanitiseProject, type MappingProject } from "./model";

export const PACKAGE_FORMAT = "dbdj-mapping-package";
export const MAX_PACKAGE_BYTES = 200 * 1024 * 1024;
export interface PackMedia { id: string; name: string; data: string }
export interface Package { format: typeof PACKAGE_FORMAT; version: 1; project: MappingProject; media: PackMedia[] }

/** Every media id a project refers to: surfaces and scenes. The photo guide is a private picture of the venue and is left out. */
export function mediaIds(p: MappingProject): string[] {
  const looks = [...p.surfaces.map((s) => s.source), ...p.scenes.flatMap((s) => Object.values(s.looks).map((l) => l.source))];
  return [...new Set(looks.filter((s) => s.type === "media" && s.assetId).map((s) => s.assetId!))];
}
export function remapMedia(p: MappingProject, ids: Map<string, string>): MappingProject {
  const map = <T extends { assetId: string | null }>(s: T): T => (s.assetId && ids.has(s.assetId) ? { ...s, assetId: ids.get(s.assetId)! } : s);
  return { ...p, surfaces: p.surfaces.map((s) => ({ ...s, source: map(s.source) })), scenes: p.scenes.map((sc) => ({ ...sc, looks: Object.fromEntries(Object.entries(sc.looks).map(([k, l]) => [k, { ...l, source: map(l.source) }])) })) };
}
const toBase64 = (bytes: Uint8Array): string => { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
const fromBase64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export interface Built { json: string; included: number; skipped: string[] }
export async function buildPackage(project: MappingProject, asset: (id: string) => MediaAsset | null, withMedia: boolean, read: (id: string) => Promise<Uint8Array> = async (id) => new Uint8Array(await (await fetch(mediaUrl(id))).arrayBuffer())): Promise<Built> {
  const media: PackMedia[] = [], skipped: string[] = []; let total = 0;
  if (withMedia) for (const id of mediaIds(project)) {
    const a = asset(id);
    if (!a || a.missing) { skipped.push(a?.name ?? id); continue; }
    try {
      const bytes = await read(id);
      if (total + bytes.length > MAX_PACKAGE_BYTES) { skipped.push(`${a.name} (over the 200 MB limit)`); continue; }
      total += bytes.length; media.push({ id, name: `${a.name}${a.ext}`, data: toBase64(bytes) });
    } catch { skipped.push(a.name); }
  }
  const pack: Package = { format: PACKAGE_FORMAT, version: 1, project: { ...project, reference: null }, media };
  return { json: JSON.stringify(pack), included: media.length, skipped };
}
export function readPackage(text: string): { project: MappingProject; media: PackMedia[] } | null {
  let x: any; try { x = JSON.parse(text); } catch { return null; }
  if (x?.format !== PACKAGE_FORMAT) return null;
  const project = sanitiseProject(x.project); if (!project) return null;
  const media = (Array.isArray(x.media) ? x.media.slice(0, 64) : []).filter((m: any) => typeof m?.id === "string" && typeof m.name === "string" && typeof m.data === "string") as PackMedia[];
  return { project, media };
}
/** Add the packaged files to the library; returns the project pointing at this profile's ids, and what could not be added. */
export async function importPackage(pack: { project: MappingProject; media: PackMedia[] }): Promise<{ project: MappingProject; added: number; failed: string[] }> {
  const b = bridge(); const ids = new Map<string, string>(); const failed: string[] = []; let added = 0;
  for (const m of pack.media) {
    try {
      const r = await b?.importData?.(m.name, fromBase64(m.data));
      const got = r?.added[0] ?? r?.duplicates[0];
      if (got) { ids.set(m.id, got.id); if (r!.added.length) added++; } else failed.push(m.name);
    } catch { failed.push(m.name); }
  }
  return { project: remapMedia(pack.project, ids), added, failed };
}
