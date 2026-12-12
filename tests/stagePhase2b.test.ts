import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildModel, disposeModel, modelCacheSize, releaseModel, retainModel, modelKey } from "../src/lighting/stage/modelLoader";
import { clusterIndices, imageSize, inspectModel, packModel, referenceScale, safeRelativePath, unpackModel, type ModelFile } from "../src/lighting/stage/modelImport";
import { applyRegeneration, generatePlanObjects, newFloorPlan, planDistance, planRegeneration, planScale, planToStage, setSegmentLength, snapPlanPoint } from "../src/lighting/stage/floorPlan";
import { applyHomography, isValidQuad, orderQuad, rectifyPixels, solveHomography } from "../src/lighting/stage/homography";
import { pixelRay, projectPoint, referencePhotos, solveCamera, suggestAssociations, triangulate } from "../src/lighting/stage/multiPhoto";
import { CENTRELINE, DEFAULT_SNAP, fixtureStatus, formatLength, measurementText, mirrorPoint, mirrorSelection, quickMeasures, snapPosition } from "../src/lighting/stage/tools";
import { buildStagePackage, readStagePackage, remapAssets, sceneAssets } from "../src/lighting/stage/stagePackage";
import { VirtualStage } from "../src/lighting/stage/VirtualStage";
import { annotationToObject } from "../src/lighting/stage/capture";
import type { StageFixture, StageFloorPlan, StageModelRef, StageObject, StagePhotoAsset, StagePlanElement, StagePoint, StageReferencePhoto, VenueLayout } from "../src/lighting/stage/types";
import { zipSync } from "three/addons/libs/fflate.module.js";

// --- Fixtures -----------------------------------------------------------------

const encode = (value: string) => new TextEncoder().encode(value);

/** A real, minimal GLB: one quad (two triangles), 2 m wide and 1 m tall. */
function glb(mutate?: (json: any) => void): Uint8Array {
  const positions = new Float32Array([0, 0, 0, 2, 0, 0, 2, 1, 0, 0, 1, 0]);
  const indices = new Uint16Array([0, 1, 2, 0, 2, 3]);
  const bin = new Uint8Array(48 + 12);
  bin.set(new Uint8Array(positions.buffer), 0); bin.set(new Uint8Array(indices.buffer), 48);
  const json = {
    asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 4, type: "VEC3", min: [0, 0, 0], max: [2, 1, 0] }, { bufferView: 1, componentType: 5123, count: 6, type: "SCALAR" }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 48 }, { buffer: 0, byteOffset: 48, byteLength: 12 }],
    buffers: [{ byteLength: 60 }],
  } as any;
  mutate?.(json);
  let text = JSON.stringify(json); while (text.length % 4) text += " ";
  const jsonBytes = encode(text);
  const out = new Uint8Array(12 + 8 + jsonBytes.length + 8 + bin.length); const view = new DataView(out.buffer);
  out.set(encode("glTF"), 0); view.setUint32(4, 2, true); view.setUint32(8, out.length, true);
  view.setUint32(12, jsonBytes.length, true); view.setUint32(16, 0x4e4f534a, true); out.set(jsonBytes, 20);
  view.setUint32(20 + jsonBytes.length, bin.length, true); view.setUint32(24 + jsonBytes.length, 0x004e4942, true); out.set(bin, 28 + jsonBytes.length);
  return out;
}
const file = (name: string, bytes: Uint8Array | string): ModelFile => ({ name, bytes: typeof bytes === "string" ? encode(bytes) : bytes });
const png = (width: number, height: number) => { const b = new Uint8Array(32); b.set([0x89, 0x50, 0x4e, 0x47]); new DataView(b.buffer).setUint32(16, width); new DataView(b.buffer).setUint32(20, height); return b; };

const photo = (id = "photo-1", width = 1000, height = 800): StagePhotoAsset => ({ id, name: `${id}.jpg`, mimeType: "image/jpeg", assetId: `stage-image://${id}`, previewDataUrl: "data:image/jpeg;base64,AAAA", width, height, rotation: 0, crop: { x: 0, y: 0, width: 1, height: 1 }, zoom: 1, pan: { x: 0, y: 0 } });

const modelRef: StageModelRef = { assetId: "stage-image://model", hash: "model", name: "venue.glb", format: "glb", bundle: false, entry: "venue.glb", usage: "complete-venue", scan: true, unit: "m", upAxis: "y", heading: 0, scale: 1, nativeSize: { x: 20, y: 15, z: 5 } };

const object = (patch: Partial<StageObject> = {}): StageObject => ({ id: "o", type: "booth", name: "Booth", position: { x: 0, y: 2, z: 1 }, size: { x: 2, y: 1, z: 1 }, rotation: { x: 0, y: 0, z: 0 }, visible: true, ...patch });
const light = (patch: Partial<StageFixture> = {}): StageFixture => ({ id: "f", fixtureId: null, name: "Light", category: "par", kind: "par", mount: "truss", mountedToId: null, group: "", position: { x: 2, y: 1, z: 3 }, rotation: { x: 0, y: 0, z: 30 }, approximatePanRange: 540, approximateTiltRange: 270, target: { x: 1, y: 0, z: 0 }, beamAngle: 22, beamCount: 1, colourMixing: "rgb", ...patch });

