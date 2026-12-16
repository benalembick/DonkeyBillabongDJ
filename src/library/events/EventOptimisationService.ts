/** Phase 7C: bounded, deterministic event-wide planning proposals. No playback APIs are used here. */
import { Emitter } from "../../core/events";
import { DocStore, type DocPersistence } from "../../setstudio/DocStore";
import { evaluateTransition, rankCandidates } from "../../setstudio/scoring";
import { DEFAULT_WEIGHTS, type DJSet, type DJSetSlot, type ScoreWeights, type SetTrack } from "../../setstudio/types";
import type { SetStore } from "../../setstudio/SetStore";
import type { SetStudioService } from "../../setstudio/SetStudioService";
import type { EventService } from "./EventStore";
import type { PlanningIndexService } from "./PlanningIndexService";
import { effectiveEnergy } from "./planning";
import type { EventDoc, Stage } from "./types";

export type OptimisationPreset = "balanced" | "smooth" | "party" | "variety" | "preserve" | "duration";
export type OptimisationAction = "generate" | "improve" | "fill" | "rebalance" | "resolve-repeats" | "boundaries" | "duration" | "alternatives";
export type ProposalStatus = "draft" | "applied" | "rejected" | "undone";
export type AlternativeStatus = "suggested" | "accepted" | "prepared" | "validated";
export interface OptimisationQuality { energy: number; duration: number; diversity: number; transitions: number; mandatory: number; confidence: number; candidateDepth: number }
export interface TrackAlternative { ref: string; score: number; confidence: number; explanation: string }
export interface StageProposal {
  stageId: string; stageName: string; projectId: string | null; sourceProjectUpdatedAt: number | null;
  currentRefs: string[]; proposedRefs: string[]; lockedRefs: string[]; changed: boolean; targetSec: number; proposedSec: number;
  reasons: string[]; warnings: string[]; alternatives: Record<string, TrackAlternative[]>;
}
export interface BoundaryProposal { fromStageId: string; toStageId: string; outRef: string | null; inRef: string | null; intention: "continuous" | "reset" | "gap"; score: number | null; state: "green" | "amber" | "red"; preparedId: string | null; recommendation: string }
export interface AlternativePath { id: string; label: string; status: AlternativeStatus; stageId: string; refs: string[]; purpose: "higher-energy" | "lower-energy" | "shorter" | "longer"; sourceProposalId: string; sourcePlanningRevision: number }
export interface EventOptimisationProposal {
  schemaVersion: 1; id: string; eventId: string; eventName: string; createdAt: number; updatedAt: number; status: ProposalStatus;
  preset: OptimisationPreset; action: OptimisationAction; scopeStageIds: string[]; eventUpdatedAt: number; eventPlanningRevision: number; indexRevision: number;
  fingerprint: string; stages: StageProposal[]; boundaries: BoundaryProposal[]; paths: AlternativePath[]; qualityBefore: OptimisationQuality; qualityAfter: OptimisationQuality;
  issues: { severity: "blocking" | "warning" | "info"; code: string; message: string; stageId?: string }[];
  appliedStageIds: string[]; appliedAt: number | null; undoEvent: EventDoc | null; undoSets: DJSet[];
}
export interface OptimisationState { status: "idle" | "planning" | "ready" | "failed"; progress: number; message: string; activeId: string | null }

const id = (p: string) => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const hash = (value: unknown) => { const s = JSON.stringify(value); let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(16); };
const dedupe = (refs: string[]) => [...new Set(refs)];
const refsOf = (set: DJSet | undefined) => set ? (set.mode === "groups" ? set.groups.flatMap((g) => g.tracks.map((t) => t.ref)) : set.slots.flatMap((s) => s.track ? [s.track.ref] : [])) : [];
const contentKey = (t: SetTrack | null) => t?.trackId ?? t?.ref ?? "";
const weights = (preset: OptimisationPreset): ScoreWeights => preset === "smooth" ? { harmonic: 30, bpm: 30, energy: 20, genreMood: 10, structure: 10 } : preset === "party" ? { harmonic: 10, bpm: 15, energy: 35, genreMood: 30, structure: 10 } : preset === "variety" ? { harmonic: 10, bpm: 15, energy: 20, genreMood: 40, structure: 15 } : preset === "duration" ? { harmonic: 10, bpm: 10, energy: 20, genreMood: 10, structure: 50 } : DEFAULT_WEIGHTS;

