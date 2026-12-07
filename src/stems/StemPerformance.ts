/**
 * Live stem performance on top of the existing STEMS engine (no second separation engine, no extra decks):
 * mute / solo / restore / levels per deck, stem swapping between paired decks, blend presets — every audible
 * change goes through the shared quantised-action scheduler (core/engine/scheduler.ts), and cross-deck
 * changes are applied by both deck worklets in the same render quantum.
 *
 * Used by the Launchpad (pad actions), the command bus (catalogue actions for any controller / keyboard) and
 * the on-screen Stem Blend panel — one implementation. See docs/architecture/launchpad-performance-integration.md §5.
 */
import { Emitter } from "../core/events";
import { BUILT_IN_BLENDS, STEM_LABELS, STEM_NAMES, deckLetter, type StemName } from "../core/actions";
import type { CommandBus } from "../core/commands";
import type { EventLog } from "../core/log";
import type { DJEngine } from "../core/engine/DJEngine";
import { isQuantize, type ActionScheduler, type Quantize, type ScheduledAction } from "../core/engine/scheduler";
import { ON_AIR_GAIN } from "../core/engine/audibility";
import { VOLUME_STEP_DB } from "../core/engine/mixerMath";

export type StemSource = "a" | "b" | "both" | "none";
export type DeckPair = "ab" | "cd";
export const PAIRS: Record<DeckPair, readonly [number, number]> = { ab: [0, 1], cd: [2, 3] };
export const STEM_SOURCES: readonly StemSource[] = ["a", "b", "both", "none"];
export type StemReadiness = ReturnType<DJEngine["stemReadiness"]>;

/** Stem Mixer positions (dB): bottom = silence … top = unity. Perceptual, not linear-amplitude, steps. */
/** The shared 8-step volume scale (core/engine/mixerMath VOLUME_STEP_DB; core/mixer/virtualFader GAIN_FADER). */
export const STEM_LEVELS_DB = VOLUME_STEP_DB;
export const levelGain = (level: number): number => {
  const db = STEM_LEVELS_DB[Math.max(0, Math.min(7, Math.round(level)))];
  return db === -Infinity ? 0 : Math.pow(10, db / 20);
};
/** Nearest mixer position for a linear gain. */
export function gainLevel(gain: number): number {
  if (gain <= 0.0005) return 0;
  const db = 20 * Math.log10(gain);
  let best = 1;
  for (let i = 1; i < STEM_LEVELS_DB.length; i++) if (Math.abs(STEM_LEVELS_DB[i] - db) < Math.abs(STEM_LEVELS_DB[best] - db)) best = i;
  return best;
}

// ───────────────────────────── blend presets ─────────────────────────────

export const PRESET_SCHEMA = "dbdj.stem-blend/1";

/**
 * A stem blend for a deck pair: which deck supplies each stem ("a" = the pair's first deck, "b" = the second,
 * "both", "none"), the gain protection used for "both", and the quantise it prefers. Designed to be reused
 * by Transition Lab / Blend Steering Groups (Phase 2D): it is pure data about the pair, not about decks A/B.
 */
export interface StemBlendPreset {
  schema: typeof PRESET_SCHEMA;
  id: string;
  name: string;
  builtIn: boolean;
  description: string;
  sources: Record<StemName, StemSource>;
  /** Gain on each deck's copy of a stem played by both decks (dB, ≤ 0). */
  bothGainDb: number;
  /** "default" = the pair's swap quantise. */
  quantize: Quantize | "default";
  /** Restore preset: everything back on both decks (no source routing). */
  restore?: boolean;
}

const src = (vocals: StemSource, drums: StemSource, bass: StemSource, instruments: StemSource): Record<StemName, StemSource> => ({ vocals, drums, bass, instruments });
const blendName = (id: string) => BUILT_IN_BLENDS.find(([i]) => i === id)?.[1] ?? id;
const builtIn = (id: string, _name: string, description: string, sources: Record<StemName, StemSource>, extra: Partial<StemBlendPreset> = {}): StemBlendPreset => ({ schema: PRESET_SCHEMA, id, name: blendName(id), builtIn: true, description, sources, bothGainDb: -3, quantize: "default", ...extra });

