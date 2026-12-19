/**
 * Track Tracer Phase T5 (guided production, coach) and T7 (reference set, milestones): the small pieces of learning state
 * kept in the production project. Text, ticks and numbers only — no audio, and nothing here says the music is good.
 */
import type { SectionType } from "../types";
import type { RoleId } from "../arrangement/types";

export type Level = "beginner" | "intermediate" | "advanced";
export const LEVELS: { id: Level; label: string; hint: string }[] = [
  { id: "beginner", label: "Beginner", hint: "Plain language, the most useful hints only" },
  { id: "intermediate", label: "Intermediate", hint: "Adds length, phrase and energy checks" },
  { id: "advanced", label: "Advanced", hint: "Every check, with concise technical wording" },
];
const LEVEL_ORDER: Level[] = ["beginner", "intermediate", "advanced"];
export const atLeast = (level: Level, min: Level): boolean => LEVEL_ORDER.indexOf(level) >= LEVEL_ORDER.indexOf(min);

export type StepId = "reference" | "map" | "skeleton" | "drop" | "arrangement" | "mix" | "finish";
export type StepStatus = "todo" | "done" | "skipped";
export interface StepState { status: StepStatus; /** item id → ticked by you */ items: Record<string, boolean> }

export interface GuideNote { id: string; text: string; /** Arrangement section name this belongs to, if any. */ section: string | null; at: number }

/** A lightweight record of the project at a moment (no audio, no note data): used to compare earlier versions. */
export interface ProjectSummary {
  bpm: number; totalBars: number; tracks: { name: string; role: RoleId | null; clips: number; notes: number }[];
  sections: { label: string; bars: number; roles: RoleId[]; clips: number }[];
  tasks: { done: number; total: number }; stepsDone: number; stepsTotal: number;
}
export interface Milestone { id: string; name: string; at: number; summary: ProjectSummary }

export interface GuideState {
  level: Level;
  steps: Partial<Record<StepId, StepState>>;
  notes: GuideNote[];
  milestones: Milestone[];
  /** Coach suggestions you dismissed (by stable id). */
  dismissed: string[];
}
export const defaultGuide = (): GuideState => ({ level: "beginner", steps: {}, notes: [], milestones: [], dismissed: [] });

export type ReferenceRole = "primary" | "groove" | "mix" | "energy" | "other";
export const REFERENCE_ROLES: { id: ReferenceRole; label: string; hint: string }[] = [
  { id: "primary", label: "Arrangement", hint: "The structure you build from (Arrangement Builder default)" },
  { id: "energy", label: "Energy", hint: "Shapes how energy rises and falls across your sections" },
  { id: "groove", label: "Groove", hint: "The rhythm to study (open it in Rhythm & Groove)" },
  { id: "mix", label: "Mix", hint: "The balance to compare your mix against (Mix Comparison, a later phase)" },
  { id: "other", label: "Other", hint: "Kept for comparison only" },
];
/** A reference in this production's set: identity and display text only (the analysis lives in the document store). */
export interface ReferenceSetItem { docId: string; hash: string; ref: string; title: string; artist: string; role: ReferenceRole; addedAt: number }
export interface ReferenceSet { items: ReferenceSetItem[] }

export const MAX_NOTES = 200, MAX_MILESTONES = 30, MAX_SET = 8;
const str = (v: unknown, d = "", n = 400): string => typeof v === "string" ? v.slice(0, n) : d;
const num = (v: unknown, d = 0): number => typeof v === "number" && Number.isFinite(v) ? v : d;
const roles = new Set(["drums", "percussion", "bass", "chords", "lead", "vocal", "fx"]);
const stepIds: StepId[] = ["reference", "map", "skeleton", "drop", "arrangement", "mix", "finish"];

