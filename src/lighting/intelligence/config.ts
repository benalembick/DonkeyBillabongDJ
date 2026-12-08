/**
 * Intelligent lighting configuration (Phase L3): defaults and a never-throwing sanitiser for anything stored or
 * imported. Lives inside the existing lighting configuration (LightingPerformanceConfig.intelligence).
 */
import { BUILT_IN_STYLES, DEFAULT_STYLE_ID, sanitiseStyle } from "./styles";
import { sanitiseMapping, sanitisePreset } from "./mapping";
import { sanitiseEdges } from "./spectrum";
import {
  DEFAULT_BAND_SETTINGS,
  DEFAULT_STOPPED,
  DIRECTOR_MODES,
  PERMISSIONS,
  SECTION_LABELS,
  isAudioSource,
  type DirectorSettings,
  type IntelligenceConfig,
  type Permission,
  type SectionLabel,
  type SectionLook,
  type StoppedBehaviour,
  type StoppedSettings,
  type TrackLightingMeta,
  type UserSection,
} from "./types";

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);
const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

const perms = (v: unknown, d: Record<Permission, boolean>): Record<Permission, boolean> => {
  const o = obj(v);
  return Object.fromEntries(PERMISSIONS.map((p) => [p, typeof o[p] === "boolean" ? (o[p] as boolean) : d[p]])) as Record<Permission, boolean>;
};

export const DEFAULT_DIRECTOR: DirectorSettings = {
  mode: "manual",
  style: DEFAULT_STYLE_ID,
  // Assisted: colours and effect intensity only (you keep brightness, scenes and movement).
  assisted: { colour: true, dimmer: false, effects: true, scenes: false, movement: false },
  // Automatic: everything except movement, which you enable deliberately (calibrated heads only).
  automatic: { colour: true, dimmer: true, effects: true, scenes: true, movement: false },
  energyBias: 0,
  palette: null,
  family: null,
  movement: 1,
  followSections: true,
  eventConfidence: 0.6,
  eventCooldownS: 8,
};

export function defaultIntelligence(): IntelligenceConfig {
  return {
    version: 1,
    reactiveOn: false,
    source: "master",
    audibility: "audible",
    analysisHz: 40,
    bands: { ...DEFAULT_BAND_SETTINGS, edges: [...DEFAULT_BAND_SETTINGS.edges] },
    masterAmount: 1,
    mappings: [],
    presets: [],
    director: { ...DEFAULT_DIRECTOR, assisted: { ...DEFAULT_DIRECTOR.assisted }, automatic: { ...DEFAULT_DIRECTOR.automatic } },
    styles: [],
    sectionLooks: {},
    stopped: { ...DEFAULT_STOPPED },
    phraseBars: 8,
    energyHysteresis: 0.04,
    energyDwellS: 4,
  };
}

const STOPPED: readonly StoppedBehaviour[] = ["hold", "ambient", "low", "freeRun", "lastTempo", "stopReactive", "blackout"];

export function sanitiseSectionLook(v: unknown): SectionLook | null {
  const o = obj(v);
  const s = (k: string) => (typeof o[k] === "string" && o[k] ? (o[k] as string) : null);
  const look: SectionLook = {
    scene: s("scene"),
    effectPreset: s("effectPreset"),
    palette: s("palette"),
    timing: o.timing === "immediate" || o.timing === "beat" || o.timing === "bar" || o.timing === "phrase" ? o.timing : "bar",
    intensity: typeof o.intensity === "number" ? clamp01(o.intensity) : null,
    fadeMs: Math.max(0, Math.min(16000, num(o.fadeMs, 1500))),
  };
  return look.scene || look.effectPreset || look.palette || look.intensity !== null ? look : null;
}

export function sanitiseSectionLooks(v: unknown): Partial<Record<SectionLabel, SectionLook>> {
  const o = obj(v);
  const out: Partial<Record<SectionLabel, SectionLook>> = {};
  for (const l of SECTION_LABELS) {
    const sl = sanitiseSectionLook(o[l]);
    if (sl) out[l] = sl;
  }
  return out;
}

function sanitiseStopped(v: unknown): StoppedSettings {
  const o = obj(v);
  return {
    behaviour: STOPPED.includes(o.behaviour as StoppedBehaviour) ? (o.behaviour as StoppedBehaviour) : DEFAULT_STOPPED.behaviour,
    ambientScene: typeof o.ambientScene === "string" ? o.ambientScene : null,
    lowLevel: clamp01(num(o.lowLevel, DEFAULT_STOPPED.lowLevel)),
    fadeMs: Math.max(0, Math.min(16000, num(o.fadeMs, DEFAULT_STOPPED.fadeMs))),
    graceS: Math.max(0, Math.min(30, num(o.graceS, DEFAULT_STOPPED.graceS))),
    silenceDb: Math.max(-100, Math.min(-20, num(o.silenceDb, DEFAULT_STOPPED.silenceDb))),
    silenceGraceS: Math.max(0.5, Math.min(60, num(o.silenceGraceS, DEFAULT_STOPPED.silenceGraceS))),
    silenceActs: o.silenceActs === true,
  };
}

