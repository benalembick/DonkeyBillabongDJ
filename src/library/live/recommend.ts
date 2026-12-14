/**
 * Quick actions → scope → mandatory-restriction gate → ranking. The ONLY place a recommendation set is produced.
 *
 * Order matters and is the safety property of this module:
 *   1. Resolve candidate refs for the chosen scope/action.
 *   2. Apply the Phase 5 event evaluator (`makeEvaluator`) to EVERY candidate, whatever its source: Smart Crate overrides, locks,
 *      manual selections, must-play status, requests and backup pools can make a track a candidate but never eligible.
 *   3. Only eligible tracks are filtered by the action and then ranked. Ineligible ones are returned as `excluded` with reasons.
 * Nothing here loads, plays or changes anything; the result is data.
 */
import type { TrackInfo } from "../../core/engine/types";
import { bpmNear } from "../query/evaluate";
import { effectiveEnergy, type EventEnv, type StageResult } from "../events/pools";
import { resolvePool } from "../events/pools";
import { makeEvaluator, type Reason } from "../events/eligibility";
import type { EventDoc, Stage } from "../events/types";
import { harmonic } from "../../setstudio/scoring";
import { compareRecs, profileById, scoreTrack } from "./ranking";
import { SCOPE_EXPANSION, type ActionId, type ActionParams, type ExcludedTrack, type FactorId, type Flags, type PlayedPolicy, type Recommendation, type RecommendationSet, type Reference, type Scope, type ScopeKind, type Weights } from "./types";

export interface LiveInputs {
  env: EventEnv; event: EventDoc | null; stageResults: StageResult[] | null; stageId: string | null;
  collections: readonly { id: string; kind: string; parentId: string | null }[];
  reference: Reference; played: ReadonlySet<string>; playedPolicy: PlayedPolicy;
  profileId: string; customWeights?: Weights; params: ActionParams; scope: Scope;
  tagName: (id: string) => { name: string; category: string } | undefined;
  /** Session memory used only for variety and user choices. */
  shown?: readonly string[]; dismissed?: readonly string[]; pinned?: readonly string[]; seed?: string;
  seq: number; limit?: number; maxExcluded?: number;
}

export const ACTIONS: { id: ActionId; label: string; short: string; icon: string; description: string; needs?: "reference" | "event" | "param" }[] = [
  { id: "raise", label: "Raise Energy", short: "Raise", icon: "▲", description: "Tracks with more DJ energy than the reference (or the stage target when nothing is loaded)." },
  { id: "maintain", label: "Maintain Energy", short: "Maintain", icon: "▬", description: "Tracks within a band around the reference energy or stage target." },
  { id: "lower", label: "Lower Energy", short: "Lower", icon: "▼", description: "Tracks with less DJ energy — recovery, warm-up or wind-down music." },
  { id: "floor", label: "Floor Fillers", short: "Floor", icon: "◆", description: "Danceable, familiar tracks at a suitable energy, or tagged as floor fillers. Based on your ratings, not proven crowd response." },
  { id: "singalong", label: "Sing-Alongs", short: "Sing", icon: "♫", description: "High sing-along and familiarity ratings, or anthem tags." },
  { id: "rescue", label: "Rescue Floor", short: "Rescue", icon: "✚", description: "Familiar, energetic, accessible tracks. Only when you press it; the app never decides the floor needs rescuing." },
  { id: "mixable", label: "Mixable Now", short: "Mixable", icon: "⇄", description: "Compatible BPM and/or key with the reference deck.", needs: "reference" },
  { id: "genre", label: "Change Genre", short: "Genre", icon: "◐", description: "A different genre, keeping the event restrictions and energy preference.", needs: "param" },
  { id: "decade", label: "Change Decade", short: "Decade", icon: "◑", description: "A different decade, keeping the event restrictions.", needs: "param" },
  { id: "surprise", label: "Surprise Me", short: "Surprise", icon: "✦", description: "A varied selection of eligible tracks. Nothing is loaded or played." },
  { id: "nextStage", label: "Next Stage", short: "Next", icon: "»", description: "Preview tracks for the upcoming stage without changing the active stage.", needs: "event" },
  { id: "lastSong", label: "Last Song", short: "Last", icon: "■", description: "Closing anthems, sing-alongs and your chosen final-song candidates." },
  { id: "requests", label: "Requests", short: "Requests", icon: "✉", description: "Outstanding audience requests matched to library tracks.", needs: "event" },
  { id: "mustPlay", label: "Must Play", short: "Must", icon: "★", description: "Outstanding must-play tracks.", needs: "event" },
  { id: "notPlayed", label: "Not Played", short: "Unplayed", icon: "○", description: "Tracks in scope not yet played this session." },
];
export const actionById = (id: ActionId) => ACTIONS.find((a) => a.id === id)!;

