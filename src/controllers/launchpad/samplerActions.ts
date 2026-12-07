/**
 * Studio integration adapter: Production Studio → Sampler.
 *
 * Pads reach the Sampler through the command bus (`sampler.pad<N>.play`, fixed slots 1–64 = A1–D16),
 * which calls the Sampler's own padDown/padUp — so one-shot / gate / toggle / loop modes, choke groups,
 * mute/solo, pattern recording and pad volume all behave exactly as on screen.
 */
import { OFF, SEMANTIC, dim, lit, type ActionContext, type PadActionRegistry, type ParamSpec } from "./registry";
import type { LedState } from "./types";

const padSpec: ParamSpec = { key: "pad", label: "Sampler slot", kind: "samplerPad", default: 1 };

/** Slot number 1–64 → Sampler label A1–D16. */
export function samplerSlotLabel(n: number): string {
  const i = n - 1;
  return `${"ABCD"[Math.floor(i / 16)] ?? "?"}${(i % 16) + 1}`;
}

const slotOf = (ctx: ActionContext) => ctx.host.samplerSlots()[Number(ctx.params.pad) - 1] ?? null;

/** Empty → faint, loaded → row colour, playing → green (pulsing while looping), queued → amber flash, silenced → dim red. */
export function samplerSlotLed(ctx: ActionContext): LedState {
  const s = slotOf(ctx);
  if (!s) return OFF;
  if (!s.loaded) return lit(SEMANTIC.empty);
  if (s.queued) return lit(SEMANTIC.queued, "flash");
  if (s.playing) return lit(SEMANTIC.playing, s.mode === "loop" || s.mode === "toggle" ? "pulse" : "static");
  if (s.silenced) return dim(SEMANTIC.warning, 0.3);
  return lit(ctx.colour ?? "#c8c8c8");
}

export function registerSamplerActions(registry: PadActionRegistry): void {
  registry.register({
    id: "sampler.pad",
    label: "Sampler pad",
    group: "Sampler",
    description: "Plays a Sampler slot with its own mode (one-shot, gate, toggle, loop) and choke group.",
    params: [padSpec],
    behaviour: "momentary",
    padLabel: (ctx) => {
      const s = slotOf(ctx);
      return s?.name ? s.name : samplerSlotLabel(Number(ctx.params.pad));
    },
    availability: (ctx) => {
      const s = slotOf(ctx);
      if (!s) return "No such Sampler slot";
      if (!s.loaded) return `Slot ${s.label} is empty — load a sample in Production Studio → Sampler`;
      if (s.silenced) return `Slot ${s.label} is muted or outside the solo set`;
      return null;
    },
    feedback: samplerSlotLed,
    press: (ctx) => void ctx.host.dispatch(`sampler.pad${ctx.params.pad}.play`, 1),
    release: (ctx) => void ctx.host.dispatch(`sampler.pad${ctx.params.pad}.play`, 0),
  });

  registry.register({
    id: "sampler.pad.stop",
    label: "Stop Sampler pad",
    group: "Sampler",
    description: "Stops one Sampler slot (with its release).",
    params: [padSpec],
    behaviour: "press",
    padLabel: (ctx) => `■ ${samplerSlotLabel(Number(ctx.params.pad))}`,
    availability: (ctx) => (slotOf(ctx)?.playing ? null : "Not playing"),
    feedback: (ctx) => (slotOf(ctx)?.playing ? lit(SEMANTIC.warning) : OFF),
    press: (ctx) => void ctx.host.dispatch(`sampler.pad${ctx.params.pad}.stop`, 1),
  });

  registry.register({
    id: "sampler.stopall",
    label: "Stop all Sampler pads",
    group: "Sampler",
    description: "Stops every playing Sampler pad.",
    params: [],
    behaviour: "press",
    padLabel: () => "STOP ALL",
    availability: () => null,
    feedback: (ctx) => (ctx.host.samplerSlots().some((s) => s.playing) ? lit(SEMANTIC.warning) : dim(SEMANTIC.warning, 0.15)),
    press: (ctx) => void ctx.host.dispatch("sampler.stopall", 1),
  });
}