// A 10 × 8 m room drawn at 100 px per metre on a 1200 × 1000 image.
const at = (x: number, y: number) => ({ x: x / 1200, y: y / 1000 });
const wallElement: StagePlanElement = { id: "walls", kind: "external-wall", label: "Wall", closed: true, points: [at(100, 100), at(1100, 100), at(1100, 900), at(100, 900)] };
const plan = (elements: StagePlanElement[] = [wallElement], calibrated = true): StageFloorPlan => ({
  ...newFloorPlan(photo("plan", 1200, 1000)), elements,
  calibration: calibrated ? { a: at(100, 950), b: at(1100, 950), distance: 10, unit: "m" } : null,
});

// --- Storage and a lighting service that only permits reads -------------------

const values = new Map<string, string>();
const previousStorage = globalThis.localStorage;
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => values.set(k, v), removeItem: (k: string) => values.delete(k) } });
afterAll(() => Object.defineProperty(globalThis, "localStorage", { configurable: true, value: previousStorage }));
beforeEach(() => values.clear());

const touched: string[] = [];
const lighting = new Proxy({}, {
  get(_target, property: string) {
    if (property === "getConfig") return () => ({ fixtures: [{ id: "physical-1", name: "Physical 1", defId: "x", universe: 0, address: 1 }], master: 1 });
    if (property === "defs") return [];
    touched.push(property);
    throw new Error(`Virtual stage touched lighting.${property}`);
  },
}) as never;

// --- 3D models ----------------------------------------------------------------

describe("model validation", () => {
  it("accepts a GLB and reports its complexity", () => {
    const result = inspectModel([file("quad.glb", glb())]);
    expect(result.errors).toEqual([]);
    expect(result.format).toBe("glb");
    expect(result.stats).toMatchObject({ meshes: 1, triangles: 2, vertices: 4, textures: 0 });
  });
  it("accepts a multi-file glTF and packs it into one stable, self-contained asset", () => {
    const gltf = { asset: { version: "2.0" }, buffers: [{ uri: "data.bin", byteLength: 4 }], images: [{ uri: "textures/wall.png" }] };
    const files = [file("scene.gltf", JSON.stringify(gltf)), file("data.bin", new Uint8Array(4)), file("wall.png", png(5000, 10)), file("unrelated.png", png(1, 1))];
    const result = inspectModel(files);
    expect(result.errors).toEqual([]);
    expect(result.used).toEqual(["scene.gltf", "data.bin", "wall.png"]);
    expect(result.stats.maxTextureSize).toBe(5000);
    expect(result.warnings.join()).toContain("5000");
    const first = packModel(files, result); const second = packModel([...files].reverse(), result);
    expect(first.bundle).toBe(true);
    expect(second.bytes).toEqual(first.bytes);
    expect(unpackModel(first.bytes, true, first.entry).map((f) => f.name).sort()).toEqual(["data.bin", "scene.gltf", "wall.png"]);
  });
  it("warns about missing textures but fails on a missing buffer", () => {
    const missing = inspectModel([file("a.gltf", JSON.stringify({ asset: { version: "2.0" }, images: [{ uri: "gone.png" }] }))]);
    expect(missing.errors).toEqual([]);
    expect(missing.warnings.join()).toContain("Missing texture file: gone.png");
    const broken = inspectModel([file("a.gltf", JSON.stringify({ asset: { version: "2.0" }, buffers: [{ uri: "gone.bin", byteLength: 4 }] }))]);
    expect(broken.errors.join()).toContain("Missing buffer file");
  });
  it("refuses remote, absolute and escaping references", () => {
    for (const uri of ["https://example.com/a.png", "file:///c:/secret.png", "/etc/passwd", "..%2F..%2Fsecret.png", "C:\\secret.png", "\\\\server\\share\\a.png"]) {
      expect(safeRelativePath(uri)).toBeNull();
      const result = inspectModel([file("a.gltf", JSON.stringify({ asset: { version: "2.0" }, images: [{ uri }] }))]);
      expect(result.errors.join()).toContain("Refused texture reference");
    }
    expect(safeRelativePath("./textures/a%20b.png")).toBe("textures/a b.png");
  });
  it("rejects corrupt, unsupported and compressed models without throwing", () => {
    expect(inspectModel([file("bad.glb", "not a glb at all, honestly")]).errors.join()).toContain("could not be read");
    expect(inspectModel([file("cut.glb", glb().slice(0, 40))]).errors.length).toBeGreaterThan(0);
    expect(inspectModel([file("model.fbx", "x")]).errors.join()).toContain("No supported model");
    expect(inspectModel([file("d.glb", glb((j) => { j.extensionsRequired = ["KHR_draco_mesh_compression"]; }))]).errors.join()).toContain("without compression");
    expect(inspectModel([file("s.ply", "ply\nformat ascii 1.0\nelement vertex 1\nproperty float x\nproperty float f_dc_0\nend_header\n0 0\n")]).errors.join()).toContain("Gaussian splat");
    expect(inspectModel([file("e.obj", "v 0 0 0\n")]).errors.join()).toContain("no faces");
  });
  it("reads image sizes from headers", () => {
    expect(imageSize(png(640, 480))).toEqual({ width: 640, height: 480 });
    expect(imageSize(new Uint8Array(30))).toBeNull();
  });
});

