/**
 * Builds an arrangement plan (section types, lengths in bars, active roles, energy, generic notes) from the sections
 * the user kept on a reference, or from a saved template, and adapts it (target length, drops, intro / outro lengths).
 * Pure functions: no audio, no project access. Roles come from the T2/T3 activity measurements and are suggestions —
 * they describe frequency-region / stem activity, not recognised instruments.
 */
import type { ReferenceDoc, ReferenceSection, SectionType } from "../types";
import { makeTracerId, sectionLabel } from "../types";
import { barLength, hasGrid } from "../timing";
import { analysisStatus } from "../analysis/status";
import { bandLayers, sectionLayers, stemLayers, type LayerId } from "../analysis/layers";
import { noAdapt, type AdaptOptions, type ArrangementPlan, type ArrangementTemplate, type LengthPreset, type PlanSection, type RoleId } from "./types";

export const DEFAULT_ROLES: Record<SectionType, RoleId[]> = {
  intro: ["percussion", "chords"], groove: ["drums", "percussion", "bass"], verse: ["drums", "percussion", "bass", "vocal"], chorus: ["drums", "percussion", "bass", "chords", "lead", "vocal"],
  "pre-chorus": ["drums", "bass", "chords", "vocal", "fx"], breakdown: ["chords", "lead", "vocal"], "build-up": ["drums", "percussion", "chords", "fx"], drop: ["drums", "percussion", "bass", "chords", "lead"],
  "post-drop": ["drums", "percussion", "bass", "chords"], bridge: ["chords", "lead", "vocal"], transition: ["percussion", "fx"], "drum-fill": ["drums", "fx"], outro: ["drums", "percussion", "bass"], custom: ["drums", "bass"],
};
/** Generic, original teaching text — what this kind of section is usually for. Not taken from any recording. */
export const SECTION_NOTES: Record<SectionType, string[]> = {
  intro: ["An intro gives DJs and listeners a steady groove to settle into. Keep it simple: drums and one or two light elements.", "Plan how the first elements arrive — adding one new sound every 4 or 8 bars keeps it moving."],
  groove: ["A groove section establishes the rhythm and bass before the main material arrives.", "Make the kick and bass lock together before adding anything on top."],
  verse: ["Verses carry the story, usually with a lighter arrangement than the chorus so the vocal sits clearly."],
  chorus: ["The chorus is the main idea: fullest arrangement and the strongest hook.", "Make it clearly bigger than the verse — more layers, more low end, a stronger melody."],
  "pre-chorus": ["A pre-chorus raises tension towards the chorus: rising energy, filter or pitch movement, or a thinner low end."],
  breakdown: ["A breakdown removes the beat (often the kick and bass) so the next drop feels bigger.", "Let a pad, chord or vocal carry it. Space matters more than extra layers here."],
  "build-up": ["A build-up raises tension: a rising riser or noise sweep, snare roll that gets faster, more high-frequency energy.", "End it with a short moment of silence or a fill so the drop lands."],
  drop: ["The drop is the main payoff: full drums, bass and the lead idea together at the highest energy.", "Check the kick and bass do not fight each other — leave space for both."],
  "post-drop": ["A post-drop eases back slightly while keeping the groove going, so the track does not stay at maximum for too long."],
  bridge: ["A bridge changes the picture — a different chord movement or sound — before the track returns to its main idea."],
  transition: ["A transition links two sections: a fill, sweep, impact or a short drop-out of the beat."],
  "drum-fill": ["A short fill that marks a change. Keep it brief and make it lead into the first beat of the next section."],
  outro: ["The outro mirrors the intro: remove elements gradually and leave a steady groove so a DJ can mix out."],
  custom: ["Describe what this part is for before adding sounds to it."],
};
export const SECTION_TASKS: Record<SectionType, string[]> = {
  intro: ["Make a simple drum groove", "Choose the first sound that opens the track"], groove: ["Write the main bass pattern", "Check kick and bass lock together"], verse: ["Write the verse chords", "Leave room for the vocal"],
  chorus: ["Write the main hook", "Add layers so it is bigger than the verse"], "pre-chorus": ["Add rising tension (filter, riser or snare build)"], breakdown: ["Remove the kick and bass", "Add a pad or chord to carry the section"],
  "build-up": ["Add a riser or noise sweep", "Make a snare roll that speeds up", "Plan the moment before the drop"], drop: ["Bring in the kick, bass and lead together", "Check the low end is clear and the loudest section"], "post-drop": ["Keep the groove, thin out one layer"],
  bridge: ["Try a different chord movement"], transition: ["Add a fill or sweep into the next section"], "drum-fill": ["Write a one-bar fill"], outro: ["Remove elements gradually", "End on a steady groove for DJ mixing"], custom: ["Decide what this section should do"],
};

