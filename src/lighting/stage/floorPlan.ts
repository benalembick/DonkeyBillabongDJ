/** Floor plan calibration, tracing aids and extrusion into ordinary, editable StageObjects. */
import { distance2d, isValidPolygon } from "./capture";
import type { StageFloorPlan, StageImagePoint, StageObject, StageObjectType, StagePhotoAsset, StagePlanDefaults, StagePlanElement, StagePlanElementKind, StagePoint } from "./types";

/** Assumed length of the plan's longer side until the user calibrates it. */
export const UNCALIBRATED_METRES = 12;
export const PLAN_DEFAULTS: StagePlanDefaults = { wallHeight: 3, wallThickness: .15, ceilingHeight: 3.5, stageHeight: .6, platformHeight: .3, doorHeight: 2.1, windowHeight: 1.2, windowSill: .9, trussHeight: 3, mountHeight: 2.4, ceiling: false };

export type PlanShape = "polyline" | "area" | "segment" | "point";
export const PLAN_KINDS: Record<StagePlanElementKind, { label: string; shape: PlanShape; colour: string }> = {
  "external-wall": { label: "External wall", shape: "polyline", colour: "#4ea1ff" },
  "internal-wall": { label: "Internal wall", shape: "polyline", colour: "#8b9cff" },
  stage: { label: "Stage", shape: "area", colour: "#42d392" },
  platform: { label: "Raised platform", shape: "area", colour: "#64e572" },
  "dj-booth": { label: "DJ booth", shape: "area", colour: "#ffb347" },
  "performance-area": { label: "Performance area", shape: "area", colour: "#2fd0c4" },
  "audience-area": { label: "Audience area", shape: "area", colour: "#c58bff" },
  zone: { label: "Custom zone", shape: "area", colour: "#e0d36b" },
  door: { label: "Door", shape: "segment", colour: "#ff9f6b" },
  window: { label: "Window", shape: "segment", colour: "#6bd8ff" },
  column: { label: "Column", shape: "point", colour: "#c9d1db" },
  truss: { label: "Lighting truss", shape: "segment", colour: "#e8edf3" },
  stand: { label: "Lighting stand", shape: "point", colour: "#ccd5df" },
  speaker: { label: "Speaker", shape: "point", colour: "#ff7a7a" },
};

export const newFloorPlan = (photo: StagePhotoAsset): StageFloorPlan => ({ schemaVersion: 1, photo, calibration: null, rotation: 0, origin: null, opacity: .8, gridSize: .5, elements: [], defaults: { ...PLAN_DEFAULTS } });

/** Pixel position (aspect-correct) of a normalised plan point. */
const pixel = (p: StageImagePoint, plan: StageFloorPlan) => ({ x: p.x * plan.photo.width, y: p.y * plan.photo.height });

export function planScale(plan: StageFloorPlan): { metresPerPixel: number; calibrated: boolean } {
  const c = plan.calibration;
  if (c && c.distance > 0) {
    const span = distance2d(pixel(c.a, plan), pixel(c.b, plan));
    if (span >= 2) return { metresPerPixel: c.distance * (c.unit === "ft" ? .3048 : 1) / span, calibrated: true };
  }
  return { metresPerPixel: UNCALIBRATED_METRES / Math.max(1, plan.photo.width, plan.photo.height), calibrated: false };
}

/** Explicit origin, else the centre of everything traced, else the image centre. */
export function planOrigin(plan: StageFloorPlan): StageImagePoint {
  if (plan.origin) return plan.origin;
  const points = plan.elements.flatMap((e) => e.points);
  if (!points.length) return { x: .5, y: .5 };
  const xs = points.map((p) => p.x); const ys = points.map((p) => p.y);
  return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
}