describe("model scale, orientation and disposal", () => {
  const options = { unit: "m" as const, upAxis: "y" as const, heading: 0, scale: 1 };
  it("loads a GLB centred, with stage dimensions in metres", async () => {
    const built = await buildModel([file("q.glb", glb())], "q.glb", "glb", options);
    expect(built.size.x).toBeCloseTo(2); expect(built.size.z).toBeCloseTo(1); expect(built.size.y).toBeCloseTo(.01);
  });
  it("applies units, a reference scale, heading and the up axis", async () => {
    const files = [file("q.glb", glb())];
    const centimetres = await buildModel(files, "q.glb", "glb", { ...options, unit: "cm", scale: referenceScale(.02, 4) });
    expect(centimetres.size.x).toBeCloseTo(4); expect(centimetres.size.z).toBeCloseTo(2);
    const turned = await buildModel(files, "q.glb", "glb", { ...options, heading: 90 });
    expect(turned.size.y).toBeCloseTo(2); expect(turned.size.x).toBeCloseTo(.01);
    const zUp = await buildModel(files, "q.glb", "glb", { ...options, upAxis: "z" });
    expect(zUp.size.y).toBeCloseTo(1); expect(zUp.size.z).toBeCloseTo(.01);
  });
  it("loads OBJ and ASCII STL", async () => {
    const obj = "v 0 0 0\nv 1 0 0\nv 1 1 0\nf 1 2 3\n";
    expect(inspectModel([file("t.obj", obj)]).stats.triangles).toBe(1);
    expect((await buildModel([file("t.obj", obj)], "t.obj", "obj", options)).size.x).toBeCloseTo(1);
    const stl = "solid t\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 3 0 0\nvertex 0 3 0\nendloop\nendfacet\nendsolid t\n";
    expect((await buildModel([file("t.stl", stl)], "t.stl", "stl", { ...options, upAxis: "z" })).size).toMatchObject({ x: 3, y: 3 });
  });
  it("loads an ASCII PLY mesh and a multi-file glTF through the loaders", async () => {
    const ply = "ply\nformat ascii 1.0\nelement vertex 3\nproperty float x\nproperty float y\nproperty float z\nelement face 1\nproperty list uchar int vertex_indices\nend_header\n0 0 0\n2 0 0\n0 2 0\n3 0 1 2\n";
    expect((await buildModel([file("t.ply", ply)], "t.ply", "ply", { ...options, upAxis: "z" })).size).toMatchObject({ x: 2, y: 2 });
    // three reports download progress with this DOM class, which Node lacks.
    vi.stubGlobal("ProgressEvent", class extends Event {});
    const data = new Uint8Array(new Float32Array([0, 0, 0, 4, 0, 0, 0, 1, 0]).buffer);
    const gltf = JSON.stringify({ asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }], accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [0, 0, 0], max: [4, 1, 0] }], bufferViews: [{ buffer: 0, byteLength: data.length }], buffers: [{ uri: "m.bin", byteLength: data.length }] });
    const built = await buildModel([file("m.gltf", gltf), { name: "m.bin", bytes: data }], "m.gltf", "gltf", options);
    expect(built.size.x).toBeCloseTo(4);
  });
  it("disposes geometry and materials", async () => {
    const built = await buildModel([file("q.glb", glb())], "q.glb", "glb", options);
    const disposed: string[] = [];
    built.group.traverse((child: any) => { child.geometry?.addEventListener("dispose", () => disposed.push("geometry")); child.material?.addEventListener?.("dispose", () => disposed.push("material")); });
    disposeModel(built.group);
    expect(disposed).toEqual(["geometry", "material"]);
  });
  it("reports a missing asset and evicts it once no viewport holds it", async () => {
    vi.useFakeTimers();
    const entry = retainModel(modelRef);
    expect(retainModel(modelRef)).toBe(entry);
    await vi.waitFor(() => expect(entry.error).toContain("not stored on this machine"));
    releaseModel(modelKey(modelRef)); releaseModel(modelKey(modelRef));
    vi.advanceTimersByTime(6000);
    expect(modelCacheSize()).toBe(0);
    vi.useRealTimers();
  });
  it("simplifies by clustering without producing degenerate triangles", () => {
    const positions: number[] = []; const index: number[] = []; const n = 20;
    for (let y = 0; y <= n; y++) for (let x = 0; x <= n; x++) positions.push(x / n, y / n, 0);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const a = y * (n + 1) + x; index.push(a, a + 1, a + n + 2, a, a + n + 2, a + n + 1); }
    const reduced = clusterIndices(positions, index, 4);
    expect(reduced.length).toBeGreaterThan(0);
    expect(reduced.length).toBeLessThan(index.length / 4);
    for (let i = 0; i < reduced.length; i += 3) expect(new Set(reduced.slice(i, i + 3)).size).toBe(3);
  });
});

// --- Floor plans --------------------------------------------------------------

