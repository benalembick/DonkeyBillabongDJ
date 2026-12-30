export type StageMode = "design" | "preview" | "rehearsal" | "live" | "replay";
export type StageView = "perspective" | "photo-match" | "reference" | "top" | "front" | "left" | "right" | "side";
export type StageFixtureKind = "par" | "wash" | "spot" | "moving-head" | "bar" | "strobe" | "laser" | "multibeam" | "other";
export type StageMount = "floor" | "stage" | "truss" | "stand" | "wall" | "ceiling" | "custom";
export type StageObjectType = "model" | "door" | "window" | "column" | "zone" | "ceiling" | "booth" | "platform" | "truss" | "vertical-truss" | "wall" | "speaker" | "screen" | "scenery" | "performer" | "singer" | "guitarist" | "bassist" | "keyboard" | "piano" | "drums" | "lectern" | "chair" | "table" | "stand" | "marker";
export type StageEnvironmentPreset = "design" | "rehearsal" | "performance" | "custom";

export interface StagePoint { x: number; y: number; z: number }
export interface StageRotation { x: number; y: number; z: number }
export interface StageFixture {
  id: string;
  fixtureId: string | null;
  name: string;
  category: string;
  position: StagePoint;
  rotation: StageRotation;
  approximatePanRange: number;
  approximateTiltRange: number;
  kind: StageFixtureKind;
  mount: StageMount;
  mountedToId?: string | null;
  group?: string;
  visible?: boolean;
  target: StagePoint;
  targetObjectId?: string | null;
  beamAngle: number;
  beamCount: number;
  colourMixing: "rgb" | "rgbw" | "white" | "wheel";
  /** A photo marker the user has not yet associated or confirmed as virtual. */
  unassigned?: boolean;
  /** An imported association that does not exist in this installation's patch. */
  unresolvedPatch?: boolean;
  rigInstance?: StageRigInstance;
}
export interface StageObject {
  id: string;
  type: StageObjectType;
  name: string;
  position: StagePoint;
  size: StagePoint;
  rotation: StageRotation;
  visible?: boolean;
  aimable?: boolean;
  sourceAnnotationId?: string;
  material?: StageSurfaceMaterial;
  /** Phase 2B (all optional; absent on older scenes). */
  provenance?: StageProvenance;
  model?: StageModelRef;
  /** Footprint relative to the object centre (metres), for non-rectangular platforms and zones. */
  outline?: { x: number; y: number }[];
  planElementId?: string;
  /** State as generated, so manual edits can be detected before regenerating. */
  generatedSignature?: string;
  /** Simplified editable stand-in over an imported scan. */
  proxy?: boolean;
  dimensionSource?: StageDimensionSource;
  rigInstance?: StageRigInstance;
  /** Screens only: show the live VDJ Program output on this surface (Unified Show Control). */
  screen?: import("./screen").StageScreen;
}
export interface StageCamera { id: string; name: string; position: StagePoint; target: StagePoint; fieldOfView?: number }

export interface StageSurfaceMaterial {
  sourceImageId?: string;
  crop?: { x: number; y: number; width: number; height: number };
  position?: { x: number; y: number };
  scale?: number;
  rotation?: number;
  opacity?: number;
  brightness?: number;
  tint?: string;
  visible?: boolean;
  /** Four photo corners (TL, TR, BR, BL; normalised) for perspective-correct extraction. */
  quad?: StageImagePoint[];
  /** Box face that carries the texture. Absent = front (legacy). */
  face?: StageTextureFace;
}

export type StageSetupType = "installed-lighting" | "empty-venue" | "mobile-dj" | "live-performance" | "permanent-installation" | "custom";
export type StageReconstructionMethod = "blank" | "quick-photo" | "guided-photo" | "template" | "saved-rig";

export type StageTextureFace = "front" | "back" | "left" | "right" | "top";
export type StageProvenance = "manual" | "photo" | "floor-plan" | "model" | "rig" | "template";
export type StageDimensionSource = "user" | "calibrated" | "source-file" | "estimated";
export interface StageRigInstance { id: string; rigId: string; name: string }