const isDropLike = (t: SectionType) => t === "drop" || t === "chorus";
const energyDefault: Record<SectionType, number> = { intro: .25, groove: .5, verse: .45, chorus: .85, "pre-chorus": .6, breakdown: .25, "build-up": .65, drop: 1, "post-drop": .75, bridge: .4, transition: .4, "drum-fill": .5, outro: .3, custom: .5 };

const pct = (v: number[], p: number): number => { if (!v.length) return 0; const s = [...v].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.floor(p * (s.length - 1))))]; };

export interface PlanOptions { includeSuggested: boolean }
/** Sections the user kept (own and confirmed), plus unreviewed suggestions when asked. Rejected sections are never used. */
export function usableSections(doc: ReferenceDoc, includeSuggested: boolean): ReferenceSection[] {
  return doc.sections.filter((s) => s.review === "confirmed" || (includeSuggested && s.review === "suggested")).sort((a, b) => a.start - b.start);
}

export function planFromReference(doc: ReferenceDoc, options: PlanOptions = { includeSuggested: false }): ArrangementPlan {
  const warnings: string[] = [];
  const base = { title: doc.title, genre: doc.genre, origin: { kind: "reference" as const, id: doc.id, title: doc.title } };
  if (!hasGrid(doc.grid)) return { ...base, bpm: 0, beatsPerBar: 4, sections: [], warnings: ["The reference has no beat grid, so section lengths cannot be counted in bars."] };
  const bar = barLength(doc.grid), bpb = doc.grid.beatsPerBar || 4;
  const list = usableSections(doc, options.includeSuggested);
  if (!list.length) warnings.push("No confirmed sections yet. Draw sections in Structure, or confirm the analysis suggestions, then come back. (Or tick “include unreviewed suggestions”.)");
  const a = doc.analysis && analysisStatus(doc.analysis, { bpm: doc.grid.bpm, firstBeat: doc.grid.firstBeat, beatsPerBar: bpb }).state === "current" ? doc.analysis : null;
  if (!a && list.length) warnings.push("No current analysis: energy and instrument roles use generic defaults for each section type. Analyse the reference for activity-based suggestions.");
  // energy per section from the loudness curve, scaled to the track's own quiet-to-loud range
  const rms = a?.curves.rms ?? []; const lo = pct(rms, .1), hi = pct(rms, .95);
  const energyOf = (s: ReferenceSection): number => {
    if (!a || hi - lo < 1e-6) return energyDefault[s.type];
    const i0 = Math.max(0, Math.floor((s.start - a.t0) / a.beat)), i1 = Math.max(i0 + 1, Math.ceil((s.end - a.t0) / a.beat)); let sum = 0, n = 0;
    for (let i = i0; i < Math.min(i1, rms.length); i++) { sum += rms[i]; n++; }
    return n ? Math.max(0, Math.min(1, ((sum / n) - lo) / (hi - lo))) : energyDefault[s.type];
  };
  let layerRows = new Map<string, Map<LayerId, number>>();
  if (a) {
    const layers = doc.layers && doc.layers.gridKey === a.gridKey ? doc.layers : null;
    const series = [...bandLayers(a), ...(layers ? stemLayers(layers) : [])];
    for (const r of sectionLayers(series, list, a.t0, a.beat * a.beatsPerBar)) layerRows.set(r.sectionId, new Map(r.rows.map((x) => [x.id, x.share])));
  }
  const sections = list.map((s): PlanSection => {
    const bars = Math.max(1, Math.round((s.end - s.start) / bar)); const energy = energyOf(s); const share = layerRows.get(s.id);
    const roles = share ? rolesFromShares(share, s.type, energy) : [...DEFAULT_ROLES[s.type]];
    return { id: makeTracerId("plan"), type: s.type, name: s.name || sectionLabel(s.type), bars, energy: Math.round(energy * 100) / 100, roles, notes: [...SECTION_NOTES[s.type]], tasks: [...SECTION_TASKS[s.type]], fromId: s.id };
  });
  if (list.some((s) => Math.abs((s.end - s.start) / bar - Math.round((s.end - s.start) / bar)) > .2)) warnings.push("Some sections do not end exactly on a bar line, so their lengths were rounded to whole bars. Check the beat grid.");
  return { ...base, bpm: doc.grid.bpm, beatsPerBar: bpb, sections, warnings };
}