/** Plan image → stage metres. The top of the (rotated) plan is upstage (+Y). */
export function planToStage(point: StageImagePoint, plan: StageFloorPlan, origin = planOrigin(plan)): { x: number; y: number } {
  const { metresPerPixel } = planScale(plan);
  const p = pixel(point, plan); const o = pixel(origin, plan);
  const x = (p.x - o.x) * metresPerPixel; const y = (o.y - p.y) * metresPerPixel;
  const angle = -plan.rotation * Math.PI / 180;
  return { x: x * Math.cos(angle) - y * Math.sin(angle), y: x * Math.sin(angle) + y * Math.cos(angle) };
}

export const planDistance = (a: StageImagePoint, b: StageImagePoint, plan: StageFloorPlan) => distance2d(pixel(a, plan), pixel(b, plan)) * planScale(plan).metresPerPixel;

/** Move segment `index`'s end so the segment has the given length; later vertices move with it. */
export function setSegmentLength(element: StagePlanElement, index: number, metres: number, plan: StageFloorPlan): StagePlanElement {
  const a = element.points[index]; const b = element.points[index + 1];
  if (!a || !b || !(metres > 0)) return element;
  const current = planDistance(a, b, plan);
  if (current < 1e-6) return element;
  const k = metres / current;
  const dx = (b.x - a.x) * (k - 1); const dy = (b.y - a.y) * (k - 1);
  return { ...element, points: element.points.map((p, i) => i > index ? { x: p.x + dx, y: p.y + dy } : p) };
}

export interface PlanSnapOptions { endpoint: boolean; angle: boolean; grid: boolean; angleStep?: number }
/** Endpoint snapping wins over angle snapping, which wins over the grid. All in image space. */
export function snapPlanPoint(point: StageImagePoint, plan: StageFloorPlan, options: PlanSnapOptions, previous?: StageImagePoint, ignore?: { element: string; vertex: number }): StageImagePoint {
  const { metresPerPixel } = planScale(plan);
  const p = pixel(point, plan);
  const normalised = (x: number, y: number) => ({ x: x / plan.photo.width, y: y / plan.photo.height });
  if (options.endpoint) {
    const reach = Math.max(plan.photo.width, plan.photo.height) * .012;
    let best: StageImagePoint | null = null; let distance = reach;
    for (const element of plan.elements) element.points.forEach((q, i) => {
      if (ignore && ignore.element === element.id && ignore.vertex === i) return;
      const d = distance2d(p, pixel(q, plan));
      if (d < distance) { distance = d; best = q; }
    });
    if (best) return { ...(best as StageImagePoint) };
  }
  if (options.angle && previous) {
    const a = pixel(previous, plan);
    const step = (options.angleStep ?? 45) * Math.PI / 180; const offset = plan.rotation * Math.PI / 180;
    const raw = Math.atan2(p.y - a.y, p.x - a.x);
    const angle = Math.round((raw + offset) / step) * step - offset;
    let length = distance2d(a, p);
    if (options.grid) { const g = plan.gridSize / metresPerPixel; if (g > 1) length = Math.max(g, Math.round(length / g) * g); }
    return normalised(a.x + Math.cos(angle) * length, a.y + Math.sin(angle) * length);
  }
  if (options.grid) {
    const g = plan.gridSize / metresPerPixel;
    if (g > 1) { const o = pixel(planOrigin(plan), plan); return normalised(o.x + Math.round((p.x - o.x) / g) * g, o.y + Math.round((p.y - o.y) / g) * g); }
  }
  return point;
}

export const planElementValid = (e: StagePlanElement): boolean => {
  const shape = PLAN_KINDS[e.kind].shape;
  return shape === "point" ? e.points.length === 1 : shape === "area" ? isValidPolygon(e.points) : e.points.length >= 2;
};

const round = (n: number) => Math.round(n * 1000) / 1000;
const heading = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI;

export interface PlanGeometry {
  objects: StageObject[];
  room: { width: number; depth: number; height: number };
  stage: { width: number; depth: number; height: number } | null;
  unresolved: string[];
  calibrated: boolean;
}

