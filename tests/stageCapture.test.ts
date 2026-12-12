import { describe, expect, it } from "vitest";
import {
  annotationBounds,
  annotationToObject,
  distributeFixtures,
  imagePointToStage,
  insertAnnotationVertex,
  isValidPolygon,
  makeRig,
  metresPerNormalisedUnit,
  moveAnnotation,
  moveAnnotationVertex,
  placeRig,
  removeAnnotationVertex,
} from "../src/lighting/stage/capture";
import { hashStageImage } from "../src/lighting/stage/assets";
import { VirtualStage } from "../src/lighting/stage/VirtualStage";
import type {
  StageAnnotation,
  StageCaptureData,
  StageFixture,
  StageObject,
  StageReferenceMeasurement,
  VenueLayout,
} from "../src/lighting/stage/types";

const layout = {
  room: { width: 10, depth: 8, height: 4 },
  stage: { width: 6, depth: 3, height: 0.4 },
  capture: { sourcePhoto: { id: "photo" } },
} as VenueLayout;
const measurement: StageReferenceMeasurement = {
  id: "m",
  label: "two metres",
  a: { x: 0.1, y: 0.5 },
  b: { x: 0.5, y: 0.5 },
  distance: 2,
  unit: "m",
};
const annotation: StageAnnotation = {
  id: "a",
  type: "dj-booth",
  shape: "rectangle",
  label: "Booth",
  visible: true,
  points: [
    { x: 0.3, y: 0.4 },
    { x: 0.7, y: 0.4 },
    { x: 0.7, y: 0.7 },
    { x: 0.3, y: 0.7 },
  ],
};

describe("stage capture calibration and projection", () => {
  it("derives scale from a known normalized photo span", () =>
    expect(metresPerNormalisedUnit(measurement)).toBeCloseTo(5));
  it("maps normalized image points into the stage coordinate system", () =>
    expect(imagePointToStage({ x: 0.75, y: 0.25 }, layout, 1)).toEqual({
      x: 2.5,
      y: 2,
      z: 1,
    }));
  it("generates editable geometry with source association and a per-surface photo crop", () => {
    const object = annotationToObject(annotation, layout, measurement)!;
    expect(object.type).toBe("booth");
    expect(object.size.x).toBeCloseTo(2);
    expect(object.sourceAnnotationId).toBe("a");
    expect(object.material?.sourceImageId).toBe("photo");
    expect(object.material?.crop?.width).toBeCloseTo(0.4);
  });
  it("crops to the traced pixels without forcing the photograph centre into the crop", () => {
    const corner = {
      ...annotation,
      points: [
        { x: 0.7, y: 0.7 },
        { x: 0.9, y: 0.7 },
        { x: 0.9, y: 0.9 },
        { x: 0.7, y: 0.9 },
      ],
    };
    const bounds = annotationBounds(corner);
    expect(bounds.x).toBeCloseTo(0.7);
    expect(bounds.y).toBeCloseTo(0.7);
    expect(bounds.width).toBeCloseTo(0.2);
    expect(bounds.height).toBeCloseTo(0.2);
    const crop = annotationToObject(corner, layout)?.material?.crop;
    expect(crop?.x).toBeCloseTo(0.7);
    expect(crop?.y).toBeCloseTo(0.7);
    expect(crop?.width).toBeCloseTo(0.2);
    expect(crop?.height).toBeCloseTo(0.2);
  });
});

describe("interactive annotation geometry", () => {
  const polygon: StageAnnotation = {
    id: "poly",
    type: "custom-surface",
    shape: "polygon",
    label: "Surface",
    visible: true,
    points: [
      { x: 0.1, y: 0.1 },
      { x: 0.8, y: 0.1 },
      { x: 0.7, y: 0.8 },
      { x: 0.2, y: 0.7 },
    ],
  };
  it("accepts ordinary polygons and rejects self-intersections", () => {
    expect(isValidPolygon(polygon.points)).toBe(true);
    expect(
      isValidPolygon([
        { x: 0.1, y: 0.1 },
        { x: 0.8, y: 0.8 },
        { x: 0.8, y: 0.1 },
        { x: 0.1, y: 0.8 },
      ]),
    ).toBe(false);
  });
  it("moves a vertex and complete annotation in normalized image coordinates", () => {
    expect(
      moveAnnotationVertex(polygon, 1, { x: 0.9, y: 0.2 }).points[1],
    ).toEqual({ x: 0.9, y: 0.2 });
    expect(moveAnnotation(polygon, 0.1, -0.05).points[0]).toEqual({
      x: 0.2,
      y: 0.05,
    });
  });
  it("inserts and removes vertices without producing an invalid point count", () => {
    const inserted = insertAnnotationVertex(polygon, 0);
    expect(inserted.points).toHaveLength(5);
    expect(inserted.points[1]).toEqual({ x: 0.45, y: 0.1 });
    expect(removeAnnotationVertex(inserted, 1).points).toHaveLength(4);
    const triangle = { ...polygon, points: polygon.points.slice(0, 3) };
    expect(removeAnnotationVertex(triangle, 0).points).toHaveLength(3);
  });
  it("preserves texture adjustments through annotation JSON persistence", () => {
    const saved = {
      ...polygon,
      material: {
        opacity: 0.6,
        brightness: 1.2,
        scale: 1.4,
        rotation: 12,
        tint: "#ffeecc",
        visible: true,
      },
    };
    expect(
      (JSON.parse(JSON.stringify(saved)) as StageAnnotation).material,
    ).toEqual(saved.material);
  });
});

