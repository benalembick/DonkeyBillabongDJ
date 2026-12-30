/**
 * Shared types for the Launchpad performance layer (docs/architecture/launchpad-performance-integration.md).
 * Nothing here knows about MIDI: profiles, actions and LED states are device-independent, so the
 * physical Launchpad, the virtual Launchpad and future devices all share them.
 */
import type { ButtonId } from "./surface";
import type { StemPerformance } from "../../stems/StemPerformance";
import type { MixerRegistry } from "../../core/mixer/registry";
import type { MeterBank } from "../../core/mixer/meters";
import type { LightingPerformance } from "../../lighting/performance/LightingPerformance";
import type { IntelligentLighting } from "../../lighting/intelligence/IntelligentLighting";
import type { ShowStudio } from "../../lighting/show/ShowStudio";
import type { DjLightingIntegration } from "../../lighting/integration/DjLightingIntegration";
import type { AutoDjControl } from "./integrationActions";
import type { LaserPerformance } from "../../laser/performance";
import type { VisualControl } from "./visualActions";
import type { UnifiedPadControl } from "./unifiedActions";
import type { PkPadControl } from "./keysActions";

export type LedMode = "static" | "flash" | "pulse";

/** What one button should show. `colour` "#000000" = off. */
export interface LedState {
  colour: string;
  mode: LedMode;
}

export const LED_OFF: LedState = { colour: "#000000", mode: "static" };

/** Every button's LED, keyed by ButtonId. */
export type LedFrame = Readonly<Record<ButtonId, LedState>>;

export type ParamValue = number | string;
export type ActionParams = Record<string, ParamValue>;

/** One software action bound to a button, with its parameters. */
export interface ActionBinding {
  /** Pad action id from the registry, e.g. "deck.hotcue". */
  action: string;
  params?: ActionParams;
}

/** What a button does. */
export interface PadAssignment extends ActionBinding {
  /** Used instead of the main action while the modifier is held (e.g. delete a hot cue). */
  modifier?: ActionBinding | null;
  /** Also fired once the button has been held for the long-press time. */
  longPress?: ActionBinding | null;
  /** Fixed idle colour (#rrggbb) for actions without their own state colour; state colours still win. */
  colour?: string | null;
  /** Optional short label shown on the virtual Launchpad (defaults to the action's own label). */
  label?: string | null;
}

export interface ProfileBank {
  name: string;
  /** 64 entries, row-major from the top-left pad. null = unassigned. */
  pads: (PadAssignment | null)[];
  /** The eight side (scene) buttons, top to bottom. */
  side: (PadAssignment | null)[];
  /** Optional caption per pad row (e.g. the Sampler profile's suggested sample categories). */
  rows?: (string | null)[];
}

export const PROFILE_SCHEMA = "dbdj.launchpad-profile/1";

export interface LaunchpadProfile {
  schema: typeof PROFILE_SCHEMA;
  id: string;
  name: string;
  /** "diagnostics" profiles never execute actions (hardware test mode). */
  kind: "performance" | "diagnostics";
  /** The factory profile this one started from (restore defaults / provenance). */
  factory?: string | null;
  /** Identity colour (profile selector, status). */
  colour: string;
  /** Version of the factory defaults this profile was saved from (factory profiles and their edits); see profiles.ts migration. */
  factoryVersion?: number;
  /** The studio this profile suits, for the opt-in "follow the active studio" option. */
  studio?: "dj" | "production" | null;
  banks: ProfileBank[];
  description?: string;
}

/** Where an input came from. Physical and virtual presses are tracked separately. */
export type InputSource = "hardware" | "virtual";

// ───────────────────────────── host (studio integration) ─────────────────────────────

/** The parts of a deck the Launchpad needs (a view of DJEngine's DeckState). */
export interface DeckView {
  status: "empty" | "loading" | "ready" | "error";
  playing: boolean;
  sync: boolean;
  /** CUE button lamp, as the DDJ-SB shows it (playing, previewing or parked on the cue point). */
  cueLamp: boolean;
  hotcues: readonly (number | null)[];
  loop: { beats: number | null; active: boolean } | null;
  /** SLIP mode on / a slip shadow running. */
  slip: boolean;
  slipping: boolean;
  /** Live pitch shift in semitones (0 = off). */
  pitchShift?: number;
  /** Beats of the beat roll being held, or null. */
  roll: number | null;
  /** A BPM is known (beat jumps and rolls need one). */
  hasBpm: boolean;
  /** Beat grid set by hand or confidently analysed. */
  gridReliable: boolean;
  /** Why time-moving performance actions are refused right now (Auto DJ mid-transition), or null. */
  blocked: string | null;
  /** Stems [vocals, drums, bass, instruments]: base mute and solo flags, momentary holds, user levels. */
  stemMuted?: readonly boolean[];
  stemSoloed?: readonly boolean[];
  stemHeld?: readonly number[];
  stemGain?: readonly number[];
}

