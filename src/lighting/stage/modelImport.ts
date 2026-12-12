/**
 * Renderer-independent inspection of imported 3D models: format detection, validation, complexity
 * estimates, bundle packing and mesh decimation. Nothing here fetches a URL or touches the filesystem:
 * every byte comes from files the user explicitly selected.
 */
import { unzipSync, zipSync } from "three/addons/libs/fflate.module.js";
import type { StageModelFormat, StageModelStats, StageModelUnit } from "./types";

export interface ModelFile { name: string; bytes: Uint8Array }
export interface ModelInspection {
  format: StageModelFormat | null;
  entry: string;
  /** Files (relative paths as supplied) that the model actually needs, including the entry. */
  used: string[];
  errors: string[];
  warnings: string[];
  stats: StageModelStats;
  unlit: boolean;
  pointCloud: boolean;
}

export const MODEL_EXTENSIONS: Record<string, StageModelFormat> = { glb: "glb", gltf: "gltf", obj: "obj", stl: "stl", ply: "ply" };
export const UNIT_METRES: Record<StageModelUnit, number> = { m: 1, cm: .01, mm: .001, in: .0254, ft: .3048 };
export const MODEL_LIMITS = { maxBytes: 512 * 1024 * 1024, warnBytes: 100 * 1024 * 1024, warnTriangles: 750_000, maxTriangles: 8_000_000, warnTexture: 4096, warnTextures: 64 };

/** Extensions three's GLTFLoader handles without WASM decoders (which the app's CSP blocks). */
const SUPPORTED_REQUIRED = /^(KHR_materials_[a-z_]+|KHR_texture_transform|KHR_mesh_quantization|KHR_lights_punctual|EXT_mesh_gpu_instancing|EXT_texture_webp|EXT_texture_avif)$/;

const extension = (name: string) => name.slice(name.lastIndexOf(".") + 1).toLowerCase();
const baseName = (path: string) => path.split("/").pop() ?? path;
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

/**
 * Normalise a URI/path referenced by a model. Returns null for anything that could reach outside the
 * selected files: schemes (http:, file:, …), absolute or UNC paths, drive letters and `..` segments.
 * `data:` URIs are handled separately by callers.
 */
export function safeRelativePath(uri: string): string | null {
  let path: string;
  try { path = decodeURIComponent(uri); } catch { path = uri; }
  path = path.replaceAll("\\", "/").replace(/^(\.\/)+/, "");
  if (!path || path.includes("\0") || path.startsWith("/") || /^[a-z][a-z0-9+.-]*:/i.test(path)) return null;
  return path.split("/").some((part) => part === "..") ? null : path;
}

/** Match a referenced path against the selected files: exact path, suffix, then unique file name. */
export function resolveModelFile<T extends { name: string }>(files: T[], path: string): T | null {
  const wanted = path.toLowerCase();
  const exact = files.find((f) => f.name.toLowerCase() === wanted) ?? files.find((f) => f.name.toLowerCase().endsWith(`/${wanted}`));
  if (exact) return exact;
  const named = files.filter((f) => baseName(f.name).toLowerCase() === baseName(wanted));
  return named.length === 1 ? named[0] : null;
}

/** Pixel size of a PNG, JPEG or WebP header; null when unknown. */
export function imageSize(b: Uint8Array): { width: number; height: number } | null {
  if (b.length < 24) return null;
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b[0] === 0x89 && b[1] === 0x50) return { width: view.getUint32(16), height: view.getUint32(20) };
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const marker = b[i + 1];
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { height: view.getUint16(i + 5), width: view.getUint16(i + 7) };
      if (marker === 0xff || marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { i += marker === 0xff ? 1 : 2; continue; }
      i += 2 + view.getUint16(i + 2);
    }
    return null;
  }
  if (text(b.subarray(0, 4)) === "RIFF" && text(b.subarray(8, 12)) === "WEBP" && b.length >= 30) {
    const kind = text(b.subarray(12, 16));
    if (kind === "VP8X") return { width: 1 + b[24] + (b[25] << 8) + (b[26] << 16), height: 1 + b[27] + (b[28] << 8) + (b[29] << 16) };
    if (kind === "VP8 ") return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
    if (kind === "VP8L") { const bits = view.getUint32(21, true); return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 }; }
  }
  return null;
}

