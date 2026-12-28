/**
 * Pad actions for the VDJ Performance profile (WP4): visual launcher slots, TAKE, transition, looks, master intensity, layer toggles, blackout.
 * Pads only call the VisualControl service (an adapter over LayerStudio/VdjStudio), so triggers go through exactly the same code as the
 * on-screen Perform tab: composition safety guard, blackout and output authorisation are never bypassed. Nothing here touches physical
 * lasers or lighting, and no second MIDI connection is made.
 */
import { OFF, SEMANTIC, dim, lit, type ActionContext, type PadActionRegistry } from "./registry";
import type { LedState } from "./types";
import { TRANSITIONS, TRANSITION_LABELS, type TransitionKind } from "../../vdj/layers/transitions";

/** What the Launchpad needs from the visual system (kept structural so tests can fake it). */
export interface VisualControl {
  bankCount(): number;
  /** A launcher slot (0-based bank and index), or null when empty. */
  slot(bank: number, index: number): { id: string; name: string; color: string; mode: string } | null;
  slotState(id: string): "empty" | "available" | "prepared" | "active" | "unavailable";
  launch(id: string, phase: "down" | "up"): void;
  hasNext(): boolean;
  take(): void;
  clearNext(): void;
  transition(): { kind: TransitionKind; ms: number };
  setTransition(p: { kind?: TransitionKind; ms?: number }): void;
  look(): string;
  setLook(id: string): void;
  master(): number;
  setMaster(v: number): void;
  /** Visible state of the Nth layer (1-based, groups flattened), or null. */
  layer(n: number): { name: string; visible: boolean } | null;
  toggleLayer(n: number): void;
  blackout(): boolean;
  setBlackout(on: boolean): string | null;
  /** Release any launcher slot held by a pad (Hold mode) — called when the controller disconnects. */
  releaseHolds?(): void;
  on(event: "change", l: () => void): () => void;
}

export const VISUAL_LOOKS = ["none", "pop", "comic", "neon", "noir", "vintage", "warm", "cool"] as const;
export const MASTER_STEPS = [0, 15, 30, 45, 60, 75, 90, 100] as const;
const BLUE = "#3b82f6";
const V = (ctx: ActionContext) => ctx.host.visuals ?? null;
const num = (ctx: ActionContext, k: string, d: number) => { const n = Number(ctx.params[k]); return Number.isFinite(n) ? n : d; };
const kindOf = (ctx: ActionContext): TransitionKind => ((TRANSITIONS as readonly unknown[]).includes(ctx.params.kind) ? (ctx.params.kind as TransitionKind) : "fade");
const SLOT_CHOICES = Array.from({ length: 32 }, (_, i) => i + 1);
const BANK_CHOICES = [1, 2, 3, 4];
const LAYER_CHOICES = Array.from({ length: 8 }, (_, i) => i + 1);
const none = "VDJ visuals aren't available";

const STATE_LED = (c: string, st: string): LedState => st === "active" ? lit(c) : st === "prepared" ? lit(SEMANTIC.queued, "flash") : st === "unavailable" ? lit(SEMANTIC.warning, "pulse") : dim(c, 0.4);

