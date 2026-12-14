/**
 * Candidate pools and per-stage candidates. Reuses the Phase 3 query engine and collection membership
 * (so Smart Crate rules AND their include/exclude overrides are resolved by the Smart Crate itself) and then applies the
 * event's mandatory restrictions on top. A missing collection / playlist / tag makes a pool *invalid* (empty + flagged); it never widens.
 */
import type { TrackInfo } from "../../core/engine/types";
import type { TrackIntelligence } from "../TrackIntelligenceStore";
import { filterTracks, rowOf, compile, type QueryContext } from "../query/evaluate";
import { referencedCollections, referencedTags } from "../query/smart";
import { validateQuery } from "../query/validate";
import { makeEvaluator, type Reason } from "./eligibility";
import type { EventDoc, Pool, Stage } from "./types";

export interface EventEnv {
  tracks: readonly TrackInfo[];
  byRef: (ref: string) => TrackInfo | null;
  ctx: QueryContext;
  intel: (ref: string) => TrackIntelligence | undefined;
  collectionExists: (id: string) => boolean;
  playlistRefs: (id: string) => string[] | null;
  tagExists: (id: string) => boolean;
}

export interface PoolResolution { refs: string[]; invalid: string | null }
export function resolvePool(pool: Pool, env: EventEnv): PoolResolution {
  if (pool.mode === "snapshot" && pool.snapshot) return { refs: pool.snapshot.refs, invalid: null };
  return resolveSource(pool, env);
}
/** Always re-resolves the source (used to refresh and to diff snapshots). */
export function resolveSource(pool: Pool, env: EventEnv): PoolResolution {
  const s = pool.source;
  switch (s.kind) {
    case "tracks": return { refs: s.refs, invalid: null };
    case "playlist": { const r = env.playlistRefs(s.id); return r ? { refs: r, invalid: null } : { refs: [], invalid: "Playlist no longer exists" }; }
    case "collection": { if (!env.collectionExists(s.id)) return { refs: [], invalid: "Crate no longer exists" }; const m = env.ctx.members(s.id); return { refs: m ? [...m] : [], invalid: m ? null : "Crate could not be evaluated" }; }
    case "query": {
      const issues = validateQuery(s.query);
      if (issues.length) return { refs: [], invalid: `Rule is invalid: ${issues[0]!.message}` };
      const dangling = referencedTags(s.query).filter((id) => !env.tagExists(id)).length + referencedCollections(s.query).filter((id) => !env.collectionExists(id)).length;
      if (dangling) return { refs: [], invalid: "Rule refers to a tag or crate that no longer exists" };
      return { refs: filterTracks(s.query, env.tracks, env.ctx).map((t) => t.ref), invalid: null };
    }
  }
}

export interface PoolDiff { added: string[]; removed: string[] }
/** For a snapshot pool: what a refresh would change. */
export function diffSnapshot(pool: Pool, env: EventEnv): PoolDiff {
  const cur = new Set(resolveSource(pool, env).refs), old = new Set(pool.snapshot?.refs ?? []);
  return { added: [...cur].filter((r) => !old.has(r)), removed: [...old].filter((r) => !cur.has(r)) };
}
export const toSnapshot = (pool: Pool, env: EventEnv, now = Date.now()): Pool => ({ ...pool, mode: "snapshot", snapshot: { refs: resolveSource(pool, env).refs, at: now } });
export const toDynamic = (pool: Pool): Pool => { const { snapshot: _s, ...rest } = pool; return { ...rest, mode: "dynamic" }; };

