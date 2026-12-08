/**
 * Lighting Phase L5C: AI Set Studio lighting preparation — LOCAL, explainable generation (no cloud service).
 *
 * From an existing prepared DJ set (track order, prepared sections, beat grids, energy, track lighting
 * preferences, saved transitions) this builds ordinary, editable Show Studio content:
 *
 *  - one TRACK show per set track (mode "track", tied to the track's library ref): colour, brightness, effect,
 *    Director and — only when permitted — movement clips per musical section, with section markers. A track show
 *    follows its deck's real position, so the set's lighting resolves from ACTUAL DJ progress: extended,
 *    looped, shortened, skipped or reordered tracks simply play (or don't play) their own show — a skipped
 *    track's show can never continue on its own, and tempo changes / variable transitions need no set clock.
 *  - transition lighting per consecutive pair (keyed by the two track refs), used by Auto DJ lighting in
 *    Set Show / Hybrid mode when the pair has no Transition Lab lighting of its own.
 *
 * The "planned arrangement timeline" for editing / rehearsal is the set order × each track's show — every show
 * opens in the Show Studio arrangement editor. Nothing here modifies the DJ set, generates raw DMX, arms output
 * or replaces an existing saved set lighting without an explicit choice.
 */
import type { EffectType } from "../performance/effects";
import type { SectionInfo, SectionLabel, TrackLightingMeta } from "../intelligence/types";
import { newClip, newShow, newShowId, newTrack, target } from "../show/model";
import { BEATS_PER_BAR, LIMITS, type LightingClip, type LightingShow, type ShowMarker, type ShowTarget } from "../show/types";
import type { TransitionLighting } from "./types";

export const SET_LIGHTING_MODES = ["consistent", "energy", "personality"] as const;
export type SetLightingMode = (typeof SET_LIGHTING_MODES)[number];
export const SET_LIGHTING_MODE_LABELS: Record<SetLightingMode, string> = { consistent: "Consistent Style", energy: "Energy Journey", personality: "Track Personality" };
export const SET_LIGHTING_MODE_HELP: Record<SetLightingMode, string> = {
  consistent: "One style and palette across the whole set.",
  energy: "Brightness, effects and palette follow the planned energy of each track and section.",
  personality: "Each track's own lighting preferences and structure, with coherent transitions between them.",
};

/** Effects the generator may use by default: slow, non-flashing, no movement. */
export const SAFE_SET_EFFECTS: EffectType[] = ["colourFade", "colourWave", "sine", "chase", "paletteChase", "buildUp"];

export interface SetLightingSettings {
  /** Combinable generation approaches (at least one). */
  modes: SetLightingMode[];
  /** Director style (null = the Director's current / each track's). */
  style: string | null;
  /** Fixture groups the generated shows target (empty = all fixtures). */
  groups: string[];
  /** Preferred palettes, low → high energy (empty = built-in choice). */
  palettes: string[];
  effects: EffectType[];
  brightness: { min: number; max: number };
  movement: boolean;
  /** Transition preset for all pairs, or "auto" (chosen from the energy change). */
  transitionPreset: string;
  drop: { sceneId: string | null; boost: number };
  breakdown: { sceneId: string | null; dim: number };
}

export const DEFAULT_SET_LIGHTING: SetLightingSettings = {
  modes: ["energy"],
  style: null,
  groups: [],
  palettes: [],
  effects: [...SAFE_SET_EFFECTS],
  brightness: { min: 0.35, max: 1 },
  movement: false,
  transitionPreset: "auto",
  drop: { sceneId: null, boost: 0.15 },
  breakdown: { sceneId: null, dim: 0.35 },
};

/** One set track as the generator sees it (built from the set + preparation records; read-only). */
export interface SetTrackInput {
  slotId: string;
  ref: string;
  title: string;
  bpm: number | null;
  /** Seconds of the grid's first beat. */
  firstBeat: number;
  durationSec: number | null;
  hasGrid: boolean;
  /** Prepared sections (seconds; user-confirmed / analysed). */
  sections: SectionInfo[];
  /** Planned energy 1..10 (slot target, else the track's), null = unknown. */
  energy: number | null;
  meta: TrackLightingMeta | null;
}