export function registerVisualActions(registry: PadActionRegistry): void {
  registry.register({
    id: "visual.slot", label: "VDJ launcher slot", group: "VDJ Visuals",
    description: "Triggers a slot of the VDJ clip/scene launcher (same grid as the Perform tab). The slot's own trigger mode decides: Prepare / Take / Toggle / One-shot / Loop / Hold. Prepared scenes never change the audience until TAKE.",
    params: [{ key: "bank", label: "Bank", kind: "choice", choices: BANK_CHOICES, default: 1 }, { key: "slot", label: "Slot", kind: "choice", choices: SLOT_CHOICES, default: 1 }],
    behaviour: "momentary",
    padLabel: (ctx) => { const v = V(ctx); const s = v?.slot(num(ctx, "bank", 1) - 1, num(ctx, "slot", 1) - 1); return s ? s.name.slice(0, 8) : `V${num(ctx, "slot", 1)}`; },
    availability: (ctx) => { const v = V(ctx); if (!v) return none; const s = v.slot(num(ctx, "bank", 1) - 1, num(ctx, "slot", 1) - 1); return s ? (v.slotState(s.id) === "unavailable" ? "Its media or scene is unavailable" : null) : "Empty slot — assign it in the Perform tab"; },
    feedback: (ctx) => { const v = V(ctx); if (!v) return OFF; const s = v.slot(num(ctx, "bank", 1) - 1, num(ctx, "slot", 1) - 1); return s ? STATE_LED(s.color, v.slotState(s.id)) : lit(SEMANTIC.empty); },
    press: (ctx) => { const v = V(ctx), s = v?.slot(num(ctx, "bank", 1) - 1, num(ctx, "slot", 1) - 1); if (v && s) v.launch(s.id, "down"); },
    release: (ctx) => { const v = V(ctx), s = v?.slot(num(ctx, "bank", 1) - 1, num(ctx, "slot", 1) - 1); if (v && s) v.launch(s.id, "up"); },
  });

  registry.register({
    id: "visual.take", label: "VDJ TAKE", group: "VDJ Visuals", description: "Puts the prepared scene or clip on air using the selected transition. Does nothing when nothing is prepared.",
    params: [], behaviour: "press", padLabel: () => "TAKE",
    availability: (ctx) => (!V(ctx) ? none : V(ctx)!.hasNext() ? null : "Nothing is prepared"),
    feedback: (ctx) => (V(ctx)?.hasNext() ? lit(SEMANTIC.warning, "pulse") : dim(SEMANTIC.warning, 0.2)),
    press: (ctx) => V(ctx)?.take(),
  });
  registry.register({
    id: "visual.clear", label: "VDJ clear prepared", group: "VDJ Visuals", description: "Discards the prepared scene without changing the audience output.",
    params: [], behaviour: "press", padLabel: () => "CLR",
    availability: (ctx) => (!V(ctx) ? none : V(ctx)!.hasNext() ? null : "Nothing is prepared"),
    feedback: (ctx) => (V(ctx)?.hasNext() ? lit(SEMANTIC.queued) : dim(SEMANTIC.queued, 0.15)),
    press: (ctx) => V(ctx)?.clearNext(),
  });
  registry.register({
    id: "visual.transition", label: "VDJ transition", group: "VDJ Visuals", description: "Sets the TAKE transition: Cut, Fade (via black), Dissolve, Wipe, Slide or Zoom. Anything the safety guard dislikes falls back to fade-through-black.",
    params: [{ key: "kind", label: "Transition", kind: "choice", choices: TRANSITIONS, labels: TRANSITION_LABELS, default: "fade" }], behaviour: "press",
    padLabel: (ctx) => String(ctx.params.kind ?? "fade").slice(0, 6).toUpperCase(),
    availability: (ctx) => (V(ctx) ? null : none),
    feedback: (ctx) => (V(ctx)?.transition().kind === kindOf(ctx) ? lit(BLUE) : dim(BLUE, 0.25)),
    press: (ctx) => V(ctx)?.setTransition({ kind: kindOf(ctx) }),
  });
  registry.register({
    id: "visual.transition.time", label: "VDJ transition time", group: "VDJ Visuals", description: "Sets the fade duration.",
    params: [{ key: "ms", label: "Milliseconds", kind: "choice", choices: [200, 400, 800, 1500, 3000], default: 800 }], behaviour: "press",
    padLabel: (ctx) => `${num(ctx, "ms", 800)}ms`,
    availability: (ctx) => (V(ctx) ? null : none),
    feedback: (ctx) => (V(ctx)?.transition().ms === num(ctx, "ms", 800) ? lit(BLUE) : dim(BLUE, 0.25)),
    press: (ctx) => V(ctx)?.setTransition({ ms: num(ctx, "ms", 800) }),
  });
  registry.register({
    id: "visual.look", label: "VDJ look", group: "VDJ Visuals", description: "Applies a colour look over the whole picture (Pop, Comic, Neon, Noir …). Press the lit pad again to remove it.",
    params: [{ key: "look", label: "Look", kind: "choice", choices: VISUAL_LOOKS, default: "pop" }], behaviour: "press",
    padLabel: (ctx) => String(ctx.params.look ?? "pop").slice(0, 6),
    availability: (ctx) => (V(ctx) ? null : none),
    feedback: (ctx) => { const on = V(ctx)?.look() === String(ctx.params.look); return on ? lit(ctx.colour ?? "#ff40c0") : dim(ctx.colour ?? "#ff40c0", 0.3); },
    press: (ctx) => { const v = V(ctx); if (!v) return; const l = String(ctx.params.look ?? "none"); v.setLook(v.look() === l ? "none" : l); },
  });
  registry.register({
    id: "visual.master", label: "VDJ master intensity", group: "VDJ Visuals", description: "Sets master visual intensity (it only dims the picture; 100% is the unmodified composition).",
    params: [{ key: "level", label: "Level %", kind: "choice", choices: MASTER_STEPS, default: 100 }], behaviour: "press",
    padLabel: (ctx) => `${num(ctx, "level", 100)}%`,
    availability: (ctx) => (V(ctx) ? null : none),
    feedback: (ctx) => { const m = Math.round((V(ctx)?.master() ?? 1) * 100); const l = num(ctx, "level", 100); return m >= l && l > 0 ? lit("#ffe070") : l === 0 && m === 0 ? lit("#ffe070") : dim("#ffe070", 0.2); },
    press: (ctx) => V(ctx)?.setMaster(num(ctx, "level", 100) / 100),
  });
  registry.register({
    id: "visual.layer", label: "VDJ layer toggle", group: "VDJ Visuals", description: "Shows / hides the Nth layer of the program composition (1 = bottom).",
    params: [{ key: "layer", label: "Layer", kind: "choice", choices: LAYER_CHOICES, default: 1 }], behaviour: "press",
    padLabel: (ctx) => V(ctx)?.layer(num(ctx, "layer", 1))?.name.slice(0, 7) ?? `L${num(ctx, "layer", 1)}`,
    availability: (ctx) => (!V(ctx) ? none : V(ctx)!.layer(num(ctx, "layer", 1)) ? null : "No such layer in the program"),
    feedback: (ctx) => { const l = V(ctx)?.layer(num(ctx, "layer", 1)); return !l ? lit(SEMANTIC.empty) : l.visible ? lit(ctx.colour ?? "#40e0a0") : dim(ctx.colour ?? "#40e0a0", 0.2); },
    press: (ctx) => V(ctx)?.toggleLayer(num(ctx, "layer", 1)),
  });
  registry.register({
    id: "visual.blackout", label: "VDJ blackout", group: "VDJ Visuals",
    description: "Press to black out the VDJ picture at once (overrides layers, videos, transitions and launcher triggers). Press again to restore — restore is refused while the visual configuration is restricted. Visual only: audio is not affected.",
    params: [], behaviour: "press", padLabel: () => "BLACK",
    availability: (ctx) => (V(ctx) ? null : none),
    feedback: (ctx) => (V(ctx)?.blackout() ? lit(SEMANTIC.warning, "pulse") : dim(SEMANTIC.warning, 0.4)),
    press: (ctx) => { const v = V(ctx); if (!v) return; v.setBlackout(!v.blackout()); },
  });
}