const FLOOR_TAG = /floor ?fill|dance ?floor|party ?starter|banger/i, SING_TAG = /sing|anthem|karaoke|chant/i, CLOSE_TAG = /clos|last song|final|finale|anthem/i;
const norm = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Which factor weights an action adds on top of the chosen profile (a floor-filler search should care about danceability whatever the profile). */
const ACTION_BOOST: Partial<Record<ActionId, Partial<Weights>>> = {
  floor: { danceability: 3, familiarity: 2, purpose: 2 }, singalong: { singalong: 4, familiarity: 2, purpose: 2 }, rescue: { familiarity: 3, danceability: 2, energy: 2 },
  mixable: { bpm: 3, key: 3 }, lastSong: { purpose: 4, singalong: 2, familiarity: 2 }, requests: { request: 3 }, mustPlay: { mustPlay: 3 },
};

export function scopeLabel(s: Scope, i: Pick<LiveInputs, "event" | "stageId" | "env" | "collections">): string {
  const stage = i.event?.stages.find((x) => x.id === i.stageId);
  switch (s.kind) {
    case "stage": return stage ? `Stage: ${stage.name}` : "Current stage";
    case "event": return `Entire event${i.event ? `: ${i.event.name}` : ""}`;
    case "backup": return "Event backup pools";
    case "library": return "Entire library";
    default: return `${s.kind === "playlist" ? "Playlist" : s.kind === "folder" ? "Folder" : "Crate"}: ${s.id ?? "?"}`;
  }
}
/** Next wider scope in the sequence stage → event → backup → library; null when already widest. */
export function expandScope(s: Scope, hasEvent: boolean): Scope | null {
  const order = hasEvent ? SCOPE_EXPANSION : (["library"] as ScopeKind[]);
  const i = order.indexOf(s.kind);
  if (i >= 0) return i + 1 < order.length ? { kind: order[i + 1]! } : null;
  return hasEvent ? { kind: "event" } : { kind: "library" };            // crate / playlist / folder → widen to the event, else the library
}
export const defaultScope = (hasEvent: boolean): Scope => ({ kind: hasEvent ? "stage" : "library" });

function folderRefs(id: string, i: LiveInputs, seen = new Set<string>()): Set<string> {
  const out = new Set<string>(); if (seen.has(id)) return out; seen.add(id);
  const own = i.env.ctx.members(id); if (own) for (const r of own) out.add(r);
  for (const c of i.collections) if (c.parentId === id) for (const r of folderRefs(c.id, i, seen)) out.add(r);
  return out;
}

