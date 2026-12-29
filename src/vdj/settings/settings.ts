/**
 * VDJ Studio settings document (V1.2G). ONE versioned, validated document in the existing app settings store (localStorage via the
 * app's load/save helpers, key below). No database tables. Unknown/invalid fields fall back to safe defaults; the document never
 * stores output state: blackout is always ON at start and nothing restores a visible output automatically.
 */
import { QUALITY_LEVEL_IDS, type QualityLevelId } from "../contracts/render";
import { DEFAULT_OUTPUT, parseOutputSettings, type OutputSettings } from "../output/displays";
import { SAFETY_PROFILE_IDS, sanitiseCustomLimits, type SafetyLimits, type SafetyProfileId } from "../safety/policy";
import { VISUAL_AUDIO_SOURCES, type VisualAudioSource } from "../contracts/audioFrame";
import { isSceneId, type SceneId } from "../engine/scenes";
import { FACTORY_PALETTES, MAX_CUSTOM_PALETTES, validatePalette, type Palette } from "../palette/palette";
import { FACTORY_REACTIVITY, validateMappings } from "../presets/mappings";
import { MAX_FAVOURITES, MAX_USER_VARIANTS, clampParams, sectionedForStorage, validateFavourites, validateUserVariants, type UserVariant } from "../presets/library";
import { presetById, variationById } from "../presets/registry";
import { RESPONSE_WEIGHT_IDS, readResponse, type ResponseWeights } from "../presets/response";
import { TIMING_MODES, type Mapping, type ParamValues, type TimingMode } from "../presets/types";

export const VDJ_SETTINGS_KEY = "dbdj.vdj.settings.v1";
export const VDJ_SETTINGS_VERSION = 1;
/** V1.4: raised from 8192 to hold up to 16 custom palettes and 48 saved presets (a typical saved preset serialises to ~400 bytes). */
export const MAX_SETTINGS_BYTES = 49152;   // 48 KiB (1024-byte units) of UTF-8 encoded JSON. Measured in BYTES, never in characters.
const encoder = new TextEncoder();
/** Actual UTF-8 encoded size. Non-ASCII preset names take 2-4 bytes per character, so string length under-counts. */
export const utf8Bytes = (s: string): number => encoder.encode(s).length;

/** Look selection and user creations (V1.4D/V1.5A). Never contains any output, blackout or safety-limit state. */
export interface VisualsSettings {
  presetId: string | null;
  variationId: string | null;
  paletteId: string;
  params: ParamValues;
  variant: number;
  reactivityId: string;
  mappings: Mapping[] | null;
  timing: TimingMode;
  /** Operator brightness / intensity requests 0..1 (the safety profile still caps what is applied). */
  brightness: number;
  intensity: number;
  customPalettes: Palette[];
  userVariants: UserVariant[];
  favourites: string[];
}
export const DEFAULT_VISUALS: Readonly<VisualsSettings> = Object.freeze({
  presetId: null, variationId: null, paletteId: "neon", params: Object.freeze({}) as ParamValues, variant: 0, reactivityId: "balanced",
  mappings: null, timing: "free" as TimingMode, brightness: 0.8, intensity: 1, customPalettes: [], userVariants: [], favourites: [],
});
export const freshVisuals = (): VisualsSettings => ({ ...DEFAULT_VISUALS, params: {}, customPalettes: [], userVariants: [], favourites: [] });

export interface VdjSettings {
  version: typeof VDJ_SETTINGS_VERSION;
  profile: SafetyProfileId;
  custom: SafetyLimits | null;
  audioSource: VisualAudioSource;
  quality: { level: QualityLevelId; adaptive: boolean; maxLevel: QualityLevelId };
  sceneId: SceneId;
  seed: number;
  /** Operator-confirmed acknowledgement of the safety notice (text version), 0 = not acknowledged. */
  safetyNoticeAck: number;
  visuals: VisualsSettings;
  /** The operator's own saved response style (CV2B.5): one set of the twelve response weights, usable on any visual. null = none saved. */
  responseCustom: ResponseWeights | null;
  /** Audience output preferences (S01): preferred display, mode, fit, aspect, quality profile. Never contains a running state: output never starts by itself. */
  audience: OutputSettings;
  /** Owner decision: under the Performance profile, looks whose recorded flash-rate assessment failed stay selectable. The runtime flash governor, brightness cap and Blackout still apply. Default on. */
  allowLockedLooks: boolean;
}

