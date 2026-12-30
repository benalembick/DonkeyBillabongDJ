/**
 * Pad actions for the Unified Show Control profile: combined scenes (take / prepare), shared palettes, combined
 * intensity, lighting effect and movement presets, hold / resume automation, direction, blackout. Pads only call the
 * UnifiedPadControl service (an adapter over UnifiedControl), so every safety rule of the app applies unchanged:
 * blackout always wins, movement runs only on calibrated heads, output is never armed and lasers are never touched.
 */
import { OFF, SEMANTIC, dim, lit, type ActionContext, type PadActionRegistry } from "./registry";

export interface UnifiedPadControl {
  scene(n: number): { id: string; name: string; energy: number | null; favourite: boolean } | null;
  sceneState(id: string): "available" | "prepared" | "active" | "unusable";
  take(id: string): void;
  prepare(id: string): void;
  /** Take the combined scene most recently prepared from a pad (coordinated). */
  takePrepared(): void;
  hasPrepared(): boolean;
  clearPrepared(): void;
  palette(n: number): { id: string; name: string; colours: string[] } | null;
  paletteActive(id: string): boolean;
  usePalette(id: string): void;
  /** Visual master and lighting master together, 0..1. */
  level(): number;
  setLevel(v: number): void;
  preset(slot: number): { id: string; name: string; movement: boolean; running: boolean } | null;
  runPreset(slot: number): string | null;
  direction(): "off" | "visual-to-lighting" | "lighting-to-visual";
  setDirection(d: "off" | "visual-to-lighting" | "lighting-to-visual"): void;
  automation(): { mode: "off" | "suggest" | "assisted" | "automatic"; held: boolean };
  setAutomation(m: "off" | "suggest" | "assisted" | "automatic"): void;
  holdAutomation(): void;
  resumeAutomation(): void;
  rulesOn(): boolean;
  setRulesOn(on: boolean): void;
  blackout(): boolean;
  blackoutAll(): void;
  restoreAll(): { ok: boolean; reason: string | null };
  armed(): boolean;
  on(event: "change", l: () => void): () => void;
}

const U = (ctx: ActionContext) => ctx.host.unified ?? null;
const none = "Unified Show Control isn't available";
const n = (ctx: ActionContext, k: string, d: number) => { const v = Number(ctx.params[k]); return Number.isFinite(v) ? v : d; };
const SLOTS = Array.from({ length: 32 }, (_, i) => i + 1);
const PRESET_SLOTS = Array.from({ length: 64 }, (_, i) => i + 1);
const LEVELS = [0, 15, 30, 45, 60, 75, 90, 100] as const;
const TEAL = "#14b8a6";