export function generatePlanObjects(plan: StageFloorPlan): PlanGeometry {
  const d = plan.defaults; const origin = planOrigin(plan); const { calibrated } = planScale(plan);
  const objects: StageObject[] = []; const unresolved: string[] = [];
  let stage: PlanGeometry["stage"] = null; let halfX = 2; let halfY = 2; let top = d.ceilingHeight;
  const make = (element: StagePlanElement, index: number, type: StageObjectType, name: string, position: StagePoint, size: StagePoint, angle = 0, outline?: { x: number; y: number }[]) => {
    const object: StageObject = {
      id: `plan-${element.id}-${index}`, type, name,
      position: { x: round(position.x), y: round(position.y), z: round(position.z) },
      size: { x: round(Math.max(.05, size.x)), y: round(Math.max(.05, size.y)), z: round(Math.max(.02, size.z)) },
      rotation: { x: 0, y: 0, z: round(angle) }, visible: true, aimable: type !== "zone",
      provenance: "floor-plan", planElementId: element.id, dimensionSource: calibrated ? "calibrated" : "estimated",
      ...(outline ? { outline: outline.map((p) => ({ x: round(p.x), y: round(p.y) })) } : {}),
    };
    object.generatedSignature = objectSignature(object);
    objects.push(object);
  };
  for (const element of plan.elements) {
    const label = element.label || PLAN_KINDS[element.kind].label;
    if (!planElementValid(element)) { unresolved.push(`${label} is incomplete or self-intersecting and was skipped.`); continue; }
    const points = element.points.map((p) => planToStage(p, plan, origin));
    for (const p of points) { halfX = Math.max(halfX, Math.abs(p.x)); halfY = Math.max(halfY, Math.abs(p.y)); }
    const shape = PLAN_KINDS[element.kind].shape;
    if (element.kind === "external-wall" || element.kind === "internal-wall") {
      const height = element.height ?? d.wallHeight; const thickness = element.thickness ?? d.wallThickness; top = Math.max(top, height);
      const closed = element.closed ? [...points, points[0]] : points;
      closed.slice(1).forEach((b, i) => {
        const a = closed[i]; const length = Math.hypot(b.x - a.x, b.y - a.y);
        if (length < .02) return;
        make(element, i, "wall", `${label} ${i + 1}`, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: height / 2 }, { x: length + thickness, y: thickness, z: height }, heading(a, b));
      });
    } else if (shape === "area") {
      const xs = points.map((p) => p.x); const ys = points.map((p) => p.y);
      const centre = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
      const width = Math.max(...xs) - Math.min(...xs); const depth = Math.max(...ys) - Math.min(...ys);
      const outline = points.map((p) => ({ x: p.x - centre.x, y: p.y - centre.y }));
      const zone = element.kind === "performance-area" || element.kind === "audience-area" || element.kind === "zone";
      const height = element.height ?? (zone ? .02 : element.kind === "stage" ? d.stageHeight : element.kind === "dj-booth" ? 1.05 : d.platformHeight);
      const type: StageObjectType = zone ? "zone" : element.kind === "dj-booth" ? "booth" : "platform";
      make(element, 0, type, label, { ...centre, z: zone ? height / 2 + .005 : height / 2 }, { x: width, y: depth, z: height }, 0, type === "booth" ? undefined : outline);
      if (element.kind === "stage") stage = { width: round(width), depth: round(depth), height: round(height) };
    } else if (element.kind === "door" || element.kind === "window" || element.kind === "truss") {
      const [a, b] = points; const length = Math.hypot(b.x - a.x, b.y - a.y); const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      if (element.kind === "truss") {
        const z = element.height ?? d.trussHeight; top = Math.max(top, z + .2);
        make(element, 0, "truss", label, { ...mid, z }, { x: length, y: .3, z: .3 }, heading(a, b));
      } else {
        const height = element.height ?? (element.kind === "door" ? d.doorHeight : d.windowHeight);
        const z = (element.kind === "door" ? 0 : d.windowSill) + height / 2;
        make(element, 0, element.kind, label, { ...mid, z }, { x: element.width ?? length, y: (element.thickness ?? d.wallThickness) + .04, z: height }, heading(a, b));
      }
    } else {
      const [p] = points;
      if (element.kind === "column") { const height = element.height ?? d.wallHeight; const w = element.width ?? .35; make(element, 0, "column", label, { ...p, z: height / 2 }, { x: w, y: element.depth ?? w, z: height }); }
      else if (element.kind === "stand") { const height = element.height ?? d.mountHeight; make(element, 0, "stand", label, { ...p, z: height / 2 }, { x: element.width ?? 1.4, y: element.depth ?? .9, z: height }); }
      else { const height = element.height ?? 1.8; make(element, 0, "speaker", label, { ...p, z: height / 2 }, { x: element.width ?? .65, y: element.depth ?? .6, z: height }); }
    }
  }
  const room = { width: round(Math.min(200, halfX * 2 + 1)), depth: round(Math.min(200, halfY * 2 + 1)), height: round(Math.min(50, Math.max(2, top))) };
  if (d.ceiling) {
    const element: StagePlanElement = { id: "ceiling", kind: "zone", label: "Ceiling", points: [] };
    make(element, 0, "ceiling", "Ceiling", { x: 0, y: 0, z: d.ceilingHeight }, { x: room.width, y: room.depth, z: .05 });
  }
  if (!calibrated) unresolved.push("Floor plan is not calibrated: every dimension is a placeholder until two points and a known distance are set.");
  return { objects, room, stage, unresolved, calibrated };
}

