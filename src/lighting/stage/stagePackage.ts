/**
 * Portable Virtual Stage package: a versioned zip holding one scene, the rigs it uses and its binary
 * assets. Asset storage is injected so the format is testable without IndexedDB. Nothing here reads or
 * writes the DMX patch.
 */
import { unzipSync, zipSync } from "three/addons/libs/fflate.module.js";
import { hashStageImage } from "./assets";
import type { SavedStageRig, StageObject, StagePhotoAsset, VenueLayout } from "./types";

export const PACKAGE_FORMAT = "dbdj-stage-package";
export const PACKAGE_VERSION = 1;
const MAX_UNPACKED = 2 * 1024 * 1024 * 1024;
const ENTRY = /^(manifest\.json|scene\.json|assets\/[0-9a-f]{64})$/;

export type PackageAssetKind = "model" | "photo" | "floor-plan";
export interface PackageAsset { id: string; kind: PackageAssetKind; name: string; mimeType: string; hash: string; size: number; path: string | null; included: boolean }
export interface PackageManifest { format: typeof PACKAGE_FORMAT; version: number; createdAt: number; appVersion: string; scene: string; includesOriginals: boolean; assets: PackageAsset[] }
export interface PackageScene { layout: VenueLayout; rigs: SavedStageRig[]; fixtureReferences: { id: string; name: string }[] }

export interface AssetReference { id: string; kind: PackageAssetKind; name: string; mimeType: string; required: boolean }

/** Every stored binary a scene (and the rigs it contains instances of) depends on, once each. */
export function sceneAssets(layout: VenueLayout, rigs: SavedStageRig[] = []): AssetReference[] {
  const found = new Map<string, AssetReference>();
  const photo = (p: StagePhotoAsset | undefined, kind: PackageAssetKind) => { if (p?.assetId && !found.has(p.assetId)) found.set(p.assetId, { id: p.assetId, kind, name: p.name, mimeType: p.mimeType, required: false }); };
  const models = (objects: StageObject[]) => { for (const o of objects) if (o.model && !found.has(o.model.assetId)) found.set(o.model.assetId, { id: o.model.assetId, kind: "model", name: o.model.name, mimeType: "application/octet-stream", required: true }); };
  models(layout.objects);
  for (const rig of rigs) models(rig.objects);
  photo(layout.capture?.sourcePhoto, "photo");
  for (const r of layout.references ?? []) photo(r.photo, "photo");
  photo(layout.floorPlan?.photo, "floor-plan");
  return [...found.values()];
}

const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));

export async function buildStagePackage(input: {
  layout: VenueLayout;
  rigs: SavedStageRig[];
  patch: { id: string; name: string }[];
  includeOriginals: boolean;
  appVersion: string;
  load: (assetId: string) => Promise<Uint8Array | null>;
}): Promise<{ bytes: Uint8Array; manifest: PackageManifest; missing: string[] }> {
  const used = new Set(input.layout.objects.map((o) => o.rigInstance?.rigId).filter(Boolean));
  const rigs = input.rigs.filter((r) => used.has(r.id));
  const layout = structuredClone(input.layout);
  const linked = new Set(layout.fixtures.map((f) => f.fixtureId).filter(Boolean));
  const scene: PackageScene = { layout, rigs, fixtureReferences: input.patch.filter((f) => linked.has(f.id)).map((f) => ({ id: f.id, name: f.name })) };
  const assets: PackageAsset[] = []; const missing: string[] = [];
  const mtime = new Date(1980, 0, 2);
  const entries: Record<string, [Uint8Array, { level: 0 | 6; mtime: Date }]> = {};
  for (const reference of sceneAssets(layout, rigs)) {
    const wanted = reference.required || input.includeOriginals;
    const bytes = wanted ? await input.load(reference.id) : null;
    if (wanted && !bytes) missing.push(reference.name);
    const hash = bytes ? await hashStageImage(bytes.slice().buffer) : "";
    const path = bytes ? `assets/${hash}` : null;
    if (path && bytes) entries[path] = [bytes, { level: 0, mtime }];
    assets.push({ id: reference.id, kind: reference.kind, name: reference.name, mimeType: reference.mimeType, hash, size: bytes?.length ?? 0, path, included: !!bytes });
  }
  const manifest: PackageManifest = { format: PACKAGE_FORMAT, version: PACKAGE_VERSION, createdAt: Date.now(), appVersion: input.appVersion, scene: "scene.json", includesOriginals: input.includeOriginals, assets };
  entries["manifest.json"] = [encode(manifest), { level: 6, mtime }];
  entries["scene.json"] = [encode(scene), { level: 6, mtime }];
  return { bytes: zipSync(entries), manifest, missing };
}

