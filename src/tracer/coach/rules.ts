/**
 * The Production Coach's rule engine: deterministic checks that compare your production with the reference's confirmed
 * structure. Every suggestion shows the evidence it is based on, is educational ("try…", "check…"), and never changes
 * your project. Measured-audio rules (loudness, low-end balance at matched loudness) need the mix comparison and are
 * not part of this phase.
 */
import type { MidiClip, ProductionProject } from "../../production/types";
import { roleInfo, type ArrangementPlan, type RoleId } from "../arrangement/types";
import { compareWithProduction, hasContent, productionSections, type CompareRow, type ProductionSection } from "../arrangement/compare";
import type { ReferenceDoc, SectionType } from "../types";
import { atLeast, type Level } from "./types";

export type SuggestionKind = "idea" | "check" | "tip";
export interface Suggestion { id: string; rule: string; kind: SuggestionKind; title: string; text: string; evidence: string; /** Name of the section this is about (matches a production marker), or null. */ section: string | null; terms: string[]; min: Level }
export interface CoachContext { level: Level; doc: ReferenceDoc | null; /** The reference's plan with suggestions included (roles and energy per section). */ plan: ArrangementPlan | null; project: ProductionProject }

const names = (roles: RoleId[]) => roles.map((r) => roleInfo(r).label).join(", ") || "nothing";
const pick = (level: Level, b: string, i: string, a: string) => level === "beginner" ? b : level === "intermediate" ? i : a;
export const typeOfLabel = (label: string): SectionType | null => {
  const l = label.toLowerCase();
  if (/break/.test(l)) return "breakdown"; if (/build|rise|riser/.test(l)) return "build-up"; if (/drop/.test(l)) return "drop"; if (/intro/.test(l)) return "intro"; if (/outro|end/.test(l)) return "outro";
  if (/pre.?chorus/.test(l)) return "pre-chorus"; if (/chorus/.test(l)) return "chorus"; if (/verse/.test(l)) return "verse"; if (/bridge/.test(l)) return "bridge"; if (/groove/.test(l)) return "groove"; return null;
};

/** What a section holds, as a comparable string: notes relative to the section start per track (MIDI) or the source and offset (audio). */
export function sectionSignature(project: ProductionProject, s: ProductionSection): { sig: string; notes: number } {
  const bps = project.bpm / 60; const parts: string[] = []; let notes = 0;
  for (const t of project.tracks) {
    const items: string[] = [];
    for (const c of t.clips) {
      if (c.muted || c.start >= s.end - 1e-6 || c.start + c.duration <= s.start + 1e-6) continue;
      if (c.type === "midi") { const base = (c.start - s.start) * bps; for (const n of (c as MidiClip).notes) { items.push(`${Math.round((base + n.start) * 16)}:${n.pitch}:${Math.round(n.duration * 16)}:${Math.round(n.velocity / 8)}`); notes++; } }
      else items.push(`a:${c.ref}:${Math.round((c.start - s.start) * 100)}:${Math.round(c.offset * 100)}`);
    }
    if (items.length) parts.push(`${t.name.toLowerCase()}=${items.sort().join(",")}`);
  }
  return { sig: parts.sort().join("|"), notes };
}
const clipsIn = (project: ProductionProject, s: ProductionSection) => project.tracks.reduce((n, t) => n + t.clips.filter((c) => hasContent(c) && c.start < s.end - 1e-6 && c.start + c.duration > s.start + 1e-6).length, 0);

/** Last-third minus first-third loudness (dB) over a reference section: positive = it rises. Null without a current analysis. */
function rise(doc: ReferenceDoc, start: number, end: number): number | null {
  const a = doc.analysis; if (!a) return null; const i0 = Math.max(0, Math.floor((start - a.t0) / a.beat)), i1 = Math.min(a.curves.rms.length, Math.ceil((end - a.t0) / a.beat)); if (i1 - i0 < 6) return null;
  const third = Math.floor((i1 - i0) / 3); const mean = (x: number, y: number) => { let s = 0; for (let i = x; i < y; i++) s += a.curves.rms[i]; return s / Math.max(1, y - x); };
  return mean(i1 - third, i1) - mean(i0, i0 + third);
}