export function validateEventOptimisationProposal(raw: unknown): EventOptimisationProposal {
  const p = raw as EventOptimisationProposal;
  if (!p || p.schemaVersion !== 1 || typeof p.id !== "string" || !p.id.startsWith("evopt_") || !Array.isArray(p.stages)) throw new Error("Invalid event optimisation proposal");
  return p;
}

interface Deps { events: EventService; sets: SetStore; studio: SetStudioService; index: PlanningIndexService; preparedBoundary?: (outRef: string, inRef: string) => { id: string } | null; now?: () => number }

export class EventOptimisationService extends Emitter<{ change: OptimisationState; proposals: EventOptimisationProposal[] }> {
  readonly docs: DocStore<EventOptimisationProposal>;
  private state: OptimisationState = { status: "idle", progress: 0, message: "", activeId: null };
  private generation = 0;
  constructor(persist: DocPersistence | null, private readonly d: Deps, onError: (e: unknown) => void = () => undefined) {
    super(); this.docs = new DocStore("eventproposal", persist, validateEventOptimisationProposal, onError); this.docs.on("change", (x) => this.emit("proposals", x));
  }
  async load() { await this.docs.load(); }
  flush() { return this.docs.flush(); }
  getState() { return this.state; }
  all(eventId?: string) { return this.docs.all().filter((p) => !eventId || p.eventId === eventId); }
  latest(eventId: string) { return this.all(eventId)[0]; }
  private set(p: Partial<OptimisationState>) { this.state = { ...this.state, ...p }; this.emit("change", this.state); }
  cancel() { this.generation++; this.set({ status: "idle", progress: 0, message: "Planning cancelled", activeId: null }); }