/** Validates a stored guide (project files can come from anywhere); anything unusable falls back to defaults. */
export function migrateGuide(raw: unknown): GuideState {
  if (!raw || typeof raw !== "object") return defaultGuide(); const r = raw as Record<string, unknown>;
  const level: Level = r.level === "intermediate" || r.level === "advanced" ? r.level : "beginner"; const steps: GuideState["steps"] = {};
  if (r.steps && typeof r.steps === "object") for (const id of stepIds) { const s = (r.steps as Record<string, unknown>)[id] as Record<string, unknown> | undefined; if (!s || typeof s !== "object") continue; const items: Record<string, boolean> = {}; if (s.items && typeof s.items === "object") for (const [k, v] of Object.entries(s.items as object).slice(0, 40)) if (v === true) items[k.slice(0, 40)] = true; steps[id] = { status: s.status === "done" || s.status === "skipped" ? s.status : "todo", items }; }
  const notes = (Array.isArray(r.notes) ? r.notes : []).filter((n): n is Record<string, unknown> => !!n && typeof n === "object" && typeof (n as GuideNote).text === "string").slice(0, MAX_NOTES).map((n): GuideNote => ({ id: str(n.id, `note_${Math.random().toString(36).slice(2, 8)}`, 40), text: str(n.text, "", 2000), section: typeof n.section === "string" ? n.section.slice(0, 80) : null, at: num(n.at, Date.now()) }));
  const milestones = (Array.isArray(r.milestones) ? r.milestones : []).filter((m): m is Record<string, unknown> => !!m && typeof m === "object" && !!(m as Milestone).summary && typeof (m as Milestone).summary === "object").slice(0, MAX_MILESTONES).map((m): Milestone => {
    const s = m.summary as Record<string, unknown>; const list = (v: unknown) => Array.isArray(v) ? v.filter((x) => !!x && typeof x === "object") as Record<string, unknown>[] : [];
    return { id: str(m.id, `ms_${Math.random().toString(36).slice(2, 8)}`, 40), name: str(m.name, "Milestone", 80), at: num(m.at, Date.now()), summary: {
      bpm: num(s.bpm, 120), totalBars: num(s.totalBars), tasks: { done: num((s.tasks as Record<string, unknown>)?.done), total: num((s.tasks as Record<string, unknown>)?.total) }, stepsDone: num(s.stepsDone), stepsTotal: num(s.stepsTotal),
      tracks: list(s.tracks).slice(0, 64).map((t) => ({ name: str(t.name, "", 80), role: roles.has(t.role as string) ? t.role as RoleId : null, clips: num(t.clips), notes: num(t.notes) })),
      sections: list(s.sections).slice(0, 100).map((t) => ({ label: str(t.label, "", 80), bars: num(t.bars), clips: num(t.clips), roles: (Array.isArray(t.roles) ? t.roles : []).filter((x): x is RoleId => roles.has(x as string)) })) } };
  });
  return { level, steps, notes, milestones, dismissed: (Array.isArray(r.dismissed) ? r.dismissed : []).filter((x): x is string => typeof x === "string").slice(0, 400) };
}

const roleOk = new Set(["primary", "groove", "mix", "energy", "other"]);
export function migrateReferenceSet(raw: unknown): ReferenceSet | undefined {
  if (!raw || typeof raw !== "object" || !Array.isArray((raw as ReferenceSet).items)) return undefined;
  const seen = new Set<string>(); const items: ReferenceSetItem[] = [];
  for (const i of (raw as ReferenceSet).items) { if (!i || typeof i !== "object" || typeof i.docId !== "string" || seen.has(i.docId)) continue; seen.add(i.docId); items.push({ docId: i.docId, hash: str(i.hash, "", 200), ref: str(i.ref, "", 1000), title: str(i.title, "Untitled", 200), artist: str(i.artist, "", 200), role: roleOk.has(i.role) ? i.role : "other", addedAt: num(i.addedAt, Date.now()) }); if (items.length >= MAX_SET) break; }
  return { items };
}
export type { SectionType };