describe("floor plan calibration and geometry", () => {
  it("is clearly uncalibrated until a known distance is set", () => {
    expect(planScale(plan([wallElement], false)).calibrated).toBe(false);
    expect(generatePlanObjects(plan([wallElement], false)).unresolved.join()).toContain("not calibrated");
    expect(planScale(plan()).metresPerPixel).toBeCloseTo(.01);
    expect(planScale({ ...plan(), calibration: { a: at(0, 0), b: at(1000, 0), distance: 10, unit: "ft" } }).metresPerPixel).toBeCloseTo(.003048);
  });
  it("maps the plan onto stage axes, honouring origin and rotation", () => {
    const p = plan([], true);
    expect(planToStage(at(700, 500), { ...p, origin: at(600, 500) })).toEqual({ x: expect.closeTo(1), y: expect.closeTo(0) });
    const turned = planToStage(at(700, 500), { ...p, origin: at(600, 500), rotation: 90 });
    expect(turned.x).toBeCloseTo(0); expect(turned.y).toBeCloseTo(-1);
  });
  it("extrudes a closed wall run into editable walls", () => {
    const geometry = generatePlanObjects(plan());
    expect(geometry.objects).toHaveLength(4);
    expect(geometry.room).toEqual({ width: 11, depth: 9, height: 3.5 });
    const [back, right] = geometry.objects;
    expect(back).toMatchObject({ type: "wall", provenance: "floor-plan", dimensionSource: "calibrated", position: { x: 0, y: 4, z: 1.5 } });
    expect(back.size.x).toBeCloseTo(10.15);
    expect(Math.abs(right.rotation.z)).toBeCloseTo(90);
  });
  it("generates stage, booth, openings, truss, stands and zones", () => {
    const area = (id: string, kind: StagePlanElement["kind"]): StagePlanElement => ({ id, kind, label: "", points: [at(400, 200), at(800, 200), at(800, 400), at(400, 400)] });
    const geometry = generatePlanObjects(plan([
      area("s", "stage"), area("b", "dj-booth"), area("z", "audience-area"),
      { id: "d", kind: "door", label: "", points: [at(100, 400), at(100, 500)] },
      { id: "t", kind: "truss", label: "", points: [at(300, 300), at(900, 300)] },
      { id: "c", kind: "column", label: "", points: [at(300, 700)] },
      { id: "x", kind: "stage", label: "Bow tie", points: [at(0, 0), at(100, 100), at(100, 0), at(0, 100)] },
    ]));
    expect(geometry.objects.map((o) => o.type)).toEqual(["platform", "booth", "zone", "door", "truss", "column"]);
    expect(geometry.stage).toEqual({ width: 4, depth: 2, height: .6 });
    expect(geometry.objects[0].outline).toHaveLength(4);
    expect(geometry.objects[3].size.z).toBe(2.1);
    expect(geometry.objects[4].size.x).toBeCloseTo(6);
    expect(geometry.unresolved.join()).toContain("Bow tie");
  });
  it("edits measured lengths and snaps to endpoints, angles and grid", () => {
    const p = plan();
    expect(planDistance(wallElement.points[0], wallElement.points[1], p)).toBeCloseTo(10);
    const longer = setSegmentLength(wallElement, 0, 12, p);
    expect(planDistance(longer.points[0], longer.points[1], p)).toBeCloseTo(12);
    expect(planDistance(longer.points[1], longer.points[2], p)).toBeCloseTo(8);
    const all = { endpoint: true, angle: true, grid: false };
    expect(snapPlanPoint(at(105, 104), p, all)).toEqual(wallElement.points[0]);
    const angled = snapPlanPoint(at(600, 530), p, all, at(300, 500));
    expect(angled.y * 1000).toBeCloseTo(500);
    const gridded = snapPlanPoint(at(627, 480), { ...p, origin: at(600, 500) }, { endpoint: false, angle: false, grid: true });
    expect(gridded.x * 1200).toBeCloseTo(650);
  });
  it("preserves hand edits and deletions when regenerating", () => {
    const first = generatePlanObjects(plan()).objects;
    const edited = { ...first[0], position: { ...first[0].position, x: 3 } };
    const existing = [edited, first[1], first[3], object({ id: "manual" })];
    const next = generatePlanObjects({ ...plan(), defaults: { ...plan().defaults, wallHeight: 4 } }).objects;
    const ids = first.map((o) => o.id);
    const preview = planRegeneration(existing, next, ids);
    expect(preview.edited.map((o) => o.id)).toEqual([first[0].id]);
    expect(preview.deletedByUser.map((o) => o.id)).toEqual([first[2].id]);
    expect(preview.update).toHaveLength(2);
    const kept = applyRegeneration(existing, next, ids, false);
    expect(kept.find((o) => o.id === first[0].id)!.position.x).toBe(3);
    expect(kept.some((o) => o.id === first[2].id)).toBe(false);
    expect(kept.find((o) => o.id === first[1].id)!.size.z).toBe(4);
    expect(kept.some((o) => o.id === "manual")).toBe(true);
    const replaced = applyRegeneration(existing, next, ids, true);
    expect(replaced.find((o) => o.id === first[0].id)!.position.x).toBe(0);
    expect(replaced.some((o) => o.id === first[2].id)).toBe(true);
  });
});

// --- Perspective correction ---------------------------------------------------

