/**
 * Multi-photo support: pinhole projection matching the Three.js camera, manual-correspondence camera
 * solving, two-view triangulation and association *suggestions*. This is classical resectioning from
 * points the user identifies; it is not Structure from Motion and never invents geometry.
 */
import type { StageImagePoint, StagePhotoMatch, StagePoint, StageReferencePhoto, VenueLayout } from "./types";

export type CameraPose = Pick<StagePhotoMatch, "position" | "target" | "fieldOfView">;
export const PRIMARY_REFERENCE_ID = "primary";

const sub = (a: StagePoint, b: StagePoint): StagePoint => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const add = (a: StagePoint, b: StagePoint, k = 1): StagePoint => ({ x: a.x + b.x * k, y: a.y + b.y * k, z: a.z + b.z * k });
const dot = (a: StagePoint, b: StagePoint) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: StagePoint, b: StagePoint): StagePoint => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const unit = (a: StagePoint): StagePoint => { const n = Math.hypot(a.x, a.y, a.z) || 1; return { x: a.x / n, y: a.y / n, z: a.z / n }; };

function basis(camera: CameraPose) {
  const forward = unit(sub(camera.target, camera.position));
  const up = Math.abs(forward.z) > .999 ? { x: 0, y: 1, z: 0 } : { x: 0, y: 0, z: 1 };
  const right = unit(cross(forward, up));
  return { forward, right, up: cross(right, forward), tan: Math.tan(camera.fieldOfView * Math.PI / 360) };
}

/** Stage point → normalised image point; null when behind the camera. */
export function projectPoint(point: StagePoint, camera: CameraPose, aspect: number): StageImagePoint | null {
  const b = basis(camera); const d = sub(point, camera.position); const z = dot(d, b.forward);
  if (z <= 1e-6) return null;
  return { x: (dot(d, b.right) / (z * b.tan * aspect) + 1) / 2, y: (1 - dot(d, b.up) / (z * b.tan)) / 2 };
}

export function pixelRay(point: StageImagePoint, camera: CameraPose, aspect: number): { origin: StagePoint; direction: StagePoint } {
  const b = basis(camera);
  const direction = unit(add(add(b.forward, b.right, (point.x * 2 - 1) * b.tan * aspect), b.up, (1 - point.y * 2) * b.tan));
  return { origin: camera.position, direction };
}

/** Closest approach of two rays; `gap` is how far they miss each other (a reliability indicator). */
export function triangulate(a: { origin: StagePoint; direction: StagePoint }, b: { origin: StagePoint; direction: StagePoint }): { point: StagePoint; gap: number } | null {
  const w = sub(a.origin, b.origin); const k = dot(a.direction, b.direction); const d = dot(a.direction, w); const e = dot(b.direction, w);
  const denominator = 1 - k * k;
  if (denominator < 1e-4) return null; // nearly parallel: no depth information
  const s = (k * e - d) / denominator; const t = (e - k * d) / denominator;
  if (s <= 0 || t <= 0) return null;
  const p = add(a.origin, a.direction, s); const q = add(b.origin, b.direction, t);
  return { point: { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, z: (p.z + q.z) / 2 }, gap: Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z) };
}

export interface Correspondence { world: StagePoint; image: StageImagePoint }
export interface CameraSolution { camera: CameraPose; rms: number; reliable: boolean; message: string }

// Parameters: position x,y,z, yaw (from +Y toward +X), pitch, vertical field of view.
const toCamera = (p: number[]): CameraPose => ({
  position: { x: p[0], y: p[1], z: p[2] },
  target: { x: p[0] + Math.sin(p[3]) * Math.cos(p[4]) * 6, y: p[1] + Math.cos(p[3]) * Math.cos(p[4]) * 6, z: p[2] + Math.sin(p[4]) * 6 },
  fieldOfView: p[5],
});

