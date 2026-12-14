/**
 * Rule-based, offline event preparation help ("AI-assisted" without any provider). Proposals are *data*: nothing is applied until the user
 * accepts a proposal. Every query is built from the library's own fields and must pass the Phase 3 validator; tracks only ever come from the
 * real library; family suitability, metadata, collections, playback, Auto DJ and lighting are never touched by a proposal.
 */
import { filterTracks } from "../query/evaluate";
import { emptyQuery, type Query } from "../query/model";
import { validateQuery } from "../query/validate";
import { templateById, type StageSpec } from "./templates";
import { addStage } from "./journey";
import type { EventEnv } from "./pools";
import type { ReadinessReport } from "./readiness";
import { newId, type EventDoc, type Pool, type Stage } from "./types";

export type ProposalPatch =
  | { type: "add-pool"; stageId: string | null; pool: Pool }
  | { type: "add-stage"; spec: Partial<StageSpec> & { name: string } }
  | { type: "note"; text: string };
export interface Proposal { id: string; kind: "pool" | "stage" | "task"; label: string; detail: string; stageId?: string; count?: number; patch: ProposalPatch | null }

const KEYWORDS: [RegExp, string][] = [
  [/scout/i, "scouts-xmas"], [/christmas|xmas|festive/i, "christmas"], [/kids?|children/i, "kids-disco"], [/school/i, "school-disco"], [/teen/i, "teen-party"], [/wedding|reception/i, "wedding"],
  [/new year|nye/i, "nye"], [/birthday/i, "birthday"], [/corporate|conference/i, "corporate"], [/dinner|background/i, "dinner"], [/club/i, "club"], [/festival/i, "festival"], [/outdoor|garden/i, "outdoor"], [/family/i, "family-party"],
];
export interface EventDraft { templateId: string; name: string; minutes: number; assumptions: string[] }
/** "Help me prepare a two-hour family disco" → a template, a length and the assumptions made. Nothing is created. */
export function draftFromDescription(text: string): EventDraft {
  const assumptions: string[] = [];
  const hit = KEYWORDS.find(([re]) => re.test(text));
  const templateId = hit?.[1] ?? "mixed-age";
  assumptions.push(hit ? `Matched “${templateById(templateId)!.name}” from your wording.` : "No event type recognised, so the general mixed-age template is suggested.");
  const words: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
  const m = /(\d+(?:\.\d+)?|one|two|three|four|five|six)[ -]?(hours?|hrs?|h)\b/i.exec(text), mm = /(\d{2,3})[ -]?(minutes?|mins?)\b/i.exec(text);
  const t = templateById(templateId)!;
  let minutes = t.minutes;
  if (m) { const n = Number.isNaN(Number(m[1])) ? words[m[1]!.toLowerCase()]! : Number(m[1]); minutes = Math.round(n * 60); assumptions.push(`Duration taken as ${minutes} minutes.`); }
  else if (mm) { minutes = Number(mm[1]); assumptions.push(`Duration taken as ${minutes} minutes.`); }
  else assumptions.push(`No duration given; the template’s ${minutes} minutes is suggested.`);
  if (/family|kids?|children|scout|school/i.test(text) && !t.restrictions.familyApprovedOnly) assumptions.push("Family-approved music is NOT assumed here — turn the restriction on yourself if the audience needs it.");
  return { templateId, name: t.name, minutes, assumptions };
}

/** Mandatory restrictions expressed as a query clause, so a proposed pool is already restriction-safe (eligibility is still enforced on top). */
export function restrictionConditions(event: Pick<EventDoc, "restrictions">): Query["conditions"] {
  const r = event.restrictions, c: Query["conditions"] = [];
  if (r.familyApprovedOnly) c.push({ field: "familySuitability", operator: "equals", value: "approved" });
  if (r.cleanOnly) c.push({ field: "contentStatus", operator: "equals", value: "clean" }); else if (r.excludeExplicit) c.push({ field: "contentStatus", operator: "notEquals", value: "explicit" });
  if (r.excludeUnavailable) c.push({ field: "availability", operator: "equals", value: "available" });
  return c;
}
export function stageQuery(event: EventDoc, stage: Stage): Query {
  const q = emptyQuery();
  q.conditions = [{ field: "energy", operator: "between", value: [stage.energy.min, stage.energy.max] }, ...restrictionConditions({ restrictions: stage.familyOnly ? { ...event.restrictions, familyApprovedOnly: true } : event.restrictions })];
  q.sort = [{ field: "familiarity", dir: "desc" }];
  return q;
}
const backupQuery = (event: EventDoc): Query => { const q = emptyQuery(); q.conditions = [{ field: "energy", operator: "between", value: [4, 8] }, ...restrictionConditions(event)]; q.sort = [{ field: "familiarity", dir: "desc" }]; return q; };