/** Compact fingerprint of the editable geometry of an object. */
export const objectSignature = (o: Pick<StageObject, "position" | "size" | "rotation" | "outline" | "name">): string =>
  JSON.stringify([o.name, [o.position.x, o.position.y, o.position.z].map(round), [o.size.x, o.size.y, o.size.z].map(round), [o.rotation.x, o.rotation.y, o.rotation.z].map(round), o.outline ?? null]);

export interface RegenerationPlan { add: StageObject[]; update: StageObject[]; unchanged: number; edited: StageObject[]; deletedByUser: StageObject[]; remove: StageObject[] }

/** What regenerating would do. Objects the user edited or deleted are never silently overwritten or restored. */
export function planRegeneration(existing: StageObject[], generated: StageObject[], previousIds: string[] = []): RegenerationPlan {
  const result: RegenerationPlan = { add: [], update: [], unchanged: 0, edited: [], deletedByUser: [], remove: [] };
  const current = new Map(existing.filter((o) => o.planElementId).map((o) => [o.id, o]));
  for (const next of generated) {
    const old = current.get(next.id);
    if (!old) { (previousIds.includes(next.id) ? result.deletedByUser : result.add).push(next); continue; }
    if (old.generatedSignature !== objectSignature(old)) result.edited.push(next);
    else if (old.generatedSignature === next.generatedSignature) result.unchanged++;
    else result.update.push(next);
  }
  const wanted = new Set(generated.map((o) => o.id));
  for (const old of current.values()) if (!wanted.has(old.id)) result.remove.push(old);
  return result;
}

export function applyRegeneration(existing: StageObject[], generated: StageObject[], previousIds: string[], overwriteEdited: boolean): StageObject[] {
  const plan = planRegeneration(existing, generated, previousIds);
  const byId = new Map(generated.map((o) => [o.id, o]));
  const edited = new Set(plan.edited.map((o) => o.id));
  const removed = new Set(plan.remove.filter((o) => overwriteEdited || o.generatedSignature === objectSignature(o)).map((o) => o.id));
  const result = existing.filter((o) => !removed.has(o.id)).map((o) => {
    const next = o.planElementId ? byId.get(o.id) : undefined;
    if (!next || (edited.has(o.id) && !overwriteEdited)) return o;
    // Keep user appearance choices (visibility, texture, aim flag) through a geometry update.
    return { ...next, visible: o.visible, aimable: o.aimable, material: o.material };
  });
  return [...result, ...plan.add, ...(overwriteEdited ? plan.deletedByUser : [])];
}
