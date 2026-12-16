/**
 * EventService: persistence (DocStore kind "event"), lifecycle, edits, the active-event context and cached evaluation.
 * It only ever *references* tracks/crates/playlists by id. It does not play, load, queue-for-playback, configure Auto DJ or touch lighting.
 */
import { Emitter } from "../../core/events";
import { DocStore, type DocPersistence } from "../../setstudio/DocStore";
import type { TrackInfo } from "../../core/engine/types";
import type { Collection } from "../CollectionStore";
import type { IntelligenceState } from "../TrackIntelligenceStore";
import type { ResolvedTrackIntelligence } from "../ResolvedTrackIntelligence";
import { buildContext } from "../query/context";
import { eventFromTemplate, templateById } from "./templates";
import { addStage, duplicateStage, fitToDuration, moveBoundary, moveStage, patchStage, removeStage, setEnergy } from "./journey";
import { makeEvaluator } from "./eligibility";
import { diffSnapshot, evaluateStage, newMemo, resolvePool, resolveSource, toDynamic, toSnapshot, type EventEnv, type PoolDiff, type StageResult } from "./pools";
import { computeReadiness, type ReadinessReport } from "./readiness";
import { newId, EVENT_SCHEMA, defaultRestrictions, emptyPrefs, emptyProfile, emptyStageRestrictions, type EventDoc, type EventRequest, type EventStatus, type MustPlay, type DoNotPlay, type Pool, type RequestStatus, type Stage } from "./types";
import { effectiveEnergy, normalizeEnergyPlan, preparationImpact } from "./planning";
import { buildEventStageSnapshot, compareEventStageSnapshots, type EventStageSnapshot, type SnapshotComparison } from "./snapshot";

export interface EventDeps {
  tracks: () => readonly TrackInfo[]; byRef: (ref: string) => TrackInfo | null; intel: () => IntelligenceState;
  collections: () => readonly Collection[]; playlists: () => readonly { id: string; refs: string[] }[];
  resolved?: (ref: string) => ResolvedTrackIntelligence;
}
export interface KV { get(): string | null; set(v: string): void }
export interface ActiveEvent { eventId: string | null; stageId: string | null }

/** Tolerant migration: unknown / older shapes are filled with defaults and never throw on a missing optional field. */
export function validateEvent(raw: unknown): EventDoc {
  const r = raw as Partial<EventDoc> | null;
  if (!r || typeof r !== "object" || typeof r.id !== "string" || !r.id.startsWith("evt_")) throw new Error("Invalid event document");
  const stage = (s: Partial<Stage>): Stage => ({ id: String(s.id ?? newId("stg")), name: String(s.name ?? "Stage"), description: s.description ?? "", kind: s.kind ?? "music", color: s.color ?? "#9aa7b4", icon: s.icon ?? "♪", optional: !!s.optional, minutes: Math.max(0, Number(s.minutes) || 0), minMinutes: s.minMinutes ?? null, maxMinutes: s.maxMinutes ?? null, energy: { min: s.energy?.min ?? 1, target: s.energy?.target ?? 5, max: s.energy?.max ?? 10 }, energyMode: s.energyMode === "inherited" ? "inherited" : "override", startOffsetMin: Number.isFinite(s.startOffsetMin) ? Math.max(0, Number(s.startOffsetMin)) : null, timingMode: s.timingMode === "fixed" ? "fixed" : "flexible", mood: s.mood ?? "", audience: s.audience ?? "", characteristics: s.characteristics ?? "", prefs: { ...emptyPrefs(), ...(s.prefs ?? {}) }, familyOnly: !!s.familyOnly, restrictions: { ...emptyStageRestrictions(), ...(s.restrictions ?? {}) }, pools: s.pools ?? [], selected: s.selected ?? [], locked: s.locked ?? [], excluded: s.excluded ?? [], playlistId: s.playlistId ?? null, setProjectId: s.setProjectId ?? null, notes: s.notes ?? "", instructions: s.instructions ?? "", suggestedCount: s.suggestedCount ?? null, planningLocked: !!s.planningLocked, sequenceLocked: !!s.sequenceLocked }) as unknown as Stage;
  return {
    id: r.id, schemaVersion: EVENT_SCHEMA, name: String(r.name ?? "Event"), status: r.status ?? "draft", favorite: !!r.favorite, createdAt: r.createdAt ?? Date.now(), updatedAt: r.updatedAt ?? Date.now(), lastOpened: r.lastOpened ?? 0, templateId: r.templateId ?? null,
    profile: { ...emptyProfile(), ...(r.profile ?? {}) }, restrictions: { ...defaultRestrictions(), ...(r.restrictions ?? {}) }, targetMinutes: r.targetMinutes ?? 120, planningRevision: Math.max(1, Number(r.planningRevision) || 1), energyPlan: normalizeEnergyPlan(r.energyPlan), repeatExceptions: Array.isArray(r.repeatExceptions) ? r.repeatExceptions : [], trackReservations: Array.isArray(r.trackReservations) ? r.trackReservations : [], preparationImpact: r.preparationImpact ?? null, coverageMultiplier: r.coverageMultiplier ?? 2.5,
    pools: r.pools ?? [], stages: (r.stages ?? []).map(stage), mustPlay: r.mustPlay ?? [], doNotPlay: r.doNotPlay ?? [], requests: r.requests ?? [], staged: r.staged ?? [], prepNotes: r.prepNotes ?? "",
  };
}