/** One Sampler pad slot (Production Studio → Sampler, 4 banks × 16 = 64 slots). */
export interface SamplerSlotView {
  /** "A1".."D16". */
  label: string;
  loaded: boolean;
  name: string | null;
  mode: "one-shot" | "gate" | "toggle" | "loop" | null;
  playing: boolean;
  /** Waiting to start (quantised launch). The current Sampler starts pads immediately, so this stays false. */
  queued: boolean;
  /** Loaded but silent right now (muted, or outside the solo set). */
  silenced: boolean;
}

/** One FX unit as the FX Mixer needs it (a view of DJEngine's FxUnitState). */
export interface FxUnitView {
  slots: readonly { type: string; on: boolean; param: number }[];
  /** Dry/wet level 0..1. */
  mix: number;
  beats: number;
  /** Which mixer channels feed it. */
  decks: readonly boolean[];
  /** "deck" or a single stem the unit is targeted at. */
  target: string;
  /** Automation using the unit right now (Auto DJ Echo Out), or null. */
  owner: string | null;
}

/** Master clock as the Launchpad needs it (from the shared PerformanceClock, src/core/engine/timing.ts). */
export interface BeatClock {
  bpm: number;
  /** 0..1 position within the current beat (as heard: output latency compensated). */
  phase: number;
  /** 0..3 beat within the bar (0 = downbeat). */
  beatInBar: number;
  playing: boolean;
  /** Changes on every timing discontinuity (seek, jump, loop wrap, master change). */
  epoch: number;
}

/**
 * Studio integration adapter: the only way the Launchpad layer touches the rest of the application.
 * Actions go through the existing command bus; state is read from the existing engines.
 */
export interface PerformanceHost {
  /** Dispatch an application action (command bus). Returns false when nothing handles it. */
  dispatch(action: string, value: number): boolean;
  hasAction(action: string): boolean;
  readonly deckCount: number;
  deck(index: number): DeckView | null;
  /** Whether a deck is part of the current workspace (2 DECK mode hides decks C/D). */
  deckInWorkspace(index: number): boolean;
  /** LED feedback of an application action key (0..1), as controllers see it. */
  feedback(key: string): number;
  samplerSlots(): readonly SamplerSlotView[];
  /** Master tempo and beat phase, or null without a master deck/grid. */
  beatClock(): BeatClock | null;
  subscribe(listener: () => void): () => void;
  /** Live stem performance (Phase 2B), when the app provides it. */
  readonly stems?: StemPerformance | null;
  /** Shared mixer channel registry and pad-meter ballistics (Phase 2C), when the app provides them. */
  readonly mixer?: MixerRegistry | null;
  readonly meters?: MeterBank | null;
  /** An FX unit's state (FX Mixer), or null. */
  fx?(unit: number): FxUnitView | null;
  /** Lighting performance controls (Phase L1), when the app provides them. */
  readonly lighting?: LightingPerformance | null;
  /** Music-reactive lighting and the Lighting Director (Phase L3), when the app provides them. */
  readonly intel?: IntelligentLighting | null;
  /** Lighting Show Studio: sequencer, patterns, shows, clips, recording (Phase L4), when the app provides it. */
  readonly show?: ShowStudio | null;
  /** DJ ↔ lighting integration (Phase L5), when the app provides it. */
  readonly dj?: DjLightingIntegration | null;
  /** Auto DJ transport (Phase L5 hybrid profiles), when the app provides it. */
  readonly autoDj?: AutoDjControl | null;
  /** Live laser performance (LS6), when the app provides it. Pads only REQUEST; they never enable physical output. */
  readonly laser?: LaserPerformance | null;
  /** VDJ visual launcher / TAKE / blackout (WP4), when the app provides it. Same code path as the Perform tab. */
  readonly visuals?: VisualControl | null;
  /** Unified Show Control (combined scenes, palettes, direction, automation, blackout), when the app provides it. */
  readonly unified?: UnifiedPadControl | null;
  /** Performance Keys (sessions, instruments, macros, beat engine, key pads), when the app provides it. */
  readonly keys?: PkPadControl | null;
  /** A controller went away: cancel what it queued and release its momentary holds. */
  releaseOwner?(owner: string): void;
}
