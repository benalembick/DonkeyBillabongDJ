/**
 * Controller Action Registry for pad controllers.
 *
 * Each pad action describes its parameters, when it is available, how it behaves on press/release
 * and what its LED should show — derived from application state, never from "was it pressed".
 * Execution always goes through the application's command bus (via PerformanceHost), so the
 * Launchpad, the DDJ-SB, the keyboard and the mouse all change the same state.
 *
 * Studios contribute actions with `registry.register(...)` (see djActions.ts, samplerActions.ts);
 * the hardware driver never needs to change for a new studio.
 */
import type { ActionParams, LedState, ParamValue, PerformanceHost } from "./types";
import { LED_OFF } from "./types";
import { scaleHex } from "./palette";

/** Colours the LED engine uses. Deck and hot cue colours come from the UI theme (setColours). */
export interface LaunchpadColours {
  /** Deck identity colours A, B, C, D. */
  decks: string[];
  /** Hot cue pad colours 1–8 (the same colours as the on-screen hot cue pads). */
  hotcues: string[];
  /** Stem colours vocals, drums, bass, instruments (the app's STEM_COLORS). */
  stems: string[];
}

/** Semantic LED colours (docs/user-guides/launchpad-performance-guide.md, "RGB colour conventions"). */
export const SEMANTIC = {
  playing: "#00ff30",
  queued: "#ffa000",
  warning: "#ff1000",
  available: "#383838",
  empty: "#0c0c0c",
  navIdle: "#202020",
  navActive: "#ffffff",
} as const;

/** Used until the UI installs the theme's real colours. */
export const DEFAULT_COLOURS: LaunchpadColours = {
  decks: ["#3070ff", "#ff7040", "#30d060", "#a050ff"],
  hotcues: ["#ff3060", "#ff9020", "#ffd010", "#30e090", "#00c0ff", "#5080ff", "#b070ff", "#ff70d0"],
  stems: ["#ff50a0", "#ffc830", "#40a0ff", "#60e080"],
};

export const DIM = 0.14;

export const lit = (colour: string, mode: LedState["mode"] = "static"): LedState => ({ colour, mode });
export const dim = (colour: string, k = DIM): LedState => ({ colour: scaleHex(colour, k), mode: "static" });

/** Profile engine state an action can read or change (navigation actions). */
export interface PerformanceNav {
  profileId: string;
  profiles: readonly { id: string; name: string; colour: string }[];
  bank: number;
  bankCount: number;
  selectorOpen: boolean;
  locked: boolean;
  selectProfile(id: string): boolean;
  stepProfile(delta: 1 | -1): boolean;
  stepBank(delta: 1 | -1): boolean;
  /** Show bank `index` (0-based) of the current profile. */
  selectBank(index: number): boolean;
  toggleSelector(): void;
  enterDiagnostics(): void;
  /** Reset the controller surface (selector, modifier, held pads, banks, home profile). Returns a summary. */
  reset(): string;
}

export interface ActionContext {
  host: PerformanceHost;
  nav: PerformanceNav;
  params: ActionParams;
  colours: LaunchpadColours;
  /** The assignment's own idle colour, if it set one. */
  colour: string | null;
  /** Which input fired it (press/release contexts only): owner of queued actions and holds. */
  source?: "hardware" | "virtual";
}

export type ParamKind = "deck" | "hotcue" | "beats" | "choice" | "samplerPad" | "profile" | "command" | "text" | "stemPreset";

export interface ParamSpec {
  key: string;
  label: string;
  kind: ParamKind;
  /** Allowed values for "beats" and "choice". */
  choices?: readonly ParamValue[];
  /** Display names for "choice" values. */
  labels?: Readonly<Record<string, string>>;
  default: ParamValue;
}

export type TriggerBehaviour = "press" | "momentary";