/** Roles that are present in at least half of a section's bars. Suggestions from activity, not instrument recognition. */
export function rolesFromShares(share: Map<LayerId, number>, type: SectionType, energy: number): RoleId[] {
  const on = (...ids: LayerId[]) => ids.some((id) => (share.get(id) ?? 0) >= .5);
  const roles: RoleId[] = [];
  if (on("kick", "drums")) roles.push("drums");
  if (on("high")) roles.push("percussion");
  if (on("low", "bass")) roles.push("bass");
  const mid = on("mid", "instruments"); if (mid) roles.push("chords");
  if (mid && isDropLike(type) && energy >= .55) roles.push("lead");
  if (share.has("vocals") && on("vocals")) roles.push("vocal");
  if (type === "build-up" || type === "transition" || type === "drum-fill" || type === "pre-chorus") roles.push("fx");
  return roles.length ? roles : [...DEFAULT_ROLES[type]];
}

export function planFromTemplate(t: ArrangementTemplate, bpm?: number): ArrangementPlan {
  return {
    title: t.name, genre: t.genre, bpm: bpm ?? Math.round((t.bpmMin + t.bpmMax) / 2), beatsPerBar: t.timeSignature[0] || 4, origin: { kind: "template", id: t.id, title: t.name }, warnings: [],
    sections: t.sections.map((s): PlanSection => ({ id: makeTracerId("plan"), type: s.type, name: s.name, bars: s.bars, energy: s.energy, roles: [...s.roles], notes: s.notes.length ? [...s.notes] : [...SECTION_NOTES[s.type]], tasks: [...SECTION_TASKS[s.type]] })),
  };
}

export const totalBars = (p: ArrangementPlan): number => p.sections.reduce((n, s) => n + s.bars, 0);
export const planSeconds = (p: ArrangementPlan, bpm = p.bpm): number => bpm > 0 ? totalBars(p) * p.beatsPerBar * 60 / bpm : 0;
export const secondsToBars = (seconds: number, bpm: number, beatsPerBar: number): number => seconds * bpm / (60 * beatsPerBar);

interface PresetValues { seconds: number | null; intro: number | null; outro: number | null; drops: number | null }
const PRESETS: Record<LengthPreset, PresetValues> = {
  keep: { seconds: null, intro: null, outro: null, drops: null },
  radio: { seconds: 180, intro: 8, outro: 8, drops: null },
  extended: { seconds: 390, intro: 32, outro: 32, drops: null },
  short: { seconds: 90, intro: 4, outro: 4, drops: 1 },
};
const BREAK_RUN = new Set<SectionType>(["breakdown", "build-up", "pre-chorus", "bridge"]);
const clonePlan = (p: ArrangementPlan): ArrangementPlan => structuredClone(p);

/** The run of break / build sections that leads into the drop at `i`. */
const runBefore = (s: PlanSection[], i: number): number => { let j = i; while (j - 1 > 0 && BREAK_RUN.has(s[j - 1].type)) j--; return j; };