export interface ReadPackage { manifest: PackageManifest; scene: PackageScene; assets: { asset: PackageAsset; bytes: Uint8Array }[]; missing: string[]; corrupted: string[] }

/** Parse and fully validate a package before anything is stored. Throws on a structurally unsafe file. */
export async function readStagePackage(bytes: Uint8Array): Promise<ReadPackage> {
  let total = 0;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, { filter: (file) => {
      if (!ENTRY.test(file.name)) throw new Error(`Package contains an unexpected path: ${file.name.slice(0, 100)}`);
      total += file.originalSize;
      if (total > MAX_UNPACKED) throw new Error("Package is too large to import safely.");
      return true;
    } });
  } catch (error) {
    throw new Error(error instanceof Error && error.message.startsWith("Package") ? error.message : "Not a readable stage package (corrupt or not a zip file).");
  }
  const parse = <T,>(name: string): T => {
    if (!files[name]) throw new Error(`Package is missing ${name}.`);
    try { return JSON.parse(new TextDecoder().decode(files[name])) as T; } catch { throw new Error(`Package ${name} is not valid JSON.`); }
  };
  const manifest = parse<PackageManifest>("manifest.json");
  if (manifest.format !== PACKAGE_FORMAT) throw new Error("Not a Donkey Billabong stage package.");
  if (!(manifest.version >= 1 && manifest.version <= PACKAGE_VERSION)) throw new Error(`Package version ${manifest.version} was made by a newer app version.`);
  const scene = parse<PackageScene>("scene.json");
  if (!scene?.layout?.room || !Array.isArray(scene.layout.fixtures) || !Array.isArray(scene.layout.objects)) throw new Error("Package scene is invalid.");
  scene.rigs = Array.isArray(scene.rigs) ? scene.rigs : [];
  const assets: ReadPackage["assets"] = []; const missing: string[] = []; const corrupted: string[] = [];
  for (const asset of Array.isArray(manifest.assets) ? manifest.assets : []) {
    if (!asset.included) { if (asset.kind === "model") missing.push(asset.name); continue; }
    const data = asset.path && ENTRY.test(asset.path) ? files[asset.path] : undefined;
    if (!data) missing.push(asset.name);
    else if (await hashStageImage(data.slice().buffer) !== asset.hash) corrupted.push(asset.name);
    else assets.push({ asset, bytes: data });
  }
  for (const reference of sceneAssets(scene.layout, scene.rigs)) if (!(manifest.assets ?? []).some((a) => a.id === reference.id)) missing.push(reference.name);
  return { manifest, scene, assets, missing, corrupted };
}

/** Point a scene at the ids its assets were stored under locally (deduplication may reuse existing ones). */
export function remapAssets(scene: PackageScene, ids: Map<string, string>): PackageScene {
  const next = structuredClone(scene);
  const photo = (p: StagePhotoAsset | undefined) => { if (p?.assetId) p.assetId = ids.get(p.assetId) ?? p.assetId; };
  for (const objects of [next.layout.objects, ...next.rigs.map((r) => r.objects)]) for (const o of objects) if (o.model) o.model.assetId = ids.get(o.model.assetId) ?? o.model.assetId;
  photo(next.layout.capture?.sourcePhoto);
  for (const r of next.layout.references ?? []) photo(r.photo);
  photo(next.layout.floorPlan?.photo);
  return next;
}
