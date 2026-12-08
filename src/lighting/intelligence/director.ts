/**
 * Intelligent Lighting Director — decision rules (Phase L3). Deterministic and explainable: the same analysis frame,
 * style and settings always give the same look, and every look carries the reasons it was chosen. No trained
 * model, no cloud service, no network.
 *
 * Rules, highest first:
 *   1. Known section with an assigned look (Musical Structure) — user-confirmed or analysed above the confidence threshold.
 *   2. Drop (known, or inferred above the threshold, within 8 bars) → the style's drop behaviour.
 *   3. Breakdown (section, or inferred until recovery / drop) → the style's breakdown behaviour.
 *   4. Build (section, anticipated drop, or energy building) → the energy look with intensity ramping up.
 *   5. Energy level (with the style's energy response) → that level's look.
 *   Modifiers: vocal-dominant (separated stems only) → the style's vocal palette, softer;
 *              user palette / effect family / movement settings; the track's own preferences.
 *
 * The Director only CHOOSES existing things (palettes, L2 effects, scenes, effect presets, a brightness); it never
 * writes DMX. LightingPerformance.automate() applies the choice through the normal safety path.
 */
import { effectDef, type EffectSettings, type EffectType } from "../performance/effects";
import { ENERGY_STATES, SECTION_NAMES, type AnalysisFrame, type DirectorSettings, type EnergyLevel, type LightingStyle, type MusicEvent, type SectionLook, type TrackLightingMeta } from "./types";

export interface DirectorLook {
  /** Identity for "did the look change" (continuous tuning doesn't change it). */
  key: string;
  palette: string | null;
  effects: { type: EffectType; settings: Partial<EffectSettings> }[];
  /** 0..1 brightness, null = leave it. */
  brightness: number | null;
  scene: string | null;
  effectPreset: string | null;
  /** 0..1 intensity the Director's effects are tuned to. */
  intensity: number;
  /** Fade for applying it (ms). */
  fadeMs: number;
  /** Changes follow the style's timing unless urgent (events). */
  urgent: boolean;
  reasons: string[];
  /** Short label (dashboard / LEDs). */
  label: string;
}

export interface DecisionInput {
  frame: AnalysisFrame;
  style: LightingStyle;
  settings: DirectorSettings;
  /** Section looks: the track's own, then the global ones. */
  sectionLooks: Partial<Record<string, SectionLook>>;
  track: TrackLightingMeta | null;
  /** At least one calibrated, enabled moving head is in the Director's fixtures. */
  canMove: boolean;
  /** Recent events (newest last) — the Director remembers drops / breakdowns for a few bars. */
  recent: readonly MusicEvent[];
  now: number;
  /** Energy level to use instead of the measured one (Suggest: "next suggestion" cycles through these). */
  levelOverride?: EnergyLevel | null;
}

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);
const fmtPct = (v: number) => `${Math.round(v * 100)}%`;

/** Vocals clearly lead (separated stems only — never guessed from frequency bands). */
export function vocalDominant(f: AnalysisFrame): boolean {
  const v = f.stems.vocals;
  if (v.level === null || v.availability !== "ready" && v.availability !== "partial") return false;
  const others = Math.max(f.stems.drums.level ?? 0, f.stems.bass.level ?? 0, f.stems.instruments.level ?? 0);
  return v.level >= 0.5 && v.level >= others * 1.2;
}

/** The energy level after the style's energy response (0 = always medium, 1 = follow fully). */
export function styledLevel(level: EnergyLevel, response: number): EnergyLevel {
  const mid = ENERGY_STATES.indexOf("medium");
  const i = ENERGY_STATES.indexOf(level);
  return ENERGY_STATES[Math.max(0, Math.min(ENERGY_STATES.length - 1, Math.round(mid + (i - mid) * clamp01(response))))];
}

const familyOf = (t: EffectType) => effectDef(t)?.family;

