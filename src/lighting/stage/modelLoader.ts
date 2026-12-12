/**
 * Turns stored model assets into Three.js objects. Every URL a loader asks for is resolved against the
 * files inside the asset; anything else is replaced with an empty data URI, so a model can never cause a
 * network or filesystem request.
 */
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MTLLoader } from "three/addons/loaders/MTLLoader.js";
import { OBJLoader } from "three/addons/loaders/OBJLoader.js";
import { PLYLoader } from "three/addons/loaders/PLYLoader.js";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import { loadStageImage } from "./assets";
import { clusterIndices, resolveModelFile, safeRelativePath, UNIT_METRES, unpackModel, type ModelFile } from "./modelImport";
import type { StageModelFormat, StageModelRef, StageModelUnit, StagePoint } from "./types";

export interface ModelBuildOptions { unit: StageModelUnit; upAxis: "y" | "z"; heading: number; scale: number; simplify?: number; maxTextureSize?: number; relight?: boolean }
export interface BuiltModel {
  group: THREE.Group;
  /** Stage-axis metres: x width, y depth, z height. */
  size: StagePoint;
}

const buffer = (bytes: Uint8Array): ArrayBuffer => bytes.slice().buffer;
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

async function parseRaw(files: ModelFile[], entry: string, format: StageModelFormat): Promise<THREE.Object3D> {
  const file = resolveModelFile(files, entry);
  if (!file) throw new Error(`Model file ${entry} is missing from the asset.`);
  const urls = new Map<string, string>();
  const manager = new THREE.LoadingManager();
  manager.setURLModifier((url) => {
    if (url.startsWith("data:") || url.startsWith("blob:")) return url;
    const path = safeRelativePath(url.split("?")[0]);
    const found = path ? resolveModelFile(files, path) : null;
    if (!found) return "data:,";
    let blobUrl = urls.get(found.name);
    if (!blobUrl) { blobUrl = URL.createObjectURL(new Blob([buffer(found.bytes)])); urls.set(found.name, blobUrl); }
    return blobUrl;
  });
  let started = false;
  manager.onStart = () => { started = true; };
  const settled = new Promise<void>((resolve) => { manager.onLoad = () => resolve(); });
  try {
    if (format === "glb" || format === "gltf") {
      const gltf = await new GLTFLoader(manager).parseAsync(format === "glb" ? buffer(file.bytes) : decode(file.bytes), "");
      return gltf.scene;
    }
    if (format === "obj") {
      const text = decode(file.bytes); const loader = new OBJLoader(manager);
      const library = /^mtllib (.+)$/m.exec(text)?.[1]?.trim();
      const mtl = library ? resolveModelFile(files, safeRelativePath(library) ?? "") : null;
      if (mtl) { const materials = new MTLLoader(manager).parse(decode(mtl.bytes), ""); materials.preload(); loader.setMaterials(materials); }
      const object = loader.parse(text);
      if (started) await settled;
      return object;
    }
    const geometry = format === "stl" ? new STLLoader().parse(buffer(file.bytes)) : new PLYLoader().parse(buffer(file.bytes));
    if (!geometry.getAttribute("position")) throw new Error("The model has no vertices.");
    const coloured = !!geometry.getAttribute("color");
    if (format === "ply" && !geometry.index) return new THREE.Points(geometry, new THREE.PointsMaterial({ size: .02, vertexColors: coloured, color: coloured ? 0xffffff : 0x9fb4c8 }));
    if (!geometry.getAttribute("normal")) geometry.computeVertexNormals();
    return new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: coloured ? 0xffffff : 0x8d99a6, vertexColors: coloured, roughness: .75, side: THREE.DoubleSide }));
  } finally {
    // Textures have been decoded by now (GLTF awaits them; OBJ awaits the loading manager).
    for (const url of urls.values()) URL.revokeObjectURL(url);
  }
}

const materialsOf = (o: THREE.Object3D): THREE.Material[] => { const m = (o as THREE.Mesh).material; return Array.isArray(m) ? m : m ? [m] : []; };
const texturesOf = (m: THREE.Material): THREE.Texture[] => Object.values(m).filter((v): v is THREE.Texture => v instanceof THREE.Texture);

function simplifyMesh(mesh: THREE.Mesh, cells: number): void {
  const source = mesh.geometry; const position = source.getAttribute("position");
  if (!position || position.count < 300) return;
  const positions = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) positions.set([position.getX(i), position.getY(i), position.getZ(i)], i * 3);
  const index = source.index ? Array.from({ length: source.index.count }, (_, i) => source.index!.getX(i)) : Array.from({ length: position.count }, (_, i) => i);
  const geometry = source.clone();
  const groups = source.groups.length ? source.groups : [{ start: 0, count: index.length, materialIndex: 0 }];
  const out: number[] = []; geometry.clearGroups();
  for (const group of groups) {
    const reduced = clusterIndices(positions, index.slice(group.start, group.start + group.count), cells);
    if (source.groups.length) geometry.addGroup(out.length, reduced.length, group.materialIndex);
    for (const value of reduced) out.push(value);
  }
  geometry.setIndex(out);
  mesh.geometry = geometry; source.dispose();
}