export function coachSuggestions(ctx: CoachContext): Suggestion[] {
  const { level, doc, plan, project } = ctx; const out: Suggestion[] = []; const add = (s: Suggestion) => { if (atLeast(level, s.min)) out.push(s); };
  const prod = productionSections(project, true); const rows: CompareRow[] = plan?.sections.length ? compareWithProduction(plan, project, true) : [];
  const pb = project.bpm;

  // — the project on its own —
  for (const s of prod) if (clipsIn(project, s) === 0 && prod.length > 1) add({ id: `empty:${s.label}`, rule: "empty-section", kind: "check", min: "beginner", section: s.label, terms: [],
    title: `“${s.label}” has nothing in it yet`, evidence: `${Math.round(s.bars * 10) / 10} bars with no notes or audio (empty placeholder clips do not count)`,
    text: pick(level, "Nothing plays in this section yet. Start with the drums, then add the bass.", "This section is empty. Fill in the drums and bass first, then build the other layers.", "No audio or MIDI notes in this section.") });
  if (!project.key && atLeast(level, "beginner") && project.tracks.some((t) => t.instrument?.type === "synth")) add({ id: "key-unset", rule: "key", kind: "tip", min: "beginner", section: null, terms: ["hook"], title: "Set the project key", evidence: "No key is set for this project",
    text: pick(level, "Choose a key before writing your bass and hook so they sound good together. You can find the reference's key in the Overview.", "Setting the project key keeps the bass, chords and hook in the same scale.", "Project key is unset; set it before writing harmonic parts.") });
  const sigs = prod.map((s) => ({ s, ...sectionSignature(project, s) }));
  const drops = sigs.filter((x) => (typeOfLabel(x.s.label) ?? rows.find((r) => r.prod?.label === x.s.label)?.ref.type) === "drop" && x.notes >= 4);
  for (let i = 1; i < drops.length; i++) for (let j = 0; j < i; j++) if (drops[i].sig === drops[j].sig && drops[i].s.bars === drops[j].s.bars) { add({ id: `identical:${drops[j].s.label}:${drops[i].s.label}`, rule: "identical-drops", kind: "idea", min: "beginner", section: drops[i].s.label, terms: ["variation"],
    title: `“${drops[i].s.label}” is identical to “${drops[j].s.label}”`, evidence: `Same ${drops[i].notes} notes in the same places on every track`,
    text: pick(level, "Your two drops are exactly the same. Change one or two things in the second — a new percussion layer, a different bass pattern or an extra sound — so it feels fresh.", "The second drop repeats the first note for note. Add a new original percussion or melodic variation, or move the bass.", "Identical content in repeated drops; introduce an original variation (percussion, bass rhythm, lead).") }); break; }

  // — against the reference —
  if (doc && doc.grid.bpm > 0 && Math.abs(doc.grid.bpm - pb) / pb > .02) add({ id: "tempo", rule: "tempo", kind: "tip", min: "intermediate", section: null, terms: [], title: "Your tempo differs from the reference", evidence: `Reference ${Math.round(doc.grid.bpm * 10) / 10} BPM · project ${pb} BPM`,
    text: "Bar lengths still compare fine, but sections will last a different time. Match the tempo from the Overview if you want to compare by ear." });
  for (const r of rows) {
    const p = r.prod; if (!p) continue; const empty = clipsIn(project, p) === 0; const ref = r.ref;
    if (!empty && r.missing.length) {
      const key = r.missing.filter((m) => level === "beginner" ? m !== "fx" && m !== "percussion" : true); if (key.length) add({ id: `missing:${p.label}:${key.join("+")}`, rule: "missing-roles", kind: "idea", min: level === "beginner" && key.length ? "beginner" : "intermediate", section: p.label, terms: ["layer"],
        title: `“${p.label}”: the reference also has ${names(key)}`, evidence: `Reference: ${names(ref.roles)} · yours: ${names(p.roles)}`,
        text: pick(level, `In this section the reference has ${names(key)} playing. Try adding your own ${names(key).toLowerCase()} part here, in your own style.`, `The reference layers ${names(key)} here. Consider adding an original ${names(key).toLowerCase()} part or variation.`, `Reference active roles include ${names(key)}; absent in your section.`) });
    }
    if (ref.type === "breakdown" && p.roles.some((x) => x === "drums" || x === "bass") && !ref.roles.some((x) => x === "drums" || x === "bass")) add({ id: `breakdown-low:${p.label}`, rule: "breakdown-low", kind: "check", min: "beginner", section: p.label, terms: ["breakdown", "drop"],
      title: `“${p.label}” keeps the drums or bass the reference removes`, evidence: `Reference ${ref.name}: ${names(ref.roles)} · yours: ${names(p.roles)}`,
      text: pick(level, "In a breakdown the beat and bass usually stop, so the drop feels bigger when they come back. Try muting the kick and bass here.", "Your breakdown keeps drums or bass that the reference drops out. Reduce the kick and bass so the drop has more impact.", "Breakdown retains low-end roles absent in the reference's breakdown; remove or thin them to restore drop contrast.") });
    if (ref.type === "build-up" && !empty && !p.roles.includes("fx")) { const r2 = doc ? rise(doc, doc.sections.find((s) => s.id === ref.fromId)?.start ?? 0, doc.sections.find((s) => s.id === ref.fromId)?.end ?? 0) : null;
      add({ id: `build-fx:${p.label}`, rule: "build-tension", kind: "idea", min: "beginner", section: p.label, terms: ["build-up", "riser"],
        title: `“${p.label}” could build more tension`, evidence: r2 !== null ? `The reference rises about ${r2.toFixed(1)} dB over its build-up; yours has no FX or riser layer` : "The reference marks this as a build-up; yours has no FX or riser layer",
        text: pick(level, "A build-up should get more exciting as it goes. Try a riser (a rising sound) and a snare roll that gets faster.", "The reference raises energy before the drop. Consider a riser, increasing snare-roll density or an opening filter.", "Add tension automation: riser, snare roll density ramp, filter or pitch sweep, then a gap before the drop.") }); }
    if (!empty && r.diffBars !== null && Math.abs(r.diffBars) >= 4 && Math.abs(r.diffBars) / Math.max(1, ref.bars) >= .25) add({ id: `length:${p.label}`, rule: "length", kind: "tip", min: "intermediate", section: p.label, terms: ["phrase"],
      title: `“${p.label}” is ${r.diffBars > 0 ? "longer" : "shorter"} than the reference's`, evidence: `${Math.round(p.bars * 10) / 10} bars vs ${ref.bars} in the reference`,
      text: "Not a rule — your song can be different. Just check the length is deliberate and the section does not outstay its idea." });
    if (!empty && Math.abs(p.bars - Math.round(p.bars)) < .05 && Math.round(p.bars) % 4 !== 0 && p.bars > 4) add({ id: `phrase:${p.label}`, rule: "phrase", kind: "tip", min: "intermediate", section: p.label, terms: ["phrase"], title: `“${p.label}” is ${Math.round(p.bars)} bars`, evidence: "Not a multiple of 4 bars",
      text: "Dance sections usually run in 4-, 8- or 16-bar phrases. If the odd length is not deliberate, trim or extend to the next phrase boundary." });
  }
  // energy: the main drop should hold more layers than what leads into it
  for (let i = 1; i < rows.length; i++) { const cur = rows[i], prev = rows[i - 1]; if (cur.ref.type !== "drop" || !cur.prod || !prev.prod || clipsIn(project, cur.prod) === 0 || clipsIn(project, prev.prod) === 0) continue;
    if (cur.prod.roles.length <= prev.prod.roles.length && cur.ref.roles.length > prev.ref.roles.length) add({ id: `drop-energy:${cur.prod.label}`, rule: "drop-energy", kind: "idea", min: "intermediate", section: cur.prod.label, terms: ["energy", "layer", "drop"],
      title: `“${cur.prod.label}” does not add layers over “${prev.prod.label}”`, evidence: `Yours ${prev.prod.roles.length} → ${cur.prod.roles.length} layers · reference ${prev.ref.roles.length} → ${cur.ref.roles.length}`,
      text: pick(level, "The drop should feel bigger than what comes before it. Try bringing in the bass or the lead at the drop.", "The reference adds layers at the drop but yours does not. Bring in more layers, or take some out earlier so the drop opens up.", "Layer count does not increase into the drop, unlike the reference; adjust enter/leave points.") }); }
  // a build-up the reference has but you do not
  if (plan?.sections.some((s) => s.type === "build-up") && prod.length > 2 && !prod.some((s) => typeOfLabel(s.label) === "build-up" || /rise|build/i.test(s.label))) add({ id: "no-build", rule: "missing-section", kind: "idea", min: "beginner", section: null, terms: ["build-up"], title: "Your arrangement has no build-up section", evidence: "The reference has a build-up before its drop",
    text: pick(level, "The reference builds up before the drop. Try a short build-up section of 4 to 8 bars before yours.", "Consider a build-up section before the drop to create anticipation.", "No build-up section marker found; the reference has one.") });
  const order: Record<SuggestionKind, number> = { check: 0, idea: 1, tip: 2 }; return out.sort((a, b) => order[a.kind] - order[b.kind]);
}

/** The production section the playhead is in. */
export const sectionAtTime = (project: ProductionProject, t: number): ProductionSection | null => productionSections(project).find((s) => t >= s.start && t < s.end) ?? null;