/** A valid configuration from anything. Never throws; unknown fields are dropped. */
export function sanitiseIntelligence(raw: unknown): IntelligenceConfig {
  const d = defaultIntelligence();
  const r = obj(raw);
  const b = obj(r.bands);
  const dir = obj(r.director);
  const styles = Array.isArray(r.styles) ? r.styles.map((s) => sanitiseStyle(s)).filter((s): s is NonNullable<typeof s> => !!s) : [];
  const allStyles = new Set([...BUILT_IN_STYLES.map((s) => s.id), ...styles.map((s) => s.id)]);
  const seen = new Set<string>();
  const mappings = (Array.isArray(r.mappings) ? r.mappings : [])
    .map((m) => sanitiseMapping(m))
    .filter((m): m is NonNullable<typeof m> => !!m && !m.momentary && !seen.has(m.id) && !!seen.add(m.id));
  const family = dir.family === "colour" || dir.family === "brightness" || dir.family === "combined" || dir.family === "movement" ? dir.family : null;
  return {
    version: 1,
    reactiveOn: r.reactiveOn === true,
    source: isAudioSource(r.source) ? r.source : d.source,
    audibility: r.audibility === "raw" ? "raw" : "audible",
    analysisHz: [10, 20, 40].includes(num(r.analysisHz, 40)) ? num(r.analysisHz, 40) : 40,
    bands: {
      edges: sanitiseEdges(b.edges),
      noiseFloorDb: Math.max(-120, Math.min(-30, num(b.noiseFloorDb, d.bands.noiseFloorDb))),
      rangeDb: Math.max(12, Math.min(72, num(b.rangeDb, d.bands.rangeDb))),
      adaptS: Math.max(0, Math.min(60, num(b.adaptS, d.bands.adaptS))),
      attackMs: Math.max(0, Math.min(1000, num(b.attackMs, d.bands.attackMs))),
      releaseMs: Math.max(0, Math.min(5000, num(b.releaseMs, d.bands.releaseMs))),
      smoothing: clamp01(num(b.smoothing, d.bands.smoothing)),
      sensitivity: clamp01(num(b.sensitivity, d.bands.sensitivity)),
      silenceDb: Math.max(-100, Math.min(-30, num(b.silenceDb, d.bands.silenceDb ?? -60))),
      maxGainDb: Math.max(6, Math.min(60, num(b.maxGainDb, d.bands.maxGainDb ?? 24))),
      presenceRangeDb: Math.max(6, Math.min(30, num(b.presenceRangeDb, d.bands.presenceRangeDb ?? 14))),
    },
    masterAmount: clamp01(num(r.masterAmount, 1)),
    mappings,
    presets: (Array.isArray(r.presets) ? r.presets : []).map((p) => sanitisePreset(p)).filter((p): p is NonNullable<typeof p> => !!p),
    director: {
      mode: DIRECTOR_MODES.includes(dir.mode as DirectorSettings["mode"]) ? (dir.mode as DirectorSettings["mode"]) : "manual",
      style: typeof dir.style === "string" && allStyles.has(dir.style) ? dir.style : DEFAULT_STYLE_ID,
      assisted: perms(dir.assisted, d.director.assisted),
      automatic: perms(dir.automatic, d.director.automatic),
      energyBias: Math.max(-1, Math.min(1, num(dir.energyBias, 0))),
      palette: typeof dir.palette === "string" && dir.palette ? dir.palette : null,
      family,
      movement: clamp01(num(dir.movement, 1)),
      followSections: dir.followSections !== false,
      eventConfidence: clamp01(num(dir.eventConfidence, d.director.eventConfidence)),
      eventCooldownS: Math.max(1, Math.min(120, num(dir.eventCooldownS, d.director.eventCooldownS))),
    },
    styles,
    sectionLooks: sanitiseSectionLooks(r.sectionLooks),
    stopped: sanitiseStopped(r.stopped),
    phraseBars: r.phraseBars === 4 || r.phraseBars === 16 || r.phraseBars === 32 ? r.phraseBars : 8,
    energyHysteresis: Math.max(0, Math.min(0.1, num(r.energyHysteresis, 0.04))),
    energyDwellS: Math.max(0, Math.min(30, num(r.energyDwellS, 4))),
  };
}

/** A track's lighting preferences from its preparation record (null = none / unusable). Never throws. */
export function sanitiseTrackLighting(raw: unknown): TrackLightingMeta | null {
  if (!raw || typeof raw !== "object") return null;
  const o = obj(raw);
  const str = (k: string) => (typeof o[k] === "string" && o[k] ? (o[k] as string) : null);
  const out: TrackLightingMeta = {};
  if (str("style")) out.style = str("style");
  if (str("palette")) out.palette = str("palette");
  if (str("mappingPreset")) out.mappingPreset = str("mappingPreset");
  if (typeof o.energyAdjust === "number" && Number.isFinite(o.energyAdjust)) out.energyAdjust = Math.max(-0.3, Math.min(0.3, o.energyAdjust));
  if (o.movement === "normal" || o.movement === "reduced" || o.movement === "off") out.movement = o.movement;
  if (typeof o.automation === "boolean") out.automation = o.automation;
  const looks = sanitiseSectionLooks(o.sectionLooks);
  if (Object.keys(looks).length) out.sectionLooks = looks;
  if (Array.isArray(o.sections)) {
    const secs: UserSection[] = [];
    for (const s of o.sections) {
      const x = obj(s);
      if (!SECTION_LABELS.includes(x.label as SectionLabel)) continue;
      const start = num(x.start, NaN);
      const end = num(x.end, NaN);
      if (!(start >= 0) || !(end > start)) continue;
      secs.push({ label: x.label as SectionLabel, start, end });
    }
    if (secs.length) out.sections = secs.sort((a, b) => a.start - b.start).slice(0, 256);
  }
  if (typeof o.updatedAt === "number") out.updatedAt = o.updatedAt;
  return Object.keys(out).length ? out : null;
}

/** On start-up: nothing reactive runs by itself (like sound-to-light) — the Director is Manual, mappings are off. */
export function atStartup(c: IntelligenceConfig): IntelligenceConfig {
  return { ...c, reactiveOn: false, director: { ...c.director, mode: "manual" } };
}