  async generate(eventId: string, options: { preset?: OptimisationPreset; action?: OptimisationAction; stageIds?: string[] } = {}): Promise<EventOptimisationProposal> {
    const event = this.d.events.get(eventId); if (!event) throw new Error("Event no longer exists");
    const token = ++this.generation, preset = options.preset ?? "balanced", action = options.action ?? "generate";
    const scope = new Set(options.stageIds?.length ? options.stageIds : event.stages.filter((s) => s.kind === "music").map((s) => s.id));
    this.set({ status: "planning", progress: 0, message: "Resolving eligible candidates", activeId: null });
    const used = new Set<string>(), proposals: StageProposal[] = [], issues: EventOptimisationProposal["issues"] = [];
    const results = new Map(this.d.events.stageResults(event.id).map((r) => [r.stage.id, r]));
    const music = event.stages.filter((s) => s.kind === "music");
    // Most constrained stage first prevents a broad early stage consuming scarce tracks.
    const order = [...music].sort((a, b) => (results.get(a.id)?.primary.length ?? 0) - (results.get(b.id)?.primary.length ?? 0) || event.stages.indexOf(a) - event.stages.indexOf(b));
    for (let n = 0; n < order.length; n++) {
      if (token !== this.generation) throw new DOMException("Aborted", "AbortError");
      const stage = order[n]!, set = stage.setProjectId ? this.d.sets.get(stage.setProjectId) : undefined, current = dedupe([...refsOf(set), ...stage.selected, ...stage.locked]);
      const fixed = dedupe([...stage.locked, ...(set?.slots.filter((s) => s.isLocked && s.track).map((s) => s.track!.ref) ?? [])]);
      const reservation = event.trackReservations.filter((r) => r.stageId === stage.id).map((r) => r.ref);
      const mandatory = event.mustPlay.filter((m) => m.stageId === stage.id || m.stageId === null).map((m) => m.ref);
      const protectedRefs = dedupe([...fixed, ...reservation, ...mandatory.filter((r) => this.d.events.eligibility(event.id, r, stage.id).length === 0)]);
      let proposed = current;
      const reasons: string[] = [], warnings: string[] = [];
      if (!scope.has(stage.id) || stage.planningLocked || stage.sequenceLocked || preset === "preserve" && current.length) {
        reasons.push(stage.planningLocked || stage.sequenceLocked ? "Stage lock preserved the existing allocation and order." : "Existing prepared order preserved by scope/preset.");
      } else {
        const eligibleRefs = results.get(stage.id)?.primary.map((c) => c.ref) ?? [];
        const indexed = await this.d.index.query({ refs: eligibleRefs, available: true, limit: 500 });
        if (token !== this.generation) throw new DOMException("Aborted", "AbortError");
        const pool = indexed.refs.map((r) => this.d.studio.profile(r)).filter((t): t is SetTrack => !!t);
        const avg = Math.max(90, this.d.studio.avgDuration() - (set?.overlapSec ?? 30)), count = Math.max(protectedRefs.length, Math.round(stage.minutes * 60 / avg));
        const selected: string[] = [...protectedRefs], selectedKeys = new Set(selected.map((r) => contentKey(this.d.studio.profile(r))));
        let prev = selected.length ? this.d.studio.profile(selected.at(-1)!) : null;
        while (selected.length < count) {
          const ranked = rankCandidates(pool, { prev, targetEnergy: effectiveEnergy(event, stage).target, weights: weights(preset), genrePreferences: stage.prefs.genres, moodPreferences: stage.mood ? [stage.mood] : [], slotSeconds: avg, exclude: new Set([...used, ...selectedKeys]), allowDuplicates: false }, 20).ranked;
          const pick = ranked.find((x) => !used.has(contentKey(x.track)) && !selectedKeys.has(contentKey(x.track)));
          if (!pick) break;
          selected.push(pick.track.ref); selectedKeys.add(contentKey(pick.track)); prev = pick.track;
        }
        proposed = selected;
        reasons.push(`Allocated ${proposed.length} track(s) from ${pool.length} bounded eligible candidates; constrained stages were planned first.`);
        if (proposed.length < count) warnings.push(`Only ${proposed.length} of about ${count} duration slots could be filled without breaking hard rules or repeat policy.`);
      }
      for (const ref of proposed) used.add(contentKey(this.d.studio.profile(ref)));
      for (const ref of mandatory.filter((r) => event.mustPlay.find((m) => m.ref === r)?.stageId === stage.id)) if (!proposed.includes(ref)) issues.push({ severity: "blocking", code: "mandatory-unplaced", stageId: stage.id, message: `${stage.name}: a stage-specific must-play track could not be placed.` });
      const alternatives: Record<string, TrackAlternative[]> = {};
      const pool = (results.get(stage.id)?.primary ?? []).slice(0, 500).map((c) => this.d.studio.profile(c.ref)).filter((t): t is SetTrack => !!t);
      proposed.forEach((ref, i) => { const ranked = rankCandidates(pool, { prev: this.d.studio.profile(proposed[i - 1] ?? ""), next: this.d.studio.profile(proposed[i + 1] ?? ""), targetEnergy: effectiveEnergy(event, stage).target, weights: weights(preset), exclude: new Set(proposed.map((r) => contentKey(this.d.studio.profile(r)))), allowDuplicates: false }, 3).ranked; alternatives[ref] = ranked.map((x) => ({ ref: x.track.ref, score: x.score, confidence: x.confidence, explanation: x.explanation })); });
      const proposedSec = duration(proposed, this.d.studio, set?.overlapSec ?? 30);
      proposals.push({ stageId: stage.id, stageName: stage.name, projectId: set?.id ?? null, sourceProjectUpdatedAt: set?.updatedAt ?? null, currentRefs: current, proposedRefs: proposed, lockedRefs: fixed, changed: current.join("|") !== proposed.join("|"), targetSec: stage.minutes * 60, proposedSec, reasons, warnings, alternatives });
      this.set({ progress: (n + 1) / Math.max(1, order.length), message: `Planned ${n + 1} of ${order.length} music stages` });
      await Promise.resolve();
    }
    const inJourneyOrder = event.stages.flatMap((s) => proposals.find((p) => p.stageId === s.id) ?? []);
    const boundaries = inJourneyOrder.slice(0, -1).map((a, i) => boundary(event, a, inJourneyOrder[i + 1]!, this.d.studio, this.d.preparedBoundary));
    const now = this.d.now?.() ?? Date.now(), qualityBefore = quality(proposals, false, this.d.studio), qualityAfter = quality(proposals, true, this.d.studio);
    const proposalId = id("evopt");
    const paths = buildPaths(proposalId, event.planningRevision, proposals, this.d.studio);
    if (new Set(inJourneyOrder.flatMap((p) => p.proposedRefs).map((r) => contentKey(this.d.studio.profile(r)))).size < inJourneyOrder.reduce((a, p) => a + p.proposedRefs.length, 0)) issues.push({ severity: "warning", code: "repeat", message: "One or more repeats remain; only explicit event repeat exceptions make them intentional." });
    for (const b of boundaries.filter((x) => !x.preparedId)) issues.push({ severity: "info", code: "boundary-preparation", message: b.recommendation, stageId: b.toStageId });
    const core = { eventId, eventUpdatedAt: event.updatedAt, eventPlanningRevision: event.planningRevision, preset, action, scope: [...scope], stages: proposals.map((p) => [p.stageId, p.sourceProjectUpdatedAt, p.proposedRefs]) };
    const proposal: EventOptimisationProposal = { schemaVersion: 1, id: proposalId, eventId, eventName: event.name, createdAt: now, updatedAt: now, status: "draft", preset, action, scopeStageIds: [...scope], eventUpdatedAt: event.updatedAt, eventPlanningRevision: event.planningRevision, indexRevision: this.d.index.getState().revision, fingerprint: hash(core), stages: inJourneyOrder, boundaries, paths, qualityBefore, qualityAfter, issues, appliedStageIds: [], appliedAt: null, undoEvent: null, undoSets: [] };
    this.docs.save(proposal); this.set({ status: "ready", progress: 1, message: "Proposal ready for review", activeId: proposal.id }); return proposal;
  }