/** `wide` covers everything that can affect EVERY stage (library, intelligence, crates, playlists and the event's restrictions, do-not-play list and event-wide pools); `stageSigs` covers one stage's own inputs. */
interface Cache { key: string; wide: string; stageSigs: Map<string, string>; results: StageResult[]; report: ReadinessReport | null }

export class EventService extends Emitter<{ change: null; active: ActiveEvent }> {
  readonly docs: DocStore<EventDoc>;
  private active: ActiveEvent = { eventId: null, stageId: null };
  private cache = new Map<string, Cache>();
  /** Count of evaluation passes performed (exposed for tests / perf: proves caching and targeted invalidation). */
  evaluations = 0;
  /** Count of individual stages evaluated (a one-stage edit adds 1, not stages.length). */
  stageEvaluations = 0;
  constructor(persist: DocPersistence | null, private readonly deps: EventDeps, private readonly kv: KV | null = null, onError: (e: unknown) => void = () => undefined) {
    super();
    this.docs = new DocStore<EventDoc>("event", persist, validateEvent, onError);
    this.docs.on("change", () => this.emit("change", null));
  }
  async load(): Promise<void> {
    await this.docs.load();
    try { const a = JSON.parse(this.kv?.get() ?? "null") as ActiveEvent | null; if (a?.eventId && this.get(a.eventId)) this.active = { eventId: a.eventId, stageId: a.stageId ?? null }; } catch { /* ignore */ }
    this.emit("change", null);
  }
  flush() { return this.docs.flush(); }
  all(): EventDoc[] { return this.docs.all(); }
  get(id: string | null | undefined): EventDoc | undefined { return id ? this.docs.get(id) : undefined; }