export const DEFAULT_VDJ_SETTINGS: Readonly<VdjSettings> = Object.freeze({
  version: VDJ_SETTINGS_VERSION,
  profile: "family" as SafetyProfileId, // the most conservative selectable default for a family/scout audience
  custom: null,
  audioSource: "master" as VisualAudioSource,
  quality: Object.freeze({ level: "standard" as QualityLevelId, adaptive: true, maxLevel: "high" as QualityLevelId }),
  sceneId: "eng.solid" as SceneId,
  seed: 1,
  safetyNoticeAck: 0,
  visuals: DEFAULT_VISUALS,
  responseCustom: null as ResponseWeights | null,
  audience: DEFAULT_OUTPUT,
  allowLockedLooks: true,
});

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

export function parseVisuals(raw: unknown, warnings: string[]): VisualsSettings {
  const v = freshVisuals();
  if (!isObj(raw)) return v;
  const palettes: Palette[] = [];
  if (Array.isArray(raw.customPalettes)) for (const c of raw.customPalettes) {
    if (palettes.length >= MAX_CUSTOM_PALETTES) { warnings.push("too many custom palettes; extra ignored"); break; }
    const r = validatePalette(c);
    if (r.ok && !FACTORY_PALETTES.some((f) => f.id === r.palette.id) && !palettes.some((q) => q.id === r.palette.id)) palettes.push(r.palette);
  }
  v.customPalettes = palettes;
  const palIds = palettes.map((p) => p.id);
  v.userVariants = validateUserVariants(raw.userVariants, palIds);
  if (Array.isArray(raw.userVariants) && raw.userVariants.length > MAX_USER_VARIANTS) warnings.push("too many saved presets; extra ignored");
  v.favourites = validateFavourites(raw.favourites, v.userVariants.map((u) => u.id));
  if (Array.isArray(raw.favourites) && raw.favourites.length > MAX_FAVOURITES) warnings.push("too many favourites; extra ignored");
  const preset = typeof raw.presetId === "string" ? presetById(raw.presetId) : undefined;
  v.presetId = preset ? preset.id : null;
  v.variationId = preset && typeof raw.variationId === "string" && variationById(raw.variationId)?.parent === preset.id ? raw.variationId : null;
  if (preset) { v.params = clampParams(preset, raw.params); v.variant = typeof raw.variant === "number" && Number.isInteger(raw.variant) && raw.variant >= 0 && raw.variant <= 15 ? raw.variant : 0; }
  const allPal = [...FACTORY_PALETTES.map((p) => p.id), ...palIds];
  v.paletteId = typeof raw.paletteId === "string" && allPal.includes(raw.paletteId) ? raw.paletteId : "neon";
  const maps = raw.mappings == null ? null : validateMappings(raw.mappings);
  v.reactivityId = typeof raw.reactivityId === "string" && (raw.reactivityId in FACTORY_REACTIVITY || (raw.reactivityId === "custom" && maps && maps.length > 0)) ? raw.reactivityId : "balanced";
  v.mappings = v.reactivityId === "custom" ? maps : null;
  v.timing = TIMING_MODES.includes(raw.timing as TimingMode) ? (raw.timing as TimingMode) : "free";
  const unit = (x: unknown, d: number) => (typeof x === "number" && Number.isFinite(x) ? Math.max(0, Math.min(1, x)) : d);
  v.brightness = unit(raw.brightness, DEFAULT_VISUALS.brightness);
  v.intensity = unit(raw.intensity, DEFAULT_VISUALS.intensity);
  return v;
}

/** A saved custom response style: only the twelve known weights, each clamped; anything else (or a non-object) is dropped. */
export function parseResponseCustom(raw: unknown): ResponseWeights | null {
  if (!isObj(raw)) return null;
  const picked: Record<string, number> = {};
  for (const id of RESPONSE_WEIGHT_IDS) if (typeof raw[id] === "number" && Number.isFinite(raw[id] as number)) picked[id] = raw[id] as number;
  return Object.keys(picked).length ? readResponse(picked) : null;
}

export interface SettingsParse { settings: VdjSettings; warnings: string[]; migrated: boolean }

