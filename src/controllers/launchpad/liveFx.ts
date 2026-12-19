/**
 * Live Performance FX (Launchpad profile "Live Performance FX").
 *
 * One small controller-side service per PerformanceHost. It owns what the pads need beyond a single
 * deck action: the effect TARGET (Live = the audible deck, Master = every playing deck, or one deck),
 * the activation MODE (hold / latch), what is currently active and how to undo it, beat-timed build-up
 * sequences, and the eight editable effect combinations.
 *
 * It adds no audio engine of its own: every step dispatches existing application actions (deckN.fx.*,
 * deckN.beatloop.roll.*, deckN.pitchshift.*, mixer.channelN.filter, the stem service), so the DDJ-SB,
 * keyboard and screen see exactly the same state, and Auto DJ ownership rules still apply.
 */
import { BEATLOOP_SIZES, MOTION_KINDS, PITCH_SHIFT_STEPS, type MotionKind } from "../../core/actions";
import type { PerformanceHost } from "./types";

export type LiveTarget = "live" | "master" | 0 | 1 | 2 | 3;
export type LiveMode = "hold" | "latch";

export const LIVE_OWNER = "livefx";
export const LIVE_EFFECTS = ["echo", "reverb", "flanger", "phaser", "delay", "bitcrusher", "gate", "distortion", "robot"] as const;
export const LIVE_EFFECT_LABELS: Record<string, string> = { echo: "Echo", reverb: "Reverb", flanger: "Flanger", phaser: "Phaser", delay: "Delay", bitcrusher: "Crush", gate: "Gate", distortion: "Distort", robot: "Robot" };

export type LiveFxStep =
  | { kind: "effect"; effect: string }
  | { kind: "roll"; beats: number }
  | { kind: "filter"; side: "lp" | "hp"; amount: number }
  | { kind: "pitch"; semitones: number }
  | { kind: "stem"; stem: number; op: "isolate" | "cut" | "echo" }
  /** Reverse, vinyl brake, tape-stop, backspin or automatic scratch (the deck lands where the track would have been). */
  | { kind: "motion"; motion: MotionKind }
  /** White noise on the master bus at this level (0.1–1). */
  | { kind: "noise"; level: number }
  /** The deck's channel fader falls to silence over the build-up length; letting go brings it back. */
  | { kind: "fade" };

export interface LiveCombo {
  name: string;
  steps: LiveFxStep[];
  /** What differs from the idea this slot is named after (effects the app doesn't have yet). */
  note?: string;
}

export const COMBO_SLOTS = 8;

/** The eight factory combinations (each editable and saved as a preset). */
export const DEFAULT_COMBOS: readonly LiveCombo[] = [
  { name: "The Drop", steps: [{ kind: "filter", side: "hp", amount: 0.75 }, { kind: "roll", beats: 0.25 }], note: "High-pass filter and a ¼-beat roll. The accelerating roll is the Roll Up pad; bass returns when you let go." },
  { name: "Alien Invasion", steps: [{ kind: "pitch", semitones: 12 }, { kind: "effect", effect: "flanger" }, { kind: "effect", effect: "echo" }], note: "Pitch +12 shifts the whole deck (vocal-only pitch isn't available)." },
  { name: "Monster Voice", steps: [{ kind: "pitch", semitones: -12 }, { kind: "effect", effect: "distortion" }, { kind: "effect", effect: "reverb" }], note: "Pitch −12 shifts the whole deck." },
  { name: "Underwater", steps: [{ kind: "filter", side: "lp", amount: 0.5 }, { kind: "effect", effect: "reverb" }] },
  { name: "Festival Build", steps: [{ kind: "noise", level: 0.6 }, { kind: "filter", side: "hp", amount: 0.5 }, { kind: "roll", beats: 0.5 }] },
  { name: "Time Warp", steps: [{ kind: "motion", motion: "tape" }, { kind: "effect", effect: "echo" }], note: "Tape slowdown with echo. A deck runs one motion at a time, so reverse can't be layered on the tape-stop — use the Reverse pad for that." },
  { name: "Vocal Dream", steps: [{ kind: "stem", stem: 0, op: "isolate" }, { kind: "effect", effect: "reverb" }, { kind: "effect", effect: "delay" }], note: "Needs separated stems." },
  { name: "Goodbye", steps: [{ kind: "effect", effect: "echo" }, { kind: "fade" }], note: "Echo while the channel fader falls to silence over the build-up length (Live FX tab). Let go to bring the fader back." },
];