export interface SetLightingEnv {
  palette(id: string): string[] | null;
  styleExists(id: string): boolean;
  sceneExists(id: string): boolean;
  /** Fixture groups with calibrated moving heads (movement only targets those). */
  movementGroups: string[];
  allGroup: string;
}

export interface GeneratedTrack {
  slotId: string;
  ref: string;
  title: string;
  show: LightingShow | null;
  notes: string[];
}
export interface GeneratedTransition {
  key: string;
  outRef: string;
  inRef: string;
  lighting: TransitionLighting;
  why: string;
}
export interface SetLightingPlan {
  tracks: GeneratedTrack[];
  transitions: GeneratedTransition[];
  summary: string[];
}

/** Built-in palette choice per energy band when the user picked none (ids from performance/colours.ts). */
const ENERGY_PALETTES = ["ocean", "sunset", "fire"];
const pairKey = (a: string, b: string) => `${a}>${b}`;
export const transitionKey = pairKey;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const band = (e: number | null): 0 | 1 | 2 => (e === null ? 1 : e < 4.5 ? 0 : e < 7.5 ? 1 : 2);

/** Section energy relative to the track: breakdowns / intros quieter, drops / choruses louder. */
const SECTION_LEVEL: Record<SectionLabel, number> = { intro: 0.55, verse: 0.7, preChorus: 0.8, chorus: 0.95, build: 0.8, drop: 1, breakdown: 0.45, bridge: 0.6, instrumental: 0.75, outro: 0.5, unknown: 0.75 };