function residuals(p: number[], points: Correspondence[], aspect: number): number[] {
  const camera = toCamera(p);
  return points.flatMap((c) => {
    const projected = projectPoint(c.world, camera, aspect);
    return projected ? [projected.x - c.image.x, (projected.y - c.image.y) / aspect] : [4, 4];
  });
}

const cost = (r: number[]) => r.reduce((s, v) => s + v * v, 0);

function solveLinear(a: number[][], b: number[]): number[] | null {
  const n = b.length; const m = a.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col; for (let r = col + 1; r < n; r++) if (Math.abs(m[r][col]) > Math.abs(m[pivot][col])) pivot = r;
    if (Math.abs(m[pivot][col]) < 1e-14) return null;
    [m[col], m[pivot]] = [m[pivot], m[col]];
    for (let r = 0; r < n; r++) { if (r === col) continue; const f = m[r][col] / m[col][col]; for (let c = col; c <= n; c++) m[r][c] -= f * m[col][c]; }
  }
  return m.map((row, i) => row[n] / row[i]);
}

function refine(start: number[], points: Correspondence[], aspect: number): { p: number[]; error: number } {
  let p = [...start]; let r = residuals(p, points, aspect); let error = cost(r); let lambda = 1e-2;
  for (let iteration = 0; iteration < 80 && error > 1e-12; iteration++) {
    const jacobian = p.map((_, j) => { const step = [...p]; step[j] += 1e-5; return residuals(step, points, aspect).map((v, i) => (v - r[i]) / 1e-5); });
    const jtj = jacobian.map((ji) => jacobian.map((jj) => ji.reduce((s, v, i) => s + v * jj[i], 0)));
    const jtr = jacobian.map((ji) => ji.reduce((s, v, i) => s + v * r[i], 0));
    const delta = solveLinear(jtj.map((row, i) => row.map((v, j) => i === j ? v * (1 + lambda) + 1e-9 : v)), jtr.map((v) => -v));
    if (!delta) break;
    const next = p.map((v, i) => v + delta[i]); next[5] = Math.max(15, Math.min(110, next[5])); next[4] = Math.max(-1.5, Math.min(1.5, next[4]));
    const nextResiduals = residuals(next, points, aspect); const nextError = cost(nextResiduals);
    if (nextError < error) { p = next; r = nextResiduals; error = nextError; lambda = Math.max(1e-6, lambda / 4); }
    else { lambda *= 6; if (lambda > 1e7) break; }
  }
  return { p, error };
}

/**
 * Fit a camera to points the user identified in both the scene and the photo. Several starting poses are
 * tried so a side or elevated photo converges. The result is only marked reliable when it reprojects well.
 */
export function solveCamera(points: Correspondence[], initial: CameraPose, aspect: number): CameraSolution | null {
  if (points.length < 4) return null;
  const a = points[0].world;
  const spread = points.some((b) => points.some((c) => { const x = cross(sub(b.world, a), sub(c.world, a)); return Math.hypot(x.x, x.y, x.z) > .05; }));
  if (!spread) return null;
  const centre = points.reduce((s, c) => add(s, c.world, 1 / points.length), { x: 0, y: 0, z: 0 });
  const radius = Math.max(3, ...points.map((c) => Math.hypot(c.world.x - centre.x, c.world.y - centre.y, c.world.z - centre.z)));
  const dir = sub(initial.target, initial.position);
  const starts = [[initial.position.x, initial.position.y, initial.position.z, Math.atan2(dir.x, dir.y), Math.atan2(dir.z, Math.hypot(dir.x, dir.y)), initial.fieldOfView]];
  for (const yaw of [0, .8, -.8, 1.57, -1.57, 3.14]) for (const height of [1.7, centre.z + radius]) {
    const distance = radius * 2.2;
    starts.push([centre.x - Math.sin(yaw) * distance, centre.y - Math.cos(yaw) * distance, height, yaw, Math.atan2(centre.z - height, distance), 55]);
  }
  let best: { p: number[]; error: number } | null = null;
  for (const start of starts) { const result = refine(start, points, aspect); if (!best || result.error < best.error) best = result; if (best.error < 1e-8) break; }
  if (!best) return null;
  const rms = Math.sqrt(best.error / points.length);
  const plausible = best.p[2] > -.5 && best.p[2] < 60 && points.every((c) => projectPoint(c.world, toCamera(best!.p), aspect));
  const reliable = plausible && rms < .025;
  return { camera: toCamera(best.p), rms, reliable, message: !reliable ? "These points do not give a trustworthy camera. Check each pair, add more well-spread points, or adjust the camera manually." : points.length < 6 ? "Fits, but with few points. Six or more, at different heights and depths, are recommended." : "Camera fits the identified points." };
}