export type BuildUp = "rise" | "sweep" | "noise" | "spiral" | "rollup" | "build" | "echoup" | "drop";
export const BUILDUP_LABELS: Record<BuildUp, string> = { rise: "Rise", sweep: "Sweep", noise: "Noise", spiral: "Spiral", rollup: "Roll Up", build: "Build", echoup: "Echo Up", drop: "Drop" };

const STORE_KEY = "dbdj.livefx.v1";
/** Beat-roll lengths a combination step may use. */
export const LIVE_ROLL_BEATS: readonly number[] = BEATLOOP_SIZES.map(Number);
const ROLL_SIZES = LIVE_ROLL_BEATS;
const rollKey = (beats: number) => BEATLOOP_SIZES.find((s) => Number(s) === beats);

/** Filter knob position for a depth: 0.5 is open, below is low-pass (closing), above is high-pass (thinning). Mirrors core/engine/mixerMath filterKnobToParams. */
export function filterPosition(side: "lp" | "hp", amount: number): number {
  const t = Math.max(0, Math.min(1, amount));
  return side === "lp" ? 0.47 * (1 - t) : 0.53 + 0.47 * t;
}

interface Entry { steps: LiveFxStep[]; decks: number[]; label: string; mode: LiveMode; undo: () => void }
interface Persisted { target: LiveTarget; mode: LiveMode; buildBeats: number; combos: (LiveCombo | null)[] }

const isStep = (s: unknown): s is LiveFxStep => {
  const x = s as Record<string, unknown> | null;
  if (!x || typeof x !== "object") return false;
  switch (x.kind) {
    case "effect": return typeof x.effect === "string" && (LIVE_EFFECTS as readonly string[]).includes(x.effect);
    case "roll": return typeof x.beats === "number" && ROLL_SIZES.includes(x.beats);
    case "filter": return (x.side === "lp" || x.side === "hp") && typeof x.amount === "number" && x.amount >= 0 && x.amount <= 1;
    case "pitch": return typeof x.semitones === "number" && (PITCH_SHIFT_STEPS as readonly number[]).includes(Math.abs(x.semitones));
    case "motion": return typeof x.motion === "string" && (MOTION_KINDS as readonly string[]).includes(x.motion);
    case "noise": return typeof x.level === "number" && x.level >= 0.1 && x.level <= 1;
    case "fade": return true;
    case "stem": return typeof x.stem === "number" && x.stem >= 0 && x.stem <= 3 && (x.op === "isolate" || x.op === "cut" || x.op === "echo");
    default: return false;
  }
};

export interface PrefsStore { get(): string | null; set(v: string): void }
const localStore: PrefsStore = {
  get: () => { try { return localStorage.getItem(STORE_KEY); } catch { return null; } },
  set: (v) => { try { localStorage.setItem(STORE_KEY, v); } catch { /* ignore */ } },
};

export class LiveFx {
  private target: LiveTarget = "live";
  private mode: LiveMode = "hold";
  private buildBeats = 8;
  private combos: (LiveCombo | null)[] = new Array(COMBO_SLOTS).fill(null);
  private active = new Map<string, Entry>();
  private sequence: { kind: BuildUp; timers: unknown[]; undo: () => void } | null = null;
  private message = "";
  private listeners = new Set<() => void>();