/** Adds or removes whole "break → build → drop" blocks so the plan has `n` drops. */
export function setDropCount(sections: PlanSection[], n: number): { sections: PlanSection[]; note: string | null } {
  let s = sections.map((x) => ({ ...x })); const idx = () => s.flatMap((x, i) => x.type === "drop" ? [i] : []);
  if (!idx().length) return { sections: s, note: "This plan has no drop sections to add or remove." };
  n = Math.max(1, Math.min(8, Math.round(n)));
  while (idx().length > n) { const d = idx().at(-1)!; const from = runBefore(s, d); s = [...s.slice(0, from), ...s.slice(d + 1)]; }
  while (idx().length < n) {
    const d = idx().at(-1)!; const from = runBefore(s, d); const block = s.slice(from, d + 1).map((x) => ({ ...x, id: makeTracerId("plan"), name: `${x.name} (copy)` }));
    let at = d + 1; while (at < s.length && s[at].type === "post-drop") at++;
    s = [...s.slice(0, at), ...block, ...s.slice(at)];
  }
  return { sections: s, note: null };
}

/** Scales the adjustable sections towards `targetBars` in whole 2/4-bar steps, then trims the remainder one step at a time. */
function fitBars(sections: PlanSection[], targetBars: number, locked: Set<string>): void {
  const free = sections.filter((s) => !locked.has(s.id)); if (!free.length) return;
  const fixed = sections.filter((s) => locked.has(s.id)).reduce((n, s) => n + s.bars, 0); const freeBars = free.reduce((n, s) => n + s.bars, 0);
  const f = Math.max(.1, (targetBars - fixed) / Math.max(1, freeBars));
  for (const s of free) s.bars = Math.max(s.bars <= 2 ? s.bars : 4, Math.round(s.bars * f / 4) * 4 || 4);
  const total = () => sections.reduce((n, s) => n + s.bars, 0);
  for (let guard = 0; guard < 400; guard++) {
    const diff = targetBars - total(); if (Math.abs(diff) < 2) break;
    const step = Math.abs(diff) >= 4 ? 4 : 2; const sorted = [...free].sort((a, b) => diff > 0 ? a.bars / (a.energy + .3) - b.bars / (b.energy + .3) : b.bars - a.bars);
    const pick = diff > 0 ? sorted[0] : sorted.find((s) => s.bars - step >= 2); if (!pick) break;
    pick.bars += diff > 0 ? step : -step;
  }
}

export interface AdaptResult { plan: ArrangementPlan; bpm: number; notes: string[] }
/** Applies the user's changes (preset, target length, drops, section lengths) to a copy of the plan. */
export function adaptPlan(source: ArrangementPlan, options: AdaptOptions = noAdapt()): AdaptResult {
  const plan = clonePlan(source); const notes: string[] = []; const preset = PRESETS[options.preset];
  const bpm = options.bpm && options.bpm > 0 ? options.bpm : plan.bpm;
  const drops = options.drops ?? preset.drops;
  if (drops !== null) { const r = setDropCount(plan.sections, drops); plan.sections = r.sections; if (r.note) notes.push(r.note); }
  const lengths: [SectionType[], number | null][] = [[["intro"], options.introBars ?? preset.intro], [["outro"], options.outroBars ?? preset.outro], [["breakdown"], options.breakdownBars], [["build-up"], options.buildBars], [["drop"], options.dropBars]];
  const locked = new Set<string>();
  for (const [types, bars] of lengths) if (bars !== null && bars >= 1) for (const s of plan.sections) if (types.includes(s.type)) { s.bars = Math.round(bars); locked.add(s.id); }
  const seconds = options.targetSeconds ?? preset.seconds;
  if (seconds && bpm > 0) {
    const target = Math.round(secondsToBars(seconds, bpm, plan.beatsPerBar)); fitBars(plan.sections, target, locked);
    const got = planSeconds(plan, bpm); if (Math.abs(got - seconds) > seconds * .06) notes.push(`Could only reach ${Math.floor(got / 60)}:${String(Math.round(got % 60)).padStart(2, "0")} with the section lengths you fixed.`);
  }
  plan.bpm = bpm; plan.warnings = [...plan.warnings, ...notes.filter((n) => /no drop/.test(n))];
  return { plan, bpm, notes };
}
