/** Phase 7B event-plan foundation. This module freezes planning data; it never starts playback. */
import { Emitter } from "../../core/events";
import { DocStore, type DocPersistence } from "../../setstudio/DocStore";
import { executionPlanFrom, type PreparedSetValidationReport, type PreparedStageExecutionPlan, type PreparedValidationIssue } from "../../setstudio/PreparedSetValidation";
import type { DJSet } from "../../setstudio/types";
import type { EventService } from "./EventStore";
import { effectiveEnergy, schedule } from "./planning";
import type { EventDoc, Restrictions, Stage, StageRestrictions } from "./types";

export type EventPlanStatus = "draft" | "confirmed";
export type StageAdvancementPolicy = "manual-confirm" | "automatic-future";
export interface FrozenStageConstraints { event: Restrictions; stage: StageRestrictions; familyOnly: boolean }
export interface EventExecutionPlanStage {
  stageId: string; name: string; kind: Stage["kind"]; optional: boolean; order: number;
  plannedStartMin: number; plannedEndMin: number; plannedDurationMin: number; timingMode: Stage["timingMode"];
  energy: { mode: Stage["energyMode"]; min: number; target: number; max: number };
  constraints: FrozenStageConstraints;
  projectId: string | null; projectRevision: number | null; snapshotId: string | null; snapshotVersion: number | null;
  prepared: PreparedStageExecutionPlan | null;
  preparedDurationSec: number | null;
  validationFingerprint: string | null;
  validationStatus: PreparedSetValidationReport["status"] | "not-required" | "missing";
  blockers: PreparedValidationIssue[]; warnings: PreparedValidationIssue[];
}
export interface EventPlanIssue { id: string; severity: "blocking" | "warning" | "info"; code: string; message: string; stageId?: string; ref?: string }
export interface EventExecutionPlan {
  schemaVersion: 1; id: string; updatedAt: number; createdAt: number; confirmedAt: number | null;
  status: EventPlanStatus; version: number; eventId: string; eventRevision: number; eventPlanningRevision: number;
  eventName: string; eventTargetMinutes: number; eventProfile: { type: string; date: string; startTime: string; audienceType: string };
  advancementPolicy: StageAdvancementPolicy; stages: EventExecutionPlanStage[];
  repeatExceptions: { ref: string; reason: string; stageIds: string[] }[];
  issues: EventPlanIssue[]; validationFingerprint: string; supersedesPlanId: string | null;
  crossStageTransitionPolicy: "stage-boundary-safe-stop";
}

export interface EventPlanDeps {
  events: Pick<EventService, "get">;
  getSet(id: string): DJSet | undefined;
  validatePrepared(set: DJSet): PreparedSetValidationReport;
}