export function decide(i: DecisionInput): DirectorLook {
  const { frame: f, style, settings } = i;
  const reasons: string[] = [];
  const barMs = f.timing.bpm ? (4 * 60000) / f.timing.bpm : 2000;
  const recent = (type: MusicEvent["type"], bars: number) => [...i.recent].reverse().find((e) => e.type === type && i.now - e.at <= bars * barMs && e.confidence >= settings.eventConfidence) ?? null;
  const sec = f.structure.current;
  const known = sec && (sec.source === "user" || sec.source === "analysed") && sec.confidence >= settings.eventConfidence ? sec : null;
  const movementOk = i.canMove && style.movement * settings.movement > 0.05 && i.track?.movement !== "off";

  // 1) Section look (Musical Structure).
  if (known && settings.followSections) {
    const sl = i.sectionLooks[known.label];
    if (sl && (sl.scene || sl.effectPreset || sl.palette)) {
      reasons.push(`${SECTION_NAMES[known.label]} section (${known.source === "user" ? "confirmed" : `analysed, ${fmtPct(known.confidence)}`}) → its assigned look`);
      const intensity = sl.intensity ?? style.looks[styledLevel(f.energy.level, style.energyResponse)].intensity;
      return finish({ palette: sl.palette ?? null, effects: [], brightness: null, scene: sl.scene ?? null, effectPreset: sl.effectPreset ?? null, intensity, fadeMs: sl.fadeMs, urgent: false, reasons, label: SECTION_NAMES[known.label] });
    }
  }

  // Energy level → base look.
  const measured = i.levelOverride ?? f.energy.level;
  let level = styledLevel(measured, style.energyResponse);
  reasons.push(i.levelOverride ? `Suggested alternative: ${level} energy look` : `Energy ${measured}${f.energy.trend !== "steady" ? ` (${f.energy.trend})` : ""} → ${level} look (${style.name})`);
  const drop = recent("drop", 8);
  const breakdown = !drop && (known?.label === "breakdown" || (recent("breakdown", 32) && !recent("recovery", 32))) ? true : false;
  const building = !drop && !breakdown && (known?.label === "build" || f.energy.trend === "building" || (f.structure.next?.label === "drop" && (f.structure.barsToNext ?? 99) <= 8));
  let look = style.looks[level];
  let intensity = look.intensity;
  let brightness = style.brightnessMin + (style.brightnessMax - style.brightnessMin) * look.brightness;
  let urgent = false;
  let label = `${level[0].toUpperCase()}${level.slice(1)} energy`;
  let effects: EffectType[] = [...look.effects];
  let speed = look.speed;
  let scene: string | null = null;

  // 2) Drop.
  if (drop && style.dropBehaviour !== "none") {
    urgent = i.now - drop.at < barMs;
    label = "Drop";
    if (style.dropBehaviour === "scene" && style.dropScene) {
      scene = style.dropScene;
      reasons.push(`Drop (${drop.timing === "detected" ? "inferred after it happened" : drop.source}, ${fmtPct(drop.confidence)}) → the style's drop scene`);
    } else {
      level = "peak";
      look = style.looks.peak;
      effects = ["dropAccent", ...look.effects.filter((t) => familyOf(t) === "colour")];
      intensity = 1;
      brightness = style.brightnessMax;
      speed = Math.min(look.speed, 4);
      reasons.push(`Drop (${drop.timing === "detected" ? "inferred after it happened" : drop.source}, ${fmtPct(drop.confidence)}) → coordinated colour and brightness accent`);
    }
  } else if (breakdown) {
    // 3) Breakdown.
    label = "Breakdown";
    if (style.breakdownBehaviour === "ambient") {
      look = style.looks.ambient;
      effects = [...look.effects];
      speed = look.speed;
      intensity = look.intensity;
      brightness = style.brightnessMin + (style.brightnessMax - style.brightnessMin) * look.brightness;
      reasons.push("Breakdown → ambient look");
    } else if (style.breakdownBehaviour === "dim") {
      brightness = Math.max(style.brightnessMin, brightness * style.breakdownLevel);
      intensity *= 0.6;
      speed *= 2;
      effects = effects.filter((t) => familyOf(t) !== "movement");
      reasons.push(`Breakdown → brightness ${fmtPct(style.breakdownLevel)}, slower, calmer effects, movement reduced`);
    } else reasons.push("Breakdown → hold the current look");
  } else if (building) {
    // 4) Build.
    const progress = known?.label === "build" && f.structure.progress !== null ? f.structure.progress : f.structure.next?.label === "drop" && f.structure.barsToNext !== null ? 1 - Math.min(1, f.structure.barsToNext / 8) : clamp01(f.energy.trendShort * 4);
    intensity = Math.min(1, look.intensity * (0.6 + 0.6 * progress));
    if (progress > 0.5) speed = Math.max(0.5, speed / 2);
    label = "Build";
    reasons.push(`Build (${known?.label === "build" ? `${known.source} section` : f.structure.next?.label === "drop" ? "drop anticipated" : "energy rising"}) → effect intensity ${fmtPct(intensity)}`);
  }

  // Modifiers.
  let palette: string | null = look.palette;
  if (settings.palette) {
    palette = settings.palette;
    reasons.push("Palette chosen by you");
  } else if (i.track?.palette) {
    palette = i.track.palette;
    reasons.push("Palette from this track's lighting preferences");
  } else if (vocalDominant(f) && style.vocalPalette && !drop) {
    palette = style.vocalPalette;
    intensity *= 0.75;
    reasons.push("Vocals lead (separated stems) → softer vocal palette");
  }
  if (settings.family) {
    const pick = effects.find((t) => familyOf(t) === settings.family) ?? null;
    if (pick) effects = [pick, ...effects.filter((t) => t !== pick)];
    reasons.push(`Effect family preference: ${settings.family}`);
  }
  // Complexity: one colour-ish effect, + a brightness effect (2), + movement (3).
  const drives = (t: EffectType) => effectDef(t)?.drives ?? {};
  const colourFx = effects.find((t) => drives(t).colour);
  const brightFx = effects.find((t) => drives(t).dimmer && !drives(t).colour) ?? effects.find((t) => drives(t).dimmer);
  const chosen: EffectType[] = [];
  if (colourFx) chosen.push(colourFx);
  if (style.complexity >= 2 && brightFx && brightFx !== colourFx) chosen.push(brightFx);
  if (style.complexity >= 3 || settings.family === "movement") {
    if (movementOk && !breakdown) {
      const pat = style.movementPatterns[(ENERGY_STATES.indexOf(level) + (drop ? 1 : 0)) % Math.max(1, style.movementPatterns.length)];
      if (pat) {
        chosen.push(pat);
        reasons.push(`Movement: ${effectDef(pat)?.label ?? pat} at ${fmtPct(style.movement * settings.movement)} size (calibrated heads only)`);
      }
    }
  }
  if (i.track?.movement === "off") reasons.push("This track's preferences: no movement");
  const moveSize = clamp01(style.movement * settings.movement * (i.track?.movement === "reduced" ? 0.5 : 1));
  const fx = chosen.map((type) => {
    const s: Partial<EffectSettings> = { speed: { unit: "beats", value: speed }, intensity };
    if (familyOf(type) === "movement") {
      s.speed = { unit: "beats", value: Math.max(4, speed * 4) };
      s.movement = { centrePan: 0.5, centreTilt: 0.5, ampPan: 0.15 + 0.6 * moveSize, ampTilt: 0.1 + 0.4 * moveSize, smoothing: 0.6 };
    }
    if (type === "dropAccent") s.durationMs = Math.round(barMs * 4);
    return { type, settings: s };
  });
  return finish({ palette, effects: fx, brightness: clamp01(brightness), scene, effectPreset: null, intensity: clamp01(intensity), fadeMs: urgent ? Math.min(style.fadeMs, 300) : style.fadeMs, urgent, reasons, label });
}

function finish(l: Omit<DirectorLook, "key">): DirectorLook {
  const key = JSON.stringify([l.palette, l.scene, l.effectPreset, l.effects.map((e) => [e.type, e.settings.speed?.value ?? null]), l.brightness === null ? null : Math.round(l.brightness * 10)]);
  return { ...l, key };
}

/** Alternatives for "next suggested look": the other energy levels' looks, nearest first. */
export function alternativeLevels(current: EnergyLevel): EnergyLevel[] {
  const i = ENERGY_STATES.indexOf(current);
  return [...ENERGY_STATES].filter((s) => s !== current).sort((a, b) => Math.abs(ENERGY_STATES.indexOf(a) - i) - Math.abs(ENERGY_STATES.indexOf(b) - i));
}