  constructor(private readonly host: PerformanceHost, private readonly store: PrefsStore = localStore, private readonly timers: { set(f: () => void, ms: number): unknown; clear(t: unknown): void } = { set: (f, ms) => setTimeout(f, ms), clear: (t) => clearTimeout(t as ReturnType<typeof setTimeout>) }) {
    try {
      const p = JSON.parse(store.get() ?? "null") as Partial<Persisted> | null;
      if (p) {
        if (p.target === "live" || p.target === "master" || [0, 1, 2, 3].includes(p.target as number)) this.target = p.target as LiveTarget;
        if (p.mode === "hold" || p.mode === "latch") this.mode = p.mode;
        if (typeof p.buildBeats === "number" && [4, 8, 16, 32].includes(p.buildBeats)) this.buildBeats = p.buildBeats;
        if (Array.isArray(p.combos)) this.combos = Array.from({ length: COMBO_SLOTS }, (_, i) => { const c = p.combos![i]; return c && typeof c.name === "string" && Array.isArray(c.steps) && c.steps.length <= 6 && c.steps.every(isStep) ? { name: c.name.slice(0, 24), steps: c.steps, ...(c.note ? { note: String(c.note) } : {}) } : null; });
      }
    } catch { /* defaults */ }
  }

  // ───────────── state ─────────────
  getTarget(): LiveTarget { return this.target; }
  getMode(): LiveMode { return this.mode; }
  getBuildBeats(): number { return this.buildBeats; }
  getMessage(): string { return this.message; }
  getSequence(): BuildUp | null { return this.sequence?.kind ?? null; }
  isActive(key: string): boolean { return this.active.has(key); }
  activeLabels(): string[] { return [...this.active.values()].map((e) => e.label); }
  status(): string {
    const labels = this.activeLabels();
    if (this.sequence) labels.push(BUILDUP_LABELS[this.sequence.kind]);
    return labels.length ? `Active: ${labels.join(", ")}` : (this.message || "Ready · No performance effects active");
  }
  subscribe(l: () => void): () => void { this.listeners.add(l); return () => void this.listeners.delete(l); }
  private changed(): void { this.listeners.forEach((l) => l()); }
  private save(): void { this.store.set(JSON.stringify({ target: this.target, mode: this.mode, buildBeats: this.buildBeats, combos: this.combos } satisfies Persisted)); }

  setTarget(t: LiveTarget): void { this.target = t; this.message = ""; this.save(); this.changed(); }
  setMode(m: LiveMode): void { this.mode = m; this.save(); this.changed(); }
  setBuildBeats(n: number): void { if ([4, 8, 16, 32].includes(n)) { this.buildBeats = n; this.save(); this.changed(); } }

  // ───────────── combos ─────────────
  combo(slot: number): LiveCombo { return this.combos[slot] ?? DEFAULT_COMBOS[slot]; }
  /** Replaces a combination (the slot's saved preset). Returns the problem, or null. */
  setCombo(slot: number, combo: LiveCombo): string | null {
    if (slot < 0 || slot >= COMBO_SLOTS) return "No such combination slot";
    if (!combo.name.trim()) return "A combination needs a name";
    if (!combo.steps.length || combo.steps.length > 6) return "A combination holds 1–6 effects";
    if (!combo.steps.every(isStep)) return "A combination step isn't valid";
    this.combos[slot] = { name: combo.name.trim().slice(0, 24), steps: combo.steps.map((s) => ({ ...s })), ...(combo.note ? { note: combo.note } : {}) };
    this.save(); this.changed();
    return null;
  }
  resetCombo(slot: number): void { if (slot >= 0 && slot < COMBO_SLOTS) { this.combos[slot] = null; this.save(); this.changed(); } }

  // ───────────── targeting ─────────────
  private usable(d: number): boolean { return d >= 0 && d < this.host.deckCount && this.host.deckInWorkspace(d) && this.host.deck(d)?.status === "ready"; }

  /** The decks an effect pressed now would act on. */
  targetDecks(): number[] {
    if (typeof this.target === "number") return this.usable(this.target) ? [this.target] : [];
    const playing = Array.from({ length: this.host.deckCount }, (_, d) => d).filter((d) => this.usable(d) && this.host.deck(d)!.playing);
    if (this.target === "master" || playing.length <= 1) return playing;
    // Live: the audible deck — the playing deck whose channel fader is highest (ties: the lowest deck).
    let best = playing[0], bv = -1;
    for (const d of playing) {
      const v = this.host.mixer?.state(`deck${d + 1}`)?.values.volume ?? 1;
      if (v > bv + 1e-9) { best = d; bv = v; }
    }
    return [best];
  }