describe("perspective-correct textures", () => {
  const quad = [{ x: .8, y: .9 }, { x: .2, y: .1 }, { x: .9, y: .2 }, { x: .1, y: .8 }];
  it("orders corners whatever order they were clicked in", () => {
    expect(orderQuad(quad)).toEqual([{ x: .2, y: .1 }, { x: .9, y: .2 }, { x: .8, y: .9 }, { x: .1, y: .8 }]);
  });
  it("rejects degenerate and concave selections", () => {
    expect(isValidQuad(quad)).toBe(true);
    expect(isValidQuad([{ x: 0, y: 0 }, { x: .5, y: .5 }, { x: 1, y: 1 }, { x: 0, y: 1 }])).toBe(false);
    expect(isValidQuad([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: .3, y: .3 }, { x: 0, y: 1 }])).toBe(false);
    expect(isValidQuad(quad.slice(0, 3))).toBe(false);
    expect(rectifyPixels({ data: new Uint8ClampedArray(16), width: 2, height: 2 }, [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }], 2, 2)).toBeNull();
  });
  it("solves a homography that maps the corners and recovers a keystoned colour split", () => {
    const from = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
    const to = [{ x: 2, y: 1 }, { x: 9, y: 2 }, { x: 8, y: 9 }, { x: 1, y: 8 }];
    const h = solveHomography(from, to)!;
    from.forEach((p, i) => { const mapped = applyHomography(h, p); expect(mapped.x).toBeCloseTo(to[i].x); expect(mapped.y).toBeCloseTo(to[i].y); });
    // Left half red, right half blue.
    const width = 100; const data = new Uint8ClampedArray(width * width * 4);
    for (let y = 0; y < width; y++) for (let x = 0; x < width; x++) data.set(x < 50 ? [255, 0, 0, 255] : [0, 0, 255, 255], (y * width + x) * 4);
    const out = rectifyPixels({ data, width, height: width }, [{ x: .2, y: .2 }, { x: .8, y: .1 }, { x: .8, y: .9 }, { x: .2, y: .8 }], 20, 20)!;
    expect([...out.slice(0, 3)]).toEqual([255, 0, 0]);
    expect([...out.slice(19 * 4, 19 * 4 + 3)]).toEqual([0, 0, 255]);
  });
  it("gives four-corner captures a perspective quad and leaves other outlines on the legacy crop", () => {
    const layout = { room: { width: 10, depth: 8, height: 4 }, stage: { width: 6, depth: 3, height: .4 }, capture: { sourcePhoto: { id: "p" } } } as VenueLayout;
    const annotation = { id: "a", type: "stage-floor" as const, shape: "quad" as const, label: "Floor", visible: true, points: quad };
    expect(annotationToObject(annotation, layout)!.material).toMatchObject({ face: "top", quad: orderQuad(quad) });
    expect(annotationToObject({ ...annotation, points: quad.slice(0, 3) }, layout)!.material!.quad).toBeUndefined();
  });
});

// --- Multiple photographs -----------------------------------------------------

describe("multi-photo cameras and associations", () => {
  const truth = { position: { x: 3, y: -9, z: 3.5 }, target: { x: 0, y: 1, z: 1 }, fieldOfView: 50 };
  const aspect = 1.5;
  const world: StagePoint[] = [{ x: -3, y: 0, z: 0 }, { x: 3, y: 0, z: 0 }, { x: 3, y: 4, z: 0 }, { x: -3, y: 4, z: 0 }, { x: -3, y: 4, z: 3 }, { x: 3, y: 4, z: 3 }, { x: 0, y: 2, z: 1.5 }];
  it("projects consistently with its rays", () => {
    const image = projectPoint(world[6], truth, aspect)!;
    const ray = pixelRay(image, truth, aspect);
    const t = (world[6].y - ray.origin.y) / ray.direction.y;
    expect(ray.origin.x + ray.direction.x * t).toBeCloseTo(world[6].x);
    expect(ray.origin.z + ray.direction.z * t).toBeCloseTo(world[6].z);
    expect(projectPoint({ x: 3, y: -20, z: 1 }, truth, aspect)).toBeNull();
  });
  it("recovers a camera from manual correspondences", () => {
    const points = world.map((w) => ({ world: w, image: projectPoint(w, truth, aspect)! }));
    const solved = solveCamera(points, { position: { x: 0, y: -8, z: 2 }, target: { x: 0, y: 2, z: 1 }, fieldOfView: 60 }, aspect)!;
    expect(solved.reliable).toBe(true);
    expect(solved.camera.position.x).toBeCloseTo(3, 1);
    expect(solved.camera.position.y).toBeCloseTo(-9, 1);
    expect(solved.camera.fieldOfView).toBeCloseTo(50, 0);
  });
  it("declines insufficient, collinear or contradictory correspondences", () => {
    const initial = { position: { x: 0, y: -8, z: 2 }, target: { x: 0, y: 2, z: 1 }, fieldOfView: 60 };
    const points = world.map((w) => ({ world: w, image: projectPoint(w, truth, aspect)! }));
    expect(solveCamera(points.slice(0, 3), initial, aspect)).toBeNull();
    expect(solveCamera([0, 1, 2, 3].map((i) => ({ world: { x: i, y: 0, z: 0 }, image: { x: i / 10, y: .5 } })), initial, aspect)).toBeNull();
    const nonsense = points.map((p, i) => ({ world: p.world, image: points[(i + 3) % points.length].image }));
    expect(solveCamera(nonsense, initial, aspect)!.reliable).toBe(false);
  });
  it("triangulates a point seen from two cameras and refuses parallel rays", () => {
    const side = { position: { x: -10, y: 0, z: 2 }, target: { x: 0, y: 2, z: 1 }, fieldOfView: 55 };
    const result = triangulate(pixelRay(projectPoint(world[6], truth, aspect)!, truth, aspect), pixelRay(projectPoint(world[6], side, aspect)!, side, aspect))!;
    expect(result.gap).toBeLessThan(.001);
    expect(result.point.y).toBeCloseTo(2);
    const ray = pixelRay({ x: .5, y: .5 }, truth, aspect);
    expect(triangulate(ray, ray)).toBeNull();
  });
  it("suggests, but never applies, associations with existing objects", () => {
    const layout = { objects: [object({ id: "booth", position: world[6] }), object({ id: "far", position: { x: -5, y: 5, z: 0 } })], fixtures: [] } as unknown as VenueLayout;
    const suggestions = suggestAssociations(projectPoint(world[6], truth, aspect)!, layout, truth, aspect, "object");
    expect(suggestions.map((s) => s.id)).toEqual(["booth"]);
    expect(layout.objects).toHaveLength(2);
  });
  it("persists several photos with independent cameras over one scene", () => {
    const stage = new VirtualStage(lighting);
    stage.create("Empty custom venue");
    const reference = (id: string, x: number): StageReferencePhoto => ({ id, name: id, viewpoint: "left", photo: photo(id), camera: { position: { x, y: -6, z: 2 }, target: { x: 0, y: 0, z: 1 }, fieldOfView: 55, cameraHeight: 2, approximate: true, overlayOpacity: .5 }, calibration: "default", annotations: [], measurements: [], controlPoints: [], visible: true });
    stage.addReference(reference("a", -4)); stage.addReference(reference("b", 4));
    const booth = stage.addObject("booth", "Booth");
    for (const id of ["a", "b"]) stage.updateReference(id, { annotations: [{ id: `${id}-1`, type: "dj-booth", shape: "polygon", label: "Booth", visible: true, points: [], objectId: booth.id }] });
    stage.updateReferenceCamera("a", { position: { x: -7, y: -3, z: 2 }, target: { x: 0, y: 0, z: 1 }, fieldOfView: 40 });
    const reopened = new VirtualStage(lighting).active();
    expect(referencePhotos(reopened).map((r) => r.camera.position.x)).toEqual([-7, 4]);
    expect(reopened.references!.map((r) => r.calibration)).toEqual(["manual", "default"]);
    expect(reopened.objects).toHaveLength(1);
    expect(reopened.references!.every((r) => r.annotations[0].objectId === booth.id)).toBe(true);
    stage.setSurfaceMaterial(booth.id, { sourceImageId: "b" });
    expect(stage.texturedBy("b").map((o) => o.id)).toEqual([booth.id]);
    stage.removeReference("b");
    expect(stage.active().objects).toHaveLength(1);
  });
});