  // ── lifecycle ────────────────────────────────────────────────────────────
  create(name: string, templateId: string | null = null): EventDoc { return this.docs.save(eventFromTemplate(name, templateId)); }
  update(id: string, fn: (e: EventDoc) => EventDoc): EventDoc | undefined {
    const cur = this.get(id); if (!cur) return undefined;
    const next = fn(structuredClone(cur)); next.updatedAt = Math.max(Date.now(), cur.updatedAt + 1); /* strictly increasing: it is also the cache signature */ next.id = cur.id;
    const impact = preparationImpact(cur, next, next.updatedAt); next.planningRevision = impact?.revision ?? cur.planningRevision; next.preparationImpact = impact ?? cur.preparationImpact;
    return this.docs.save(next);
  }
  duplicate(id: string, name?: string): EventDoc | undefined {
    const src = this.get(id); if (!src) return undefined;
    const now = Date.now(), c = structuredClone(src);
    const ids = new Map<string, string>(); c.stages.forEach((s) => ids.set(s.id, newId("stg")));
    return this.docs.save({ ...c, id: newId("evt"), name: name ?? `${src.name} (copy)`, status: "draft", favorite: false, createdAt: now, updatedAt: now, lastOpened: now, staged: [], planningRevision: 1, preparationImpact: null,
      stages: c.stages.map((s) => ({ ...s, id: ids.get(s.id)!, playlistId: null, setProjectId: null, pools: s.pools.map((p) => ({ ...p, id: newId("pool") })) })),
      pools: c.pools.map((p) => ({ ...p, id: newId("pool") })), mustPlay: c.mustPlay.map((m) => ({ ...m, id: newId("mp"), stageId: m.stageId ? ids.get(m.stageId) ?? null : null, prepared: false })),
      doNotPlay: c.doNotPlay.map((d) => ({ ...d, id: newId("dnp") })), requests: c.requests.map((r) => ({ ...r, id: newId("req"), stageId: r.stageId ? ids.get(r.stageId) ?? null : null })),
      repeatExceptions: c.repeatExceptions.map((x) => ({ ...x, stageIds: x.stageIds.flatMap((stageId) => ids.get(stageId) ?? []) })),
      trackReservations: c.trackReservations.map((x) => ({ ...x, stageId: ids.get(x.stageId) ?? x.stageId })) });
  }
  /** A reusable copy: structure, restrictions and pools kept; requests, staging and status reset. */
  duplicateAsTemplate(id: string, name?: string): EventDoc | undefined { const d = this.duplicate(id, name); if (!d) return undefined; return this.update(d.id, (e) => ({ ...e, requests: [], mustPlay: [], profile: { ...e.profile, date: "" } })); }
  setStatus(id: string, status: EventStatus) { if (status !== "active" && this.active.eventId === id && status !== "prepared" && status !== "preparing" && status !== "draft") this.deactivate(); return this.update(id, (e) => ({ ...e, status })); }
  archive(id: string) { if (this.active.eventId === id) this.deactivate(); return this.setStatus(id, "archived"); }
  restore(id: string) { return this.update(id, (e) => ({ ...e, status: "draft" })); }
  async remove(id: string): Promise<void> { if (this.active.eventId === id) this.deactivate(); this.cache.delete(id); await this.docs.remove(id); }
  favorite(id: string, on: boolean) { return this.update(id, (e) => ({ ...e, favorite: on })); }
  touch(id: string) { const e = this.get(id); if (e) this.docs.save({ ...e, lastOpened: Date.now() }); }
  recent(n = 5): EventDoc[] { return this.all().filter((e) => e.status !== "archived" && e.lastOpened).sort((a, b) => b.lastOpened - a.lastOpened).slice(0, n); }

  // ── active context (never starts playback / loads tracks / touches Auto DJ, recording or lighting) ──
  getActive(): ActiveEvent { return this.active; }
  activeEvent(): EventDoc | undefined { return this.get(this.active.eventId); }
  activate(id: string, stageId: string | null = null): boolean {
    const e = this.get(id); if (!e || e.status === "archived") return false;
    const prev = this.active.eventId; if (prev && prev !== id) { const p = this.get(prev); if (p?.status === "active") this.update(prev, (x) => ({ ...x, status: "prepared" })); }
    this.active = { eventId: id, stageId: stageId && e.stages.some((s) => s.id === stageId) ? stageId : e.stages.find((s) => s.kind === "music")?.id ?? null };
    this.update(id, (x) => ({ ...x, status: "active", lastOpened: Date.now() })); this.persistActive(); return true;
  }
  deactivate() { const id = this.active.eventId; this.active = { eventId: null, stageId: null }; if (id && this.get(id)?.status === "active") this.update(id, (x) => ({ ...x, status: "prepared" })); this.persistActive(); }
  selectStage(stageId: string | null) { const e = this.activeEvent(); if (!e) return; this.active = { ...this.active, stageId: stageId && e.stages.some((s) => s.id === stageId) ? stageId : null }; this.persistActive(); }
  complete(id: string) { if (this.active.eventId === id) { this.active = { eventId: null, stageId: null }; this.persistActive(); } return this.update(id, (e) => ({ ...e, status: "completed" })); }
  private persistActive() { try { this.kv?.set(JSON.stringify(this.active)); } catch { /* ignore */ } this.emit("active", this.active); this.emit("change", null); }

