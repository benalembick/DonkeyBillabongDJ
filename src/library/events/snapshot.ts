import type { TrackInfo } from "../../core/engine/types";
import type { EventDoc, Restrictions, Stage } from "./types";
import type { StageResult } from "./pools";

export const EVENT_STAGE_SNAPSHOT_SCHEMA = 1;
export interface SnapshotCandidate {
  ref: string; contentId: string | null; eligible: boolean; reasons: string[];
  locked: boolean; selected: boolean; mustPlay: boolean;
}
export interface EventStageSnapshot {
  schemaVersion: typeof EVENT_STAGE_SNAPSHOT_SCHEMA;
  id: string; version: number; createdAt: number;
  eventId: string; stageId: string; eventRevision: number; stageRevision: string;
  sourceIds: string[]; sourceFingerprint: string;
  candidates: SnapshotCandidate[];
  invalidSources: { id: string; label: string; reason: string }[];
  durationMinutes: number; energy: { min: number; target: number; max: number };
  restrictions: Restrictions; mustPlayRefs: string[]; exclusions: string[]; requestIds: string[];
}
export interface SnapshotComparison {
  stale: boolean; membershipChanged: boolean; planningChanged: boolean; eligibilityChanged: boolean;
  addedEligible: string[]; removed: string[]; newlyIneligible: string[]; newlyEligible: string[];
  missing: string[]; affectedLocked: string[]; affectedSelected: string[]; affectedMustPlay: string[];
  sourceAdded: string[]; sourceRemoved: string[]; restrictionsChanged: boolean; durationChanged: boolean; energyChanged: boolean;
  current: EventStageSnapshot;
}

const hash = (value: unknown): string => {
  const s = JSON.stringify(value); let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
};
const id = () => `evsnap_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

export function buildEventStageSnapshot(event: EventDoc, stage: Stage, result: StageResult, byRef: (ref: string) => TrackInfo | null, previous?: EventStageSnapshot, now = Date.now()): EventStageSnapshot {
  const pools = [...event.pools, ...stage.pools];
  const sourceIds = pools.map((p) => `${p.source.kind}:${"id" in p.source ? p.source.id : p.id}`);
  const candidates = result.candidates.map((c) => ({ ref: c.ref, contentId: byRef(c.ref)?.trackId ?? null, eligible: c.eligible, reasons: c.reasons.map((r) => r.text), locked: c.locked, selected: c.selected, mustPlay: c.mustPlay }));
  return Object.freeze({
    schemaVersion: EVENT_STAGE_SNAPSHOT_SCHEMA, id: id(), version: (previous?.version ?? 0) + 1, createdAt: now,
    eventId: event.id, stageId: stage.id, eventRevision: event.updatedAt,
    stageRevision: hash([stage, event.restrictions, event.doNotPlay, event.mustPlay.filter((m) => m.stageId === stage.id)]),
    sourceIds, sourceFingerprint: hash([sourceIds, candidates.map((c) => [c.ref, c.eligible]), result.invalidPools]), candidates,
    invalidSources: result.invalidPools.map((x) => ({ id: x.pool.id, label: x.pool.label, reason: x.why })),
    durationMinutes: stage.minutes, energy: { ...stage.energy }, restrictions: structuredClone(event.restrictions),
    mustPlayRefs: event.mustPlay.filter((m) => m.stageId === stage.id).map((m) => m.ref), exclusions: [...stage.excluded],
    requestIds: event.requests.filter((r) => r.stageId === stage.id && r.ref).map((r) => r.id),
  });
}

export function compareEventStageSnapshots(old: EventStageSnapshot, current: EventStageSnapshot): SnapshotComparison {
  const before = new Map(old.candidates.map((c) => [c.ref, c])), after = new Map(current.candidates.map((c) => [c.ref, c]));
  const addedEligible = current.candidates.filter((c) => c.eligible && !before.has(c.ref)).map((c) => c.ref);
  const removed = old.candidates.filter((c) => !after.has(c.ref)).map((c) => c.ref);
  const newlyIneligible = current.candidates.filter((c) => !c.eligible && before.get(c.ref)?.eligible).map((c) => c.ref);
  const newlyEligible = current.candidates.filter((c) => c.eligible && before.get(c.ref)?.eligible === false).map((c) => c.ref);
  const missing = current.candidates.filter((c) => c.reasons.some((r) => /no longer in the library|unavailable/i.test(r))).map((c) => c.ref);
  const affectedLocked = [...new Set([...removed, ...newlyIneligible].filter((ref) => before.get(ref)?.locked))];
  const affectedSelected = [...new Set([...removed, ...newlyIneligible].filter((ref) => before.get(ref)?.selected))];
  const affectedMustPlay = [...new Set([...removed, ...newlyIneligible].filter((ref) => before.get(ref)?.mustPlay || old.mustPlayRefs.includes(ref)))];
  const sourceAdded = current.sourceIds.filter((x) => !old.sourceIds.includes(x)), sourceRemoved = old.sourceIds.filter((x) => !current.sourceIds.includes(x));
  const restrictionsChanged = JSON.stringify(old.restrictions) !== JSON.stringify(current.restrictions);
  const durationChanged = old.durationMinutes !== current.durationMinutes;
  const energyChanged = JSON.stringify(old.energy) !== JSON.stringify(current.energy);
  const membershipChanged = !!(addedEligible.length || removed.length || newlyEligible.length);
  const eligibilityChanged = !!(newlyIneligible.length || newlyEligible.length || missing.length || restrictionsChanged);
  const planningChanged = durationChanged || energyChanged;
  return { stale: membershipChanged || eligibilityChanged || planningChanged || old.sourceFingerprint !== current.sourceFingerprint, membershipChanged, planningChanged, eligibilityChanged, addedEligible, removed, newlyIneligible, newlyEligible, missing, affectedLocked, affectedSelected, affectedMustPlay, sourceAdded, sourceRemoved, restrictionsChanged, durationChanged, energyChanged, current };
}
