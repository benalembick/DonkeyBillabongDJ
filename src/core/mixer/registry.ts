/**
 * Shared mixer channel registry (Phase 2C).
 *
 * One description of the audio channels the application really has and what each can do, so controllers
 * (Launchpad, MIDI Learn), the on-screen readouts and future studios agree without a parallel mixer:
 * providers adapt EXISTING state and actions — deck channels go through the command bus (the same actions
 * the DDJ-SB, keyboard and mouse use), studio channels through their studio's own API. A future studio
 * (production instruments, arrangement tracks…) registers a provider; the Launchpad driver never changes.
 *
 * Channels report an automation owner per control (Auto DJ mid-transition). Changing an owned control is
 * refused unless the caller passes `override` — an explicit gesture (the Mixer modifier on the Launchpad) —
 * and only where the owner supports manual takeover (Auto EQ bands). See docs/architecture
 * launchpad-performance-integration.md §6.
 */
import { Emitter } from "../events";
import type { FaderSpec } from "./virtualFader";

/** Continuous controls. */
export type MixerParam = "volume" | "gain" | "pan" | "eq.high" | "eq.mid" | "eq.low" | "filter" | "blend" | "position";
/** On/off controls. */
export type MixerToggle = "mute" | "solo" | "pfl" | "kill.high" | "kill.mid" | "kill.low";
/** Reset targets. */
export type MixerReset = "pan" | "eq" | "eq.high" | "eq.mid" | "eq.low" | "filter" | "volume" | "all";

export const MIXER_PARAMS: readonly MixerParam[] = ["volume", "gain", "pan", "eq.high", "eq.mid", "eq.low", "filter", "blend", "position"];
export const MIXER_TOGGLES: readonly MixerToggle[] = ["mute", "solo", "pfl", "kill.high", "kill.mid", "kill.low"];
export const MIXER_RESETS: readonly MixerReset[] = ["pan", "eq", "eq.high", "eq.mid", "eq.low", "filter", "volume", "all"];

export const PARAM_LABELS: Record<MixerParam, string> = { volume: "Volume", gain: "Trim", pan: "Pan", "eq.high": "EQ high", "eq.mid": "EQ mid", "eq.low": "EQ low", filter: "Filter", blend: "Cue/master", position: "Position" };
export const TOGGLE_LABELS: Record<MixerToggle, string> = { mute: "Mute", solo: "Solo", pfl: "Cue (PFL)", "kill.high": "High kill", "kill.mid": "Mid kill", "kill.low": "Low kill" };

export type MeterSource = "post-fader" | "master" | "bus" | "input" | null;

export interface MixerChannel {
  /** Stable id: "deck1".."deck4", "sampler", "looper", "vocal", "master", "headphones", "crossfader", "looper.track1"… */
  id: string;
  label: string;
  /** ≤ 5 characters for pads. */
  short: string;
  group: "deck" | "studio" | "master" | "monitor" | "looper-track";
  /** Deck index for deck channels (deck colours). */
  deck?: number;
  /** Supported continuous controls and their fader behaviour. */
  params: Partial<Record<MixerParam, FaderSpec>>;
  toggles: readonly MixerToggle[];
  /** What the level meter measures (null: no meter). */
  meter: MeterSource;
  /** Honest notes shown in the UI, e.g. a shared bus or a safety limit. */
  note?: string;
}

export interface MixerChannelState {
  /** Why the channel can't be used right now (e.g. deck C in 2 DECK mode, no Vocal input), or null. */
  unavailable: string | null;
  values: Partial<Record<MixerParam, number>>;
  toggles: Partial<Record<MixerToggle, boolean>>;
  /** Automation owner reason per control (Auto DJ mid-transition). */
  owners: Partial<Record<MixerParam | MixerToggle, string>>;
  /** Controls an explicit override may take from automation (e.g. Auto EQ bands). */
  overridable?: readonly (MixerParam | MixerToggle)[];
  /** Single controls that can't work right now and why (e.g. PFL without 4-output routing). */
  disabled?: Partial<Record<MixerParam | MixerToggle, string>>;
}