  /** Why these steps can't run now (no deck, no BPM, Auto DJ transition, stems not ready), or null. */
  issue(steps: readonly LiveFxStep[]): string | null {
    const decks = this.targetDecks();
    if (!decks.length) return this.target === "live" || this.target === "master" ? "Nothing is playing to affect — start a deck, or pick a deck as the target" : `Deck ${String.fromCharCode(65 + (this.target as number))} has no track loaded`;
    for (const d of decks) {
      const v = this.host.deck(d)!;
      if (v.blocked) return v.blocked;
      for (const s of steps) {
        if (s.kind === "motion" && !v.playing) return `Deck ${String.fromCharCode(65 + d)} isn't playing`;
        if (s.kind === "roll" && !v.hasBpm) return `Deck ${String.fromCharCode(65 + d)}: no BPM yet — needs a beat grid`;
        if (s.kind === "stem") {
          const r = this.host.stems?.readiness(d);
          if (!this.host.stems) return "Live stems aren't available in this build";
          if (r !== "ready" && r !== "partial") return `Deck ${String.fromCharCode(65 + d)}: stems aren't ready`;
        }
      }
    }
    return null;
  }

  // ───────────── steps ─────────────
  private dispatch(action: string, value: number): void { this.host.dispatch(action, value); }

  private applyStep(step: LiveFxStep, decks: readonly number[]): () => void {
    const h = this.host;
    const undos: (() => void)[] = [];
    if (step.kind === "noise") {
      this.dispatch("performance.noise", step.level);
      return () => this.dispatch("performance.noise", 0);
    }
    for (const d of decks) {
      const p = `deck${d + 1}`;
      switch (step.kind) {
        case "effect":
          this.dispatch(`${p}.fx.${step.effect}`, 1);
          undos.push(() => this.dispatch(`${p}.fx.${step.effect}`, 0));
          break;
        case "roll": {
          const key = rollKey(step.beats);
          if (!key) break;
          this.dispatch(`${p}.beatloop.roll.${key}`, 1);
          undos.push(() => this.dispatch(`${p}.beatloop.roll.${key}`, 0));
          break;
        }
        case "filter":
          this.dispatch(`mixer.channel${d + 1}.filter`, filterPosition(step.side, step.amount));
          undos.push(() => this.dispatch(`mixer.channel${d + 1}.filter.reset`, 1));
          break;
        case "pitch": {
          this.dispatch(`${p}.pitchshift.${step.semitones > 0 ? "up" : "down"}.${Math.abs(step.semitones)}`, 1);
          // Only undo what we set: another pitch pad pressed meanwhile keeps the deck's newer shift.
          undos.push(() => { if (h.deck(d)?.pitchShift === step.semitones) this.dispatch(`${p}.pitchshift.reset`, 1); });
          break;
        }
        case "motion": {
          this.dispatch(`${p}.motion.${step.motion}`, 1);
          undos.push(() => this.dispatch(`${p}.motion.${step.motion}`, 0));
          break;
        }
        case "fade": {
          const ch = `mixer.channel${d + 1}.volume`;
          const vol0 = h.mixer?.state(`deck${d + 1}`)?.values.volume ?? 1;
          const n = Math.max(4, Math.round((this.buildBeats * this.beatMs()) / 250));
          const handles: unknown[] = [];
          for (let i = 1; i <= n; i++) handles.push(this.timers.set(() => this.dispatch(ch, vol0 * (1 - i / n)), (i / n) * this.buildBeats * this.beatMs()));
          undos.push(() => {
            handles.forEach((t) => this.timers.clear(t));
            // Bring the fader back over about a third of a second rather than with a jump.
            const cur = h.mixer?.state(`deck${d + 1}`)?.values.volume ?? 0;
            for (let i = 1; i <= 4; i++) this.timers.set(() => this.dispatch(ch, cur + (vol0 - cur) * (i / 4)), i * 80);
          });
          break;
        }
        case "stem": {
          const svc = h.stems;
          if (!svc) break;
          if (step.op === "isolate") {
            svc.hold(d, step.stem, true, LIVE_OWNER);
            undos.push(() => svc.hold(d, step.stem, false, LIVE_OWNER));
          } else if (step.op === "cut") {
            svc.request({ op: "mute", deck: d, stem: step.stem, mode: "mute" }, { quantize: "immediate", source: "live-fx", owner: LIVE_OWNER });
            undos.push(() => void svc.request({ op: "mute", deck: d, stem: step.stem, mode: "unmute" }, { quantize: "immediate", source: "live-fx", owner: LIVE_OWNER }));
          } else {
            const name = ["vocals", "drums", "bass", "instruments"][step.stem];
            this.dispatch(`${p}.stem.${name}.fx.echo`, 1);
            undos.push(() => this.dispatch(`${p}.stem.${name}.fx.echo`, 0));
          }
          break;
        }
      }
    }
    return () => undos.reverse().forEach((u) => u());
  }