export function proposeForEvent(event: EventDoc, report: ReadinessReport, env: EventEnv): Proposal[] {
  const out: Proposal[] = [];
  const mk = (label: string, query: Query, role: Pool["role"]): { pool: Pool; n: number } | null => {
    if (validateQuery(query).length) return null;
    return { pool: { id: newId("pool"), label, role, source: { kind: "query", query }, mode: "dynamic" }, n: filterTracks(query, env.tracks, env.ctx).length };
  };
  for (const cov of report.stages) {
    const stage = event.stages.find((s) => s.id === cov.stageId)!;
    if (stage.kind !== "music" || stage.optional || !["none", "short", "low"].includes(cov.status)) continue;
    const p = mk(`${stage.name}: energy ${stage.energy.min}–${stage.energy.max}`, stageQuery(event, stage), "candidate"); if (!p) continue;
    out.push({ id: `pool-${stage.id}`, kind: "pool", stageId: stage.id, label: `Add a dynamic pool to “${stage.name}”`, detail: p.n ? `Matches ${p.n} track(s) in your library right now using energy ${stage.energy.min}–${stage.energy.max} and this event’s restrictions. Tracks still go through eligibility.` : `Nothing in your library matches energy ${stage.energy.min}–${stage.energy.max} with this event’s restrictions yet — rate energy or approve family suitability first.`, count: p.n, patch: p.n ? { type: "add-pool", stageId: stage.id, pool: p.pool } : null });
  }
  if (report.backupSec < 15 * 60 && event.stages.length && !event.pools.some((p) => p.role === "backup") ) {
    const b = mk("Backup music", backupQuery(event), "backup");
    if (b) out.push({ id: "pool-backup", kind: "pool", label: "Add backup music", detail: b.n ? `${b.n} track(s) at energy 4–8 satisfy this event’s restrictions.` : "Nothing in your library matches yet.", count: b.n, patch: b.n ? { type: "add-pool", stageId: null, pool: b.pool } : null });
  }
  if (!event.stages.some((s) => s.name.toLowerCase().includes("recovery")) && event.stages.filter((s) => s.energy.target >= 8).length >= 2)
    out.push({ id: "stage-recovery", kind: "stage", label: "Add a recovery stage between peaks", detail: "A 15-minute energy 4–6 stage can reset the floor between two peaks.", patch: { type: "add-stage", spec: { name: "Energy Recovery", minutes: 15, min: 4, target: 5, max: 6, color: "#4aa3df", icon: "≈" } } });
  for (const i of report.items) {
    if (["family", "review", "analysis", "missing", "mp-unassigned"].includes(i.id)) out.push({ id: `task-${i.id}`, kind: "task", label: i.label, detail: `${i.count ?? ""} — ${i.detail} (a review task, not an automatic change)`.trim(), patch: { type: "note", text: `• ${i.label} (${i.count ?? 0})` } });
  }
  return out;
}

export function applyProposal(event: EventDoc, p: Proposal): EventDoc {
  const patch = p.patch; if (!patch) return event;
  if (patch.type === "add-pool") return patch.stageId ? { ...event, stages: event.stages.map((s) => (s.id === patch.stageId ? { ...s, pools: [...s.pools, patch.pool] } : s)) } : { ...event, pools: [...event.pools, patch.pool] };
  if (patch.type === "add-stage") { const i = event.stages.findIndex((s) => s.energy.target >= 8); const at = event.stages.length > 2 ? Math.max(1, event.stages.length - 2) : event.stages.length; return { ...event, stages: addStage(event.stages, patch.spec, i >= 0 && event.stages.filter((s) => s.energy.target >= 8).length >= 2 ? event.stages.findIndex((s, k) => k > i && s.energy.target >= 8) : at) }; }
  return { ...event, prepNotes: `${event.prepNotes}${event.prepNotes ? "\n" : ""}${patch.text}` };
}
