/**
 * Reusable arrangement templates: structure and teaching text only. A template never holds reference audio. The
 * built-in starters are original, generic examples (editable copies, not rules for a genre).
 */
import { SECTION_TYPES, makeTracerId, type SectionType } from "../types";
import { DEFAULT_ROLES, SECTION_NOTES } from "./plan";
import { ROLES, type ArrangementPlan, type ArrangementTemplate, type RoleId, type TemplateSection } from "./types";

export const TEMPLATE_SCHEMA = 1;
export const templateId = (): string => `tracertpl_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

const num = (v: unknown, d: number): number => typeof v === "number" && Number.isFinite(v) ? v : d;
const str = (v: unknown, d = ""): string => typeof v === "string" ? v : d;
const strs = (v: unknown): string[] => Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 50) : [];
const types = new Set<string>(SECTION_TYPES.map((t) => t.id)); const roleIds = new Set<string>(ROLES.map((r) => r.id));

/** Validates stored or imported data. Throws for unusable data; clamps everything else. */
export function migrateTemplate(raw: unknown): ArrangementTemplate {
  if (!raw || typeof raw !== "object") throw new Error("Not an arrangement template");
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || !/^tracertpl_[a-z0-9_]+$/.test(r.id)) throw new Error("Arrangement template has no valid id");
  if (typeof r.schemaVersion === "number" && r.schemaVersion > TEMPLATE_SCHEMA) throw new Error("This template was saved by a newer version of the app");
  const list = Array.isArray(r.sections) ? r.sections : [];
  const sections = list.filter((s): s is Record<string, unknown> => !!s && typeof s === "object").map((s): TemplateSection => {
    const type = types.has(s.type as string) ? s.type as SectionType : "custom";
    return { type, name: str(s.name, type).slice(0, 60), bars: Math.max(1, Math.min(256, Math.round(num(s.bars, 8)))), energy: Math.max(0, Math.min(1, num(s.energy, .5))), roles: Array.isArray(s.roles) ? s.roles.filter((x): x is RoleId => roleIds.has(x as string)) : [...DEFAULT_ROLES[type]], notes: strs(s.notes) };
  }).slice(0, 200);
  if (!sections.length) throw new Error("This template has no sections");
  const ts = Array.isArray(r.timeSignature) ? r.timeSignature : [4, 4]; const p = r.provenance as Record<string, unknown> | null;
  const bpmMin = Math.max(40, Math.min(240, num(r.bpmMin, 120))), bpmMax = Math.max(bpmMin, Math.min(240, num(r.bpmMax, bpmMin)));
  return {
    schemaVersion: TEMPLATE_SCHEMA, id: r.id, name: str(r.name, "Untitled template").slice(0, 80), genre: str(r.genre).slice(0, 40), subgenre: str(r.subgenre).slice(0, 40), bpmMin, bpmMax,
    timeSignature: [Math.max(1, Math.min(12, Math.round(num(ts[0], 4)))), Math.max(1, Math.min(16, Math.round(num(ts[1], 4))))], sections, notes: strs(r.notes), tags: strs(r.tags).slice(0, 20),
    favourite: r.favourite === true, archived: r.archived === true, provenance: p && typeof p === "object" && typeof p.title === "string" ? { title: str(p.title).slice(0, 120), artist: str(p.artist).slice(0, 120) } : null,
    version: Math.max(1, Math.round(num(r.version, 1))), createdAt: num(r.createdAt, Date.now()), updatedAt: num(r.updatedAt, Date.now()),
  };
}

export interface TemplateMeta { name: string; genre?: string; subgenre?: string; tags?: string[]; notes?: string[]; includeProvenance?: boolean; provenance?: { title: string; artist: string } }
/** A template from a plan: structure, lengths, roles and energy. Reference audio is never involved. */
export function templateFromPlan(plan: ArrangementPlan, meta: TemplateMeta): ArrangementTemplate {
  const now = Date.now(); const bpm = plan.bpm > 0 ? plan.bpm : 120;
  return {
    schemaVersion: TEMPLATE_SCHEMA, id: templateId(), name: meta.name.trim() || plan.title || "Untitled template", genre: meta.genre ?? plan.genre ?? "", subgenre: meta.subgenre ?? "", bpmMin: Math.max(40, Math.round(bpm - 4)), bpmMax: Math.min(240, Math.round(bpm + 4)),
    timeSignature: [plan.beatsPerBar || 4, 4], sections: plan.sections.map((s) => ({ type: s.type, name: s.name, bars: s.bars, energy: s.energy, roles: [...s.roles], notes: [...s.notes] })),
    notes: meta.notes ?? [], tags: meta.tags ?? [], favourite: false, archived: false, provenance: meta.includeProvenance && meta.provenance ? meta.provenance : null, version: 1, createdAt: now, updatedAt: now,
  };
}

export const duplicateTemplate = (t: ArrangementTemplate): ArrangementTemplate => { const now = Date.now(); return { ...structuredClone(t), id: templateId(), name: `${t.name} (copy)`, builtin: undefined, favourite: false, archived: false, version: 1, createdAt: now, updatedAt: now }; };

export const EXPORT_FORMAT = "DonkeyBillabongDJ Arrangement Template";
export function exportTemplate(t: ArrangementTemplate): string { const { builtin: _b, ...rest } = t; void _b; return JSON.stringify({ format: EXPORT_FORMAT, version: 1, template: rest }, null, 2); }
/** Reads an exported template. It always gets a new id so an import can never overwrite one of your own. */
export function importTemplate(json: string): ArrangementTemplate {
  let raw: unknown; try { raw = JSON.parse(json); } catch { throw new Error("That file is not valid JSON"); }
  const r = raw as { format?: unknown; template?: unknown };
  if (!r || r.format !== EXPORT_FORMAT || !r.template) throw new Error("That file is not a DonkeyBillabongDJ arrangement template");
  const t = migrateTemplate({ ...(r.template as object), id: templateId() }); const now = Date.now();
  return { ...t, favourite: false, archived: false, createdAt: now, updatedAt: now };
}

/** Several templates in one file (for sharing a set). */
export function exportTemplates(list: ArrangementTemplate[]): string { return JSON.stringify({ format: EXPORT_FORMAT, version: 1, templates: list.map(({ builtin: _b, ...rest }) => { void _b; return rest; }) }, null, 2); }
/** Reads a single exported template or a bundle; every template gets a new id. Unusable entries are skipped and reported. */
export function importTemplates(json: string): { templates: ArrangementTemplate[]; skipped: number } {
  let raw: unknown; try { raw = JSON.parse(json); } catch { throw new Error("That file is not valid JSON"); }
  const r = raw as { format?: unknown; template?: unknown; templates?: unknown };
  if (!r || r.format !== EXPORT_FORMAT) throw new Error("That file is not a DonkeyBillabongDJ arrangement template");
  const list = Array.isArray(r.templates) ? r.templates : r.template ? [r.template] : []; const templates: ArrangementTemplate[] = []; let skipped = 0; const now = Date.now();
  for (const t of list.slice(0, 100)) { try { templates.push({ ...migrateTemplate({ ...(t as object), id: templateId() }), favourite: false, archived: false, createdAt: now, updatedAt: now }); } catch { skipped++; } }
  if (!templates.length) throw new Error("That file has no usable templates");
  return { templates, skipped };
}

export function searchTemplates(list: ArrangementTemplate[], q: string, filter: { favourites?: boolean; archived?: boolean; genre?: string } = {}): ArrangementTemplate[] {
  const text = q.trim().toLowerCase();
  return list.filter((t) => !!t.archived === !!filter.archived && (!filter.favourites || t.favourite) && (!filter.genre || t.genre === filter.genre) && (!text || [t.name, t.genre, t.subgenre, ...t.tags].some((x) => x.toLowerCase().includes(text))));
}

// ─── original starter templates ───
const S = (type: SectionType, bars: number, energy: number, name?: string, roles?: RoleId[]): TemplateSection => ({ type, name: name ?? (SECTION_TYPES.find((t) => t.id === type)?.label ?? type), bars, energy, roles: roles ?? [...DEFAULT_ROLES[type]], notes: [...SECTION_NOTES[type]] });
const starter = (id: string, name: string, genre: string, subgenre: string, bpmMin: number, bpmMax: number, sections: TemplateSection[], notes: string[]): ArrangementTemplate => ({
  schemaVersion: 1, id: `tracertpl_starter_${id}`, name, genre, subgenre, bpmMin, bpmMax, timeSignature: [4, 4], sections, notes, tags: ["starter"], favourite: false, archived: false, builtin: true, provenance: null, version: 1, createdAt: 0, updatedAt: 0,
});
export const STARTER_TEMPLATES: ArrangementTemplate[] = [
  starter("house", "House — club arrangement", "House", "", 120, 128, [S("intro", 16, .25), S("groove", 16, .55), S("breakdown", 16, .25), S("build-up", 8, .65), S("drop", 32, 1, "Drop 1"), S("breakdown", 16, .3), S("build-up", 8, .65), S("drop", 32, 1, "Drop 2"), S("outro", 16, .3)],
    ["An original, generic club structure in 16- and 32-bar blocks. Change it freely — it is an example, not a rule."]),
  starter("tech-house", "Tech House — groove-led", "House", "Tech House", 124, 130, [S("intro", 16, .3), S("groove", 32, .6), S("breakdown", 16, .3), S("build-up", 8, .65), S("drop", 32, 1), S("outro", 16, .3)],
    ["Longer groove sections, one main break. The drums and bass carry the track."]),
  starter("techno", "Techno — long build", "Techno", "", 125, 140, [S("intro", 32, .3), S("groove", 32, .6), S("breakdown", 16, .3), S("build-up", 16, .7), S("drop", 32, 1), S("post-drop", 32, .75), S("outro", 32, .3)],
    ["Slow-moving 32-bar blocks; change happens by adding and removing layers rather than big breaks."]),
  starter("drum-and-bass", "Drum & Bass — two drops", "Drum & Bass", "", 168, 178, [S("intro", 16, .3), S("build-up", 16, .65), S("drop", 32, 1, "Drop 1"), S("breakdown", 16, .3), S("build-up", 8, .65), S("drop", 32, 1, "Drop 2"), S("outro", 16, .3)],
    ["Fast tempo, so 16- and 32-bar blocks pass quickly. Keep the break short."]),
  starter("dance-pop", "Dance Pop — verse and chorus", "Dance Pop", "", 110, 128, [S("intro", 8, .3), S("verse", 16, .45), S("pre-chorus", 8, .6), S("chorus", 16, .9), S("verse", 16, .5, "Verse 2"), S("pre-chorus", 8, .6), S("chorus", 16, .9, "Chorus 2"), S("bridge", 8, .4), S("chorus", 16, 1, "Final chorus"), S("outro", 8, .3)],
    ["Song-style structure with a vocal. Plan the vocal's entrances before the instruments."]),
  // The rest of the genre list: original, generic examples (ballpark tempos, common block lengths) — not rules.
  starter("deep-house", "Deep House — warm and steady", "House", "Deep House", 118, 124, [S("intro", 16, .25), S("groove", 32, .5), S("breakdown", 16, .3), S("groove", 32, .6, "Groove 2"), S("breakdown", 8, .3, "Short break"), S("groove", 32, .65, "Groove 3"), S("outro", 16, .25)],
    ["Little build-up drama: change comes from filters, chords and subtle layers. Keep the low end soft and round."]),
  starter("progressive-house", "Progressive House — slow rise", "House", "Progressive House", 122, 128, [S("intro", 32, .25), S("groove", 32, .5), S("breakdown", 16, .3), S("build-up", 16, .7), S("drop", 32, 1), S("breakdown", 16, .35), S("build-up", 16, .75), S("drop", 32, 1, "Drop 2"), S("outro", 32, .25)],
    ["Long builds and gradual layering. Introduce one element per 8 bars so the energy climbs steadily."]),
  starter("melodic-house", "Melodic House — hook-led", "House", "Melodic House", 118, 126, [S("intro", 16, .25), S("groove", 16, .5), S("breakdown", 16, .3), S("build-up", 8, .65), S("drop", 32, .95, "Drop 1"), S("breakdown", 16, .35), S("build-up", 8, .7), S("drop", 32, 1, "Drop 2"), S("outro", 16, .25)],
    ["The melody is the star: plan where the hook enters, leaves and returns, and keep the drums supportive."]),
  starter("slap-house", "Slap House — vocal drop", "House", "Slap House", 120, 126, [S("intro", 8, .3), S("verse", 16, .45), S("build-up", 8, .65), S("drop", 16, 1), S("verse", 16, .5, "Verse 2"), S("build-up", 8, .65), S("drop", 16, 1, "Drop 2"), S("outro", 8, .3)],
    ["Short, punchy sections around a plucky bass and a vocal hook. Keep the arrangement compact."]),
  starter("uk-garage", "UK Garage — shuffled groove", "UK Garage", "", 128, 135, [S("intro", 16, .3), S("verse", 16, .55), S("breakdown", 8, .3), S("chorus", 16, .9), S("verse", 16, .6, "Verse 2"), S("chorus", 16, .95, "Chorus 2"), S("outro", 16, .3)],
    ["Swung, syncopated drums and a prominent sub bass. Keep the groove — swing — consistent across sections."]),
  starter("bass-house", "Bass House — heavy drop", "House", "Bass House", 124, 130, [S("intro", 16, .3), S("build-up", 8, .7), S("drop", 16, 1, "Drop 1"), S("breakdown", 8, .3), S("build-up", 8, .75), S("drop", 16, 1, "Drop 2"), S("post-drop", 16, .7), S("outro", 16, .3)],
    ["Short builds and big drops carried by the bass sound. Leave room between kick and bass."]),
  starter("trance", "Trance — long breakdown", "Trance", "", 132, 142, [S("intro", 32, .25), S("groove", 32, .55), S("breakdown", 32, .3), S("build-up", 16, .75), S("drop", 32, 1), S("breakdown", 16, .35), S("build-up", 16, .8), S("drop", 32, 1, "Drop 2"), S("outro", 32, .25)],
    ["Long arcs and an emotional breakdown with a rising build. Plan the lead melody's return carefully."]),
  starter("breakbeat", "Breakbeat — broken drums", "Breakbeat", "", 125, 140, [S("intro", 16, .3), S("groove", 16, .6), S("breakdown", 8, .3), S("build-up", 8, .7), S("drop", 32, 1), S("breakdown", 8, .35), S("drop", 32, 1, "Drop 2"), S("outro", 16, .3)],
    ["The drum pattern is the identity — plan its variations and fills across sections."]),
  starter("disco-house", "Disco House — loop and filter", "House", "Disco House", 118, 126, [S("intro", 16, .3), S("groove", 32, .6), S("breakdown", 16, .35), S("build-up", 8, .65), S("drop", 32, .95, "Main groove"), S("breakdown", 8, .4), S("drop", 32, 1, "Main groove 2"), S("outro", 16, .3)],
    ["Long groove sections with a repeating bass and chord loop; variety comes from filters, layers and vocal chops."]),
  starter("festival-edm", "Festival EDM — big build and drop", "Festival EDM", "", 126, 134, [S("intro", 16, .3), S("verse", 16, .5, "Breakdown 1"), S("build-up", 16, .8), S("drop", 32, 1, "Drop 1"), S("breakdown", 16, .35), S("build-up", 16, .85), S("drop", 32, 1, "Drop 2"), S("outro", 16, .3)],
    ["Large, obvious build-ups with a big riser and snare roll, then a very full drop. Plan the silence before each drop."]),
];
export { makeTracerId };
