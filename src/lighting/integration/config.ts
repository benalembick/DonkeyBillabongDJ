/**
 * Lighting Phase L5B: sanitising the stored DJ-lighting integration configuration. Anything unknown or out of
 * range falls back to the safe default (integration off, Auto DJ lighting disabled, triggers off).
 */
import { SECTION_LABELS, type SectionLabel } from "../intelligence/types";
import { sanitisePreset } from "./presets";
import {
  AUTO_DJ_LIGHTING_MODES,
  BLEND_CURVES,
  BLEND_SOURCES,
  DECK_FOCUS,
  DEFAULT_INTEGRATION,
  END_BEHAVIOURS,
  FALLBACKS,
  STOP_BEHAVIOURS,
  TRANSITION_LANE_PARAMS,
  TRIGGER_ACTIONS,
  TRIGGER_EVENTS,
  TRIGGER_MIN_COOLDOWN_MS,
  TRIGGER_MIN_FADE_MS,
  DISCRETE_LANES,
  type BlendGroupLighting,
  type IntegrationConfig,
  type LightingTrigger,
  type TransitionLighting,
  type TransitionLightingLane,
} from "./types";
import type { Keyframe } from "../show/types";
import { DEFAULT_SET_LIGHTING, SET_LIGHTING_MODES, type SetLightingSettings } from "./setLighting";
import { MAX_SESSIONS, MAX_SESSION_EVENTS, MAX_SESSION_SYNC, type CombinedSession, type SessionEvent, type SessionSync, type SetLightingRecord } from "./types";

const pick = <T extends string>(list: readonly T[], v: unknown, d: T): T => (list.includes(v as T) ? (v as T) : d);
const num = (v: unknown, lo: number, hi: number, d: number): number => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
const str = (v: unknown, max = 80): string | null => (typeof v === "string" && v ? v.slice(0, max) : null);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x).slice(0, 64) : []);
const MAX_TRIGGERS = 128;

export function sanitiseTrigger(raw: unknown, i = 0): LightingTrigger | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Partial<LightingTrigger>;
  const event = pick(TRIGGER_EVENTS, r.event, "hotcue");
  return {
    id: str(r.id, 64) ?? `trg-${Date.now().toString(36)}-${i}`,
    name: (str(r.name, 60) ?? "Trigger").trim() || "Trigger",
    enabled: r.enabled === true,
    event,
    deck: r.deck === null || r.deck === undefined ? null : num(r.deck, 0, 3, 0),
    trackRef: str(r.trackRef, 512),
    setId: str(r.setId, 128),
    cue: r.cue === null || r.cue === undefined ? null : Math.round(num(r.cue, 0, 15, 0)),
    stem: r.stem === null || r.stem === undefined ? null : Math.round(num(r.stem, 0, 3, 0)),
    section: SECTION_LABELS.includes(r.section as SectionLabel) ? (r.section as SectionLabel) : null,
    groupId: str(r.groupId, 128),
    action: pick(TRIGGER_ACTIONS, r.action, "look"),
    value: str(r.value, 128),
    intensity: num(r.intensity, 0, 1, 1),
    quantiseBeats: [0, 0.25, 0.5, 1, 2, 4, 8, 16].includes(Number(r.quantiseBeats)) ? Number(r.quantiseBeats) : 0,
    durationBeats: num(r.durationBeats, 0, 256, 0),
    fadeInMs: num(r.fadeInMs, TRIGGER_MIN_FADE_MS, 10000, 300),
    fadeOutMs: num(r.fadeOutMs, TRIGGER_MIN_FADE_MS, 20000, 600),
    cooldownMs: num(r.cooldownMs, TRIGGER_MIN_COOLDOWN_MS, 60000, 1000),
    priority: Math.round(num(r.priority, 0, 100, 50)),
    minConfidence: num(r.minConfidence, 0, 1, 0.6),
    release: r.release === "hold" ? "hold" : "release",
  };
}

function sanitiseKeys(raw: unknown, discrete: boolean): Keyframe[] {
  if (!Array.isArray(raw)) return [];
  const out: Keyframe[] = [];
  for (const q of raw) {
    if (!q || typeof q !== "object") continue;
    const k = q as Keyframe;
    if (!Number.isFinite(k.t)) continue;
    const v = discrete ? (typeof k.v === "string" && k.v ? k.v.slice(0, 128) : null) : Number.isFinite(Number(k.v)) ? Math.max(0, Math.min(1, Number(k.v))) : null;
    if (v === null) continue;
    out.push({ t: Math.max(0, Math.min(1, k.t)), v, interp: discrete ? "hold" : (["hold", "linear", "smooth", "easeIn", "easeOut", "easeInOut"] as const).includes(k.interp) ? k.interp : "linear" });
  }
  out.sort((a, b) => a.t - b.t);
  return out.filter((k, i) => i === 0 || k.t !== out[i - 1].t).slice(0, 256);
}

