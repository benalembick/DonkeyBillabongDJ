import { isValidQuad, orderQuad } from "./homography";
import type {
  SavedStageRig,
  StageAnnotation,
  StageAnnotationType,
  StageCaptureData,
  StageFixture,
  StageFixtureKind,
  StageImagePoint,
  StageMount,
  StageObject,
  StageObjectType,
  StagePoint,
  StageReferenceMeasurement,
  VenueLayout,
} from "./types";

const uid = (prefix: string) =>
  `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
const clamp = (value: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, value));
export const distance2d = (a: StageImagePoint, b: StageImagePoint) =>
  Math.hypot(b.x - a.x, b.y - a.y);
const cross = (a: StageImagePoint, b: StageImagePoint, c: StageImagePoint) =>
  (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
const intersects = (
  a: StageImagePoint,
  b: StageImagePoint,
  c: StageImagePoint,
  d: StageImagePoint,
) => cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0;
export function isValidPolygon(points: StageImagePoint[]): boolean {
  if (points.length < 3) return false;
  for (let i = 0; i < points.length; i++)
    for (let j = i + 1; j < points.length; j++) {
      if (Math.abs(i - j) <= 1 || (i === 0 && j === points.length - 1))
        continue;
      if (
        intersects(
          points[i],
          points[(i + 1) % points.length],
          points[j],
          points[(j + 1) % points.length],
        )
      )
        return false;
    }
  return (
    Math.abs(
      points.reduce(
        (sum, p, i) =>
          sum +
          p.x * points[(i + 1) % points.length].y -
          points[(i + 1) % points.length].x * p.y,
        0,
      ),
    ) > 0.0001
  );
}
export const moveAnnotation = (
  annotation: StageAnnotation,
  dx: number,
  dy: number,
): StageAnnotation => ({
  ...annotation,
  points: annotation.points.map((p) => ({
    x: clamp(p.x + dx, 0, 1),
    y: clamp(p.y + dy, 0, 1),
  })),
});
export const moveAnnotationVertex = (
  annotation: StageAnnotation,
  index: number,
  point: StageImagePoint,
): StageAnnotation => ({
  ...annotation,
  points: annotation.points.map((p, i) =>
    i === index ? { x: clamp(point.x, 0, 1), y: clamp(point.y, 0, 1) } : p,
  ),
});
export function insertAnnotationVertex(
  annotation: StageAnnotation,
  after: number,
): StageAnnotation {
  const a = annotation.points[after],
    b = annotation.points[(after + 1) % annotation.points.length];
  const points = annotation.points.slice();
  points.splice(after + 1, 0, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  return { ...annotation, points };
}
export const removeAnnotationVertex = (
  annotation: StageAnnotation,
  index: number,
): StageAnnotation =>
  annotation.points.length <= (annotation.shape === "line" ? 2 : 3)
    ? annotation
    : {
        ...annotation,
        points: annotation.points.filter((_, i) => i !== index),
      };
export function resizeAnnotation(
  annotation: StageAnnotation,
  scale: number,
): StageAnnotation {
  const b = annotationBounds(annotation);
  return {
    ...annotation,
    points: annotation.points.map((p) => ({
      x: clamp(b.centre.x + (p.x - b.centre.x) * scale, 0, 1),
      y: clamp(b.centre.y + (p.y - b.centre.y) * scale, 0, 1),
    })),
  };
}

export function metresPerNormalisedUnit(
  measurement?: StageReferenceMeasurement,
): number | null {
  if (!measurement || measurement.distance <= 0) return null;
  const span = distance2d(measurement.a, measurement.b);
  if (span < 0.0001) return null;
  return (
    (measurement.distance * (measurement.unit === "ft" ? 0.3048 : 1)) / span
  );
}

export function annotationBounds(annotation: StageAnnotation) {
  const xs = annotation.points.map((p) => p.x);
  const ys = annotation.points.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  const right = Math.max(...xs);
  const bottom = Math.max(...ys);
  return {
    x,
    y,
    width: Math.max(0.01, right - x),
    height: Math.max(0.01, bottom - y),
    centre: { x: (x + right) / 2, y: (y + bottom) / 2 },
  };
}

export function imagePointToStage(
  point: StageImagePoint,
  layout: Pick<VenueLayout, "room">,
  z = 0,
): StagePoint {
  return {
    x: (point.x - 0.5) * layout.room.width,
    y: (0.5 - point.y) * layout.room.depth,
    z,
  };
}

const objectType = (type: StageAnnotationType): StageObjectType | null =>
  (
    ({
      "stage-floor": "platform",
      "raised-platform": "platform",
      "back-wall": "wall",
      "left-wall": "wall",
      "right-wall": "wall",
      ceiling: "wall",
      "dj-booth": "booth",
      truss: "truss",
      "lighting-stand": "stand",
      speaker: "speaker",
      "led-screen": "screen",
      "projection-screen": "screen",
      curtain: "scenery",
      furniture: "table",
      performer: "performer",
      "custom-object": "scenery",
      "custom-surface": "scenery",
      fixture: null,
    }) satisfies Record<StageAnnotationType, StageObjectType | null>
  )[type];

export function annotationToObject(
  annotation: StageAnnotation,
  layout: VenueLayout,
  measurement?: StageReferenceMeasurement,
): StageObject | null {
  const type = objectType(annotation.type);
  if (!type || !annotation.points.length) return null;
  const bounds = annotationBounds(annotation);
  const scale = metresPerNormalisedUnit(measurement);
  const width = clamp(
    scale ? bounds.width * scale : bounds.width * layout.room.width,
    0.1,
    layout.room.width,
  );
  const apparentHeight = clamp(
    scale ? bounds.height * scale : bounds.height * layout.room.height,
    0.05,
    layout.room.height,
  );
  const depth =
    annotation.depth ??
    (type === "platform"
      ? Math.max(0.5, bounds.height * layout.room.depth)
      : type === "wall" || type === "screen"
        ? 0.12
        : Math.max(0.3, width * 0.35));
  const height =
    annotation.height ??
    (type === "platform"
      ? annotation.type === "stage-floor"
        ? 0.05
        : layout.stage.height
      : apparentHeight);
  const floor =
    annotation.type === "back-wall" ||
    annotation.type === "left-wall" ||
    annotation.type === "right-wall" ||
    annotation.type === "ceiling"
      ? height / 2
      : layout.stage.height + height / 2;
  const position = imagePointToStage(bounds.centre, layout, floor);
  return {
    id: `capture-object-${annotation.id}`,
    type,
    name: annotation.label || annotation.type.replaceAll("-", " "),
    position,
    size: { x: width, y: depth, z: height },
    rotation: { x: 0, y: 0, z: 0 },
    visible: true,
    aimable: true,
    sourceAnnotationId: annotation.id,
    material: {
      sourceImageId: layout.capture?.sourcePhoto?.id,
      crop: {
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height,
      },
      opacity: 1,
      brightness: 1,
      scale: 1,
      rotation: 0,
      tint: "#ffffff",
      visible: true,
      // Four traced corners allow perspective-correct extraction; floors map onto the top face.
      ...(annotation.points.length === 4 && isValidQuad(annotation.points)
        ? {
            quad: orderQuad(annotation.points),
            face: type === "platform" ? ("top" as const) : ("front" as const),
          }
        : {}),
      ...annotation.material,
    },
  };
}

export function generateCapturedObjects(
  capture: StageCaptureData,
  layout: VenueLayout,
): { objects: StageObject[]; unresolved: string[] } {
  const measurement = capture.measurements[0];
  const unresolved: string[] = [];
  const objects = capture.annotations.flatMap((a) => {
    const result = annotationToObject(a, layout, measurement);
    if (!result && a.type !== "fixture")
      unresolved.push(
        `${a.label || a.type} needs a supporting surface or depth.`,
      );
    return result ? [result] : [];
  });
  if (!measurement)
    unresolved.push(
      "No reference measurement: generated dimensions are approximate and remain editable.",
    );
  return { objects, unresolved };
}

export interface DistributionOptions {
  count: number;
  kind: StageFixtureKind;
  mount: StageMount;
  start: StagePoint;
  end: StagePoint;
  endOffset: number;
  symmetrical: boolean;
  alternatingKind?: StageFixtureKind;
  group?: string;
  target?: StagePoint;
}
export function distributeFixtures(
  options: DistributionOptions,
): StageFixture[] {
  const count = Math.max(1, Math.min(64, Math.round(options.count)));
  const dx = options.end.x - options.start.x;
  const dy = options.end.y - options.start.y;
  const dz = options.end.z - options.start.z;
  const length = Math.hypot(dx, dy, dz) || 1;
  const off = clamp(options.endOffset, 0, length / 2);
  return Array.from({ length: count }, (_, i) => {
    const t0 = count === 1 ? 0.5 : i / (count - 1);
    const t = (off + t0 * Math.max(0, length - off * 2)) / length;
    const kind =
      options.alternatingKind && i % 2 ? options.alternatingKind : options.kind;
    return {
      id: uid("vf"),
      fixtureId: null,
      name: `Virtual ${kind} ${i + 1}`,
      category: kind,
      kind,
      mount: options.mount,
      mountedToId: null,
      group: options.group ?? "Distributed",
      visible: true,
      position: {
        x: options.start.x + dx * t,
        y: options.start.y + dy * t,
        z: options.start.z + dz * t,
      },
      rotation: { x: 0, y: 0, z: 0 },
      target: options.target ?? { x: 0, y: 0, z: 0.2 },
      targetObjectId: null,
      beamAngle: kind === "wash" ? 42 : 22,
      beamCount: kind === "multibeam" ? 8 : 1,
      colourMixing: "rgb",
      approximatePanRange: 540,
      approximateTiltRange: 270,
    };
  });
}

export function makeRig(
  name: string,
  objects: StageObject[],
  fixtures: StageFixture[],
): SavedStageRig {
  const all = [
    ...objects.map((o) => o.position),
    ...fixtures.map((f) => f.position),
  ];
  const origin = all.length
    ? {
        x: all.reduce((s, p) => s + p.x, 0) / all.length,
        y: all.reduce((s, p) => s + p.y, 0) / all.length,
        z: Math.min(...all.map((p) => p.z)),
      }
    : { x: 0, y: 0, z: 0 };
  const shift = (p: StagePoint) => ({
    x: p.x - origin.x,
    y: p.y - origin.y,
    z: p.z - origin.z,
  });
  return {
    id: uid("rig"),
    name: name.trim().slice(0, 80) || "My DJ Rig",
    schemaVersion: 1,
    createdAt: Date.now(),
    objects: objects.map((o) => ({
      ...structuredClone(o),
      position: shift(o.position),
    })),
    fixtures: fixtures.map((f) => ({
      ...structuredClone(f),
      fixtureId: null,
      position: shift(f.position),
      target: shift(f.target),
    })),
  };
}

export function placeRig(
  rig: SavedStageRig,
  at: StagePoint,
  rotation = 0,
): { objects: StageObject[]; fixtures: StageFixture[] } {
  const angle = (rotation * Math.PI) / 180;
  const transform = (p: StagePoint) => ({
    x: at.x + p.x * Math.cos(angle) - p.y * Math.sin(angle),
    y: at.y + p.x * Math.sin(angle) + p.y * Math.cos(angle),
    z: at.z + p.z,
  });
  const objectIds = new Map(rig.objects.map((o) => [o.id, uid("rig-object")]));
  return {
    objects: rig.objects.map((o) => ({
      ...structuredClone(o),
      id: objectIds.get(o.id)!,
      position: transform(o.position),
      rotation: { ...o.rotation, z: o.rotation.z + rotation },
    })),
    fixtures: rig.fixtures.map((f) => ({
      ...structuredClone(f),
      id: uid("rig-fixture"),
      fixtureId: null,
      position: transform(f.position),
      target: transform(f.target),
      rotation: { ...f.rotation, z: f.rotation.z + rotation },
      mountedToId: f.mountedToId
        ? (objectIds.get(f.mountedToId) ?? null)
        : null,
    })),
  };
}
