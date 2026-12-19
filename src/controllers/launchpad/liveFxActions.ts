/**
 * Pad actions for the "Live Performance FX" profile (liveFx.ts holds the state and does the work).
 *
 * Every action targets whatever the Live FX target says (Live = the audible deck, Master = every playing deck,
 * or one deck), so one profile works for any deck. Pads that aren't backed by an effect yet use
 * `livefx.unavailable`: they stay on the grid (so the layout is final) but say so when pressed.
 */
import { BUILDUP_LABELS, COMBO_SLOTS, LIVE_EFFECTS, LIVE_EFFECT_LABELS, liveFxFor, type BuildUp, type LiveFxStep, type LiveMode, type LiveTarget } from "./liveFx";
import { PITCH_SHIFT_STEPS } from "../../core/actions";
import { OFF, SEMANTIC, dim, lit, type ActionContext, type PadActionRegistry, type ParamSpec } from "./registry";
import { beatsLabel } from "./djActions";
import type { LedState } from "./types";

export const LIVE_COLOURS = { pitch: "#a050ff", roll: "#00c0d0", effect: "#3a6bff", filter: "#30c060", build: "#d89020", playback: "#e04848", stem: "#e0489a", combo: "#e0b020", control: "#00c8ff" } as const;

const TARGET_VALUES = ["live", "master", "a", "b", "c", "d"] as const;
const targetOf = (v: string): LiveTarget => (v === "live" || v === "master" ? v : ((v.charCodeAt(0) - 97) as 0 | 1 | 2 | 3));
const targetId = (t: LiveTarget): string => (typeof t === "number" ? String.fromCharCode(97 + t) : t);

const PITCH_VALUES = [...[...PITCH_SHIFT_STEPS].reverse().map((n) => -n), ...PITCH_SHIFT_STEPS];
const ROLL_VALUES = [0.03125, 0.0625, 0.125, 0.25, 0.5, 1, 2, 4];
const signed = (n: number) => `${n > 0 ? "+" : "−"}${Math.abs(n)}`;
const fmtPct = (n: number) => `${Math.round(n * 100)}%`;

const s = (key: string, label: string, kind: ParamSpec["kind"], choices: readonly (string | number)[], def: string | number, labels?: Record<string, string>): ParamSpec => ({ key, label, kind, choices, default: def, ...(labels ? { labels } : {}) });

/** Steps for a single pad action; also what its availability/LED are computed from. */
type StepsOf = (ctx: ActionContext) => LiveFxStep[];

interface HeldPad {
  id: string;
  label: string;
  group: string;
  description: string;
  params: readonly ParamSpec[];
  colour: string;
  steps: StepsOf;
  padLabel: (ctx: ActionContext) => string;
  /** Title for the active-effects line. */
  title: (ctx: ActionContext) => string;
}

const keyOf = (id: string, ctx: ActionContext) => `${id}:${Object.keys(ctx.params).sort().map((k) => `${k}=${ctx.params[k]}`).join(",")}`;

function registerHeld(registry: PadActionRegistry, d: HeldPad): void {
  registry.register({
    id: d.id,
    label: d.label,
    group: "Live Performance FX",
    description: d.description,
    params: d.params,
    behaviour: "momentary",
    padLabel: d.padLabel,
    availability: (ctx) => liveFxFor(ctx.host).issue(d.steps(ctx)),
    feedback: (ctx): LedState => {
      const fx = liveFxFor(ctx.host);
      if (fx.isActive(keyOf(d.id, ctx))) return lit(d.colour);
      return fx.issue(d.steps(ctx)) ? dim(d.colour, 0.07) : dim(d.colour, 0.22);
    },
    press: (ctx) => void liveFxFor(ctx.host).press(keyOf(d.id, ctx), d.title(ctx), d.steps(ctx)),
    release: (ctx) => liveFxFor(ctx.host).release(keyOf(d.id, ctx)),
  });
}