export function generateSetLighting(tracks: readonly SetTrackInput[], settingsIn: Partial<SetLightingSettings>, env: SetLightingEnv): SetLightingPlan {
  const s: SetLightingSettings = { ...DEFAULT_SET_LIGHTING, ...settingsIn, brightness: { ...DEFAULT_SET_LIGHTING.brightness, ...settingsIn.brightness }, drop: { ...DEFAULT_SET_LIGHTING.drop, ...settingsIn.drop }, breakdown: { ...DEFAULT_SET_LIGHTING.breakdown, ...settingsIn.breakdown } };
  const modes = new Set(s.modes.length ? s.modes : (["energy"] as SetLightingMode[]));
  const bmin = clamp(s.brightness.min, 0, 1);
  const bmax = clamp(Math.max(s.brightness.max, bmin), 0.05, 1);
  const tgt: ShowTarget = target(s.groups.length ? s.groups : [env.allGroup]);
  const out: GeneratedTrack[] = [];
  const summary: string[] = [];
  const palettesFor = (t: SetTrackInput): { id: string | null; colours: string[]; why: string } => {
    if (modes.has("personality") && t.meta?.palette) {
      const c = env.palette(t.meta.palette);
      if (c?.length) return { id: t.meta.palette, colours: c, why: `the track's own palette` };
    }
    if (modes.has("consistent") && !modes.has("energy")) {
      const id = s.palettes[0] ?? ENERGY_PALETTES[1];
      return { id, colours: env.palette(id) ?? ["#ffffff"], why: "the set's palette (Consistent Style)" };
    }
    const list = s.palettes.length ? s.palettes : ENERGY_PALETTES;
    const id = list[Math.min(list.length - 1, Math.round((band(t.energy) / 2) * (list.length - 1)))];
    return { id, colours: env.palette(id) ?? ["#ffffff"], why: `energy ${t.energy ?? "?"} → palette "${id}"` };
  };
  const styleFor = (t: SetTrackInput): string | null => {
    if (modes.has("personality") && t.meta?.style && env.styleExists(t.meta.style)) return t.meta.style;
    if (s.style && env.styleExists(s.style)) return s.style;
    return null;
  };

  tracks.forEach((t) => {
    const notes: string[] = [];
    if (!t.hasGrid || !t.bpm) {
      out.push({ slotId: t.slotId, ref: t.ref, title: t.title, show: null, notes: ["No beat grid — no track show generated (the fallback lighting will be used; audio is unaffected)."] });
      return;
    }
    const beatsPerSec = t.bpm / 60;
    const toBeat = (sec: number) => Math.max(0, Math.round((sec - t.firstBeat) * beatsPerSec * 4) / 4);
    const lenBeats = clamp(Math.ceil(((t.durationSec ?? 300) - t.firstBeat) * beatsPerSec / BEATS_PER_BAR) * BEATS_PER_BAR, 16, LIMITS.durationBeats);
    // Sections in beats; a track without prepared sections gets one "unknown" section (energy-level look).
    let secs = t.sections
      .filter((x) => x.start !== null && x.end !== null && x.end! > x.start!)
      .map((x) => ({ label: x.label, a: toBeat(x.start!), b: Math.min(lenBeats, toBeat(x.end!)), conf: x.confidence, src: x.source }))
      .filter((x) => x.b - x.a >= 1)
      .sort((x, y) => x.a - y.a);
    if (!secs.length) {
      secs = [{ label: "unknown", a: 0, b: lenBeats, conf: 0, src: "estimated" as never }];
      notes.push("No prepared sections — one look for the whole track.");
    }
    const pal = palettesFor(t);
    notes.push(`Colour: ${pal.why}.`);
    const style = styleFor(t);
    const trackEnergy = modes.has("energy") || (!modes.has("consistent") && !modes.has("personality")) ? (t.energy ?? 6) / 10 + (t.meta?.energyAdjust ?? 0) : 0.75;
    const colourTrack = newTrack(0, { name: "Colour", target: tgt });
    const levelTrack = newTrack(1, { name: "Brightness", target: tgt, priority: 1 });
    const fxTrack = newTrack(2, { name: "Effects", target: tgt, priority: 2 });
    const dirTrack = newTrack(3, { name: "Director", target: tgt, kind: "group" });
    const tracksOut = [colourTrack, levelTrack, fxTrack, dirTrack];
    const markers: ShowMarker[] = [];
    let fxUsed = 0;
    secs.forEach((sec, k) => {
      const len = sec.b - sec.a;
      markers.push({ id: newShowId("mk"), t: sec.a, label: sec.label === "unknown" ? "Section" : sec.label, section: sec.label, source: "track", provenance: sec.src === "user" ? "confirmed" : sec.src === "analysed" ? "analysed" : "estimated" });
      // Colour: palette entries rotate per section (a coherent family; drops take the brightest end).
      const ci = sec.label === "drop" || sec.label === "chorus" ? pal.colours.length - 1 : k % pal.colours.length;
      colourTrack.clips.push(newClip("colour", sec.a, len, { name: `${sec.label} colour`, data: { kind: "colour", colour: pal.colours[ci] ?? "#ffffff", paletteId: null } }));
      // Brightness from track × section energy, inside the configured limits.
      let lvl = clamp(trackEnergy, 0, 1) * SECTION_LEVEL[sec.label];
      if (sec.label === "drop") lvl += s.drop.boost;
      if (sec.label === "breakdown") lvl = Math.min(lvl, s.breakdown.dim + 0.1);
      const to = clamp(bmin + (bmax - bmin) * clamp(lvl, 0, 1), bmin, bmax);
      const from = sec.label === "build" ? clamp(to - 0.3, bmin, bmax) : to;
      levelTrack.clips.push(newClip("brightness", sec.a, len, { name: `${sec.label} level`, data: { kind: "brightness", from: Math.round(from * 100) / 100, to: Math.round(to * 100) / 100, curve: sec.label === "build" ? "smooth" : "linear" } }));
      // Effects: only allowed ones, only in energetic sections (none in breakdowns / intros / outros).
      const fxType: EffectType | null = sec.label === "build" && s.effects.includes("buildUp") ? "buildUp" : (sec.label === "drop" || sec.label === "chorus") ? (s.effects.find((e) => e !== "buildUp") ?? null) : null;
      if (fxType && (modes.has("energy") ? band(t.energy) >= 1 : true)) {
        fxTrack.clips.push(newClip("effect", sec.a, len, { name: `${sec.label} ${fxType}`, data: { kind: "effect", type: fxType, presetId: null, settings: { intensity: clamp(0.4 + 0.4 * lvl, 0.3, 0.85) } as never } }));
        fxUsed++;
      }
      // Scenes for drops / breakdowns when the performer chose them (must exist).
      if (sec.label === "drop" && s.drop.sceneId && env.sceneExists(s.drop.sceneId)) fxTrack.clips.push(newClip("scene", sec.a, Math.min(len, 16), { name: "Drop scene", data: { kind: "scene", sceneId: s.drop.sceneId } }));
      if (sec.label === "breakdown" && s.breakdown.sceneId && env.sceneExists(s.breakdown.sceneId)) fxTrack.clips.push(newClip("scene", sec.a, len, { name: "Breakdown scene", data: { kind: "scene", sceneId: s.breakdown.sceneId } }));
    });
    // Overlap rule: effect + scene clips on the same track must not overlap — keep them sorted, trim scenes in.
    fxTrack.clips = dedupe(fxTrack.clips);
    if (style) {
      dirTrack.clips.push(newClip("director", 0, lenBeats, { name: `Style: ${style}`, data: { kind: "director", style, energyBias: null, mode: null } }));
      notes.push(`Director style "${style}".`);
    } else tracksOut.pop();
    if (s.movement && env.movementGroups.length && t.meta?.movement !== "off") {
      const mv = newTrack(tracksOut.length, { name: "Movement", target: target(env.movementGroups), priority: 3 });
      for (const sec of secs) if (sec.label === "drop" || sec.label === "chorus") mv.clips.push(newClip("movement", sec.a, sec.b - sec.a, { name: "Movement", data: { kind: "movement", positionPresetId: null, effect: "circle", size: t.meta?.movement === "reduced" ? 0.25 : 0.45 } }));
      if (mv.clips.length) {
        tracksOut.push(mv);
        notes.push("Movement on drops / choruses (calibrated heads only).");
      }
    }
    notes.push(`${secs.length} section(s) · ${fxUsed} effect clip(s) · brightness ${Math.round(bmin * 100)}–${Math.round(bmax * 100)} %.`);
    const show = newShow({ name: `${t.title} — set lights`.slice(0, 80), category: "set", mode: "track", trackRef: t.ref, trackTitle: t.title, duration: lenBeats, follow: "audible", tags: ["set-generated"], tempo: { source: "master", bpm: t.bpm }, tracks: tracksOut, markers, description: notes.join(" ") }, 0);
    out.push({ slotId: t.slotId, ref: t.ref, title: t.title, show, notes });
  });

  // Transitions between consecutive set tracks (by stable refs: reordering regenerates them, never misapplies them).
  const transitions: GeneratedTransition[] = [];
  for (let i = 0; i + 1 < tracks.length; i++) {
    const a = tracks[i];
    const b = tracks[i + 1];
    const de = (b.energy ?? 6) - (a.energy ?? 6);
    const preset = s.transitionPreset !== "auto" ? s.transitionPreset : de >= 1.5 ? "build-release" : de <= -1.5 ? "breakdown" : modes.has("personality") ? "palette-exchange" : "smooth-colour";
    const why = s.transitionPreset !== "auto" ? "chosen preset" : de >= 1.5 ? `energy rises ${a.energy ?? "?"} → ${b.energy ?? "?"}` : de <= -1.5 ? `energy drops ${a.energy ?? "?"} → ${b.energy ?? "?"}` : "similar energy";
    transitions.push({ key: pairKey(a.ref, b.ref), outRef: a.ref, inRef: b.ref, why, lighting: { enabled: true, presetId: preset, lanes: [], groups: [...s.groups], endBehaviour: "incoming" } });
  }
  const made = out.filter((x) => x.show).length;
  summary.push(`${made} of ${tracks.length} track show(s) generated (${[...modes].map((m) => SET_LIGHTING_MODE_LABELS[m]).join(" + ")}).`);
  if (made < tracks.length) summary.push(`${tracks.length - made} track(s) without a beat grid use the fallback lighting.`);
  summary.push(`${transitions.length} transition(s): ${countBy(transitions.map((x) => x.lighting.presetId))}.`);
  if (!s.movement) summary.push("No movement (not permitted).");
  summary.push("The DJ set itself was not changed. Each show is editable in Show Studio; nothing is armed.");
  return { tracks: out, transitions, summary };
}

