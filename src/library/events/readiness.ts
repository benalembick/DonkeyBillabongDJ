/** Event readiness and music-coverage calculations. Transparent criteria; mandatory restrictions can only ever block, never be waived. */
import type { TrackInfo } from "../../core/engine/types";
import { mustPlayConflicts, makeEvaluator } from "./eligibility";
import { evaluateStage, newMemo, type EventEnv, type StageResult } from "./pools";
import { musicMinutes, totalMinutes } from "./journey";
import type { EventDoc, EventRequest } from "./types";

export type ReadyStatus = "ready" | "attention" | "incomplete" | "blocked";
export const READY_LABEL: Record<ReadyStatus, string> = { ready: "Ready", attention: "Needs Attention", incomplete: "Incomplete", blocked: "Blocked" };
export interface ReadyTarget { tab: "journey" | "tracks" | "requests" | "overview"; stageId?: string; view?: string }
export interface ReadyItem { id: string; level: "blocked" | "incomplete" | "attention" | "info"; label: string; detail: string; count?: number; target: ReadyTarget; refs?: string[] }
export interface StageCoverage { stageId: string; name: string; plannedSec: number; candidateSec: number; uniqueSec: number; eligibleCount: number; ineligibleCount: number; ratio: number; suggestedCount: number | null; status: "ok" | "low" | "short" | "none" | "n/a" }
export interface ReadinessReport {
  status: ReadyStatus; items: ReadyItem[]; stages: StageCoverage[];
  targetMin: number; plannedMin: number; musicMin: number;
  /** Seconds. totalCandidateSec double-counts a track used in several stages; uniqueCandidateSec does not. */
  totalCandidateSec: number; uniqueCandidateSec: number; uniqueEligible: number; duplicates: number; backupSec: number; backupCount: number;
  desiredSec: number; overallCoverage: number; results: StageResult[];
}

export const READINESS_CRITERIA = [
  "Blocked — a mandatory restriction is unresolved: a locked, selected or must-play track is not eligible, a must-play track conflicts with the do-not-play list, or a pool refers to something that was deleted.",
  "Incomplete — there are no stages, or a music stage has no eligible tracks, or its eligible music is shorter than the stage itself.",
  "Needs Attention — everything is eligible but coverage is below your preparation target, or tracks need review, requests are unresolved, must-play tracks have no stage, or backup music is thin.",
  "Ready — none of the above. Ready never means the metadata is perfect; it means nothing mandatory is unresolved.",
];
const dur = (t: TrackInfo | null) => (t?.durationMs ? t.durationMs / 1000 : 0);
const LEVEL: Record<ReadyItem["level"], number> = { blocked: 3, incomplete: 2, attention: 1, info: 0 };