export interface PadActionDef {
  id: string;
  label: string;
  group: string;
  description: string;
  params: readonly ParamSpec[];
  /** press: acts on press only. momentary: press and release both reach the application (hold to preview, gate…). */
  behaviour: TriggerBehaviour;
  /** Only allowed as a modifier action (deliberate two-handed gesture). */
  destructive?: boolean;
  /** Set for vocabulary that is planned but not implemented: such actions never execute. */
  planned?: string;
  /** Shows a continuously changing value (level meters): the page is refreshed at the meter rate while shown. */
  live?: boolean;
  /** Short text for the virtual Launchpad. */
  padLabel(ctx: ActionContext): string;
  /** null when the action can run now, otherwise the reason it can't. */
  availability(ctx: ActionContext): string | null;
  feedback(ctx: ActionContext): LedState;
  press(ctx: ActionContext): void;
  release?(ctx: ActionContext): void;
}

export interface ParamEnv {
  deckCount: number;
  profileIds: readonly string[];
  /** Application actions a generic "command" action may target. */
  commandIds: ReadonlySet<string>;
  /** Stem blend preset ids (absent: not checked). */
  stemPresetIds?: readonly string[];
}

export class PadActionRegistry {
  private defs = new Map<string, PadActionDef>();

  register(def: PadActionDef): void {
    if (this.defs.has(def.id)) throw new Error(`Pad action ${def.id} is already registered`);
    this.defs.set(def.id, def);
  }

  get(id: string): PadActionDef | undefined {
    return this.defs.get(id);
  }

  list(): PadActionDef[] {
    return [...this.defs.values()];
  }

  /** Parameters with defaults filled in. */
  resolveParams(def: PadActionDef, params: ActionParams | undefined): ActionParams {
    const out: ActionParams = {};
    for (const p of def.params) out[p.key] = params?.[p.key] ?? p.default;
    return out;
  }

  /** Problems with one binding's parameters (empty = valid). */
  validateParams(def: PadActionDef, params: ActionParams | undefined, env: ParamEnv): string[] {
    const errors: string[] = [];
    for (const p of def.params) {
      const v = params?.[p.key] ?? p.default;
      const int = (min: number, max: number) => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
      let ok = true;
      switch (p.kind) {
        case "deck":
          ok = int(0, env.deckCount - 1);
          break;
        case "hotcue":
          ok = int(1, 8);
          break;
        case "samplerPad":
          ok = int(1, 64);
          break;
        case "beats":
          ok = typeof v === "number" && (p.choices ?? []).includes(v);
          break;
        case "choice":
          ok = (p.choices ?? []).includes(v);
          break;
        case "profile":
          ok = typeof v === "string" && env.profileIds.includes(v);
          break;
        case "command":
          ok = typeof v === "string" && env.commandIds.has(v);
          break;
        case "text":
          ok = typeof v === "string";
          break;
        case "stemPreset":
          ok = typeof v === "string" && (!env.stemPresetIds || env.stemPresetIds.includes(v));
          break;
      }
      if (!ok) errors.push(`${def.label}: invalid ${p.label.toLowerCase()} (${JSON.stringify(v)})`);
    }
    return errors;
  }
}

export const deckLetterOf = (d: number) => String.fromCharCode(65 + d);

/** A deck parameter's index if the deck exists (0-based). */
export function deckParam(ctx: ActionContext): number {
  return Number(ctx.params.deck ?? 0);
}

/** Standard "deck must be usable" check for deck actions. */
export function deckUnavailable(ctx: ActionContext, needsTrack = true): string | null {
  const d = deckParam(ctx);
  if (d < 0 || d >= ctx.host.deckCount) return `Deck ${deckLetterOf(d)} doesn't exist`;
  if (!ctx.host.deckInWorkspace(d)) return `Deck ${deckLetterOf(d)} is hidden in 2 DECK mode — switch to 4 DECK to use it`;
  const deck = ctx.host.deck(d);
  if (needsTrack && deck?.status !== "ready") return `Deck ${deckLetterOf(d)}: no track loaded`;
  return null;
}

export const OFF = LED_OFF;