export function parseVdjSettings(raw: unknown): SettingsParse {
  const d = DEFAULT_VDJ_SETTINGS;
  const warnings: string[] = [];
  let x: unknown = raw;
  if (typeof raw === "string") {
    if (utf8Bytes(raw) > MAX_SETTINGS_BYTES) return { settings: { ...d, quality: { ...d.quality }, visuals: freshVisuals() }, warnings: ["settings too large; defaults used"], migrated: false };
    try { x = JSON.parse(raw); } catch { return { settings: { ...d, quality: { ...d.quality }, visuals: freshVisuals() }, warnings: ["settings unreadable; defaults used"], migrated: false }; }
  }
  if (!isObj(x)) return { settings: { ...d, quality: { ...d.quality }, visuals: freshVisuals() }, warnings: raw == null ? [] : ["settings not an object; defaults used"], migrated: false };
  if (x.version !== VDJ_SETTINGS_VERSION) return { settings: { ...d, quality: { ...d.quality }, visuals: freshVisuals() }, warnings: [`unsupported settings version ${String(x.version)}; defaults used`], migrated: false };
  const pick = <T extends string>(v: unknown, allowed: readonly T[], def: T, name: string): T => {
    if (allowed.includes(v as T)) return v as T;
    if (v !== undefined) warnings.push(`${name} invalid; default used`);
    return def;
  };
  const q = isObj(x.quality) ? x.quality : {};
  const seed = typeof x.seed === "number" && Number.isFinite(x.seed) ? Math.trunc(x.seed) % 2147483647 : d.seed;
  const profile = pick(x.profile, SAFETY_PROFILE_IDS, d.profile, "profile");
  return {
    settings: {
      version: VDJ_SETTINGS_VERSION,
      profile,
      custom: profile === "custom" ? sanitiseCustomLimits(x.custom) : null,
      audioSource: pick(x.audioSource, VISUAL_AUDIO_SOURCES, d.audioSource, "audioSource"),
      quality: {
        level: pick(q.level, QUALITY_LEVEL_IDS, d.quality.level, "quality.level"),
        adaptive: typeof q.adaptive === "boolean" ? q.adaptive : d.quality.adaptive,
        maxLevel: pick(q.maxLevel, QUALITY_LEVEL_IDS, d.quality.maxLevel, "quality.maxLevel"),
      },
      sceneId: typeof x.sceneId === "string" && isSceneId(x.sceneId) ? x.sceneId : d.sceneId,
      seed,
      visuals: parseVisuals(x.visuals, warnings),
      responseCustom: parseResponseCustom(x.responseCustom),
      audience: parseOutputSettings(x.audience),
      allowLockedLooks: typeof x.allowLockedLooks === "boolean" ? x.allowLockedLooks : d.allowLockedLooks,
      safetyNoticeAck: typeof x.safetyNoticeAck === "number" && Number.isInteger(x.safetyNoticeAck) && x.safetyNoticeAck >= 0 ? x.safetyNoticeAck : 0,
    },
    warnings,
    migrated: false,
  };
}
/**
 * Storage form (settings schema 2): parameter maps are written as { schema: 2, sections: { visual, camera, ... } }. In-memory settings stay flat.
 * Reading accepts both forms, so documents written by earlier versions (flat params) load unchanged and are rewritten in the new form on the next save.
 */
export function toStorageForm(s: VdjSettings): unknown {
  const v = s.visuals; const preset = v.presetId ? presetById(v.presetId) : undefined;
  return {
    ...s,
    visuals: {
      ...v,
      params: preset ? sectionedForStorage(preset, v.params) : v.params,
      userVariants: v.userVariants.map((u) => { const { feedbackRecorded: _derived, ...rest } = u; const p = presetById(u.parent); return p ? { ...rest, params: sectionedForStorage(p, u.params, true, u.feedbackRecorded !== false) } : rest; }),
    },
  };
}
export type SerialiseResult = { ok: true; json: string; bytes: number; limit: number } | { ok: false; bytes: number; limit: number };
/** Serialise in storage form and check the real encoded size. NOTHING is ever shed or truncated: an over-limit document is reported so the caller can refuse the change. */
export function serialiseChecked(s: VdjSettings): SerialiseResult {
  const json = JSON.stringify(toStorageForm(parseVdjSettings(s).settings));
  const bytes = utf8Bytes(json);
  return bytes <= MAX_SETTINGS_BYTES ? { ok: true, json, bytes, limit: MAX_SETTINGS_BYTES } : { ok: false, bytes, limit: MAX_SETTINGS_BYTES };
}
/** Full storage-form JSON (never shed). Callers that persist must use serialiseChecked and refuse over-limit documents. */
export function serialiseVdjSettings(s: VdjSettings): string { return JSON.stringify(toStorageForm(parseVdjSettings(s).settings)); }
