/** Placement tools: snapping, mirroring, fixture status and measurements. Pure and virtual-only. */
import type { StageFixture, StageObject, StagePoint, StageSceneMeasurement, StageSnapSettings, VenueLayout } from "./types";

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const radians = (d: number) => d * Math.PI / 180;

// --- Snapping ---------------------------------------------------------------

/** Grid only, matching behaviour before configurable snapping existed. */
export const DEFAULT_SNAP: StageSnapSettings = { floor: false, grid: true, wall: false, truss: false, stand: false, endpoints: false, centres: false, guides: false };
const REACH = .45;

/** Selectable grid snap steps in metres, coarsest first. */
export const GRID_STEPS = [.5, .25, .1, .05, .01];

/** Ends of an object's long (width) axis. */
export function objectEnds(o: StageObject): StagePoint[] {
  const a = radians(o.rotation.z); const dx = Math.cos(a) * o.size.x / 2; const dy = Math.sin(a) * o.size.x / 2;
  return [{ x: o.position.x - dx, y: o.position.y - dy, z: o.position.z }, { x: o.position.x + dx, y: o.position.y + dy, z: o.position.z }];
}

/** Closest point on an object's long axis, with the distance in plan. */
function alongAxis(o: StageObject, p: StagePoint): { x: number; y: number; distance: number; nx: number; ny: number } {
  const [a, b] = objectEnds(o);
  const dx = b.x - a.x; const dy = b.y - a.y; const length = dx * dx + dy * dy || 1;
  const t = clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / length, 0, 1);
  const x = a.x + dx * t; const y = a.y + dy * t; const distance = Math.hypot(p.x - x, p.y - y);
  const angle = radians(o.rotation.z);
  const side = (p.x - x) * -Math.sin(angle) + (p.y - y) * Math.cos(angle) < 0 ? -1 : 1;
  return { x, y, distance, nx: -Math.sin(angle) * side, ny: Math.cos(angle) * side };
}