function dataUriBytes(uri: string): Uint8Array {
  const comma = uri.indexOf(",");
  const body = uri.slice(comma + 1);
  if (!uri.slice(0, comma).includes(";base64")) return new TextEncoder().encode(decodeURIComponent(body));
  const raw = atob(body); const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

const emptyStats = (bytes: number): StageModelStats => ({ meshes: 0, triangles: 0, vertices: 0, textures: 0, maxTextureSize: 0, bytes });

export function parseGlb(bytes: Uint8Array): { json: any; bin: Uint8Array | null } {
  if (bytes.length < 20 || text(bytes.subarray(0, 4)) !== "glTF") throw new Error("Not a GLB file (bad signature).");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(4, true) !== 2) throw new Error(`Unsupported GLB version ${view.getUint32(4, true)} (glTF 2.0 is required).`);
  if (view.getUint32(8, true) > bytes.length) throw new Error("GLB file is truncated.");
  let offset = 12; let json: any = null; let bin: Uint8Array | null = null;
  while (offset + 8 <= bytes.length) {
    const length = view.getUint32(offset, true); const type = view.getUint32(offset + 4, true);
    if (offset + 8 + length > bytes.length) throw new Error("GLB chunk is truncated.");
    const chunk = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === 0x4e4f534a) json = JSON.parse(text(chunk));
    else if (type === 0x004e4942) bin = chunk;
    offset += 8 + length;
  }
  if (!json) throw new Error("GLB file has no JSON chunk.");
  return { json, bin };
}

function inspectGltf(result: ModelInspection, files: ModelFile[], entry: ModelFile, json: any, bin: Uint8Array | null): void {
  if (!String(json?.asset?.version ?? "").startsWith("2")) result.errors.push("Only glTF 2.0 is supported.");
  for (const name of json.extensionsRequired ?? []) if (!SUPPORTED_REQUIRED.test(name)) {
    result.errors.push(/draco|meshopt/i.test(name) ? `This model uses ${name} mesh compression. Re-export it without compression.` : /basisu/i.test(name) ? "This model uses KTX2/Basis textures. Re-export with PNG or JPEG textures." : `Required glTF extension ${name} is not supported.`);
  }
  const folder = entry.name.includes("/") ? entry.name.slice(0, entry.name.lastIndexOf("/") + 1) : "";
  const external = (uri: string, what: string): Uint8Array | null => {
    const path = safeRelativePath(uri);
    if (!path) { result.errors.push(`Refused ${what} reference "${uri.slice(0, 80)}": only files you select can be used (no network or absolute paths).`); return null; }
    const file = resolveModelFile(files, folder + path) ?? resolveModelFile(files, path);
    if (!file) { (what === "buffer" ? result.errors : result.warnings).push(`Missing ${what} file: ${path}`); return null; }
    if (!result.used.includes(file.name)) result.used.push(file.name);
    return file.bytes;
  };
  const buffers: (Uint8Array | null)[] = (json.buffers ?? []).map((b: any) => b.uri === undefined ? bin : String(b.uri).startsWith("data:") ? dataUriBytes(b.uri) : external(String(b.uri), "buffer"));
  (json.buffers ?? []).forEach((b: any, i: number) => { if (buffers[i] && buffers[i]!.length < b.byteLength) result.errors.push("A model buffer is shorter than declared (corrupt or truncated)."); });
  for (const image of json.images ?? []) {
    let bytes: Uint8Array | null = null;
    if (typeof image.uri === "string") bytes = image.uri.startsWith("data:") ? dataUriBytes(image.uri) : external(image.uri, "texture");
    else {
      const view = json.bufferViews?.[image.bufferView]; const buffer = view ? buffers[view.buffer] : null;
      if (view && buffer) bytes = buffer.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength);
    }
    result.stats.textures++;
    const size = bytes ? imageSize(bytes) : null;
    if (size) result.stats.maxTextureSize = Math.max(result.stats.maxTextureSize, size.width, size.height);
  }
  for (const mesh of json.meshes ?? []) for (const primitive of mesh.primitives ?? []) {
    result.stats.meshes++;
    const position = json.accessors?.[primitive.attributes?.POSITION];
    const index = primitive.indices === undefined ? null : json.accessors?.[primitive.indices];
    const count = index?.count ?? position?.count ?? 0;
    result.stats.vertices += position?.count ?? 0;
    const mode = primitive.mode ?? 4;
    if (mode === 4) result.stats.triangles += Math.floor(count / 3); else if (mode === 5 || mode === 6) result.stats.triangles += Math.max(0, count - 2);
  }
  result.pointCloud = !result.stats.triangles && result.stats.vertices > 0;
  result.unlit = (json.materials ?? []).some((m: any) => m.extensions?.KHR_materials_unlit);
}