const hash = (value: unknown): string => { const text = JSON.stringify(value); let h = 2166136261; for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };
const id = () => `eventplan_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
const cloneIssues = (xs: PreparedValidationIssue[]) => xs.map((x) => structuredClone(x));
const deepFreeze = <T>(value: T): T => {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
  }
  return value;
};

export function validateEventPlan(raw: unknown): EventExecutionPlan {
  const r = raw as Partial<EventExecutionPlan> | null;
  if (!r || typeof r !== "object" || typeof r.id !== "string" || !r.id.startsWith("eventplan_") || r.schemaVersion !== 1 || typeof r.eventId !== "string" || !Array.isArray(r.stages)) throw new Error("Invalid Event Execution Plan document");
  const plan = structuredClone(r) as EventExecutionPlan;
  return plan.status === "confirmed" ? deepFreeze(plan) : plan;
}

export class EventPlanService extends Emitter<{ change: EventExecutionPlan[] }> {
  readonly docs: DocStore<EventExecutionPlan>;
  constructor(persist: DocPersistence | null, private readonly deps: EventPlanDeps, onError: (e: unknown) => void = () => undefined) {
    super(); this.docs = new DocStore("eventplan", persist, validateEventPlan, onError); this.docs.on("change", (plans) => this.emit("change", plans));
  }
  async load() { await this.docs.load(); }
  flush() { return this.docs.flush(); }
  all(eventId?: string) { return this.docs.all().filter((p) => !eventId || p.eventId === eventId).sort((a, b) => b.version - a.version || b.updatedAt - a.updatedAt); }
  get(planId: string | null | undefined) { return planId ? this.docs.get(planId) : undefined; }
  latestConfirmed(eventId: string) { return this.all(eventId).find((p) => p.status === "confirmed"); }

  generateDraft(eventId: string): EventExecutionPlan {
    const event = this.deps.events.get(eventId); if (!event) throw new Error("Event no longer exists");
    const now = Date.now(), rows = schedule(event), issues: EventPlanIssue[] = [], refs = new Map<string, Set<string>>();
    const stages = rows.map((row): EventExecutionPlanStage => {
      const stage = row.stage, energy = effectiveEnergy(event, stage), base = {
        stageId: stage.id, name: stage.name, kind: stage.kind, optional: stage.optional, order: row.index,
        plannedStartMin: row.startMin, plannedEndMin: row.endMin, plannedDurationMin: stage.minutes, timingMode: stage.timingMode,
        energy: { mode: stage.energyMode, ...energy }, constraints: { event: structuredClone(event.restrictions), stage: structuredClone(stage.restrictions), familyOnly: stage.familyOnly },
      };
      if (row.gapBeforeMin > 0) issues.push({ id: `gap:${stage.id}`, severity: "warning", code: "schedule-gap", message: `${stage.name} starts after a ${row.gapBeforeMin} minute gap.`, stageId: stage.id });
      if (row.overlapBeforeMin > 0) issues.push({ id: `overlap:${stage.id}`, severity: "warning", code: "schedule-overlap", message: `${stage.name} overlaps the preceding stage by ${row.overlapBeforeMin} minutes.`, stageId: stage.id });
      if (stage.kind !== "music") return { ...base, projectId: stage.setProjectId, projectRevision: null, snapshotId: null, snapshotVersion: null, prepared: null, preparedDurationSec: null, validationFingerprint: null, validationStatus: "not-required", blockers: [], warnings: [] };
      const set = stage.setProjectId ? this.deps.getSet(stage.setProjectId) : undefined;
      if (!set) {
        const issue: EventPlanIssue = { id: `missing-project:${stage.id}`, severity: stage.optional ? "warning" : "blocking", code: "stage-project-missing", message: `${stage.name} has no linked Set Studio project.`, stageId: stage.id }; issues.push(issue);
        return { ...base, projectId: stage.setProjectId, projectRevision: null, snapshotId: null, snapshotVersion: null, prepared: null, preparedDurationSec: null, validationFingerprint: null, validationStatus: "missing", blockers: [], warnings: [] };
      }
      const original = this.deps.validatePrepared(set);
      // Current Auto DJ activity is an execution-time gate, not a reason a planning document cannot be confirmed.
      const report = { ...original, blocking: original.blocking.filter((x) => x.code !== "autodj-incompatible") };
      report.status = report.blocking.length ? "blocked" : report.warnings.length ? "attention" : "ready";
      for (const x of report.blocking) issues.push({ id: `${stage.id}:${x.id}`, severity: stage.optional ? "warning" : "blocking", code: x.code, message: `${stage.name}: ${x.message}`, stageId: stage.id, ref: x.ref });
      for (const x of report.warnings) issues.push({ id: `${stage.id}:${x.id}`, severity: "warning", code: x.code, message: `${stage.name}: ${x.message}`, stageId: stage.id, ref: x.ref });
      for (const ref of report.orderedRefs) { const set = refs.get(ref) ?? new Set<string>(); set.add(stage.id); refs.set(ref, set); }
      const prepared = report.blocking.length ? null : executionPlanFrom(report);
      return { ...base, projectId: set.id, projectRevision: set.updatedAt, snapshotId: report.snapshotId || null, snapshotVersion: report.snapshotVersion || null, prepared, preparedDurationSec: report.estimatedMixedDurationSec, validationFingerprint: report.fingerprint, validationStatus: report.status, blockers: cloneIssues(report.blocking), warnings: cloneIssues(report.warnings) };
    });
    const allowed = new Map(event.repeatExceptions.map((x) => [x.ref, x]));
    for (const [ref, stageIds] of refs) if (stageIds.size > 1 && !allowed.has(ref)) issues.push({ id: `duplicate:${ref}`, severity: "blocking", code: "unapproved-repeat", message: `A track appears in ${stageIds.size} stages without an authorised repeat exception.`, ref });
    for (const m of event.mustPlay) if (!refs.has(m.ref)) issues.push({ id: `must:${m.id}`, severity: "warning", code: "must-play-unallocated", message: "A must-play track is not allocated to a prepared stage.", ref: m.ref, stageId: m.stageId ?? undefined });
    const maxEnd = Math.max(0, ...rows.map((x) => x.endMin));
    if (maxEnd !== event.targetMinutes) issues.push({ id: "event-duration", severity: "warning", code: "event-duration-mismatch", message: `The scheduled timeline is ${maxEnd} minutes; the event target is ${event.targetMinutes} minutes.` });
    issues.push({ id: "boundary", severity: "info", code: "stage-boundary", message: "Cross-stage transitions are not prepared in Phase 7B. Each boundary uses a reviewed safe stop/manual hand-off." });
    const version = Math.max(0, ...this.all(eventId).map((p) => p.version)) + 1, previous = this.latestConfirmed(eventId);
    const core = { eventId: event.id, eventRevision: event.updatedAt, eventPlanningRevision: event.planningRevision, stages, issues, repeatExceptions: event.repeatExceptions.map((x) => ({ ref: x.ref, reason: x.reason, stageIds: [...x.stageIds] })) };
    const plan: EventExecutionPlan = { schemaVersion: 1, id: id(), createdAt: now, updatedAt: now, confirmedAt: null, status: "draft", version, eventId: event.id, eventRevision: event.updatedAt, eventPlanningRevision: event.planningRevision, eventName: event.name, eventTargetMinutes: event.targetMinutes, eventProfile: { type: event.profile.type, date: event.profile.date, startTime: event.profile.startTime, audienceType: event.profile.audienceType }, advancementPolicy: "manual-confirm", stages, repeatExceptions: core.repeatExceptions, issues, validationFingerprint: hash(core), supersedesPlanId: previous?.id ?? null, crossStageTransitionPolicy: "stage-boundary-safe-stop" };
    return this.docs.save(plan);
  }

  confirm(planId: string, expectedFingerprint: string): EventExecutionPlan {
    const plan = this.get(planId); if (!plan || plan.status !== "draft") throw new Error("Only a draft Event Execution Plan can be confirmed");
    if (plan.validationFingerprint !== expectedFingerprint) throw new Error("The Event Execution Plan changed; review it again");
    if (plan.issues.some((x) => x.severity === "blocking")) throw new Error("Blocking validation issues must be resolved before confirmation");
    const now = Date.now(), confirmed = deepFreeze(structuredClone({ ...plan, status: "confirmed" as const, confirmedAt: now, updatedAt: now }));
    return this.docs.save(confirmed);
  }

  async removeDraft(planId: string) { const p = this.get(planId); if (!p || p.status !== "draft") throw new Error("Confirmed plans are immutable and cannot be deleted here"); await this.docs.remove(planId); }
}

export function eventPlanIsStale(plan: EventExecutionPlan, event: EventDoc | undefined): boolean { return !event || plan.eventPlanningRevision !== event.planningRevision; }