export interface SnapResult { point: StagePoint; hits: string[] }
export function snapPosition(raw: StagePoint, size: StagePoint, layout: VenueLayout, excludeId: string | null, settings: StageSnapSettings = layout.snap ?? DEFAULT_SNAP, previous?: StagePoint): SnapResult {
  const hits: string[] = [];
  const point = { ...raw };
  if (settings.grid) {
    const g = Math.max(.01, layout.grid);
    // Only the axes being moved: dragging along X must not also shift depth or height onto the grid.
    for (const axis of ["x", "y", "z"] as const) if (!previous || Math.abs(raw[axis] - previous[axis]) > .001) point[axis] = Math.round(raw[axis] / g) * g;
    hits.push("grid");
  }
  const others = layout.objects.filter((o) => o.id !== excludeId && o.visible !== false && o.type !== "zone" && o.type !== "ceiling" && !(o.model && /venue|environment/.test(o.model.usage)));
  const nearest = <T,>(items: T[], distance: (item: T) => number, reach = REACH): T | null => {
    let best: T | null = null; let d = reach;
    for (const item of items) { const value = distance(item); if (value <= d) { d = value; best = item; } }
    return best;
  };
  if (settings.guides) {
    const xs = [0, ...others.map((o) => o.position.x), ...layout.fixtures.filter((f) => f.id !== excludeId).map((f) => f.position.x)];
    const ys = [...others.map((o) => o.position.y), ...layout.fixtures.filter((f) => f.id !== excludeId).map((f) => f.position.y)];
    const x = nearest(xs, (v) => Math.abs(v - raw.x), .3); const y = nearest(ys, (v) => Math.abs(v - raw.y), .3);
    if (x !== null) { point.x = x; hits.push("guide x"); }
    if (y !== null) { point.y = y; hits.push("guide y"); }
  }
  if (settings.centres) {
    const o = nearest(others, (o) => Math.hypot(o.position.x - raw.x, o.position.y - raw.y));
    if (o) { point.x = o.position.x; point.y = o.position.y; hits.push(`centre of ${o.name}`); }
  }
  if (settings.endpoints) {
    const end = nearest(others.flatMap((o) => objectEnds(o).map((p) => ({ p, o }))), (e) => Math.hypot(e.p.x - raw.x, e.p.y - raw.y, e.p.z - raw.z), .6);
    if (end) { point.x = end.p.x; point.y = end.p.y; point.z = end.p.z; hits.push(`end of ${end.o.name}`); }
  }
  if (settings.wall) {
    const wall = nearest(others.filter((o) => o.type === "wall"), (o) => alongAxis(o, raw).distance, .8);
    if (wall) {
      const at = alongAxis(wall, raw); const offset = wall.size.y / 2 + size.y / 2;
      point.x = at.x + at.nx * offset; point.y = at.y + at.ny * offset; hits.push(wall.name);
    } else if (layout.shell?.walls !== false) {
      if (Math.abs(raw.y - layout.room.depth / 2) < .8) { point.y = layout.room.depth / 2 - size.y / 2; hits.push("back wall"); }
      if (Math.abs(Math.abs(raw.x) - layout.room.width / 2) < .8) { point.x = Math.sign(raw.x) * (layout.room.width / 2 - size.x / 2); hits.push("side wall"); }
    }
  }
  if (settings.truss) {
    const truss = nearest(others.filter((o) => o.type === "truss"), (o) => Math.hypot(alongAxis(o, raw).distance, raw.z - o.position.z), 1.2);
    if (truss) { const at = alongAxis(truss, raw); point.x = at.x; point.y = at.y; point.z = truss.position.z - truss.size.z / 2 - size.z / 2; hits.push(truss.name); }
  }
  if (settings.stand) {
    const stand = nearest(others.filter((o) => o.type === "stand" || o.type === "vertical-truss"), (o) => Math.hypot(o.position.x - raw.x, o.position.y - raw.y), .8);
    if (stand) { point.x = stand.position.x; point.y = stand.position.y; point.z = stand.position.z + stand.size.z / 2 + size.z / 2; hits.push(stand.name); }
  }
  if (settings.floor && Math.abs(point.z - size.z / 2) < REACH) { point.z = size.z / 2; hits.push("floor"); }
  return { point: { x: clamp(point.x, -layout.room.width / 2, layout.room.width / 2), y: clamp(point.y, -layout.room.depth / 2, layout.room.depth / 2), z: clamp(point.z, 0, layout.room.height) }, hits };
}

// --- Mirroring --------------------------------------------------------------

/** A vertical mirror plane through `point`, whose direction in plan is `angle` degrees from stage depth (+Y). */
export interface MirrorAxis { point: { x: number; y: number }; angle: number }
export const CENTRELINE: MirrorAxis = { point: { x: 0, y: 0 }, angle: 0 };

export function mirrorPoint(p: StagePoint, axis: MirrorAxis): StagePoint {
  const dx = -Math.sin(radians(axis.angle)); const dy = Math.cos(radians(axis.angle));
  const rx = p.x - axis.point.x; const ry = p.y - axis.point.y; const along = rx * dx + ry * dy;
  const round = (n: number) => Math.round(n * 1000) / 1000 || 0;
  return { x: round(axis.point.x + 2 * along * dx - rx), y: round(axis.point.y + 2 * along * dy - ry), z: p.z };
}

const mirrorHeading = (degrees: number, axis: MirrorAxis) => {
  const value = 180 + 2 * axis.angle - degrees;
  return Math.round((((value + 180) % 360) + 360) % 360 - 180) || 0;
};

export interface MirrorResult { objects: StageObject[]; fixtures: StageFixture[]; warnings: string[] }
const MOUNT_TYPES: Record<string, string[]> = { truss: ["truss", "vertical-truss"], stand: ["stand", "vertical-truss"], wall: ["wall"], stage: ["platform"], ceiling: ["ceiling"] };