function limitTexture(texture: THREE.Texture, max: number): void {
  const image = texture.image as (ImageBitmap | HTMLImageElement | HTMLCanvasElement | undefined);
  if (!image?.width || Math.max(image.width, image.height) <= max) return;
  const k = max / Math.max(image.width, image.height);
  const canvas = document.createElement("canvas"); canvas.width = Math.max(1, Math.round(image.width * k)); canvas.height = Math.max(1, Math.round(image.height * k));
  canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height);
  if ("close" in image) image.close();
  texture.image = canvas; texture.needsUpdate = true;
}

export async function buildModel(files: ModelFile[], entry: string, format: StageModelFormat, options: ModelBuildOptions): Promise<BuiltModel> {
  const raw = await parseRaw(files, entry, format);
  const replaced = new Map<THREE.Material, THREE.Material>();
  raw.traverse((child) => {
    // Cameras and lights baked into a file would change the stage's own lighting.
    if ((child as THREE.Light).isLight) (child as THREE.Light).intensity = 0;
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (options.simplify) simplifyMesh(mesh, options.simplify);
    if (options.relight) {
      const convert = (m: THREE.Material) => {
        if (!(m instanceof THREE.MeshBasicMaterial)) return m;
        let lit = replaced.get(m);
        if (!lit) { lit = new THREE.MeshStandardMaterial({ map: m.map, color: m.color, vertexColors: m.vertexColors, transparent: m.transparent, opacity: m.opacity, alphaTest: m.alphaTest, side: m.side, roughness: .85 }); replaced.set(m, lit); m.dispose(); }
        return lit;
      };
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(convert) : convert(mesh.material);
    }
  });
  if (options.maxTextureSize) raw.traverse((child) => { for (const m of materialsOf(child)) for (const t of texturesOf(m)) limitTexture(t, options.maxTextureSize!); });

  const upright = new THREE.Group(); upright.add(raw);
  if (options.upAxis === "z") upright.rotation.x = -Math.PI / 2;
  const turned = new THREE.Group(); turned.add(upright); turned.rotation.y = THREE.MathUtils.degToRad(options.heading);
  turned.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(turned);
  if (box.isEmpty()) { disposeModel(turned); throw new Error("The model contains no visible geometry."); }
  const extent = box.getSize(new THREE.Vector3()); const centre = box.getCenter(new THREE.Vector3());
  const unit = UNIT_METRES[options.unit] * (options.scale || 1);
  turned.position.copy(centre).multiplyScalar(-1);
  const scaled = new THREE.Group(); scaled.add(turned); scaled.scale.setScalar(unit);
  const group = new THREE.Group(); group.add(scaled);
  const minimum = (n: number) => Math.max(.01, Math.round(n * unit * 1000) / 1000);
  return { group, size: { x: minimum(extent.x), y: minimum(extent.z), z: minimum(extent.y) } };
}

export function disposeModel(object: THREE.Object3D): void {
  object.traverse((child) => {
    (child as THREE.Mesh).geometry?.dispose();
    for (const m of materialsOf(child)) {
      for (const t of texturesOf(m)) { (t.image as ImageBitmap | undefined)?.close?.(); t.dispose(); }
      m.dispose();
    }
  });
}

export async function loadModelFiles(ref: Pick<StageModelRef, "assetId" | "bundle" | "entry">): Promise<ModelFile[]> {
  const blob = await loadStageImage(ref.assetId);
  if (!blob) throw new Error("The model asset is not stored on this machine. Re-import the stage package or the model.");
  return unpackModel(new Uint8Array(await blob.arrayBuffer()), ref.bundle, ref.entry);
}

// --- Shared cache -------------------------------------------------------------
interface CacheEntry { promise: Promise<void>; built?: BuiltModel; error?: string; refs: number; timer?: ReturnType<typeof setTimeout> }
const cache = new Map<string, CacheEntry>();

export const modelKey = (m: StageModelRef) => [m.hash, m.unit, m.upAxis, m.heading, m.scale, m.simplify ?? 0, m.maxTextureSize ?? 0, m.relight ? 1 : 0].join("|");

/** One reference per viewport per key. The scene clones `built.group`; geometry and materials are shared. */
export function retainModel(ref: StageModelRef): CacheEntry {
  const key = modelKey(ref);
  let entry = cache.get(key);
  if (!entry) {
    const created: CacheEntry = { refs: 0, promise: Promise.resolve() };
    created.promise = loadModelFiles(ref).then((files) => buildModel(files, ref.entry, ref.format, ref)).then((built) => {
      built.group.traverse((child) => { const geometry = (child as THREE.Mesh).geometry; if (geometry) geometry.userData.shared = true; for (const m of materialsOf(child)) m.userData.shared = true; });
      created.built = built;
      if (cache.get(key) !== created) disposeModel(built.group);
    }).catch((error: unknown) => { created.error = error instanceof Error ? error.message : String(error); });
    cache.set(key, created);
    entry = created;
  }
  if (entry.timer) { clearTimeout(entry.timer); entry.timer = undefined; }
  entry.refs++;
  return entry;
}

export function releaseModel(key: string): void {
  const entry = cache.get(key);
  if (!entry || --entry.refs > 0) return;
  // A short grace period avoids reloading while switching between embedded and floating renderers.
  entry.timer = setTimeout(() => { if (entry.refs > 0) return; cache.delete(key); if (entry.built) disposeModel(entry.built.group); }, 5000);
}

export const modelCacheSize = () => cache.size;