/** The Phase 2A photo (if any) presented alongside the additional references, as one list. */
export function referencePhotos(layout: VenueLayout): StageReferencePhoto[] {
  const capture = layout.capture;
  const primary: StageReferencePhoto[] = capture?.sourcePhoto && capture.photoMatch ? [{
    id: PRIMARY_REFERENCE_ID, name: capture.sourcePhoto.name, viewpoint: "front", photo: capture.sourcePhoto, camera: capture.photoMatch,
    calibration: capture.photoMatch.approximate ? "default" : "manual", annotations: capture.annotations, measurements: capture.measurements, controlPoints: [], visible: true,
  }] : [];
  return [...primary, ...(layout.references ?? [])];
}

export interface AssociationSuggestion { kind: "object" | "fixture"; id: string; name: string; distance: number }
/** Existing entities whose projection lies near a point in this photo. Suggestions only — never auto-merged. */
export function suggestAssociations(point: StageImagePoint, layout: VenueLayout, camera: CameraPose, aspect: number, only: "object" | "fixture", reach = .12): AssociationSuggestion[] {
  const candidates = only === "fixture" ? layout.fixtures : layout.objects.filter((o) => o.visible !== false && o.type !== "zone" && o.type !== "ceiling");
  return candidates.flatMap((c) => {
    const p = projectPoint(c.position, camera, aspect);
    if (!p) return [];
    const distance = Math.hypot(p.x - point.x, (p.y - point.y) / aspect);
    return distance <= reach ? [{ kind: only, id: c.id, name: c.name, distance }] : [];
  }).sort((a, b) => a.distance - b.distance).slice(0, 4);
}

/** Named points of existing geometry a user can pick as correspondences. */
export function controlCandidates(layout: VenueLayout): { label: string; world: StagePoint }[] {
  const out: { label: string; world: StagePoint }[] = [];
  const { room, stage } = layout; const sy = room.depth * .27;
  if (layout.shell?.stage !== false) for (const [name, x, y] of [["front left", -1, -1], ["front right", 1, -1], ["back right", 1, 1], ["back left", -1, 1]] as const) out.push({ label: `Stage ${name} corner (top)`, world: { x: x * stage.width / 2, y: sy + y * stage.depth / 2, z: stage.height } });
  for (const [name, x] of [["left", -1], ["right", 1]] as const) {
    out.push({ label: `Back wall ${name}, floor`, world: { x: x * room.width / 2, y: room.depth / 2, z: 0 } });
    out.push({ label: `Back wall ${name}, ceiling`, world: { x: x * room.width / 2, y: room.depth / 2, z: room.height } });
  }
  for (const o of layout.objects.filter((o) => o.visible !== false && o.type !== "zone" && o.type !== "ceiling").slice(0, 40)) {
    const a = o.rotation.z * Math.PI / 180; const hx = o.size.x / 2; const top = o.position.z + o.size.z / 2;
    for (const [name, k] of [["left", -1], ["right", 1]] as const) out.push({ label: `${o.name}: ${name} ${o.type === "truss" ? "end" : "top corner"}`, world: { x: o.position.x + Math.cos(a) * hx * k + Math.sin(a) * o.size.y / 2, y: o.position.y + Math.sin(a) * hx * k - Math.cos(a) * o.size.y / 2, z: o.type === "truss" ? o.position.z : top } });
  }
  return out;
}