  // ── stage / journey edits ───────────────────────────────────────────────
  private stages(id: string, fn: (s: Stage[]) => Stage[]) { return this.update(id, (e) => ({ ...e, stages: fn(e.stages) })); }
  addStage(id: string, spec: Parameters<typeof addStage>[1], at?: number) { return this.stages(id, (s) => addStage(s, spec, at)); }
  removeStage(id: string, stageId: string) { const r = this.stages(id, (s) => removeStage(s, stageId)); if (this.active.stageId === stageId) this.selectStage(null); return r; }
  duplicateStage(id: string, stageId: string) { return this.stages(id, (s) => duplicateStage(s, stageId)); }
  moveStage(id: string, from: number, to: number) { return this.stages(id, (s) => moveStage(s, from, to)); }
  patchStage(id: string, stageId: string, patch: Partial<Stage>) { return this.stages(id, (s) => patchStage(s, stageId, patch)); }
  setEnergy(id: string, stageId: string, field: "min" | "target" | "max", v: number) { return this.stages(id, (s) => setEnergy(s, stageId, field, v).map((x) => x.id === stageId ? { ...x, energyMode: "override" } : x)); }
  moveBoundary(id: string, index: number, delta: number) { return this.stages(id, (s) => moveBoundary(s, index, delta)); }
  fitToTarget(id: string) { return this.update(id, (e) => ({ ...e, stages: fitToDuration(e.stages, e.targetMinutes) })); }
  /** Replace the journey with the template's stages (keeps profile, restrictions, requests and lists; pools on old stages are dropped). */
  resetJourney(id: string) { const e = this.get(id); const t = templateById(e?.templateId); if (!e || !t) return undefined; const fresh = eventFromTemplate(e.name, t.id); return this.update(id, (x) => ({ ...x, stages: fresh.stages, targetMinutes: fresh.targetMinutes })); }

  // ── pools and tracks ─────────────────────────────────────────────────────
  addPool(id: string, stageId: string | null, pool: Omit<Pool, "id"> & { id?: string }) { const p = { ...pool, id: pool.id ?? newId("pool") } as Pool; return this.update(id, (e) => (stageId ? { ...e, stages: e.stages.map((s) => (s.id === stageId ? { ...s, pools: [...s.pools, p] } : s)) } : { ...e, pools: [...e.pools, p] })); }
  removePool(id: string, poolId: string) { return this.update(id, (e) => ({ ...e, pools: e.pools.filter((p) => p.id !== poolId), stages: e.stages.map((s) => ({ ...s, pools: s.pools.filter((p) => p.id !== poolId) })) })); }
  private mapPool(id: string, poolId: string, fn: (p: Pool) => Pool) { return this.update(id, (e) => ({ ...e, pools: e.pools.map((p) => (p.id === poolId ? fn(p) : p)), stages: e.stages.map((s) => ({ ...s, pools: s.pools.map((p) => (p.id === poolId ? fn(p) : p)) })) })); }
  snapshotPool(id: string, poolId: string) { const env = this.env(); return this.mapPool(id, poolId, (p) => toSnapshot(p, env)); }
  refreshSnapshot(id: string, poolId: string) { return this.snapshotPool(id, poolId); }
  dynamicPool(id: string, poolId: string) { return this.mapPool(id, poolId, toDynamic); }
  poolDiff(id: string, poolId: string): PoolDiff | null { const e = this.get(id); const p = [...(e?.pools ?? []), ...(e?.stages.flatMap((s) => s.pools) ?? [])].find((x) => x.id === poolId); return p?.snapshot ? diffSnapshot(p, this.env()) : null; }
  setStageTracks(id: string, stageId: string, list: "selected" | "locked" | "excluded", refs: string[], on: boolean) {
    return this.update(id, (e) => ({ ...e, stages: e.stages.map((s) => { if (s.id !== stageId) return s; const set = new Set(s[list]); for (const r of refs) on ? set.add(r) : set.delete(r); const n = { ...s, [list]: [...set] } as Stage; if (list === "excluded" && on) { n.selected = n.selected.filter((x) => !refs.includes(x)); n.locked = n.locked.filter((x) => !refs.includes(x)); } return n; }) }));
  }
  /** Copy or move tracks between stages (selection only; locks stay with the stage they were set on unless moved). */
  transferTracks(id: string, refs: string[], from: string, to: string, move: boolean) {
    return this.update(id, (e) => ({ ...e, stages: e.stages.map((s) => s.id === to ? { ...s, selected: [...new Set([...s.selected, ...refs])] } : move && s.id === from ? { ...s, selected: s.selected.filter((r) => !refs.includes(r)), locked: s.locked.filter((r) => !refs.includes(r)) } : s) }));
  }
  addMustPlay(id: string, ref: string, o: Partial<MustPlay> = {}) { return this.update(id, (e) => e.mustPlay.some((m) => m.ref === ref) ? e : ({ ...e, mustPlay: [...e.mustPlay, { id: newId("mp"), ref, priority: 2, stageId: null, time: "", reason: "", notes: "", prepared: false, ...o }] })); }
  patchMustPlay(id: string, mpId: string, patch: Partial<MustPlay>) { return this.update(id, (e) => ({ ...e, mustPlay: e.mustPlay.map((m) => (m.id === mpId ? { ...m, ...patch } : m)) })); }
  removeMustPlay(id: string, mpId: string) { return this.update(id, (e) => ({ ...e, mustPlay: e.mustPlay.filter((m) => m.id !== mpId) })); }
  addDoNotPlay(id: string, d: Omit<DoNotPlay, "id" | "reason" | "notes"> & Partial<DoNotPlay>) { return this.update(id, (e) => e.doNotPlay.some((x) => x.kind === d.kind && x.value === d.value) ? e : ({ ...e, doNotPlay: [...e.doNotPlay, { id: newId("dnp"), reason: "", notes: "", ...d }] })); }
  removeDoNotPlay(id: string, dId: string) { return this.update(id, (e) => ({ ...e, doNotPlay: e.doNotPlay.filter((d) => d.id !== dId) })); }