// --- Tools --------------------------------------------------------------------

describe("snapping, mirroring, status and measurement", () => {
  const layout = {
    room: { width: 12, depth: 10, height: 4 }, stage: { width: 6, depth: 3, height: .5 }, grid: .5, fixtures: [],
    objects: [
      object({ id: "truss", type: "truss", name: "Truss", position: { x: 0, y: 1, z: 3 }, size: { x: 6, y: .3, z: .3 } }),
      object({ id: "wall", type: "wall", name: "Wall", position: { x: 0, y: 4, z: 1.5 }, size: { x: 8, y: .2, z: 3 } }),
      object({ id: "stand", type: "stand", name: "Stand", position: { x: -4, y: -2, z: 1 }, size: { x: 1, y: 1, z: 2 } }),
    ],
  } as unknown as VenueLayout;
  const only = (key: keyof typeof DEFAULT_SNAP) => ({ ...DEFAULT_SNAP, grid: false, [key]: true });
  const size = { x: .5, y: .5, z: .4 };
  it("keeps the previous grid-only behaviour by default", () => {
    expect(snapPosition({ x: 1.2, y: .8, z: 2.2 }, size, layout, null).point).toEqual({ x: 1, y: 1, z: 2 });
  });
  it("places finely with a smaller grid step, grid off and typed values, moving only the dragged axis", () => {
    const stage = new VirtualStage(lighting);
    stage.create("Empty custom venue");
    const id = stage.addObject("booth", "Booth").id;
    const at = () => stage.active().objects.find((o) => o.id === id)!.position;
    const move = (patch: Partial<StagePoint>) => stage.updateObject(id, { position: { ...at(), ...patch } });
    stage.exactly(() => move({ x: 1.23, y: .87, z: 1.13 }));
    expect(at()).toEqual({ x: 1.23, y: .87, z: 1.13 });
    move({ x: 1.31 });
    expect(at()).toEqual({ x: 1.5, y: .87, z: 1.13 });
    stage.setGrid(.05);
    move({ x: 1.32 });
    expect(at().x).toBeCloseTo(1.3);
    stage.setGrid(null);
    move({ x: 1.327 });
    expect(at()).toEqual({ x: 1.327, y: .87, z: 1.13 });
  });
  it("nudges by exact offsets, treating a held key as one undo step", () => {
    const stage = new VirtualStage(lighting);
    stage.create("Empty custom venue");
    const id = stage.addObject("booth", "Booth").id;
    const x = () => stage.active().objects.find((o) => o.id === id)!.position.x;
    const start = x();
    stage.nudge("object", id, { x: .01, y: 0, z: 0 });
    stage.nudge("object", id, { x: .01, y: 0, z: 0 }, true);
    stage.nudge("object", id, { x: .01, y: 0, z: 0 }, true);
    expect(x()).toBeCloseTo(start + .03);
    stage.undo();
    expect(x()).toBe(start);
    expect(stage.snapSuspended).toBe(false);
  });
  it("snaps to truss, wall, stand, ends, centres, guides and floor", () => {
    expect(snapPosition({ x: 1.23, y: 1.4, z: 2.9 }, size, layout, null, only("truss")).point).toMatchObject({ x: expect.closeTo(1.23), y: 1, z: expect.closeTo(2.65) });
    expect(snapPosition({ x: 1, y: 3.7, z: 1 }, size, layout, null, only("wall")).point.y).toBeCloseTo(3.65);
    expect(snapPosition({ x: -3.8, y: -2.1, z: 1 }, size, layout, null, only("stand")).point).toMatchObject({ x: -4, y: -2, z: expect.closeTo(2.2) });
    expect(snapPosition({ x: 2.8, y: 1.2, z: 3 }, size, layout, null, only("endpoints")).point).toMatchObject({ x: 3, y: 1 });
    expect(snapPosition({ x: -3.7, y: -1.8, z: 1 }, size, layout, null, only("centres")).point).toMatchObject({ x: -4, y: -2 });
    expect(snapPosition({ x: .2, y: -4, z: 1 }, size, layout, null, only("guides")).point.x).toBe(0);
    expect(snapPosition({ x: 2, y: 2, z: .35 }, size, layout, null, only("floor")).point.z).toBeCloseTo(.2);
  });
  it("mirrors with orientation and mounting, never copying patch links", () => {
    expect(mirrorPoint({ x: 2, y: 1, z: 3 }, CENTRELINE)).toEqual({ x: -2, y: 1, z: 3 });
    expect(mirrorPoint({ x: 2, y: 1, z: 3 }, { point: { x: 0, y: 0 }, angle: 90 })).toMatchObject({ x: 2, y: -1 });
    const source = { ...layout, fixtures: [light({ fixtureId: "physical-1", mountedToId: "truss", position: { x: 2, y: 1, z: 3 } }), light({ id: "g", mount: "stand", mountedToId: "stand", position: { x: -4, y: -2, z: 2.2 } })] };
    let n = 0;
    const result = mirrorSelection(source, ["f", "g"], [], CENTRELINE, () => `copy-${n++}`);
    expect(result.fixtures[0]).toMatchObject({ fixtureId: null, mountedToId: "truss", position: { x: -2, y: 1, z: 3 }, rotation: { z: 150 }, target: { x: -1, y: 0, z: 0 } });
    expect(result.fixtures[1]).toMatchObject({ mount: "custom", mountedToId: null });
    expect(result.warnings.join()).toContain("nothing to mount to");
    const together = mirrorSelection(source, ["g"], ["stand"], CENTRELINE, () => `copy-${n++}`);
    expect(together.fixtures[0].mountedToId).toBe(together.objects[0].id);
  });
  it("distinguishes patched, virtual, unassigned and invalid fixtures", () => {
    const patched = new Set(["physical-1"]);
    expect(fixtureStatus(light({ fixtureId: "physical-1" }), patched, layout).kind).toBe("patched");
    expect(fixtureStatus(light(), patched, layout).kind).toBe("virtual");
    expect(fixtureStatus(light({ unassigned: true }), patched, layout).kind).toBe("unassigned");
    for (const bad of [light({ fixtureId: "gone" }), light({ unresolvedPatch: true }), light({ mountedToId: "gone" })]) expect(fixtureStatus(bad, patched, layout).kind).toBe("invalid");
  });
  it("labels estimated measurements and supports imperial units", () => {
    expect(formatLength(3.048, "imperial")).toBe("10′ 0″");
    expect(measurementText({ a: { x: 0, y: 0, z: 0 }, b: { x: 3, y: 4, z: 0 }, source: "estimated" })).toBe("≈ 5.00 m");
    const measured = quickMeasures(layout, [], ["truss"]);
    expect(measured.find((m) => m.label === "Stage width")).toMatchObject({ metres: 6, source: "estimated" });
    expect(measured.find((m) => m.label === "Truss footprint width")!.metres).toBeCloseTo(6);
  });
});