describe("durable stage assets", () => {
  it("uses stable content hashes for deduplication", async () => {
    const bytes = new TextEncoder().encode("same venue photograph").buffer;
    expect(await hashStageImage(bytes)).toBe(
      await hashStageImage(bytes.slice(0)),
    );
  });
});

describe("Photo Match persistence", () => {
  it("restores manually adjusted camera state from scene persistence", () => {
    const values = new Map<string, string>();
    const previous = globalThis.localStorage;
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => values.get(k) ?? null,
        setItem: (k: string, v: string) => values.set(k, v),
        removeItem: (k: string) => values.delete(k),
      },
    });
    try {
      const capture: StageCaptureData = {
        schemaVersion: 1,
        method: "guided-photo",
        setupType: "custom",
        annotations: [],
        measurements: [],
        dimensions: {},
        unresolvedIssues: [],
        photoMatch: {
          position: { x: 0, y: -8, z: 2 },
          target: { x: 0, y: 2, z: 1 },
          fieldOfView: 50,
          cameraHeight: 2,
          approximate: true,
          overlayOpacity: 0.5,
          original: {
            position: { x: 0, y: -8, z: 2 },
            target: { x: 0, y: 2, z: 1 },
            fieldOfView: 50,
            cameraHeight: 2,
          },
        },
      };
      const stage = new VirtualStage({} as never);
      stage.createCaptured(capture);
      stage.updatePhotoMatchCamera({
        position: { x: 3, y: -6, z: 2.4 },
        target: { x: 0, y: 1, z: 1.2 },
        fieldOfView: 62,
      });
      const restored = new VirtualStage({} as never).active().capture!
        .photoMatch!;
      expect(restored.position).toEqual({ x: 3, y: -6, z: 2.4 });
      expect(restored.fieldOfView).toBe(62);
    } finally {
      Object.defineProperty(globalThis, "localStorage", {
        configurable: true,
        value: previous,
      });
    }
  });
});

describe("fixture distribution", () => {
  it("uses equal spacing and end offsets and remains virtual-only", () => {
    const fixtures = distributeFixtures({
      count: 4,
      kind: "moving-head",
      alternatingKind: "wash",
      mount: "truss",
      start: { x: -3, y: 2, z: 3 },
      end: { x: 3, y: 2, z: 3 },
      endOffset: 0.5,
      symmetrical: true,
    });
    expect(fixtures.map((f) => f.position.x)).toEqual(
      expect.arrayContaining([
        expect.closeTo(-2.5),
        expect.closeTo(-0.833333),
        expect.closeTo(0.833333),
        expect.closeTo(2.5),
      ]),
    );
    expect(fixtures.map((f) => f.kind)).toEqual([
      "moving-head",
      "wash",
      "moving-head",
      "wash",
    ]);
    expect(fixtures.every((f) => f.fixtureId === null)).toBe(true);
  });
});

describe("saved DJ rigs", () => {
  const object: StageObject = {
    id: "stand",
    type: "stand",
    name: "Stand",
    position: { x: 2, y: 3, z: 1 },
    size: { x: 1, y: 1, z: 2 },
    rotation: { x: 0, y: 0, z: 0 },
  };
  const fixture: StageFixture = {
    id: "light",
    fixtureId: "physical-1",
    name: "Light",
    category: "moving",
    kind: "moving-head",
    mount: "stand",
    mountedToId: "stand",
    position: { x: 2, y: 3, z: 2 },
    rotation: { x: 0, y: 0, z: 0 },
    approximatePanRange: 540,
    approximateTiltRange: 270,
    target: { x: 2, y: 0, z: 0 },
    beamAngle: 22,
    beamCount: 1,
    colourMixing: "rgb",
  };
  it("preserves relative placement and mounting but never imports a physical patch association", () => {
    const rig = makeRig("Test rig", [object], [fixture]);
    const placed = placeRig(rig, { x: 10, y: 5, z: 0 }, 90);
    expect(rig.fixtures[0].fixtureId).toBeNull();
    expect(placed.fixtures[0].mountedToId).toBe(placed.objects[0].id);
    expect(placed.fixtures[0].fixtureId).toBeNull();
    expect(placed.objects[0].position.x).toBeCloseTo(10);
    expect(placed.objects[0].position.y).toBeCloseTo(5);
  });
});