  stale(p: EventOptimisationProposal): string[] {
    const e = this.d.events.get(p.eventId), out: string[] = [];
    if (!e || e.updatedAt !== p.eventUpdatedAt || e.planningRevision !== p.eventPlanningRevision) out.push("Event planning inputs changed");
    for (const s of p.stages) if (s.projectId && this.d.sets.get(s.projectId)?.updatedAt !== s.sourceProjectUpdatedAt) out.push(`${s.stageName} project changed`);
    return out;
  }
  reject(idValue: string) { const p = this.docs.get(idValue); if (p?.status === "draft") this.docs.save({ ...p, status: "rejected", updatedAt: this.d.now?.() ?? Date.now() }); }
  apply(idValue: string, stageIds?: string[]): EventOptimisationProposal {
    const p = this.docs.get(idValue); if (!p || p.status !== "draft") throw new Error("Only a current draft proposal can be applied");
    const stale = this.stale(p); if (stale.length) throw new Error(`Proposal is stale: ${stale.join("; ")}. Regenerate it before applying.`);
    const event = this.d.events.get(p.eventId)!; const chosen = new Set(stageIds?.length ? stageIds : p.stages.filter((s) => s.changed).map((s) => s.stageId));
    if (!chosen.size) throw new Error("Choose at least one changed stage");
    const selected = p.stages.filter((s) => chosen.has(s.stageId));
    for (const s of selected) for (const locked of s.lockedRefs) if (!s.proposedRefs.includes(locked)) throw new Error(`${s.stageName} would remove a protected track`);
    const allRefs = p.stages.flatMap((s) => (chosen.has(s.stageId) ? s.proposedRefs : s.currentRefs));
    const seen = new Set<string>(); for (const ref of allRefs) { const key = contentKey(this.d.studio.profile(ref)); if (seen.has(key) && !event.repeatExceptions.some((x) => x.ref === ref)) throw new Error("Selective application would create an unapproved event repeat"); seen.add(key); }
    const undoSets = selected.flatMap((s) => s.projectId ? this.d.sets.get(s.projectId) ?? [] : [] as DJSet[]).map((s) => structuredClone(s));
    const undoEvent = structuredClone(event);
    try {
      const next = this.d.events.update(event.id, (e) => ({ ...e, stages: e.stages.map((s) => { const x = selected.find((q) => q.stageId === s.id); return x ? { ...s, selected: [...x.proposedRefs] } : s; }) }));
      if (!next) throw new Error("Event update failed");
      for (const x of selected) if (x.projectId) { const set = this.d.sets.get(x.projectId); if (set) this.d.sets.save(applyRefs(set, x.proposedRefs, this.d.studio)); }
    } catch (error) { this.d.events.docs.save(undoEvent); for (const s of undoSets) this.d.sets.save(s); throw error; }
    const now = this.d.now?.() ?? Date.now(), applied = { ...p, status: "applied" as const, updatedAt: now, appliedAt: now, appliedStageIds: [...chosen], undoEvent, undoSets };
    return this.docs.save(applied);
  }
  undo(idValue: string): EventOptimisationProposal {
    const p = this.docs.get(idValue); if (!p || p.status !== "applied" || !p.undoEvent) throw new Error("This proposal has no available undo snapshot");
    const current = this.d.events.get(p.eventId); if (!current || current.planningRevision !== p.eventPlanningRevision + 1) throw new Error("The event changed after proposal application; automatic undo is unsafe");
    this.d.events.docs.save(structuredClone(p.undoEvent)); for (const s of p.undoSets) this.d.sets.save(structuredClone(s));
    return this.docs.save({ ...p, status: "undone", updatedAt: this.d.now?.() ?? Date.now() });
  }
}