// --- Hybrid stages, safety, portability and compatibility ---------------------

describe("hybrid stages and virtual-only safety", () => {
  it("combines templates, plans, models and rigs without touching physical lighting", () => {
    touched.length = 0;
    const stage = new VirtualStage(lighting);
    stage.create("Empty custom venue");
    stage.addTemplate("Mobile DJ booth");
    const before = stage.active().objects.length;
    stage.applyFloorPlan(plan());
    const venue = stage.addModel(modelRef, "Scan", { x: 20, y: 15, z: 5 });
    const rigSource = stage.addObject("stand", "Stand");
    const rig = stage.saveRig("Rig", [rigSource.id], [stage.active().fixtures[0].id])!;
    stage.insertRig(rig.id);
    stage.addProxy("wall", "Wall proxy");
    stage.addMeasurement({ a: { x: 0, y: 0, z: 0 }, b: { x: 1, y: 0, z: 0 }, label: "m", source: "estimated", visible: true });
    stage.applyMirror(stage.previewMirror(stage.active().fixtures.map((f) => f.id), [], CENTRELINE));
    stage.renderState();
    const layout = stage.active();
    expect(layout.objects.length).toBeGreaterThan(before + 4);
    expect(layout.room.width).toBeGreaterThanOrEqual(20);
    expect(venue.aimable).toBe(false);
    expect(new Set(layout.objects.map((o) => o.provenance))).toEqual(new Set(["template", "floor-plan", "model", "manual", "rig"]));
    expect(layout.fixtures.every((f) => f.fixtureId === null)).toBe(true);
    expect(touched).toEqual([]);
    const instance = layout.objects.find((o) => o.rigInstance)!.rigInstance!.id;
    stage.removeRigInstance(instance);
    expect(stage.active().objects.some((o) => o.rigInstance)).toBe(false);
  });
  it("saves a model to the library and inserts it again", () => {
    const stage = new VirtualStage(lighting);
    const added = stage.addModel({ ...modelRef, usage: "speaker", scan: false }, "Speaker", { x: .5, y: .5, z: 1 });
    stage.saveToLibrary(added.id, "My speaker");
    expect(new VirtualStage(lighting).listLibrary().map((i) => i.name)).toEqual(["My speaker"]);
    const again = stage.insertLibraryItem(stage.listLibrary()[0].id)!;
    expect(again.model!.assetId).toBe(modelRef.assetId);
    expect(again.id).not.toBe(added.id);
  });
  it("keeps model scenes after a reload and reports storage that is full", () => {
    const stage = new VirtualStage(lighting);
    stage.addModel(modelRef, "Scan", { x: 20, y: 15, z: 5 });
    expect(new VirtualStage(lighting).active().objects.some((o) => o.model?.hash === "model")).toBe(true);
    const set = localStorage.setItem;
    localStorage.setItem = () => { throw new Error("QuotaExceededError"); };
    stage.addObject("chair", "Chair");
    expect(stage.storageError).toContain("could not be saved");
    localStorage.setItem = set;
    stage.addObject("chair", "Chair");
    expect(stage.storageError).toBeNull();
  });
  it("loads a Phase 2A scene unchanged", () => {
    values.set("dbdj.virtual-stage.v1", JSON.stringify({ version: 2, activeId: "old", layouts: [{ version: 2, id: "old", name: "Old", room: { width: 10, depth: 10, height: 4 }, stage: { width: 6, depth: 3, height: .4 }, fixtures: [light()], objects: [object({ material: { sourceImageId: "p", crop: { x: 0, y: 0, width: 1, height: 1 } } })], cameras: [], background: "#000000", haze: .2, ambient: .1, grid: .5, updatedAt: 1, capture: { schemaVersion: 1, method: "quick-photo", setupType: "custom", sourcePhoto: photo("p"), annotations: [], measurements: [], dimensions: {}, unresolvedIssues: [] } }] }));
    const layout = new VirtualStage(lighting).active();
    expect(layout.name).toBe("Old");
    expect(layout.references).toBeUndefined();
    expect(layout.shell).toBeUndefined();
    expect(layout.objects[0].material!.quad).toBeUndefined();
  });
});