  // ── requests ─────────────────────────────────────────────────────────────
  addRequest(id: string, r: Partial<EventRequest> & { song: string }) { return this.update(id, (e) => ({ ...e, requests: [...e.requests, { id: newId("req"), artist: "", requester: "", notes: "", receivedAt: Date.now(), priority: 2, ref: null, stageId: null, status: r.ref ? "matched" : "pending", ...r }] })); }
  patchRequest(id: string, reqId: string, patch: Partial<EventRequest>) { return this.update(id, (e) => ({ ...e, requests: e.requests.map((r) => (r.id === reqId ? { ...r, ...patch, status: (patch.status ?? (patch.ref && r.status === "pending" ? "matched" : r.status)) as RequestStatus } : r)) })); }
  removeRequest(id: string, reqId: string) { return this.update(id, (e) => ({ ...e, requests: e.requests.filter((r) => r.id !== reqId) })); }

  /** Record where tracks were staged from. The actual staging into the Preparation Queue playlist is done by the caller (never the Auto DJ queue). */
  recordStaged(id: string, stageId: string, refs: string[]) { return this.update(id, (e) => ({ ...e, staged: [...e.staged.filter((s) => !(s.stageId === stageId && refs.includes(s.ref))), ...refs.map((ref) => ({ ref, stageId, at: Date.now() }))] })); }