/** Mirrored copies. Physical patch associations are never copied. */
export function mirrorSelection(layout: VenueLayout, fixtureIds: string[], objectIds: string[], axis: MirrorAxis, newId: (prefix: string) => string = (p) => `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`): MirrorResult {
  const warnings: string[] = [];
  const copies = new Map<string, string>();
  const objects = layout.objects.filter((o) => objectIds.includes(o.id)).map((o) => {
    const id = newId("mirror"); copies.set(o.id, id);
    const { planElementId: _plan, generatedSignature: _signature, sourceAnnotationId: _annotation, rigInstance: _rig, ...rest } = structuredClone(o);
    return { ...rest, id, name: `${o.name} (mirrored)`, provenance: "manual" as const, position: mirrorPoint(o.position, axis), rotation: { ...o.rotation, z: mirrorHeading(o.rotation.z, axis) }, ...(o.outline ? { outline: o.outline.map((p) => { const m = mirrorPoint({ ...p, z: 0 }, { ...axis, point: { x: 0, y: 0 } }); return { x: -m.x, y: m.y }; }) } : {}) };
  });
  const fixtures = layout.fixtures.filter((f) => fixtureIds.includes(f.id)).map((f) => {
    const position = mirrorPoint(f.position, axis);
    let mountedToId = f.mountedToId ?? null; let mount = f.mount;
    if (mountedToId) {
      if (copies.has(mountedToId)) mountedToId = copies.get(mountedToId)!;
      else {
        const compatible = layout.objects.filter((o) => (MOUNT_TYPES[f.mount] ?? []).includes(o.type));
        const support = compatible.find((o) => alongAxis(o, position).distance <= Math.max(.5, o.size.y));
        if (support) mountedToId = support.id;
        else { mountedToId = null; mount = "custom"; warnings.push(`${f.name}: nothing to mount to at the mirrored position; the copy is left as a custom mount.`); }
      }
    }
    if (Math.abs(position.x) > layout.room.width / 2 || Math.abs(position.y) > layout.room.depth / 2) warnings.push(`${f.name}: the mirrored position is outside the venue.`);
    const { rigInstance: _rig, unresolvedPatch: _unresolved, ...rest } = structuredClone(f);
    return { ...rest, id: newId("vf"), name: `${f.name} (mirrored)`, fixtureId: null, mount, mountedToId, position, target: mirrorPoint(f.target, axis), targetObjectId: f.targetObjectId ? copies.get(f.targetObjectId) ?? null : null, rotation: { ...f.rotation, z: mirrorHeading(f.rotation.z, axis) } };
  });
  return { objects, fixtures, warnings };
}

// --- Fixture status ---------------------------------------------------------

export type FixtureStatusKind = "unassigned" | "virtual" | "patched" | "invalid";
export const FIXTURE_STATUS: Record<FixtureStatusKind, { icon: string; label: string; colour: string }> = {
  unassigned: { icon: "?", label: "Unassigned marker", colour: "#ffd166" },
  virtual: { icon: "V", label: "Virtual only", colour: "#6bc7ff" },
  patched: { icon: "P", label: "Linked to patch", colour: "#39dca0" },
  invalid: { icon: "!", label: "Unresolved association", colour: "#ff5d6c" },
};
export function fixtureStatus(fixture: StageFixture, patchedIds: ReadonlySet<string>, layout: Pick<VenueLayout, "objects">): { kind: FixtureStatusKind; reason: string } {
  if (fixture.fixtureId && !patchedIds.has(fixture.fixtureId)) return { kind: "invalid", reason: "The linked patch entry no longer exists." };
  if (fixture.unresolvedPatch) return { kind: "invalid", reason: "Imported with a patch link that does not exist here." };
  if (fixture.mountedToId && !layout.objects.some((o) => o.id === fixture.mountedToId)) return { kind: "invalid", reason: "Its mounting object was removed." };
  if (fixture.fixtureId) return { kind: "patched", reason: "Reads the existing patch entry." };
  if (fixture.unassigned) return { kind: "unassigned", reason: "Photo marker not yet associated or confirmed as virtual." };
  return { kind: "virtual", reason: "Exists only in the virtual stage." };
}

