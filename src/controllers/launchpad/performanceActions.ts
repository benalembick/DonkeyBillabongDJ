/**
 * Studio integration adapter, Phase 2A: beat jump, beat rolls, slip, performance exit and deck effects.
 *
 * Every action dispatches the engine's own catalogue actions (deckN.beatjump.forward.4,
 * deckN.beatloop.roll.0.5, deckN.slip, deckN.fx.echo…), so the DDJ-SB, keyboard shortcuts, the screen and
 * future MIDI Learn get exactly the same behaviour — this file only adds pad parameters, availability and LEDs.
 */
import { BEATJUMP_SIZES, BEATLOOP_SIZES, DECK_FX_TYPES, FX_LABELS } from "../../core/actions";
import { OFF, SEMANTIC, deckLetterOf, deckParam, deckUnavailable, dim, lit, type ActionContext, type PadActionRegistry, type ParamSpec } from "./registry";
import { beatsLabel } from "./djActions";
import type { LedState } from "./types";

const deckSpec: ParamSpec = { key: "deck", label: "Deck", kind: "deck", default: 0 };

/** Signed jump sizes: −32 … −1, +1 … +32 beats. */
export const PAD_JUMPS: readonly number[] = [...[...BEATJUMP_SIZES].reverse().map((n) => -n), ...BEATJUMP_SIZES];
const jumpSpec: ParamSpec = { key: "beats", label: "Jump (beats)", kind: "choice", choices: PAD_JUMPS, labels: Object.fromEntries(PAD_JUMPS.map((n) => [String(n), `${n > 0 ? "+" : "−"}${Math.abs(n)}`])), default: 4 };

/** Beat roll lengths a pad can hold: the engine's roll sizes. */
export const PAD_ROLL_BEATS: readonly number[] = BEATLOOP_SIZES.map(Number);
const rollSpec: ParamSpec = { key: "beats", label: "Roll length (beats)", kind: "beats", choices: PAD_ROLL_BEATS, default: 1 };

export type PadEffect = (typeof DECK_FX_TYPES)[number];
const effectSpec: ParamSpec = { key: "effect", label: "Effect", kind: "choice", choices: DECK_FX_TYPES, labels: FX_LABELS, default: "echo" };
const modeSpec: ParamSpec = { key: "mode", label: "Trigger", kind: "choice", choices: ["hold", "latch"], labels: { hold: "Hold (on while pressed)", latch: "Latch (press on, press off)" }, default: "hold" };

/** Pad colour per effect (state still decides brightness). */
export const EFFECT_COLOURS: Record<PadEffect, string> = {
  echo: "#00c8ff",
  delay: "#0090ff",
  reverb: "#5060ff",
  flanger: "#b050ff",
  phaser: "#ff50d0",
  filter: "#ffd000",
  bitcrusher: "#ff3020",
  distortion: "#ff7000",
  gate: "#ff9a00",
  roll: "#30e060",
  robot: "#c0c0ff",
};

const deckColour = (ctx: ActionContext) => ctx.colours.decks[deckParam(ctx)] ?? "#ffffff";
const view = (ctx: ActionContext) => ctx.host.deck(deckParam(ctx));
const bus = (ctx: ActionContext, suffix: string) => `deck${deckParam(ctx) + 1}.${suffix}`;

/** Deck must be usable and have a BPM; also not owned by Auto DJ right now. */
function timedUnavailable(ctx: ActionContext): string | null {
  const why = deckUnavailable(ctx);
  if (why) return why;
  const d = view(ctx)!;
  if (!d.hasBpm) return `Deck ${deckLetterOf(deckParam(ctx))}: no BPM yet — needs a beat grid`;
  return d.blocked;
}

/** Blocked by Auto DJ: dim red. Unavailable: off. */
function stateless(ctx: ActionContext, available: LedState): LedState {
  if (deckUnavailable(ctx) || !view(ctx)?.hasBpm) return OFF;
  if (view(ctx)?.blocked) return dim(SEMANTIC.warning, 0.2);
  return available;
}

