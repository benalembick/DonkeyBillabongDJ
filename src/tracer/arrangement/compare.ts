/**
 * Compares a reference plan with the production's own sections (its markers) — section lengths and which instrument
 * roles are playing — to highlight missing and additional layers. Roles on the production side are guessed from track
 * names and types, so this is a prompt to look, not a verdict.
 */
import type { ProductionProject, ProductionTrack } from "../../production/types";
import type { ArrangementPlan, PlanSection, RoleId } from "./types";

export function roleOfTrack(t: ProductionTrack): RoleId | null {
  const n = t.name.toLowerCase();
  if (t.stem) return ({ drums: "drums", bass: "bass", vocals: "vocal", instruments: "chords" } as const)[t.stem.part];
  if (t.vocal || /vocal|vox|acapella/.test(n)) return "vocal";
  if (/perc|hat|shaker|ride/.test(n)) return "percussion";
  if (/fx|riser|sweep|noise|impact|effect/.test(n)) return "fx";
  if (/bass|sub/.test(n)) return "bass";
  if (/chord|pad|keys|piano|stab|string/.test(n)) return "chords";
  if (/lead|melody|arp|pluck|hook/.test(n)) return "lead";
  if (t.instrument?.type === "drums") return "drums";
  if (t.instrument?.type === "synth") return "lead";
  return null;
}

export interface ProductionSection { label: string; start: number; end: number; bars: number; roles: RoleId[] }
/** A clip that holds something: audio, or a MIDI clip with at least one note (empty placeholder clips do not count). */
export const hasContent = (c: ProductionTrack["clips"][number]): boolean => !c.muted && (c.type === "audio" || c.notes.length > 0);
/** `contentOnly`: roles and clip presence ignore empty placeholder clips (what the coach uses). */
export function productionSections(project: ProductionProject, contentOnly = false): ProductionSection[] {
  const markers = [...project.markers].sort((a, b) => a.time - b.time); if (!markers.length) return [];
  const barSec = (project.timeSignature[0] || 4) * 60 / project.bpm; const last = Math.max(0, ...project.tracks.flatMap((t) => t.clips.map((c) => c.start + c.duration)));
  return markers.map((m, i) => {
    const end = markers[i + 1]?.time ?? Math.max(m.time + barSec, last); const roles = new Set<RoleId>();
    for (const t of project.tracks) { const r = roleOfTrack(t); if (r && !t.muted && t.clips.some((c) => (contentOnly ? hasContent(c) : !c.muted) && c.start < end - 1e-6 && c.start + c.duration > m.time + 1e-6)) roles.add(r); }
    return { label: m.label, start: m.time, end, bars: Math.round((end - m.time) / barSec * 100) / 100, roles: [...roles] };
  });
}

export interface CompareRow { ref: PlanSection; prod: ProductionSection | null; diffBars: number | null; missing: RoleId[]; extra: RoleId[] }
export function compareWithProduction(plan: ArrangementPlan, project: ProductionProject, contentOnly = false): CompareRow[] {
  const prod = productionSections(project, contentOnly); const same = prod.length === plan.sections.length; const used = new Set<number>();
  return plan.sections.map((s, i): CompareRow => {
    let j = same ? i : prod.findIndex((p, k) => !used.has(k) && p.label.toLowerCase() === s.name.toLowerCase()); if (j >= 0) used.add(j);
    const p = j >= 0 ? prod[j] : null;
    return { ref: s, prod: p, diffBars: p ? Math.round((p.bars - s.bars) * 100) / 100 : null, missing: p ? s.roles.filter((r) => !p.roles.includes(r)) : [], extra: p ? p.roles.filter((r) => !s.roles.includes(r)) : [] };
  });
}