export function sanitiseTransitionLighting(raw: unknown): TransitionLighting | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Partial<TransitionLighting>;
  const lanes: TransitionLightingLane[] = [];
  for (const [i, l] of (Array.isArray(r.lanes) ? r.lanes : []).entries()) {
    if (!l || typeof l !== "object") continue;
    const param = pick(TRANSITION_LANE_PARAMS, (l as TransitionLightingLane).param, "brightness");
    lanes.push({ id: str((l as TransitionLightingLane).id, 64) ?? `tl-${i}`, param, groupId: str((l as TransitionLightingLane).groupId, 128), keyframes: sanitiseKeys((l as TransitionLightingLane).keyframes, DISCRETE_LANES.has(param)), enabled: (l as TransitionLightingLane).enabled !== false });
  }
  return { enabled: r.enabled === true, presetId: str(r.presetId, 64) ?? "smooth-colour", lanes: lanes.slice(0, 32), groups: strs(r.groups), endBehaviour: pick(END_BEHAVIOURS, r.endBehaviour, "incoming"), ...(r.movement === "hold" || r.movement === "handover" ? { movement: r.movement } : {}), ...(r.suppressTriggers === true ? { suppressTriggers: true } : {}) };
}

function sanitiseSetSettings(raw: unknown): SetLightingSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<SetLightingSettings>;
  const d = DEFAULT_SET_LIGHTING;
  const modes = Array.isArray(r.modes) ? r.modes.filter((m) => SET_LIGHTING_MODES.includes(m)) : d.modes;
  const min = num(r.brightness?.min, 0, 1, d.brightness.min);
  return {
    modes: modes.length ? [...new Set(modes)] : d.modes,
    style: str(r.style, 64),
    groups: strs(r.groups),
    palettes: strs(r.palettes),
    effects: (Array.isArray(r.effects) ? strs(r.effects) : d.effects) as SetLightingSettings["effects"],
    brightness: { min, max: Math.max(min, num(r.brightness?.max, 0.05, 1, d.brightness.max)) },
    movement: r.movement === true,
    transitionPreset: str(r.transitionPreset, 64) ?? "auto",
    drop: { sceneId: str(r.drop?.sceneId, 128), boost: num(r.drop?.boost, 0, 0.5, d.drop.boost) },
    breakdown: { sceneId: str(r.breakdown?.sceneId, 128), dim: num(r.breakdown?.dim, 0, 1, d.breakdown.dim) },
  };
}

function sanitiseSets(raw: unknown): Record<string, SetLightingRecord> {
  const out: Record<string, SetLightingRecord> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [id, v] of Object.entries(raw).slice(0, 64)) {
    if (!v || typeof v !== "object") continue;
    const r = v as Partial<SetLightingRecord>;
    const shows: Record<string, string> = {};
    for (const [ref, sid] of Object.entries(r.shows ?? {})) if (typeof sid === "string" && sid) shows[ref] = sid;
    const transitions: Record<string, NonNullable<ReturnType<typeof sanitiseTransitionLighting>>> = {};
    for (const [k, tl] of Object.entries(r.transitions ?? {})) {
      const x = sanitiseTransitionLighting(tl);
      if (x && k.includes(">")) transitions[k] = x;
    }
    out[id] = { setId: id, setName: str(r.setName, 120) ?? "Set", generatedAt: num(r.generatedAt, 0, 1e15, 0), settings: sanitiseSetSettings(r.settings), shows, transitions, summary: strs(r.summary).slice(0, 20) };
  }
  return out;
}

/** Blend Steering Group lighting (absent / invalid → undefined: the group behaves exactly as before). */
export function sanitiseBlendGroupLighting(raw: unknown): BlendGroupLighting | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Partial<BlendGroupLighting>;
  return {
    enabled: r.enabled === true,
    presetId: str(r.presetId, 64) ?? "smooth-colour",
    colour: pick(["preset", "blend", "exchange", "hold"] as const, r.colour, "preset"),
    brightness: pick(["preset", "steady", "dip", "lift"] as const, r.brightness, "preset"),
    effects: pick(["preset", "keep", "ease"] as const, r.effects, "preset"),
    reactive: pick(["preset", "keep", "ease"] as const, r.reactive, "preset"),
    movement: pick(["preset", "handover", "hold"] as const, r.movement, "preset"),
    directorStyle: str(r.directorStyle, 64),
    triggers: r.triggers === "suppressed" ? "suppressed" : "normal",
  };
}

