/**
 * Phase 2C preparation: the contract an analyser (segmentation, object detection or depth estimation,
 * local or hosted) would satisfy. No analyser ships today and nothing here calls one.
 *
 * Suggestions are expressed in the structures the manual tools already use (normalised image
 * annotations, measurements, camera poses, ordinary stage objects), so an accepted suggestion is
 * edited exactly like a hand-made one. Nothing is applied without the user accepting it, and an
 * analyser has no access to the lighting patch or output.
 */
import type { StageAnnotation, StageImagePoint, StageObject, StagePhotoAsset, StagePhotoMatch } from "./types";

export type StageSuggestion = { id: string; confidence: number; source: string } & (
  | { kind: "annotation"; annotation: StageAnnotation }
  | { kind: "camera"; camera: StagePhotoMatch }
  /** Relative or metric depth at normalised image points. */
  | { kind: "depth"; samples: (StageImagePoint & { depth: number })[]; metric: boolean }
  /** Geometry is always estimated until the user confirms its dimensions. */
  | { kind: "object"; object: Omit<StageObject, "id" | "dimensionSource"> }
);

export interface StageAnalyser {
  id: string;
  label: string;
  /** "hosted" analysers send the photograph off this machine and need explicit consent per use. */
  location: "local" | "hosted";
  analyse(photos: { photo: StagePhotoAsset; image: Blob }[], signal: AbortSignal, progress?: (fraction: number) => void): Promise<StageSuggestion[]>;
}
