import { describe, expect, it } from "vitest";
import { EventPlanService, eventPlanIsStale } from "../src/library/events/EventPlanService";
import { EventService, validateEvent, type EventDeps } from "../src/library/events/EventStore";
import { CompactPlanningIndex, type PlanningTrack } from "../src/library/events/planningIndexCore";
import { PlanningIndexService } from "../src/library/events/PlanningIndexService";
import { effectiveEnergy, energyAt, schedule } from "../src/library/events/planning";
import { eventFromTemplate, stageFrom } from "../src/library/events/templates";
import type { EventDoc } from "../src/library/events/types";
import type { PreparedSetValidationReport } from "../src/setstudio/PreparedSetValidation";
import { createSet } from "../src/setstudio/editor";
import type { DJSet } from "../src/setstudio/types";
import { MemDocs } from "./helpers/liveWorld";

const deps: EventDeps = { tracks: () => [], byRef: () => null, intel: () => ({ records: {}, tags: [], loaded: true, revision: 1 }), collections: () => [], playlists: () => [] };

function linkedSet(event: EventDoc, stageId: string, refs: string[], setId?: string): DJSet {
  const set = createSet({ name: "Prepared stage", mode: "curve", durationTargetSec: 600, energyMin: 2, energyMax: 8, curveTemplate: "freehand", slotCount: refs.length }, 100);
  set.id = setId ?? set.id;
  set.slots = set.slots.map((slot, i) => ({ ...slot, track: { trackId: refs[i]!, ref: refs[i]!, title: refs[i]!, artist: "Artist", durationSec: 180 } }));
  set.eventLink = { eventId: event.id, stageId, eventName: event.name, stageName: "Music", currentSnapshotId: "snap1", snapshots: [] };
  return set;
}

function report(set: DJSet): PreparedSetValidationReport {
  const refs = set.slots.flatMap((s) => s.track ? [s.track.ref] : []);
  return { schemaVersion: 1, id: `vr_${set.id}`, validatedAt: 100, fingerprint: `fp_${set.id}`, eventId: set.eventLink!.eventId, stageId: set.eventLink!.stageId, projectId: set.id, projectRevision: set.updatedAt, snapshotId: "snap1", snapshotVersion: 1, eventRevision: 1, restrictionFingerprint: "rules", orderedRefs: refs, availableRefs: refs, eligibleRefs: refs, estimatedMixedDurationSec: refs.length * 180, targetDurationSec: set.durationTargetSec, transitions: [], preparedTransitionCount: 0, fallbackTransitionCount: 0, mustPlay: { required: [], included: [], missing: [] }, snapshotFreshness: "current", blocking: [], warnings: [], information: [], status: "ready" };
}