export function registerLiveFxActions(registry: PadActionRegistry): void {
  // ───── target / mode ─────
  registry.register({
    id: "livefx.target",
    label: "Live FX target",
    group: "Live Performance FX",
    description: "Chooses what Live Performance FX pads act on: Live (the audible deck), Master (every playing deck) or one deck. Lit = selected.",
    params: [s("target", "Target", "choice", TARGET_VALUES, "live", { live: "Live (audible deck)", master: "Master (all playing)", a: "Deck A", b: "Deck B", c: "Deck C", d: "Deck D" })],
    behaviour: "press",
    padLabel: (ctx) => (ctx.params.target === "live" ? "Live" : ctx.params.target === "master" ? "Master" : `Deck ${String(ctx.params.target).toUpperCase()}`),
    availability: () => null,
    feedback: (ctx) => (targetId(liveFxFor(ctx.host).getTarget()) === ctx.params.target ? lit(LIVE_COLOURS.control) : dim(LIVE_COLOURS.control, 0.14)),
    press: (ctx) => liveFxFor(ctx.host).setTarget(targetOf(String(ctx.params.target))),
  });

  registry.register({
    id: "livefx.mode",
    label: "Live FX activation mode",
    group: "Live Performance FX",
    description: "Hold: an effect is on while the pad is held (the default, so nothing is left running by accident). Latch: press once to start, again to stop. Lit = selected.",
    params: [s("mode", "Mode", "choice", ["hold", "latch"], "hold", { hold: "Hold (momentary)", latch: "Latch (press on, press off)" })],
    behaviour: "press",
    padLabel: (ctx) => (ctx.params.mode === "latch" ? "Latch" : "Hold"),
    availability: () => null,
    feedback: (ctx) => (liveFxFor(ctx.host).getMode() === ctx.params.mode ? lit(LIVE_COLOURS.control) : dim(LIVE_COLOURS.control, 0.14)),
    press: (ctx) => liveFxFor(ctx.host).setMode(ctx.params.mode as LiveMode),
  });

  // ───── row 1: pitch ─────
  registerHeld(registry, {
    id: "livefx.pitch",
    label: "Pitch shift",
    group: "Live Performance FX",
    description: "Shifts the target deck's pitch by semitones without changing its tempo (the time-stretcher reads at the shifted ratio). Hold, or latch. With the Mixer button held the pad shifts the vocals only — you hear just the vocal stem, shifted (the other stems are silenced while it is held). Quality is that of the key-lock stretcher — best within ±7.",
    params: [s("semitones", "Semitones", "choice", PITCH_VALUES, 2, Object.fromEntries(PITCH_VALUES.map((n) => [String(n), signed(n)]))), s("vocals", "Vocals only", "choice", [0, 1], 0, { "0": "Whole deck", "1": "Vocals only (needs stems)" })],
    colour: LIVE_COLOURS.pitch,
    steps: (ctx) => {
      const pitch: LiveFxStep = { kind: "pitch", semitones: Number(ctx.params.semitones) };
      // Vocals only = hear just the vocal stem, shifted: the deck's drums, bass and instruments are held silent meanwhile.
      return Number(ctx.params.vocals) === 1 ? [{ kind: "stem", stem: 0, op: "isolate" }, pitch] : [pitch];
    },
    padLabel: (ctx) => `${Number(ctx.params.vocals) === 1 ? "V" : ""}${signed(Number(ctx.params.semitones))}`,
    title: (ctx) => `${Number(ctx.params.vocals) === 1 ? "Vocal pitch" : "Pitch"} ${signed(Number(ctx.params.semitones))}`,
  });

  // ───── row 2: beat rolls ─────
  registerHeld(registry, {
    id: "livefx.roll",
    label: "Beat roll",
    group: "Live Performance FX",
    description: "Repeats a slice of the beat while held; let go and the track carries on where it would have been. Move between pads for faster rolls.",
    params: [s("beats", "Roll length (beats)", "beats", ROLL_VALUES, 0.25)],
    colour: LIVE_COLOURS.roll,
    steps: (ctx) => [{ kind: "roll", beats: Number(ctx.params.beats) }],
    padLabel: (ctx) => beatsLabel(Number(ctx.params.beats)),
    title: (ctx) => `Roll ${beatsLabel(Number(ctx.params.beats))}`,
  });

  // ───── row 3: live effects ─────
  registerHeld(registry, {
    id: "livefx.effect",
    label: "Live effect",
    group: "Live Performance FX",
    description: "Switches one of the FX units' effects on for the target deck (no parameters to set mid-performance — the unit's current settings are used). Hold, or latch.",
    params: [s("effect", "Effect", "choice", LIVE_EFFECTS, "echo", LIVE_EFFECT_LABELS)],
    colour: LIVE_COLOURS.effect,
    steps: (ctx) => [{ kind: "effect", effect: String(ctx.params.effect) }],
    padLabel: (ctx) => LIVE_EFFECT_LABELS[String(ctx.params.effect)] ?? String(ctx.params.effect),
    title: (ctx) => LIVE_EFFECT_LABELS[String(ctx.params.effect)] ?? String(ctx.params.effect),
  });

  // ───── row 4: filters ─────
  registerHeld(registry, {
    id: "livefx.filter",
    label: "Filter step",
    group: "Live Performance FX",
    description: "Sets the target channel's filter: LP closes the sound towards the bass (LP 10% is a light touch, LP 75% heavy), HP thins it out. Slide across the row to sweep. Letting go (hold) opens the filter again.",
    params: [s("side", "Side", "choice", ["lp", "hp"], "lp", { lp: "Low-pass", hp: "High-pass" }), s("amount", "Depth", "choice", [0.1, 0.25, 0.5, 0.75, 0.9], 0.5)],
    colour: LIVE_COLOURS.filter,
    steps: (ctx) => [{ kind: "filter", side: ctx.params.side === "hp" ? "hp" : "lp", amount: Number(ctx.params.amount) }],
    padLabel: (ctx) => `${ctx.params.side === "hp" ? "HP" : "LP"} ${fmtPct(Number(ctx.params.amount))}`,
    title: (ctx) => `${ctx.params.side === "hp" ? "HP" : "LP"} ${fmtPct(Number(ctx.params.amount))}`,
  });

  // ───── row 5: build-ups ─────
  registry.register({
    id: "livefx.buildup",
    label: "Build-up",
    group: "Live Performance FX",
    description: "Runs an automated build-up over the set number of beats (Live FX length, default 8) on the target deck: Rise (pitch climbs), Sweep (high-pass closes in), Noise (white-noise riser), Spiral (sweep with phaser and echo), Roll Up (rolls get faster), Build (sweep + roll up), Echo Up (roll up with echo). Drop (or the Cancel button) ends it and puts everything back.",
    params: [s("kind", "Build-up", "choice", ["rise", "sweep", "noise", "spiral", "rollup", "build", "echoup", "drop"], "build", BUILDUP_LABELS)],
    behaviour: "press",
    padLabel: (ctx) => BUILDUP_LABELS[ctx.params.kind as BuildUp] ?? "",
    availability: (ctx) => (ctx.params.kind === "drop" ? null : liveFxFor(ctx.host).issue(["rise", "sweep", "noise", "spiral"].includes(String(ctx.params.kind)) ? [] : [{ kind: "roll", beats: 0.5 }])),
    feedback: (ctx) => {
      const fx = liveFxFor(ctx.host);
      if (fx.getSequence() === ctx.params.kind) return lit(LIVE_COLOURS.build, "pulse");
      if (ctx.params.kind === "drop") return fx.getSequence() || fx.activeLabels().length ? lit(SEMANTIC.warning) : dim(SEMANTIC.warning, 0.15);
      return dim(LIVE_COLOURS.build, fx.issue(["rise", "sweep", "noise", "spiral"].includes(String(ctx.params.kind)) ? [] : [{ kind: "roll", beats: 0.5 }]) ? 0.07 : 0.22);
    },
    press: (ctx) => void liveFxFor(ctx.host).startBuildUp(ctx.params.kind as BuildUp),
  });

  // ───── row 6: playback tricks ─────
  const PLAYBACK: Record<string, { label: string; steps: LiveFxStep[] }> = {
    stutter: { label: "Stutter", steps: [{ kind: "roll", beats: 0.0625 }] },
    freeze: { label: "Freeze", steps: [{ kind: "roll", beats: 0.03125 }] },
    glitch: { label: "Glitch", steps: [{ kind: "roll", beats: 0.125 }, { kind: "effect", effect: "bitcrusher" }] },
    reverse: { label: "Reverse", steps: [{ kind: "motion", motion: "reverse" }] },
    brake: { label: "Brake", steps: [{ kind: "motion", motion: "brake" }] },
    spin: { label: "Spin", steps: [{ kind: "motion", motion: "spin" }] },
    scratch: { label: "Scratch", steps: [{ kind: "motion", motion: "scratch" }] },
    tape: { label: "Tape", steps: [{ kind: "motion", motion: "tape" }] },
  };
  registerHeld(registry, {
    id: "livefx.playback",
    label: "Playback trick",
    group: "Live Performance FX",
    description: "Reverse (the record runs backwards), Brake (vinyl stop: slows to a halt in about 0.7 s, spins back up on release), Spin (a one-second backspin), Scratch (an automatic baby scratch in eighth notes), Tape (a slow tape-stop over about 2 s), Stutter (1/16 roll), Freeze (1/32 roll) and Glitch (1/8 roll with the crusher). The track carries on underneath, so letting go always lands where it would have been. Needs a playing deck.",
    params: [s("kind", "Trick", "choice", Object.keys(PLAYBACK), "stutter", Object.fromEntries(Object.entries(PLAYBACK).map(([k, v]) => [k, v.label])))],
    colour: LIVE_COLOURS.playback,
    steps: (ctx) => PLAYBACK[String(ctx.params.kind)]?.steps ?? [],
    padLabel: (ctx) => PLAYBACK[String(ctx.params.kind)]?.label ?? "",
    title: (ctx) => PLAYBACK[String(ctx.params.kind)]?.label ?? "",
  });

  // ───── row 7: stems ─────
  const STEM_PADS: Record<string, { label: string; steps: LiveFxStep[] }> = {
    vocal: { label: "Vocal", steps: [{ kind: "stem", stem: 0, op: "isolate" }] },
    drums: { label: "Drums", steps: [{ kind: "stem", stem: 1, op: "isolate" }] },
    bass: { label: "Bass", steps: [{ kind: "stem", stem: 2, op: "isolate" }] },
    other: { label: "Other", steps: [{ kind: "stem", stem: 3, op: "isolate" }] },
    vecho: { label: "V Echo", steps: [{ kind: "stem", stem: 0, op: "echo" }] },
    // Vocals alone, shifted up a fifth. (Pitch-shifting one stem inside a mix isn't possible; isolating it first is.)
    vpitch: { label: "V Pitch", steps: [{ kind: "stem", stem: 0, op: "isolate" }, { kind: "pitch", semitones: 7 }] },
    // The drums alone, rolling in eighths.
    droll: { label: "D Roll", steps: [{ kind: "stem", stem: 1, op: "isolate" }, { kind: "roll", beats: 0.125 }] },
    bcut: { label: "B Cut", steps: [{ kind: "stem", stem: 2, op: "cut" }] },
  };
  registerHeld(registry, {
    id: "livefx.stem",
    label: "Stem effect",
    group: "Live Performance FX",
    description: "Needs separated stems. Vocal/Drums/Bass/Other: hear only that stem while held. V Echo: echo on the vocal alone. V Pitch: the vocal alone, up a fifth. D Roll: the drums alone, rolling in eighths. B Cut: drop the bass while held.",
    params: [s("pad", "Stem pad", "choice", Object.keys(STEM_PADS), "vocal", Object.fromEntries(Object.entries(STEM_PADS).map(([k, v]) => [k, v.label])))],
    colour: LIVE_COLOURS.stem,
    steps: (ctx) => STEM_PADS[String(ctx.params.pad)]?.steps ?? [],
    padLabel: (ctx) => STEM_PADS[String(ctx.params.pad)]?.label ?? "",
    title: (ctx) => STEM_PADS[String(ctx.params.pad)]?.label ?? "",
  });

  // ───── row 8: combinations ─────
  registry.register({
    id: "livefx.combo",
    label: "Effect combination",
    group: "Live Performance FX",
    description: "Several effects at once — The Drop, Alien Invasion, Monster Voice, Underwater, Festival Build, Time Warp, Vocal Dream, Goodbye. Each combination is editable and kept as your preset (LiveFx.setCombo). Hold, or latch.",
    params: [s("slot", "Combination", "choice", Array.from({ length: COMBO_SLOTS }, (_, i) => i + 1), 1)],
    behaviour: "momentary",
    padLabel: (ctx) => ctxCombo(ctx).name,
    availability: (ctx) => liveFxFor(ctx.host).issue(ctxCombo(ctx).steps),
    feedback: (ctx) => {
      const fx = liveFxFor(ctx.host);
      if (fx.isActive(keyOf("livefx.combo", ctx))) return lit(LIVE_COLOURS.combo);
      return dim(LIVE_COLOURS.combo, fx.issue(ctxCombo(ctx).steps) ? 0.07 : 0.22);
    },
    press: (ctx) => void liveFxFor(ctx.host).press(keyOf("livefx.combo", ctx), ctxCombo(ctx).name, ctxCombo(ctx).steps),
    release: (ctx) => liveFxFor(ctx.host).release(keyOf("livefx.combo", ctx)),
  });

  // ───── side buttons ─────
  registry.register({
    id: "livefx.reset",
    label: "Live FX reset",
    group: "Live Performance FX",
    description: "Puts a part of Live Performance FX back to normal: Pitch (shift off), Roll (rolls off), FX (effects off), Filter (open), Cancel (stops a running build-up), Release (ends playback tricks), Stems (stem holds and cuts off) or Panic (all of it).",
    params: [s("what", "Reset", "choice", ["pitch", "roll", "fx", "filter", "cancel", "release", "stems", "panic"], "panic", { pitch: "Pitch 0", roll: "Roll off", fx: "FX off", filter: "Filter 0", cancel: "Cancel build-up", release: "Release playback FX", stems: "Stems 0", panic: "Panic (everything)" })],
    behaviour: "press",
    padLabel: (ctx) => ({ pitch: "Pitch 0", roll: "Roll Off", fx: "FX Off", filter: "Filter 0", cancel: "Cancel", release: "Release", stems: "Stems 0", panic: "Panic" })[String(ctx.params.what)] ?? "",
    availability: () => null,
    feedback: (ctx) => {
      const fx = liveFxFor(ctx.host);
      const any = fx.activeLabels().length > 0;
      const c = ctx.params.what === "panic" ? SEMANTIC.warning : LIVE_COLOURS.control;
      if (ctx.params.what === "cancel") return fx.getSequence() ? lit(LIVE_COLOURS.build) : dim(LIVE_COLOURS.build, 0.1);
      return any || fx.getSequence() ? lit(c) : dim(c, 0.1);
    },
    press: (ctx) => {
      const fx = liveFxFor(ctx.host);
      switch (ctx.params.what) {
        case "pitch": return fx.resetPitch();
        case "roll": return fx.resetRoll();
        case "fx": return fx.resetFx();
        case "filter": return fx.resetFilter();
        case "cancel": return fx.cancelSequence();
        case "release": return fx.stopWhere((e) => e.steps.some((st) => st.kind === "motion") || ["Stutter", "Freeze", "Glitch"].includes(e.label));
        case "stems": return fx.resetStems();
        default: return fx.panic();
      }
    },
  });

  registry.register({
    id: "livefx.unavailable",
    label: "Live FX (not available yet)",
    group: "Live Performance FX",
    description: "A pad kept on the grid for an effect the app doesn't have yet (so the layout stays put). Pressing it says what's missing.",
    params: [{ key: "feature", label: "Feature", kind: "text", default: "" }],
    behaviour: "press",
    padLabel: (ctx) => String(ctx.params.feature ?? ""),
    availability: (ctx) => `${ctx.params.feature || "This effect"} isn't available yet`,
    feedback: (ctx): LedState => (ctx.colour ? dim(ctx.colour, 0.05) : OFF),
    press: () => undefined,
  });
}

const ctxCombo = (ctx: ActionContext) => liveFxFor(ctx.host).combo(Math.max(0, Math.min(COMBO_SLOTS - 1, Number(ctx.params.slot) - 1)));