  // ── evaluation (cached; invalidated only by the inputs an event actually depends on) ──
  private envMemo: { key: string; env: EventEnv } | null = null;
  env(): EventEnv {
    const tracks = this.deps.tracks(), intel = this.deps.intel(), cols = this.deps.collections(), lists = this.deps.playlists();
    const key = [this.stamp("tracks", tracks), intel.revision, this.stamp("cols", cols), this.stamp("lists", lists)].join("|");
    if (this.envMemo?.key === key) return this.envMemo.env;
    // Membership of each crate is memoised inside the query context, so this is cheap to rebuild and shared by every evaluation until an input changes.
    const ctx = buildContext({ tracks, collections: cols, playlists: lists, intel, resolved: this.deps.resolved });
    const colIds = new Set(cols.map((c) => c.id)), listMap = new Map(lists.map((l) => [l.id, l])), tagIds = new Set(intel.tags.map((t) => t.id));
    const env: EventEnv = { tracks, byRef: this.deps.byRef, ctx, intel: (r) => intel.records[r], collectionExists: (i) => colIds.has(i), playlistRefs: (i) => listMap.get(i)?.refs ?? null, tagExists: (i) => tagIds.has(i) };
    this.envMemo = { key, env }; return env;
  }
  /** Why a single track would be excluded by this event's mandatory restrictions (empty = eligible). */
  eligibility(id: string, ref: string, stageId?: string | null): string[] {
    const e = this.get(id), env = this.env(), t = env.byRef(ref); if (!e) return ["Event no longer exists"];
    if (!t) return ["Track is no longer in the library"];
    const stage = stageId ? e.stages.find((s) => s.id === stageId) ?? null : null;
    if (stageId && !stage) return ["Event stage no longer exists"];
    return makeEvaluator(e, env.ctx, stage)(t, env.intel(ref)).map((r) => r.text);
  }
  /** Fail-closed execution checks that are not attributable to one particular track. */
  executionContextIssues(eventId: string, stageId: string): string[] {
    const event = this.get(eventId);
    if (!event) return ["Event no longer exists"];
    const result = this.stageResults(eventId).find((candidate) => candidate.stage.id === stageId);
    if (!result) return ["Event stage no longer exists"];
    return result.invalidPools.map((source) => `Candidate source “${source.pool.label}” is invalid: ${source.why}`);
  }
  /** Identity stamps: a new array from the library / collections / playlists stores means "changed". Unrelated app state never invalidates. */
  private stamps = new Map<string, { ref: unknown; n: number }>();
  private stamp(name: string, ref: unknown): number { const s = this.stamps.get(name); if (s && s.ref === ref) return s.n; const n = (s?.n ?? 0) + 1; this.stamps.set(name, { ref, n }); return n; }
  private signature(e: EventDoc): string { return [e.updatedAt, this.deps.intel().revision, this.stamp("tracks", this.deps.tracks()), this.stamp("cols", this.deps.collections()), this.stamp("lists", this.deps.playlists())].join("|"); }
  /** Everything that can change eligibility for every stage. Mandatory restrictions are event-wide, so any change here re-evaluates all stages. */
  private wideSig(e: EventDoc): string { return [this.deps.intel().revision, this.stamp("tracks", this.deps.tracks()), this.stamp("cols", this.deps.collections()), this.stamp("lists", this.deps.playlists()), JSON.stringify([e.restrictions, e.doNotPlay, e.pools])].join("|"); }
  private stageSig(e: EventDoc, s: Stage): string { return JSON.stringify([s, e.mustPlay.filter((m) => m.stageId === s.id).map((m) => m.ref)]); }
  private cached(id: string): Cache | null {
    const e = this.get(id); if (!e) return null;
    const key = this.signature(e); const c = this.cache.get(id);
    if (c && c.key === key) return c;
    // Slow path: something changed. Work out whether only some stages did.
    const wide = this.wideSig(e), sigs = new Map(e.stages.map((s) => [s.id, this.stageSig(e, s)]));
    const reuse = c && c.wide === wide;
    const memo = newMemo(), env = this.env();
    const prev = new Map(c?.results.map((r) => [r.stage.id, r]));
    let changed = 0;
    const results = e.stages.map((s) => {
      const resolvedStage = s.energyMode === "inherited" ? { ...s, energy: effectiveEnergy(e, s) } : s;
      const old = prev.get(s.id);
      if (reuse && old && c!.stageSigs.get(s.id) === sigs.get(s.id)) return old.stage === resolvedStage ? old : { ...old, stage: resolvedStage };
      changed++; return evaluateStage(e, resolvedStage, env, memo);
    });
    this.evaluations++; this.stageEvaluations += changed;
    // The readiness report depends on the whole journey (timings, coverage), so it is recomputed lazily; stage results are what is expensive.
    const next: Cache = { key, wide, stageSigs: sigs, results, report: null }; this.cache.set(id, next); return next;
  }
  stageResults(id: string): StageResult[] { return this.cached(id)?.results ?? []; }
  /** Immutable planning handoff. Invalid sources remain recorded and never widen the candidate list. */
  createStageSnapshot(eventId: string, stageId: string, previous?: EventStageSnapshot): EventStageSnapshot | null {
    const event = this.get(eventId), result = this.stageResults(eventId).find((r) => r.stage.id === stageId);
    if (!event || !result) return null;
    return buildEventStageSnapshot(event, result.stage, result, this.deps.byRef, previous);
  }
  compareStageSnapshot(snapshot: EventStageSnapshot): SnapshotComparison | null {
    const current = this.createStageSnapshot(snapshot.eventId, snapshot.stageId, snapshot);
    return current ? compareEventStageSnapshots(snapshot, current) : null;
  }
  readiness(id: string): ReadinessReport | null {
    const c = this.cached(id), e = this.get(id); if (!c || !e) return null;
    return (c.report ??= computeReadiness(e, this.env(), c.results));
  }
  /** Why a pool cannot currently be resolved (deleted crate/playlist/tag, invalid rule), or null. */
  poolInvalid(pool: Pool): string | null { return resolvePool(pool, this.env()).invalid; }
  /** Re-resolve a pool's source right now (for previews). */
  preview(pool: Pool): string[] { return resolveSource(pool, this.env()).refs; }
}
