/**
 * Lighting Show Studio model helpers (Phase L4): constructors, strict sanitising of everything loaded or imported
 * (unknown kinds dropped, numbers clamped, every list bounded), and structural edits shared by the UI, the
 * Launchpad and tests. Nothing here touches fixtures.
 */
import { isEffectType, type EffectSettings, type EffectType } from "../performance/effects";
import { keyIndex, sampleLane } from "./automation";
import { PARAMS, type ParamId } from "../performance/parameters";
import { isHex } from "../performance/types";
import { DIRECTOR_MODES, SECTION_LABELS, type DirectorMode, type SectionLabel } from "../intelligence/types";
import {
  CLIP_KINDS,
  DIRECTIONS,
  END_BEHAVIOURS,
  INTERPOLATIONS,
  LIMITS,
  RECORD_MODES,
  RECORD_QUANTISE,
  SHOW_CATEGORIES,
  SHOW_MODES,
  SHOW_SCHEMA,
  STEP_RESOLUTIONS,
  TRACK_COLOURS,
  TRACK_KINDS,
  autoParamMeta,
  defaultShowStudioConfig,
  isAutoParam,
  type AutomationLane,
  type ChainEntry,
  type ClipData,
  type ClipKind,
  type Interp,
  type Keyframe,
  type LauncherSlot,
  type LightingClip,
  type LightingPattern,
  type LightingPerformanceRecording,
  type LightingShow,
  type LightingStep,
  type LightingTrack,
  type PatternChain,
  type PatternLane,
  type RecordedAction,
  type ShowMarker,
  type ShowStudioConfig,
  type ShowTarget,
  type TrackKind,
} from "./types";

