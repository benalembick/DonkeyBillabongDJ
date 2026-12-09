export type StageMode = "design" | "preview" | "rehearsal" | "live" | "replay";
export type StageView = "perspective" | "top" | "front" | "left" | "right" | "side";
export type StageFixtureKind = "par" | "wash" | "spot" | "moving-head" | "bar" | "strobe" | "laser" | "multibeam" | "other";
export type StageMount = "floor" | "stage" | "truss" | "stand" | "wall" | "ceiling" | "custom";
export type StageObjectType = "booth" | "platform" | "truss" | "vertical-truss" | "wall" | "speaker" | "screen" | "scenery" | "performer" | "singer" | "guitarist" | "bassist" | "keyboard" | "piano" | "drums" | "lectern" | "chair" | "table" | "stand" | "marker";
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
}
export interface StageCamera { id: string; name: string; position: StagePoint; target: StagePoint }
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
  updatedAt: number;
}

export interface StageCameraState {
  position: StagePoint;
  target: StagePoint;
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
}

export interface StageTestLook {
  enabled: boolean;
  intensity: number;
  colour: string;
  pan: number;
  tilt: number;
  strobe: number;
  gobo: number;
  zoom: number;
}