function dedupe(clips: LightingClip[]): LightingClip[] {
  const sorted = [...clips].sort((a, b) => a.start - b.start);
  const res: LightingClip[] = [];
  for (const c of sorted) {
    const prev = res[res.length - 1];
    if (prev && prev.start + prev.length > c.start) {
      // The later clip wins its range (Show Studio's overlap rule), the earlier is trimmed.
      prev.length = Math.max(0, c.start - prev.start);
      if (prev.length < 1) res.pop();
    }
    res.push(c);
  }
  return res;
}
function countBy(xs: string[]): string {
  const m = new Map<string, number>();
  for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1);
  return [...m].map(([k, n]) => `${n}× ${k}`).join(", ") || "none";
}

// ───────────── readiness (§30) ─────────────

export interface SetLightingReadinessRow {
  slotId: string;
  title: string;
  audio: "ready" | "missing";
  lighting: "ready" | "partial" | "missing" | "none";
  issues: string[];
}

export interface SetLightingReadinessEnv {
  showFor(ref: string): LightingShow | null;
  missing(showId: string): string[];
  unsupported(showId: string): string[];
  hasTransitionLighting(outRef: string, inRef: string): boolean;
  movingHeadsUncalibrated: number;
}

/**
 * Per-track lighting readiness, SEPARATE from audio readiness (a lighting gap never says the track can't play)
 * and from physical hardware (never "verified" here — that needs the hardware checklist).
 */