/** The built-in presets (deck 1 / deck 2 = the pair's first / second deck: A/B or C/D). */
export const BUILT_IN_PRESETS: readonly StemBlendPreset[] = [
  builtIn("acapella-blend", "Acapella Blend", "Deck 1's vocals over deck 2's instrumental (drums, bass, instruments).", src("a", "b", "b", "b")),
  builtIn("bass-swap", "Bass Swap", "Deck 1 plays on with deck 2's bass line instead of its own.", src("a", "a", "b", "a")),
  builtIn("drum-swap", "Drum Swap", "Deck 1 plays on with deck 2's drums instead of its own.", src("a", "b", "a", "a")),
  builtIn("vocal-swap", "Vocal Swap", "Deck 1's music with deck 2's vocals.", src("b", "a", "a", "a")),
  builtIn("instrumental-blend", "Instrumental Blend", "No vocals: deck 1's drums and bass, instruments from both decks (−3 dB each).", src("none", "a", "a", "both")),
  builtIn("double-drop", "Double Drop", "Every stem from both decks at once (−3 dB each to protect against clipping).", src("both", "both", "both", "both")),
  builtIn("clean-transition", "Clean Stem Transition", "Mid-transition: deck 2's drums and bass under deck 1's instruments, no vocals clashing.", src("none", "b", "b", "a")),
  builtIn("restore-all", "Restore All Stems", "Both decks back to all stems at full level (mutes, solos, holds and blend gains cleared).", src("both", "both", "both", "both"), { restore: true, bothGainDb: 0 }),
];

export function validatePreset(p: unknown): string[] {
  const x = p as Partial<StemBlendPreset>;
  const errors: string[] = [];
  if (!x || typeof x !== "object") return ["Not a stem blend preset"];
  if (x.schema !== PRESET_SCHEMA) errors.push(`Unsupported preset format (expected ${PRESET_SCHEMA})`);
  if (typeof x.id !== "string" || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(x.id)) errors.push("Preset id must be lowercase letters, digits and dashes");
  if (typeof x.name !== "string" || !x.name.trim() || x.name.length > 40) errors.push("Preset name must be 1–40 characters");
  for (const s of STEM_NAMES) if (!STEM_SOURCES.includes(x.sources?.[s] as StemSource)) errors.push(`${STEM_LABELS[s]}: source must be deck 1, deck 2, both or neither`);
  if (typeof x.bothGainDb !== "number" || x.bothGainDb > 0 || x.bothGainDb < -12) errors.push("Gain for “both” must be between −12 and 0 dB");
  if (x.quantize !== "default" && !isQuantize(x.quantize)) errors.push("Unknown quantise");
  return errors;
}

export interface KeyValue {
  load(): unknown;
  save(v: unknown): void;
}
export const localKV = (key: string): KeyValue => ({
  load: () => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? "null");
    } catch {
      return null;
    }
  },
  save: (v) => {
    try {
      localStorage.setItem(key, JSON.stringify(v));
    } catch {
      /* storage unavailable */
    }
  },
});

export interface StemPerformanceSettings {
  /** Quantise for single-deck stem actions from the bus / panel (Launchpad pads carry their own). */
  deckQuantize: Quantize;
  /** Swap / blend quantise per deck pair (Launchpad source pads follow it by default). */
  pairQuantize: Record<DeckPair, Quantize>;
  /** Without reliable timing, run quantised stem actions immediately instead of refusing. Off by default. */
  fallbackImmediate: boolean;
}
const DEFAULT_SETTINGS: StemPerformanceSettings = { deckQuantize: "1", pairQuantize: { ab: "1bar", cd: "1bar" }, fallbackImmediate: false };

// ───────────────────────────── service ─────────────────────────────

export type StemOp =
  | { op: "mute"; deck: number; stem: number; mode: "toggle" | "mute" | "unmute" }
  | { op: "solo"; deck: number; stem: number; mode: "toggle" | "solo" | "unsolo" }
  | { op: "restore"; deck: number; stem: number | null }
  | { op: "level"; deck: number; stem: number; gain: number }
  | { op: "source"; pair: DeckPair; stem: number; source: StemSource }
  | { op: "blend"; pair: DeckPair; preset: string };

export interface StemRequestOpts {
  /** "default": the deck/pair setting. */
  quantize?: Quantize | "default";
  source: string;
  owner?: string | null;
}

export class StemPerformance extends Emitter<{ change: void }> {
  private settings: StemPerformanceSettings;
  private custom: StemBlendPreset[];
  /** Requested source for queued swap actions (action id → source), for "current vs queued" displays. */
  private queuedSource = new Map<number, { pair: DeckPair; stem: number; source: StemSource }>();

