/**
 * Phase T7: several references at once. Works on the saved reference documents (sections, grid, analysis curves) — no
 * audio is read or combined. Gives a normalised arrangement comparison, per-reference metrics, and a composite
 * structural template built from what the references have in common (lengths, order, layer roles).
 */
import { planFromReference } from "../arrangement/plan";
import { SECTION_NOTES, SECTION_TASKS } from "../arrangement/plan";
import type { ArrangementPlan, PlanSection, RoleId } from "../arrangement/types";
import { SECTION_TYPES, makeTracerId, type ReferenceDoc, type SectionType } from "../types";
import type { ReferenceRole, ReferenceSet, ReferenceSetItem } from "../coach/types";

const median = (v: number[]): number => { if (!v.length) return 0; const s = [...v].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const mean = (v: number[]): number => v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0;

export interface RefMetrics {
  docId: string; title: string; bpm: number; totalBars: number; seconds: number; drops: number;
  intro: number | null; outro: number | null; build: number | null; breakdown: number | null; drop: number | null;
  /** Each section as a fraction of the track's length, for the normalised view. */
  sections: { name: string; type: SectionType; bars: number; from: number; to: number; energy: number }[];
  /** Energy resampled to `ENERGY_POINTS` points over the whole track (0–1), or null without a current analysis. */
  energy: number[] | null;
  analysed: boolean;
}
export const ENERGY_POINTS = 64;
const avg = (p: ArrangementPlan, t: SectionType): number | null => { const l = p.sections.filter((s) => s.type === t).map((s) => s.bars); return l.length ? Math.round(mean(l) * 10) / 10 : null; };

/** Per-reference numbers from a saved document. Uses confirmed sections (and suggestions only if asked). */
export function referenceMetrics(doc: ReferenceDoc, includeSuggested = true): RefMetrics {
  const plan = planFromReference(doc, { includeSuggested }); const total = plan.sections.reduce((n, s) => n + s.bars, 0); let at = 0;
  const sections = plan.sections.map((s) => { const from = total ? at / total : 0; at += s.bars; return { name: s.name, type: s.type, bars: s.bars, from, to: total ? at / total : 1, energy: s.energy }; });
  const a = doc.analysis; let energy: number[] | null = null;
  if (a && a.curves.rms.length > 8) {
    const rms = a.curves.rms; const sorted = [...rms].sort((x, y) => x - y); const lo = sorted[Math.floor(sorted.length * .1)], hi = sorted[Math.floor(sorted.length * .95)]; const span = Math.max(1e-6, hi - lo);
    energy = Array.from({ length: ENERGY_POINTS }, (_, i) => { const i0 = Math.floor(i / ENERGY_POINTS * rms.length), i1 = Math.max(i0 + 1, Math.floor((i + 1) / ENERGY_POINTS * rms.length)); let s = 0; for (let k = i0; k < i1; k++) s += rms[k]; return Math.max(0, Math.min(1, (s / (i1 - i0) - lo) / span)); });
  }
  const bpb = plan.beatsPerBar;
  return { docId: doc.id, title: doc.title, bpm: doc.grid.bpm, totalBars: total, seconds: doc.grid.bpm > 0 ? total * bpb * 60 / doc.grid.bpm : 0, drops: plan.sections.filter((s) => s.type === "drop").length,
    intro: avg(plan, "intro"), outro: avg(plan, "outro"), build: avg(plan, "build-up"), breakdown: avg(plan, "breakdown"), drop: avg(plan, "drop"), sections, energy, analysed: !!a };
}

/** Roles: one reference per role (primary / energy / groove / mix); "other" may repeat. Assigning a role moves it from the previous holder. */
export function setRole(set: ReferenceSet, docId: string, role: ReferenceRole): ReferenceSet {
  return { items: set.items.map((i): ReferenceSetItem => i.docId === docId ? { ...i, role } : role !== "other" && i.role === role ? { ...i, role: "other" } : i) };
}
export const withRole = (set: ReferenceSet | undefined, role: ReferenceRole): ReferenceSetItem | undefined => set?.items.find((i) => i.role === role);

/** The plan to build from when a set exists: the arrangement reference's structure, with the energy reference's shape applied. */
export function planFromSet(docs: Map<string, ReferenceDoc>, set: ReferenceSet, includeSuggested = true): ArrangementPlan | null {
  const primary = withRole(set, "primary") ?? set.items[0]; const doc = primary ? docs.get(primary.docId) : undefined; if (!doc) return null;
  const plan = planFromReference(doc, { includeSuggested }); const energyItem = withRole(set, "energy"); const eDoc = energyItem && energyItem.docId !== primary!.docId ? docs.get(energyItem.docId) : undefined;
  const curve = eDoc ? referenceMetrics(eDoc, includeSuggested).energy : null;
  if (curve && plan.sections.length) { const total = plan.sections.reduce((n, s) => n + s.bars, 0); let at = 0;
    plan.sections = plan.sections.map((s) => { const i0 = Math.floor(at / total * curve.length); at += s.bars; const i1 = Math.max(i0 + 1, Math.ceil(at / total * curve.length)); return { ...s, energy: Math.round(mean(curve.slice(i0, i1)) * 100) / 100 }; });
    plan.warnings.push(`Energy shaped by “${eDoc!.title}” (your energy reference).`); }
  return plan;
}

// ─── composite structural template ───
function editDistance(a: string[], b: string[]): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]); for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
const quant = (bars: number): number => bars >= 8 ? Math.max(8, Math.round(bars / 4) * 4) : Math.max(2, Math.round(bars / 2) * 2);

