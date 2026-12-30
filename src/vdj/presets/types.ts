/**
 * VDJ production preset model (V1.4B). A preset is DATA plus a shader program name; it contains no executable user input.
 * Kept compatible with future user variants, visual mixer/layers, Launchpad profiles, Auto VDJ and the external audience renderer:
 * everything a renderer needs travels in the versioned RenderState (params + look), never through preset-private channels.
 */
import type { QualityLevelId } from "../contracts/render";
import type { VisualAudioSource } from "../contracts/audioFrame";

export type TimingMode = "free" | "beat" | "bar";
/** Phrase-aware movement is intentionally absent: no authoritative phrase information exists in the app today. */
export const TIMING_MODES: readonly TimingMode[] = ["free", "beat", "bar"];

export type MappingSource = "bass" | "mid" | "treble" | "level" | "peak" | "beatPulse" | "onset" | "energy";
export const MAPPING_SOURCES: readonly MappingSource[] = ["bass", "mid", "treble", "level", "peak", "beatPulse", "onset", "energy"];
export type MappingTarget = "scale" | "rotation" | "speed" | "brightness" | "distortion" | "cameraMovement";
export const MAPPING_TARGETS: readonly MappingTarget[] = ["scale", "rotation", "speed", "brightness", "distortion", "cameraMovement"];
export type Curve = "linear" | "easeIn" | "easeOut" | "smoothstep";
export const CURVES: readonly Curve[] = ["linear", "easeIn", "easeOut", "smoothstep"];

export interface Mapping {
  id: string;
  enabled: boolean;
  source: MappingSource;
  target: MappingTarget;
  inMin: number;
  inMax: number;
  outMin: number;
  outMax: number;
  /** Sensitivity multiplier on the normalised input. */
  amount: number;
  attackMs: number;
  releaseMs: number;
  invert: boolean;
  curve: Curve;
}
export const MAX_MAPPINGS = 8;

export interface ParamSpec { id: string; label: string; min: number; max: number; def: number; step: number; /** UI section ("Audio", "Advanced"...); absent = basic. */ group?: string }
export type ParamValues = Record<string, number>;

export type RenderCost = "low" | "low-medium" | "medium" | "medium-high";
export type MotionClass = "none" | "low" | "moderate" | "high";
export type SafetyStatus = "not-assessed" | "assessed-implemented-checks" | "requires-review" | "failed-implemented-checks";

export interface SafetyAssessmentRef {
  status: SafetyStatus;
  /** Assessment algorithm version the status was produced with (0 = never). */
  algorithmVersion: number;
  /** Document recording the configurations actually tested. */
  ref: string;
}

export interface Variation {
  id: string;
  name: string;
  parent: string;
  /** Shader variant index (the preset's own meaning). */
  variant: number;
  params: ParamValues;
  paletteId: string;
  reactivityId: string;
  safety: SafetyAssessmentRef;
  /** Rendering-cost implication relative to the parent's classification. */
  cost: RenderCost;
}

export interface PresetDef {
  id: string;
  name: string;
  description: string;
  category: "Audio Spectrum" | "Geometric and Immersive" | "Particles and Space" | "Organic and Abstract" | "Geometric and Rhythmic" | "Classic Visualizers";
  version: number;
  owner: "factory";
  attribution: string;
  /** Static thumbnail generated from real renderer output (see scripts/vdj-chromium). */
  thumbnail: string;
  program: "bars" | "circular" | "tunnel" | "plasma" | "geometric" | "galaxy" | "magnetic" | "liquid" | "ribbons" | "feedback" | "organism" | "cosmic";
  params: ParamSpec[];
  defaultParams: ParamValues;
  defaultPaletteId: string;
  defaultReactivityId: string;
  supportedAudioInputs: readonly VisualAudioSource[];
  supportedTimingModes: readonly TimingMode[];
  supportedTargets: readonly MappingTarget[];
  renderCost: RenderCost;
  supportedQualityLevels: readonly QualityLevelId[];
  motion: MotionClass;
  safety: SafetyAssessmentRef;
  resources: { programs: number; geometries: number; particlesMax: number };
  /** Lifecycle, documented here and implemented by the renderer/runtime: */
  lifecycle: { init: string; update: string; dispose: string };
  /** Packs named parameters into the 8-slot shader array. */
  pack: (p: ParamValues, ctx: { particleCount: number; quality: number }) => number[];
  variations: Variation[];
  /** Known, documented limitations shown to the operator. */
  limitations: string[];
}