  constructor(
    private readonly engine: DJEngine,
    readonly scheduler: ActionScheduler,
    private readonly opts: { prepare?: (deck: number) => boolean; log?: EventLog; settings?: KeyValue; presets?: KeyValue } = {},
  ) {
    super();
    const s = (opts.settings?.load() ?? {}) as Partial<StemPerformanceSettings>;
    this.settings = {
      deckQuantize: isQuantize(s.deckQuantize) ? s.deckQuantize : DEFAULT_SETTINGS.deckQuantize,
      pairQuantize: { ab: isQuantize(s.pairQuantize?.ab) ? s.pairQuantize.ab : "1bar", cd: isQuantize(s.pairQuantize?.cd) ? s.pairQuantize.cd : "1bar" },
      fallbackImmediate: s.fallbackImmediate === true,
    };
    const raw = opts.presets?.load();
    this.custom = Array.isArray(raw) ? raw.filter((p) => validatePreset(p).length === 0 && !(p as StemBlendPreset).builtIn) : [];
    scheduler.on("change", () => this.emit("change", undefined));
    scheduler.on("action", (a) => {
      // Committed ("executing") actions are still pending until the audio plays them.
      if (a.status !== "queued" && a.status !== "executing") this.queuedSource.delete(a.id);
    });
    engine.on("state", () => this.emit("change", undefined));
  }

  // ───────────── settings & presets ─────────────

  getSettings(): StemPerformanceSettings {
    return this.settings;
  }

  updateSettings(patch: Partial<StemPerformanceSettings>): void {
    this.settings = { ...this.settings, ...patch, pairQuantize: { ...this.settings.pairQuantize, ...patch.pairQuantize } };
    this.opts.settings?.save(this.settings);
    this.emit("change", undefined);
  }

  presets(): StemBlendPreset[] {
    return [...BUILT_IN_PRESETS, ...this.custom];
  }

  preset(id: string): StemBlendPreset | null {
    return this.presets().find((p) => p.id === id) ?? null;
  }

  /** Create or update a custom preset (built-ins are read-only: duplicate them). */
  savePreset(p: StemBlendPreset): { ok: true } | { ok: false; errors: string[] } {
    const copy: StemBlendPreset = { ...structuredClone(p), builtIn: false };
    if (BUILT_IN_PRESETS.some((b) => b.id === copy.id)) return { ok: false, errors: ["Built-in presets can't be changed — duplicate it first"] };
    const errors = validatePreset(copy);
    if (errors.length) return { ok: false, errors };
    this.custom = [...this.custom.filter((x) => x.id !== copy.id), copy];
    this.persistPresets();
    return { ok: true };
  }