export type StageModelFormat = "glb" | "gltf" | "obj" | "stl" | "ply";
export type StageModelUnit = "m" | "cm" | "mm" | "in" | "ft";
export type StageModelUsage = "complete-venue" | "environment" | "equipment" | "dj-booth" | "speaker" | "lighting-stand" | "truss" | "furniture" | "decoration" | "custom";
export interface StageModelStats { meshes: number; triangles: number; vertices: number; textures: number; maxTextureSize: number; bytes: number }
/** A reference to an imported model. The source asset is never modified; optimisation happens at load time. */
export interface StageModelRef {
  assetId: string;
  hash: string;
  name: string;
  format: StageModelFormat;
  /** True when the asset is a zip of several files (glTF + .bin + textures, OBJ + MTL, …). */
  bundle: boolean;
  entry: string;
  usage: StageModelUsage;
  scan?: boolean;
  unit: StageModelUnit;
  upAxis: "y" | "z";
  /** Heading applied inside the model before it is measured, degrees. */
  heading: number;
  /** Extra uniform scale from a user-entered reference dimension. */
  scale: number;
  /** Dimensions (metres) after unit, axis, heading and scale. The object size scales relative to this. */
  nativeSize: StagePoint;
  stats?: StageModelStats;
  /** 0 or absent = original textures. */
  maxTextureSize?: number;
  /** Vertex-clustering grid (cells along the longest side); 0 or absent = original mesh. */
  simplify?: number;
  /** Replace unlit materials with lit ones so the stage lights affect them. */
  relight?: boolean;
}
export interface StageLibraryItem { id: string; name: string; schemaVersion: 1; size: StagePoint; model: StageModelRef; createdAt: number }
export type StageAnnotationType = "stage-floor" | "raised-platform" | "back-wall" | "left-wall" | "right-wall" | "ceiling" | "dj-booth" | "truss" | "lighting-stand" | "speaker" | "led-screen" | "projection-screen" | "curtain" | "furniture" | "performer" | "fixture" | "custom-object" | "custom-surface";
export type StageAnnotationShape = "point" | "rectangle" | "quad" | "polygon" | "line";
export interface StageImagePoint { x: number; y: number }
export interface StageAnnotation {
  id: string;
  type: StageAnnotationType;
  shape: StageAnnotationShape;
  label: string;
  points: StageImagePoint[];
  visible: boolean;
  supportingSurfaceId?: string;
  depth?: number;
  height?: number;
  labelVisible?: boolean;
  outlineVisible?: boolean;
  material?: StageSurfaceMaterial;
}
export interface StageReferenceMeasurement { id: string; label: string; a: StageImagePoint; b: StageImagePoint; distance: number; unit: "m" | "ft" }
export interface StagePhotoAsset {
  id: string;
  name: string;
  mimeType: string;
  dataUrl?: string;
  assetId?: string;
  contentHash?: string;
  previewDataUrl?: string;
  byteSize?: number;
  storage?: "indexeddb" | "legacy-data-url";
  width: number;
  height: number;
  rotation: 0 | 90 | 180 | 270;
  crop: { x: number; y: number; width: number; height: number };
  zoom: number;
  pan: { x: number; y: number };
}
export interface StagePhotoMatch {
  position: StagePoint;
  target: StagePoint;
  fieldOfView: number;
  cameraHeight: number;
  approximate: boolean;
  overlayOpacity: number;
  rotation?: StageRotation;
  projection?: "perspective";
  original?: { position: StagePoint; target: StagePoint; fieldOfView: number; cameraHeight: number };
}
export interface StageCaptureData {
  schemaVersion: 1;
  method: StageReconstructionMethod;
  setupType: StageSetupType;
  sourcePhoto?: StagePhotoAsset;
  annotations: StageAnnotation[];
  measurements: StageReferenceMeasurement[];
  dimensions: Partial<{ stageWidth: number; stageDepth: number; stageHeight: number; roomWidth: number; roomDepth: number; ceilingHeight: number }>;
  photoMatch?: StagePhotoMatch;
  unresolvedIssues: string[];
  generatedAt?: number;
  draftObjects?: StageObject[];
  draftFixtures?: StageFixture[];
  viewMode?: "photo" | "split" | "3d";
  backdropMode?: "photo" | "textured" | "neutral" | "combined";
}

export interface SavedStageRig {
  id: string;
  name: string;
  schemaVersion: 1;
  objects: StageObject[];
  fixtures: StageFixture[];
  createdAt: number;
}
export interface StageControlPoint { id: string; label: string; world: StagePoint; image: StageImagePoint }
/** An annotation on an additional reference photo. `objectId`/`fixtureId` link it to one shared scene entity. */
export interface StageReferenceAnnotation extends StageAnnotation { objectId?: string | null; fixtureId?: string | null }
export type StageViewpoint = "front" | "rear" | "left" | "right" | "front-left" | "front-right" | "elevated" | "close-up" | "custom";
export interface StageReferencePhoto {
  id: string;
  name: string;
  viewpoint: StageViewpoint;
  photo: StagePhotoAsset;
  camera: StagePhotoMatch;
  calibration: "default" | "manual" | "solved";
  /** RMS reprojection error of the last solve, in fractions of image width. */
  solveError?: number;
  annotations: StageReferenceAnnotation[];
  measurements: StageReferenceMeasurement[];
  controlPoints: StageControlPoint[];
  visible: boolean;
}

