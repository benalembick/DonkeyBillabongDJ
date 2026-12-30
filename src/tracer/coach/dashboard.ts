/**
 * Production completion dashboard and milestone snapshots. Progress is what YOU ticked, shown next to what the app can
 * see in the project ("has clips"). Neither says anything about how good the music is.
 */
import { hasContent, productionSections, roleOfTrack } from "../arrangement/compare";
import type { MidiClip, ProductionProject } from "../../production/types";
import type { RoleId } from "../arrangement/types";
import { roleInfo } from "../arrangement/types";
import { GUIDE_STEPS, overallProgress, stepProgress } from "./workflow";
import type { GuideState, Milestone, ProjectSummary } from "./types";

const hasClips = (project: ProductionProject, start: number, end: number) => project.tracks.some((t) => t.clips.some((c) => hasContent(c) && c.start < end - 1e-6 && c.start + c.duration > start + 1e-6));

export interface DashboardSection { name: string; tasksDone: number; tasksTotal: number; hasClips: boolean }
export interface Dashboard {
  steps: { id: string; title: string; done: number; total: number; status: string }[];
  overall: ReturnType<typeof overallProgress>;
  tasks: { done: number; total: number };
  sections: DashboardSection[];
  /** Planned roles (from your arrangement plan) and whether a track of that role has any clip. */
  instruments: { role: RoleId; label: string; planned: boolean; hasClips: boolean }[];
  mix: { done: number; total: number };
  outstanding: string[];
}

export function dashboard(project: ProductionProject, guide: GuideState): Dashboard {
  const plan = project.plan; const sections = productionSections(project);
  const secs = (plan?.sections ?? []).map((s): DashboardSection => { const marker = project.markers.find((m) => m.id === s.markerId); const sec = sections.find((x) => marker && Math.abs(x.start - marker.time) < .002);
    return { name: s.name, tasksDone: s.tasks.filter((t) => t.done).length, tasksTotal: s.tasks.length, hasClips: sec ? hasClips(project, sec.start, sec.end) : false }; });
  const allTasks = (plan?.sections ?? []).flatMap((s) => s.tasks);
  const plannedRoles = new Set<RoleId>(); for (const t of project.tracks) { const r = roleOfTrack(t); if (r && (plan || t.clips.length)) plannedRoles.add(r); }
  const instruments = [...plannedRoles].map((role) => ({ role, label: roleInfo(role).label, planned: true, hasClips: project.tracks.some((t) => roleOfTrack(t) === role && t.clips.some(hasContent)) }));
  const mixStep = GUIDE_STEPS.find((s) => s.id === "mix")!; const mp = stepProgress(guide, mixStep);
  const outstanding: string[] = []; for (const s of plan?.sections ?? []) for (const t of s.tasks) if (!t.done && outstanding.length < 12) outstanding.push(`${s.name}: ${t.text}`);
  return { steps: GUIDE_STEPS.map((s) => { const p = stepProgress(guide, s); return { id: s.id, title: s.title, done: p.done, total: p.total, status: p.status }; }), overall: overallProgress(guide), tasks: { done: allTasks.filter((t) => t.done).length, total: allTasks.length }, sections: secs, instruments, mix: { done: mp.done, total: mp.total }, outstanding };
}

/** A small, comparable record of the project (structure counts only). */
export function summarise(project: ProductionProject, guide: GuideState): ProjectSummary {
  const secs = productionSections(project); const tasks = (project.plan?.sections ?? []).flatMap((s) => s.tasks); const o = overallProgress(guide);
  return {
    bpm: project.bpm, totalBars: Math.round(secs.reduce((n, s) => n + s.bars, 0) * 100) / 100, tasks: { done: tasks.filter((t) => t.done).length, total: tasks.length }, stepsDone: o.steps, stepsTotal: o.stepsTotal,
    tracks: project.tracks.map((t) => ({ name: t.name, role: roleOfTrack(t), clips: t.clips.length, notes: t.clips.reduce((n, c) => n + (c.type === "midi" ? (c as MidiClip).notes.length : 0), 0) })),
    sections: secs.map((s) => ({ label: s.label, bars: Math.round(s.bars * 100) / 100, roles: s.roles, clips: project.tracks.reduce((n, t) => n + t.clips.filter((c) => !c.muted && c.start < s.end - 1e-6 && c.start + c.duration > s.start + 1e-6).length, 0) })),
  };
}

export interface MilestoneDiffRow { what: string; before: string; after: string; change: "added" | "removed" | "changed" | "same" }
/** Differences between a saved milestone and a later summary (or another milestone). */
export function compareSummaries(a: ProjectSummary, b: ProjectSummary): MilestoneDiffRow[] {
  const rows: MilestoneDiffRow[] = []; const row = (what: string, before: string, after: string) => rows.push({ what, before, after, change: before === after ? "same" : before === "—" ? "added" : after === "—" ? "removed" : "changed" });
  row("Tempo", `${a.bpm} BPM`, `${b.bpm} BPM`); row("Length", `${a.totalBars} bars`, `${b.totalBars} bars`); row("Tracks", String(a.tracks.length), String(b.tracks.length));
  row("Clips", String(a.tracks.reduce((n, t) => n + t.clips, 0)), String(b.tracks.reduce((n, t) => n + t.clips, 0))); row("Notes", String(a.tracks.reduce((n, t) => n + t.notes, 0)), String(b.tracks.reduce((n, t) => n + t.notes, 0)));
  row("Tasks done", `${a.tasks.done}/${a.tasks.total}`, `${b.tasks.done}/${b.tasks.total}`); row("Guide steps done", `${a.stepsDone}/${a.stepsTotal}`, `${b.stepsDone}/${b.stepsTotal}`);
  const labels = [...new Set([...a.sections.map((s) => s.label), ...b.sections.map((s) => s.label)])];
  for (const l of labels) { const x = a.sections.find((s) => s.label === l), y = b.sections.find((s) => s.label === l); const f = (s: typeof x) => s ? `${s.bars} bars · ${s.clips} clips · ${s.roles.map((r) => roleInfo(r).label.split(" ")[0]).join("+") || "empty"}` : "—"; row(`Section ${l}`, f(x), f(y)); }
  const names = [...new Set([...a.tracks.map((t) => t.name), ...b.tracks.map((t) => t.name)])];
  for (const n of names) { const x = a.tracks.find((t) => t.name === n), y = b.tracks.find((t) => t.name === n); const f = (t: typeof x) => t ? `${t.clips} clips, ${t.notes} notes` : "—"; row(`Track ${n}`, f(x), f(y)); }
  return rows;
}
export const milestoneLabel = (m: Milestone): string => `${m.name} · ${new Date(m.at).toLocaleString()}`;