export interface CompositeReport { sequenceFrom: string; perType: { type: SectionType; lengths: { title: string; bars: number }[]; chosen: number }[]; notes: string[] }
/**
 * What the references have in common: the section order of the "most typical" reference (smallest total difference from
 * the others), each section's length the median of the matching sections, energy the mean, and layer roles those present
 * in at least half. Structure only — it never uses audio or musical material.
 */
export function compositePlan(items: { title: string; plan: ArrangementPlan }[]): { plan: ArrangementPlan; report: CompositeReport } | null {
  const usable = items.filter((i) => i.plan.sections.length); if (usable.length < 2) return null;
  const seqs = usable.map((u) => u.plan.sections.map((s) => s.type)); const score = seqs.map((s, i) => seqs.reduce((n, o, j) => n + (i === j ? 0 : editDistance(s, o)), 0)); const medoid = score.indexOf(Math.min(...score));
  const seen = new Map<SectionType, number>(); const counts = new Map<SectionType, number>(); for (const s of usable[medoid].plan.sections) counts.set(s.type, (counts.get(s.type) ?? 0) + 1);
  const perType = new Map<SectionType, CompositeReport["perType"][number]>(); const sections: PlanSection[] = [];
  for (const base of usable[medoid].plan.sections) {
    const k = seen.get(base.type) ?? 0; seen.set(base.type, k + 1);
    const matches = usable.flatMap((u) => { const same = u.plan.sections.filter((s) => s.type === base.type); const m = same[Math.min(k, same.length - 1)]; return m ? [{ title: u.title, s: m }] : []; });
    const bars = quant(median(matches.map((m) => m.s.bars))); const roleCount = new Map<RoleId, number>(); for (const m of matches) for (const r of m.s.roles) roleCount.set(r, (roleCount.get(r) ?? 0) + 1);
    const roles = [...roleCount.entries()].filter(([, n]) => n >= matches.length / 2).map(([r]) => r);
    const label = SECTION_TYPES.find((t) => t.id === base.type)?.label ?? base.type; const n = counts.get(base.type) ?? 1;
    const entry = perType.get(base.type) ?? { type: base.type, lengths: [], chosen: 0 }; entry.lengths.push(...matches.map((m) => ({ title: m.title, bars: m.s.bars }))); entry.chosen = bars; perType.set(base.type, entry);
    sections.push({ id: makeTracerId("plan"), type: base.type, name: n > 1 ? `${label} ${k + 1}` : label, bars, energy: Math.round(mean(matches.map((m) => m.s.energy)) * 100) / 100, roles, notes: [...SECTION_NOTES[base.type]], tasks: [...SECTION_TASKS[base.type]] });
  }
  const bpms = usable.map((u) => u.plan.bpm).filter((b) => b > 0); const notes: string[] = [];
  if (bpms.length && Math.max(...bpms) / Math.min(...bpms) > 1.1) notes.push("The references have different tempos. Lengths are counted in bars, so they still compare, but they last different times.");
  if (usable.length < items.length) notes.push(`${items.length - usable.length} reference${items.length - usable.length === 1 ? " has" : "s have"} no confirmed sections yet and ${items.length - usable.length === 1 ? "was" : "were"} left out.`);
  const plan: ArrangementPlan = { title: `Composite of ${usable.length} references`, genre: "", bpm: Math.round(median(bpms) * 100) / 100, beatsPerBar: usable[medoid].plan.beatsPerBar, sections, origin: { kind: "reference", id: "composite", title: `Composite of ${usable.length} references` }, warnings: notes };
  return { plan, report: { sequenceFrom: usable[medoid].title, perType: [...perType.values()], notes } };
}
