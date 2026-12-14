import type { SnapshotComparison, EventStageSnapshot } from "../library/events/snapshot";
import type { DJSet } from "./types";

export type PreparedReadiness = "ready" | "attention" | "blocked";
export type ValidationSeverity = "blocking" | "warning" | "info";
export type ValidationTarget = "set" | "track" | "event-settings" | "transition-lab" | "library" | "auto-dj";

export interface PreparedValidationIssue {
  id: string;
  severity: ValidationSeverity;
  code: string;
  message: string;
  ref?: string;
  pair?: { outRef: string; inRef: string };
  target: ValidationTarget;
}

export interface PreparedTransitionValidation {
  outRef: string;
  inRef: string;
  preparedId: string | null;
  preparedName: string | null;
  valid: boolean;
  fallbackAvailable: boolean;
  reason: string | null;
}

export interface PreparedSetValidationReport {
  schemaVersion: 1;
  id: string;
  validatedAt: number;
  fingerprint: string;
  eventId: string;
  stageId: string;
  projectId: string;
  projectRevision: number;
  snapshotId: string;
  snapshotVersion: number;
  eventRevision: number;
  restrictionFingerprint: string;
  orderedRefs: string[];
  availableRefs: string[];
  eligibleRefs: string[];
  estimatedMixedDurationSec: number;
  targetDurationSec: number;
  transitions: PreparedTransitionValidation[];
  preparedTransitionCount: number;
  fallbackTransitionCount: number;
  mustPlay: { required: string[]; included: string[]; missing: string[] };
  snapshotFreshness: "current" | "membership" | "planning" | "mandatory" | "unavailable";
  blocking: PreparedValidationIssue[];
  warnings: PreparedValidationIssue[];
  information: PreparedValidationIssue[];
  status: PreparedReadiness;
}

export interface PreparedValidationInput {
  set: DJSet;
  snapshot: EventStageSnapshot | null;
  snapshotComparison: SnapshotComparison | null;
  orderedRefs: string[];
  unresolvedRefs: string[];
  estimatedMixedDurationSec: number;
  availability(ref: string): { available: boolean; reason?: string };
  eligibility(ref: string): string[];
  transition(outRef: string, inRef: string): PreparedTransitionValidation;
  autoDJ: { compatible: boolean; detail?: string };
  now?: number;
}

const hash = (value: unknown): string => {
  const text = JSON.stringify(value); let h = 2166136261;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
};

const issue = (severity: ValidationSeverity, code: string, message: string, target: ValidationTarget, extra: Partial<PreparedValidationIssue> = {}): PreparedValidationIssue =>
  ({ id: `${code}:${extra.ref ?? extra.pair?.outRef ?? "set"}`, severity, code, message, target, ...extra });

/**
 * Shared, side-effect-free validation used by Event Sets, Set Studio and the final Auto DJ start.
 * Historical snapshot membership is planning context only: current mandatory eligibility and file
 * availability always win.
 */