interface Source { refs: Map<string, { pool: "candidate" | "backup" | null; locked: boolean }>; stage: Stage | null; invalid: string[] }
function candidatesFor(scope: Scope, i: LiveInputs, stage: Stage | null, results: StageResult[] | null): Source {
  const refs: Source["refs"] = new Map(), invalid: string[] = [];
  const put = (ref: string, pool: "candidate" | "backup" | null, locked = false) => { const c = refs.get(ref); if (!c) refs.set(ref, { pool, locked }); else { if (pool === "candidate" || (pool === "backup" && c.pool == null)) c.pool = pool; c.locked ||= locked; } };
  const fromResult = (r: StageResult) => { for (const c of r.candidates) put(c.ref, c.sources.every((s) => s.backup) && !c.selected && !c.locked ? "backup" : "candidate", c.locked); for (const p of r.invalidPools) invalid.push(`Pool “${p.pool.label}”: ${p.why}`); };
  switch (scope.kind) {
    case "stage": { const r = results?.find((x) => x.stage.id === stage?.id); if (r) fromResult(r); break; }
    case "event": { for (const r of results ?? []) fromResult(r); for (const p of i.event?.pools ?? []) { const res = resolvePool(p, i.env); if (res.invalid) invalid.push(`Pool “${p.label}”: ${res.invalid}`); else for (const ref of res.refs) put(ref, p.role === "candidate" ? "candidate" : "backup"); } break; }
    case "backup": {
      const pools = [...(i.event?.pools ?? []), ...(i.event?.stages.flatMap((s) => s.pools) ?? [])].filter((p) => p.role !== "candidate");
      for (const p of pools) { const res = resolvePool(p, i.env); if (res.invalid) invalid.push(`Pool “${p.label}”: ${res.invalid}`); else for (const ref of res.refs) put(ref, "backup"); }
      if (!pools.length) invalid.push("This event has no backup pools");
      break;
    }
    case "collection": { const m = scope.id ? i.env.ctx.members(scope.id) : undefined; if (m) for (const r of m) put(r, null); else invalid.push("That crate could not be found"); break; }
    case "playlist": { const m = scope.id ? i.env.playlistRefs(scope.id) : null; if (m) for (const r of m) put(r, null); else invalid.push("That playlist could not be found"); break; }
    case "folder": { if (scope.id) for (const r of folderRefs(scope.id, i)) put(r, null); else invalid.push("That folder could not be found"); break; }
    case "library": for (const t of i.env.tracks) put(t.ref, null); break;
  }
  return { refs, stage, invalid };
}

