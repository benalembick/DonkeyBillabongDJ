/**
 * User customisation of factory presets (V1.4D). Pure functions only: no I/O, no clock, no globals. Everything here is DATA in the
 * single VDJ settings document (key dbdj.vdj.settings.v1) — there are no database tables. Factory presets and variations are never
 * modified: a user variant stores only a parent id, a variant index, bounded parameter overrides, a palette id, a reactivity id and
 * timing. Safety limits are NOT part of a variant, so a variant can never raise a limit (the safety path ignores it entirely).
 */
import { FACTORY_PALETTES } from "../palette/palette";
import { LEGACY_POST_BASELINE, PRESET_BASELINES } from "./baselines";
import { FACTORY_REACTIVITY, validateMappings } from "./mappings";
import { LEGACY_RESPONSE_VALUES, RESPONSE_PARAM_IDS } from "./response";
import { FACTORY_PRESETS, ALL_GLOBAL_SPECS, GLOBAL_PARAM_SPECS, effectiveMax, presetById, resolveParams, variationById } from "./registry";
import { TIMING_MODES, type Mapping, type ParamValues, type PresetDef, type TimingMode } from "./types";

export const MAX_USER_VARIANTS = 48;
export const MAX_FAVOURITES = 64;
export const MAX_VARIANT_NAME = 40;
/**
 * Versioned, sectioned settings (cinematic workstream WP2). Parameters are grouped into persistence sections, each with its OWN capacity, so adding camera,
 * framing, evolution or organic-structure parameters no longer competes with a single flat limit. Runtime (resolved) parameters remain one flat map of unique ids
 * because the renderers consume them as uniforms; only persistence and validation are sectioned. The overall 48 KB settings cap is unchanged.
 */
export type ParamSection = "visual" | "camera" | "evolution" | "organic" | "global" | "response";
export const PARAM_SECTIONS: readonly ParamSection[] = ["visual", "camera", "evolution", "organic", "global", "response"];
export const SECTION_CAPS: Readonly<Record<ParamSection, number>> = Object.freeze({ visual: 64, camera: 48, evolution: 48, organic: 32, global: 16, response: 16 });
export const MAX_PARAM_KEYS = PARAM_SECTIONS.reduce((n, k) => n + SECTION_CAPS[k], 0);   // total across sections (224)
export const SETTINGS_SCHEMA = 2;                                                       // 1 = flat params (legacy); 2 = sectioned params
const SECTION_OF_GROUP: Readonly<Record<string, ParamSection>> = { Camera: "camera", Evolution: "evolution", Organic: "organic", "Formation evolution": "evolution", "Musical accents": "evolution", "Colour evolution": "evolution", "Fluid dynamics": "organic", "Ribbon structure": "organic", "Depth and energy": "organic", "Neural nodes and energy": "organic", "Organic structure": "organic", "Space travel and star trails": "organic", "Magnetic fields and orbits": "organic" };
export function paramSection(preset: PresetDef, id: string): ParamSection {
  if (GLOBAL_PARAM_SPECS.some((g) => g.id === id)) return "global";
  if (RESPONSE_PARAM_IDS.has(id)) return "response";
  const spec = preset.params.find((q) => q.id === id);
  return (spec?.group && SECTION_OF_GROUP[spec.group]) || "visual";
}
export type SectionedParams = Partial<Record<ParamSection, ParamValues>>;
/** Split a flat parameter map into persistence sections (empty sections are omitted). */
export function splitSections(preset: PresetDef, params: ParamValues): SectionedParams {
  const out: SectionedParams = {};
  for (const [id, v] of Object.entries(params)) { const k = paramSection(preset, id); (out[k] ??= {})[id] = v; }
  return out;
}
/** Accepts schema-1 flat params OR schema-2 sections and returns the flat map (unclamped; clampParams validates). Unknown sections are ignored. */
export function flattenParams(raw: unknown): unknown {
  if (!isObj(raw)) return raw;
  if (raw.schema === SETTINGS_SCHEMA && isObj(raw.sections)) {
    const flat: Record<string, unknown> = {};
    for (const k of PARAM_SECTIONS) { const sec = (raw.sections as Record<string, unknown>)[k]; if (isObj(sec)) Object.assign(flat, sec); }
    return flat;
  }
  return raw;
}
/** Frozen baseline for one parameter (see baselines.ts); falls back to the live registry default for parameters added after the baseline was frozen. */
export function baselineValue(preset: PresetDef, id: string): number | undefined {
  const b = PRESET_BASELINES[preset.id]?.[id] ?? PRESET_BASELINES.__global?.[id];
  if (typeof b === "number") return b;
  return [...preset.params, ...ALL_GLOBAL_SPECS].find((q) => q.id === id)?.def;
}
/**
 * sparse = true (saved presets only): values equal to their FROZEN BASELINE are not written and are restored from the baseline on load (clampParams), so the saved
 * look cannot change if a factory default changes in a later release. The current look is never stored sparse because it is applied over a factory variation.
 */