  // ───────────── press / release ─────────────
  /**
   * A pad went down. Hold mode: active until release(key). Latch mode: this press turns it on, the next turns it off.
   * Returns false (with `message` set) when it couldn't run.
   */
  press(key: string, label: string, steps: readonly LiveFxStep[]): boolean {
    if (this.mode === "latch" && this.active.has(key)) { this.stop(key); return true; }
    if (this.active.has(key)) return true;
    const why = this.issue(steps);
    if (why) { this.message = why; this.changed(); return false; }
    const decks = this.targetDecks();
    const undos = steps.map((s) => this.applyStep(s, decks));
    this.active.set(key, { steps: [...steps], decks, label, mode: this.mode, undo: () => undos.reverse().forEach((u) => u()) });
    this.message = "";
    this.changed();
    return true;
  }

  /** A pad came up: ends it if it was started in hold mode. */
  release(key: string): void {
    const e = this.active.get(key);
    if (e && e.mode === "hold") this.stop(key);
  }

  stop(key: string): void {
    const e = this.active.get(key);
    if (!e) return;
    this.active.delete(key);
    e.undo();
    this.changed();
  }

  /** Ends every active pad of one kind ("effect", "roll", "pitch", "filter", "stem", "playback", "combo", or all). */
  stopWhere(pred: (e: Entry) => boolean): void {
    for (const [k, e] of [...this.active]) if (pred(e)) this.stop(k);
  }
  stopKind(kind: LiveFxStep["kind"]): void { this.stopWhere((e) => e.steps.some((s) => s.kind === kind)); }

  // ───────────── build-ups ─────────────
  private beatMs(): number { return 60000 / (this.host.beatClock()?.bpm || 120); }

  cancelSequence(): void {
    const s = this.sequence;
    if (!s) return;
    this.sequence = null;
    s.timers.forEach((t) => this.timers.clear(t));
    s.undo();
    this.changed();
  }