export function setLightingReadiness(tracks: readonly (SetTrackInput & { audioOk: boolean })[], env: SetLightingReadinessEnv): { rows: SetLightingReadinessRow[]; hardware: string } {
  const rows = tracks.map((t, i) => {
    const issues: string[] = [];
    if (!t.hasGrid) issues.push("no beat grid");
    if (!t.sections.length) issues.push("no prepared sections");
    if (!t.meta) issues.push("no track lighting preferences");
    const show = env.showFor(t.ref);
    if (!show) issues.push("no track / set show");
    else {
      for (const m of env.missing(show.id)) issues.push(`missing ${m}`);
      for (const u of env.unsupported(show.id)) issues.push(u);
    }
    const next = tracks[i + 1];
    if (next && !env.hasTransitionLighting(t.ref, next.ref)) issues.push("no transition lighting to the next track");
    const lighting: SetLightingReadinessRow["lighting"] = !show ? (t.meta ? "partial" : "none") : issues.some((x) => x.startsWith("missing")) ? "missing" : issues.length ? "partial" : "ready";
    return { slotId: t.slotId, title: t.title, audio: t.audioOk ? ("ready" as const) : ("missing" as const), lighting, issues };
  });
  const hardware = `Physical lighting not verified here${env.movingHeadsUncalibrated ? ` · ${env.movingHeadsUncalibrated} moving head(s) uncalibrated (movement is skipped on them)` : ""} — run the hardware checklist before a show.`;
  return { rows, hardware };
}

// ───────────── inputs from the set (read-only) ─────────────

export interface SetSlotLike {
  id: string;
  position: number;
  track: { ref: string; title: string; durationSec: number | null } | null;
  targetEnergy: number | null;
  actualEnergy: number | null;
}
export interface PrepLike {
  bpm: number | null;
  duration: number;
  beatGrid: { bpm: number; firstBeat: number } | null;
  sections: readonly { kind: string; start: number; end: number; confidence: number }[];
  lighting?: Record<string, unknown>;
}

/** The set's tracks in ORDER, with what the generator needs (nothing here writes to the set or the records). */
export function setTrackInputs(slots: readonly SetSlotLike[], prep: (ref: string) => PrepLike | undefined, sections: (user: unknown, analysed: PrepLike["sections"]) => SectionInfo[]): SetTrackInput[] {
  return [...slots]
    .sort((a, b) => a.position - b.position)
    .flatMap((s) => {
      if (!s.track) return [];
      const p = prep(s.track.ref);
      const meta = (p?.lighting as TrackLightingMeta | undefined) ?? null;
      const grid = p?.beatGrid ?? null;
      return [
        {
          slotId: s.id,
          ref: s.track.ref,
          title: s.track.title,
          bpm: grid?.bpm ?? p?.bpm ?? null,
          firstBeat: grid?.firstBeat ?? 0,
          durationSec: p?.duration || s.track.durationSec,
          hasGrid: !!grid && grid.bpm > 0,
          sections: sections(meta?.sections, p?.sections ?? []),
          energy: s.targetEnergy ?? s.actualEnergy,
          meta,
        },
      ];
    });
}
