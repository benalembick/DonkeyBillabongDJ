/**
 * Lighting performance controller (Phase L1): what the Launchpad, the Virtual Launchpad, catalogue actions
 * (MIDI Learn, keyboard, DDJ-SB mappings) and the Lighting → Live Performance tab all use.
 *
 *   selection (runtime) ──► actions ──► live PerformState ──► LAYER_PERFORM in the existing DmxEngine
 *                                  └──► preview PerformState (never reaches the engine)
 *
 * The performance layer CLAIMS (LTP) the light-output channels it sets, so a chosen colour is exactly that
 * colour — not mixed (HTP) with the desk or sound-to-light. Releasing gives the channels back. Everything
 * downstream is the existing engine: grand master (capped by the output limit), freeze, blackout (always
 * wins), output arming in LightingService.tick. There is no second output pipeline.
 *
 * Ownership: fixtures under sound-to-light control (sound on and the fixture in its list) are owned by
 * that automation. Colour / level / mute actions skip them unless MANUAL override is on; switching
 * MANUAL off gives them back (their manual looks are dropped). Blackout and the output limit apply regardless.
 *
 * Phase L2 adds, in the same layer and the same 40 Hz tick (no second clock, no second output path):
 *   - advanced parameters from the fixture definitions (parameters.ts), incl. colour-wheel slots;
 *   - an effects layer (effects.ts): running effects compose on top of the base look every tick —
 *       blackout › output limit / master › explicit manual › momentary effects › latched effects › scene › desk / sound
 *     (a manual change takes its fixtures out of effects driving the same thing; a newer effect replaces older
 *     ones driving the same thing on the same fixtures; releasing a momentary effect just stops composing it);
 *   - moving heads (movement.ts): envelope-relative positions, calibration required, speed-limited slew;
 *   - effect and position presets; scenes store parameters, positions and effects.
 *
 * Phase L3 (intelligent music-reactive lighting, src/lighting/intelligence) plugs in through ONE hook, a
 * `ReactiveLayer`, still inside this layer and this tick:
 *     blackout › output limit / master › manual overrides (per parameter class) › momentary effects
 *       › reactive mappings › latched effects (yours, then the Director's) › Director look / scene › desk / input / sound
 *   - reactive mappings modulate the resolved look after the latched effects (never on fixtures whose parameter
 *     class you have overridden, never on fixtures sound-to-light owns);
 *   - the Director applies looks through `automate()` — the LIVE state only (preview stays isolated), only on the
 *     fixtures it is allowed and that you haven't overridden, with its effects owned by "director";
 *   - manual actions while automation is active record parameter-level OVERRIDES (colour / dimmer / param / effect /
 *     position) that automation respects until you release them; momentary overrides belong to an owner and are
 *     released with it (pad release, disconnect, profile change);
 *   - stopped-playback behaviour can hold the effect clock or free-run it at a style tempo.
 */
import { Emitter } from "../../core/events";
import type { EventLog } from "../../core/log";
import type { ActionScheduler, Quantize, ScheduledAction } from "../../core/engine/scheduler";
import { QUANTIZE_OPTIONS } from "../../core/engine/scheduler";
import { LIGHTING_FIXTURE_ACTION_SLOTS, LIGHTING_GROUP_ACTION_SLOTS, LIGHTING_PRESET_ACTION_SLOTS, LIGHTING_SCENE_ACTION_SLOTS } from "../../core/actions";
import { LAYER_IDENTIFY, LAYER_PERFORM, type DmxEngine } from "../DmxEngine";
import { DMX_SLOTS } from "../protocol";
import type { FixtureDef, PatchedFixture } from "../fixtures";
import type { IoStatus, UniverseIo, ExitBehaviour } from "../io";
import { colourComponent, type SoundSettings, type MovementSettings } from "../SoundToLight";
import { describeFixtures, MAX_FIXTURE_SLOTS, type FixtureInfo } from "./registry";
import { continuousToDmx, dmxToContinuous, nearestWheelSlot, paramMeta, PARAMS, type FixtureParam, type ParamId, type ParamOption } from "./parameters";
import { EFFECTS, effectDef, effectSettings, isEffectType, modulationHz, sampleEffect, sanitiseSettings, shapeToLevel, type EffectDef, type EffectSettings, type EffectType } from "./effects";
import { DEFAULT_CALIBRATION, isRestricted, patternPoint, sanitiseCalibration, slew, toAbsolute, toRelative, validateCalibration, type MovementCalibration } from "./movement";
import { BUILT_IN_COLOURS, BUILT_IN_PALETTES, assignPalette, findColour, findPalette } from "./colours";
import {
  SCENE_CATEGORIES,
  emptyState,
  freeSlot,
  hexToRgb,
  isHex,
  rgbToHex,
  type FixtureLook,
  type LightingColour,
  type LightingGroup,
  type LightingPalette,
  type LightingPerformanceConfig,
  type LightingSafety,
  type LightingScene,
  type PerformState,
  type Rgb,
  type SceneCategory,
  type EffectInstance,
  type EffectPreset,
  type PositionPreset,
  type SceneLook,
  type StoredEffect,
} from "./types";

/** The parts of LightingService this controller uses. */
export interface LightingHost {
  readonly engine: DmxEngine;
  readonly defs: FixtureDef[];
  getConfig(): {
    fixtures: PatchedFixture[];
    universes: UniverseIo[];
    sound: SoundSettings;
    master: number;
    exitBehaviour: ExitBehaviour;
    performance: LightingPerformanceConfig;
    safety: LightingSafety;
    armAtStart: boolean;
  };
  statusOf(u: number): IoStatus;
  patchPerformance(patch: Partial<LightingPerformanceConfig>): void;
  setSound(patch: Partial<SoundSettings>): void;
  setMovement(patch: Partial<MovementSettings>): void;
  setMaster(v: number): void;
  setBlackout(on: boolean): void;
  setFrozen(on: boolean): void;
  strobe(on: boolean): void;
  readonly sound: { manualStrobe: boolean };
  arm(): void;
  disarm(): void;
  isArmed(): boolean;
  on(event: "config" | "status", listener: () => void): () => void;
  on(event: "tick", listener: (now: number) => void): () => void;
}

export const ALL_GROUP = "all";
/** Groups shown per Launchpad row (pad 8 of the row is "All"). */
export const GROUPS_PER_BANK = 7;
export const MAX_GROUP_SLOTS = 64;
export const MAX_SCENE_SLOTS = 128;
/** Level pads 0..100 % (Lighting Performance row 6 and the Lighting Dimmer faders). */
export const LEVEL_STEPS = [0, 0.15, 0.3, 0.45, 0.6, 0.75, 0.9, 1] as const;
/** Launch timing offered for lighting (a subset of the shared scheduler's options). */
export const LIGHTING_QUANTIZE: readonly Quantize[] = ["immediate", "1", "1bar", "2bar", "4bar", "8bar"];
export const FADE_STEPS_MS = [0, 500, 1000, 2000, 4000] as const;
export const IDENTIFY_MS = 15000;
/** Effect-preset and position-preset pads (Phase L2). */
export const MAX_PRESET_SLOTS = 64;
const GROUP_COLOURS = ["#ff5050", "#ffa030", "#ffe040", "#50e070", "#40d0ff", "#5070ff", "#c060ff", "#ff60c0"];

/** Global lighting controls (Launchpad "lighting.control" pads). */
export const LIGHTING_CONTROLS = [
  "blackout.on",
  "blackout.off",
  "output.disarm",
  "output.arm",
  "freeze",
  "manual",
  "release",
  "release.all",
  "restore",
  "preview",
  "preview.apply",
  "fade",
  "quantize.cycle",
  "master.up",
  "master.down",
  "select.all",
  "select.clear",
  "group.bank.next",
  "group.bank.prev",
  "scene.next",
  "scene.prev",
  "identify.stop",
  // Phase L2
  "fx.stop",
  "fx.stop.all",
  "fx.focus.next",
  "fx.focus.prev",
  "fx.direction",
  "fx.speed.half",
  "fx.speed.double",
  "move.centre",
  "move.park",
  "move.stop",
] as const;
export type LightingControl = (typeof LIGHTING_CONTROLS)[number];

export type EffectId = "static" | "sound" | "beatFlash" | "downbeat" | "movement" | "intensityUp" | "intensityDown" | "speedUp" | "speedDown" | "strobe";
export const EFFECT_LABELS: Record<EffectId, string> = {
  static: "Static (sound-to-light off)",
  sound: "Sound-to-light on/off",
  beatFlash: "Beat pulse on/off",
  downbeat: "Downbeat accent on/off",
  movement: "Moving heads follow the music on/off",
  intensityUp: "Sound-to-light brightness +",
  intensityDown: "Sound-to-light brightness −",
  speedUp: "Sound-to-light speed +",
  speedDown: "Sound-to-light speed −",
  strobe: "Strobe (hold) — respects the no-rapid-flashing setting",
};

/** Effect settings the FX Mixer edits (on the focused effect, or the defaults for the next one). */
export const FX_KEYS = ["speed", "intensity", "spread", "phase", "min", "max", "fadeIn", "fadeOut", "size", "sizeTilt", "centrePan", "centreTilt", "smoothing"] as const;
export type FxKey = (typeof FX_KEYS)[number];
/** Eight fader positions per FX setting (bottom → top). Speed: beats per cycle, slow → fast. */
export const FX_STEPS: Record<FxKey, readonly number[]> = {
  speed: [32, 16, 8, 4, 2, 1, 0.5, 0.25],
  intensity: [0, 0.15, 0.3, 0.45, 0.6, 0.75, 0.9, 1],
  spread: [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 1],
  phase: [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875],
  min: [0, 0.15, 0.3, 0.45, 0.6, 0.75, 0.9, 1],
  max: [0, 0.15, 0.3, 0.45, 0.6, 0.75, 0.9, 1],
  fadeIn: [0, 250, 500, 1000, 2000, 4000, 8000, 16000],
  fadeOut: [0, 250, 500, 1000, 2000, 4000, 8000, 16000],
  size: [0.05, 0.15, 0.3, 0.45, 0.6, 0.75, 0.9, 1],
  sizeTilt: [0, 0.15, 0.3, 0.45, 0.6, 0.75, 0.9, 1],
  centrePan: [0, 1 / 7, 2 / 7, 3 / 7, 4 / 7, 5 / 7, 6 / 7, 1],
  centreTilt: [0, 1 / 7, 2 / 7, 3 / 7, 4 / 7, 5 / 7, 6 / 7, 1],
  smoothing: [0, 0.15, 0.3, 0.45, 0.6, 0.75, 0.9, 1],
};
export const FX_LABELS: Record<FxKey, string> = {
  speed: "Speed (beats per cycle)",
  intensity: "Intensity",
  spread: "Spread across fixtures",
  phase: "Phase offset",
  min: "Minimum level",
  max: "Maximum level",
  fadeIn: "Fade-in",
  fadeOut: "Fade-out",
  size: "Movement size (pan)",
  sizeTilt: "Movement size (tilt)",
  centrePan: "Pattern centre (pan)",
  centreTilt: "Pattern centre (tilt)",
  smoothing: "Movement smoothing",
};
/** With "no rapid flashing" on, effects are slowed so their brightness changes stay at or below this rate. */
export const SAFE_MODULATION_HZ = 2;
/** BPM used for beat-based effects when no master deck has a beat grid. */
export const FALLBACK_BPM = 120;
/** Moving-head pad step (envelope fraction) for nudges. */
export const MOVE_STEP = 0.05;

/** Parameter classes a manual override can hold (Phase L3). */
export type OverrideKind = "colour" | "dimmer" | "param" | "effect" | "position";
export const OVERRIDE_KINDS: readonly OverrideKind[] = ["colour", "dimmer", "param", "effect", "position"];
export const OVERRIDE_LABELS: Record<OverrideKind, string> = { colour: "Colour", dimmer: "Brightness", param: "Parameters", effect: "Effects", position: "Movement" };
/** Owner of the Director's effects (Phase L3). */
export const DIRECTOR_OWNER = "director";

/** Intelligent lighting plugs in here (Phase L3; see src/lighting/intelligence/IntelligentLighting.ts). */
export interface ReactiveLayer {
  /** Automation (mappings or the Director) is active: manual actions then record overrides. */
  active(): boolean;
  /** Re-render every tick (mappings running). */
  wantsRender(): boolean;
  /** Runs first in every 40 Hz tick (analysis frame, mappings, Director). */
  tick(now: number, dtS: number): void;
  /** Modulate a resolved look (after latched effects, before momentary ones). */
  apply(f: FixtureInfo, look: FixtureLook | null, which: "live" | "preview"): FixtureLook | null;
  /** Phase-rate multiplier for an effect (reactive effect speed); 1 = unchanged. */
  effectRate(e: EffectInstance): number;
  /** Strength multiplier for an effect on one fixture (reactive effect intensity); 1 = unchanged. */
  effectDepth(e: EffectInstance, fixtureId: string): number;
  /** Effect clock while no deck plays: normal (last tempo), hold (paused) or free (at `bpm`). */
  clock(): { mode: "normal" | "hold" | "free"; bpm: number };
}

/** One show-owned effect sample (Phase L4): phase computed from the show position, not from a running instance. */
export interface ShowEffectSample {
  type: EffectType;
  settings: EffectSettings;
  i: number;
  n: number;
  cycles: number;
  elapsed: number;
  w: number;
}

/**
 * The Lighting Show Studio layer (Phase L4). It composes the running show's looks and effects over the base look,
 * BEFORE the performer's latched effects, the reactive mappings and momentary effects — so live actions always sit
 * on top of the arrangement, and manual overrides (recorded while a show runs) keep their parameter classes.
 */
/**
 * Phase L4C: one semantic performer action, reported to the lighting recorder. Only looks, scenes, effects and FX
 * settings the performer changes — never DMX values, output arming, blackout, freeze or safety settings, and
 * never the Director's / sound-to-light's own changes.
 */
export type LxRecordEvent =
  | { kind: "look"; looks: Record<string, FixtureLook>; fadeMs: number }
  | { kind: "scene"; sceneId: string; fixtures: string[]; fadeMs: number }
  | { kind: "effectStart"; effectId: string; type: EffectType; fixtures: string[]; settings: EffectSettings; mode: "latched" | "momentary"; presetId: string | null }
  | { kind: "effectStop"; effectIds: string[] }
  | { kind: "fx"; effectId: string; settings: EffectSettings }
  | { kind: "release"; fixtures: string[] | null };

/** When the action was asked for (ms, the controller clock) and with which launch timing; null = immediate. */
export interface LxRecordContext {
  requestedAt: number | null;
  quantize: Quantize | null;
  source: string;
  /** The change was made in the lighting preview (only a rehearsal recording keeps it). */
  preview?: boolean;
}

export interface ShowLayer {
  /** A show (or live clip) drives the live output: manual actions then record overrides. */
  active(): boolean;
  wantsRender(): boolean;
  /** Runs after the reactive layer's tick, before the effect clock. */
  tick(now: number, dtS: number): void;
  apply(f: FixtureInfo, look: FixtureLook | null, which: "live" | "preview", compose: (look: FixtureLook | null, fx: ShowEffectSample) => FixtureLook | null): FixtureLook | null;
}

/** A look the Director applies (Phase L3). Only `fixtureIds` are touched; overridden parameter classes are skipped. */
export interface ChannelReport {
  fixtureId: string; name: string; universe: number; address: number; mode: string; blackout: boolean; master: number; owner: string | null; manual: boolean; look: FixtureLook | null;
  rows: { address: number; type: string; label: string; final: number; layers: { layer: string; value: number; claimed: boolean }[] }[];
}
export interface AutomationPlan {
  fixtureIds: string[];
  /** Per-fixture colour (#rrggbb) — e.g. a palette spread. */
  colours?: Record<string, string> | null;
  dimmer?: number | null;
  /** Colour only: on fixtures sound-to-light owns that have their own dimmer, write the colour and leave intensity, strobe and on/off to sound-to-light. Other fixtures are unaffected. */
  colourOnly?: boolean;
  /** Colour only on ANY fixture: leave each fixture's brightness exactly as it is (someone else, e.g. the keyboard, controls it). */
  keepDimmer?: boolean;
  /** Replaces the Director's running effects (null / undefined = keep them). */
  effects?: { type: EffectType; settings: Partial<EffectSettings> }[] | null;
  /** Scene id: its looks / effects on the allowed fixtures (partial semantics). */
  scene?: string | null;
  /** Effect preset id launched on the allowed fixtures. */
  effectPreset?: string | null;
  fadeMs: number;
}

export interface ActionOpts {
  /** Who asked: "launchpad", "virtual", "ui", "bus"… */
  source?: string;
  /** Owner whose disconnect cancels queued actions (e.g. "launchpad:hardware"). */
  owner?: string | null;
  /** Override the configured launch timing for this action. */
  quantize?: Quantize;
}

export interface GroupLevel {
  /** Highest member level (null: no member has a performance level — the desk / sound decide). */
  value: number | null;
  min: number | null;
  /** Members differ. */
  mixed: boolean;
  /** Members that can take a level. */
  members: number;
}

interface Fade {
  from: Record<string, FixtureLook>;
  to: PerformState;
  /** Where fixtures the new state releases fade to: what the desk / sound-to-light show (Phase L2). */
  toDesk: Record<string, FixtureLook>;
  start: number;
  ms: number;
}

