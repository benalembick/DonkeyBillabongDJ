/**
 * Pad actions for live laser performance (LS6): effect slots (hold / latch), blackout, stop all, record and quantise.
 * These are REQUESTS to the performance service (src/laser/performance.ts). No pad action arms lighting output or enables the
 * "send to lasers" switch — that stays an on-screen decision — so a pad can always drive the virtual path and reaches the real
 * lasers only while the operator has already turned physical output on. Controller reconnects and profile switches never change it.
 */
import { OFF, SEMANTIC, dim, lit, type ActionContext, type PadActionRegistry } from "./registry";
import type { LedState } from "./types";
import { SLOT_COUNT } from "../../laser/performance";

const GREEN = "#40ff70";
const CYAN = "#20c8ff";
const slotNum = (ctx: ActionContext) => Number(ctx.params.slot) - 1;
const mode = (ctx: ActionContext) => (ctx.params.mode === "latch" ? "latch" : "hold");
const SLOTS = Array.from({ length: SLOT_COUNT }, (_, i) => i + 1);

export function registerLaserActions(registry: PadActionRegistry): void {
  const L = (ctx: ActionContext) => ctx.host.laser ?? null;

  registry.register({
    id: "laser.slot", label: "Laser effect slot", group: "Laser",
    description: "Triggers the effect assigned to a Laser Studio performance slot. Hold = active while held; Latch = press to toggle. Requests only — output to the real lasers needs the on-screen 'Perform live to lasers' switch.",
    params: [{ key: "slot", label: "Slot", kind: "choice", choices: SLOTS, default: 1 }, { key: "mode", label: "Mode", kind: "choice", choices: ["hold", "latch"], labels: { hold: "Hold", latch: "Latch" }, default: "hold" }],
    behaviour: "momentary",
    padLabel: (ctx) => `L${ctx.params.slot}`,
    availability: (ctx) => (!L(ctx) ? "Laser Studio isn't available" : L(ctx)!.slotEffect(slotNum(ctx)) ? null : `Slot ${ctx.params.slot} has no effect — assign one in Laser Studio → Perform`),
    feedback: (ctx): LedState => {
      const p = L(ctx); if (!p) return OFF;
      const st = p.status();
      if (!st.slots[slotNum(ctx)]) return OFF;
      if (st.pending.includes(slotNum(ctx))) return lit(SEMANTIC.queued, "flash");
      if (st.active.includes(slotNum(ctx))) return lit(GREEN, mode(ctx) === "latch" ? "pulse" : "static");
      return dim(ctx.colour ?? CYAN, 0.35);
    },
    press: (ctx) => void L(ctx)?.trigger(slotNum(ctx), mode(ctx)),
    release: (ctx) => { if (mode(ctx) === "hold") L(ctx)?.release(slotNum(ctx)); },
  });

  registry.register({
    id: "laser.blackout", label: "Laser blackout", group: "Laser",
    description: "Darkens the performance output. Hold = while held; Latch = toggle. Not a safety function.",
    params: [{ key: "mode", label: "Mode", kind: "choice", choices: ["hold", "latch"], labels: { hold: "Hold", latch: "Latch" }, default: "hold" }],
    behaviour: "momentary",
    padLabel: () => "L BLACK",
    availability: (ctx) => (L(ctx) ? null : "Laser Studio isn't available"),
    feedback: (ctx) => (L(ctx)?.status().blackout ? lit(SEMANTIC.warning) : dim(SEMANTIC.warning, 0.3)),
    press: (ctx) => { const p = L(ctx); if (!p) return; if (mode(ctx) === "latch") p.toggleBlackout(); else p.blackout(true); },
    release: (ctx) => { if (mode(ctx) === "hold") L(ctx)?.blackout(false); },
  });

  registry.register({
    id: "laser.stop", label: "Laser stop all", group: "Laser",
    description: "Clears every active laser trigger and blackout; the timeline (if any) takes over again.",
    params: [], behaviour: "press",
    padLabel: () => "L STOP",
    availability: (ctx) => (L(ctx) ? null : "Laser Studio isn't available"),
    feedback: (ctx) => (L(ctx)?.status().overriding ? lit(SEMANTIC.warning) : dim(SEMANTIC.warning, 0.15)),
    press: (ctx) => void L(ctx)?.stopAll(),
  });

  registry.register({
    id: "laser.record", label: "Laser record", group: "Laser",
    description: "Starts / stops recording the laser performance. Save the result as an editable show in Laser Studio → Perform.",
    params: [], behaviour: "press",
    padLabel: () => "L REC",
    availability: (ctx) => (L(ctx) ? null : "Laser Studio isn't available"),
    feedback: (ctx) => (L(ctx)?.recording ? lit("#ff2040", "pulse") : dim("#ff2040", 0.2)),
    press: (ctx) => { const p = L(ctx); if (!p) return; if (p.recording) p.stopRecording(); else p.startRecording(); },
  });

  registry.register({
    id: "laser.quantise", label: "Laser quantise", group: "Laser",
    description: "Cycles trigger quantise: off → next beat → next bar (needs a master deck with a beat grid; otherwise triggers start at once).",
    params: [], behaviour: "press",
    padLabel: (ctx) => `Q ${L(ctx)?.status().quantise ?? "off"}`,
    availability: (ctx) => (L(ctx) ? null : "Laser Studio isn't available"),
    feedback: (ctx) => { const q = L(ctx)?.status().quantise ?? "off"; return q === "off" ? dim(CYAN, 0.2) : lit(CYAN, q === "bar" ? "pulse" : "static"); },
    press: (ctx) => { const p = L(ctx); if (!p) return; const q = p.status().quantise; p.setQuantise(q === "off" ? "beat" : q === "beat" ? "bar" : "off"); },
  });
}