export type CandidateSource = "pool" | "event-pool" | "selected" | "locked" | "must-play";
export interface Candidate {
  ref: string; track: TrackInfo | null; reasons: Reason[]; eligible: boolean;
  sources: { type: CandidateSource; label: string; backup?: boolean }[];
  locked: boolean; selected: boolean; mustPlay: boolean;
  energy: number | null; energyFit: "in" | "outside" | "unknown"; score: number; warnings: string[];
  /** Locked / selected / must-play yet ineligible: shown as a conflict for the user to resolve, never silently dropped. */
  conflict: boolean;
}
export interface StageResult {
  stage: Stage; candidates: Candidate[]; eligible: Candidate[]; excludedRefs: string[]; invalidPools: { pool: Pool; why: string }[];
  /** Candidates that are only backup/special material (not counted as primary stage music). */
  primary: Candidate[]; backup: Candidate[];
}

const decadeOf = (y: number | null | undefined) => (y ? `${Math.floor(y / 10) * 10}s` : null);

/** The energy a track presents for planning: the user's rating, falling back to the audio estimate (the library-wide rule). */
export function effectiveEnergy(t: TrackInfo | null, rec: TrackIntelligence | undefined): number | null { return rec?.energy ?? (typeof t?.energy === "number" ? t.energy : null); }

/** Shared across the stages of one evaluation: pool resolutions, and per-ref eligibility (it only depends on whether the stage tightens family approval). */
export interface EvalMemo { pools: Map<string, PoolResolution>; elig: Map<string, Map<string, Reason[]>> }
export const newMemo = (): EvalMemo => ({ pools: new Map(), elig: new Map() });

export function evaluateStage(event: EventDoc, stage: Stage, env: EventEnv, memo?: EvalMemo): StageResult {
  const evalr0 = makeEvaluator(event, env.ctx, stage);
  const eligMemo = memo ? (memo.elig.get(stage.familyOnly ? "1" : "0") ?? memo.elig.set(stage.familyOnly ? "1" : "0", new Map()).get(stage.familyOnly ? "1" : "0")!) : null;
  const evalr: typeof evalr0 = (t, rec) => { if (!eligMemo) return evalr0(t, rec); let r = eligMemo.get(t.ref); if (!r) eligMemo.set(t.ref, (r = evalr0(t, rec))); return r; };
  const pm = memo?.pools ?? new Map<string, PoolResolution>();
  const res = (p: Pool) => { let r = pm.get(p.id); if (!r) pm.set(p.id, (r = resolvePool(p, env))); return r; };
  const map = new Map<string, Candidate>();
  const get = (ref: string): Candidate => {
    let c = map.get(ref);
    if (!c) {
      const track = env.byRef(ref), rec = env.intel(ref);
      const reasons: Reason[] = track ? evalr(track, rec) : [{ code: "missing-track", text: "Track is no longer in the library" }];
      const energy = effectiveEnergy(track, rec);
      c = { ref, track, reasons, eligible: reasons.length === 0, sources: [], locked: false, selected: false, mustPlay: false, energy, energyFit: energy == null ? "unknown" : energy >= stage.energy.min && energy <= stage.energy.max ? "in" : "outside", score: 0, warnings: [], conflict: false };
      map.set(ref, c);
    }
    return c;
  };
  const invalidPools: { pool: Pool; why: string }[] = [];
  const addPool = (p: Pool, type: CandidateSource, onlyFitting: boolean) => {
    const r = res(p);
    if (r.invalid) { invalidPools.push({ pool: p, why: r.invalid }); return; }
    for (const ref of r.refs) {
      const c = get(ref);
      if (onlyFitting && c.energyFit !== "in") continue;      // event-wide pools only supply tracks that fit this stage's energy range
      c.sources.push({ type, label: p.label, backup: p.role !== "candidate" });
    }
  };
  for (const p of stage.pools) addPool(p, "pool", false);
  for (const p of event.pools) addPool(p, "event-pool", true);
  for (const ref of stage.selected) get(ref).sources.push({ type: "selected", label: "Selected for this stage" });
  for (const ref of stage.locked) get(ref).sources.push({ type: "locked", label: "Locked to this stage" });
  for (const m of event.mustPlay) if (m.stageId === stage.id) get(m.ref).sources.push({ type: "must-play", label: "Must-play" });
  const sel = new Set(stage.selected), lock = new Set(stage.locked), must = new Set(event.mustPlay.filter((m) => m.stageId === stage.id).map((m) => m.ref)), excluded = new Set(stage.excluded);
  const prefQuery = stage.prefs.query ? compile(stage.prefs.query, env.ctx) : null;
  const out: Candidate[] = [];
  for (const c of map.values()) {
    if (excluded.has(c.ref) || !c.sources.length) continue;   // a track only considered-then-filtered (e.g. outside an event pool's energy fit) is not a candidate
    c.selected = sel.has(c.ref); c.locked = lock.has(c.ref); c.mustPlay = must.has(c.ref);
    c.conflict = !c.eligible && (c.selected || c.locked || c.mustPlay);
    rank(c, stage, env, prefQuery);
    out.push(c);
  }
  out.sort((a, b) => Number(b.eligible) - Number(a.eligible) || Number(b.locked) - Number(a.locked) || b.score - a.score || (a.track?.title ?? "").localeCompare(b.track?.title ?? ""));
  const eligible = out.filter((c) => c.eligible);
  const isBackup = (c: Candidate) => c.sources.length > 0 && c.sources.every((s) => s.backup) && !c.selected && !c.locked;
  return { stage, candidates: out, eligible, excludedRefs: [...excluded], invalidPools, primary: eligible.filter((c) => !isBackup(c)), backup: eligible.filter(isBackup) };
}