export function registerPerformanceActions(registry: PadActionRegistry): void {
  registry.register({
    id: "deck.beatjump",
    label: "Beat jump",
    group: "Deck performance",
    description: "Jumps a whole number of beats on the beat grid, keeping the beat phase. With an active loop, the loop moves too. Amber = the grid is estimated or unreliable (fix it in the Beat grid editor).",
    params: [deckSpec, jumpSpec],
    behaviour: "momentary",
    padLabel: (ctx) => `${deckLetterOf(deckParam(ctx))} ${Number(ctx.params.beats) > 0 ? "+" : "−"}${Math.abs(Number(ctx.params.beats))}`,
    availability: (ctx) => (PAD_JUMPS.includes(Number(ctx.params.beats)) ? timedUnavailable(ctx) : `${ctx.params.beats}-beat jumps aren't supported`),
    feedback: (ctx) => {
      const forward = Number(ctx.params.beats) > 0;
      const colour = view(ctx)?.gridReliable ? deckColour(ctx) : SEMANTIC.queued;
      return stateless(ctx, dim(colour, forward ? 0.3 : 0.14));
    },
    press: (ctx) => void ctx.host.dispatch(jumpAction(ctx), 1),
    // The release only matters with SLIP + "slip beat jumps" (the engine returns to the shadow).
    release: (ctx) => void ctx.host.dispatch(jumpAction(ctx), 0),
  });

  registry.register({
    id: "deck.roll",
    label: "Beat roll",
    group: "Deck performance",
    description: "Hold to roll (loop) this length; let go and the track carries on from where it would have been. Holding several plays the newest.",
    params: [deckSpec, rollSpec],
    behaviour: "momentary",
    padLabel: (ctx) => `${deckLetterOf(deckParam(ctx))} R${beatsLabel(Number(ctx.params.beats))}`,
    availability: (ctx) => (PAD_ROLL_BEATS.includes(Number(ctx.params.beats)) ? timedUnavailable(ctx) : `${ctx.params.beats}-beat rolls aren't supported`),
    feedback: (ctx) => {
      if (view(ctx)?.roll === Number(ctx.params.beats)) return lit(SEMANTIC.playing);
      return stateless(ctx, dim(deckColour(ctx), 0.22));
    },
    press: (ctx) => void ctx.host.dispatch(rollAction(ctx), 1),
    release: (ctx) => void ctx.host.dispatch(rollAction(ctx), 0),
  });

  registry.register({
    id: "deck.slip",
    label: "Slip mode",
    group: "Deck performance",
    description: "SLIP on/off. With SLIP on, loops, hot cue jumps and scratches are temporary: the track returns to where it would have been. Lit = on; pulsing green = slipping now.",
    params: [deckSpec],
    behaviour: "press",
    padLabel: (ctx) => `${deckLetterOf(deckParam(ctx))} SLIP`,
    availability: (ctx) => deckUnavailable(ctx, false),
    feedback: (ctx) => {
      if (deckUnavailable(ctx, false)) return OFF;
      const d = view(ctx);
      if (d?.slipping) return lit(SEMANTIC.playing, "pulse");
      return d?.slip ? lit(deckColour(ctx)) : dim(deckColour(ctx), 0.14);
    },
    press: (ctx) => void ctx.host.dispatch(bus(ctx, "slip"), 1),
  });

  registry.register({
    id: "deck.performance.exit",
    label: "Exit roll / slip / loop",
    group: "Deck performance",
    description: "Ends whatever is temporary on the deck: a beat roll, a slip (returning to where the track would be) and an active loop.",
    params: [deckSpec],
    behaviour: "press",
    padLabel: (ctx) => `${deckLetterOf(deckParam(ctx))} EXIT`,
    availability: (ctx) => deckUnavailable(ctx),
    feedback: (ctx) => {
      if (deckUnavailable(ctx)) return OFF;
      const d = view(ctx)!;
      return d.roll !== null || d.slipping || d.loop?.active ? lit(SEMANTIC.warning) : dim(SEMANTIC.warning, 0.12);
    },
    press: (ctx) => void ctx.host.dispatch(bus(ctx, "performance.exit"), 1),
  });

  registry.register({
    id: "deck.fx",
    label: "Deck effect",
    group: "Deck performance",
    description: "Switches an effect on for this deck using the FX units (no separate effects engine). Uses a slot that already holds the effect, otherwise borrows one and puts it back afterwards. Hold, or latch on/off.",
    params: [deckSpec, effectSpec, modeSpec],
    behaviour: "momentary",
    padLabel: (ctx) => `${deckLetterOf(deckParam(ctx))} ${FX_LABELS[ctx.params.effect as PadEffect] ?? ctx.params.effect}${ctx.params.mode === "latch" ? " ⇆" : ""}`,
    availability: (ctx) => {
      if (!DECK_FX_TYPES.includes(ctx.params.effect as PadEffect)) return `"${ctx.params.effect}" isn't an effect the FX units provide`;
      const why = deckUnavailable(ctx, false);
      return why ?? view(ctx)?.blocked ?? null;
    },
    feedback: (ctx) => {
      if (deckUnavailable(ctx, false)) return OFF;
      const colour = EFFECT_COLOURS[ctx.params.effect as PadEffect] ?? "#ffffff";
      if (ctx.host.feedback(bus(ctx, `fx.${ctx.params.effect}`)) > 0.5) return lit(colour);
      return view(ctx)?.blocked ? dim(SEMANTIC.warning, 0.2) : dim(colour, 0.16);
    },
    press: (ctx) => void ctx.host.dispatch(fxAction(ctx), 1),
    release: (ctx) => {
      if (ctx.params.mode !== "latch") ctx.host.dispatch(fxAction(ctx), 0);
    },
  });

  registry.register({
    id: "deck.fx.off",
    label: "Deck effects off",
    group: "Deck performance",
    description: "Switches every effect on this deck's FX units off (borrowed slots are put back).",
    params: [deckSpec],
    behaviour: "press",
    padLabel: (ctx) => `${deckLetterOf(deckParam(ctx))} FX OFF`,
    availability: (ctx) => deckUnavailable(ctx, false),
    feedback: (ctx) => {
      if (deckUnavailable(ctx, false)) return OFF;
      const any = DECK_FX_TYPES.some((t) => ctx.host.feedback(bus(ctx, `fx.${t}`)) > 0.5);
      return any ? lit("#ffffff") : dim("#ffffff", 0.1);
    },
    press: (ctx) => void ctx.host.dispatch(bus(ctx, "fx.off"), 1),
  });
}

function jumpAction(ctx: ActionContext): string {
  const n = Number(ctx.params.beats);
  return bus(ctx, `beatjump.${n > 0 ? "forward" : "back"}.${Math.abs(n)}`);
}

function rollAction(ctx: ActionContext): string {
  const key = BEATLOOP_SIZES.find((s) => Number(s) === Number(ctx.params.beats)) ?? String(ctx.params.beats);
  return bus(ctx, `beatloop.roll.${key}`);
}

function fxAction(ctx: ActionContext): string {
  return bus(ctx, `fx.${ctx.params.effect}${ctx.params.mode === "latch" ? ".toggle" : ""}`);
}