/** A parameter's state across the selection (Fixture Parameters / Lighting Mixer pads, UI). */
export interface ParamStatus {
  id: ParamId;
  /** Selected fixtures that have the parameter (documented in their definition). */
  supported: FixtureInfo[];
  /** Selected fixtures without it. */
  unsupported: number;
  /** Owned by sound-to-light (MANUAL off). */
  owned: number;
  /** Highest / lowest performance value (continuous), null = not set (desk / sound decide). */
  value: number | null;
  min: number | null;
  /** When `value` is null (desk / sound decide): what is actually being output right now (highest across the selection), 0..1. */
  actual: number | null;
  mixed: boolean;
  /** Discrete: the option set on the first fixture that has one, and the first supported fixture's options. */
  option: string | null;
  options: ParamOption[];
}

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);
const cloneLook = (v: FixtureLook): FixtureLook => ({ ...v, ...(v.colour ? { colour: { ...v.colour } } : {}), ...(v.params ? { params: { ...v.params } } : {}), ...(v.options ? { options: { ...v.options } } : {}) });
const cloneState = (s: PerformState): PerformState => ({
  looks: Object.fromEntries(Object.entries(s.looks).map(([k, v]) => [k, cloneLook(v)])),
  muted: [...s.muted],
  effects: (s.effects ?? []).map((e) => ({ ...e, targets: [...e.targets] })),
});
const mixRgb = (a: Rgb, b: Rgb, t: number): Rgb => ({ r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t });
const WHITE: Rgb = { r: 1, g: 1, b: 1 };
/** Parameters the colour / level code paths own (not written by the generic parameter writer). */
const BASIC: ReadonlySet<ParamId> = new Set<ParamId>(["dimmer", "red", "green", "blue", "white", "amber", "uv", "pan", "tilt"]);
const drivesOverlap = (a: EffectDef["drives"], b: EffectDef["drives"]) => (!!a.colour && !!b.colour) || (!!a.dimmer && !!b.dimmer) || (!!a.position && !!b.position);
type Drive = "colour" | "dimmer" | "position";
/** Interpolate two looks: continuous values cross-fade, discrete options SNAP to the target (never sweep through other slots). */
function mixLook(a: FixtureLook, b: FixtureLook, t: number): FixtureLook {
  const colour = a.colour && b.colour ? mixRgb(a.colour, b.colour, t) : b.colour ?? a.colour;
  const dimmer = a.dimmer !== undefined && b.dimmer !== undefined ? a.dimmer + (b.dimmer - a.dimmer) * t : b.dimmer ?? a.dimmer;
  let params: FixtureLook["params"];
  if (b.params) {
    params = {};
    for (const [k, v] of Object.entries(b.params) as [ParamId, number][]) {
      const from = a.params?.[k];
      params[k] = from !== undefined ? from + (v - from) * t : v;
    }
  }
  return { ...(colour ? { colour } : {}), ...(dimmer !== undefined ? { dimmer } : {}), ...(params ? { params } : {}), ...(b.options ? { options: { ...b.options } } : {}) };
}
let idSeq = 0;
const newId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${(idSeq++).toString(36)}`;

export class LightingPerformance extends Emitter<{ change: void }> {
  private readonly host: LightingHost;
  private scheduler: ActionScheduler | null;
  private readonly log: EventLog | null;
  private readonly now: () => number;

  private live: PerformState = emptyState();
  private previewState: PerformState | null = null;
  private selFixtures = new Set<string>();
  private selGroups = new Set<string>([ALL_GROUP]);
  private groupBank = 0;
  private manual = false;
  private activeScene: string | null = null;
  private previousLive: PerformState | null = null;
  private lastColour: string | null = null;
  private lastPalette: string | null = null;
  private fade: Fade | null = null;
  private identifyState: { fixtureId: string; until: number } | null = null;
  private version = 0;
  private fixturesCache: { cfg: unknown; status: number; list: FixtureInfo[] } | null = null;
  private statusVersion = 0;
  private messages: string[] = [];
  // Phase L2: effects / movement runtime
  private effectSeq = 0;
  private effectPhase = new Map<string, { cycles: number; elapsed: number }>();
  private lastTickAt: number | null = null;
  private lastDtS = 0.025;
  private lastBeat: number | null = null;
  private lastBpm = FALLBACK_BPM;
  private focusedEffect: string | null = null;
  private fxDefaults: Partial<EffectSettings> = {};
  /** Last position sent per fixture (envelope-relative) — the slew's start point. */
  private posOut = new Map<string, { u: number; v: number }>();
  /** Fixtures whose movement was held at the envelope / a restricted area on the last tick. */
  private constrainedIds = new Set<string>();
  // Phase L3: intelligent lighting
  private reactive: ReactiveLayer | null = null;
  private show: ShowLayer | null = null;
  /** Manual overrides per fixture: kind → owner (null = persistent, until released). */
  private overrides = new Map<string, Map<OverrideKind, string | null>>();
  private overrideVersion = 0;
  /** Fixtures the Director last set a look on. */
  private automatedIds = new Set<string>();
  /** Fixtures sound-to-light owns where the Director currently writes colour only (intensity / strobe stay with sound-to-light). */
  private colourOnlyIds = new Set<string>();
  /** True while the Director's own changes are being applied (no overrides recorded). */
  private automating = false;
  // Phase L4C: the lighting recorder's tap (semantic actions only)
  private recordTap: ((e: LxRecordEvent, ctx: LxRecordContext) => void) | null = null;
  private launchCtx: LxRecordContext | null = null;
  /** Returns a reason when a pad may not arm the output right now (set by the app: a relayed controller is attached). */
  armGuard: (() => string | null) | null = null;

  constructor(opts: { host: LightingHost; scheduler?: ActionScheduler | null; log?: EventLog | null; now?: () => number }) {
    super();
    this.host = opts.host;
    this.scheduler = opts.scheduler ?? null;
    this.log = opts.log ?? null;
    this.now = opts.now ?? (() => performance.now());
    this.host.on("config", () => this.changed(true));
    this.host.on("status", () => {
      this.statusVersion++;
      this.changed(false);
    });
    this.host.on("tick", () => this.tick(this.now()));
    this.scheduler?.on("change", () => this.changed(false));
  }

  setScheduler(s: ActionScheduler | null): void {
    this.scheduler = s;
    s?.on("change", () => this.changed(false));
  }

  /** Bumped on every observable change (LEDs, UI). */
  getVersion(): number {
    return this.version;
  }

  private changed(render: boolean): void {
    this.version++;
    if (render) this.render();
    this.emit("change", undefined);
  }

  private say(msg: string): string {
    this.messages = [msg, ...this.messages].slice(0, 5);
    this.log?.warn("lighting", msg);
    return msg;
  }

  recentMessages(): readonly string[] {
    return this.messages;
  }

  // ───────────── registry & config views ─────────────

  private cfg() {
    return this.host.getConfig();
  }

  get config(): LightingPerformanceConfig {
    return this.cfg().performance;
  }

  /** The capability-aware fixture registry (cached until the patch or an output status changes). */
  fixtures(): FixtureInfo[] {
    const cfg = this.cfg();
    if (this.fixturesCache && this.fixturesCache.cfg === cfg && this.fixturesCache.status === this.statusVersion) return this.fixturesCache.list;
    const list = describeFixtures({ defs: this.host.defs, fixtures: cfg.fixtures, universes: cfg.universes, groups: cfg.performance.groups, status: (u) => this.host.statusOf(u), slots: cfg.performance.fixtureSlots });
    this.fixturesCache = { cfg, status: this.statusVersion, list };
    return list;
  }

  fixture(id: string): FixtureInfo | null {
    return this.fixtures().find((f) => f.id === id) ?? null;
  }

  /** The fixture on a stable fixture pad slot (1..128) — Diagnostics, fixture faders, MIDI actions. */
  fixtureBySlot(slot: number): FixtureInfo | null {
    if (!(slot >= 1 && slot <= MAX_FIXTURE_SLOTS)) return null;
    return this.fixtures().find((f) => f.slot === slot) ?? null;
  }

  /** A fixture's parameter (from its definition), or null if it doesn't have it. */
  paramOf(f: FixtureInfo, id: ParamId): FixtureParam | null {
    return f.params.find((p) => p.id === id) ?? null;
  }

  groups(): LightingGroup[] {
    return [...this.config.groups].sort((a, b) => a.slot - b.slot);
  }

  groupBySlot(slot: number): LightingGroup | null {
    return this.config.groups.find((g) => g.slot === slot) ?? null;
  }

  /** Group pad slot for position `i` (0..6) of the current group bank. */
  bankSlot(i: number): number {
    return this.groupBank * GROUPS_PER_BANK + i + 1;
  }

  getGroupBank(): number {
    return this.groupBank;
  }

  groupBankCount(): number {
    const top = Math.max(0, ...this.config.groups.map((g) => g.slot));
    return Math.max(1, Math.ceil(top / GROUPS_PER_BANK));
  }

  stepGroupBank(d: 1 | -1): boolean {
    const next = this.groupBank + d;
    if (next < 0 || next >= Math.max(this.groupBankCount(), this.groupBank + 1)) return false;
    this.groupBank = next;
    this.changed(false);
    return true;
  }

  membersOf(groupId: string): FixtureInfo[] {
    if (groupId === ALL_GROUP) return this.fixtures().filter((f) => !f.excluded);
    const g = this.config.groups.find((x) => x.id === groupId);
    if (!g) return [];
    const ids = new Set(g.fixtureIds);
    return this.fixtures().filter((f) => ids.has(f.id) && !f.excluded);
  }

  /** Why automation owns a fixture's colour/level right now, or null. */
  ownedBy(fixtureId: string): string | null {
    const s = this.cfg().sound;
    return s.enabled && s.fixtures.includes(fixtureId) ? "Sound-to-light is controlling this fixture" : null;
  }

  // ───────────── selection (never changes output) ─────────────

  selection(): { fixtures: readonly string[]; groups: readonly string[] } {
    return { fixtures: [...this.selFixtures], groups: [...this.selGroups] };
  }

  /** Fixtures the next action affects: selected fixtures + members of selected groups, deduplicated. */
  targets(): FixtureInfo[] {
    const ids = new Set(this.selFixtures);
    for (const g of this.selGroups) for (const f of this.membersOf(g)) ids.add(f.id);
    return this.fixtures().filter((f) => ids.has(f.id) && !f.excluded);
  }

  /** Select a group (`only`: just it; `toggle`: add/remove). ALL_GROUP = every fixture. */
  selectGroup(groupId: string, mode: "only" | "toggle" = "only"): string | null {
    if (groupId !== ALL_GROUP && !this.config.groups.some((g) => g.id === groupId)) return this.say("That fixture group no longer exists");
    if (mode === "only") {
      this.selGroups = new Set([groupId]);
      this.selFixtures.clear();
    } else if (this.selGroups.has(groupId)) this.selGroups.delete(groupId);
    else {
      if (groupId !== ALL_GROUP) this.selGroups.delete(ALL_GROUP);
      this.selGroups.add(groupId);
    }
    this.changed(false);
    return null;
  }

  selectGroupSlot(slot: number, mode: "only" | "toggle" = "only"): string | null {
    const g = this.groupBySlot(slot);
    return g ? this.selectGroup(g.id, mode) : this.say(`No fixture group on pad ${slot} — create one in Lighting → Live Performance`);
  }

  selectFixture(fixtureId: string, mode: "only" | "toggle" = "only"): string | null {
    if (!this.fixture(fixtureId)) return this.say("That fixture no longer exists");
    if (mode === "only") {
      this.selFixtures = new Set([fixtureId]);
      this.selGroups.clear();
    } else if (this.selFixtures.has(fixtureId)) this.selFixtures.delete(fixtureId);
    else this.selFixtures.add(fixtureId);
    this.changed(false);
    return null;
  }

  selectAll(): void {
    this.selGroups = new Set([ALL_GROUP]);
    this.selFixtures.clear();
    this.changed(false);
  }

  clearSelection(): void {
    this.selGroups.clear();
    this.selFixtures.clear();
    this.changed(false);
  }

  // ───────────── state access ─────────────

  isPreview(): boolean {
    return this.previewState !== null;
  }

  /** The state actions write to: the preview copy while previewing, else live. */
  private working(): PerformState {
    return this.previewState ?? this.live;
  }

  /** Current look of a fixture in the live (or preview) state. */
  /**
   * Colour-trace diagnostics: for one fixture, the final DMX value of each of its channels (after merge, master, inversion and blackout),
   * the value each layer holds there and which layers claim it. Read-only; never changes output.
   */
  channelReport(fixtureId: string): ChannelReport | null {
    const f = this.fixture(fixtureId); if (!f) return null;
    const e = this.host.engine; const out = e.compute(f.universe); const layers = e.layerIds();
    const claims = new Map(layers.map((l) => [l, new Set(e.claimedChannels(l, f.universe))]));
    return {
      fixtureId: f.id, name: f.name, universe: f.universe, address: f.address, mode: f.mode, blackout: e.isBlackout(), master: e.getMaster(), owner: this.ownedBy(f.id), manual: this.manual,
      look: this.lookOf(f.id),
      rows: f.channels.map((c) => ({
        address: c.address, type: c.type, label: c.label, final: out[c.address - 1] ?? 0,
        layers: layers.map((l) => ({ layer: l, value: e.getLayerValue(l, f.universe, c.address), claimed: !!claims.get(l)?.has(c.address) })).filter((x) => x.value > 0 || x.claimed),
      })),
    };
  }

  lookOf(fixtureId: string, which: "live" | "preview" = "live"): FixtureLook | null {
    const s = which === "preview" ? this.previewState ?? this.live : this.live;
    return s.looks[fixtureId] ?? null;
  }

  isMuted(groupId: string, which: "live" | "preview" = "live"): boolean {
    const s = which === "preview" ? this.previewState ?? this.live : this.live;
    return s.muted.includes(groupId);
  }

  manualOverride(): boolean {
    return this.manual;
  }

  activeSceneId(): string | null {
    return this.activeScene;
  }

  lastColourId(): string | null {
    return this.lastColour;
  }

  lastPaletteId(): string | null {
    return this.lastPalette;
  }

  /** Level of a group: highest/lowest member performance level and whether they differ (for faders). */
  groupLevel(groupId: string, which: "live" | "preview" = "live"): GroupLevel {
    const members = this.membersOf(groupId).filter((f) => f.canDim);
    const levels = members.map((f) => this.lookOf(f.id, which)?.dimmer).filter((v): v is number => typeof v === "number");
    if (!levels.length) return { value: null, min: null, mixed: false, members: members.length };
    const max = Math.max(...levels);
    const min = Math.min(...levels);
    return { value: max, min, mixed: max - min > 0.005 || levels.length < members.length, members: members.length };
  }

  /** Level shown for the current selection (highest target level, or null). */
  selectionLevel(): number | null {
    const v = this.targets()
      .map((f) => this.lookOf(f.id, this.isPreview() ? "preview" : "live")?.dimmer)
      .filter((x): x is number => typeof x === "number");
    return v.length ? Math.max(...v) : null;
  }

  // ───────────── writing looks ─────────────

  /**
   * Apply `fn` to every target the action may change (skipping automation-owned fixtures unless MANUAL
   * override is on, and fixtures that can't take the parameter). Returns why nothing could change, or null.
   */
  private applyToTargets(ids: readonly string[], need: "colour" | "dim" | "any", fn: (look: FixtureLook, f: FixtureInfo) => FixtureLook | null, drive: Drive | null = need === "colour" ? "colour" : need === "dim" ? "dimmer" : null, unableMsg?: string): string | null {
    const st = cloneState(this.working());
    let changed = 0;
    let owned = 0;
    let unable = 0;
    const done: string[] = [];
    for (const id of ids) {
      const f = this.fixture(id);
      if (!f || f.excluded) continue;
      if (need === "colour" ? !f.canColour && !this.wheelColours(f) : need === "dim" ? !f.canDim : false) {
        unable++;
        continue;
      }
      if (!this.isPreview() && !this.manual && this.ownedBy(id)) {
        owned++;
        continue;
      }
      const next = fn({ ...st.looks[id] }, f);
      if (next === null) {
        unable++;
        continue;
      }
      st.looks[id] = next;
      done.push(id);
      changed++;
    }
    if (!changed) {
      if (owned) return this.say("Sound-to-light controls these fixtures — press MANUAL to take them over");
      if (unable) return this.say(unableMsg ?? (need === "colour" ? "The selected fixtures can't take a colour (no RGB channels and no documented colour-wheel slots)" : need === "dim" ? "The selected fixtures have no dimmer — set a colour first" : "The selected fixtures don't have that parameter"));
      return this.say("Select fixtures or a group first");
    }
    if (owned) this.say(`${owned} fixture(s) left to sound-to-light (press MANUAL to take them over)`);
    // Explicit manual beats effects: the changed fixtures leave effects driving the same thing.
    if (drive) this.stripEffects(st, done, drive);
    // Phase L3: while automation runs, a manual change holds that parameter class on these fixtures.
    if (!this.isPreview()) this.noteOverride(done, [drive ?? "param"]);
    this.commit(st, this.cfg().performance.settings.fadeMs);
    this.tap({ kind: "look", looks: Object.fromEntries(done.map((id) => [id, st.looks[id]])), fadeMs: this.cfg().performance.settings.fadeMs });
    return null;
  }

  /** Take fixtures out of effects that drive `drive` (dropping effects left with no fixtures). */
  private stripEffects(st: PerformState, ids: readonly string[], drive: Drive): void {
    const gone = new Set(ids);
    st.effects = st.effects
      .map((e) => (effectDef(e.type)?.drives[drive] ? { ...e, targets: e.targets.filter((id) => !gone.has(id)) } : e))
      .filter((e) => {
        if (e.targets.length) return true;
        this.effectPhase.delete(e.id);
        return false;
      });
  }

  /** Make `st` the working state (fading when live and `fadeMs` > 0). `liveOnly`: the Director's changes (preview untouched). */
  private commit(st: PerformState, fadeMs: number, liveOnly = false): void {
    if (this.previewState && !liveOnly) {
      this.previewState = st;
      this.changed(false);
      return;
    }
    if (fadeMs > 0) {
      // Phase L2: start from what the fixture shows NOW — its performance look (mid-fade: the interpolated one)
      // or, if the performance layer doesn't hold it, the desk / sound-to-light output. Released fixtures fade
      // towards the desk / sound output, then are handed back.
      const from: Record<string, FixtureLook> = {};
      const toDesk: Record<string, FixtureLook> = {};
      const desk = new Map<number, Uint8Array>();
      for (const id of new Set([...Object.keys(this.live.looks), ...Object.keys(st.looks)])) {
        const f = this.fixture(id);
        from[id] = this.renderedLook(id) ?? (f ? this.deskLook(f, desk) : null) ?? st.looks[id] ?? {};
        if (!st.looks[id] && f) toDesk[id] = this.deskLook(f, desk);
      }
      this.fade = { from, to: st, toDesk, start: this.now(), ms: fadeMs };
    } else this.fade = null;
    this.live = st;
    this.changed(true);
  }

  /** What the desk / sound-to-light / input alone show on a fixture (the merged output without this layer). */
  private deskLook(f: FixtureInfo, cache: Map<number, Uint8Array>): FixtureLook {
    let frame = cache.get(f.universe);
    if (!frame) cache.set(f.universe, (frame = this.host.engine.merged(f.universe, [LAYER_PERFORM, LAYER_IDENTIFY])));
    const look: FixtureLook = {};
    const params: Partial<Record<ParamId, number>> = {};
    const p = (id: ParamId) => this.paramOf(f, id);
    const r = p("red");
    const g = p("green");
    const b = p("blue");
    if (r || g || b) look.colour = { r: r ? dmxToContinuous(r, frame) : 0, g: g ? dmxToContinuous(g, frame) : 0, b: b ? dmxToContinuous(b, frame) : 0 };
    const d = p("dimmer");
    if (d && f.hasDimmer) look.dimmer = dmxToContinuous(d, frame);
    for (const q of f.params) {
      if (q.kind !== "continuous" || q.id === "dimmer" || q.id === "red" || q.id === "green" || q.id === "blue" || q.id === "pan" || q.id === "tilt") continue;
      params[q.id] = dmxToContinuous(q, frame);
    }
    const pan = p("pan");
    const tilt = p("tilt");
    const cal = this.calibration(f.id);
    if (pan && tilt && validateCalibration(cal) === null) {
      const rel = toRelative(cal, dmxToContinuous(pan, frame), dmxToContinuous(tilt, frame));
      params.pan = rel.u;
      params.tilt = rel.v;
    }
    if (Object.keys(params).length) look.params = params;
    return look;
  }

  /** The look being output right now (mid-fade: the interpolated one). */
  private renderedLook(id: string): FixtureLook | null {
    const to = this.live.looks[id];
    if (!this.fade) return to ?? null;
    const t = Math.min(1, (this.now() - this.fade.start) / this.fade.ms);
    const a = this.fade.from[id];
    const b = this.fade.to.looks[id] ?? (t < 1 ? this.fade.toDesk[id] : undefined);
    if (!a && !b) return null;
    if (!b) return null;
    if (!a) return b;
    return mixLook(a, b, t);
  }

  private tick(now: number): void {
    const dtMs = this.lastTickAt === null ? 25 : Math.max(0, Math.min(200, now - this.lastTickAt));
    this.lastTickAt = now;
    this.lastDtS = dtMs / 1000;
    // Phase L3: analysis frame, mappings and Director first (they may change the state this tick renders).
    this.reactive?.tick(now, this.lastDtS);
    // Phase L4: the show position and its frame (pure evaluation; nothing is sent until render()).
    this.show?.tick(now, this.lastDtS);
    const beats = this.advanceClock(dtMs);
    let render = !!this.reactive?.wantsRender() || !!this.show?.wantsRender();
    let lifecycle = false;
    if (this.fade) {
      if (now - this.fade.start >= this.fade.ms) this.fade = null;
      render = true;
    }
    // Effects: one phase per effect (shared by live and preview), advanced from the master deck's beats.
    const seen = new Set<string>();
    for (const st of this.previewState ? [this.live, this.previewState] : [this.live]) {
      for (const e of st.effects) {
        if (seen.has(e.id)) continue;
        seen.add(e.id);
        this.advanceEffect(e, dtMs, beats);
      }
      if (this.expireEffects(st, now)) lifecycle = true;
    }
    if (this.live.effects.length || this.posOut.size) render = true;
    if (render || lifecycle) this.render();
    if (lifecycle) this.changed(false);
    else if (this.previewState?.effects.length) this.emit("change", undefined);
    if (this.identifyState && now >= this.identifyState.until) this.identify(null);
  }

  /**
   * Beats since the last tick on the shared clock: the master deck's grid while it plays (seeks and jumps are
   * ignored — the effect keeps its phase), otherwise free-running at the last known tempo (120 BPM if none).
   */
  private advanceClock(dtMs: number): number {
    const t = this.scheduler?.masterTiming() ?? null;
    if (t && t.bpm > 0) this.lastBpm = t.bpm;
    let d = (dtMs / 1000) * (this.lastBpm / 60);
    // Phase L3 stopped-playback behaviour: with no deck playing, hold the effects or free-run them at a set tempo.
    const clock = this.reactive?.clock();
    if (clock && clock.mode !== "normal" && !t?.playing) {
      this.lastBeat = t ? t.beat : null;
      return clock.mode === "hold" ? 0 : (dtMs / 1000) * (clock.bpm / 60);
    }
    if (t && t.playing) {
      if (this.lastBeat !== null) {
        const real = t.beat - this.lastBeat;
        if (real >= 0 && real <= d * 3 + 0.25) d = real;
      }
      this.lastBeat = t.beat;
    } else this.lastBeat = t ? t.beat : null;
    return d;
  }

  private advanceEffect(e: EffectInstance, dtMs: number, beats: number): void {
    const ph = this.effectPhase.get(e.id) ?? { cycles: 0, elapsed: 0 };
    const s = e.settings;
    const mult = this.reactive ? Math.max(0.1, Math.min(4, this.reactive.effectRate(e))) : 1;
    let rate = (s.speed.unit === "seconds" ? dtMs / 1000 / s.speed.value : beats / s.speed.value) * mult;
    if (this.flashingDisabled()) {
      // The cap applies AFTER reactive speed changes: audio can never push an effect past the safe rate.
      const hz = modulationHz(e.type, s, this.lastBpm) * mult;
      if (hz > SAFE_MODULATION_HZ) rate *= SAFE_MODULATION_HZ / hz;
    }
    ph.cycles += rate * s.direction;
    ph.elapsed += rate;
    this.effectPhase.set(e.id, ph);
  }

  /** Start fade-outs of effects past their duration; drop effects whose fade-out finished. Returns whether anything changed. */
  private expireEffects(st: PerformState, now: number): boolean {
    let changed = false;
    const keep: EffectInstance[] = [];
    for (const e of st.effects) {
      if (e.stoppingAt === undefined && e.settings.durationMs !== null && now - e.startedAt >= e.settings.durationMs) {
        if (e.settings.fadeOutMs > 0) e.stoppingAt = now;
        else {
          changed = true;
          continue;
        }
        changed = true;
      }
      if (e.stoppingAt !== undefined && now - e.stoppingAt >= e.settings.fadeOutMs) {
        changed = true;
        continue;
      }
      keep.push(e);
    }
    if (changed) {
      st.effects = keep;
      this.prunePhases();
    }
    return changed;
  }

  private prunePhases(): void {
    const ids = new Set([...this.live.effects, ...(this.previewState?.effects ?? [])].map((e) => e.id));
    for (const id of [...this.effectPhase.keys()]) if (!ids.has(id)) this.effectPhase.delete(id);
    if (this.focusedEffect && !ids.has(this.focusedEffect)) this.focusedEffect = null;
  }

  /** Effect envelope 0..1 (fade-in, fade-out). */
  private envelope(e: EffectInstance, now: number): number {
    let w = e.settings.fadeInMs > 0 ? Math.min(1, Math.max(0, (now - e.startedAt) / e.settings.fadeInMs)) : 1;
    if (e.stoppingAt !== undefined) w *= e.settings.fadeOutMs > 0 ? Math.max(0, 1 - (now - e.stoppingAt) / e.settings.fadeOutMs) : 0;
    return w;
  }

  /**
   * The look a fixture resolves to: base (scene / manual, mid-fade interpolated) with running effects composed on
   * top in launch order (latched, then momentary). The same function feeds the output, the preview and the UI.
   */
  private resolve(f: FixtureInfo, base: FixtureLook | null, st: PerformState, now: number, smoothing?: Map<string, number>, which: "live" | "preview" = "live"): FixtureLook | null {
    let look: FixtureLook | null = base ? cloneLook(base) : null;
    // Phase L4: the show's looks and effects sit directly on the base, under everything the performer launches.
    if (this.show) look = this.show.apply(f, look, which, (lk, fx) => this.composeEffect(f, lk, fx.type, fx.settings, fx.i, fx.n, fx.cycles, fx.elapsed, fx.w, smoothing));
    let reactiveDone = !this.reactive;
    for (const e of st.effects) {
      // Phase L3: reactive mappings sit between the latched effects and the momentary ones.
      if (!reactiveDone && e.mode === "momentary") {
        look = this.reactive!.apply(f, look, which);
        reactiveDone = true;
      }
      const i = e.targets.indexOf(f.id);
      if (i < 0) continue;
      const def = effectDef(e.type);
      if (!def) continue;
      const w = this.envelope(e, now) * (this.reactive ? Math.max(0, Math.min(1, this.reactive.effectDepth(e, f.id))) : 1);
      if (w <= 0) continue;
      const ph = this.effectPhase.get(e.id) ?? { cycles: 0, elapsed: 0 };
      look = this.composeEffect(f, look, e.type, e.settings, i, e.targets.length, ph.cycles, ph.elapsed, w, smoothing);
    }
    if (!reactiveDone) look = this.reactive!.apply(f, look, which);
    return look;
  }

  /** Compose one effect sample over a look (running effects and show-owned effects share this). */
  private composeEffect(f: FixtureInfo, look: FixtureLook | null, type: EffectType, s: EffectSettings, i: number, n: number, cycles: number, elapsed: number, w: number, smoothing?: Map<string, number>): FixtureLook | null {
    const def = effectDef(type);
    if (!def || w <= 0) return look;
    {
      const smp = sampleEffect(type, s, i, n, cycles, elapsed);
      look ??= {};
      if (smp.colour && (f.canColour || this.wheelColours(f))) {
        const k = def.family === "colour" ? s.intensity * w : w;
        const from = look.colour ?? smp.colour;
        look.colour = mixRgb(from, smp.colour, k);
      }
      if (smp.shape !== undefined && f.canDim) {
        const base01 = look.dimmer ?? 1;
        const target = base01 * shapeToLevel(s, smp.shape);
        look.dimmer = base01 + (target - base01) * w;
        if (!f.hasDimmer && !look.colour) look.colour = { ...WHITE };
      }
      if (smp.move) {
        const cal = this.calibration(f.id);
        if (this.moveReason(f) === null) {
          const pt = patternPoint({ u: s.movement.centrePan, v: s.movement.centreTilt }, { u: s.movement.ampPan, v: s.movement.ampTilt }, smp.move);
          const bu = look.params?.pan ?? cal.centre.u;
          const bv = look.params?.tilt ?? cal.centre.v;
          let u = bu + (pt.u - bu) * w;
          let v = bv + (pt.v - bv) * w;
          if (isRestricted(cal, u, v)) {
            const held = this.posOut.get(f.id) ?? { u: bu, v: bv };
            u = held.u;
            v = held.v;
            this.constrainedIds.add(f.id);
          } else if (pt.constrained) this.constrainedIds.add(f.id);
          look.params = { ...look.params, pan: u, tilt: v };
          smoothing?.set(f.id, Math.max(smoothing.get(f.id) ?? 0, s.movement.smoothing));
        }
      }
    }
    return look;
  }

  /** Resolved look of a fixture (live output target, or the preview copy) — for the UI and Launchpad feedback. */
  resolvedLook(fixtureId: string, which: "live" | "preview" = "live"): FixtureLook | null {
    const f = this.fixture(fixtureId);
    if (!f) return null;
    if (which === "preview" && this.previewState) return this.resolve(f, this.previewState.looks[f.id] ?? null, this.previewState, this.now(), undefined, "preview");
    return this.resolve(f, this.renderedLook(f.id), this.live, this.now());
  }

  /** Write the live state into the engine's performance layer, claiming exactly what it sets. */
  private render(): void {
    const engine = this.host.engine;
    const frames = new Map<number, Uint8Array>();
    const claims = new Map<number, number[]>();
    const muted = new Set(this.live.muted);
    const mutedFixtures = new Set<string>();
    for (const g of this.config.groups) if (muted.has(g.id)) for (const id of g.fixtureIds) mutedFixtures.add(id);
    if (muted.has(ALL_GROUP)) for (const f of this.fixtures()) mutedFixtures.add(f.id);
    const now = this.now();
    const smoothing = new Map<string, number>();
    const uvMax = this.cfg().safety.uvMax ?? 1;
    this.constrainedIds.clear();
    let desk: Map<number, Uint8Array> | null = null;
    const moving = new Set<string>();
    for (const f of this.fixtures()) {
      if (f.excluded) continue;
      const look = this.resolve(f, this.renderedLook(f.id), this.live, now, smoothing);
      const mute = mutedFixtures.has(f.id);
      if (!look && !mute) continue;
      if (!this.manual && this.ownedBy(f.id) && !this.colourOnlyIds.has(f.id)) continue;
      let frame = frames.get(f.universe);
      if (!frame) frames.set(f.universe, (frame = new Uint8Array(DMX_SLOTS)));
      let list = claims.get(f.universe);
      if (!list) claims.set(f.universe, (list = []));
      const set = (a: number, v: number) => {
        if (a < 1 || a > DMX_SLOTS) return;
        frame![a - 1] = Math.round(clamp01(v) * 255);
        list!.push(a);
      };
      const raw = (a: number, v: number) => {
        if (a < 1 || a > DMX_SLOTS) return;
        frame![a - 1] = Math.max(0, Math.min(255, Math.round(v)));
        list!.push(a);
      };
      const lp = look?.params;
      for (const c of f.channels) {
        const t = c.type;
        if (t === "intensity" || t === "generic") {
          if (mute) set(c.address, 0);
          else if (look?.dimmer !== undefined) set(c.address, look.dimmer);
        } else if (t === "red" || t === "green" || t === "blue" || t === "white" || t === "amber" || t === "uv") {
          const scale = f.hasDimmer ? 1 : look?.dimmer ?? 1;
          const explicit = t === "white" || t === "amber" || t === "uv" ? lp?.[t] : undefined;
          const cap = t === "uv" ? uvMax : 1;
          if (mute && !f.hasDimmer) set(c.address, 0);
          else if (explicit !== undefined) set(c.address, Math.min(cap, explicit) * scale);
          else if (look?.colour) set(c.address, Math.min(cap, colourComponent(t, look.colour)) * scale);
        }
      }
      if (!look) continue;
      // Phase L2: other documented parameters (continuous over their usable range; discrete = the option's value).
      for (const p of f.params) {
        if (BASIC.has(p.id)) continue;
        if (p.kind === "continuous") {
          const v = lp?.[p.id];
          if (v !== undefined) for (const [a, x] of continuousToDmx(p, v)) raw(a, x);
        } else {
          const name = look.options?.[p.id];
          const o = name !== undefined ? p.options.find((x) => x.name === name) : undefined;
          if (o) raw(p.coarse, o.value);
        }
      }
      // Moving heads: envelope-relative target → speed-limited slew → absolute pan/tilt (calibrated heads only).
      if (lp?.pan !== undefined || lp?.tilt !== undefined) {
        const pan = this.paramOf(f, "pan");
        const tilt = this.paramOf(f, "tilt");
        const cal = this.calibration(f.id);
        if (pan && tilt && this.moveReason(f) === null) {
          const target = { u: clamp01(lp?.pan ?? cal.centre.u), v: clamp01(lp?.tilt ?? cal.centre.v) };
          let prev = this.posOut.get(f.id);
          if (!prev) {
            desk ??= new Map();
            const d = this.deskLook(f, desk).params;
            prev = d?.pan !== undefined && d?.tilt !== undefined ? { u: d.pan, v: d.tilt } : target;
          }
          const sm = smoothing.get(f.id) ?? 0;
          const eased = sm > 0 ? { u: prev.u + (target.u - prev.u) * (1 - 0.85 * sm), v: prev.v + (target.v - prev.v) * (1 - 0.85 * sm) } : target;
          let next = slew(prev, eased, cal.maxSpeed * Math.max(0.001, this.lastDtS));
          if (isRestricted(cal, next.u, next.v)) {
            next = prev;
            this.constrainedIds.add(f.id);
          }
          this.posOut.set(f.id, next);
          moving.add(f.id);
          const abs = toAbsolute(cal, next.u, next.v);
          for (const [a, x] of continuousToDmx(pan, abs.pan)) raw(a, x);
          for (const [a, x] of continuousToDmx(tilt, abs.tilt)) raw(a, x);
        }
      }
    }
    for (const id of [...this.posOut.keys()]) if (!moving.has(id)) this.posOut.delete(id);
    for (const u of engine.getUniverses()) {
      engine.writeLayer(LAYER_PERFORM, u, frames.get(u) ?? new Uint8Array(DMX_SLOTS));
      engine.claimChannels(LAYER_PERFORM, u, claims.get(u) ?? null);
    }
  }

  // ───────────── Phase L3: intelligent lighting hooks ─────────────

  /** Plug in (or remove) the intelligent lighting layer. */
  setReactiveLayer(layer: ReactiveLayer | null): void {
    this.reactive = layer;
    this.changed(true);
  }

  /** Plug in (or remove) the Lighting Show Studio layer (Phase L4). */
  setShowLayer(layer: ShowLayer | null): void {
    this.show = layer;
    this.changed(true);
  }

  /** Phase L4C: report performer actions to the lighting recorder (null = stop). Preview changes are flagged as such. */
  setRecordTap(fn: ((e: LxRecordEvent, ctx: LxRecordContext) => void) | null): void {
    this.recordTap = fn;
  }

  private tap(e: LxRecordEvent): void {
    if (!this.recordTap || this.automating) return;
    try {
      this.recordTap(e, { ...(this.launchCtx ?? { requestedAt: null, quantize: null, source: "ui" }), preview: !!this.previewState });
    } catch {
      /* the recorder must never break a live action */
    }
  }

  private withCtx<T>(ctx: LxRecordContext, fn: () => T): T {
    const was = this.launchCtx;
    this.launchCtx = ctx;
    try {
      return fn();
    } finally {
      this.launchCtx = was;
    }
  }

  /** Re-render now (the show layer's frame changed while nothing else did, e.g. a seek while stopped). */
  refresh(): void {
    this.render();
  }

  /**
   * Record manual overrides — only while automation (reactive mappings, the Director, a running show) is active,
   * and never for the Director's own changes.
   */
  private noteOverride(ids: readonly string[], kinds: readonly OverrideKind[], owner: string | null = null): void {
    if (this.automating || !(this.reactive?.active() || this.show?.active()) || !ids.length) return;
    this.addOverrides(ids, kinds, owner);
  }

  private addOverrides(ids: readonly string[], kinds: readonly OverrideKind[], owner: string | null): void {
    for (const id of ids) {
      let m = this.overrides.get(id);
      if (!m) this.overrides.set(id, (m = new Map()));
      // A persistent override (owner null) is never downgraded to a momentary one.
      for (const k of kinds) if (owner === null || !m.has(k)) m.set(k, owner);
    }
    this.overrideVersion++;
  }

  /**
   * Hold parameter classes on the selection (or `fixtureIds`) against automation: persistent (until released) or
   * momentary (`owner`: released with the pad, a disconnect or a profile change). Nothing about the look changes.
   */
  holdOverride(kinds: readonly OverrideKind[], o: { owner?: string | null; fixtureIds?: readonly string[] } = {}): string | null {
    const ids = (o.fixtureIds ?? this.targets().map((f) => f.id)).filter((id) => this.fixture(id));
    if (!ids.length) return this.say("Select fixtures or a group first");
    this.addOverrides(ids, kinds, o.owner ?? null);
    this.changed(false);
    return null;
  }

  /** Release overrides (ids null = every fixture; kinds null = every class; owner = only that owner's). Returns how many. */
  releaseOverrides(ids: readonly string[] | null, kinds: readonly OverrideKind[] | null = null, owner?: string): number {
    let n = 0;
    for (const id of ids ?? [...this.overrides.keys()]) {
      const m = this.overrides.get(id);
      if (!m) continue;
      for (const [k, who] of [...m]) {
        if (kinds && !kinds.includes(k)) continue;
        if (owner !== undefined && who !== owner) continue;
        m.delete(k);
        n++;
      }
      if (!m.size) this.overrides.delete(id);
    }
    if (n) {
      this.overrideVersion++;
      this.changed(false);
    }
    return n;
  }

  hasOverride(fixtureId: string, kind: OverrideKind): boolean {
    return this.overrides.get(fixtureId)?.has(kind) ?? false;
  }

  overridesOf(fixtureId: string): { kind: OverrideKind; owner: string | null }[] {
    return [...(this.overrides.get(fixtureId) ?? [])].map(([kind, owner]) => ({ kind, owner }));
  }

  /** Fixtures with any override. */
  overriddenFixtures(): string[] {
    return [...this.overrides.keys()];
  }

  getOverrideVersion(): number {
    return this.overrideVersion;
  }

  /** The Director set this fixture's look, or one of its effects runs on it. */
  isAutomated(fixtureId: string): boolean {
    return this.automatedIds.has(fixtureId) || this.live.effects.some((e) => e.owner === DIRECTOR_OWNER && e.targets.includes(fixtureId));
  }

  /** The Director's running effects. */
  directorEffects(): readonly EffectInstance[] {
    return this.live.effects.filter((e) => e.owner === DIRECTOR_OWNER);
  }

  /** A user latched effect on this fixture drives the same thing as `def` (yours win over the Director's). */
  private userEffectOn(st: PerformState, fixtureId: string, def: EffectDef): boolean {
    return st.effects.some((e) => e.owner !== DIRECTOR_OWNER && e.mode === "latched" && e.targets.includes(fixtureId) && drivesOverlap(effectDef(e.type)?.drives ?? {}, def.drives));
  }

  private directorEffect(st: PerformState, type: EffectType, settings: EffectSettings, fixtures: readonly FixtureInfo[], presetId?: string): void {
    const def = effectDef(type);
    if (!def) return;
    if (def.drives.position && !this.host.isArmed()) return; // movement needs the output armed — never armed by automation
    const ids = fixtures.filter((f) => this.effectReason(def, f) === null && !this.hasOverride(f.id, def.drives.position ? "position" : "effect") && !this.userEffectOn(st, f.id, def)).map((f) => f.id);
    if (!ids.length) return;
    const inst: EffectInstance = { id: newId("fx"), type, targets: ids, settings, mode: "latched", owner: DIRECTOR_OWNER, startedAt: this.now(), seq: ++this.effectSeq, ...(presetId ? { presetId } : {}) };
    st.effects.push(inst);
    st.effects.sort((a, b) => (a.mode === b.mode ? a.seq - b.seq : a.mode === "latched" ? -1 : 1));
    this.effectPhase.set(inst.id, { cycles: this.initialCycles(settings), elapsed: 0 });
  }

  /**
   * Apply a Director look to the LIVE state (preview stays isolated): colours, brightness, a scene's looks / effects
   * (partial), effects or an effect preset — only on `plan.fixtureIds`, never on overridden parameter classes, never
   * on fixtures sound-to-light owns (unless MANUAL), and never over your own latched effects. Never arms anything.
   */
  automate(plan: AutomationPlan): string | null {
    const fixtures = plan.fixtureIds.map((id) => this.fixture(id)).filter((f): f is FixtureInfo => !!f && !f.excluded && (this.manual || !this.ownedBy(f.id) || this.colourOnlyOk(f, plan)));
    if (!fixtures.length) return "No fixtures the Director may use";
    const allowed = new Set(fixtures.map((f) => f.id));
    const st = cloneState(this.live);
    this.automating = true;
    try {
      const replaceFx = (plan.effects !== undefined && plan.effects !== null) || !!plan.effectPreset || !!plan.scene;
      if (replaceFx) st.effects = st.effects.filter((e) => e.owner !== DIRECTOR_OWNER);
      if (plan.scene) {
        const scene = this.config.scenes.find((s) => s.id === plan.scene);
        if (scene) {
          for (const [id, l] of Object.entries(scene.looks)) {
            const f = this.fixture(id);
            if (!f || !allowed.has(id)) continue;
            const look = cloneLook(st.looks[id] ?? {});
            if (l.colour && isHex(l.colour) && !this.hasOverride(id, "colour")) look.colour = hexToRgb(l.colour);
            if (typeof l.dimmer === "number" && !this.hasOverride(id, "dimmer")) look.dimmer = clamp01(l.dimmer);
            if (l.params && !this.hasOverride(id, "param"))
              for (const [k, v] of Object.entries(l.params) as [ParamId, number][]) {
                if (typeof v !== "number" || !this.paramOf(f, k) || k === "pan" || k === "tilt") continue;
                look.params = { ...look.params, [k]: clamp01(k === "uv" ? Math.min(v, this.cfg().safety.uvMax ?? 1) : v) };
              }
            st.looks[id] = look;
            this.automatedIds.add(id);
          }
          for (const se of scene.fx ?? []) this.directorEffect(st, se.type, effectSettings(se.type, se.settings), fixtures.filter((f) => !se.targets || se.targets.includes(f.id)));
        }
      }
      for (const f of fixtures) {
        let look: FixtureLook | null = null;
        const hex = plan.colours?.[f.id];
        const colourOnly = !this.manual && this.colourOnlyOk(f, plan) && !!this.ownedBy(f.id);
        if (colourOnly) this.colourOnlyIds.add(f.id); else this.colourOnlyIds.delete(f.id);
        if (hex && !this.hasOverride(f.id, "colour")) {
          const base = cloneLook(st.looks[f.id] ?? {});
          if (colourOnly) delete base.dimmer;
          look = f.canColour ? { ...base, colour: hexToRgb(hex) } : this.wheelLook(base, f, hex, { n: 0 }) ?? null;
        }
        if (!colourOnly && !plan.keepDimmer && plan.dimmer !== undefined && plan.dimmer !== null && !this.hasOverride(f.id, "dimmer")) {
          const base = look ?? cloneLook(st.looks[f.id] ?? {});
          if (f.hasDimmer || base.colour || f.capabilities.includes("generic")) look = { ...base, dimmer: clamp01(plan.dimmer) };
        }
        if (look) {
          st.looks[f.id] = look;
          this.automatedIds.add(f.id);
        }
      }
      if (plan.effects) for (const fx of plan.effects) this.directorEffect(st, fx.type, effectSettings(fx.type, fx.settings), fixtures);
      if (plan.effectPreset) {
        const p = this.config.effectPresets.find((x) => x.id === plan.effectPreset);
        if (p) this.directorEffect(st, p.type, effectSettings(p.type, p.settings), fixtures, p.id);
      }
      this.commit(st, plan.fadeMs, true);
      this.prunePhases();
    } finally {
      this.automating = false;
    }
    return null;
  }

  /** Colour-only takeover is allowed for a colour-capable, non-laser fixture with its own dimmer (so intensity can stay with sound-to-light). */
  private colourOnlyOk(f: FixtureInfo, plan: AutomationPlan): boolean {
    return !!plan.colourOnly && f.type !== "laser" && f.canColour && f.hasDimmer;
  }

  /** Continuous tuning of the Director's effects (intensity follows the music) — no fade, no new state. */
  tuneDirectorEffects(patch: { intensity?: number }): void {
    if (patch.intensity === undefined) return;
    const v = clamp01(patch.intensity);
    for (const e of this.live.effects) if (e.owner === DIRECTOR_OWNER && e.type !== "dropAccent" && Math.abs(e.settings.intensity - v) > 0.005) e.settings = { ...e.settings, intensity: v };
  }

  /** Stop automation: the Director's effects stop and the looks it set go back (overridden fixtures keep yours). */
  releaseAutomation(fadeMs = 0): void {
    const st = cloneState(this.live);
    const before = st.effects.length;
    st.effects = st.effects.filter((e) => e.owner !== DIRECTOR_OWNER);
    let changed = st.effects.length !== before;
    for (const id of this.automatedIds) {
      const ov = this.overrides.get(id);
      if (ov?.has("colour") || ov?.has("dimmer") || ov?.has("param")) continue;
      if (st.looks[id]) {
        delete st.looks[id];
        changed = true;
      }
    }
    this.automatedIds.clear(); this.colourOnlyIds.clear();
    if (changed) {
      this.automating = true;
      try {
        this.commit(st, fadeMs, true);
      } finally {
        this.automating = false;
      }
      this.prunePhases();
    }
  }

  /** Unified Show Control: give back only these automated fixtures (their looks go back to the desk / other layers). Overridden parameters keep yours. */
  releaseAutomationFor(ids: readonly string[], fadeMs = 0): void {
    const st = cloneState(this.live);
    let changed = false;
    for (const id of ids) {
      if (!this.automatedIds.has(id)) continue;
      this.automatedIds.delete(id); this.colourOnlyIds.delete(id);
      const ov = this.overrides.get(id);
      if (ov?.has("colour") || ov?.has("dimmer") || ov?.has("param")) continue;
      if (st.looks[id]) { delete st.looks[id]; changed = true; }
    }
    if (!changed) return;
    this.automating = true;
    try { this.commit(st, fadeMs, true); } finally { this.automating = false; }
    this.prunePhases();
  }

  // ───────────── launch timing ─────────────

  quantize(): Quantize {
    return this.config.settings.quantize;
  }

  /** Run `run` now, or queue it on the shared scheduler at the configured boundary. */
  private launch(key: string, label: string, run: () => string | null, opts: ActionOpts, validate?: () => string | null): string | null {
    const q = opts.quantize ?? this.quantize();
    const ctx: LxRecordContext = { requestedAt: this.now(), quantize: q, source: opts.source ?? "ui" };
    if (q === "immediate" || !this.scheduler || this.isPreview()) {
      const why = validate?.() ?? null;
      return why ? this.say(why) : this.withCtx({ ...ctx, quantize: "immediate" }, run);
    }
    const queued = this.scheduler.queued(key);
    if (queued) {
      this.scheduler.cancel(queued.id, "Cancelled (pressed again)");
      return null;
    }
    const a = this.scheduler.request({
      type: "lighting",
      key,
      label,
      source: opts.source ?? "ui",
      owner: opts.owner ?? null,
      decks: [],
      quantize: q,
      clock: "master",
      conflictGroup: "lighting:look",
      fallbackImmediate: this.config.settings.fallbackImmediate,
      validate,
      run: () => this.withCtx(ctx, run),
    });
    if (a.status === "rejected") return this.say(`${label}: ${a.reason}`);
    return null;
  }

  queuedAction(key: string): ScheduledAction | null {
    return this.scheduler?.queued(key) ?? null;
  }

  // ───────────── colour, palette, level ─────────────

  /** Set a colour (built-in or saved colour id, or #rrggbb) on the selection. */
  setColour(colour: string, opts: ActionOpts = {}): string | null {
    const c = isHex(colour) ? { id: colour, name: colour, hex: colour } : findColour(colour, this.config.colours);
    if (!c) return this.say("That colour no longer exists");
    const ids = this.targets().map((f) => f.id);
    if (!ids.length) return this.say("Select fixtures or a group first");
    const rgb = hexToRgb(c.hex);
    return this.launch(`light:colour:${c.id}`, `Colour ${c.name}`, () => {
      const approx = { n: 0 };
      const why = this.applyToTargets(ids.filter((id) => this.fixture(id)), "colour", (look, f) => (f.canColour ? { ...look, colour: rgb } : this.wheelLook(look, f, c.hex, approx)));
      if (!why) this.lastColour = c.id;
      if (!why && approx.n) this.say(`${c.name}: ${approx.n} colour-wheel fixture(s) got the nearest documented slot (approximate)`);
      return why;
    }, opts, () => (ids.some((id) => this.fixture(id)) ? null : "The selected fixtures no longer exist"));
  }

  /** Spread a palette over the selection (order: universe, then address). */
  /** A palette's colours (#rrggbb), built-in or saved; null = no such palette (L5B transitions / triggers). */
  paletteColours(paletteId: string): string[] | null {
    const p = findPalette(paletteId, this.config.palettes);
    return p ? [...p.colours] : null;
  }

  setPalette(paletteId: string, opts: ActionOpts = {}): string | null {
    const p = findPalette(paletteId, this.config.palettes);
    if (!p) return this.say("That palette no longer exists");
    if (!p.colours.length) return this.say(`${p.name} has no colours yet`);
    const targets = this.targets().filter((f) => f.canColour || this.wheelColours(f));
    if (!targets.length) return this.say(this.targets().length ? "The selected fixtures can't take a colour" : "Select fixtures or a group first");
    const plan = assignPalette(targets, p.colours);
    return this.launch(`light:palette:${p.id}`, `Palette ${p.name}`, () => {
      const approx = { n: 0 };
      const why = this.applyToTargets([...plan.keys()], "colour", (look, f) => (f.canColour ? { ...look, colour: hexToRgb(plan.get(f.id)!) } : this.wheelLook(look, f, plan.get(f.id)!, approx)));
      if (!why) {
        this.lastPalette = p.id;
        this.lastColour = null;
      }
      return why;
    }, opts);
  }

  /** One colour component (0..1) on the selection (MIDI faders: lighting.colour.red/green/blue). */
  setComponent(comp: "r" | "g" | "b", v: number): string | null {
    return this.applyToTargets(this.targets().map((f) => f.id), "colour", (look) => ({ ...look, colour: { ...(look.colour ?? { r: 0, g: 0, b: 0 }), [comp]: clamp01(v) } }));
  }

  /** Level (0..1) of the selection. */
  setLevel(v: number): string | null {
    const level = clamp01(v);
    return this.applyToTargets(this.targets().map((f) => f.id), "dim", (look, f) => (!f.hasDimmer && !look.colour && !f.capabilities.includes("generic") ? null : { ...look, dimmer: level }));
  }

  nudgeLevel(dir: 1 | -1): string | null {
    const cur = this.selectionLevel() ?? 1;
    return this.setLevel(Math.round((cur + dir * 0.05) * 100) / 100);
  }

  /** Level of every member of a group (group fader). Members that differ become equal. */
  setGroupLevel(groupId: string, v: number): string | null {
    const ids = this.membersOf(groupId).map((f) => f.id);
    if (!ids.length) return this.say("That group has no fixtures that can take a level");
    const level = clamp01(v);
    return this.applyToTargets(ids, "dim", (look, f) => (!f.hasDimmer && !look.colour && !f.capabilities.includes("generic") ? null : { ...look, dimmer: level }));
  }

  setFixtureLevel(fixtureId: string, v: number): string | null {
    const level = clamp01(v);
    return this.applyToTargets([fixtureId], "dim", (look, f) => (!f.hasDimmer && !look.colour && !f.capabilities.includes("generic") ? null : { ...look, dimmer: level }));
  }

  /** Hold a group dark (and back). Its fixtures' levels are kept for when it comes back. */
  toggleGroupMute(groupId: string): string | null {
    if (groupId !== ALL_GROUP && !this.config.groups.some((g) => g.id === groupId)) return this.say("That fixture group no longer exists");
    const st = cloneState(this.working());
    st.muted = st.muted.includes(groupId) ? st.muted.filter((g) => g !== groupId) : [...st.muted, groupId];
    this.commit(st, 0);
    return null;
  }

  /** Give the selection (or everything) back to the desk / sound-to-light. */
  release(scope: "selection" | "all" = "selection"): void {
    const st = cloneState(this.working());
    if (!this.isPreview()) this.releaseOverrides(scope === "all" ? null : this.targets().map((f) => f.id));
    if (scope === "all") {
      st.looks = {};
      st.muted = [];
      st.effects = [];
    } else {
      const gone = new Set(this.targets().map((f) => f.id));
      for (const id of gone) delete st.looks[id];
      st.effects = st.effects.map((e) => ({ ...e, targets: e.targets.filter((id) => !gone.has(id)) })).filter((e) => e.targets.length);
    }
    this.commit(st, 0);
    this.tap({ kind: "release", fixtures: scope === "all" ? null : this.targets().map((f) => f.id) });
    this.prunePhases();
    if (scope === "all") {
      this.activeScene = null;
      this.lastColour = null;
      this.lastPalette = null;
    }
  }

  setManualOverride(on: boolean): void {
    if (on === this.manual) return;
    this.manual = on;
    if (!on) {
      // Hand automation-owned fixtures back: drop their manual looks.
      const st = cloneState(this.live);
      for (const id of Object.keys(st.looks)) if (this.ownedBy(id)) delete st.looks[id];
      this.live = st;
    }
    this.changed(true);
  }

  // ───────────── preview ─────────────

  /** "Last applied" marks before preview started (put back when the preview is discarded). */
  private beforePreview: { colour: string | null; palette: string | null } | null = null;

  /** Preview: actions change a copy that never reaches the fixtures; leaving it discards the copy. */
  setPreview(on: boolean): void {
    if (on === this.isPreview()) return;
    if (on) {
      this.previewState = cloneState(this.live);
      this.beforePreview = { colour: this.lastColour, palette: this.lastPalette };
    } else {
      this.previewState = null;
      if (this.beforePreview) {
        this.lastColour = this.beforePreview.colour;
        this.lastPalette = this.beforePreview.palette;
      }
      this.beforePreview = null;
    }
    this.changed(false);
  }

  /** Explicit: make the previewed look live (and leave preview). */
  applyPreview(): string | null {
    if (!this.previewState) return this.say("Preview isn't on");
    const st = this.previewState;
    this.previewState = null;
    this.beforePreview = null; // the previewed colour / palette are now the live ones
    this.commit(st, this.config.settings.fadeMs);
    return null;
  }

  // ───────────── scenes ─────────────

  scenes(): LightingScene[] {
    return [...this.config.scenes].sort((a, b) => a.slot - b.slot);
  }

  sceneBySlot(slot: number): LightingScene | null {
    return this.config.scenes.find((s) => s.slot === slot) ?? null;
  }

  /** Fixture ids a scene refers to that no longer exist. */
  sceneProblems(scene: LightingScene): string[] {
    const ids = new Set(this.fixtures().map((f) => f.id));
    return Object.keys(scene.looks).filter((id) => !ids.has(id));
  }

  /** Launch (or, in preview, preview) the scene on a pad slot. */
  launchScene(slot: number, opts: ActionOpts = {}): string | null {
    const scene = this.sceneBySlot(slot);
    if (!scene) return this.say(`Scene pad ${slot} is empty — hold Mixer and press it to capture the current look`);
    const id = scene.id;
    return this.launch(`light:scene:${id}`, `Scene ${scene.name}`, () => this.applyScene(id), opts, () => (this.config.scenes.some((s) => s.id === id) ? null : "That scene was deleted"));
  }

  /** Preview a scene (enters preview if needed). */
  previewScene(slot: number): string | null {
    if (!this.sceneBySlot(slot)) return this.say(`Scene pad ${slot} is empty`);
    this.setPreview(true);
    return this.applyScene(this.sceneBySlot(slot)!.id);
  }

  private applyScene(sceneId: string): string | null {
    const scene = this.config.scenes.find((s) => s.id === sceneId);
    if (!scene) return this.say("That scene was deleted");
    const known = new Set(this.fixtures().filter((f) => !f.excluded).map((f) => f.id));
    const st = scene.kind === "full" ? { ...emptyState(), effects: this.working().effects.filter((e) => e.mode === "momentary").map((e) => ({ ...e, targets: [...e.targets] })) } : cloneState(this.working());
    let skippedOwned = 0;
    let skippedMove = 0;
    // Existing effects first (a scene can switch sound-to-light off before taking its fixtures).
    if (scene.effects && !this.isPreview()) {
      const e = scene.effects;
      const patch: Partial<SoundSettings> = {};
      if (e.sound !== undefined) patch.enabled = e.sound;
      if (e.beatFlash !== undefined) patch.beatFlash = e.beatFlash;
      if (e.downbeatAccent !== undefined) patch.downbeatAccent = e.downbeatAccent;
      if (Object.keys(patch).length) this.host.setSound(patch);
      if (e.movement !== undefined) this.host.setMovement({ enabled: e.movement });
    }
    for (const [id, l] of Object.entries(scene.looks)) {
      if (!known.has(id)) continue;
      if (!this.isPreview() && !this.manual && this.ownedBy(id)) {
        skippedOwned++;
        continue;
      }
      const look: FixtureLook = cloneLook({ ...(scene.kind === "partial" ? st.looks[id] : {}) });
      if (l.colour && isHex(l.colour)) look.colour = hexToRgb(l.colour);
      if (typeof l.dimmer === "number") look.dimmer = clamp01(l.dimmer);
      const f = this.fixture(id)!;
      if (l.params) {
        for (const [k, v] of Object.entries(l.params) as [ParamId, number][]) {
          if (typeof v !== "number" || !this.paramOf(f, k)) continue;
          if ((k === "pan" || k === "tilt") && this.moveReason(f) !== null) {
            skippedMove++;
            continue;
          }
          look.params = { ...look.params, [k]: clamp01(k === "uv" ? Math.min(v, this.cfg().safety.uvMax ?? 1) : v) };
        }
      }
      if (l.options) {
        for (const [k, name] of Object.entries(l.options) as [ParamId, string][]) {
          if (this.paramOf(f, k)?.options.some((o) => o.name === name)) look.options = { ...look.options, [k]: name };
        }
      }
      st.looks[id] = look;
    }
    // Phase L2 effects stored in the scene (fixtures that can't run them, or are owned, are skipped).
    for (const se of scene.fx ?? []) {
      const def = effectDef(se.type);
      if (!def) continue;
      const ids = (se.targets ?? []).filter((id) => {
        const f = this.fixture(id);
        return !!f && known.has(id) && this.effectReason(def, f) === null && (this.isPreview() || this.manual || !this.ownedBy(id));
      });
      if (!ids.length) continue;
      const settings = effectSettings(se.type, se.settings);
      const inst: EffectInstance = { id: newId("fx"), type: se.type, targets: ids, settings, mode: "latched", owner: null, startedAt: this.now(), seq: ++this.effectSeq };
      this.addEffect(st, inst);
      this.effectPhase.set(inst.id, { cycles: this.initialCycles(settings), elapsed: 0 });
    }
    const groups = new Set(this.config.groups.map((g) => g.id).concat(ALL_GROUP));
    if (scene.muted) st.muted = scene.kind === "full" ? scene.muted.filter((g) => groups.has(g)) : [...new Set([...st.muted, ...scene.muted.filter((g) => groups.has(g))])];
    if (!this.isPreview()) {
      this.previousLive = cloneState(this.live);
      this.activeScene = scene.id;
      // Phase L3: a scene you launch holds those fixtures' looks against automation.
      const touched = Object.keys(scene.looks).filter((id) => known.has(id));
      this.noteOverride(touched, ["colour", "dimmer", "param"]);
    }
    this.commit(st, scene.fadeMs);
    this.tap({ kind: "scene", sceneId: scene.id, fixtures: Object.keys(scene.looks).filter((id) => known.has(id)), fadeMs: scene.fadeMs });
    const missing = this.sceneProblems(scene).length;
    if (missing) this.say(`${scene.name}: ${missing} fixture(s) in this scene no longer exist — skipped`);
    if (skippedOwned) this.say(`${scene.name}: ${skippedOwned} fixture(s) left to sound-to-light (press MANUAL to take them over)`);
    if (skippedMove) this.say(`${scene.name}: positions for ${skippedMove} uncalibrated head(s) were skipped`);
    this.prunePhases();
    return null;
  }

  restorePrevious(): string | null {
    if (!this.previousLive) return this.say("No previous look to restore");
    const prev = this.previousLive;
    this.previousLive = cloneState(this.live);
    this.activeScene = null;
    this.previewState = null;
    this.commit(prev, this.config.settings.fadeMs);
    return null;
  }

  /** Next / previous saved scene after the active one (by slot). */
  stepScene(dir: 1 | -1, opts: ActionOpts = {}): string | null {
    const list = this.scenes();
    if (!list.length) return this.say("No scenes saved yet");
    const i = list.findIndex((s) => s.id === this.activeScene);
    const next = list[(i < 0 ? (dir > 0 ? 0 : list.length - 1) : i + dir + list.length) % list.length];
    return this.launchScene(next.slot, opts);
  }

  /**
   * Capture the current performance look into a scene slot. Protected: only into an EMPTY slot from a pad
   * (Mixer + empty pad); replacing a scene is done in Lighting → Live Performance.
   */
  captureScene(slot: number, opts: { name?: string; category?: SceneCategory; kind?: "full" | "partial"; replace?: boolean } = {}): string | null {
    if (slot < 1 || slot > MAX_SCENE_SLOTS) return this.say("No such scene pad");
    const existing = this.sceneBySlot(slot);
    if (existing && !opts.replace) return this.say(`Pad ${slot} already holds "${existing.name}" — replace it in Lighting → Live Performance`);
    const st = this.working();
    const looks: LightingScene["looks"] = {};
    for (const [id, l] of Object.entries(st.looks))
      looks[id] = {
        ...(l.colour ? { colour: rgbToHex(l.colour) } : {}),
        ...(l.dimmer !== undefined ? { dimmer: l.dimmer } : {}),
        ...(l.params && Object.keys(l.params).length ? { params: { ...l.params } } : {}),
        ...(l.options && Object.keys(l.options).length ? { options: { ...l.options } } : {}),
      };
    const fx: StoredEffect[] = st.effects.filter((e) => e.mode === "latched" && e.stoppingAt === undefined).map((e) => ({ type: e.type, targets: [...e.targets], settings: structuredClone(e.settings) }));
    if (!Object.keys(looks).length && !st.muted.length && !fx.length) return this.say("Nothing to capture — set some colours or levels first");
    const first = Object.values(looks).find((l) => l.colour)?.colour ?? "#ffffff";
    const scene: LightingScene = {
      id: existing?.id ?? newId("scene"),
      slot,
      name: opts.name ?? existing?.name ?? `Scene ${slot}`,
      category: opts.category ?? existing?.category ?? "Custom",
      colour: first,
      kind: opts.kind ?? "full",
      looks,
      muted: [...st.muted],
      ...(fx.length ? { fx } : {}),
      fadeMs: existing?.fadeMs ?? 0,
    };
    this.host.patchPerformance({ scenes: [...this.config.scenes.filter((s) => s.slot !== slot), scene] });
    return null;
  }

  saveScene(scene: LightingScene): string | null {
    if (!scene.name.trim()) return "A scene needs a name";
    if (!SCENE_CATEGORIES.includes(scene.category)) return "Unknown scene category";
    if (scene.slot < 1 || scene.slot > MAX_SCENE_SLOTS) return "Scene pad must be 1–128";
    const clash = this.config.scenes.find((s) => s.slot === scene.slot && s.id !== scene.id);
    if (clash) return `Pad ${scene.slot} already holds "${clash.name}"`;
    this.host.patchPerformance({ scenes: [...this.config.scenes.filter((s) => s.id !== scene.id), { ...scene, name: scene.name.trim() }] });
    return null;
  }

  duplicateScene(sceneId: string): string | null {
    const s = this.config.scenes.find((x) => x.id === sceneId);
    if (!s) return "That scene no longer exists";
    const slot = freeSlot(this.config.scenes, MAX_SCENE_SLOTS);
    if (!slot) return "All 128 scene pads are used";
    this.host.patchPerformance({ scenes: [...this.config.scenes, { ...structuredClone(s), id: newId("scene"), slot, name: `${s.name} copy` }] });
    return null;
  }

  deleteScene(sceneId: string): void {
    if (this.activeScene === sceneId) this.activeScene = null;
    this.host.patchPerformance({ scenes: this.config.scenes.filter((s) => s.id !== sceneId) });
  }

  /** Scenes as a file (dbdj.lighting-scenes/1). */
  exportScenes(): string {
    return JSON.stringify({ schema: "dbdj.lighting-scenes/1", scenes: this.config.scenes }, null, 2);
  }

  /**
   * Import scenes. Invalid scenes are rejected; references to fixtures that aren't patched are dropped (and
   * reported); imported scenes go to free pads. Importing never changes the lights.
   */
  importScenes(text: string): { added: number; errors: string[]; idMap: Record<string, string> } {
    const idMap: Record<string, string> = {};
    const errors: string[] = [];
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch (err) {
      return { added: 0, errors: [`Not valid JSON: ${String(err)}`], idMap };
    }
    const list = (raw as { schema?: unknown; scenes?: unknown })?.scenes;
    if ((raw as { schema?: unknown })?.schema !== "dbdj.lighting-scenes/1" || !Array.isArray(list)) return { added: 0, errors: ["Not a Donkey Billabong lighting scenes file"], idMap };
    const known = new Set(this.fixtures().map((f) => f.id));
    const scenes = [...this.config.scenes];
    let added = 0;
    for (const s of list as Partial<LightingScene>[]) {
      if (!s || typeof s.name !== "string" || !s.looks || typeof s.looks !== "object") {
        errors.push("A scene without a name or looks was skipped");
        continue;
      }
      const looks: LightingScene["looks"] = {};
      let dropped = 0;
      for (const [id, l] of Object.entries(s.looks)) {
        if (!known.has(id)) {
          dropped++;
          continue;
        }
        const ok = sanitiseSceneLook(l);
        if (Object.keys(ok).length) looks[id] = ok;
      }
      if (dropped) errors.push(`${s.name}: ${dropped} fixture reference(s) not in this rig were dropped`);
      const slot = freeSlot(scenes, MAX_SCENE_SLOTS);
      if (!slot) {
        errors.push(`${s.name}: no free scene pad`);
        continue;
      }
      const nid = newId("scene"); if (typeof s.id === "string") idMap[s.id] = nid;
      scenes.push({
        id: nid,
        slot,
        name: s.name,
        category: SCENE_CATEGORIES.includes(s.category as SceneCategory) ? (s.category as SceneCategory) : "Custom",
        colour: isHex(s.colour) ? s.colour : "#ffffff",
        kind: s.kind === "partial" ? "partial" : "full",
        looks,
        muted: [],
        ...(s.effects && typeof s.effects === "object" ? { effects: { ...s.effects } } : {}),
        ...(Array.isArray(s.fx) ? { fx: s.fx.filter((e) => e && isEffectType(e.type)).map((e) => ({ type: e.type, targets: Array.isArray(e.targets) ? e.targets.filter((id) => known.has(id)) : [], settings: effectSettings(e.type, e.settings && typeof e.settings === "object" ? e.settings : {}) })) } : {}),
        fadeMs: typeof s.fadeMs === "number" ? Math.max(0, Math.min(10000, s.fadeMs)) : 0,
      });
      added++;
    }
    if (added) this.host.patchPerformance({ scenes });
    return { added, errors, idMap };
  }

  // ───────────── groups, colours, palettes (configuration) ─────────────

  createGroup(name: string, fixtureIds: string[] = []): LightingGroup | string {
    const slot = freeSlot(this.config.groups, MAX_GROUP_SLOTS);
    if (!slot) return "All 64 group pads are used";
    const g: LightingGroup = { id: newId("group"), name: name.trim() || `Group ${slot}`, colour: GROUP_COLOURS[(slot - 1) % GROUP_COLOURS.length], fixtureIds: [...new Set(fixtureIds)], slot };
    this.host.patchPerformance({ groups: [...this.config.groups, g] });
    return g;
  }

  updateGroup(id: string, patch: Partial<Omit<LightingGroup, "id">>): string | null {
    const g = this.config.groups.find((x) => x.id === id);
    if (!g) return "That group no longer exists";
    if (patch.slot !== undefined) {
      if (patch.slot < 1 || patch.slot > MAX_GROUP_SLOTS) return "Group pad must be 1–64";
      const clash = this.config.groups.find((x) => x.slot === patch.slot && x.id !== id);
      if (clash) return `Pad ${patch.slot} already shows "${clash.name}"`;
    }
    const next = { ...g, ...patch, ...(patch.fixtureIds ? { fixtureIds: [...new Set(patch.fixtureIds)] } : {}), ...(patch.name !== undefined ? { name: patch.name.trim() || g.name } : {}) };
    this.host.patchPerformance({ groups: this.config.groups.map((x) => (x.id === id ? next : x)) });
    return null;
  }

  /** Delete a group: the fixtures and their looks are untouched; it leaves the selection and mutes. */
  deleteGroup(id: string): void {
    this.selGroups.delete(id);
    if (!this.selGroups.size && !this.selFixtures.size) this.selGroups.add(ALL_GROUP);
    this.live = { ...this.live, muted: this.live.muted.filter((g) => g !== id) };
    if (this.previewState) this.previewState = { ...this.previewState, muted: this.previewState.muted.filter((g) => g !== id) };
    this.host.patchPerformance({ groups: this.config.groups.filter((g) => g.id !== id) });
  }

  saveColour(name: string, hex: string, id?: string): LightingColour | string {
    if (!isHex(hex)) return "Colours are #rrggbb";
    const c: LightingColour = { id: id ?? newId("colour"), name: name.trim() || hex, hex };
    this.host.patchPerformance({ colours: [...this.config.colours.filter((x) => x.id !== c.id), c] });
    return c;
  }

  deleteColour(id: string): void {
    this.host.patchPerformance({ colours: this.config.colours.filter((c) => c.id !== id) });
  }

  savePalette(p: LightingPalette): string | null {
    if (BUILT_IN_PALETTES.some((b) => b.id === p.id)) return "Built-in palettes can't be changed — duplicate it first";
    if (!p.name.trim()) return "A palette needs a name";
    if (!p.colours.length || !p.colours.every(isHex)) return "A palette needs at least one #rrggbb colour";
    this.host.patchPerformance({ palettes: [...this.config.palettes.filter((x) => x.id !== p.id), { ...p, name: p.name.trim() }] });
    return null;
  }

  duplicatePalette(id: string): LightingPalette | string {
    const p = findPalette(id, this.config.palettes);
    if (!p) return "That palette no longer exists";
    const copy: LightingPalette = { id: newId("palette"), name: `${p.name} copy`, colours: [...p.colours] };
    this.host.patchPerformance({ palettes: [...this.config.palettes, copy] });
    return copy;
  }

  deletePalette(id: string): void {
    this.host.patchPerformance({ palettes: this.config.palettes.filter((p) => p.id !== id) });
  }

  /** Custom colour / palette by position (the Launchpad "Custom" pads). */
  customColour(n: number): LightingColour | null {
    return this.config.colours[n - 1] ?? null;
  }

  customPalette(n: number): LightingPalette | null {
    return this.config.palettes[n - 1] ?? null;
  }

  setSettings(patch: Partial<LightingPerformanceConfig["settings"]>): void {
    this.host.patchPerformance({ settings: { ...this.config.settings, ...patch } });
  }

  cycleFade(): void {
    const i = FADE_STEPS_MS.indexOf(this.config.settings.fadeMs as (typeof FADE_STEPS_MS)[number]);
    this.setSettings({ fadeMs: FADE_STEPS_MS[(i + 1) % FADE_STEPS_MS.length] });
  }

  cycleQuantize(): void {
    const i = LIGHTING_QUANTIZE.indexOf(this.quantize());
    this.setSettings({ quantize: LIGHTING_QUANTIZE[(i + 1) % LIGHTING_QUANTIZE.length] });
  }

  quantizeLabel(q: Quantize = this.quantize()): string {
    return QUANTIZE_OPTIONS.find((o) => o.id === q)?.label ?? q;
  }

  // ───────────── Phase L2: parameters ─────────────

  /** A colour-wheel parameter with at least one slot of known colour, or null. */
  wheelColours(f: FixtureInfo): FixtureParam | null {
    const p = this.paramOf(f, "colorWheel");
    return p && p.options.some((o) => o.colour) ? p : null;
  }

  /** A look with a colour applied: RGB where the fixture mixes colour, else the nearest documented wheel slot. */
  colourLook(look: FixtureLook, f: FixtureInfo, hex: string): FixtureLook | null {
    return f.canColour ? { ...look, colour: hexToRgb(hex) } : this.wheelLook(look, f, hex, { n: 0 });
  }

  /** Nearest documented colour-wheel slot for a colour (counts approximations). */
  private wheelLook(look: FixtureLook, f: FixtureInfo, hex: string, approx: { n: number }): FixtureLook | null {
    const p = this.wheelColours(f);
    const hit = p ? nearestWheelSlot(p, hex) : null;
    if (!p || !hit) return null;
    if (hit.approximate) approx.n++;
    return { ...look, options: { ...look.options, colorWheel: p.options[hit.index].name } };
  }

  private lookValue(look: FixtureLook | null, id: ParamId): number | null {
    if (!look) return null;
    if (id === "dimmer") return look.dimmer ?? null;
    if (id === "red" || id === "green" || id === "blue") return look.colour ? look.colour[id === "red" ? "r" : id === "green" ? "g" : "b"] : null;
    return look.params?.[id] ?? null;
  }

  /** A parameter across the selection: who has it, current value(s), mixed, options, owned. */
  paramStatus(id: ParamId, which: "live" | "preview" = this.isPreview() ? "preview" : "live"): ParamStatus {
    const targets = this.targets();
    const supported = targets.filter((f) => this.paramOf(f, id));
    const owned = which === "live" && !this.manual ? supported.filter((f) => this.ownedBy(f.id)).length : 0;
    const vals: number[] = [];
    let option: string | null = null;
    for (const f of supported) {
      const look = this.lookOf(f.id, which);
      const v = this.lookValue(look, id);
      if (v !== null) vals.push(v);
      if (option === null && look?.options?.[id] !== undefined) option = look.options[id] ?? null;
    }
    const max = vals.length ? Math.max(...vals) : null;
    const min = vals.length ? Math.min(...vals) : null;
    let actual: number | null = null;
    if (max === null && supported.length && paramMeta(id).kind === "continuous") {
      const frames = new Map<number, Uint8Array>();
      for (const f of supported) {
        let frame = frames.get(f.universe);
        if (!frame) frames.set(f.universe, (frame = this.host.engine.merged(f.universe, [LAYER_PERFORM, LAYER_IDENTIFY])));
        const p = this.paramOf(f, id);
        if (p) actual = Math.max(actual ?? 0, dmxToContinuous(p, frame));
      }
    }
    return {
      id,
      supported,
      actual,
      unsupported: targets.length - supported.length,
      owned,
      value: max,
      min,
      mixed: max !== null && min !== null && (max - min > 0.005 || vals.length < supported.length),
      option,
      options: supported[0] ? this.paramOf(supported[0], id)?.options ?? [] : [],
    };
  }

  /** Set a continuous parameter (0..1 over the fixture's documented range) on the selection. */
  setParam(id: ParamId, v: number): string | null {
    const meta = paramMeta(id);
    if (meta.kind !== "continuous") return this.say(`${meta.label} has fixed slots — choose one of its options`);
    const x = clamp01(v);
    if (id === "dimmer") return this.setLevel(x);
    if (id === "red" || id === "green" || id === "blue") return this.setComponent(id === "red" ? "r" : id === "green" ? "g" : "b", x);
    if (id === "pan" || id === "tilt") return this.setPositionAxis(id, x);
    const val = id === "uv" ? Math.min(x, this.cfg().safety.uvMax ?? 1) : x;
    return this.applyToTargets(
      this.targets().map((f) => f.id),
      "any",
      (look, f) => (this.paramOf(f, id) ? { ...look, params: { ...look.params, [id]: val } } : null),
      meta.cls === "colour" ? "colour" : null,
      `The selected fixtures have no ${meta.label.toLowerCase()} channel in their definition`,
    );
  }

  nudgeParam(id: ParamId, dir: 1 | -1): string | null {
    const meta = paramMeta(id);
    if (meta.kind === "discrete") return this.stepOption(id, dir);
    if (id === "pan") return this.nudgePosition(dir * MOVE_STEP, 0);
    if (id === "tilt") return this.nudgePosition(0, dir * MOVE_STEP);
    const cur = this.paramStatus(id).value ?? meta.reset;
    return this.setParam(id, Math.round((cur + dir * 0.05) * 100) / 100);
  }

  /** Back to the parameter's safe default (discrete: the open / no-effect slot; pan/tilt: the calibrated centre). */
  resetParam(id: ParamId): string | null {
    const meta = paramMeta(id);
    if (id === "pan" || id === "tilt") return this.moveTo("centre");
    if (meta.kind === "discrete") {
      return this.applyToTargets(this.targets().map((f) => f.id), "any", (look, f) => {
        const p = this.paramOf(f, id);
        const o = p?.options[p.safe];
        return o ? { ...look, options: { ...look.options, [id]: o.name } } : null;
      }, id === "colorWheel" ? "colour" : null, `The selected fixtures have no documented ${meta.label.toLowerCase()}`);
    }
    return this.setParam(id, meta.reset);
  }

  /** Choose a discrete option (index 0.. of each fixture's documented options, or a name) on the selection. */
  setOption(id: ParamId, choice: number | string, opts: ActionOpts = {}): string | null {
    const meta = paramMeta(id);
    if (meta.kind !== "discrete") return this.say(`${meta.label} is continuous — use its fader`);
    const ids = this.targets().map((f) => f.id);
    if (!ids.length) return this.say("Select fixtures or a group first");
    const label = `${meta.label} ${typeof choice === "number" ? choice + 1 : choice}`;
    return this.launch(`light:option:${id}:${choice}`, label, () =>
      this.applyToTargets(ids, "any", (look, f) => {
        const p = this.paramOf(f, id);
        const o = p ? (typeof choice === "number" ? p.options[choice] : p.options.find((x) => x.name === choice)) : undefined;
        return o ? { ...look, options: { ...look.options, [id]: o.name } } : null;
      }, id === "colorWheel" ? "colour" : null, `The selected fixtures have no ${meta.label.toLowerCase()} option ${typeof choice === "number" ? choice + 1 : `"${choice}"`} documented`),
    opts);
  }

  stepOption(id: ParamId, dir: 1 | -1): string | null {
    const st = this.paramStatus(id);
    if (!st.options.length) return this.say(`The selected fixtures have no documented ${paramMeta(id).label.toLowerCase()}`);
    const i = st.option === null ? -1 : st.options.findIndex((o) => o.name === st.option);
    const next = i < 0 ? (dir > 0 ? 0 : st.options.length - 1) : (i + dir + st.options.length) % st.options.length;
    return this.setOption(id, next, { quantize: "immediate" });
  }

  /** Take a parameter back from the performance layer (the desk / sound decide again). */
  releaseParam(id: ParamId): void {
    const st = cloneState(this.working());
    for (const f of this.targets()) {
      const l = st.looks[f.id];
      if (!l) continue;
      if (id === "dimmer") delete l.dimmer;
      else if (id === "red" || id === "green" || id === "blue") delete l.colour;
      else {
        if (l.params) delete l.params[id];
        if (l.options) delete l.options[id];
      }
    }
    this.commit(st, 0);
  }

  // ───────────── Phase L2: effects ─────────────

  /** Running effects (working state: the preview copy while previewing). */
  runningEffects(): readonly EffectInstance[] {
    return this.working().effects;
  }

  /** The effect the FX Mixer edits (the last one started / focused), or null. */
  focusedFx(): EffectInstance | null {
    return this.working().effects.find((e) => e.id === this.focusedEffect) ?? null;
  }

  focusFx(id: string | null): void {
    this.focusedEffect = id;
    this.changed(false);
  }

  stepFocus(dir: 1 | -1): string | null {
    const list = this.working().effects.filter((e) => e.stoppingAt === undefined);
    if (!list.length) return this.say("No effects running");
    const i = list.findIndex((e) => e.id === this.focusedEffect);
    this.focusFx(list[(i < 0 ? 0 : i + dir + list.length) % list.length].id);
    return null;
  }

  /** Why a fixture can't run an effect (null = it can). */
  effectReason(def: EffectDef, f: FixtureInfo): string | null {
    if (f.excluded) return f.excluded;
    if (def.drives.position) return this.moveReason(f);
    const colourOk = f.canColour || !!this.wheelColours(f);
    const dimOk = f.canDim || f.canColour;
    if (def.drives.colour && def.drives.dimmer) return colourOk || dimOk ? null : "No light output it can drive";
    if (def.drives.colour) return colourOk ? null : "No RGB channels and no documented colour-wheel slots";
    return dimOk ? null : "No dimmer or colour channels";
  }

  /** Is an effect type running: on the selection / elsewhere / queued / no. */
  effectState(type: EffectType | string, presetId?: string): "selection" | "running" | "queued" | null {
    if (this.queuedAction(presetId ? `light:fxp:${presetId}` : `light:fx:${type}`)) return "queued";
    const run = this.working().effects.filter((e) => e.stoppingAt === undefined && (presetId ? e.presetId === presetId : e.type === type && !e.presetId));
    if (!run.length) return null;
    const sel = new Set(this.targets().map((f) => f.id));
    return run.some((e) => e.targets.some((id) => sel.has(id))) ? "selection" : "running";
  }

  /** Defaults for a new effect: the last colour / palette for colour effects. */
  private startDefaults(type: EffectType): Partial<EffectSettings> {
    const def = effectDef(type);
    if (!def?.drives.colour) return {};
    if (type === "static") {
      const c = this.lastColour ? (isHex(this.lastColour) ? this.lastColour : findColour(this.lastColour, this.config.colours)?.hex) : null;
      return c ? { palette: [c] } : {};
    }
    const p = this.lastPalette ? findPalette(this.lastPalette, this.config.palettes) : null;
    return p && p.colours.length > 1 ? { palette: [...p.colours] } : {};
  }

  /** Beat-locked start: a beat-based effect starts on the master deck's grid phase (so effects stay in time). */
  private initialCycles(s: EffectSettings): number {
    if (s.speed.unit !== "beats") return 0;
    const t = this.scheduler?.masterTiming() ?? null;
    if (!t) return 0;
    const c = t.beat / s.speed.value;
    return c - Math.floor(c);
  }

  private setWorking(st: PerformState): void {
    if (this.previewState) this.previewState = st;
    else this.live = st;
    this.prunePhases();
    this.changed(true);
  }

  /** Add an effect: a latched effect replaces older latched effects driving the same thing on the same fixtures. */
  private addEffect(st: PerformState, inst: EffectInstance): void {
    const def = effectDef(inst.type)!;
    if (inst.mode === "latched") {
      const mine = new Set(inst.targets);
      st.effects = st.effects
        .map((e) => (e.mode === "latched" && drivesOverlap(effectDef(e.type)?.drives ?? {}, def.drives) ? { ...e, targets: e.targets.filter((id) => !mine.has(id)) } : e))
        .filter((e) => e.targets.length > 0);
    }
    st.effects.push(inst);
    st.effects.sort((a, b) => (a.mode === b.mode ? a.seq - b.seq : a.mode === "latched" ? -1 : 1));
  }

  /**
   * Start an effect on the selection (or `fixtureIds`). Latched effects follow the launch timing; momentary ones
   * start immediately and stop when released. Fixtures that can't run it are skipped (and reported).
   */
  startEffect(type: EffectType, o: ActionOpts & { mode?: "latched" | "momentary"; settings?: Partial<EffectSettings>; presetId?: string; fixtureIds?: string[] } = {}): string | null {
    const def = effectDef(type);
    if (!def) return this.say("Unknown effect");
    const pool = o.fixtureIds ? o.fixtureIds.map((id) => this.fixture(id)).filter((f): f is FixtureInfo => !!f && !f.excluded) : this.targets();
    if (!pool.length) return this.say("Select fixtures or a group first");
    if (def.drives.position && !this.isPreview() && !this.host.isArmed()) return this.say("Moving heads only move with the output armed (Mixer + OUTPUT)");
    let owned = 0;
    const reasons: string[] = [];
    const ids: string[] = [];
    for (const f of pool) {
      const why = this.effectReason(def, f);
      if (why) {
        reasons.push(`${f.name}: ${why}`);
        continue;
      }
      if (!this.isPreview() && !this.manual && this.ownedBy(f.id)) {
        owned++;
        continue;
      }
      ids.push(f.id);
    }
    if (!ids.length) return this.say(owned ? "Sound-to-light controls these fixtures — press MANUAL to take them over" : reasons[0] ?? `These fixtures can't run ${def.label}`);
    const settings = o.settings ? effectSettings(type, o.settings) : effectSettings(type, { ...this.startDefaults(type), ...this.fxDefaults });
    const mode = o.mode ?? "latched";
    const run = () => {
      const live = ids.filter((id) => this.fixture(id));
      if (!live.length) return this.say("The selected fixtures no longer exist");
      const st = cloneState(this.working());
      const inst: EffectInstance = { id: newId("fx"), type, targets: live, settings, mode, owner: mode === "momentary" ? this.ownerKey(o) : null, startedAt: this.now(), seq: ++this.effectSeq, ...(o.presetId ? { presetId: o.presetId } : {}) };
      // Phase L3: your latched effect takes these fixtures out of the Director's effects driving the same thing.
      if (mode === "latched" && !this.isPreview()) this.noteOverride(live, ["effect"]);
      this.addEffect(st, inst);
      this.effectPhase.set(inst.id, { cycles: this.initialCycles(settings), elapsed: 0 });
      this.focusedEffect = inst.id;
      this.setWorking(st);
      this.tap({ kind: "effectStart", effectId: inst.id, type, fixtures: live, settings, mode, presetId: o.presetId ?? null });
      if (reasons.length) this.say(`${def.label}: ${reasons.length} fixture(s) skipped — ${reasons[0]}`);
      if (owned) this.say(`${owned} fixture(s) left to sound-to-light (press MANUAL to take them over)`);
      return null;
    };
    if (mode === "momentary") return this.withCtx({ requestedAt: this.now(), quantize: "immediate", source: o.source ?? "ui" }, run);
    return this.launch(o.presetId ? `light:fxp:${o.presetId}` : `light:fx:${type}`, def.label, run, o);
  }

  private ownerKey(o: ActionOpts): string {
    return o.owner ?? `source:${o.source ?? "ui"}`;
  }

  /** Latched pad: stop the effect if it runs on the selection, else start it. */
  toggleEffect(type: EffectType, o: ActionOpts = {}): string | null {
    const sel = new Set(this.targets().map((f) => f.id));
    const running = this.working().effects.filter((e) => e.mode === "latched" && e.type === type && !e.presetId && e.stoppingAt === undefined && e.targets.some((id) => sel.has(id)));
    if (running.length) {
      for (const e of running) this.stopEffect(e.id);
      return null;
    }
    return this.startEffect(type, { ...o, mode: "latched" });
  }

  /** Stop one running effect (with its fade-out, if it has one). */
  stopEffect(id: string, immediate = false): void {
    const st = cloneState(this.working());
    const e = st.effects.find((x) => x.id === id);
    if (!e) return;
    if (!immediate && e.settings.fadeOutMs > 0 && e.stoppingAt === undefined) e.stoppingAt = this.now();
    else st.effects = st.effects.filter((x) => x.id !== id);
    this.setWorking(st);
    this.tap({ kind: "effectStop", effectIds: [id] });
  }

  /** Stop effects on the selection's fixtures, or all effects. */
  stopEffects(scope: "selection" | "all"): string | null {
    const st = cloneState(this.working());
    if (!st.effects.length) return this.say("No effects running");
    const before = st.effects.map((e) => ({ id: e.id, n: e.targets.length }));
    if (scope === "all") {
      const now = this.now();
      st.effects = st.effects.filter((e) => e.settings.fadeOutMs > 0 && e.stoppingAt === undefined).map((e) => ({ ...e, stoppingAt: now }));
    } else {
      const sel = new Set(this.targets().map((f) => f.id));
      if (!sel.size) return this.say("Select fixtures or a group first");
      st.effects = st.effects.map((e) => ({ ...e, targets: e.targets.filter((id) => !sel.has(id)) })).filter((e) => e.targets.length);
    }
    this.setWorking(st);
    // Recorded as stops of the effects that ended or lost fixtures (a recording replays them per effect).
    const after = new Map(st.effects.map((e) => [e.id, e] as const));
    const stopped = before.filter((b) => scope === "all" || !after.has(b.id) || after.get(b.id)!.targets.length !== b.n).map((b) => b.id);
    if (stopped.length) this.tap({ kind: "effectStop", effectIds: stopped });
    return null;
  }

  /** Release a momentary effect (pad released). Never restores an old value: the effect just stops composing. */
  releaseMomentary(type: EffectType | null, o: ActionOpts = {}, presetId?: string): void {
    const owner = this.ownerKey(o);
    this.dropMomentary((e) => e.owner === owner && (presetId ? e.presetId === presetId : type === null || (e.type === type && !e.presetId)));
  }

  /** A controller disconnected / changed profile: its momentary effects stop. */
  releaseOwner(owner: string): void {
    this.dropMomentary((e) => e.owner === owner);
    this.releaseOverrides(null, null, owner);
  }

  private dropMomentary(match: (e: EffectInstance) => boolean): void {
    let changed = false;
    const now = this.now();
    const stopped: string[] = [];
    for (const st of this.previewState ? [this.live, this.previewState] : [this.live]) {
      const next: EffectInstance[] = [];
      for (const e of st.effects) {
        if (e.mode !== "momentary" || !match(e)) next.push(e);
        else {
          changed = true;
          if (st === this.live) stopped.push(e.id);
          if (e.settings.fadeOutMs > 0 && e.stoppingAt === undefined) next.push({ ...e, owner: null, stoppingAt: now });
        }
      }
      st.effects = next;
    }
    if (changed) {
      this.prunePhases();
      this.changed(true);
    }
    // Momentary durations are kept: the recorder sees the release (live effects only; preview never records).
    if (stopped.length && this.recordTap && !this.automating) {
      try {
        this.recordTap({ kind: "effectStop", effectIds: stopped }, this.launchCtx ?? { requestedAt: null, quantize: null, source: "ui" });
      } catch {
        /* never break a release */
      }
    }
  }

  /** The settings the FX Mixer shows / edits: the focused effect's, or the defaults for the next effect. */
  fxSettings(): EffectSettings {
    const e = this.focusedFx();
    return e ? e.settings : effectSettings("pulse", this.fxDefaults);
  }

  fxValue(key: FxKey): number {
    const s = this.fxSettings();
    switch (key) {
      case "speed":
        return s.speed.value;
      case "fadeIn":
        return s.fadeInMs;
      case "fadeOut":
        return s.fadeOutMs;
      case "size":
        return s.movement.ampPan;
      case "sizeTilt":
        return s.movement.ampTilt;
      case "centrePan":
        return s.movement.centrePan;
      case "centreTilt":
        return s.movement.centreTilt;
      case "smoothing":
        return s.movement.smoothing;
      default:
        return s[key];
    }
  }

  /** Change one setting of the focused effect (or of the defaults for the next effect). Phase continues smoothly. */
  setFx(key: FxKey, value: number): void {
    const patch = (s: EffectSettings): EffectSettings => {
      const n: EffectSettings = { ...s, speed: { ...s.speed }, movement: { ...s.movement } };
      switch (key) {
        case "speed":
          n.speed = { unit: "beats", value };
          break;
        case "fadeIn":
          n.fadeInMs = value;
          break;
        case "fadeOut":
          n.fadeOutMs = value;
          break;
        case "size": {
          const ratio = s.movement.ampPan > 0 ? s.movement.ampTilt / s.movement.ampPan : 1;
          n.movement.ampPan = value;
          n.movement.ampTilt = Math.min(1, value * ratio);
          break;
        }
        case "sizeTilt":
          n.movement.ampTilt = value;
          break;
        case "centrePan":
          n.movement.centrePan = value;
          break;
        case "centreTilt":
          n.movement.centreTilt = value;
          break;
        case "smoothing":
          n.movement.smoothing = value;
          break;
        default:
          n[key] = value;
          if (key === "min" && n.max < value) n.max = value;
          if (key === "max" && n.min > value) n.min = value;
      }
      return sanitiseSettings(n);
    };
    const e = this.focusedFx();
    if (!e) {
      const next = patch(effectSettings("pulse", this.fxDefaults));
      this.fxDefaults = { ...this.fxDefaults, ...(key === "speed" ? { speed: next.speed } : key === "fadeIn" ? { fadeInMs: next.fadeInMs } : key === "fadeOut" ? { fadeOutMs: next.fadeOutMs } : ["size", "sizeTilt", "centrePan", "centreTilt", "smoothing"].includes(key) ? { movement: next.movement } : { [key]: next[key as "intensity"], ...(key === "min" || key === "max" ? { min: next.min, max: next.max } : {}) }) };
      this.changed(false);
      return;
    }
    const st = cloneState(this.working());
    st.effects = st.effects.map((x) => (x.id === e.id ? { ...x, settings: patch(x.settings) } : x));
    this.setWorking(st);
    const changedFx = st.effects.find((x) => x.id === e.id);
    if (changedFx) this.tap({ kind: "fx", effectId: e.id, settings: changedFx.settings });
  }

  /** FX controls: reverse, half / double speed. */
  fxControl(c: "direction" | "speed.half" | "speed.double"): string | null {
    const s = this.fxSettings();
    if (c === "direction") {
      const e = this.focusedFx();
      if (!e) {
        this.fxDefaults = { ...this.fxDefaults, direction: s.direction === 1 ? -1 : 1 };
        this.changed(false);
        return null;
      }
      const st = cloneState(this.working());
      st.effects = st.effects.map((x) => (x.id === e.id ? { ...x, settings: { ...x.settings, direction: x.settings.direction === 1 ? -1 : 1 } } : x));
      this.setWorking(st);
      return null;
    }
    this.setFx("speed", Math.max(0.125, Math.min(256, c === "speed.half" ? s.speed.value * 2 : s.speed.value / 2)));
    return null;
  }

  // ───────────── Phase L2: moving heads ─────────────

  /** A fixture's calibration (stored, or the disabled default). */
  calibration(fixtureId: string): MovementCalibration {
    return this.config.movement?.[fixtureId] ?? DEFAULT_CALIBRATION;
  }

  /** Why a fixture can't move (null = it can): needs pan + tilt in its definition and an ENABLED, valid calibration. */
  moveReason(f: FixtureInfo): string | null {
    if (f.excluded) return f.excluded;
    if (!this.paramOf(f, "pan") || !this.paramOf(f, "tilt")) return "No pan and tilt channels in its definition";
    return validateCalibration(this.config.movement?.[f.id]);
  }

  /** Fixtures with pan and tilt (calibrated or not). */
  movingHeads(): FixtureInfo[] {
    return this.fixtures().filter((f) => !f.excluded && this.paramOf(f, "pan") && this.paramOf(f, "tilt"));
  }

  /** Save a calibration. Enabling it requires a valid envelope. Saving never moves a head. */
  saveCalibration(fixtureId: string, cal: Partial<MovementCalibration>): string | null {
    const f = this.fixture(fixtureId);
    if (!f) return "That fixture no longer exists";
    if (!this.paramOf(f, "pan") || !this.paramOf(f, "tilt")) return `${f.name} has no pan and tilt channels in its definition`;
    const next = sanitiseCalibration({ ...this.calibration(fixtureId), ...cal });
    if (next.enabled) {
      const why = validateCalibration(next);
      if (why) return why;
    }
    this.host.patchPerformance({ movement: { ...this.config.movement, [fixtureId]: next } });
    return null;
  }

  /** Target position (envelope-relative) of a head: what is being sent (live) or the preview's. */
  positionOf(fixtureId: string, which: "live" | "preview" = "live"): { u: number; v: number } | null {
    if (which === "live") {
      const p = this.posOut.get(fixtureId);
      if (p) return p;
    }
    const l = this.resolvedLook(fixtureId, which);
    return l?.params?.pan !== undefined && l.params.tilt !== undefined ? { u: l.params.pan, v: l.params.tilt } : null;
  }

  /** Movement was held at the envelope edge or a restricted area on the last output tick. */
  isConstrained(fixtureId: string): boolean {
    return this.constrainedIds.has(fixtureId);
  }

  private moveGuard(): string | null {
    if (!this.isPreview() && !this.host.isArmed()) return this.say("Moving heads only move with the output armed (Mixer + OUTPUT)");
    return null;
  }

  /** Move the calibrated heads in the selection. `fn` gives each head's new (u, v) from its current one. */
  private moveSelection(fn: (cur: { u: number; v: number }, cal: MovementCalibration) => { u: number; v: number }): string | null {
    const guard = this.moveGuard();
    if (guard) return guard;
    const targets = this.targets();
    if (!targets.length) return this.say("Select fixtures or a group first");
    const ready = targets.filter((f) => this.moveReason(f) === null);
    if (!ready.length) {
      const head = targets.find((f) => this.paramOf(f, "pan"));
      return this.say(head ? `${head.name}: ${this.moveReason(head)}` : "The selected fixtures aren't moving heads");
    }
    let restricted = 0;
    const why = this.applyToTargets(ready.map((f) => f.id), "any", (look, f) => {
      const cal = this.calibration(f.id);
      const cur = this.positionOf(f.id, this.isPreview() ? "preview" : "live") ?? { u: look.params?.pan ?? cal.centre.u, v: look.params?.tilt ?? cal.centre.v };
      const n = fn(cur, cal);
      const u = clamp01(n.u);
      const v = clamp01(n.v);
      if (isRestricted(cal, u, v)) {
        restricted++;
        return null;
      }
      return { ...look, params: { ...look.params, pan: u, tilt: v } };
    }, "position", "That position is inside a restricted area for the selected heads");
    if (!why && restricted) this.say(`${restricted} head(s) stayed put: that position is in a restricted area`);
    return why;
  }

  /** Position (envelope-relative 0..1) for the selected calibrated heads. `fine`: a quarter of the way there. */
  setPosition(u: number, v: number, fine = false): string | null {
    return this.moveSelection((cur) => (fine ? { u: cur.u + (u - cur.u) * 0.25, v: cur.v + (v - cur.v) * 0.25 } : { u, v }));
  }

  private setPositionAxis(axis: "pan" | "tilt", x: number): string | null {
    return this.moveSelection((cur) => (axis === "pan" ? { u: x, v: cur.v } : { u: cur.u, v: x }));
  }

  nudgePosition(du: number, dv: number): string | null {
    return this.moveSelection((cur) => ({ u: cur.u + du, v: cur.v + dv }));
  }

  /** The calibrated centre / park position of each selected head. */
  moveTo(where: "centre" | "park"): string | null {
    return this.moveSelection((_, cal) => (where === "centre" ? cal.centre : cal.park));
  }

  /** Stop movement effects on the selection and hold where the heads are now. */
  stopMovement(): string | null {
    return this.moveSelection((cur) => cur);
  }

  // ───────────── Phase L2: presets ─────────────

  effectPresets(): EffectPreset[] {
    return [...(this.config.effectPresets ?? [])].sort((a, b) => a.slot - b.slot);
  }

  effectPresetBySlot(slot: number): EffectPreset | null {
    return this.config.effectPresets?.find((p) => p.slot === slot) ?? null;
  }

  saveEffectPreset(p: EffectPreset): string | null {
    if (!p.name.trim()) return "A preset needs a name";
    if (!isEffectType(p.type)) return "Unknown effect";
    if (!(p.slot >= 1 && p.slot <= MAX_PRESET_SLOTS)) return `Preset pad must be 1–${MAX_PRESET_SLOTS}`;
    const clash = this.config.effectPresets.find((x) => x.slot === p.slot && x.id !== p.id);
    if (clash) return `Pad ${p.slot} already holds "${clash.name}"`;
    const clean: EffectPreset = { ...p, name: p.name.trim(), colour: isHex(p.colour) ? p.colour : "#ffffff", settings: effectSettings(p.type, p.settings) };
    this.host.patchPerformance({ effectPresets: [...this.config.effectPresets.filter((x) => x.id !== p.id), clean] });
    return null;
  }

  /** Capture the focused effect into an EMPTY preset pad (Mixer + empty pad). */
  captureEffectPreset(slot: number, name?: string): string | null {
    const e = this.focusedFx();
    if (!e) return this.say("Start an effect first — the preset stores the focused effect and its settings");
    const existing = this.effectPresetBySlot(slot);
    if (existing) return this.say(`Pad ${slot} already holds "${existing.name}" — replace it in Lighting → Live Performance → Effects`);
    const def = effectDef(e.type)!;
    const why = this.saveEffectPreset({ id: newId("fxp"), name: name ?? `${def.label} ${slot}`, slot, colour: e.settings.palette[0] ?? "#ffffff", type: e.type, settings: structuredClone(e.settings) });
    return why ? this.say(why) : null;
  }

  deleteEffectPreset(id: string): void {
    this.host.patchPerformance({ effectPresets: this.config.effectPresets.filter((p) => p.id !== id) });
  }

  /** Launch / stop an effect preset on the selection (latched toggles; momentary runs while held). */
  triggerEffectPreset(slot: number, o: ActionOpts & { mode?: "latched" | "momentary" } = {}): string | null {
    const p = this.effectPresetBySlot(slot);
    if (!p) return this.say(`Effect preset pad ${slot} is empty — hold Mixer and press it to store the focused effect`);
    if ((o.mode ?? "latched") === "latched") {
      const sel = new Set(this.targets().map((f) => f.id));
      const running = this.working().effects.filter((e) => e.mode === "latched" && e.presetId === p.id && e.stoppingAt === undefined && e.targets.some((id) => sel.has(id)));
      if (running.length) {
        for (const e of running) this.stopEffect(e.id);
        return null;
      }
    }
    return this.startEffect(p.type, { ...o, settings: p.settings, presetId: p.id });
  }

  exportEffectPresets(): string {
    return JSON.stringify({ schema: "dbdj.lighting-effect-presets/1", presets: this.config.effectPresets }, null, 2);
  }

  /** Import effect presets into free pads. Importing never starts an effect. */
  importEffectPresets(text: string): { added: number; errors: string[]; idMap: Record<string, string> } {
    const idMap: Record<string, string> = {};
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch (err) {
      return { added: 0, errors: [`Not valid JSON: ${String(err)}`], idMap };
    }
    const list = (raw as { presets?: unknown })?.presets;
    if ((raw as { schema?: unknown })?.schema !== "dbdj.lighting-effect-presets/1" || !Array.isArray(list)) return { added: 0, errors: ["Not a Donkey Billabong effect presets file"], idMap };
    const errors: string[] = [];
    const presets = [...this.config.effectPresets];
    let added = 0;
    for (const p of list as Partial<EffectPreset>[]) {
      if (!p || typeof p.name !== "string" || !isEffectType(p.type) || !p.settings || typeof p.settings !== "object") {
        errors.push("A preset without a name, a known effect or settings was skipped");
        continue;
      }
      const slot = freeSlot(presets, MAX_PRESET_SLOTS);
      if (!slot) {
        errors.push(`${p.name}: no free preset pad`);
        continue;
      }
      const pid = newId("fxp"); if (typeof p.id === "string") idMap[p.id] = pid;
      presets.push({ id: pid, name: p.name, slot, colour: isHex(p.colour) ? p.colour : "#ffffff", type: p.type, settings: effectSettings(p.type, p.settings) });
      added++;
    }
    if (added) this.host.patchPerformance({ effectPresets: presets });
    return { added, errors, idMap };
  }

  positionPresets(): PositionPreset[] {
    return [...(this.config.positionPresets ?? [])].sort((a, b) => a.slot - b.slot);
  }

  positionPresetBySlot(slot: number): PositionPreset | null {
    return this.config.positionPresets?.find((p) => p.slot === slot) ?? null;
  }

  /** Store where the selected calibrated heads are now into an EMPTY position pad (or replace, from the UI). */
  capturePositionPreset(slot: number, opts: { name?: string; replace?: boolean } = {}): string | null {
    if (!(slot >= 1 && slot <= MAX_PRESET_SLOTS)) return this.say("No such position pad");
    const existing = this.positionPresetBySlot(slot);
    if (existing && !opts.replace) return this.say(`Pad ${slot} already holds "${existing.name}" — replace it in Lighting → Live Performance → Moving heads`);
    const positions: PositionPreset["positions"] = {};
    for (const f of this.targets()) {
      if (this.moveReason(f) !== null) continue;
      const p = this.positionOf(f.id, this.isPreview() ? "preview" : "live");
      if (p) positions[f.id] = { u: p.u, v: p.v };
    }
    if (!Object.keys(positions).length) return this.say("No positioned, calibrated heads in the selection — move them first");
    const preset: PositionPreset = { id: existing?.id ?? newId("pos"), name: opts.name ?? existing?.name ?? `Position ${slot}`, slot, positions };
    this.host.patchPerformance({ positionPresets: [...this.config.positionPresets.filter((p) => p.slot !== slot), preset] });
    return null;
  }

  savePositionPreset(p: PositionPreset): string | null {
    if (!p.name.trim()) return "A preset needs a name";
    if (!(p.slot >= 1 && p.slot <= MAX_PRESET_SLOTS)) return `Position pad must be 1–${MAX_PRESET_SLOTS}`;
    const clash = this.config.positionPresets.find((x) => x.slot === p.slot && x.id !== p.id);
    if (clash) return `Pad ${p.slot} already holds "${clash.name}"`;
    this.host.patchPerformance({ positionPresets: [...this.config.positionPresets.filter((x) => x.id !== p.id), { ...p, name: p.name.trim() }] });
    return null;
  }

  deletePositionPreset(id: string): void {
    this.host.patchPerformance({ positionPresets: this.config.positionPresets.filter((p) => p.id !== id) });
  }

  /** Recall a position preset (at the launch timing) on the heads it stores (calibrated ones only; restricted points skipped). */
  recallPositionPreset(slot: number, opts: ActionOpts = {}): string | null {
    const p = this.positionPresetBySlot(slot);
    if (!p) return this.say(`Position pad ${slot} is empty — hold Mixer and press it to store where the selected heads are`);
    const guard = this.moveGuard();
    if (guard) return guard;
    const id = p.id;
    return this.launch(`light:pos:${id}`, `Position ${p.name}`, () => {
      const preset = this.config.positionPresets.find((x) => x.id === id);
      if (!preset) return this.say("That position preset was deleted");
      const ids = Object.keys(preset.positions).filter((fid) => {
        const f = this.fixture(fid);
        return !!f && this.moveReason(f) === null;
      });
      if (!ids.length) return this.say(`${preset.name}: none of its heads are patched and calibrated`);
      return this.applyToTargets(ids, "any", (look, f) => {
        const pos = preset.positions[f.id];
        const cal = this.calibration(f.id);
        if (!pos || isRestricted(cal, pos.u, pos.v)) return null;
        return { ...look, params: { ...look.params, pan: clamp01(pos.u), tilt: clamp01(pos.v) } };
      }, "position", `${preset.name}: its positions are in restricted areas`);
    }, opts);
  }

  exportPositionPresets(): string {
    return JSON.stringify({ schema: "dbdj.lighting-position-presets/1", presets: this.config.positionPresets }, null, 2);
  }

  /** Import position presets into free pads (positions for heads not in this rig are dropped). Never moves anything. */
  importPositionPresets(text: string): { added: number; errors: string[] } {
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch (err) {
      return { added: 0, errors: [`Not valid JSON: ${String(err)}`] };
    }
    const list = (raw as { presets?: unknown })?.presets;
    if ((raw as { schema?: unknown })?.schema !== "dbdj.lighting-position-presets/1" || !Array.isArray(list)) return { added: 0, errors: ["Not a Donkey Billabong position presets file"] };
    const known = new Set(this.fixtures().map((f) => f.id));
    const errors: string[] = [];
    const presets = [...this.config.positionPresets];
    let added = 0;
    for (const p of list as Partial<PositionPreset>[]) {
      if (!p || typeof p.name !== "string" || !p.positions || typeof p.positions !== "object") {
        errors.push("A preset without a name or positions was skipped");
        continue;
      }
      const positions: PositionPreset["positions"] = {};
      let dropped = 0;
      for (const [id, pos] of Object.entries(p.positions)) {
        if (!known.has(id) || !pos || typeof pos.u !== "number" || typeof pos.v !== "number") {
          dropped++;
          continue;
        }
        positions[id] = { u: clamp01(pos.u), v: clamp01(pos.v) };
      }
      if (dropped) errors.push(`${p.name}: ${dropped} position(s) for heads not in this rig were dropped`);
      if (!Object.keys(positions).length) continue;
      const slot = freeSlot(presets, MAX_PRESET_SLOTS);
      if (!slot) {
        errors.push(`${p.name}: no free position pad`);
        continue;
      }
      presets.push({ id: newId("pos"), name: p.name, slot, positions });
      added++;
    }
    if (added) this.host.patchPerformance({ positionPresets: presets });
    return { added, errors };
  }

  // ───────────── existing effects (sound-to-light) ─────────────

  effectActive(e: EffectId): boolean {
    const s = this.cfg().sound;
    switch (e) {
      case "static":
        return !s.enabled;
      case "sound":
        return s.enabled;
      case "beatFlash":
        return s.enabled && s.beatFlash;
      case "downbeat":
        return s.enabled && s.downbeatAccent;
      case "movement":
        return s.enabled && s.movement.enabled;
      case "strobe":
        return this.host.sound.manualStrobe;
      default:
        return false;
    }
  }

  /** Effects run on the live rig only: they can't be previewed. `on` is for momentary (strobe). */
  effect(e: EffectId, on = true): string | null {
    if (this.isPreview() && on) return this.say("Effects can't be previewed — leave preview to start them");
    const s = this.cfg().sound;
    const step = (v: number, d: number) => Math.round(Math.max(0, Math.min(1, v + d)) * 100) / 100;
    switch (e) {
      case "static":
        this.host.setSound({ enabled: false });
        return null;
      case "sound":
        if (!s.enabled && !s.fixtures.length) return this.say("No fixtures under sound control — choose them in the Virtual Console's Sound Activated Light Control");
        this.host.setSound({ enabled: !s.enabled });
        return null;
      case "beatFlash":
        this.host.setSound({ beatFlash: !s.beatFlash });
        return null;
      case "downbeat":
        this.host.setSound({ downbeatAccent: !s.downbeatAccent });
        return null;
      case "movement":
        this.host.setMovement({ enabled: !s.movement.enabled });
        return null;
      case "intensityUp":
        this.host.setSound({ brightness: step(s.brightness, 0.1) });
        return null;
      case "intensityDown":
        this.host.setSound({ brightness: step(s.brightness, -0.1) });
        return null;
      case "speedUp":
        this.host.setSound({ speed: step(s.speed, 0.1) });
        return null;
      case "speedDown":
        this.host.setSound({ speed: step(s.speed, -0.1) });
        return null;
      case "strobe":
        if (on && this.cfg().safety.noRapidFlashing) return this.say("Strobe is off: rapid flashing is disabled (Lighting → Live Performance → Safety)");
        this.host.strobe(on);
        return null;
    }
  }

  // ───────────── diagnostics: identification ─────────────

  identifying(): string | null {
    return this.identifyState?.fixtureId ?? null;
  }

  /**
   * Identify one fixture with a low, steady light (no flashing, no movement, never full brightness). Needs
   * the output ARMED; refused during blackout. null stops. The app can't tell whether it worked — look.
   */
  identify(fixtureId: string | null): string | null {
    const engine = this.host.engine;
    if (fixtureId === null) {
      if (!this.identifyState) return null;
      this.identifyState = null;
      for (const u of engine.getUniverses()) {
        engine.clearLayer(LAYER_IDENTIFY, u);
        engine.claimChannels(LAYER_IDENTIFY, u, null);
      }
      this.changed(false);
      return null;
    }
    const f = this.fixture(fixtureId);
    if (!f) return this.say("That fixture no longer exists");
    if (f.excluded) return this.say(`${f.name}: ${f.excluded}`);
    if (!this.host.isArmed()) return this.say("Identify sends light to a real fixture: arm the output first (Mixer + OUTPUT)");
    if (engine.isBlackout()) return this.say("Blackout is on — release it to identify a fixture");
    if (this.identifyState) this.identify(null);
    const level = Math.max(0.05, Math.min(0.3, this.config.settings.identifyLevel));
    const colour: Rgb = { r: 0.3, g: 0.8, b: 1 };
    const frame = new Uint8Array(DMX_SLOTS);
    const claims: number[] = [];
    for (const c of f.channels) {
      let v: number | null = null;
      if (c.type === "intensity" || c.type === "generic") v = level;
      else if (c.type === "red" || c.type === "green" || c.type === "blue" || c.type === "white") v = colourComponent(c.type, colour) * (f.hasDimmer ? 1 : level);
      else if (c.type === "amber" || c.type === "uv") v = 0;
      if (v === null || c.address < 1 || c.address > DMX_SLOTS) continue;
      frame[c.address - 1] = Math.round(v * 255);
      claims.push(c.address);
    }
    if (!claims.length) return this.say(`${f.name} has no light-output channels to identify with`);
    engine.writeLayer(LAYER_IDENTIFY, f.universe, frame);
    engine.claimChannels(LAYER_IDENTIFY, f.universe, claims);
    this.identifyState = { fixtureId, until: this.now() + IDENTIFY_MS };
    this.changed(false);
    return null;
  }

  // ───────────── global ─────────────

  master(): number {
    return this.cfg().master;
  }

  maxOutput(): number {
    return this.cfg().safety.maxOutput;
  }

  /** Grand master (never above the configured maximum output). */
  setMasterLevel(v: number): void {
    this.host.setMaster(Math.min(clamp01(v), this.maxOutput()));
  }

  flashingDisabled(): boolean {
    return this.cfg().safety.noRapidFlashing;
  }

  /** An enabled output reports an error. */
  outputError(): boolean {
    return this.cfg().universes.some((u) => u.output !== "none" && this.host.statusOf(u.universe).output === "error");
  }

  /** One global control (the Launchpad "lighting.control" pads). Returns why it was refused, or null. */
  control(c: LightingControl, opts: ActionOpts = {}): string | null {
    switch (c) {
      case "blackout.on":
        this.host.setBlackout(true);
        return null;
      case "blackout.off":
        this.host.setBlackout(false);
        return null;
      case "output.disarm":
        if (!this.host.isArmed()) return this.say("Output is already disarmed — hold Mixer and press OUTPUT to arm it");
        this.host.disarm();
        return null;
      case "output.arm": {
        // A relayed (Desktop Remote) controller never arms physical output: that stays a deliberate decision on this computer.
        const why = this.armGuard?.();
        if (why) return this.say(why);
        this.host.arm();
        return null;
      }
      case "freeze":
        this.host.setFrozen(!this.isFrozen());
        return null;
      case "manual":
        this.setManualOverride(!this.manual);
        return null;
      case "release":
        this.release("selection");
        return null;
      case "release.all":
        this.release("all");
        return null;
      case "restore":
        return this.restorePrevious();
      case "preview":
        this.setPreview(!this.isPreview());
        return null;
      case "preview.apply":
        return this.applyPreview();
      case "fade":
        this.cycleFade();
        return null;
      case "quantize.cycle":
        this.cycleQuantize();
        return null;
      case "master.up":
        this.setMasterLevel(Math.round((this.master() + 0.05) * 100) / 100);
        return null;
      case "master.down":
        this.setMasterLevel(Math.round((this.master() - 0.05) * 100) / 100);
        return null;
      case "select.all":
        this.selectAll();
        return null;
      case "select.clear":
        this.clearSelection();
        return null;
      case "group.bank.next":
        return this.stepGroupBank(1) ? null : this.say("No more group banks");
      case "group.bank.prev":
        return this.stepGroupBank(-1) ? null : this.say("Already on the first group bank");
      case "scene.next":
        return this.stepScene(1, opts);
      case "scene.prev":
        return this.stepScene(-1, opts);
      case "identify.stop":
        return this.identify(null);
      case "fx.stop":
        return this.stopEffects("selection");
      case "fx.stop.all":
        return this.stopEffects("all");
      case "fx.focus.next":
        return this.stepFocus(1);
      case "fx.focus.prev":
        return this.stepFocus(-1);
      case "fx.direction":
        return this.fxControl("direction");
      case "fx.speed.half":
        return this.fxControl("speed.half");
      case "fx.speed.double":
        return this.fxControl("speed.double");
      case "move.centre":
        return this.moveTo("centre");
      case "move.park":
        return this.moveTo("park");
      case "move.stop":
        return this.stopMovement();
    }
  }

  isBlackout(): boolean {
    return this.host.engine.isBlackout();
  }

  isFrozen(): boolean {
    return this.host.engine.isFrozen();
  }

  isArmed(): boolean {
    return this.host.isArmed();
  }

  /** The look a fixture shows in the 2D preview: the preview copy while previewing, else the live output. */
  displayColour(f: FixtureInfo, frames: Map<number, Uint8Array>, which: "live" | "preview"): { rgb: Rgb; level: number } | null {
    if (which === "preview" && this.previewState) {
      const look = this.resolve(f, this.previewState.looks[f.id] ?? null, this.previewState, this.now());
      const muted = this.previewState.muted.some((g) => g === ALL_GROUP || this.config.groups.find((x) => x.id === g)?.fixtureIds.includes(f.id));
      if (muted) return { rgb: { r: 0, g: 0, b: 0 }, level: 0 };
      if (look) return { rgb: look.colour ?? { r: 1, g: 1, b: 1 }, level: look.dimmer ?? 1 };
    }
    const frame = frames.get(f.universe);
    if (!frame) return null;
    const v = (t: string) => {
      const c = f.channels.find((x) => x.type === t);
      return c ? frame[c.address - 1] / 255 : null;
    };
    const r = v("red");
    const g = v("green");
    const b = v("blue");
    const dim = v("intensity") ?? v("generic");
    if (r === null && dim === null) return null;
    return { rgb: r === null ? { r: 1, g: 1, b: 1 } : { r: r ?? 0, g: g ?? 0, b: b ?? 0 }, level: dim ?? 1 };
  }

  /** Every colour a "Custom" pad may show (built-ins first). */
  static readonly builtInColours = BUILT_IN_COLOURS;
  static readonly builtInPalettes = BUILT_IN_PALETTES;

  /**
   * Catalogue actions (lighting.*, group "Lighting performance") so the DDJ-SB, MIDI Learn, the keyboard and
   * the Launchpad's generic "application action" pad reach the same controller. Group / scene numbers are
   * PAD SLOTS (stable, set per group/scene), not list positions.
   */
  registerBusActions(bus: { handle(action: string, fn: (v: number) => void): void }): void {
    const pressed = (fn: () => unknown) => (v: number) => {
      if (v > 0) fn();
    };
    const o: ActionOpts = { source: "bus" };
    bus.handle("lighting.manual", pressed(() => this.setManualOverride(!this.manual)));
    bus.handle("lighting.release", pressed(() => this.release("selection")));
    bus.handle("lighting.release.all", pressed(() => this.release("all")));
    bus.handle("lighting.preview", pressed(() => this.setPreview(!this.isPreview())));
    bus.handle("lighting.preview.apply", pressed(() => this.applyPreview()));
    bus.handle("lighting.select.all", pressed(() => this.selectAll()));
    bus.handle("lighting.select.clear", pressed(() => this.clearSelection()));
    bus.handle("lighting.group.bank.next", pressed(() => this.stepGroupBank(1)));
    bus.handle("lighting.group.bank.prev", pressed(() => this.stepGroupBank(-1)));
    for (let n = 1; n <= LIGHTING_GROUP_ACTION_SLOTS; n++) {
      bus.handle(`lighting.group${n}.select`, pressed(() => this.selectGroupSlot(n, "only")));
      bus.handle(`lighting.group${n}.toggle`, pressed(() => this.selectGroupSlot(n, "toggle")));
      bus.handle(`lighting.group${n}.mute`, pressed(() => {
        const g = this.groupBySlot(n);
        return g ? this.toggleGroupMute(g.id) : this.say(`No fixture group on pad ${n}`);
      }));
      bus.handle(`lighting.group${n}.dimmer`, (v) => {
        const g = this.groupBySlot(n);
        if (g) this.setGroupLevel(g.id, v);
      });
    }
    bus.handle("lighting.dimmer", (v) => this.setLevel(v));
    bus.handle("lighting.dimmer.up", pressed(() => this.nudgeLevel(1)));
    bus.handle("lighting.dimmer.down", pressed(() => this.nudgeLevel(-1)));
    bus.handle("lighting.rgb.red", (v) => this.setComponent("r", v));
    bus.handle("lighting.rgb.green", (v) => this.setComponent("g", v));
    bus.handle("lighting.rgb.blue", (v) => this.setComponent("b", v));
    for (const c of BUILT_IN_COLOURS) bus.handle(`lighting.colour.${c.id}`, pressed(() => this.setColour(c.id, o)));
    for (const p of BUILT_IN_PALETTES) bus.handle(`lighting.palette.${p.id}`, pressed(() => this.setPalette(p.id, o)));
    for (let n = 1; n <= LIGHTING_SCENE_ACTION_SLOTS; n++) bus.handle(`lighting.scene${n}`, pressed(() => this.launchScene(n, o)));
    bus.handle("lighting.scene.next", pressed(() => this.stepScene(1, o)));
    bus.handle("lighting.scene.prev", pressed(() => this.stepScene(-1, o)));
    bus.handle("lighting.scene.restore", pressed(() => this.restorePrevious()));
    // Phase L2
    for (let n = 1; n <= LIGHTING_FIXTURE_ACTION_SLOTS; n++) {
      bus.handle(`lighting.fixture${n}.select`, pressed(() => {
        const f = this.fixtureBySlot(n);
        return f ? this.selectFixture(f.id, "only") : this.say(`No fixture on fixture pad ${n}`);
      }));
      bus.handle(`lighting.fixture${n}.dimmer`, (v) => {
        const f = this.fixtureBySlot(n);
        if (f) this.setFixtureLevel(f.id, v);
      });
    }
    for (const p of PARAMS) if (p.kind === "continuous" && !["dimmer", "red", "green", "blue"].includes(p.id)) bus.handle(`lighting.param.${p.id}`, (v) => this.setParam(p.id, v));
    for (const e of EFFECTS) bus.handle(`lighting.fx.${e.type}`, pressed(() => this.toggleEffect(e.type, o)));
    bus.handle("lighting.fx.stop", pressed(() => this.stopEffects("selection")));
    bus.handle("lighting.fx.stop.all", pressed(() => this.stopEffects("all")));
    bus.handle("lighting.fx.direction", pressed(() => this.fxControl("direction")));
    for (const k of ["speed", "intensity", "spread", "phase", "min", "max", "fadeIn", "fadeOut", "size"] as const) {
      bus.handle(`lighting.fx.set.${k}`, (v) => {
        const steps = FX_STEPS[k];
        this.setFx(k, steps[Math.max(0, Math.min(steps.length - 1, Math.round(clamp01(v) * (steps.length - 1))))]);
      });
    }
    for (let n = 1; n <= LIGHTING_PRESET_ACTION_SLOTS; n++) {
      bus.handle(`lighting.fxpreset${n}`, pressed(() => this.triggerEffectPreset(n, o)));
      bus.handle(`lighting.position${n}`, pressed(() => this.recallPositionPreset(n, o)));
    }
    bus.handle("lighting.move.centre", pressed(() => this.moveTo("centre")));
    bus.handle("lighting.move.park", pressed(() => this.moveTo("park")));
    bus.handle("lighting.move.stop", pressed(() => this.stopMovement()));
  }
}

/** Keep only well-formed values of a stored scene look (imports / older data). */
export function sanitiseSceneLook(l: unknown): SceneLook {
  const ok: SceneLook = {};
  if (!l || typeof l !== "object") return ok;
  const r = l as SceneLook;
  if (isHex(r.colour)) ok.colour = r.colour;
  if (typeof r.dimmer === "number") ok.dimmer = clamp01(r.dimmer);
  const ids = new Set(PARAMS.map((p) => p.id));
  if (r.params && typeof r.params === "object") {
    const p = Object.fromEntries(Object.entries(r.params).filter(([k, v]) => ids.has(k as ParamId) && paramMeta(k as ParamId).kind === "continuous" && typeof v === "number" && Number.isFinite(v)).map(([k, v]) => [k, clamp01(v as number)]));
    if (Object.keys(p).length) ok.params = p;
  }
  if (r.options && typeof r.options === "object") {
    const p = Object.fromEntries(Object.entries(r.options).filter(([k, v]) => ids.has(k as ParamId) && paramMeta(k as ParamId).kind === "discrete" && typeof v === "string"));
    if (Object.keys(p).length) ok.options = p;
  }
  return ok;
}