describe("portable stage packages", () => {
  const assets: Record<string, Uint8Array> = { "stage-image://model": encode("model bytes"), "stage-image://p": encode("photo bytes") };
  const scene = (): VenueLayout => {
    const stage = new VirtualStage(lighting);
    stage.create("Empty custom venue");
    stage.addModel(modelRef, "Scan", { x: 20, y: 15, z: 5 });
    stage.addReference({ id: "r", name: "r", viewpoint: "front", photo: photo("p"), camera: { position: { x: 0, y: -5, z: 2 }, target: { x: 0, y: 0, z: 1 }, fieldOfView: 50, cameraHeight: 2, approximate: true, overlayOpacity: .5 }, calibration: "default", annotations: [], measurements: [], controlPoints: [], visible: true });
    stage.addFixture("physical-1", "Linked");
    stage.addFixture(null, "Virtual");
    return stage.active();
  };
  const build = (layout: VenueLayout, includeOriginals = true, load: (id: string) => Promise<Uint8Array | null> = async (id) => assets[id] ?? null) =>
    buildStagePackage({ layout, rigs: [], patch: [{ id: "physical-1", name: "Physical 1" }, { id: "physical-2", name: "Unused" }], includeOriginals, appVersion: "test", load });

  it("round-trips the scene and its assets, deduplicating by content", async () => {
    const layout = scene();
    expect(sceneAssets(layout).map((a) => a.kind).sort()).toEqual(["model", "photo"]);
    const built = await build(layout);
    expect(built.missing).toEqual([]);
    const read = await readStagePackage(built.bytes);
    expect(read.assets.map((a) => new TextDecoder().decode(a.bytes)).sort()).toEqual(["model bytes", "photo bytes"]);
    expect(read.scene.fixtureReferences).toEqual([{ id: "physical-1", name: "Physical 1" }]);
    const mapped = remapAssets(read.scene, new Map([["stage-image://model", "stage-image://elsewhere"]]));
    expect(mapped.layout.objects[0].model!.assetId).toBe("stage-image://elsewhere");
  });
  it("imports as a new venue and marks patch links that do not exist here", async () => {
    const layout = scene();
    layout.fixtures[0].fixtureId = "from-another-machine";
    const read = await readStagePackage((await build(layout)).bytes);
    const stage = new VirtualStage(lighting);
    const count = stage.list().length;
    const added = stage.importPackage(read.scene.layout, read.scene.rigs);
    expect(stage.list()).toHaveLength(count + 1);
    expect(added.id).not.toBe(layout.id);
    expect(added.fixtures[0]).toMatchObject({ fixtureId: null, unresolvedPatch: true });
    expect(added.cameras.length).toBe(layout.cameras.length);
  });
  it("can omit originals and reports missing assets", async () => {
    const slim = await readStagePackage((await build(scene(), false)).bytes);
    expect(slim.assets.map((a) => a.asset.kind)).toEqual(["model"]);
    const lost = await build(scene(), true, async () => null);
    expect(lost.missing).toHaveLength(2);
    expect((await readStagePackage(lost.bytes)).missing).toContain("venue.glb");
  });
  it("rejects unsafe paths, foreign files and corrupted assets", async () => {
    await expect(readStagePackage(encode("junk"))).rejects.toThrow("Not a readable stage package");
    await expect(readStagePackage(zipSync({ "../evil.txt": encode("x") }))).rejects.toThrow("unexpected path");
    await expect(readStagePackage(zipSync({ "manifest.json": encode("{}") }))).rejects.toThrow("Not a Donkey Billabong");
    const built = await build(scene());
    const bad = built.manifest.assets.find((a) => a.kind === "model")!;
    const tampered = zipSync({ "manifest.json": encode(JSON.stringify(built.manifest)), "scene.json": encode(JSON.stringify({ layout: scene(), rigs: [], fixtureReferences: [] })), [bad.path!]: encode("different") });
    expect((await readStagePackage(tampered)).corrupted).toEqual(["venue.glb"]);
  });
});