export interface MixerProvider {
  readonly id: string;
  channels(): readonly MixerChannel[];
  state(channelId: string): MixerChannelState | null;
  /** Each returns null on success or why it was refused. */
  set(channelId: string, param: MixerParam, value: number): string | null;
  toggle(channelId: string, t: MixerToggle): string | null;
  reset(channelId: string, what: MixerReset): string | null;
  /** Peak level, linear (1 = 0 dBFS), or null without a meter. */
  level?(channelId: string): number | null;
  subscribe(listener: () => void): () => void;
}

export interface WriteOpts {
  /** Explicit manual override of automation (only where the owner allows takeover). */
  override?: boolean;
}

export class MixerRegistry extends Emitter<{ change: void }> {
  private providers: MixerProvider[] = [];
  private unsubs = new Map<MixerProvider, () => void>();
  private index = new Map<string, { p: MixerProvider; c: MixerChannel }>();
  private dirty = true;

  register(p: MixerProvider): () => void {
    if (this.providers.some((x) => x.id === p.id)) throw new Error(`Mixer provider ${p.id} is already registered`);
    this.providers.push(p);
    this.unsubs.set(p, p.subscribe(() => {
      this.dirty = true;
      this.emit("change", undefined);
    }));
    this.dirty = true;
    this.emit("change", undefined);
    return () => {
      this.unsubs.get(p)?.();
      this.unsubs.delete(p);
      this.providers = this.providers.filter((x) => x !== p);
      this.dirty = true;
      this.emit("change", undefined);
    };
  }

  private rebuild(): void {
    if (!this.dirty) return;
    this.index.clear();
    for (const p of this.providers) for (const c of p.channels()) if (!this.index.has(c.id)) this.index.set(c.id, { p, c });
    this.dirty = false;
  }

  /** Every registered channel, in registration order. */
  channels(): MixerChannel[] {
    this.rebuild();
    return [...this.index.values()].map((e) => e.c);
  }

  channel(id: string): MixerChannel | null {
    this.rebuild();
    return this.index.get(id)?.c ?? null;
  }

  state(id: string): MixerChannelState | null {
    this.rebuild();
    const e = this.index.get(id);
    return e ? e.p.state(id) : null;
  }

  /** Why `control` can't be changed on `id` right now (unknown, unsupported, unavailable, owned), or null. */
  blocked(id: string, control: MixerParam | MixerToggle | null, opts: WriteOpts = {}): string | null {
    this.rebuild();
    const e = this.index.get(id);
    if (!e) return `No mixer channel "${id}"`;
    if (control && !(control in e.c.params) && !e.c.toggles.includes(control as MixerToggle)) return `${e.c.label} has no ${(PARAM_LABELS as Record<string, string>)[control] ?? (TOGGLE_LABELS as Record<string, string>)[control] ?? control} control`;
    const s = e.p.state(id);
    if (!s) return `${e.c.label} is unavailable`;
    if (s.unavailable) return s.unavailable;
    if (control && s.disabled?.[control]) return s.disabled[control]!;
    const owner = control ? s.owners[control] : undefined;
    if (owner && !(opts.override && s.overridable?.includes(control!))) return owner + (s.overridable?.includes(control!) ? " — hold the Mixer modifier to take it over" : "");
    return null;
  }

  set(id: string, param: MixerParam, value: number, opts: WriteOpts = {}): string | null {
    const why = this.blocked(id, param, opts);
    if (why) return why;
    const spec = this.index.get(id)!.c.params[param]!;
    const lo = spec.positions[0];
    const hi = spec.positions[spec.positions.length - 1];
    return this.index.get(id)!.p.set(id, param, Math.max(lo, Math.min(hi, value)));
  }

  toggle(id: string, t: MixerToggle, opts: WriteOpts = {}): string | null {
    const why = this.blocked(id, t, opts);
    return why ?? this.index.get(id)!.p.toggle(id, t);
  }

  reset(id: string, what: MixerReset, opts: WriteOpts = {}): string | null {
    const controls: (MixerParam | MixerToggle)[] = what === "eq" ? ["eq.high", "eq.mid", "eq.low"] : what === "all" ? [] : [what];
    for (const c of controls) {
      const why = this.blocked(id, c, opts);
      if (why) return why;
    }
    const why = this.blocked(id, null, opts);
    return why ?? this.index.get(id)!.p.reset(id, what);
  }

  level(id: string): number | null {
    this.rebuild();
    const e = this.index.get(id);
    return e?.p.level?.(id) ?? null;
  }
}