/** A group's lighting as transition lighting (lanes override the preset only where the group says so). */
export function groupTransitionLighting(g: BlendGroupLighting): TransitionLighting {
  const lanes: TransitionLightingLane[] = [];
  const lane = (id: string, param: TransitionLightingLane["param"], keyframes: Keyframe[]) => lanes.push({ id, param, groupId: null, keyframes, enabled: true });
  if (g.brightness === "steady") lane("bg-b", "brightness", [{ t: 0, v: 1, interp: "linear" }, { t: 1, v: 1, interp: "linear" }]);
  if (g.brightness === "dip") lane("bg-b", "brightness", [{ t: 0, v: 1, interp: "smooth" }, { t: 0.5, v: 0.6, interp: "smooth" }, { t: 1, v: 1, interp: "smooth" }]);
  if (g.brightness === "lift") lane("bg-b", "brightness", [{ t: 0, v: 0.8, interp: "smooth" }, { t: 1, v: 1, interp: "smooth" }]);
  if (g.colour === "blend") lane("bg-c", "colourBlend", [{ t: 0, v: 0, interp: "linear" }, { t: 1, v: 1, interp: "linear" }]);
  if (g.colour === "exchange") lane("bg-c", "colourBlend", [{ t: 0, v: 0, interp: "hold" }, { t: 0.5, v: 1, interp: "hold" }]);
  if (g.colour === "hold") lane("bg-c", "colourBlend", [{ t: 0, v: 0, interp: "hold" }, { t: 1, v: 1, interp: "hold" }]);
  if (g.effects === "keep") lane("bg-f", "fxIntensity", [{ t: 0, v: 1, interp: "linear" }, { t: 1, v: 1, interp: "linear" }]);
  if (g.effects === "ease") lane("bg-f", "fxIntensity", [{ t: 0, v: 1, interp: "smooth" }, { t: 0.5, v: 0.5, interp: "smooth" }, { t: 1, v: 1, interp: "smooth" }]);
  if (g.reactive === "keep") lane("bg-r", "rxDepth", [{ t: 0, v: 1, interp: "linear" }, { t: 1, v: 1, interp: "linear" }]);
  if (g.reactive === "ease") lane("bg-r", "rxDepth", [{ t: 0, v: 1, interp: "smooth" }, { t: 0.5, v: 0.5, interp: "smooth" }, { t: 1, v: 1, interp: "smooth" }]);
  if (g.directorStyle) lane("bg-d", "directorStyle", [{ t: 0.5, v: g.directorStyle, interp: "hold" }]);
  return { enabled: g.enabled, presetId: g.presetId, lanes, groups: [], endBehaviour: "incoming", ...(g.movement !== "preset" ? { movement: g.movement } : {}), ...(g.triggers === "suppressed" ? { suppressTriggers: true } : {}) };
}