  /** Runs a build-up over the configured number of beats on the target decks. Returns false when it couldn't start. */
  startBuildUp(kind: BuildUp): boolean {
    if (kind === "drop") { this.cancelSequence(); this.stopWhere(() => true); this.message = "Drop"; this.changed(); return true; }
    const needsBpm: LiveFxStep[] = kind === "rise" || kind === "sweep" || kind === "noise" || kind === "spiral" ? [] : [{ kind: "roll", beats: 0.5 }];
    const why = this.issue(needsBpm);
    if (why) { this.message = why; this.changed(); return false; }
    this.cancelSequence();
    const decks = this.targetDecks();
    const total = this.buildBeats * this.beatMs();
    const timers: unknown[] = [];
    const cleanups: (() => void)[] = [];
    const at = (frac: number, fn: () => void) => timers.push(this.timers.set(fn, total * frac));
    const sweep = () => {
      const STEPS = this.buildBeats * 4;
      for (let i = 1; i <= STEPS; i++) at(i / STEPS, () => decks.forEach((d) => this.dispatch(`mixer.channel${d + 1}.filter`, filterPosition("hp", (i / STEPS) * 0.95))));
      cleanups.push(() => decks.forEach((d) => this.dispatch(`mixer.channel${d + 1}.filter.reset`, 1)));
    };
    const rollUp = () => {
      let current: (() => void) | null = null;
      [0.5, 0.25, 0.125, 0.0625].forEach((beats, i) => at(i / 4, () => { current?.(); current = this.applyStep({ kind: "roll", beats }, decks); }));
      cleanups.push(() => { current?.(); current = null; });
    };
    const rise = () => {
      let current: (() => void) | null = null;
      ([[0.25, 2], [0.5, 5], [0.75, 7], [0.9, 12]] as const).forEach(([f, st]) => at(f, () => { current?.(); current = this.applyStep({ kind: "pitch", semitones: st }, decks); }));
      cleanups.push(() => { current?.(); current = null; });
    };
    const noise = () => {
      const STEPS = this.buildBeats * 4;
      for (let i = 1; i <= STEPS; i++) at(i / STEPS, () => this.dispatch("performance.noise", Math.min(1, 0.1 + 0.9 * (i / STEPS))));
      cleanups.push(() => this.dispatch("performance.noise", 0));
    };
    if (kind === "sweep" || kind === "build" || kind === "spiral") sweep();
    if (kind === "noise") noise();
    if (kind === "spiral") {
      cleanups.push(this.applyStep({ kind: "effect", effect: "phaser" }, decks));
      cleanups.push(this.applyStep({ kind: "effect", effect: "echo" }, decks));
    }
    if (kind === "rollup" || kind === "build" || kind === "echoup") rollUp();
    if (kind === "rise") rise();
    if (kind === "echoup") cleanups.push(this.applyStep({ kind: "effect", effect: "echo" }, decks));
    // The sequence ends by itself after its length; its last state (e.g. a closed sweep) holds until Drop / Cancel.
    this.sequence = { kind, timers, undo: () => cleanups.reverse().forEach((c) => c()) };
    this.message = "";
    this.changed();
    return true;
  }

  // ───────────── resets ─────────────
  resetPitch(): void { this.stopKind("pitch"); for (let d = 0; d < this.host.deckCount; d++) if (this.host.deck(d)?.pitchShift) this.dispatch(`deck${d + 1}.pitchshift.reset`, 1); this.changed(); }
  resetFilter(): void { this.stopKind("filter"); for (let d = 0; d < this.host.deckCount; d++) this.dispatch(`mixer.channel${d + 1}.filter.reset`, 1); this.changed(); }
  resetRoll(): void { this.stopKind("roll"); for (let d = 0; d < this.host.deckCount; d++) if (this.host.deck(d)?.roll != null) this.dispatch(`deck${d + 1}.performance.exit`, 1); this.changed(); }
  resetFx(): void { this.stopKind("effect"); for (let d = 0; d < this.host.deckCount; d++) this.dispatch(`deck${d + 1}.fx.off`, 1); this.changed(); }
  resetMotion(): void { this.stopKind("motion"); for (let d = 0; d < this.host.deckCount; d++) this.dispatch(`deck${d + 1}.motion.off`, 1); this.dispatch("performance.noise", 0); this.changed(); }
  resetStems(): void { this.stopKind("stem"); this.host.releaseOwner?.(LIVE_OWNER); this.changed(); }

  /** Panic: everything this layer started or changed goes back to normal. */
  panic(): void {
    this.cancelSequence();
    this.stopWhere(() => true);
    this.resetPitch(); this.resetFilter(); this.resetRoll(); this.resetFx(); this.resetStems(); this.resetMotion();
    this.message = "Reset — all performance effects cleared";
    this.changed();
  }
}

const instances = new WeakMap<PerformanceHost, LiveFx>();
/** The Live FX service of a host (created on first use). */
export function liveFxFor(host: PerformanceHost): LiveFx {
  let s = instances.get(host);
  if (!s) { s = new LiveFx(host); instances.set(host, s); }
  return s;
}