export function registerUnifiedActions(registry: PadActionRegistry): void {
  const sceneAction = (id: "unified.scene.take" | "unified.scene.prepare", label: string, mode: "take" | "prepare") => registry.register({
    id, label, group: "Unified Show", behaviour: "press",
    description: mode === "take" ? "Takes a combined scene: the lighting launches slightly before the picture (your measured lighting latency) so both land together. Blackout is never released." : "Prepares a combined scene: the visual goes to Next only; lighting and colour sync change when you TAKE it.",
    params: [{ key: "slot", label: "Scene slot", kind: "choice", choices: SLOTS, default: 1 }],
    padLabel: (ctx) => (U(ctx)?.scene(n(ctx, "slot", 1))?.name ?? `S${n(ctx, "slot", 1)}`).slice(0, 8),
    availability: (ctx) => { const u = U(ctx); if (!u) return none; const s = u.scene(n(ctx, "slot", 1)); return !s ? "No combined scene in that slot" : u.sceneState(s.id) === "unusable" ? "Its visual scene no longer exists" : null; },
    feedback: (ctx) => { const u = U(ctx); if (!u) return OFF; const s = u.scene(n(ctx, "slot", 1)); if (!s) return OFF; const st = u.sceneState(s.id); const base = mode === "take" ? TEAL : "#60a5fa"; return st === "active" ? lit(base) : st === "prepared" ? lit(SEMANTIC.queued, "flash") : st === "unusable" ? lit(SEMANTIC.warning, "pulse") : dim(base, 0.4); },
    press: (ctx) => { const u = U(ctx); const s = u?.scene(n(ctx, "slot", 1)); if (u && s) (mode === "take" ? u.take : u.prepare).call(u, s.id); },
  });
  sceneAction("unified.scene.take", "Unified: take combined scene", "take");
  sceneAction("unified.scene.prepare", "Unified: prepare combined scene", "prepare");

  registry.register({
    id: "unified.takePrepared", label: "Unified: TAKE prepared", group: "Unified Show", behaviour: "press", params: [], padLabel: () => "TAKE",
    description: "Takes the combined scene you prepared (or the prepared visual) with the lighting leading by your measured latency.",
    availability: (ctx) => (!U(ctx) ? none : U(ctx)!.hasPrepared() ? null : "Nothing is prepared"),
    feedback: (ctx) => (U(ctx)?.hasPrepared() ? lit(SEMANTIC.warning, "pulse") : dim(SEMANTIC.warning, 0.2)),
    press: (ctx) => U(ctx)?.takePrepared(),
  });
  registry.register({
    id: "unified.clear", label: "Unified: clear prepared", group: "Unified Show", behaviour: "press", params: [], padLabel: () => "CLR", description: "Discards the prepared scene without changing the audience or the lights.",
    availability: (ctx) => (!U(ctx) ? none : U(ctx)!.hasPrepared() ? null : "Nothing is prepared"), feedback: (ctx) => (U(ctx)?.hasPrepared() ? lit(SEMANTIC.queued) : dim(SEMANTIC.queued, 0.15)), press: (ctx) => U(ctx)?.clearPrepared(),
  });
  registry.register({
    id: "unified.palette", label: "Unified: shared palette", group: "Unified Show", behaviour: "press", description: "Uses a shared palette for colour sync (lights) and the linked visual layers.",
    params: [{ key: "slot", label: "Palette", kind: "choice", choices: SLOTS, default: 1 }],
    padLabel: (ctx) => (U(ctx)?.palette(n(ctx, "slot", 1))?.name ?? `P${n(ctx, "slot", 1)}`).slice(0, 8),
    availability: (ctx) => (!U(ctx) ? none : U(ctx)!.palette(n(ctx, "slot", 1)) ? null : "No palette in that slot"),
    feedback: (ctx) => { const p = U(ctx)?.palette(n(ctx, "slot", 1)); if (!p) return OFF; const c = p.colours[0] ?? "#888888"; return U(ctx)!.paletteActive(p.id) ? lit(c) : dim(c, 0.4); },
    press: (ctx) => { const u = U(ctx); const p = u?.palette(n(ctx, "slot", 1)); if (u && p) u.usePalette(p.id); },
  });
  registry.register({
    id: "unified.level", label: "Unified: combined intensity", group: "Unified Show", behaviour: "press", description: "Sets the visual master and the lighting master together (it never arms output; blackout still wins).",
    params: [{ key: "level", label: "Level %", kind: "choice", choices: LEVELS, default: 100 }], padLabel: (ctx) => `${n(ctx, "level", 100)}%`,
    availability: (ctx) => (U(ctx) ? null : none),
    feedback: (ctx) => { const m = Math.round((U(ctx)?.level() ?? 1) * 100); const l = n(ctx, "level", 100); return (l === 0 ? m === 0 : m >= l) ? lit("#ffe070") : dim("#ffe070", 0.25); },
    press: (ctx) => U(ctx)?.setLevel(n(ctx, "level", 100) / 100),
  });
  registry.register({
    id: "unified.preset", label: "Unified: lighting effect / movement preset", group: "Unified Show", behaviour: "press",
    description: "Runs a saved lighting effect preset. Movement presets run only on calibrated moving heads; with none, nothing moves.",
    params: [{ key: "slot", label: "Preset slot", kind: "choice", choices: PRESET_SLOTS, default: 1 }],
    padLabel: (ctx) => (U(ctx)?.preset(n(ctx, "slot", 1))?.name ?? `E${n(ctx, "slot", 1)}`).slice(0, 8),
    availability: (ctx) => (!U(ctx) ? none : U(ctx)!.preset(n(ctx, "slot", 1)) ? null : "No preset in that slot"),
    feedback: (ctx) => { const p = U(ctx)?.preset(n(ctx, "slot", 1)); if (!p) return OFF; const c = p.movement ? "#38bdf8" : "#d946ef"; return p.running ? lit(c) : dim(c, 0.35); },
    press: (ctx) => { U(ctx)?.runPreset(n(ctx, "slot", 1)); },
  });
  registry.register({
    id: "unified.direction", label: "Unified: sync direction", group: "Unified Show", behaviour: "press", description: "Independent, visual → lighting colour sync, or lighting → visual. Only one direction runs at a time.",
    params: [{ key: "dir", label: "Direction", kind: "choice", choices: ["off", "visual-to-lighting", "lighting-to-visual"], default: "visual-to-lighting" }],
    padLabel: (ctx) => ({ off: "INDEP", "visual-to-lighting": "V>L", "lighting-to-visual": "L>V" } as Record<string, string>)[String(ctx.params.dir)] ?? "DIR",
    availability: (ctx) => (U(ctx) ? null : none), feedback: (ctx) => (U(ctx)?.direction() === ctx.params.dir ? lit(TEAL) : dim(TEAL, 0.3)),
    press: (ctx) => { const d = String(ctx.params.dir); if (d === "off" || d === "visual-to-lighting" || d === "lighting-to-visual") U(ctx)?.setDirection(d); },
  });
  registry.register({
    id: "unified.automation", label: "Unified: automation mode", group: "Unified Show", behaviour: "press", description: "Off, Suggest, Assisted (prepares) or Automatic (takes). Never resumes after a restart.",
    params: [{ key: "mode", label: "Mode", kind: "choice", choices: ["off", "suggest", "assisted", "automatic"], default: "suggest" }],
    padLabel: (ctx) => String(ctx.params.mode ?? "off").slice(0, 6).toUpperCase(), availability: (ctx) => (U(ctx) ? null : none),
    feedback: (ctx) => (U(ctx)?.automation().mode === ctx.params.mode ? lit("#a78bfa") : dim("#a78bfa", 0.3)),
    press: (ctx) => { const m = String(ctx.params.mode); if (m === "off" || m === "suggest" || m === "assisted" || m === "automatic") U(ctx)?.setAutomation(m); },
  });
  registry.register({
    id: "unified.hold", label: "Unified: hold / resume automation", group: "Unified Show", behaviour: "press", params: [], padLabel: () => "HOLD",
    description: "Holds automation (and rules) where they are, or resumes them. A manual scene action also pauses automation by itself for the time you set.",
    availability: (ctx) => (!U(ctx) ? none : U(ctx)!.automation().mode === "off" ? "Automation is off" : null),
    feedback: (ctx) => (U(ctx)?.automation().held ? lit(SEMANTIC.warning, "pulse") : dim("#a78bfa", 0.3)),
    press: (ctx) => { const u = U(ctx); if (!u) return; if (u.automation().held) u.resumeAutomation(); else u.holdAutomation(); },
  });
  registry.register({
    id: "unified.rules", label: "Unified: musical rules on / off", group: "Unified Show", behaviour: "press", params: [], padLabel: () => "RULES", description: "Turns the bar / phrase / section scene rules on or off (always off after a restart).",
    availability: (ctx) => (U(ctx) ? null : none), feedback: (ctx) => (U(ctx)?.rulesOn() ? lit("#a78bfa") : dim("#a78bfa", 0.3)), press: (ctx) => { const u = U(ctx); if (u) u.setRulesOn(!u.rulesOn()); },
  });
  registry.register({
    id: "unified.blackout", label: "Unified: BLACKOUT ALL", group: "Unified Show", behaviour: "press", params: [], padLabel: () => "BLACK",
    description: "Blacks out the visuals and the lights together. Press again to restore (refused while the visual configuration is restricted; a lighting blackout you set yourself stays on).",
    availability: (ctx) => (U(ctx) ? null : none), feedback: (ctx) => (U(ctx)?.blackout() ? lit(SEMANTIC.warning, "pulse") : dim("#ef4444", 0.5)),
    press: (ctx) => { const u = U(ctx); if (!u) return; if (u.blackout()) u.restoreAll(); else u.blackoutAll(); },
  });
  registry.register({
    id: "unified.armed", label: "Unified: output state (indicator)", group: "Unified Show", behaviour: "press", params: [], padLabel: () => "ARMED?", description: "Shows whether lighting output is armed. This pad never arms or disarms anything.",
    availability: (ctx) => (U(ctx) ? null : none), feedback: (ctx) => (U(ctx)?.armed() ? lit("#ef4444") : dim("#22c55e", 0.5)), press: () => {},
  });
}