function inspectObj(result: ModelInspection, files: ModelFile[], entry: ModelFile): void {
  const libraries: string[] = [];
  for (const line of text(entry.bytes).split("\n")) {
    if (line.startsWith("v ")) result.stats.vertices++;
    else if (line.startsWith("f ")) result.stats.triangles += Math.max(1, line.trim().split(/\s+/).length - 3);
    else if (line.startsWith("o ") || line.startsWith("g ")) result.stats.meshes++;
    else if (line.startsWith("mtllib ")) libraries.push(line.slice(7).trim());
  }
  result.stats.meshes ||= 1;
  const use = (reference: string, what: string): ModelFile | null => {
    const path = safeRelativePath(reference);
    if (!path) { result.errors.push(`Refused ${what} reference "${reference.slice(0, 80)}" (no network or absolute paths).`); return null; }
    const file = resolveModelFile(files, path);
    if (!file) { result.warnings.push(`Missing ${what} file: ${path}. A plain material will be used.`); return null; }
    if (!result.used.includes(file.name)) result.used.push(file.name);
    return file;
  };
  for (const library of libraries) {
    const mtl = use(library, "material");
    if (!mtl) continue;
    for (const line of text(mtl.bytes).split("\n")) {
      const match = /^\s*(map_[A-Za-z]+|bump|disp)\s+(.+?)\s*$/.exec(line);
      if (!match) continue;
      const parts = match[2].split(/\s+/);
      const image = use(match[2].startsWith("-") ? parts[parts.length - 1] : match[2], "texture");
      if (!image) continue;
      result.stats.textures++;
      const size = imageSize(image.bytes);
      if (size) result.stats.maxTextureSize = Math.max(result.stats.maxTextureSize, size.width, size.height);
    }
  }
  if (!result.stats.triangles) result.errors.push("The OBJ file contains no faces.");
}

function inspectStl(result: ModelInspection, entry: ModelFile): void {
  const bytes = entry.bytes;
  const count = bytes.length >= 84 ? new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(80, true) : 0;
  if (bytes.length === 84 + count * 50) result.stats.triangles = count;
  else if (text(bytes.subarray(0, 5)).toLowerCase() === "solid") result.stats.triangles = text(bytes).split("facet normal").length - 1;
  result.stats.meshes = 1; result.stats.vertices = result.stats.triangles * 3;
  if (!result.stats.triangles) result.errors.push("The STL file contains no triangles or is truncated.");
}

function inspectPly(result: ModelInspection, entry: ModelFile): void {
  const header = text(entry.bytes.subarray(0, 8192));
  if (!header.startsWith("ply") || !header.includes("end_header")) { result.errors.push("Not a PLY file (missing header)."); return; }
  if (/property\s+\S+\s+f_dc_0/.test(header)) result.errors.push("This PLY is a Gaussian splat. Gaussian splat reconstruction is not supported; export a textured mesh instead.");
  result.stats.vertices = Number(/element vertex (\d+)/.exec(header)?.[1] ?? 0);
  result.stats.triangles = Number(/element face (\d+)/.exec(header)?.[1] ?? 0);
  result.stats.meshes = 1; result.pointCloud = !result.stats.triangles;
  if (!result.stats.vertices) result.errors.push("The PLY file contains no vertices.");
  else if (result.pointCloud) result.warnings.push("This PLY is a point cloud with no surfaces; it is shown as points and cannot be lit or aimed at.");
}