let seq = 0;
export const newShowId = (prefix: string): string => `${prefix}-${Date.now().toString(36)}-${(seq++).toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;

type Loose = Record<string, unknown>;
const obj = (v: unknown): Loose | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Loose) : null);
const num = (v: unknown, d: number, lo = -Infinity, hi = Infinity): number => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
const str = (v: unknown, d: string, max = 200): string => (typeof v === "string" ? v.slice(0, max) : d);
const bool = (v: unknown, d: boolean): boolean => (typeof v === "boolean" ? v : d);
const idOf = (v: unknown, prefix: string): string => (typeof v === "string" && v.length > 0 && v.length <= 120 ? v : newShowId(prefix));
const pick = <T extends string>(v: unknown, list: readonly T[], d: T): T => (list.includes(v as T) ? (v as T) : d);
const strList = (v: unknown, max = 512): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.length <= 120).slice(0, max) : []);
const hex = (v: unknown, d: string): string => (isHex(v) ? v.toLowerCase() : d);
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const PARAM_IDS = PARAMS.map((p) => p.id);

// ───────────── constructors ─────────────
export const target = (groups: string[] = [], fixtures: string[] = []): ShowTarget => ({ groups: [...groups], fixtures: [...fixtures] });

export function newStep(over: Partial<LightingStep> = {}): LightingStep {
  return { on: false, intensity: 1, duration: 1, probability: 1, colour: null, effect: null, scene: null, param: null, fadeMs: 0, ...over };
}

export function newLane(i: number, over: Partial<PatternLane> = {}, length = 16): PatternLane {
  return { id: newShowId("pl"), name: `Lane ${i + 1}`, colour: TRACK_COLOURS[i % TRACK_COLOURS.length], lightColour: null, target: target(), mute: false, rest: "dark", steps: Array.from({ length }, () => newStep()), ...over };
}

export function newPattern(over: Partial<LightingPattern> = {}, lanes = 8): LightingPattern {
  const length = over.length ?? 16;
  return { id: newShowId("pat"), name: "Pattern", colour: "#ff9030", length, resolution: "1/4", direction: "forward", seed: 1, lanes: Array.from({ length: lanes }, (_, i) => newLane(i, {}, length)), slot: null, tags: [], updatedAt: Date.now(), ...over };
}

export function newTrack(i: number, over: Partial<LightingTrack> = {}): LightingTrack {
  return { id: newShowId("trk"), name: `Track ${i + 1}`, colour: TRACK_COLOURS[i % TRACK_COLOURS.length], kind: "group", target: target(), role: null, enabled: true, mute: false, solo: false, armed: false, priority: 0, intensity: 1, clips: [], lanes: [], height: 56, ...over };
}

export function defaultClipData(kind: ClipKind): ClipData {
  switch (kind) {
    case "scene":
      return { kind, sceneId: "" };
    case "effect":
      return { kind, type: "pulse", presetId: null, settings: {} };
    case "pattern":
      return { kind, patternId: "", intensity: 1, speed: 1 };
    case "colour":
      return { kind, colour: "#ff0000", paletteId: null };
    case "brightness":
      return { kind, from: 1, to: 1, curve: "linear" };
    case "movement":
      return { kind, positionPresetId: null, effect: null, size: 0.5 };
    case "parameter":
      return { kind, param: "zoom", value: 0.5 };
    case "reactive":
      return { kind, mappingId: null, enable: true, depth: 1 };
    case "director":
      return { kind, style: null, energyBias: null, mode: null };
    default:
      return { kind: "automation" };
  }
}

export function newClip(kind: ClipKind, start: number, length: number, over: Partial<LightingClip> = {}): LightingClip {
  return { id: newShowId("clip"), name: kind[0].toUpperCase() + kind.slice(1), colour: "#3070ff", start, length, offset: 0, loop: null, muted: false, end: "restore", fadeInMs: 0, fadeOutMs: 0, data: defaultClipData(kind), lanes: [], ...over };
}

export function newAutoLane(param: AutomationLane["param"], keyframes: Keyframe[] = []): AutomationLane {
  return { id: newShowId("lane"), param, enabled: true, keyframes: sortKeyframes(keyframes) };
}

export function newShow(over: Partial<LightingShow> = {}, tracks = 0): LightingShow {
  const now = Date.now();
  return {
    schema: SHOW_SCHEMA,
    id: newShowId("show"),
    name: "New show",
    description: "",
    tags: [],
    category: "standalone",
    mode: "standalone",
    tempo: { source: "master", bpm: 120 },
    timeSignature: { beats: 4, unit: 4 },
    duration: 64,
    tracks: Array.from({ length: tracks }, (_, i) => newTrack(i)),
    markers: [],
    slots: [],
    recordings: [],
    trackRef: null,
    trackTitle: null,
    setRef: null,
    follow: "audible",
    loop: { enabled: false, start: 0, end: 16 },
    intensity: 1,
    createdAt: now,
    updatedAt: now,
    ...over,
  };
}

// ───────────── sanitising ─────────────
export const sortKeyframes = (k: Keyframe[]): Keyframe[] => [...k].sort((a, b) => a.t - b.t);

export function sanitiseTarget(v: unknown): ShowTarget {
  const o = obj(v);
  return { groups: strList(o?.groups, 64), fixtures: strList(o?.fixtures, 128) };
}

export function sanitiseKeyframe(v: unknown, kind: "continuous" | "colour" | "option"): Keyframe | null {
  const o = obj(v);
  if (!o || typeof o.t !== "number" || !Number.isFinite(o.t)) return null;
  const t = Math.max(0, Math.min(LIMITS.durationBeats, o.t));
  let val: number | string;
  if (kind === "colour") {
    if (!isHex(o.v)) return null;
    val = (o.v as string).toLowerCase();
  } else if (kind === "option") {
    if (typeof o.v !== "string" || !o.v || o.v.length > 80) return null;
    val = o.v;
  } else {
    if (typeof o.v !== "number" || !Number.isFinite(o.v)) return null;
    val = clamp01(o.v);
  }
  // Discrete lanes only ever switch between documented options: they never sweep through unrelated slots.
  const interp: Interp = kind === "option" ? "hold" : pick(o.interp, INTERPOLATIONS, "linear");
  return { t, v: val, interp };
}

export function sanitiseLane(v: unknown): AutomationLane | null {
  const o = obj(v);
  if (!o || !isAutoParam(o.param)) return null;
  const meta = autoParamMeta(o.param)!;
  const keyframes = sortKeyframes((Array.isArray(o.keyframes) ? o.keyframes : []).map((k) => sanitiseKeyframe(k, meta.kind)).filter((k): k is Keyframe => !!k).slice(0, LIMITS.keyframesPerLane));
  return { id: idOf(o.id, "lane"), param: o.param, enabled: bool(o.enabled, true), keyframes, ...(typeof o.mappingId === "string" ? { mappingId: o.mappingId } : {}) };
}

const lanesOf = (v: unknown): AutomationLane[] => (Array.isArray(v) ? v.map(sanitiseLane).filter((l): l is AutomationLane => !!l).slice(0, LIMITS.lanesPerTrack) : []);

function sanitiseSettings(v: unknown): Partial<EffectSettings> {
  const o = obj(v);
  if (!o) return {};
  const out: Partial<EffectSettings> = {};
  const sp = obj(o.speed);
  if (sp && (sp.unit === "beats" || sp.unit === "seconds") && typeof sp.value === "number" && sp.value > 0) out.speed = { unit: sp.unit, value: Math.min(256, sp.value) };
  for (const k of ["intensity", "min", "max", "phase", "spread"] as const) if (typeof o[k] === "number") out[k] = clamp01(o[k] as number);
  if (o.direction === 1 || o.direction === -1) out.direction = o.direction;
  for (const k of ["fadeInMs", "fadeOutMs"] as const) if (typeof o[k] === "number") out[k] = num(o[k], 0, 0, 60000);
  if (Array.isArray(o.palette)) out.palette = o.palette.filter(isHex).slice(0, 16) as string[];
  if (typeof o.seed === "number") out.seed = Math.floor(num(o.seed, 1, 0, 1e9));
  const mv = obj(o.movement);
  if (mv) out.movement = { centrePan: clamp01(num(mv.centrePan, 0.5)), centreTilt: clamp01(num(mv.centreTilt, 0.5)), ampPan: clamp01(num(mv.ampPan, 0.5)), ampTilt: clamp01(num(mv.ampTilt, 0.5)), smoothing: clamp01(num(mv.smoothing, 0.5)) };
  return out;
}

export function sanitiseClipData(v: unknown): ClipData | null {
  const o = obj(v);
  if (!o) return null;
  const kind = o.kind as ClipKind;
  if (!CLIP_KINDS.includes(kind)) return null;
  const sid = (x: unknown) => (typeof x === "string" && x.length <= 120 ? x : null);
  switch (kind) {
    case "scene":
      return { kind, sceneId: str(o.sceneId, "", 120) };
    case "effect":
      return { kind, type: isEffectType(o.type) ? o.type : null, presetId: sid(o.presetId), settings: sanitiseSettings(o.settings) };
    case "pattern":
      return { kind, patternId: str(o.patternId, "", 120), intensity: clamp01(num(o.intensity, 1)), speed: num(o.speed, 1, 0.25, 4) };
    case "colour":
      return { kind, colour: isHex(o.colour) ? (o.colour as string).toLowerCase() : null, paletteId: sid(o.paletteId) };
    case "brightness":
      return { kind, from: clamp01(num(o.from, 1)), to: clamp01(num(o.to, 1)), curve: pick(o.curve, INTERPOLATIONS, "linear") };
    case "movement":
      return { kind, positionPresetId: sid(o.positionPresetId), effect: isEffectType(o.effect) ? (o.effect as EffectType) : null, size: clamp01(num(o.size, 0.5)) };
    case "parameter": {
      if (!PARAM_IDS.includes(o.param as ParamId)) return null;
      const p = PARAMS.find((x) => x.id === o.param)!;
      if (p.kind === "continuous") return { kind, param: p.id, value: clamp01(num(o.value, 0.5)) };
      return typeof o.value === "string" && o.value ? { kind, param: p.id, value: o.value.slice(0, 80) } : null;
    }
    case "reactive":
      return { kind, mappingId: sid(o.mappingId), enable: bool(o.enable, true), depth: clamp01(num(o.depth, 1)) };
    case "director":
      return { kind, style: sid(o.style), energyBias: typeof o.energyBias === "number" ? num(o.energyBias, 0, -1, 1) : null, mode: DIRECTOR_MODES.includes(o.mode as DirectorMode) ? (o.mode as DirectorMode) : null };
    default:
      return { kind: "automation" };
  }
}

export function sanitiseClip(v: unknown): LightingClip | null {
  const o = obj(v);
  const data = sanitiseClipData(o?.data);
  if (!o || !data) return null;
  const length = num(o.length, 4, 1 / 64, LIMITS.durationBeats);
  return {
    id: idOf(o.id, "clip"),
    name: str(o.name, "Clip", 80),
    colour: hex(o.colour, "#3070ff"),
    start: num(o.start, 0, 0, LIMITS.durationBeats),
    length,
    offset: num(o.offset, 0, 0, LIMITS.durationBeats),
    loop: typeof o.loop === "number" && o.loop > 0 ? num(o.loop, 4, 1 / 16, LIMITS.durationBeats) : null,
    muted: bool(o.muted, false),
    end: pick(o.end, END_BEHAVIOURS, "restore"),
    fadeInMs: num(o.fadeInMs, 0, 0, 60000),
    fadeOutMs: num(o.fadeOutMs, 0, 0, 60000),
    data,
    lanes: lanesOf(o.lanes),
    ...(typeof o.fromRecording === "string" ? { fromRecording: o.fromRecording } : {}),
  };
}

export function sanitiseTrack(v: unknown, i: number): LightingTrack | null {
  const o = obj(v);
  if (!o) return null;
  const clips = (Array.isArray(o.clips) ? o.clips : []).map(sanitiseClip).filter((c): c is LightingClip => !!c).slice(0, LIMITS.clipsPerTrack);
  clips.sort((a, b) => a.start - b.start);
  return {
    id: idOf(o.id, "trk"),
    name: str(o.name, `Track ${i + 1}`, 80),
    colour: hex(o.colour, TRACK_COLOURS[i % TRACK_COLOURS.length]),
    kind: pick(o.kind, TRACK_KINDS, "group") as TrackKind,
    target: sanitiseTarget(o.target),
    role: typeof o.role === "string" ? o.role.slice(0, 60) : null,
    enabled: bool(o.enabled, true),
    mute: bool(o.mute, false),
    solo: bool(o.solo, false),
    armed: false, // record arm never survives a reload
    priority: Math.round(num(o.priority, 0, -100, 100)),
    intensity: clamp01(num(o.intensity, 1)),
    clips,
    lanes: lanesOf(o.lanes),
    height: Math.round(num(o.height, 56, 32, 240)),
  };
}

export function sanitiseMarker(v: unknown): ShowMarker | null {
  const o = obj(v);
  if (!o || typeof o.t !== "number") return null;
  const provenance = o.provenance === "confirmed" || o.provenance === "analysed" || o.provenance === "estimated" ? o.provenance : undefined;
  return { id: idOf(o.id, "mk"), t: num(o.t, 0, 0, LIMITS.durationBeats), label: str(o.label, "Marker", 60), section: SECTION_LABELS.includes(o.section as SectionLabel) ? (o.section as SectionLabel) : null, source: o.source === "track" ? "track" : "show", ...(provenance ? { provenance } : {}) };
}

function sanitiseSlot(v: unknown, trackIds: Set<string>): LauncherSlot | null {
  const o = obj(v);
  const clip = sanitiseClip(o?.clip);
  if (!o || !clip || typeof o.trackId !== "string" || !trackIds.has(o.trackId)) return null;
  const f = obj(o.follow);
  return {
    row: Math.round(num(o.row, 0, 0, LIMITS.launcherRows - 1)),
    trackId: o.trackId,
    clip: { ...clip, start: 0 },
    quantize: pick(o.quantize, ["immediate", "beat", "bar", "2bar", "4bar"] as const, "bar"),
    mode: o.mode === "oneShot" ? "oneShot" : "loop",
    follow: f ? { after: num(f.after, 16, 1, 1024), action: pick(f.action, ["next", "previous", "first", "random", "again", "stop"] as const, "next") } : null,
  };
}

function sanitiseRecordedAction(v: unknown): RecordedAction | null {
  const o = obj(v);
  if (!o || typeof o.at !== "number" || typeof o.kind !== "string") return null;
  const kinds = ["look", "scene", "effectStart", "effectStop", "fx", "reactive", "director", "override", "marker"];
  if (!kinds.includes(o.kind)) return null;
  return { at: num(o.at, 0, -LIMITS.durationBeats, LIMITS.durationBeats), requested: num(o.requested, num(o.at, 0)), ...(typeof o.scheduled === "number" && Number.isFinite(o.scheduled) ? { scheduled: o.scheduled } : {}), kind: o.kind as RecordedAction["kind"], fixtures: strList(o.fixtures, 128), data: obj(o.data) ?? {}, source: str(o.source, "ui", 40) };
}

export function sanitiseRecording(v: unknown): LightingPerformanceRecording | null {
  const o = obj(v);
  if (!o) return null;
  const resolvedRaw = obj(o.resolved);
  const resolved: Record<string, AutomationLane[]> = {};
  if (resolvedRaw) for (const [k, lanes] of Object.entries(resolvedRaw).slice(0, LIMITS.tracks)) resolved[k] = lanesOf(lanes);
  return {
    id: idOf(o.id, "rec"),
    name: str(o.name, "Recording", 80),
    mode: pick(o.mode, RECORD_MODES, "capture"),
    createdAt: num(o.createdAt, Date.now()),
    from: num(o.from, 0),
    to: num(o.to, 0),
    bpm: num(o.bpm, 120, 20, 400),
    actions: (Array.isArray(o.actions) ? o.actions : []).map(sanitiseRecordedAction).filter((a): a is RecordedAction => !!a).slice(0, LIMITS.recordedActions),
    ...(Object.keys(resolved).length ? { resolved } : {}),
  };
}

export function sanitiseShow(v: unknown): LightingShow | null {
  const o = obj(v);
  if (!o) return null;
  const tracks = (Array.isArray(o.tracks) ? o.tracks : []).map((t, i) => sanitiseTrack(t, i)).filter((t): t is LightingTrack => !!t).slice(0, LIMITS.tracks);
  const ids = new Set<string>();
  for (const t of tracks) {
    if (ids.has(t.id)) t.id = newShowId("trk");
    ids.add(t.id);
  }
  const tempo = obj(o.tempo);
  const loop = obj(o.loop);
  const now = Date.now();
  const duration = num(o.duration, 64, 4, LIMITS.durationBeats);
  return {
    schema: SHOW_SCHEMA,
    id: idOf(o.id, "show"),
    name: str(o.name, "Show", 80) || "Show",
    description: str(o.description, "", 1000),
    tags: strList(o.tags, 32).map((t) => t.slice(0, 32)),
    category: pick(o.category, SHOW_CATEGORIES, "standalone"),
    mode: pick(o.mode, SHOW_MODES, "standalone"),
    tempo: { source: tempo?.source === "fixed" ? "fixed" : "master", bpm: num(tempo?.bpm, 120, 40, 300) },
    timeSignature: { beats: 4, unit: 4 },
    duration,
    tracks,
    markers: (Array.isArray(o.markers) ? o.markers : []).map(sanitiseMarker).filter((m): m is ShowMarker => !!m).slice(0, LIMITS.markers).sort((a, b) => a.t - b.t),
    slots: (Array.isArray(o.slots) ? o.slots : []).map((s) => sanitiseSlot(s, ids)).filter((s): s is LauncherSlot => !!s),
    recordings: (Array.isArray(o.recordings) ? o.recordings : []).map(sanitiseRecording).filter((r): r is LightingPerformanceRecording => !!r).slice(-LIMITS.recordings),
    trackRef: typeof o.trackRef === "string" ? o.trackRef.slice(0, 500) : null,
    trackTitle: typeof o.trackTitle === "string" ? o.trackTitle.slice(0, 200) : null,
    setRef: typeof o.setRef === "string" ? o.setRef.slice(0, 200) : null,
    follow: o.follow === "slip" ? "slip" : "audible",
    loop: { enabled: bool(loop?.enabled, false), start: num(loop?.start, 0, 0, duration), end: Math.max(num(loop?.start, 0, 0, duration) + 0.25, num(loop?.end, 16, 0, duration)) },
    intensity: clamp01(num(o.intensity, 1)),
    createdAt: num(o.createdAt, now),
    updatedAt: num(o.updatedAt, now),
  };
}

export function sanitiseStep(v: unknown): LightingStep {
  const o = obj(v) ?? {};
  const p = obj(o.param);
  let param: LightingStep["param"] = null;
  if (p && PARAM_IDS.includes(p.id as ParamId)) {
    const meta = PARAMS.find((x) => x.id === p.id)!;
    if (meta.kind === "continuous" && typeof p.value === "number") param = { id: meta.id, value: clamp01(p.value) };
    else if (meta.kind === "discrete" && typeof p.value === "string" && p.value) param = { id: meta.id, value: p.value.slice(0, 80) };
  }
  return {
    on: bool(o.on, false),
    intensity: clamp01(num(o.intensity, 1)),
    duration: num(o.duration, 1, 0.05, 1),
    probability: clamp01(num(o.probability, 1)),
    colour: isHex(o.colour) ? (o.colour as string).toLowerCase() : null,
    effect: isEffectType(o.effect) ? (o.effect as EffectType) : null,
    scene: typeof o.scene === "string" && o.scene.length <= 120 ? o.scene : null,
    param,
    fadeMs: num(o.fadeMs, 0, 0, 10000),
  };
}

export function sanitisePattern(v: unknown): LightingPattern | null {
  const o = obj(v);
  if (!o) return null;
  const length = Math.round(num(o.length, 16, 1, 64));
  const lanes = (Array.isArray(o.lanes) ? o.lanes : []).slice(0, LIMITS.patternLanes).map((raw, i) => {
    const l = obj(raw) ?? {};
    const steps = (Array.isArray(l.steps) ? l.steps : []).slice(0, length).map(sanitiseStep);
    while (steps.length < length) steps.push(newStep());
    return {
      id: idOf(l.id, "pl"),
      name: str(l.name, `Lane ${i + 1}`, 60),
      colour: hex(l.colour, TRACK_COLOURS[i % TRACK_COLOURS.length]),
      lightColour: isHex(l.lightColour) ? (l.lightColour as string).toLowerCase() : null,
      target: sanitiseTarget(l.target),
      mute: bool(l.mute, false),
      rest: l.rest === "underlying" ? "underlying" : "dark",
      steps,
    } satisfies PatternLane;
  });
  return {
    id: idOf(o.id, "pat"),
    name: str(o.name, "Pattern", 80) || "Pattern",
    colour: hex(o.colour, "#ff9030"),
    length,
    resolution: pick(o.resolution, STEP_RESOLUTIONS, "1/4"),
    direction: pick(o.direction, DIRECTIONS, "forward"),
    seed: Math.floor(num(o.seed, 1, 0, 1e9)),
    lanes,
    slot: typeof o.slot === "number" && o.slot >= 1 && o.slot <= 32 ? Math.round(o.slot) : null,
    tags: strList(o.tags, 16),
    updatedAt: num(o.updatedAt, Date.now()),
  };
}

function sanitiseEntry(v: unknown): ChainEntry | null {
  const o = obj(v);
  if (!o || typeof o.patternId !== "string") return null;
  return {
    patternId: o.patternId,
    repeats: Math.round(num(o.repeats, 1, 1, 64)),
    launch: pick(o.launch, ["immediate", "beat", "bar", "pattern"] as const, "pattern"),
    intensity: clamp01(num(o.intensity, 1)),
    transitionMs: num(o.transitionMs, 0, 0, 10000),
    next: pick(o.next, ["continue", "stop", "manual"] as const, "continue"),
  };
}

/** Chains reference patterns only (never other chains), so they can't recurse; unknown patterns are dropped. */
export function sanitiseChain(v: unknown, patternIds?: ReadonlySet<string>): PatternChain | null {
  const o = obj(v);
  if (!o) return null;
  const entries = (Array.isArray(o.entries) ? o.entries : []).map(sanitiseEntry).filter((e): e is ChainEntry => !!e && (!patternIds || patternIds.has(e.patternId))).slice(0, LIMITS.chainEntries);
  return { id: idOf(o.id, "chain"), name: str(o.name, "Chain", 80) || "Chain", entries, loop: bool(o.loop, true) };
}

export function sanitiseStudio(v: unknown): ShowStudioConfig {
  const o = obj(v);
  const d = defaultShowStudioConfig();
  if (!o) return d;
  const patterns = (Array.isArray(o.patterns) ? o.patterns : []).map(sanitisePattern).filter((p): p is LightingPattern => !!p).slice(0, LIMITS.patterns);
  const pids = new Set(patterns.map((p) => p.id));
  const shows = (Array.isArray(o.shows) ? o.shows : []).map(sanitiseShow).filter((s): s is LightingShow => !!s).slice(0, LIMITS.shows);
  const pref = obj(o.preferred) ?? {};
  return {
    version: SHOW_SCHEMA,
    shows,
    patterns,
    chains: (Array.isArray(o.chains) ? o.chains : []).map((c) => sanitiseChain(c, pids)).filter((c): c is PatternChain => !!c).slice(0, LIMITS.chains),
    autoTrackShows: bool(o.autoTrackShows, false),
    preferred: Object.fromEntries(Object.entries(pref).filter(([k, x]) => typeof x === "string" && k.length <= 500).slice(0, 2000)) as Record<string, string>,
    recordQuantise: pick(o.recordQuantise, RECORD_QUANTISE, "off"),
    retroCapture: bool(o.retroCapture, true),
  };
}

// ───────────── structural edits (pure) ─────────────
export const clipEnd = (c: LightingClip): number => c.start + c.length;

/** Split a clip at show time `t` (inside it): two clips, the second's content continues where the first stopped. */
export function splitClip(c: LightingClip, t: number): [LightingClip, LightingClip] | null {
  if (t <= c.start + 1e-6 || t >= clipEnd(c) - 1e-6) return null;
  const cut = t - c.start;
  const a: LightingClip = { ...structuredClone(c), length: cut, end: c.end === "fadeOut" ? "restore" : c.end };
  const b: LightingClip = { ...structuredClone(c), id: newShowId("clip"), start: t, length: c.length - cut, offset: c.offset + cut };
  // Clip automation keeps its shape: both halves get a keyframe at the cut with the value there, and the second
  // half's keyframes shift left by the cut.
  const atCut = (l: AutomationLane) => {
    const v = sampleLane({ ...l, enabled: true }, cut);
    const i = keyIndex(l.keyframes, cut);
    return v === null ? null : { v, interp: (i >= 0 ? l.keyframes[i].interp : l.keyframes[0]?.interp) ?? "linear" };
  };
  b.lanes = c.lanes.map((l) => {
    const k = atCut(l);
    const rest = l.keyframes.filter((x) => x.t > cut + 1e-9).map((x) => ({ ...x, t: x.t - cut }));
    return { ...l, id: newShowId("lane"), keyframes: k ? [{ t: 0, v: k.v, interp: k.interp }, ...rest] : rest };
  });
  a.lanes = c.lanes.map((l) => {
    const k = atCut(l);
    const head = l.keyframes.filter((x) => x.t < cut - 1e-9);
    return { ...l, keyframes: k ? [...head, { t: cut, v: k.v, interp: k.interp }] : head };
  });
  return [a, b];
}

export function duplicateClip(c: LightingClip, start = clipEnd(c)): LightingClip {
  const d = structuredClone(c);
  d.id = newShowId("clip");
  d.start = start;
  d.lanes = d.lanes.map((l) => ({ ...l, id: newShowId("lane") }));
  delete d.fromRecording;
  return d;
}

export function duplicatePattern(p: LightingPattern): LightingPattern {
  const d = structuredClone(p);
  d.id = newShowId("pat");
  d.name = `${p.name} copy`.slice(0, 80);
  d.slot = null;
  d.lanes = d.lanes.map((l) => ({ ...l, id: newShowId("pl") }));
  d.updatedAt = Date.now();
  return d;
}

/** Resize a pattern: steps are kept (new ones off); lanes keep their targets. */
export function resizePattern(p: LightingPattern, length: number): LightingPattern {
  const n = Math.round(Math.max(1, Math.min(64, length)));
  return { ...p, length: n, lanes: p.lanes.map((l) => ({ ...l, steps: Array.from({ length: n }, (_, i) => l.steps[i] ?? newStep()) })), updatedAt: Date.now() };
}

export function duplicateShow(s: LightingShow, name?: string): LightingShow {
  const d = structuredClone(s);
  const ids = new Map<string, string>();
  d.id = newShowId("show");
  d.name = (name ?? `${s.name} copy`).slice(0, 80);
  d.tracks = d.tracks.map((t) => {
    const id = newShowId("trk");
    ids.set(t.id, id);
    return { ...t, id, armed: false, clips: t.clips.map((c) => ({ ...c, id: newShowId("clip") })) };
  });
  d.slots = d.slots.filter((x) => ids.has(x.trackId)).map((x) => ({ ...x, trackId: ids.get(x.trackId)!, clip: { ...x.clip, id: newShowId("clip") } }));
  d.createdAt = d.updatedAt = Date.now();
  return d;
}