/** Ranking and warnings from stage preferences (never eligibility). */
function rank(c: Candidate, stage: Stage, env: EventEnv, prefQuery: ((r: ReturnType<typeof rowOf>) => boolean) | null): void {
  const rec = env.intel(c.ref), p = stage.prefs, t = c.track;
  let s = 0;
  if (c.energy != null) { s += 4 - Math.min(4, Math.abs(c.energy - stage.energy.target)); if (c.energyFit === "outside") c.warnings.push(`Energy ${c.energy} is outside ${stage.energy.min}–${stage.energy.max}`); }
  else c.warnings.push("Energy is unknown");
  const num = (v: number | null | undefined, min: number | null, label: string) => { if (min == null) return; if (v == null) c.warnings.push(`${label} unknown`); else if (v >= min) s += 1; else c.warnings.push(`${label} ${v} is below ${min}`); };
  num(rec?.familiarity, p.minFamiliarity, "Familiarity"); num(rec?.danceability, p.minDanceability, "Danceability"); num(rec?.singalong, p.minSingalong, "Sing-along");
  const g = (rec?.genre ?? t?.genre ?? "").toLowerCase();
  if (p.genres.length && g) s += p.genres.some((x) => x.toLowerCase() === g) ? 1 : 0;
  const d = decadeOf(rec?.year ?? (t as { year?: number } | null)?.year);
  if (p.decades.length && d) s += p.decades.includes(d) ? 1 : 0;
  if (prefQuery && t && prefQuery(rowOf(t, env.ctx))) s += 2;
  if (c.sources.some((x) => x.type === "pool")) s += 0.5;
  if (c.mustPlay) s += 3;
  c.score = Math.round(s * 100) / 100;
}

/** Why a track is (or is not) in this stage — for the “Why is this track here?” panel. */
export function explainCandidate(c: Candidate): string[] {
  const lines: string[] = [];
  for (const s of c.sources) lines.push(s.type === "pool" ? `In pool “${s.label}”` : s.type === "event-pool" ? `In event-wide pool “${s.label}” (fits this stage’s energy range)` : s.label);
  lines.push(c.eligible ? "Meets every mandatory event restriction" : `Not eligible: ${c.reasons.map((r) => r.text).join("; ")}`);
  for (const w of c.warnings) lines.push(`Note: ${w}`);
  return lines;
}