/** Validate a user selection (one model plus its companion files). Never throws. */
export function inspectModel(files: ModelFile[]): ModelInspection {
  const total = files.reduce((sum, f) => sum + f.bytes.length, 0);
  const result: ModelInspection = { format: null, entry: "", used: [], errors: [], warnings: [], stats: emptyStats(total), unlit: false, pointCloud: false };
  if (total > MODEL_LIMITS.maxBytes) { result.errors.push(`Selection is ${(total / 1048576).toFixed(0)} MB; the limit is ${MODEL_LIMITS.maxBytes / 1048576} MB. Decimate or split the model before importing.`); return result; }
  const order = ["glb", "gltf", "obj", "ply", "stl"];
  const candidates = files.filter((f) => MODEL_EXTENSIONS[extension(f.name)]).sort((a, b) => order.indexOf(extension(a.name)) - order.indexOf(extension(b.name)));
  if (!candidates.length) { result.errors.push("No supported model found. Choose a .glb (preferred), .gltf, .obj, .ply or .stl file."); return result; }
  const entry = candidates[0];
  if (candidates.filter((f) => extension(f.name) === extension(entry.name)).length > 1) result.warnings.push(`Several models selected; only ${entry.name} is imported.`);
  result.format = MODEL_EXTENSIONS[extension(entry.name)]; result.entry = entry.name; result.used = [entry.name];
  try {
    if (result.format === "glb") { const { json, bin } = parseGlb(entry.bytes); inspectGltf(result, files, entry, json, bin); }
    else if (result.format === "gltf") inspectGltf(result, files, entry, JSON.parse(text(entry.bytes)), null);
    else if (result.format === "obj") inspectObj(result, files, entry);
    else if (result.format === "stl") inspectStl(result, entry);
    else inspectPly(result, entry);
  } catch (error) {
    result.errors.push(`The model could not be read: ${error instanceof Error ? error.message : String(error)}`);
  }
  const s = result.stats;
  if (s.triangles > MODEL_LIMITS.maxTriangles) result.errors.push(`${s.triangles.toLocaleString("en-US")} triangles exceeds the ${MODEL_LIMITS.maxTriangles.toLocaleString("en-US")} limit. Decimate the mesh first.`);
  else if (s.triangles > MODEL_LIMITS.warnTriangles) result.warnings.push(`High complexity (${s.triangles.toLocaleString("en-US")} triangles). Consider mesh simplification or Low quality.`);
  if (s.maxTextureSize > MODEL_LIMITS.warnTexture) result.warnings.push(`Textures up to ${s.maxTextureSize} px. Consider limiting texture size.`);
  if (s.textures > MODEL_LIMITS.warnTextures) result.warnings.push(`${s.textures} textures may use a lot of graphics memory.`);
  if (total > MODEL_LIMITS.warnBytes) result.warnings.push(`Large asset (${(total / 1048576).toFixed(0)} MB); loading may take a while.`);
  if (result.unlit) result.warnings.push("Contains unlit materials (typical of scans): stage lights will not affect them unless “Respond to stage lights” is enabled.");
  return result;
}

/** One self-contained asset: single files are stored as-is, multi-file models as a store-only zip. */
export function packModel(files: ModelFile[], inspection: ModelInspection): { bytes: Uint8Array; bundle: boolean; entry: string } {
  const used = files.filter((f) => inspection.used.includes(f.name));
  if (used.length === 1) return { bytes: used[0].bytes, bundle: false, entry: used[0].name };
  // A fixed timestamp keeps the zip (and therefore the content hash used for deduplication) stable.
  const entries: Record<string, [Uint8Array, { level: 0; mtime: Date }]> = {};
  for (const f of [...used].sort((a, b) => a.name.localeCompare(b.name))) entries[safeRelativePath(f.name) ?? baseName(f.name)] = [f.bytes, { level: 0, mtime: new Date(1980, 0, 2) }];
  return { bytes: zipSync(entries), bundle: true, entry: inspection.entry };
}

export function unpackModel(bytes: Uint8Array, bundle: boolean, entry: string): ModelFile[] {
  if (!bundle) return [{ name: entry, bytes }];
  return Object.entries(unzipSync(bytes)).flatMap(([name, data]) => safeRelativePath(name) ? [{ name, bytes: data as Uint8Array }] : []);
}

/** Scale factor that makes one measured dimension of the model equal a known real length. */
export const referenceScale = (dimension: number, metres: number): number => dimension > 1e-9 && metres > 0 && Number.isFinite(metres) ? metres / dimension : 1;

/**
 * Non-destructive vertex-clustering decimation. Vertices sharing a grid cell collapse onto the first one
 * (so its UV/normal/colour is kept) and degenerate triangles are dropped. Returns a new index array.
 */
export function clusterIndices(positions: ArrayLike<number>, index: ArrayLike<number> | null, cells: number): Uint32Array {
  const vertexCount = Math.floor(positions.length / 3);
  const min = [Infinity, Infinity, Infinity]; const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < vertexCount * 3; i++) { const a = i % 3; if (positions[i] < min[a]) min[a] = positions[i]; if (positions[i] > max[a]) max[a] = positions[i]; }
  const cell = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / Math.max(2, cells) || 1;
  const first = new Map<string, number>(); const remap = new Uint32Array(vertexCount);
  for (let v = 0; v < vertexCount; v++) {
    const key = `${Math.floor((positions[v * 3] - min[0]) / cell)},${Math.floor((positions[v * 3 + 1] - min[1]) / cell)},${Math.floor((positions[v * 3 + 2] - min[2]) / cell)}`;
    let target = first.get(key);
    if (target === undefined) { first.set(key, v); target = v; }
    remap[v] = target;
  }
  const count = index ? index.length : vertexCount;
  const out = new Uint32Array(count); let n = 0;
  for (let i = 0; i + 2 < count; i += 3) {
    const a = remap[index ? index[i] : i]; const b = remap[index ? index[i + 1] : i + 1]; const c = remap[index ? index[i + 2] : i + 2];
    if (a !== b && b !== c && a !== c) { out[n++] = a; out[n++] = b; out[n++] = c; }
  }
  return out.slice(0, n);
}