export function computeReadiness(event: EventDoc, env: EventEnv, results?: StageResult[]): ReadinessReport {
  const memo = newMemo();
  const res = results ?? event.stages.map((s) => evaluateStage(event, s, env, memo));
  const items: ReadyItem[] = [];
  const add = (i: ReadyItem) => { if (i.count === undefined || i.count > 0) items.push(i); };
  const planned = totalMinutes(event.stages), music = musicMinutes(event.stages);
  if (!event.stages.length) add({ id: "no-stages", level: "incomplete", label: "No stages yet", detail: "Add stages to the energy journey, or start from a template.", target: { tab: "journey" } });
  if (event.stages.length && planned !== event.targetMinutes) add({ id: "duration-mismatch", level: "info", label: `Stages total ${planned} min; the event target is ${event.targetMinutes} min`, detail: "Adjust a stage or the target. Neither is changed automatically.", target: { tab: "journey" } });

  const stages: StageCoverage[] = [];
  const unique = new Map<string, number>(); let total = 0, backupSec = 0; const backupRefs = new Set<string>();
  const poolCountSeen = new Map<string, number>();
  for (const r of res) {
    const seen = new Set<string>(); let candSec = 0, uniqSec = 0;
    for (const c of r.primary) { const d = dur(c.track); candSec += d; if (!seen.has(c.ref)) { seen.add(c.ref); uniqSec += d; } if (!unique.has(c.ref)) unique.set(c.ref, d); poolCountSeen.set(c.ref, (poolCountSeen.get(c.ref) ?? 0) + 1); }
    total += candSec;
    for (const c of r.backup) { if (!backupRefs.has(c.ref)) { backupRefs.add(c.ref); backupSec += dur(c.track); } }
    const plannedSec = r.stage.minutes * 60, isMusic = r.stage.kind === "music" && r.stage.minutes > 0;
    const ratio = plannedSec ? uniqSec / plannedSec : 0;
    const status: StageCoverage["status"] = !isMusic ? "n/a" : !r.primary.length ? "none" : ratio < 1 ? "short" : ratio < event.coverageMultiplier ? "low" : "ok";
    stages.push({ stageId: r.stage.id, name: r.stage.name, plannedSec, candidateSec: candSec, uniqueSec: uniqSec, eligibleCount: r.primary.length, ineligibleCount: r.candidates.length - r.eligible.length, ratio, suggestedCount: r.stage.suggestedCount, status });
    if (isMusic && !r.stage.optional) {
      if (status === "none") add({ id: `none-${r.stage.id}`, level: "incomplete", label: `“${r.stage.name}” has no eligible tracks`, detail: "Add a pool, select tracks, or resolve what is excluding them.", target: { tab: "tracks", stageId: r.stage.id } });
      else if (status === "short") add({ id: `short-${r.stage.id}`, level: "incomplete", label: `“${r.stage.name}” has less eligible music than its length`, detail: `${fmt(uniqSec)} eligible for ${r.stage.minutes} min.`, target: { tab: "tracks", stageId: r.stage.id } });
      else if (status === "low") add({ id: `low-${r.stage.id}`, level: "attention", label: `“${r.stage.name}” is below your ${event.coverageMultiplier}× preparation target`, detail: `${fmt(uniqSec)} eligible for ${r.stage.minutes} min (${ratio.toFixed(1)}×).`, target: { tab: "tracks", stageId: r.stage.id } });
    }
    for (const ip of r.invalidPools) add({ id: `pool-${ip.pool.id}`, level: "blocked", label: `Pool “${ip.pool.label}” in “${r.stage.name}” is invalid`, detail: `${ip.why}. It contributes nothing; it is never widened.`, target: { tab: "tracks", stageId: r.stage.id } });
    const bad = r.candidates.filter((c) => c.conflict);
    add({ id: `conflict-${r.stage.id}`, level: "blocked", label: `“${r.stage.name}”: ${bad.length} locked, selected or must-play track(s) are not eligible`, detail: bad.slice(0, 3).map((c) => `${c.track?.title ?? c.ref}: ${c.reasons[0]?.text}`).join(" · "), count: bad.length, target: { tab: "tracks", stageId: r.stage.id, view: "conflicts" }, refs: bad.map((c) => c.ref) });
    add({ id: `energy-${r.stage.id}`, level: "attention", label: `“${r.stage.name}”: eligible tracks with unknown energy`, detail: "They can’t be placed on the energy journey until rated.", count: r.eligible.filter((c) => c.energyFit === "unknown").length, target: { tab: "tracks", stageId: r.stage.id, view: "unknown-energy" } });
  }
  for (const ip of event.pools.map((p) => ({ p, r: resolveEventPool(p, env) })).filter((x) => x.r)) add({ id: `epool-${ip.p.id}`, level: "blocked", label: `Event pool “${ip.p.label}” is invalid`, detail: `${ip.r}. It contributes nothing.`, target: { tab: "tracks" } });
  const dupes = [...poolCountSeen.values()].filter((n) => n > 1).length;
  if (dupes) add({ id: "dupes", level: "info", label: `${dupes} track(s) are candidates in more than one stage`, detail: "They are counted once in unique coverage.", target: { tab: "tracks" } });

  // Review-type gaps among everything the event considers (not the whole library).
  const considered = new Set<string>(); for (const r of res) for (const c of r.candidates) considered.add(c.ref);
  const gaps = { review: [] as string[], family: [] as string[], analysis: [] as string[], missing: [] as string[], explicit: [] as string[] };
  const noRestrictFamily = !event.restrictions.familyApprovedOnly && !event.stages.some((s) => s.familyOnly);
  for (const ref of considered) {
    const t = env.byRef(ref), rec = env.intel(ref);
    if (!t) { gaps.missing.push(ref); continue; }
    if (t.unavailableReason) gaps.missing.push(ref);
    if (rec?.reviewStatus === "needs-review") gaps.review.push(ref);
    if ((rec?.familySuitability ?? "unreviewed") === "unreviewed" && !noRestrictFamily) gaps.family.push(ref);
    if (t.bpm == null || t.key == null) gaps.analysis.push(ref);
  }
  add({ id: "review", level: "attention", label: "Tracks marked needs-review", detail: "Open them in the review queue.", count: gaps.review.length, target: { tab: "tracks", view: "review" }, refs: gaps.review });
  add({ id: "family", level: "attention", label: "Candidates whose family suitability is unreviewed", detail: "They stay excluded until you approve them yourself.", count: gaps.family.length, target: { tab: "tracks", view: "family" }, refs: gaps.family });
  add({ id: "missing", level: "attention", label: "Missing or unavailable tracks", detail: "Reconnect the files or remove them.", count: gaps.missing.length, target: { tab: "tracks", view: "missing" }, refs: gaps.missing });
  add({ id: "analysis", level: "attention", label: "Candidates that need audio analysis", detail: "BPM or key is not known yet.", count: gaps.analysis.length, target: { tab: "tracks", view: "analysis" }, refs: gaps.analysis });

  // Must-play / do-not-play
  const evalAll = makeEvaluator(event, env.ctx);
  const unassigned = event.mustPlay.filter((m) => !m.stageId && !event.stages.some((s) => s.selected.includes(m.ref) || s.locked.includes(m.ref)));
  add({ id: "mp-unassigned", level: "attention", label: "Must-play tracks without a stage", detail: unassigned.map((m) => env.byRef(m.ref)?.title ?? m.ref).slice(0, 3).join(", "), count: unassigned.length, target: { tab: "tracks", view: "must-play" } });
  const mpBad = event.mustPlay.filter((m) => { const t = env.byRef(m.ref); return !t || evalAll(t, env.intel(m.ref)).length > 0; });
  add({ id: "mp-ineligible", level: "blocked", label: "Must-play tracks that break an event restriction", detail: "Resolve each one yourself; it is never auto-approved. " + mpBad.slice(0, 2).map((m) => { const t = env.byRef(m.ref); return `${t?.title ?? m.ref}: ${t ? evalAll(t, env.intel(m.ref))[0]?.text : "missing"}`; }).join(" · "), count: mpBad.length, target: { tab: "tracks", view: "must-play" } });
  const conflicts = mustPlayConflicts(event, env.byRef, (ref) => env.intel(ref)?.genre ?? env.byRef(ref)?.genre ?? null);
  add({ id: "mp-dnp", level: "blocked", label: "Must-play tracks that are also on the do-not-play list", detail: "Remove one of the two entries.", count: conflicts.length, target: { tab: "tracks", view: "must-play" } });

  // Requests
  const open = event.requests.filter((r) => r.status === "pending" || r.status === "matched");
  add({ id: "requests", level: "attention", label: "Unresolved requests", detail: "Pending or matched but not yet accepted, declined or prepared.", count: open.length, target: { tab: "requests" } });
  const reqBad = event.requests.filter((r) => r.ref && ["accepted", "prepared"].includes(r.status) && (() => { const t = env.byRef(r.ref!); return !t || evalAll(t, env.intel(r.ref!)).length > 0; })());
  add({ id: "req-ineligible", level: "blocked", label: "Accepted requests that break an event restriction", detail: "Decline them or resolve the restriction.", count: reqBad.length, target: { tab: "requests" } });

  const backupMin = 15 * 60;
  if (event.stages.length && backupSec < backupMin) add({ id: "backup", level: "attention", label: "Little backup music", detail: `${fmt(backupSec)} of eligible backup music (aim for 15+ min). Add a “Backup” role pool.`, target: { tab: "tracks" } });

  const desired = music * 60 * event.coverageMultiplier, uniqueSec = [...unique.values()].reduce((a, b) => a + b, 0);
  const status: ReadyStatus = items.some((i) => i.level === "blocked") ? "blocked" : items.some((i) => i.level === "incomplete") ? "incomplete" : items.some((i) => i.level === "attention") ? "attention" : "ready";
  items.sort((a, b) => LEVEL[b.level] - LEVEL[a.level]);
  return { status, items, stages, targetMin: event.targetMinutes, plannedMin: planned, musicMin: music, totalCandidateSec: total, uniqueCandidateSec: uniqueSec, uniqueEligible: unique.size, duplicates: dupes, backupSec, backupCount: backupRefs.size, desiredSec: desired, overallCoverage: desired ? uniqueSec / desired : 0, results: res };
}
function resolveEventPool(p: EventDoc["pools"][number], env: EventEnv): string | null {
  if (p.mode === "snapshot" && p.snapshot) return null;
  const s = p.source;
  if (s.kind === "collection") return env.collectionExists(s.id) ? null : "Crate no longer exists";
  if (s.kind === "playlist") return env.playlistRefs(s.id) ? null : "Playlist no longer exists";
  return null;
}
export const fmt = (sec: number) => { const m = Math.round(sec / 60); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`; };

/** Library tracks that plausibly match a request (normalised title + artist). Never auto-selects. */
export function matchRequest(req: Pick<EventRequest, "song" | "artist">, tracks: readonly TrackInfo[], limit = 6): TrackInfo[] {
  const n = (s: string) => s.toLowerCase().replace(/\(.*?\)|\[.*?\]/g, " ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const song = n(req.song), artist = n(req.artist);
  if (!song && !artist) return [];
  const sw = song.split(" ").filter(Boolean), aw = artist.split(" ").filter(Boolean);
  const scored: { t: TrackInfo; s: number }[] = [];
  for (const t of tracks) {
    const ti = n(t.title ?? ""), ar = n(t.artist ?? ""); let s = 0;
    if (song) { if (ti === song) s += 10; else if (ti.includes(song)) s += 6; else s += sw.filter((w) => ti.includes(w)).length / sw.length * 4; }
    if (artist) { if (ar === artist) s += 6; else if (ar.includes(artist) || artist.includes(ar) && ar) s += 4; else s += aw.filter((w) => ar.includes(w)).length / aw.length * 2; }
    if (s >= (song && artist ? 5 : 3.5)) scored.push({ t, s });
  }
  return scored.sort((a, b) => b.s - a.s).slice(0, limit).map((x) => x.t);
}