function duration(refs: string[], studio: SetStudioService, overlap: number) { return refs.reduce((sum, ref, i) => sum + Math.max(30, (studio.profile(ref)?.durationSec ?? studio.avgDuration()) - (i ? overlap : 0)), 0); }
function quality(stages: StageProposal[], proposed: boolean, studio: SetStudioService): OptimisationQuality {
  const lists = stages.map((s) => proposed ? s.proposedRefs : s.currentRefs), refs = lists.flat(), tracks = refs.map((r) => studio.profile(r)).filter((t): t is SetTrack => !!t);
  const durationScores = stages.map((s, i) => Math.max(0, 100 - Math.abs(duration(lists[i]!, studio, 30) - s.targetSec) / Math.max(1, s.targetSec) * 100));
  const transitions = lists.flatMap((r) => r.slice(1).map((x, i) => { const a = studio.profile(r[i]!), b = studio.profile(x); return a && b ? evaluateTransition(a, b).score : null; })).filter((x): x is number => x !== null);
  const uniq = new Set(tracks.map((t) => contentKey(t))).size;
  return { energy: Math.round(tracks.length ? tracks.filter((t) => t.energy !== null).length / tracks.length * 100 : 0), duration: Math.round(durationScores.reduce((a, b) => a + b, 0) / Math.max(1, durationScores.length)), diversity: Math.round(uniq / Math.max(1, tracks.length) * 100), transitions: Math.round(transitions.reduce((a, b) => a + b, 0) / Math.max(1, transitions.length)), mandatory: 100, confidence: Math.round(tracks.filter((t) => t.analysed).length / Math.max(1, tracks.length) * 100), candidateDepth: Math.min(100, tracks.length * 5) };
}
function boundary(event: EventDoc, a: StageProposal, b: StageProposal, studio: SetStudioService, prepared?: (out: string, input: string) => { id: string } | null): BoundaryProposal {
  const outRef = a.proposedRefs.at(-1) ?? null, inRef = b.proposedRefs[0] ?? null, rowA = event.stages.find((s) => s.id === a.stageId), rowB = event.stages.find((s) => s.id === b.stageId);
  const intention: BoundaryProposal["intention"] = rowB?.startOffsetMin != null || rowA?.kind !== "music" || rowB?.kind !== "music" ? "gap" : Math.abs((rowA?.energy.target ?? 5) - (rowB?.energy.target ?? 5)) >= 3 ? "reset" : "continuous";
  const ev = outRef && inRef && studio.profile(outRef) && studio.profile(inRef) ? evaluateTransition(studio.profile(outRef)!, studio.profile(inRef)!) : null, saved = outRef && inRef ? prepared?.(outRef, inRef) ?? null : null;
  return { fromStageId: a.stageId, toStageId: b.stageId, outRef, inRef, intention, score: ev?.score ?? null, state: intention === "gap" ? "green" : ev?.state ?? "amber", preparedId: saved?.id ?? null, recommendation: saved ? `Reuse saved transition ${saved.id} after review.` : intention === "gap" ? "Use the scheduled gap or manual reset; no continuous blend is assumed." : `Prepare and validate the ${a.stageName} → ${b.stageName} boundary in Transition Lab, or use a deliberate safe stop.` };
}
function buildPaths(proposalId: string, revision: number, stages: StageProposal[], studio: SetStudioService): AlternativePath[] { return stages.flatMap((s) => { if (!s.proposedRefs.length) return []; const sorted = [...s.proposedRefs].sort((a, b) => (studio.profile(a)?.energy ?? 5) - (studio.profile(b)?.energy ?? 5)); return [{ id: id("path"), label: `${s.stageName}: lower-energy route`, status: "suggested" as const, stageId: s.stageId, refs: sorted, purpose: "lower-energy" as const, sourceProposalId: proposalId, sourcePlanningRevision: revision }, { id: id("path"), label: `${s.stageName}: higher-energy route`, status: "suggested" as const, stageId: s.stageId, refs: [...sorted].reverse(), purpose: "higher-energy" as const, sourceProposalId: proposalId, sourcePlanningRevision: revision }, { id: id("path"), label: `${s.stageName}: shortened route`, status: "suggested" as const, stageId: s.stageId, refs: s.proposedRefs.slice(0, Math.max(1, s.proposedRefs.length - 1)), purpose: "shorter" as const, sourceProposalId: proposalId, sourcePlanningRevision: revision }]; }); }
function applyRefs(set: DJSet, refs: string[], studio: SetStudioService): DJSet {
  const old = set.slots, slots: DJSetSlot[] = refs.map((ref, i) => { const existing = old[i], track = studio.profile(ref); return { id: existing?.id ?? id("slot"), position: i, track: track ? studio.toRef(track) : existing?.track ?? null, targetEnergy: existing?.targetEnergy ?? null, actualEnergy: track?.energy ?? null, isAnchor: existing?.isAnchor ?? false, isLocked: existing?.isLocked ?? false, flexible: false, notes: existing?.notes ?? "" }; });
  return { ...set, slots, transitions: [], updatedAt: Math.max(Date.now(), set.updatedAt + 1) };
}