  duplicatePreset(id: string, name?: string): StemBlendPreset | null {
    const p = this.preset(id);
    if (!p) return null;
    const n = (name ?? `${p.name} (copy)`).slice(0, 40);
    const taken = new Set(this.presets().map((x) => x.id));
    const base = n.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50) || "preset";
    let id2 = base;
    for (let i = 2; taken.has(id2); i++) id2 = `${base}-${i}`;
    const copy: StemBlendPreset = { ...structuredClone(p), id: id2, name: n, builtIn: false, restore: undefined };
    return this.savePreset(copy).ok ? copy : null;
  }

  renamePreset(id: string, name: string): boolean {
    const p = this.custom.find((x) => x.id === id);
    if (!p || !name.trim() || name.length > 40) return false;
    return this.savePreset({ ...p, name: name.trim() }).ok;
  }

  deletePreset(id: string): boolean {
    const before = this.custom.length;
    this.custom = this.custom.filter((x) => x.id !== id);
    if (this.custom.length === before) return false;
    this.persistPresets();
    return true;
  }

  /** A preset from what the pair plays now (for "Save current as preset"). */
  presetFromPair(pair: DeckPair, name: string): StemBlendPreset {
    return { schema: PRESET_SCHEMA, id: "custom", name, builtIn: false, description: `Saved from decks ${pairLabel(pair)}`, sources: this.pairSources(pair), bothGainDb: -3, quantize: "default" };
  }

  private persistPresets(): void {
    this.opts.presets?.save(this.custom);
    this.emit("change", undefined);
  }

  // ───────────── state ─────────────

  readiness(deck: number): StemReadiness {
    return this.engine.stemReadiness(deck);
  }

  /** Stem actions can be heard: separated stems at least at the playhead. */
  canPerform(deck: number): boolean {
    const r = this.readiness(deck);
    return r === "ready" || r === "partial";
  }

  /** Is a deck's stem heard right now? (STEMS off = the whole track plays, so every stem is.) */
  private audible(deck: number, k: number): boolean {
    const d = this.engine.getState().decks[deck];
    if (d.status !== "ready") return false;
    return !d.stems.enabled || this.engine.stemGains(deck)[k] > 0;
  }

  /** Which deck supplies each stem now. */
  pairSources(pair: DeckPair): Record<StemName, StemSource> {
    const [a, b] = PAIRS[pair];
    const out = {} as Record<StemName, StemSource>;
    STEM_NAMES.forEach((s, k) => {
      const on = [this.audible(a, k), this.audible(b, k)];
      out[s] = on[0] && on[1] ? "both" : on[0] ? "a" : on[1] ? "b" : "none";
    });
    return out;
  }

  /** Queued source change for a pair's stem, if any. */
  queuedSourceFor(pair: DeckPair, stem: number): StemSource | null {
    for (const a of this.scheduler.pending()) {
      const q = this.queuedSource.get(a.id);
      if (q && q.pair === pair && q.stem === stem) return q.source;
    }
    return null;
  }

  // ───────────── actions ─────────────

  /** Ask for preparation (separation) of a deck's stems now; no-op if already running/done. */
  prepare(deck: number): boolean {
    const ok = this.opts.prepare?.(deck) ?? false;
    if (ok) this.opts.log?.info("stems", `Deck ${deckLetter(deck)}: preparing STEMS`);
    return ok;
  }

  cancelDeck(deck: number): number {
    return this.scheduler.cancelWhere((a) => a.type.startsWith("stem") && a.decks.includes(deck), "Cancelled");
  }

  cancelPair(pair: DeckPair): number {
    return this.scheduler.cancelWhere((a) => a.key.startsWith(`swap:${pair}`), "Cancelled");
  }

  /** Momentary isolation (always immediate — a hold is a hold). */
  hold(deck: number, stem: number, on: boolean, owner: string): void {
    if (on && !this.canPerform(deck)) {
      this.opts.log?.info("stems", `Deck ${deckLetter(deck)}: stems aren't separated yet (${this.readiness(deck)})`);
      return;
    }
    this.engine.holdStem(deck, stem, on, owner);
  }

  /** Key used for LEDs and second-press cancel. */
  static keyOf(op: StemOp): string {
    switch (op.op) {
      case "mute":
      case "solo":
        return `stem:${op.deck}:${op.stem}:${op.op}`;
      case "restore":
        return `stem:${op.deck}:${op.stem ?? "all"}:restore`;
      case "level":
        return `stem:${op.deck}:${op.stem}:level`;
      case "source":
        return `swap:${op.pair}:${op.stem}:${op.source}`;
      case "blend":
        return `swap:${op.pair}:blend:${op.preset}`;
    }
  }

  /**
   * Request a stem action. A second request with the same key while the first is queued cancels it.
   * Quantised by the deck's / pair's setting unless `opts.quantize` says otherwise.
   */
  request(op: StemOp, opts: StemRequestOpts): ScheduledAction {
    const key = StemPerformance.keyOf(op);
    const queued = this.scheduler.queued(key);
    if (queued) {
      this.scheduler.cancel(queued.id, "Cancelled (pressed again)");
      return queued;
    }
    const decks = "deck" in op ? [op.deck] : [...PAIRS[op.pair]];
    const preset = op.op === "blend" ? this.preset(op.preset) : null;
    const q = opts.quantize && opts.quantize !== "default"
      ? opts.quantize
      : "pair" in op
        ? (preset && preset.quantize !== "default" ? preset.quantize : this.settings.pairQuantize[op.pair])
        : this.settings.deckQuantize;
    const a = this.scheduler.request({
      type: `stem.${op.op}`,
      key,
      label: describe(op, preset),
      source: opts.source,
      owner: opts.owner ?? null,
      decks,
      quantize: op.op === "level" ? "immediate" : q,
      clock: "pair" in op ? "master" : "deck",
      conflictGroup: "pair" in op ? (op.op === "source" ? `swap:${op.pair}:${op.stem}` : `swap:${op.pair}`) : `stem:${op.deck}:${op.stem ?? "all"}`,
      fallbackImmediate: this.settings.fallbackImmediate,
      audioScheduled: true,
      validate: () => this.validate(op, preset),
      run: (at, id) => this.run(op, preset, at, id === undefined ? undefined : `sched:${id}`),
      revoke: (id) => void this.engine.cancelStemChanges(`sched:${id}`),
      settle: () => this.engine.settleStems(),
    });
    if (op.op === "source" && a.status === "queued") this.queuedSource.set(a.id, { pair: op.pair, stem: op.stem, source: op.source });
    if (a.status === "rejected") this.opts.log?.warn("stems", `${a.label}: ${a.reason}`);
    if (op.op === "source" || op.op === "blend") this.warnBlend(op.pair);
    return a;
  }

  private validate(op: StemOp, preset: StemBlendPreset | null): string | null {
    if (op.op === "blend" && !preset) return "That stem blend preset no longer exists";
    const decks = "deck" in op ? [op.deck] : [...PAIRS[op.pair]];
    // Restoring never needs separated stems (it puts the original back where nothing is separated).
    if (op.op === "restore" || preset?.restore) return null;
    for (const d of decks) {
      if (!this.canPerform(d)) {
        const r = this.readiness(d);
        return `Deck ${deckLetter(d)} stems ${r === "preparing" ? "are still being separated" : r === "failed" ? "failed to separate" : r === "unsupported" ? "aren't available for this track" : "aren't prepared — prepare them first"}`;
      }
    }
    return null;
  }

  /**
   * Perform a stem op now, or commit it for audio-clock time `at` (tagged so the scheduler can revoke it).
   * Toggles read the state as it will be at `at` (heard state + changes already queued before it), and each
   * op patches only the stems it sets (sparse), so immediate changes to other stems compose with it.
   */
  private run(op: StemOp, preset: StemBlendPreset | null, at?: number, tag?: string): string | null {
    const e = this.engine;
    const st = (d: number) => e.stemsAt(d, at);
    const ok = (b: boolean) => (b ? null : "STEMS can't run here");
    const one = <T>(k: number, v: T): (T | null)[] => [0, 1, 2, 3].map((j) => (j === k ? v : null));
    switch (op.op) {
      case "mute": {
        const v = op.mode === "toggle" ? !st(op.deck).muted[op.stem] : op.mode === "mute";
        return ok(e.setStemState(op.deck, { muted: one(op.stem, v) }, at, tag));
      }
      case "solo": {
        const v = op.mode === "toggle" ? !(st(op.deck).soloed ?? [])[op.stem] : op.mode === "solo";
        return ok(e.setStemState(op.deck, { soloed: one(op.stem, v) }, at, tag));
      }
      case "restore": {
        if (op.stem === null) {
          e.restoreStems(op.deck, at, tag);
          return null;
        }
        return ok(e.setStemState(op.deck, { muted: one(op.stem, false), soloed: one(op.stem, false), volume: one(op.stem, 1), trim: one(op.stem, 1) }, at, tag));
      }
      case "level":
        return ok(e.setStemState(op.deck, { volume: one(op.stem, op.gain) }, at, tag));
      case "source":
        return this.route(op.pair, { [STEM_NAMES[op.stem]]: op.source } as Partial<Record<StemName, StemSource>>, -3, at, tag);
      case "blend": {
        if (preset!.restore) {
          for (const d of PAIRS[op.pair]) e.restoreStems(d, at, tag);
          return null;
        }
        return this.route(op.pair, preset!.sources, preset!.bothGainDb, at, tag);
      }
    }
  }

  /**
   * Apply stem sources to both decks of a pair with the same audio-clock time, so the outgoing copy and
   * its replacement change in the same render quantum (each with the worklet's 6 ms gain ramp): no gap, no
   * doubling. "both" puts each copy at `bothGainDb` (trim) to protect against clipping.
   */
  private route(pair: DeckPair, sources: Partial<Record<StemName, StemSource>>, bothGainDb: number, at?: number, tag?: string): string | null {
    const [a, b] = PAIRS[pair];
    const both = Math.pow(10, Math.min(0, bothGainDb) / 20);
    for (const [deck, me] of [[a, "a"], [b, "b"]] as const) {
      // Only the stems this blend routes (sparse): the others keep whatever they are doing.
      const muted: (boolean | null)[] = [null, null, null, null];
      const trim: (number | null)[] = [null, null, null, null];
      STEM_NAMES.forEach((name, k) => {
        const v = sources[name];
        if (!v) return;
        muted[k] = !(v === me || v === "both");
        trim[k] = v === "both" ? both : 1;
      });
      if (!this.engine.setStemState(deck, { muted, trim, enabled: true }, at, tag)) return "STEMS can't run here";
    }
    return null;
  }

  /** Non-blocking warnings for a blend: a source deck that can't be heard, or decks not beat-matched. */
  private warnBlend(pair: DeckPair): void {
    const [a, b] = PAIRS[pair];
    const s = this.engine.getState();
    const da = s.decks[a];
    const db = s.decks[b];
    if (da.status !== "ready" || db.status !== "ready") return;
    for (const d of [a, b]) if (this.engine.channelRouting(d).outputGain < ON_AIR_GAIN) this.opts.log?.info("stems", `Stem blend: deck ${deckLetter(d)} isn't audible (fader, crossfader or mute) — its stems won't be heard`);
    const ba = this.engine.getBpm(a);
    const bb = this.engine.getBpm(b);
    if (ba && bb && Math.abs(ba - bb) / bb > 0.02 && !da.sync && !db.sync) this.opts.log?.warn("stems", `Stem blend: decks ${deckLetter(a)} and ${deckLetter(b)} aren't beat-matched (${ba.toFixed(1)} vs ${bb.toFixed(1)} BPM) — the blend may clash`);
  }

  // ───────────── catalogue actions (any controller, keyboard) ─────────────

  registerBusActions(bus: CommandBus): void {
    const pressed = (fn: () => void) => (v: number) => {
      if (v > 0) fn();
    };
    const req = (op: StemOp) => this.request(op, { source: "bus" });
    for (let d = 0; d < this.engine.deckCount; d++) {
      const p = `deck${d + 1}`;
      STEM_NAMES.forEach((s, k) => {
        bus.handle(`${p}.stem.${s}.mute`, pressed(() => req({ op: "mute", deck: d, stem: k, mode: "mute" })));
        bus.handle(`${p}.stem.${s}.unmute`, pressed(() => req({ op: "mute", deck: d, stem: k, mode: "unmute" })));
        bus.handle(`${p}.stem.${s}.solo`, pressed(() => req({ op: "solo", deck: d, stem: k, mode: "toggle" })));
        bus.handle(`${p}.stem.${s}.unsolo`, pressed(() => req({ op: "solo", deck: d, stem: k, mode: "unsolo" })));
        bus.handle(`${p}.stem.${s}.restore`, pressed(() => req({ op: "restore", deck: d, stem: k })));
        bus.handle(`${p}.stem.${s}.gain.reset`, pressed(() => req({ op: "level", deck: d, stem: k, gain: 1 })));
      });
      bus.handle(`${p}.stems.restore`, pressed(() => req({ op: "restore", deck: d, stem: null })));
      bus.handle(`${p}.stems.prepare`, pressed(() => void this.prepare(d)));
      bus.handle(`${p}.stems.cancel`, pressed(() => void this.cancelDeck(d)));
    }
    for (const pair of Object.keys(PAIRS) as DeckPair[]) {
      STEM_NAMES.forEach((s, k) => {
        for (const source of STEM_SOURCES) bus.handle(`stems.swap.${pair}.${s}.${source}`, pressed(() => req({ op: "source", pair, stem: k, source })));
      });
      for (const p of BUILT_IN_PRESETS) bus.handle(`stems.blend.${pair}.${p.id}`, pressed(() => req({ op: "blend", pair, preset: p.id })));
      bus.handle(`stems.swap.${pair}.cancel`, pressed(() => void this.cancelPair(pair)));
    }
  }
}

export const pairLabel = (pair: DeckPair) => PAIRS[pair].map(deckLetter).join("/");

function describe(op: StemOp, preset: StemBlendPreset | null): string {
  const D = (d: number) => `Deck ${deckLetter(d)}`;
  const S = (k: number) => STEM_LABELS[STEM_NAMES[k]];
  switch (op.op) {
    case "mute":
      return `${D(op.deck)} ${S(op.stem)} ${op.mode}`;
    case "solo":
      return `${D(op.deck)} ${S(op.stem)} ${op.mode === "toggle" ? "solo" : op.mode}`;
    case "restore":
      return `${D(op.deck)} restore ${op.stem === null ? "all stems" : S(op.stem)}`;
    case "level":
      return `${D(op.deck)} ${S(op.stem)} level`;
    case "source": {
      const [a, b] = PAIRS[op.pair];
      const who = op.source === "a" ? `deck ${deckLetter(a)}` : op.source === "b" ? `deck ${deckLetter(b)}` : op.source === "both" ? "both decks" : "neither deck";
      return `${S(op.stem)} from ${who}`;
    }
    case "blend":
      return `${preset?.name ?? op.preset} (${pairLabel(op.pair)})`;
  }
}