const finite = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Combined recordings: shape-checked, capped (events / sync points / sessions). */
export function sanitiseSessions(raw: unknown): CombinedSession[] {
  if (!Array.isArray(raw)) return [];
  const out: CombinedSession[] = [];
  for (const s of raw.slice(0, MAX_SESSIONS)) {
    if (!s || typeof s !== "object") continue;
    const x = s as Partial<CombinedSession>;
    const id = str(x.id, 64);
    if (!id) continue;
    const events: SessionEvent[] = (Array.isArray(x.events) ? x.events : [])
      .slice(0, MAX_SESSION_EVENTS)
      .filter((e): e is SessionEvent => !!e && typeof e === "object" && finite((e as SessionEvent).at) !== null && typeof (e as SessionEvent).kind === "string")
      .map((e) => ({ at: e.at, beat: finite(e.beat), kind: e.kind.slice(0, 40), deck: finite(e.deck), ref: typeof e.ref === "string" ? e.ref.slice(0, 200) : null, ...(typeof e.detail === "string" ? { detail: e.detail.slice(0, 80) } : {}) }));
    const sync: SessionSync[] = (Array.isArray(x.sync) ? x.sync : [])
      .slice(0, MAX_SESSION_SYNC)
      .filter((p): p is SessionSync => !!p && typeof p === "object" && finite((p as SessionSync).at) !== null)
      .map((p) => ({ at: p.at, mono: finite(p.mono) ?? 0, beat: finite(p.beat), master: finite(p.master), bpm: finite(p.bpm), decks: (Array.isArray(p.decks) ? p.decks : []).slice(0, 4).map((d) => [typeof d?.[0] === "string" ? d[0] : null, finite(d?.[1]), d?.[2] === true] as [string | null, number | null, boolean]), autoDj: typeof p.autoDj === "string" ? p.autoDj.slice(0, 16) : "OFF" }));
    const a = x.audio as CombinedSession["audio"] | undefined;
    out.push({
      id,
      name: str(x.name, 80) ?? "Performance",
      createdAt: finite(x.createdAt) ?? 0,
      durationMs: Math.max(0, finite(x.durationMs) ?? 0),
      audio: a && a.kind === "file" && typeof a.name === "string" ? { kind: "file", name: a.name.slice(0, 200), ...(typeof a.path === "string" ? { path: a.path.slice(0, 1000) } : {}), ...(typeof a.recordingId === "string" ? { recordingId: a.recordingId.slice(0, 80) } : {}), offsetMs: finite(a.offsetMs) ?? 0 } : { kind: "none" },
      lightingShowId: str(x.lightingShowId, 64) ?? null,
      events,
      sync,
      pauses: (Array.isArray(x.pauses) ? x.pauses : []).slice(0, 200).filter((p) => finite(p?.at) !== null).map((p) => ({ at: p.at, until: finite(p.until) })),
      truncated: x.truncated === true,
      resolutionMs: finite(x.resolutionMs) ?? 25,
    });
  }
  return out;
}

export function sanitiseIntegration(raw: unknown): IntegrationConfig {
  const d = DEFAULT_INTEGRATION;
  if (!raw || typeof raw !== "object") return structuredClone(d);
  const r = raw as Partial<IntegrationConfig>;
  const a = (r.autoDj ?? {}) as Partial<IntegrationConfig["autoDj"]>;
  const k = (r.decks ?? {}) as Partial<IntegrationConfig["decks"]>;
  const b = (r.blend ?? {}) as Partial<IntegrationConfig["blend"]>;
  const lat = (r.latency ?? {}) as Partial<IntegrationConfig["latency"]>;
  const pair = Array.isArray(k.pair) && k.pair.length === 2 ? ([num(k.pair[0], 0, 3, 0), num(k.pair[1], 0, 3, 1)] as [number, number]) : d.decks.pair;
  const customPresets = (Array.isArray(r.customPresets) ? r.customPresets : []).map(sanitisePreset).filter((p): p is NonNullable<typeof p> => !!p).slice(0, 32);
  const triggers = (Array.isArray(r.triggers) ? r.triggers : []).map((t, i) => sanitiseTrigger(t, i)).filter((t): t is LightingTrigger => !!t).slice(0, MAX_TRIGGERS);
  const unis: Record<string, number> = {};
  if (lat.universes && typeof lat.universes === "object") for (const [u, v] of Object.entries(lat.universes)) if (/^\d+$/.test(u)) unis[u] = num(v, 0, 250, 0);
  return {
    version: 1,
    enabled: r.enabled === true,
    autoDj: {
      mode: pick(AUTO_DJ_LIGHTING_MODES, a.mode, d.autoDj.mode),
      stopBehaviour: pick(STOP_BEHAVIOURS, a.stopBehaviour, d.autoDj.stopBehaviour),
      fallback: pick(FALLBACKS, a.fallback, d.autoDj.fallback),
      allowReactive: a.allowReactive === true,
      allowIntelligent: a.allowIntelligent === true,
      allowMovement: a.allowMovement === true,
      presetId: str(a.presetId, 64) ?? d.autoDj.presetId,
    },
    decks: { focus: pick(DECK_FOCUS, k.focus, d.decks.focus), pair: pair[0] === pair[1] ? d.decks.pair : pair, deckGroups: [0, 1, 2, 3].map((i) => strs(Array.isArray(k.deckGroups) ? k.deckGroups[i] : [])) },
    blend: { source: pick(BLEND_SOURCES, b.source, d.blend.source), curve: pick(BLEND_CURVES, b.curve, d.blend.curve) },
    groups: strs(r.groups),
    triggersEnabled: r.triggersEnabled === true,
    triggers,
    customPresets,
    sets: sanitiseSets(r.sets),
    sessions: sanitiseSessions(r.sessions),
    latency: { artnet: num(lat.artnet, 0, 250, 0), sacn: num(lat.sacn, 0, 250, 0), usb: num(lat.usb, 0, 250, 0), universes: unis },
  };
}