describe("Phase 7B event planning", () => {
  it("migrates legacy events and only advances the planning revision for planning changes", () => {
    const old = validateEvent({ id: "evt_old", name: "Old", stages: [{ id: "s1", name: "Stage", minutes: 20 }] });
    expect(old.schemaVersion).toBe(3);
    expect(old.stages[0]).toMatchObject({ energyMode: "override", timingMode: "flexible", startOffsetMin: null });
    const svc = new EventService(new MemDocs(), deps); const event = svc.create("Plan", "family-christmas");
    const revision = event.planningRevision;
    svc.update(event.id, (e) => ({ ...e, name: "Renamed" }));
    expect(svc.get(event.id)!.planningRevision).toBe(revision);
    svc.patchStage(event.id, event.stages[0]!.id, { minutes: event.stages[0]!.minutes + 5 });
    expect(svc.get(event.id)!.planningRevision).toBe(revision + 1);
    expect(svc.get(event.id)!.preparationImpact?.stageIds).toContain(event.stages[0]!.id);
  });

  it("duplicates planning structure with fresh stage identities and no inherited stale impact", () => {
    const svc = new EventService(new MemDocs(), deps), event = svc.create("Original", "family-christmas"), stages = event.stages.slice(0, 2);
    svc.update(event.id, (e) => ({ ...e, repeatExceptions: [{ ref: "finale", reason: "Reprise", stageIds: stages.map((s) => s.id), createdAt: 1 }] }));
    const copy = svc.duplicate(event.id)!;
    expect(copy.planningRevision).toBe(1); expect(copy.preparationImpact).toBeNull();
    expect(copy.repeatExceptions[0]!.stageIds).toEqual(copy.stages.slice(0, 2).map((s) => s.id));
    expect(copy.repeatExceptions[0]!.stageIds).not.toEqual(stages.map((s) => s.id));
  });

  it("models gaps, overlaps and inherited versus overridden energy", () => {
    const event = eventFromTemplate("Timeline", "blank", 10);
    const a = stageFrom({ name: "A", minutes: 20, min: 1, target: 2, max: 3 });
    const b = { ...stageFrom({ name: "B", minutes: 20, min: 7, target: 8, max: 9 }), startOffsetMin: 30 };
    const c = { ...stageFrom({ name: "C", minutes: 20, min: 6, target: 7, max: 8 }), startOffsetMin: 40, energyMode: "override" as const };
    event.stages = [a, b, c]; event.targetMinutes = 60; event.energyPlan = { updatedAt: 10, points: [{ id: "p0", x: 0, energy: 2 }, { id: "p1", x: 1, energy: 10 }] };
    const rows = schedule(event);
    expect(rows[1]).toMatchObject({ startMin: 30, gapBeforeMin: 10 });
    expect(rows[2]).toMatchObject({ startMin: 40, overlapBeforeMin: 10 });
    expect(energyAt(event.energyPlan, 0.5)).toBe(6);
    expect(effectiveEnergy(event, a).target).not.toBe(a.energy.target);
    expect(effectiveEnergy(event, c)).toEqual(c.energy);
  });

  it("freezes a validated, versioned event plan and leaves confirmed history unchanged", async () => {
    const docs = new MemDocs(); const event = eventFromTemplate("Execution", "blank", 10);
    const a = stageFrom({ name: "Opening", minutes: 10, min: 2, target: 4, max: 6 });
    const b = stageFrom({ name: "Closing", minutes: 10, min: 5, target: 7, max: 9 });
    event.stages = [a, b]; event.targetMinutes = 20;
    const setA = linkedSet(event, a.id, ["one", "two"], "set_a"), setB = linkedSet(event, b.id, ["three"], "set_b");
    a.setProjectId = setA.id; b.setProjectId = setB.id;
    const sets = new Map([[setA.id, setA], [setB.id, setB]]);
    const svc = new EventPlanService(docs, { events: { get: () => event }, getSet: (id) => sets.get(id), validatePrepared: report });
    const draft = svc.generateDraft(event.id);
    expect(draft.advancementPolicy).toBe("manual-confirm");
    expect(draft.issues.some((i) => i.severity === "blocking")).toBe(false);
    const confirmed = svc.confirm(draft.id, draft.validationFingerprint);
    expect(Object.isFrozen(confirmed)).toBe(true);
    expect(() => { confirmed.eventName = "mutated"; }).toThrow();
    event.name = "Changed source"; event.planningRevision++;
    expect(svc.get(confirmed.id)!.eventName).toBe("Execution");
    expect(eventPlanIsStale(confirmed, event)).toBe(true);
    const next = svc.generateDraft(event.id);
    expect(next).toMatchObject({ version: 2, supersedesPlanId: confirmed.id });
    await svc.flush(); const reload = new EventPlanService(docs, { events: { get: () => event }, getSet: (id) => sets.get(id), validatePrepared: report });
    await reload.load(); expect(reload.latestConfirmed(event.id)?.id).toBe(confirmed.id);
    await expect(reload.removeDraft(confirmed.id)).rejects.toThrow(/immutable/);
  });

  it("blocks unapproved cross-stage duplicates and accepts an explicit repeat exception", () => {
    const event = eventFromTemplate("Repeats", "blank", 10), a = stageFrom({ name: "A" }), b = stageFrom({ name: "B" }); event.stages = [a, b];
    const setA = linkedSet(event, a.id, ["repeat"], "set_a"), setB = linkedSet(event, b.id, ["repeat"], "set_b"); a.setProjectId = setA.id; b.setProjectId = setB.id;
    const sets = new Map([[setA.id, setA], [setB.id, setB]]), service = () => new EventPlanService(new MemDocs(), { events: { get: () => event }, getSet: (id) => sets.get(id), validatePrepared: report });
    expect(service().generateDraft(event.id).issues).toEqual(expect.arrayContaining([expect.objectContaining({ code: "unapproved-repeat", severity: "blocking" })]));
    event.repeatExceptions = [{ ref: "repeat", reason: "Finale reprise", stageIds: [a.id, b.id], createdAt: 10 }];
    expect(service().generateDraft(event.id).issues.some((i) => i.code === "unapproved-repeat")).toBe(false);
  });
});

const row = (i: number): PlanningTrack => ({ ref: `t${i}`, contentId: null, artist: `a${i % 10}`, genre: i % 2 ? "Pop" : "Disco", energy: (i % 10) + 1, bpm: 100 + i % 60, key: `${i % 12}A`, durationMs: 180000, available: i % 7 !== 0, family: "approved", content: "clean", revision: 1 });

describe("Phase 7B compact planning index", () => {
  it("builds, filters and incrementally updates without full track payloads", async () => {
    const rows = Array.from({ length: 1000 }, (_, i) => row(i)), core = new CompactPlanningIndex(); core.build(rows, 1);
    expect(core.query({ genres: ["Pop"], energyMin: 8 }).refs.every((ref) => Number(ref.slice(1)) % 2 === 1)).toBe(true);
    core.update([{ ...row(3), genre: "House" }], ["t5"], 2); expect(core.size).toBe(999); expect(core.query({ genres: ["House"] }).refs).toContain("t3");
    const service = new PlanningIndexService(); await service.build(rows, 1); await service.update([{ ...row(3), genre: "House" }], ["t5"], 2);
    expect(service.getState()).toMatchObject({ status: "ready", revision: 2, size: 999 });
    const abort = new AbortController(); abort.abort(); await expect(service.query({}, abort.signal)).rejects.toMatchObject({ name: "AbortError" }); service.dispose();
  });
});