// --- Measurements -----------------------------------------------------------

export const distance3 = (a: StagePoint, b: StagePoint) => Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);

export function formatLength(metres: number, units: "metric" | "imperial" = "metric"): string {
  if (units === "metric") return `${metres.toFixed(2)} m`;
  const inches = Math.round(metres / .0254);
  return `${Math.floor(inches / 12)}′ ${inches % 12}″`;
}

export const measurementText = (m: Pick<StageSceneMeasurement, "a" | "b" | "source">, units: "metric" | "imperial" = "metric") => `${m.source === "estimated" ? "≈ " : ""}${formatLength(distance3(m.a, m.b), units)}`;

export const objectSource = (o: StageObject | undefined): "calibrated" | "estimated" => o && (o.dimensionSource === "user" || o.dimensionSource === "calibrated") ? "calibrated" : "estimated";

export interface QuickMeasure { label: string; metres: number; source: "calibrated" | "estimated"; a: StagePoint; b: StagePoint }
export function quickMeasures(layout: VenueLayout, fixtureIds: string[] = [], objectIds: string[] = []): QuickMeasure[] {
  const out: QuickMeasure[] = [];
  const planCalibrated = !!layout.floorPlan?.calibration;
  const shell = planCalibrated || !!layout.capture?.measurements.length ? "calibrated" : "estimated";
  const push = (label: string, a: StagePoint, b: StagePoint, source: "calibrated" | "estimated") => out.push({ label, metres: distance3(a, b), source, a, b });
  const sy = layout.room.depth * .27;
  if (layout.shell?.stage !== false) {
    push("Stage width", { x: -layout.stage.width / 2, y: sy - layout.stage.depth / 2, z: layout.stage.height }, { x: layout.stage.width / 2, y: sy - layout.stage.depth / 2, z: layout.stage.height }, shell);
    push("Stage depth", { x: layout.stage.width / 2, y: sy - layout.stage.depth / 2, z: layout.stage.height }, { x: layout.stage.width / 2, y: sy + layout.stage.depth / 2, z: layout.stage.height }, shell);
  }
  push("Ceiling height", { x: -layout.room.width / 2, y: layout.room.depth / 2, z: 0 }, { x: -layout.room.width / 2, y: layout.room.depth / 2, z: layout.room.height }, shell);
  for (const o of layout.objects.filter((o) => o.type === "truss" && o.visible !== false)) push(`${o.name} height`, { ...o.position, z: 0 }, o.position, objectSource(o));
  const fixtures = layout.fixtures.filter((f) => fixtureIds.includes(f.id)).sort((a, b) => a.position.x - b.position.x);
  fixtures.slice(1).forEach((f, i) => push(`${fixtures[i].name} → ${f.name}`, fixtures[i].position, f.position, "estimated"));
  const objects = layout.objects.filter((o) => objectIds.includes(o.id));
  for (const o of objects) {
    const [a, b] = objectEnds(o);
    push(`${o.name} footprint width`, a, b, objectSource(o));
    const angle = radians(o.rotation.z); const dx = -Math.sin(angle) * o.size.y / 2; const dy = Math.cos(angle) * o.size.y / 2;
    push(`${o.name} footprint depth`, { x: o.position.x - dx, y: o.position.y - dy, z: o.position.z }, { x: o.position.x + dx, y: o.position.y + dy, z: o.position.z }, objectSource(o));
  }
  if (objects.length > 1) push(`${objects[0].name} → ${objects[1].name}`, objects[0].position, objects[1].position, objects.every((o) => objectSource(o) === "calibrated") ? "calibrated" : "estimated");
  return out;
}