export function validatePreparedSet(input: PreparedValidationInput): PreparedSetValidationReport {
  const { set, snapshot, snapshotComparison: diff, orderedRefs } = input;
  const blocking: PreparedValidationIssue[] = [], warnings: PreparedValidationIssue[] = [], information: PreparedValidationIssue[] = [];
  const link = set.eventLink;
  const push = (i: PreparedValidationIssue) => (i.severity === "blocking" ? blocking : i.severity === "warning" ? warnings : information).push(i);

  if (!link || !snapshot) push(issue("blocking", "context-unresolved", "The linked event stage or candidate snapshot cannot be resolved.", "event-settings"));
  if (!orderedRefs.length) push(issue("blocking", "sequence-empty", "The prepared sequence has no resolvable tracks.", "set"));
  for (const ref of input.unresolvedRefs) push(issue("blocking", "track-unresolved", "A prepared track reference cannot be resolved.", "track", { ref }));

  const availableRefs: string[] = [], eligibleRefs: string[] = [];
  for (const ref of orderedRefs) {
    const a = input.availability(ref);
    if (!a.available) push(issue("blocking", "track-unavailable", a.reason || "The required file is unavailable.", "library", { ref }));
    else availableRefs.push(ref);
    const reasons = input.eligibility(ref);
    if (reasons.length) push(issue("blocking", "mandatory-eligibility", reasons.join(" · "), "track", { ref }));
    else eligibleRefs.push(ref);
  }
  if (snapshot?.invalidSources.length) push(issue("blocking", "invalid-source", `${snapshot.invalidSources.length} candidate source${snapshot.invalidSources.length === 1 ? " is" : "s are"} invalid; source scope remains closed.`, "event-settings"));
  if (!input.autoDJ.compatible) push(issue("blocking", "autodj-incompatible", input.autoDJ.detail || "Auto DJ is already running an incompatible queue.", "auto-dj"));

  const transitions = orderedRefs.slice(0, -1).map((ref, i) => input.transition(ref, orderedRefs[i + 1]!));
  for (const t of transitions) {
    if (t.preparedId && !t.valid && t.fallbackAvailable) push(issue("warning", "transition-fallback", `${t.preparedName ?? "Prepared transition"} cannot be used${t.reason ? `: ${t.reason}` : ""}; Auto DJ will use its existing safe fallback.`, "transition-lab", { pair: { outRef: t.outRef, inRef: t.inRef } }));
    else if (t.preparedId && !t.valid) push(issue("blocking", "transition-invalid", t.reason || "The prepared transition is not valid and no safe fallback is available.", "transition-lab", { pair: { outRef: t.outRef, inRef: t.inRef } }));
  }

  const required = snapshot?.mustPlayRefs ?? [];
  const included = required.filter((ref) => orderedRefs.includes(ref)), missing = required.filter((ref) => !orderedRefs.includes(ref));
  if (missing.length) push(issue("warning", "must-play-missing", `${missing.length} eligible must-play track${missing.length === 1 ? " is" : "s are"} not included in this prepared sequence.`, "event-settings"));

  const delta = Math.abs(input.estimatedMixedDurationSec - set.durationTargetSec);
  if (set.durationTargetSec > 0 && delta > Math.max(120, set.durationTargetSec * 0.1)) push(issue("warning", "duration-difference", `Prepared duration differs from the stage target by ${Math.round(delta / 60)} minutes.`, "set"));

  let snapshotFreshness: PreparedSetValidationReport["snapshotFreshness"] = "current";
  if (link && !diff) snapshotFreshness = "unavailable";
  else if (diff?.eligibilityChanged || diff?.missing.length || diff?.newlyIneligible.length) snapshotFreshness = "mandatory";
  else if (diff?.planningChanged) snapshotFreshness = "planning";
  else if (diff?.membershipChanged || diff?.stale) snapshotFreshness = "membership";
  if (snapshotFreshness === "unavailable") push(issue("blocking", "freshness-unavailable", "Current snapshot freshness cannot be established.", "event-settings"));
  else if (snapshotFreshness === "mandatory") push(issue("warning", "snapshot-mandatory-change", "Eligibility or availability changed since the candidate snapshot; the prepared tracks were revalidated against current rules.", "event-settings"));
  else if (snapshotFreshness === "planning") push(issue("warning", "snapshot-planning-change", "Stage duration or energy targets changed since this snapshot.", "event-settings"));
  else if (snapshotFreshness === "membership") push(issue("warning", "snapshot-membership-change", "Candidate membership changed without changing the current prepared sequence's mandatory eligibility.", "event-settings"));

  const preparedTransitionCount = transitions.filter((t) => !!t.preparedId && t.valid).length;
  const fallbackTransitionCount = transitions.filter((t) => !!t.preparedId && !t.valid && t.fallbackAvailable).length;
  information.push(issue("info", "summary", `${orderedRefs.length} prepared tracks · ${preparedTransitionCount} prepared transitions · ${fallbackTransitionCount} fallbacks.`, "set"));
  const now = input.now ?? Date.now();
  const restrictionFingerprint = hash(snapshot?.restrictions ?? null);
  const fingerprint = hash([set.id, set.updatedAt, snapshot?.id, snapshot?.version, snapshot?.eventRevision, restrictionFingerprint, orderedRefs, availableRefs, eligibleRefs, transitions.map((t) => [t.preparedId, t.valid, t.reason])]);
  return {
    schemaVersion: 1, id: `validation_${now.toString(36)}_${fingerprint}`, validatedAt: now, fingerprint,
    eventId: link?.eventId ?? snapshot?.eventId ?? "", stageId: link?.stageId ?? snapshot?.stageId ?? "", projectId: set.id, projectRevision: set.updatedAt,
    snapshotId: snapshot?.id ?? "", snapshotVersion: snapshot?.version ?? 0, eventRevision: snapshot?.eventRevision ?? 0, restrictionFingerprint,
    orderedRefs: [...orderedRefs], availableRefs, eligibleRefs, estimatedMixedDurationSec: input.estimatedMixedDurationSec, targetDurationSec: set.durationTargetSec,
    transitions, preparedTransitionCount, fallbackTransitionCount, mustPlay: { required, included, missing }, snapshotFreshness,
    blocking, warnings, information, status: blocking.length ? "blocked" : warnings.length ? "attention" : "ready",
  };
}

export interface PreparedStageExecutionPlan {
  schemaVersion: 1;
  id: string;
  createdAt: number;
  mode: "prepared-stage-set";
  eventId: string;
  stageId: string;
  projectId: string;
  projectRevision: number;
  snapshotId: string;
  snapshotVersion: number;
  validationId: string;
  validationFingerprint: string;
  restrictionFingerprint: string;
  orderedRefs: string[];
  preparedTransitionIds: string[];
  startIndex: number;
}

export function executionPlanFrom(report: PreparedSetValidationReport, startIndex = 0): PreparedStageExecutionPlan {
  if (report.blocking.length) throw new Error("A blocked validation report cannot authorise prepared playback");
  const at = Math.max(0, Math.min(Math.floor(startIndex), Math.max(0, report.orderedRefs.length - 1)));
  return Object.freeze({
    schemaVersion: 1, id: `execution_${Date.now().toString(36)}_${report.fingerprint}`, createdAt: Date.now(), mode: "prepared-stage-set",
    eventId: report.eventId, stageId: report.stageId, projectId: report.projectId, projectRevision: report.projectRevision,
    snapshotId: report.snapshotId, snapshotVersion: report.snapshotVersion, validationId: report.id, validationFingerprint: report.fingerprint,
    restrictionFingerprint: report.restrictionFingerprint, orderedRefs: Object.freeze([...report.orderedRefs]) as unknown as string[],
    preparedTransitionIds: Object.freeze(report.transitions.flatMap((t) => t.valid && t.preparedId ? [t.preparedId] : [])) as unknown as string[], startIndex: at,
  });
}