export type StagePlanElementKind = "external-wall" | "internal-wall" | "stage" | "platform" | "dj-booth" | "performance-area" | "audience-area" | "door" | "window" | "column" | "truss" | "stand" | "speaker" | "zone";
export interface StagePlanElement {
  id: string;
  kind: StagePlanElementKind;
  label: string;
  /** Normalised plan-image points. */
  points: StageImagePoint[];
  closed?: boolean;
  height?: number;
  thickness?: number;
  width?: number;
  depth?: number;
}
export interface StagePlanDefaults { wallHeight: number; wallThickness: number; ceilingHeight: number; stageHeight: number; platformHeight: number; doorHeight: number; windowHeight: number; windowSill: number; trussHeight: number; mountHeight: number; ceiling: boolean }
export interface StageFloorPlan {
  schemaVersion: 1;
  photo: StagePhotoAsset;
  calibration: { a: StageImagePoint; b: StageImagePoint; distance: number; unit: "m" | "ft" } | null;
  /** Clockwise degrees the plan is turned to align it with the stage axes. */
  rotation: number;
  origin: StageImagePoint | null;
  opacity: number;
  gridSize: number;
  elements: StagePlanElement[];
  /** Ids generated last time, so objects the user deleted are not silently restored. */
  generatedIds?: string[];
  defaults: StagePlanDefaults;
}

export interface StageSceneMeasurement { id: string; label: string; a: StagePoint; b: StagePoint; source: "calibrated" | "estimated"; visible: boolean }
export interface StageSnapSettings { floor: boolean; grid: boolean; wall: boolean; truss: boolean; stand: boolean; endpoints: boolean; centres: boolean; guides: boolean }

export interface VenueLayout {
  version: 2;
  id: string;
  name: string;
  room: { width: number; depth: number; height: number };
  stage: { width: number; depth: number; height: number };
  fixtures: StageFixture[];
  objects: StageObject[];
  cameras: StageCamera[];
  background: string;
  haze: number;
  ambient: number;
  grid: number;
  environmentPreset?: StageEnvironmentPreset;
  houseLights?: boolean;
  beamVisibility?: number;
  gridVisible?: boolean;
  capture?: StageCaptureData;
  references?: StageReferencePhoto[];
  activeReferenceId?: string;
  floorPlan?: StageFloorPlan;
  measurements?: StageSceneMeasurement[];
  snap?: StageSnapSettings;
  /** Hide the default room walls / stage box when a plan or imported venue provides them. Absent = shown. */
  shell?: { walls?: boolean; stage?: boolean };
  units?: "metric" | "imperial";
  statusBadges?: boolean;
  updatedAt: number;
}

export interface StageCameraState {
  position: StagePoint;
  target: StagePoint;
  fieldOfView?: number;
}

/** LS5: what a laser draws on the stage. Shape geometry is only known for virtual patterns; a DMX-driven fixture pattern is drawn as its scan envelope. */
export interface LaserRenderState {
  /** Normalised shape paths (about −1…1 on both axes). Empty when the geometry is unknown. */
  paths: { pts: [number, number][]; closed: boolean }[];
  shapeKnown: boolean;
  emitting: boolean;
  /** Half-angle of the scan envelope in degrees (the PES manual's ±25° — interpretation unverified). */
  scanDeg: number;
  rotationDeg: number;
  size: number;
  /** Where the state came from: the real DMX values, or an on-screen effect preview. */
  source: "dmx" | "preview";
}

export interface StageRenderFixture extends StageFixture {
  brightness: number;
  colour: string;
  pan: number;
  tilt: number;
  strobe: number;
  gobo: number;
  zoom: number;
  status: "virtual" | "logical" | "test";
  /** Set for lasers (LS5). */
  laser?: LaserRenderState;
}

export interface StageTestLook {
  enabled: boolean;
  /** LS5: an effect preview's shape, drawn on the stage for a laser fixture. */
  laserShape?: { paths: { pts: [number, number][]; closed: boolean }[]; size: number };
  intensity: number;
  colour: string;
  pan: number;
  tilt: number;
  strobe: number;
  gobo: number;
  zoom: number;
}