/** Deterministic PRNG (mulberry32) over a string seed — Surprise Me varies between presses but is reproducible in tests. */
function rng(seed: string) { let h = 1779033703 ^ seed.length; for (let k = 0; k < seed.length; k++) { h = Math.imul(h ^ seed.charCodeAt(k), 3432918353); h = (h << 13) | (h >>> 19); } let a = h >>> 0; return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

export function recommend(action: ActionId, i: LiveInputs): RecommendationSet {
  const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
  const ev = i.event, stages = ev?.stages ?? [];
  const curIdx = stages.findIndex((s) => s.id === i.stageId), cur = curIdx >= 0 ? stages[curIdx]! : null;
  const notes: string[] = []; let needsInput: string | null = null;
  let scope = i.scope; if (!ev && ["stage", "event", "backup"].includes(scope.kind)) { scope = { kind: "library" }; notes.push("No event is active, so the whole library is searched."); }
  // The stage whose rules govern this search: the next stage for a preview, otherwise the current one.
  let stage = cur;
  if (action === "nextStage") {
    if (!ev) { needsInput = "Activate an event to preview its next stage."; }
    else { const n = stages.slice(curIdx + 1).find((s) => s.kind === "music"); if (!n) needsInput = "There is no later music stage in this event."; else { stage = n; scope = { kind: "stage" }; notes.push(`Previewing “${n.name}”. The active stage has not changed.`); } }
  }
  const empty = (): RecommendationSet => ({ actionId: action, scope, scopeLabel: scopeLabel(scope, i), profileId: i.profileId, items: [], excluded: [], excludedCount: 0, considered: 0, notes, needsInput, seq: i.seq, tookMs: 0 });
  if (needsInput) return empty();

  const P = i.params, ref = i.reference;
  // energy base: the reference track, else the stage target. Never BPM.
  let baseEnergy = ref.energy, basis = "the reference track’s energy";
  if (baseEnergy == null && stage) { baseEnergy = stage.energy.target; basis = `the “${stage.name}” stage target`; }
  const needsBase = action === "raise" || action === "maintain" || action === "lower";
  if (needsBase && baseEnergy == null) { needsInput = ref.ref ? "The reference track has no energy rating and no stage is active. Rate its energy, or choose an energy range." : "Load a track on a deck or activate an event stage so there is an energy to steer from."; return empty(); }
  if (action === "mixable" && (ref.bpm == null && ref.key == null)) { needsInput = ref.ref ? "The reference track has no BPM or key to match." : "Load a track on a deck (or choose a reference deck) to find compatible tracks."; return empty(); }
  if (action === "genre" && !P.genre) { needsInput = "Choose a genre first."; return empty(); }
  if (action === "decade" && !P.decade) { needsInput = "Choose a decade first."; return empty(); }
  if ((action === "requests" || action === "mustPlay") && !ev) { needsInput = "Requests and must-play lists belong to an active event."; return empty(); }
  if (needsBase && ref.energy == null && stage) notes.push(`No reference energy, so ${basis} is used.`);

  // ── 1. candidate refs ───────────────────────────────────────────────────────────────────
  const reqByRef = new Map<string, 1 | 2 | 3>(), outstandingReq = (ev?.requests ?? []).filter((r) => r.ref && !["declined", "unavailable", "completed"].includes(r.status));
  for (const r of outstandingReq) { const p = reqByRef.get(r.ref!); if (!p || r.priority < p) reqByRef.set(r.ref!, r.priority); }
  const mustRefs = new Map((ev?.mustPlay ?? []).filter((m) => !i.played.has(m.ref)).map((m) => [m.ref, m]));
  let src: Source;
  if (action === "requests") src = { refs: new Map([...reqByRef.keys()].map((r) => [r, { pool: null, locked: false }])), stage, invalid: [] };
  else if (action === "mustPlay") src = { refs: new Map([...mustRefs.keys()].map((r) => [r, { pool: null, locked: false }])), stage, invalid: [] };
  else if (action === "rescue" && P.rescueCollectionId) { src = candidatesFor({ kind: "collection", id: P.rescueCollectionId }, i, stage, i.stageResults); notes.push("Using your Rescue Floor crate."); }
  else if (action === "lastSong") {
    src = candidatesFor(scope, i, stage, i.stageResults);
    for (const r of P.finalRefs) if (!src.refs.has(r)) src.refs.set(r, { pool: null, locked: false });
    const close = norm(ev?.profile.closingSong); if (close) for (const t of i.env.tracks) if (norm(t.title) === close || norm(`${t.artist} ${t.title}`) === close || norm(`${t.title} ${t.artist}`) === close) src.refs.set(t.ref, src.refs.get(t.ref) ?? { pool: null, locked: false });
  } else src = candidatesFor(scope, i, stage, i.stageResults);
  notes.push(...src.invalid);

  // ── 2. mandatory gate (always, for every source) ───────────────────────────────────────
  const gate = ev ? makeEvaluator(ev, i.env.ctx, stage) : null;
  const excluded: ExcludedTrack[] = [], maxEx = i.maxExcluded ?? 50; let excludedCount = 0;
  const eligible: { t: TrackInfo; meta: { pool: "candidate" | "backup" | null; locked: boolean } }[] = [];
  const stageExcluded = new Set(action === "nextStage" || scope.kind === "stage" ? stage?.excluded ?? [] : []);
  for (const [r, meta] of src.refs) {
    const t = i.env.byRef(r);
    const reasons: string[] = !t ? ["Track is no longer in the library"] : gate ? gate(t, i.env.intel(r)).map((x: Reason) => x.text) : t.unavailableReason ? ["File is unavailable"] : [];
    if (t && stageExcluded.has(r)) reasons.push("Excluded from this stage by you");
    if (reasons.length) { excludedCount++; if (excluded.length < maxEx) excluded.push({ ref: r, track: t, reasons }); continue; }
    eligible.push({ t: t!, meta });
  }

  // ── 3. action filter ────────────────────────────────────────────────────────────────────
  const rec = (t: TrackInfo) => i.env.intel(t.ref);
  const tagsOf = (t: TrackInfo) => (rec(t)?.tagIds ?? []).map((id) => i.tagName(id)?.name ?? "").filter(Boolean);
  const eOf = (t: TrackInfo) => effectiveEnergy(t, rec(t));
  let unknownEnergy = 0;
  const withEnergy = (pred: (e: number) => boolean) => (t: TrackInfo) => { const e = eOf(t); if (e == null) { unknownEnergy++; return false; } return pred(e); };
  const ds = (t: TrackInfo) => rec(t)?.danceability, fam = (t: TrackInfo) => rec(t)?.familiarity, sing = (t: TrackInfo) => rec(t)?.singalong;
  const hasTag = (t: TrackInfo, re: RegExp) => tagsOf(t).some((n) => re.test(n));
  let keep: (t: TrackInfo) => boolean = () => true, target: number | null = baseEnergy, targetBasis = basis, purpose: RegExp | null = null;
  const step = Math.max(1, P.energyStep);
  switch (action) {
    case "raise": { const b = baseEnergy!; keep = withEnergy((e) => e > b); target = Math.min(10, b + step); targetBasis = `${step} above ${basis}`; break; }
    case "lower": { const b = baseEnergy!; keep = withEnergy((e) => e < b); target = Math.max(1, b - step); targetBasis = `${step} below ${basis}`; break; }
    case "maintain": { const b = baseEnergy!, band = Math.max(0, P.energyBand); keep = withEnergy((e) => Math.abs(e - b) <= band); targetBasis = `${basis} ±${band}`; break; }
    case "floor": purpose = FLOOR_TAG; keep = (t) => (ds(t) != null && ds(t)! >= 6) || hasTag(t, FLOOR_TAG); if (target == null && stage) { target = stage.energy.target; targetBasis = `the “${stage.name}” stage target`; } break;
    case "singalong": purpose = SING_TAG; keep = (t) => (sing(t) != null && sing(t)! >= 6) || hasTag(t, SING_TAG); break;
    case "rescue": purpose = FLOOR_TAG; keep = (t) => (fam(t) ?? 0) >= 7 && (eOf(t) ?? 0) >= 7 && (ds(t) ?? 0) >= 6; target = Math.max(target ?? 0, 7); targetBasis = "a high-energy rescue target (7+)"; break;
    case "mixable": {
      const bpmOk = (t: TrackInfo) => !ref.bpm || (!!t.bpm && bpmNear(t.bpm, { bpm: ref.bpm, tolerance: P.bpmTolerancePct, percent: true, halfDouble: P.halfDouble }));
      const keyOk = (t: TrackInfo) => { if (!ref.key) return true; const k = harmonic(ref.key, t.camelot ?? t.key); return !!k && k.score >= 0.85; };
      keep = (t) => (P.mixMode === "bpm" ? bpmOk(t) : P.mixMode === "key" ? keyOk(t) : bpmOk(t) && keyOk(t));
      if (P.mixMode !== "bpm" && !ref.key) notes.push("The reference has no key, so only BPM is matched."); if (P.mixMode !== "key" && !ref.bpm) notes.push("The reference has no BPM, so only key is matched.");
      target = ref.energy ?? stage?.energy.target ?? null; targetBasis = ref.energy != null ? "the reference track’s energy" : stage ? `the “${stage.name}” stage target` : "none"; break;
    }
    case "genre": { const g = norm(P.genre); keep = (t) => norm(rec(t)?.genre ?? t.genre) === g; if (ev) { const ex = norm(ref.ref ? i.env.intel(ref.ref)?.genre : null); if (ex && ex === g) notes.push("That is the same genre as the reference."); } break; }
    case "decade": { const d = P.decade!; keep = (t) => { const y = rec(t)?.year ?? t.year; return !!y && `${Math.floor(y / 10) * 10}s` === d; }; break; }
    case "lastSong": purpose = CLOSE_TAG; keep = (t) => P.finalRefs.includes(t.ref) || hasTag(t, CLOSE_TAG) || ((sing(t) ?? 0) >= 7 && (fam(t) ?? 0) >= 7) || (!!ev?.profile.closingSong && [norm(t.title), norm(`${t.artist} ${t.title}`), norm(`${t.title} ${t.artist}`)].includes(norm(ev.profile.closingSong))); break;
    case "notPlayed": keep = (t) => !i.played.has(t.ref); break;
    default: break;
  }
  if (target == null && stage && action !== "surprise") { target = stage.energy.target; targetBasis = `the “${stage.name}” stage target`; }
  let pool = eligible.filter((e) => keep(e.t));
  if (unknownEnergy) notes.push(`${unknownEnergy} eligible track${unknownEnergy === 1 ? " has" : "s have"} no energy rating, so ${unknownEnergy === 1 ? "it was" : "they were"} left out of this energy search.`);
  const considered = eligible.length;

  // ── 4. played policy ────────────────────────────────────────────────────────────────────
  const pol = action === "notPlayed" ? "hide" : i.playedPolicy;
  if (pol === "hide") pool = pool.filter((e) => !i.played.has(e.t.ref)); else if (pol === "only") pool = pool.filter((e) => i.played.has(e.t.ref));
  const dismissed = new Set(i.dismissed ?? []); pool = pool.filter((e) => !dismissed.has(e.t.ref));

  // ── 5. rank ─────────────────────────────────────────────────────────────────────────────
  const base = profileById(i.profileId, i.customWeights).weights, boost = ACTION_BOOST[action] ?? {};
  const weights = Object.fromEntries(Object.keys(base).map((k) => [k, (base as Record<string, number>)[k]! + ((boost as Record<string, number | undefined>)[k] ?? 0)])) as Weights;
  if (pol === "deprioritise") (weights as Record<FactorId, number>).unplayed = Math.max(weights.unplayed, 6);
  const pinned = new Set(i.pinned ?? []);
  const prefs = { genres: [...(stage?.prefs.genres ?? []), ...(ev?.profile.preferredGenres ?? [])], decades: [...(stage?.prefs.decades ?? []), ...(ev?.profile.preferredDecades ?? [])], mood: stage?.mood ?? "", halfDouble: P.halfDouble };
  const items: Recommendation[] = pool.map(({ t, meta }) => {
    const flags: Flags = { played: i.played.has(t.ref), request: reqByRef.has(t.ref) ? String(reqByRef.get(t.ref)) : null, mustPlay: mustRefs.has(t.ref), backup: meta.pool === "backup", pinned: pinned.has(t.ref), locked: meta.locked };
    const r = scoreTrack({ track: t, rec: rec(t), weights, ref, target: { energy: target, energyBasis: targetBasis }, stage, prefs, flags, requestPriority: reqByRef.get(t.ref) ?? null, tagNames: tagsOf(t), purposePattern: purpose, inPool: meta.pool });
    if (action === "floor" || action === "singalong") r.limited.push("Based on your ratings and tags — no audience-response history exists");
    return r;
  });
  items.sort(compareRecs);

  let out = items;
  if (action === "surprise") {
    // variety: favour tracks not recently suggested, take the better half, then a seeded shuffle of that half (the same seed gives the same order).
    const shown = new Set(i.shown ?? []), fresh = items.filter((x) => !shown.has(x.ref)), basePool = fresh.length >= 10 ? fresh : items;
    const top = basePool.slice(0, Math.max(10, Math.ceil(basePool.length * 0.5))), rnd = rng(`${i.seed ?? "s"}|${shown.size}`);
    const arr = [...top]; for (let k = arr.length - 1; k > 0; k--) { const j = Math.floor(rnd() * (k + 1)); [arr[k], arr[j]] = [arr[j]!, arr[k]!]; }
    out = arr; notes.push("A varied selection of eligible tracks; run it again for a different set.");
  }
  if (!out.length && expandScope(scope, !!ev)) notes.push(`Nothing matched in “${scopeLabel(scope, i)}”. Use Expand search to widen it — mandatory restrictions still apply at every step.`);
  const limit = i.limit ?? 60;
  const took = (typeof performance !== "undefined" ? performance.now() : Date.now()) - t0;
  return { actionId: action, scope, scopeLabel: scopeLabel(scope, i), profileId: i.profileId, items: out.slice(0, limit), excluded, excludedCount, considered, notes, needsInput: null, seq: i.seq, tookMs: Math.round(took * 10) / 10 };
}