/**
 * S01: values a sparse saved preset ALWAYS records, even when equal to the baseline. Frame feedback on these visuals was on by default in CV2B.4 and is off in the
 * legacy baseline, so an omitted value is ambiguous; from now on it is written explicitly so a saved preset states what the operator chose.
 */
export const ALWAYS_STORED: Readonly<Record<string, readonly string[]>> = { "factory.magnetic-universe": ["fbOn"], "factory.liquid-light": ["fbOn"], "factory.harmonic-ribbons": ["fbOn"] };

export function sectionedForStorage(preset: PresetDef, params: ParamValues, sparse = false, recordFeedback = true) {
  let src = params;
  const keep = recordFeedback ? ALWAYS_STORED[preset.id] ?? [] : [];
  if (sparse) { src = {}; for (const [id, v] of Object.entries(params)) { const b = baselineValue(preset, id); if (keep.includes(id) || !(b !== undefined && Math.abs(b - v) < 1e-9)) src[id] = v; } }
  return sparse ? { schema: SETTINGS_SCHEMA, sparse: true, sections: splitSections(preset, src) } : { schema: SETTINGS_SCHEMA, sections: splitSections(preset, src) };
}

export interface UserVariant {
  id: string;            // "user.<n>" — never collides with the factory "factory.*" namespace
  name: string;
  parent: string;        // factory preset id
  basedOn: string | null; // factory variation id it was started from, for "restore parent defaults"
  variant: number;       // shader variant index 0..15
  params: ParamValues;   // overrides over the preset defaults, clamped to the schema
  paletteId: string;     // factory palette id or a custom palette id
  reactivityId: string;  // factory reactivity id, or "custom" when mappings is present
  mappings: Mapping[] | null;
  timing: TimingMode;
  /**
   * S01. false = this saved preset (Magnetic Universe / Liquid Light / Harmonic Ribbons) never recorded its Frame feedback choice. It was saved before the setting was
   * written explicitly, when an omitted value could mean either "on by default" (CV2B.4) or "off" (earlier). It restores with feedback off (its original look) and the
   * operator is offered a one-click choice. Derived on load, not stored.
   */
  feedbackRecorded?: boolean;
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const cleanName = (s: unknown, fallback: string) => {
  const t = typeof s === "string" ? s.replace(/[\u0000-\u001f\u007f<>]/g, "").trim().slice(0, MAX_VARIANT_NAME) : "";
  return t.length > 0 ? t : fallback;
};

export function clampParams(preset: PresetDef, p: unknown): ParamValues {
  const out: ParamValues = {};
  const flat0 = flattenParams(p);
  if (!isObj(flat0)) return out;
  let flat: Record<string, unknown> = flat0;
  if (isObj(p) && p.sparse === true && p.schema === SETTINGS_SCHEMA) {        // sparse saved preset: omitted values come from the frozen baseline, never from the live defaults
    flat = {}; for (const spec of [...preset.params, ...ALL_GLOBAL_SPECS]) { const b = baselineValue(preset, spec.id); if (b !== undefined) flat[spec.id] = b; }
    Object.assign(flat, flat0);
  }
  const used: Record<ParamSection, number> = { visual: 0, camera: 0, evolution: 0, organic: 0, global: 0, response: 0 };
  for (const spec of [...preset.params, ...ALL_GLOBAL_SPECS]) {
    const v = flat[spec.id];
    const sec = paramSection(preset, spec.id);
    if (typeof v === "number" && Number.isFinite(v) && used[sec]++ < SECTION_CAPS[sec]) out[spec.id] = Math.max(spec.min, Math.min(effectiveMax(spec, preset.id), v));
  }
  return out;
}

/**
 * Settings saved before the current schema did not know the newer parameters (frame feedback on Liquid Light / Harmonic Ribbons / Magnetic Universe, the
 * CV2B.5 response and sensitivity settings). A sparse saved preset restores them from the frozen baselines; a flat (schema 1) or non-sparse one has no
 * entry, so the explicit legacy value is written here rather than letting the new live default change its behaviour.
 */
export function legacyFill(preset: PresetDef, raw: unknown, out: ParamValues): ParamValues {
  if (isObj(raw) && raw.sparse === true && raw.schema === SETTINGS_SCHEMA) return out;
  const fill: Record<string, number> = { ...LEGACY_POST_BASELINE[preset.id], ...LEGACY_RESPONSE_VALUES };
  const next = { ...out };
  for (const [id, v] of Object.entries(fill)) if (!(id in next) && [...preset.params, ...ALL_GLOBAL_SPECS].some((q) => q.id === id)) next[id] = v;
  return next;
}

export function validateUserVariant(x: unknown, knownPaletteIds: readonly string[]): UserVariant | null {
  if (!isObj(x) || typeof x.id !== "string" || !/^user\.\d{1,9}$/.test(x.id) || typeof x.parent !== "string") return null;
  const preset = presetById(x.parent);
  if (!preset) return null;
  const palettes = [...FACTORY_PALETTES.map((p) => p.id), ...knownPaletteIds];
  const mappings = x.mappings == null ? null : validateMappings(x.mappings);
  const reactivity = typeof x.reactivityId === "string" && (x.reactivityId in FACTORY_REACTIVITY || (x.reactivityId === "custom" && mappings && mappings.length > 0)) ? x.reactivityId : preset.defaultReactivityId;
  const variant = typeof x.variant === "number" && Number.isInteger(x.variant) && x.variant >= 0 && x.variant <= 15 ? x.variant : 0;
  const feedbackRecorded = x.feedbackRecorded === false ? false : !(preset.id in ALWAYS_STORED) || (isObj(x.params) && "fbOn" in (flattenParams(x.params) as Record<string, unknown>));
  return {
    feedbackRecorded,
    id: x.id, name: cleanName(x.name, "My preset"), parent: preset.id,
    basedOn: typeof x.basedOn === "string" && variationById(x.basedOn)?.parent === preset.id ? x.basedOn : null,
    variant, params: legacyFill(preset, x.params, clampParams(preset, x.params)),
    paletteId: typeof x.paletteId === "string" && palettes.includes(x.paletteId) ? x.paletteId : preset.defaultPaletteId,
    reactivityId: reactivity, mappings: reactivity === "custom" ? mappings : null,
    timing: TIMING_MODES.includes(x.timing as TimingMode) ? (x.timing as TimingMode) : "free",
  };
}

export function validateUserVariants(x: unknown, knownPaletteIds: readonly string[]): UserVariant[] {
  if (!Array.isArray(x)) return [];
  const seen = new Set<string>(); const out: UserVariant[] = [];
  for (const raw of x) {
    if (out.length >= MAX_USER_VARIANTS) break;
    const v = validateUserVariant(raw, knownPaletteIds);
    if (v && !seen.has(v.id)) { seen.add(v.id); out.push(v); }
  }
  return out;
}

export function validateFavourites(x: unknown, userVariantIds: readonly string[]): string[] {
  if (!Array.isArray(x)) return [];
  const ok = new Set<string>([...FACTORY_PRESETS.flatMap((p) => [p.id, ...p.variations.map((v) => v.id)]), ...userVariantIds]);
  return [...new Set(x.filter((f): f is string => typeof f === "string" && ok.has(f)))].slice(0, MAX_FAVOURITES);
}

export type CrudResult<T> = { ok: true; value: T } | { ok: false; error: string };
const nextId = (list: readonly UserVariant[]) => { let n = 1; for (const v of list) n = Math.max(n, Number(v.id.slice(5)) + 1); return `user.${n}`; };

/** Save the current look as a NEW user variant (the factory entry is never overwritten). */
export function saveAsNew(list: readonly UserVariant[], draft: Omit<UserVariant, "id">): CrudResult<{ list: UserVariant[]; added: UserVariant }> {
  if (list.length >= MAX_USER_VARIANTS) return { ok: false, error: `limit of ${MAX_USER_VARIANTS} saved presets reached` };
  const added = validateUserVariant({ ...draft, id: nextId(list) }, [draft.paletteId]);
  if (!added) return { ok: false, error: "preset could not be saved" };
  return { ok: true, value: { list: [...list, added], added } };
}
export const renameVariant = (list: readonly UserVariant[], id: string, name: string): UserVariant[] => list.map((v) => (v.id === id ? { ...v, name: cleanName(name, v.name) } : v));
export const deleteVariant = (list: readonly UserVariant[], id: string): UserVariant[] => list.filter((v) => v.id !== id);
export function duplicateVariant(list: readonly UserVariant[], id: string): CrudResult<{ list: UserVariant[]; added: UserVariant }> {
  const src = list.find((v) => v.id === id);
  if (!src) return { ok: false, error: "preset not found" };
  const { id: _omit, ...rest } = src; void _omit;
  return saveAsNew(list, { ...rest, name: cleanName(`${src.name} copy`, src.name) });
}

/** Resets. Each returns a complete, valid look for the parent preset. */
export interface Look { params: ParamValues; variant: number; paletteId: string; reactivityId: string; mappings: Mapping[] | null; timing: TimingMode }
export function factoryLook(presetId: string, variationId: string | null): Look | null {
  const p = presetById(presetId); if (!p) return null;
  const v = variationId ? variationById(variationId) : undefined;
  return { params: resolveParams(p, v?.params), variant: v?.variant ?? 0, paletteId: v?.paletteId ?? p.defaultPaletteId, reactivityId: v?.reactivityId ?? p.defaultReactivityId, mappings: null, timing: "free" };
}
export const resetAll = (presetId: string, variationId: string | null) => factoryLook(presetId, variationId);
export function resetParameter(look: Look, presetId: string, variationId: string | null, paramId: string): Look {
  const base = factoryLook(presetId, variationId); if (!base || !(paramId in base.params)) return look;
  return { ...look, params: { ...look.params, [paramId]: base.params[paramId] } };
}
export function resetPalette(look: Look, presetId: string, variationId: string | null): Look { const b = factoryLook(presetId, variationId); return b ? { ...look, paletteId: b.paletteId } : look; }
export function resetReactivity(look: Look, presetId: string, variationId: string | null): Look { const b = factoryLook(presetId, variationId); return b ? { ...look, reactivityId: b.reactivityId, mappings: null } : look; }

/** Restore a user variant to the factory variation it was started from (or the preset defaults). */
export function restoreParentDefaults(v: UserVariant): UserVariant {
  const b = factoryLook(v.parent, v.basedOn); if (!b) return v;
  return { ...v, variant: b.variant, params: {}, paletteId: b.paletteId, reactivityId: b.reactivityId, mappings: null, timing: "free" };
}

/** Small deterministic PRNG (mulberry32) so the same seed always gives the same appearance. */
export function seededRandom(seed: number): () => number {
  let a = (Math.trunc(seed) >>> 0) || 1;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export interface RandomiseOptions {
  /** 0..1: how far parameters may move from the current look, as a fraction of each range. */
  amount?: number;
  /** Parameters the operator locked. */
  locked?: readonly string[];
  /** Palette ids that may be chosen; when omitted only factory palettes are used. */
  palettes?: readonly string[];
  /** Quality ceiling index: counts that raise rendering cost (particles, rings, layers) are not pushed above the preset default at "low". */
  qualityIsLow?: boolean;
}
/** Parameters that raise GPU cost; randomise never moves them upward on low quality. */
const COST_PARAMS = new Set(["particles", "density", "octaves", "complexity", "layers", "rings", "barCount", "segments"]);

/**
 * Bounded, seeded appearance randomisation. It only changes appearance parameters, the shader variant, palette and reactivity preset
 * — it has no access to the safety profile, brightness limit, flash limit or blackout, and it clamps every value to the schema.
 */
export function randomiseAppearance(presetId: string, look: Look, seed: number, opt: RandomiseOptions = {}): Look {
  const p = presetById(presetId); if (!p) return look;
  const rnd = seededRandom(seed);
  const amount = Math.max(0, Math.min(1, opt.amount ?? 0.5));
  const locked = new Set(opt.locked ?? []);
  const params: ParamValues = { ...look.params };
  for (const spec of p.params) {
    const r = rnd(); // always draw so a lock does not shift the sequence of the others
    if (locked.has(spec.id) || spec.id === "beatPulse") continue;
    const span = (spec.max - spec.min) * amount;
    let v = (params[spec.id] ?? spec.def) + (r * 2 - 1) * span;
    if (opt.qualityIsLow && COST_PARAMS.has(spec.id)) v = Math.min(v, spec.def);
    v = Math.max(spec.min, Math.min(effectiveMax(spec, presetId), v));
    params[spec.id] = spec.step >= 1 ? Math.round(v) : v;
  }
  const pal = opt.palettes && opt.palettes.length > 0 ? opt.palettes : FACTORY_PALETTES.map((x) => x.id);
  const paletteId = locked.has("palette") ? look.paletteId : pal[Math.floor(rnd() * pal.length) % pal.length];
  const reacts = Object.keys(FACTORY_REACTIVITY);
  const reactivityId = locked.has("reactivity") ? look.reactivityId : reacts[Math.floor(rnd() * reacts.length) % reacts.length];
  const variants = p.variations.map((v) => v.variant);
  const variant = locked.has("variant") ? look.variant : variants[Math.floor(rnd() * variants.length) % variants.length];
  return { ...look, params, paletteId, reactivityId, mappings: locked.has("reactivity") ? look.mappings : null, variant };
}

/** Timing-mode handling: a mode the preset does not support falls back to free-running, documented and reported. */
export function effectiveTiming(preset: PresetDef, requested: TimingMode): { mode: TimingMode; fellBack: boolean } {
  return preset.supportedTimingModes.includes(requested) ? { mode: requested, fellBack: false } : { mode: "free", fellBack: true };
}
