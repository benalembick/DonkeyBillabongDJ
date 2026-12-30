/**
 * Lighting pad actions (Phase L1): colours, palettes, fixture groups, levels, virtual faders, group darks,
 * scenes, existing effects, launch timing, global controls (blackout, output arming, preview, manual
 * override, freeze) and diagnostics. All of them call the shared LightingPerformance controller (or the
 * lighting service's catalogue actions) — the Virtual Launchpad and the hardware run exactly the same code.
 *
 * LED language (docs/user-guides/launchpad-lighting-guide.md):
 *   colour/palette  representative colour; bright = the last one applied      queued  amber flashing
 *   group           group colour; bright = selected; red = held dark          owned   violet (sound-to-light)
 *   scene           scene colour; bright = active; red = refers to missing fixtures; dark = empty pad
 *   blackout        red (bright while active)   output  green = ARMED, dim neutral = disarmed, red flashing = output error
 *   preview         cyan while on               these LED colours are the Launchpad's, not the fixtures' exact output.
 */
import type { ActionContext, PadActionDef, PadActionRegistry, ParamSpec } from "./registry";
import { dim, lit, OFF, SEMANTIC } from "./registry";
import type { LedState } from "./types";
import { scaleHex } from "./palette";
import { FADER_PADS, faderCell, pressValue, type FaderSpec } from "../../core/mixer/virtualFader";
import { faderLed } from "./mixerActions";
import { ALL_GROUP, EFFECT_LABELS, FX_KEYS, FX_LABELS, FX_STEPS, LEVEL_STEPS, LIGHTING_CONTROLS as CONTROLS, LIGHTING_QUANTIZE, MAX_PRESET_SLOTS, MAX_SCENE_SLOTS, type EffectId, type FxKey, type LightingControl, type LightingPerformance } from "../../lighting/performance/LightingPerformance";
import { EFFECTS as EFFECTS_L2, effectDef, type EffectDef, type EffectType } from "../../lighting/performance/effects";
import { PARAMS, paramMeta, type ParamId } from "../../lighting/performance/parameters";
import { isRestricted } from "../../lighting/performance/movement";
import { BUILT_IN_COLOURS, BUILT_IN_PALETTES } from "../../lighting/performance/colours";
import { rgbToHex } from "../../lighting/performance/types";
import type { Quantize } from "../../core/engine/scheduler";

export const LIGHT_VIOLET = "#8a3cff";
const PREVIEW_CYAN = "#00e0ff";
const AMBER = SEMANTIC.queued;
const RED = SEMANTIC.warning;
const GREEN = "#00ff30";
const NEUTRAL = "#ffffff";
export const CUSTOM_SLOTS = 10;

const lx = (ctx: ActionContext): LightingPerformance | null => ctx.host.lighting ?? null;
const NO_LIGHTING = "DJ Lighting isn't available here";
const opts = (ctx: ActionContext) => ({ source: ctx.source ?? "launchpad", owner: ctx.source === "hardware" ? "launchpad:hardware" : null });
/** Momentary (held) lighting effects always have an owner, so a disconnect or profile change releases them. */
const holdOpts = (ctx: ActionContext) => ({ ...opts(ctx), owner: ctx.source === "hardware" ? "launchpad:hardware" : "launchpad:virtual" });
const noFixtures = (l: LightingPerformance) => (l.fixtures().length ? null : "No fixtures patched — add them in Lighting → Fixtures & Patch");

const colourChoices = [...BUILT_IN_COLOURS.map((c) => c.id), ...Array.from({ length: CUSTOM_SLOTS }, (_, i) => `custom${i + 1}`)];
const paletteChoices = [...BUILT_IN_PALETTES.map((p) => p.id), ...Array.from({ length: CUSTOM_SLOTS }, (_, i) => `custom${i + 1}`)];
const colourSpec: ParamSpec = { key: "colour", label: "Colour", kind: "choice", choices: colourChoices, labels: Object.fromEntries([...BUILT_IN_COLOURS.map((c) => [c.id, c.name]), ...Array.from({ length: CUSTOM_SLOTS }, (_, i) => [`custom${i + 1}`, `Saved colour ${i + 1}`])]), default: "red" };
const paletteSpec: ParamSpec = { key: "palette", label: "Palette", kind: "choice", choices: paletteChoices, labels: Object.fromEntries([...BUILT_IN_PALETTES.map((p) => [p.id, p.name]), ...Array.from({ length: CUSTOM_SLOTS }, (_, i) => [`custom${i + 1}`, `Saved palette ${i + 1}`])]), default: "warm" };
const groupSpec: ParamSpec = { key: "group", label: "Group pad (0 = All)", kind: "choice", choices: Array.from({ length: 65 }, (_, i) => i), default: 1 };
const relativeSpec: ParamSpec = { key: "bank", label: "Group pad numbering", kind: "choice", choices: ["bank", "fixed"], labels: { bank: "Position in the current group bank (1–7)", fixed: "Fixed group pad number" }, default: "bank" };
const selectModeSpec: ParamSpec = { key: "mode", label: "Press", kind: "choice", choices: ["only", "toggle"], labels: { only: "Select only this", toggle: "Add / remove" }, default: "only" };
const levelSpec: ParamSpec = { key: "level", label: "Level %", kind: "choice", choices: LEVEL_STEPS.map((v) => Math.round(v * 100)), default: 100 };
const targetSpec: ParamSpec = { key: "target", label: "Fader", kind: "choice", choices: ["group", "fixture", "master"], labels: { group: "Fixture group (by group pad)", fixture: "Fixture (by fixture pad slot)", master: "Master (grand master)" }, default: "group" };
const indexSpec: ParamSpec = { key: "index", label: "Group pad / fixture number", kind: "choice", choices: Array.from({ length: 128 }, (_, i) => i + 1), default: 1 };
const padSpec: ParamSpec = { key: "pad", label: "Pad (0 = bottom)", kind: "choice", choices: [0, 1, 2, 3, 4, 5, 6, 7], default: 7 };
const fineSpec: ParamSpec = { key: "mode", label: "Mode", kind: "choice", choices: ["set", "fine"], labels: { set: "Jump to this pad's level", fine: "Small step towards it" }, default: "set" };
const sceneSpec: ParamSpec = { key: "scene", label: "Scene pad", kind: "choice", choices: Array.from({ length: MAX_SCENE_SLOTS }, (_, i) => i + 1), default: 1 };
const sceneModeSpec: ParamSpec = {
  key: "mode",
  label: "Press",
  kind: "choice",
  choices: ["launch", "preview", "alt"],
  labels: { launch: "Launch", preview: "Preview (never reaches the fixtures)", alt: "Empty pad: capture the current look · saved scene: preview" },
  default: "launch",
};
const EFFECTS: EffectId[] = ["static", "sound", "beatFlash", "downbeat", "movement", "intensityUp", "intensityDown", "speedUp", "speedDown", "strobe"];
const effectSpec: ParamSpec = { key: "effect", label: "Effect", kind: "choice", choices: EFFECTS, labels: EFFECT_LABELS, default: "sound" };
const quantSpec: ParamSpec = { key: "quantize", label: "Launch timing", kind: "choice", choices: LIGHTING_QUANTIZE, labels: { immediate: "Immediate", "1": "Next beat", "1bar": "Next bar", "2bar": "Next 2 bars", "4bar": "Next 4 bars", "8bar": "Next 8 bars" }, default: "immediate" };
type ControlId = LightingControl;
const CONTROL_LABELS: Record<ControlId, string> = {
  "blackout.on": "Blackout ON (stays on)",
  "blackout.off": "Blackout release",
  "output.disarm": "Output DISARM (stop transmitting)",
  "output.arm": "Output ARM (start transmitting)",
  freeze: "Freeze the current look on/off",
  manual: "Manual override on/off",
  release: "Release the selection (back to desk / sound)",
  "release.all": "Release everything",
  restore: "Restore the previous look",
  preview: "Preview on/off",
  "preview.apply": "Make the previewed look live",
  fade: "Fade time (0 / 0.5 / 1 / 2 / 4 s)",
  "quantize.cycle": "Launch timing (cycle)",
  "master.up": "Master +5%",
  "master.down": "Master −5%",
  "select.all": "Select all fixtures",
  "select.clear": "Clear the selection",
  "group.bank.next": "Next group bank",
  "group.bank.prev": "Previous group bank",
  "scene.next": "Next scene",
  "scene.prev": "Previous scene",
  "identify.stop": "Stop identifying",
  "fx.stop": "Stop effects on the selection",
  "fx.stop.all": "Stop all effects (with their fade-outs)",
  "fx.focus.next": "Focus the next running effect (FX Mixer)",
  "fx.focus.prev": "Focus the previous running effect (FX Mixer)",
  "fx.direction": "Reverse the focused effect",
  "fx.speed.half": "Focused effect half speed",
  "fx.speed.double": "Focused effect double speed",
  "move.centre": "Moving heads: calibrated centre",
  "move.park": "Moving heads: park position",
  "move.stop": "Moving heads: stop movement, hold position",
};
const SHORT: Record<ControlId, string> = {
  "blackout.on": "BLACK",
  "blackout.off": "BO OFF",
  "output.disarm": "OUTPUT",
  "output.arm": "ARM",
  freeze: "FREEZE",
  manual: "MANUAL",
  release: "AUTO",
  "release.all": "ALL AUTO",
  restore: "RESTORE",
  preview: "PREVIEW",
  "preview.apply": "GO LIVE",
  fade: "FADE",
  "quantize.cycle": "TIMING",
  "master.up": "MST +",
  "master.down": "MST −",
  "select.all": "SEL ALL",
  "select.clear": "SEL CLR",
  "group.bank.next": "GRP ▶",
  "group.bank.prev": "◀ GRP",
  "scene.next": "SCN ▶",
  "scene.prev": "◀ SCN",
  "identify.stop": "ID OFF",
  "fx.stop": "FX STOP",
  "fx.stop.all": "FX ALL",
  "fx.focus.next": "FX ▶",
  "fx.focus.prev": "◀ FX",
  "fx.direction": "DIR",
  "fx.speed.half": "SPD ½",
  "fx.speed.double": "SPD ×2",
  "move.centre": "CENTRE",
  "move.park": "PARK",
  "move.stop": "HOLD",
};
const controlSpec: ParamSpec = { key: "control", label: "Control", kind: "choice", choices: CONTROLS, labels: CONTROL_LABELS, default: "blackout.on" };
const fixtureSpec: ParamSpec = { key: "fixture", label: "Fixture pad (stable slot; new setups: patch order)", kind: "choice", choices: Array.from({ length: 128 }, (_, i) => i + 1), default: 1 };
const diagModeSpec: ParamSpec = { key: "mode", label: "Press", kind: "choice", choices: ["select", "identify"], labels: { select: "Select it (shows its details; no output change)", identify: "Identify: low steady light (output must be armed)" }, default: "select" };

const resolveColour = (l: LightingPerformance, id: string): { id: string; name: string; hex: string } | null => {
  const m = /^custom(\d+)$/.exec(id);
  if (m) return l.customColour(Number(m[1]));
  return BUILT_IN_COLOURS.find((c) => c.id === id) ?? null;
};
const resolvePalette = (l: LightingPerformance, id: string) => {
  const m = /^custom(\d+)$/.exec(id);
  if (m) return l.customPalette(Number(m[1]));
  return BUILT_IN_PALETTES.find((p) => p.id === id) ?? null;
};
const groupSlotOf = (ctx: ActionContext, l: LightingPerformance): number => {
  const g = Number(ctx.params.group);
  if (g === 0) return 0;
  return ctx.params.bank === "fixed" ? g : l.bankSlot(g - 1);
};
const groupIdOf = (ctx: ActionContext, l: LightingPerformance): string | null => {
  const slot = groupSlotOf(ctx, l);
  return slot === 0 ? ALL_GROUP : l.groupBySlot(slot)?.id ?? null;
};
/** All targets owned by sound-to-light and MANUAL is off. */
const ownedSelection = (l: LightingPerformance) => {
  if (l.manualOverride() || l.isPreview()) return false;
  const t = l.targets();
  return t.length > 0 && t.every((f) => l.ownedBy(f.id));
};
const levelSpecFor = (max: number): FaderSpec => ({
  id: "light",
  label: "Level",
  kind: "unipolar",
  positions: LEVEL_STEPS.map((v) => v * max),
  neutral: max,
  nudge: (v, d) => Math.max(0, Math.min(max, Math.round((v + (d * max) / 64) * 1000) / 1000)),
  describe: (v) => `${Math.round(v * 100)}%`,
});

// ───────────── Phase L2 specs & helpers ─────────────
const FX_SHORT: Record<FxKey, string> = { speed: "SPEED", intensity: "INTENS", spread: "SPREAD", phase: "PHASE", min: "MIN", max: "MAX", fadeIn: "FADE IN", fadeOut: "FADEOUT", size: "SIZE", sizeTilt: "SIZE T", centrePan: "CTR P", centreTilt: "CTR T", smoothing: "SMOOTH" };
const fxSpec: ParamSpec = { key: "effect", label: "Effect", kind: "choice", choices: EFFECTS_L2.map((e) => e.type), labels: Object.fromEntries(EFFECTS_L2.map((e) => [e.type, e.label])), default: "pulse" };
const fxModeSpec: ParamSpec = { key: "mode", label: "Press", kind: "choice", choices: ["latch", "hold"], labels: { latch: "Latch (press on / press off)", hold: "Hold (runs while held)" }, default: "latch" };
const fxKeySpec: ParamSpec = { key: "key", label: "Setting", kind: "choice", choices: FX_KEYS, labels: FX_LABELS, default: "speed" };
const continuous = PARAMS.filter((p) => p.kind === "continuous");
const discrete = PARAMS.filter((p) => p.kind === "discrete");
const paramSpec: ParamSpec = { key: "param", label: "Parameter", kind: "choice", choices: continuous.map((p) => p.id), labels: Object.fromEntries(continuous.map((p) => [p.id, p.label])), default: "white" };
const optionParamSpec: ParamSpec = { key: "param", label: "Parameter", kind: "choice", choices: discrete.map((p) => p.id), labels: Object.fromEntries(discrete.map((p) => [p.id, p.label])), default: "colorWheel" };
const anyParamSpec: ParamSpec = { key: "param", label: "Parameter", kind: "choice", choices: PARAMS.map((p) => p.id), labels: Object.fromEntries(PARAMS.map((p) => [p.id, p.label])), default: "colorWheel" };
const paramOpSpec: ParamSpec = { key: "op", label: "Press", kind: "choice", choices: ["next", "prev", "reset", "release"], labels: { next: "Next option / step up", prev: "Previous option / step down", reset: "Safe default", release: "Release to the desk" }, default: "reset" };
const optionSpec: ParamSpec = { key: "option", label: "Option (definition order)", kind: "choice", choices: Array.from({ length: 32 }, (_, i) => i + 1), default: 1 };
const xSpec: ParamSpec = { key: "x", label: "Pan column (0 = left)", kind: "choice", choices: [0, 1, 2, 3, 4, 5, 6, 7], default: 0 };
const ySpec: ParamSpec = { key: "y", label: "Tilt row (0 = bottom)", kind: "choice", choices: [0, 1, 2, 3, 4, 5, 6, 7], default: 0 };
const presetSlotSpec: ParamSpec = { key: "slot", label: "Preset pad", kind: "choice", choices: Array.from({ length: MAX_PRESET_SLOTS }, (_, i) => i + 1), default: 1 };
const presetModeSpec: ParamSpec = { key: "mode", label: "Press", kind: "choice", choices: ["latch", "alt"], labels: { latch: "Toggle the preset on the selection", alt: "Empty pad: store the focused effect · saved: run while held" }, default: "latch" };
const posModeSpec: ParamSpec = { key: "mode", label: "Press", kind: "choice", choices: ["recall", "alt"], labels: { recall: "Recall", alt: "Empty pad: store the selected heads' position · saved: recall" }, default: "recall" };
const PARAM_COLOURS: Partial<Record<ParamId, string>> = {
  dimmer: "#ffd060", red: "#ff2020", green: "#20ff40", blue: "#2050ff", white: "#ffffff", amber: "#ffb000", uv: "#8a3cff", colorTemp: "#ffc080",
  pan: "#30e060", tilt: "#30e060", movementSpeed: "#60a0ff", zoom: "#40d0ff", focus: "#40d0ff", iris: "#40d0ff", frost: "#c0e0ff",
  colorWheel: "#ff60c0", gobo: "#ffe040", goboRotation: "#ffe040", prism: "#c060ff", prismRotation: "#c060ff",
};
const FAMILY_COLOURS: Record<string, string> = { colour: "#ff60c0", brightness: "#ffd060", combined: "#ff8020", movement: "#30e060" };
const fxColour = (def: EffectDef): string => (def.family === "colour" ? def.defaults?.palette?.[0] ?? FAMILY_COLOURS.colour : FAMILY_COLOURS[def.family]);
const nearestStep = (steps: readonly number[], v: number): number => {
  let best = 0;
  steps.forEach((s, i) => {
    if (Math.abs(s - v) < Math.abs(steps[best] - v)) best = i;
  });
  return best;
};
const readyHeads = (l: LightingPerformance) => l.targets().filter((f) => l.moveReason(f) === null);
const headsWhy = (l: LightingPerformance): string => {
  const t = l.targets();
  if (!t.length) return "Select moving heads (or a group with them) first";
  const head = t.find((f) => l.paramOf(f, "pan") && l.paramOf(f, "tilt"));
  return head ? `${head.name}: ${l.moveReason(head)}` : "The selected fixtures aren't moving heads";
};

export function registerLightingActions(registry: PadActionRegistry): void {
  const add = (def: PadActionDef) => registry.register(def);

  add({
    id: "lighting.colour",
    label: "Lighting colour",
    group: "Lighting",
    description: "Sets a colour on the selected fixtures / groups (through the same colour conversion as sound-to-light: an RGBW fixture also lights its white). Bright = the colour last applied. Fixtures under sound-to-light are skipped unless MANUAL is on. The pad colour is the Launchpad's approximation, not the fixture's exact output.",
    params: [colourSpec],
    behaviour: "press",
    padLabel: (ctx) => {
      const l = lx(ctx);
      const c = l ? resolveColour(l, String(ctx.params.colour)) : null;
      return c ? c.name.split(" ")[0].slice(0, 5).toUpperCase() : "";
    },
    availability: (ctx) => {
      const l = lx(ctx);
      if (!l) return NO_LIGHTING;
      if (!resolveColour(l, String(ctx.params.colour))) return "No saved colour here yet (Lighting → Live Performance → Colours)";
      return noFixtures(l);
    },
    feedback: (ctx) => {
      const l = lx(ctx);
      const c = l ? resolveColour(l, String(ctx.params.colour)) : null;
      if (!l || !c || !l.fixtures().length) return OFF;
      if (l.queuedAction(`light:colour:${c.id}`)) return lit(AMBER, "flash");
      if (c.hex === "#000000") return dim(NEUTRAL, 0.08);
      if (ownedSelection(l)) return dim(LIGHT_VIOLET, 0.3);
      return l.lastColourId() === c.id ? lit(c.hex) : dim(c.hex, 0.4);
    },
    press: (ctx) => {
      const l = lx(ctx);
      const c = l ? resolveColour(l, String(ctx.params.colour)) : null;
      if (l && c) l.setColour(c.id, opts(ctx));
    },
  });

  add({
    id: "lighting.palette",
    label: "Lighting palette",
    group: "Lighting",
    description: "Spreads a palette over the selected fixtures in patch order (universe, then address): fixture 1 gets colour 1, fixture 2 colour 2, and so on, repeating. Only colours change — levels, movement and other channels stay as they are.",
    params: [paletteSpec],
    behaviour: "press",
    padLabel: (ctx) => {
      const l = lx(ctx);
      const p = l ? resolvePalette(l, String(ctx.params.palette)) : null;
      return p ? p.name.slice(0, 6).toUpperCase() : "";
    },
    availability: (ctx) => {
      const l = lx(ctx);
      if (!l) return NO_LIGHTING;
      if (!resolvePalette(l, String(ctx.params.palette))) return "No saved palette here yet (Lighting → Live Performance → Colours)";
      return noFixtures(l);
    },
    feedback: (ctx) => {
      const l = lx(ctx);
      const p = l ? resolvePalette(l, String(ctx.params.palette)) : null;
      if (!l || !p || !l.fixtures().length || !p.colours.length) return OFF;
      if (l.queuedAction(`light:palette:${p.id}`)) return lit(AMBER, "flash");
      if (ownedSelection(l)) return dim(LIGHT_VIOLET, 0.3);
      return l.lastPaletteId() === p.id ? lit(p.colours[0], "pulse") : dim(p.colours[0], 0.4);
    },
    press: (ctx) => {
      const l = lx(ctx);
      const p = l ? resolvePalette(l, String(ctx.params.palette)) : null;
      if (l && p) l.setPalette(p.id, opts(ctx));
    },
  });

  add({
    id: "lighting.group",
    label: "Lighting group select",
    group: "Lighting",
    description: "Selects a fixture group (or All) as the target of colour, palette and level pads. Selecting never changes the lights. Groups are on numbered pads (set per group in Lighting → Live Performance); 'bank' numbering follows the group bank (▶ GRP).",
    params: [groupSpec, relativeSpec, selectModeSpec],
    behaviour: "press",
    padLabel: (ctx) => {
      const l = lx(ctx);
      if (!l) return "";
      const id = groupIdOf(ctx, l);
      if (id === ALL_GROUP) return "ALL";
      return id ? l.groups().find((g) => g.id === id)!.name.slice(0, 6).toUpperCase() : "";
    },
    availability: (ctx) => {
      const l = lx(ctx);
      if (!l) return NO_LIGHTING;
      return groupIdOf(ctx, l) ? noFixtures(l) : "No fixture group on this pad (create groups in Lighting → Live Performance)";
    },
    feedback: (ctx) => {
      const l = lx(ctx);
      if (!l || !l.fixtures().length) return OFF;
      const id = groupIdOf(ctx, l);
      if (!id) return OFF;
      const colour = id === ALL_GROUP ? NEUTRAL : l.groups().find((g) => g.id === id)!.colour;
      if (l.isMuted(id, l.isPreview() ? "preview" : "live")) return lit(RED);
      return l.selection().groups.includes(id) ? lit(colour) : dim(colour, 0.2);
    },
    press: (ctx) => {
      const l = lx(ctx);
      const id = l ? groupIdOf(ctx, l) : null;
      if (l && id) l.selectGroup(id, ctx.params.mode === "toggle" ? "toggle" : "only");
    },
  });

  add({
    id: "lighting.level",
    label: "Lighting level",
    group: "Lighting",
    description: "Sets the level (0–100 %) of the selected fixtures. The grand master and the output limit still apply on top. Fixtures without a dimmer channel need a colour first.",
    params: [levelSpec],
    behaviour: "press",
    padLabel: (ctx) => `${ctx.params.level}%`,
    availability: (ctx) => (lx(ctx) ? noFixtures(lx(ctx)!) : NO_LIGHTING),
    feedback: (ctx) => {
      const l = lx(ctx);
      if (!l || !l.fixtures().length) return OFF;
      if (ownedSelection(l)) return dim(LIGHT_VIOLET, 0.3);
      const me = Number(ctx.params.level) / 100;
      const cur = l.selectionLevel();
      const colour = "#ffd060";
      if (cur !== null && Math.abs(cur - me) < 0.005) return lit(colour);
      return cur !== null && me < cur ? dim(colour, 0.35) : dim(colour, 0.12 + me * 0.15);
    },
    press: (ctx) => void lx(ctx)?.setLevel(Number(ctx.params.level) / 100),
  });

  const faderValue = (ctx: ActionContext, l: LightingPerformance): { value: number | null; min: number | null; mixed: boolean; max: number; colour: string; why: string | null } => {
    const target = String(ctx.params.target);
    const i = Number(ctx.params.index);
    const which = l.isPreview() ? "preview" : "live";
    if (target === "master") return { value: null, min: null, mixed: false, max: l.maxOutput(), colour: NEUTRAL, why: null };
    if (target === "group") {
      const g = l.groupBySlot(i);
      if (!g) return { value: null, min: null, mixed: false, max: 1, colour: NEUTRAL, why: "No fixture group on this pad" };
      const gl = l.groupLevel(g.id, which);
      return { value: gl.value, min: gl.min, mixed: gl.mixed, max: 1, colour: g.colour, why: gl.members ? null : "This group has no fixtures that can take a level" };
    }
    const f = l.fixtureBySlot(i);
    if (!f) return { value: null, min: null, mixed: false, max: 1, colour: NEUTRAL, why: "No fixture here" };
    if (!f.canDim) return { value: null, min: null, mixed: false, max: 1, colour: NEUTRAL, why: f.excluded ?? "This fixture can't take a level" };
    const look = l.lookOf(f.id, which);
    return { value: look?.dimmer ?? null, min: null, mixed: false, max: 1, colour: look?.colour ? rgbToHex(look.colour) : "#ffd060", why: null };
  };

  add({
    id: "lighting.fader",
    label: "Lighting fader",
    group: "Lighting",
    description: "One pad of a virtual fader (a column of eight): a fixture group's level, one fixture's level, or the grand master. Bottom = 0 %, top = 100 % (the master's top is the configured maximum output). Mixer + pad = a small step. A group whose members differ shows its range in amber.",
    params: [targetSpec, indexSpec, padSpec, fineSpec],
    behaviour: "press",
    padLabel: (ctx) => {
      const l = lx(ctx);
      if (!l || Number(ctx.params.pad) !== FADER_PADS - 1) return "";
      const t = String(ctx.params.target);
      if (t === "master") return "MST";
      if (t === "group") return l.groupBySlot(Number(ctx.params.index))?.name.slice(0, 5).toUpperCase() ?? "";
      return l.fixtureBySlot(Number(ctx.params.index))?.name.slice(0, 5).toUpperCase() ?? "";
    },
    availability: (ctx) => {
      const l = lx(ctx);
      if (!l) return NO_LIGHTING;
      return faderValue(ctx, l).why;
    },
    feedback: (ctx) => {
      const l = lx(ctx);
      if (!l) return OFF;
      const pad = Number(ctx.params.pad);
      if (ctx.params.target === "master") {
        const max = l.maxOutput();
        const spec = levelSpecFor(max);
        const cell = faderCell(spec, Math.min(l.master(), max), pad);
        if (l.isBlackout()) return cell === "off" ? OFF : dim(RED, cell === "cap" ? 0.6 : 0.2);
        return faderLed(cell, NEUTRAL);
      }
      const v = faderValue(ctx, l);
      if (v.why) return OFF;
      const spec = levelSpecFor(1);
      if (v.value === null) return pad === 0 ? dim(RED, 0.08) : pad === FADER_PADS - 1 ? dim(v.colour, 0.12) : OFF;
      if (v.mixed && v.min !== null) {
        const lo = faderCell(spec, v.min, pad);
        const hi = faderCell(spec, v.value, pad);
        if (hi === "cap") return lit(AMBER);
        if (hi === "fill" && (lo === "off" || lo === "cap")) return dim(AMBER, 0.35);
      }
      return faderLed(faderCell(spec, v.value, pad), v.colour);
    },
    press: (ctx) => {
      const l = lx(ctx);
      if (!l) return;
      const pad = Number(ctx.params.pad);
      const fine = ctx.params.mode === "fine";
      const t = String(ctx.params.target);
      const i = Number(ctx.params.index);
      if (t === "master") {
        const spec = levelSpecFor(l.maxOutput());
        l.setMasterLevel(pressValue(spec, Math.min(l.master(), l.maxOutput()), pad, fine ? "fine" : "set"));
        return;
      }
      const v = faderValue(ctx, l);
      const next = pressValue(levelSpecFor(1), v.value ?? 1, pad, fine ? "fine" : "set");
      if (t === "group") {
        const g = l.groupBySlot(i);
        if (g) l.setGroupLevel(g.id, next);
      } else {
        const f = l.fixtureBySlot(i);
        if (f) l.setFixtureLevel(f.id, next);
      }
    },
  });

  add({
    id: "lighting.groupMute",
    label: "Lighting group dark",
    group: "Lighting",
    description: "Holds a fixture group dark (lit red) and brings it back; the group's levels and colours are kept. Overlapping groups: a fixture is dark if any of its groups is dark.",
    params: [groupSpec, relativeSpec],
    behaviour: "press",
    padLabel: (ctx) => {
      const l = lx(ctx);
      const id = l ? groupIdOf(ctx, l) : null;
      return id ? `${id === ALL_GROUP ? "ALL" : l!.groups().find((g) => g.id === id)!.name.slice(0, 4).toUpperCase()} ■` : "";
    },
    availability: (ctx) => {
      const l = lx(ctx);
      if (!l) return NO_LIGHTING;
      return groupIdOf(ctx, l) ? noFixtures(l) : "No fixture group on this pad";
    },
    feedback: (ctx) => {
      const l = lx(ctx);
      const id = l ? groupIdOf(ctx, l) : null;
      if (!l || !id || !l.fixtures().length) return OFF;
      return l.isMuted(id, l.isPreview() ? "preview" : "live") ? lit(RED) : dim(RED, 0.15);
    },
    press: (ctx) => {
      const l = lx(ctx);
      const id = l ? groupIdOf(ctx, l) : null;
      if (l && id) l.toggleGroupMute(id);
    },
  });

  add({
    id: "lighting.scene",
    label: "Lighting scene",
    group: "Lighting",
    description: "Launches the scene saved on this pad (at the launch timing; a queued scene flashes amber — press again to cancel). Preview mode shows it without touching the fixtures. An empty pad never creates a scene by itself: 'alt' (the factory Mixer + pad) captures the current look into an EMPTY pad only. Rename, replace and delete scenes in Lighting → Live Performance.",
    params: [sceneSpec, sceneModeSpec],
    behaviour: "press",
    padLabel: (ctx) => {
      const l = lx(ctx);
      const s = l?.sceneBySlot(Number(ctx.params.scene));
      return s ? s.name.slice(0, 6).toUpperCase() : "";
    },
    availability: (ctx) => {
      const l = lx(ctx);
      if (!l) return NO_LIGHTING;
      const s = l.sceneBySlot(Number(ctx.params.scene));
      if (!s && ctx.params.mode !== "alt") return "Empty scene pad — hold Mixer and press it to capture the current look";
      return null;
    },
    feedback: (ctx) => {
      const l = lx(ctx);
      if (!l) return OFF;
      const s = l.sceneBySlot(Number(ctx.params.scene));
      if (!s) return dim(NEUTRAL, 0.04);
      if (l.queuedAction(`light:scene:${s.id}`)) return lit(AMBER, "flash");
      if (l.sceneProblems(s).length) return dim(RED, 0.5);
      return l.activeSceneId() === s.id ? lit(s.colour) : dim(s.colour, 0.3);
    },
    press: (ctx) => {
      const l = lx(ctx);
      if (!l) return;
      const slot = Number(ctx.params.scene);
      const mode = String(ctx.params.mode);
      if (mode === "preview") l.previewScene(slot);
      else if (mode === "alt") {
        if (l.sceneBySlot(slot)) l.previewScene(slot);
        else l.captureScene(slot);
      } else l.launchScene(slot, opts(ctx));
    },
  });

  const EFFECT_COLOURS: Record<EffectId, string> = { static: NEUTRAL, sound: "#30e0ff", beatFlash: "#ff50c0", downbeat: "#c060ff", movement: "#30e060", intensityUp: "#ffd060", intensityDown: "#ffd060", speedUp: "#60a0ff", speedDown: "#60a0ff", strobe: "#ffffff" };
  add({
    id: "lighting.effect",
    label: "Lighting effect",
    group: "Lighting",
    description: "The existing lighting effects (sound-to-light, beat pulse, downbeat accent, moving heads, brightness and speed). Effects run on the live rig only (not in preview). Strobe is momentary, is never on a factory pad and is refused while rapid flashing is disabled.",
    params: [effectSpec],
    behaviour: "momentary",
    padLabel: (ctx) => ({ static: "STATIC", sound: "SOUND", beatFlash: "PULSE", downbeat: "ACCENT", movement: "MOVE", intensityUp: "INT +", intensityDown: "INT −", speedUp: "SPD +", speedDown: "SPD −", strobe: "STROBE" })[ctx.params.effect as EffectId] ?? "",
    availability: (ctx) => {
      const l = lx(ctx);
      if (!l) return NO_LIGHTING;
      if (l.isPreview()) return "Effects can't be previewed — leave preview to use them";
      if (ctx.params.effect === "strobe" && l.flashingDisabled()) return "Rapid flashing is disabled (Lighting → Live Performance → Safety)";
      return null;
    },
    feedback: (ctx) => {
      const l = lx(ctx);
      if (!l) return OFF;
      const e = ctx.params.effect as EffectId;
      if (l.isPreview()) return dim(NEUTRAL, 0.05);
      if (e === "strobe" && l.flashingDisabled()) return OFF;
      const colour = EFFECT_COLOURS[e] ?? NEUTRAL;
      if (["intensityUp", "intensityDown", "speedUp", "speedDown"].includes(e)) return dim(colour, 0.3);
      return l.effectActive(e) ? lit(colour) : dim(colour, 0.15);
    },
    press: (ctx) => void lx(ctx)?.effect(ctx.params.effect as EffectId, true),
    release: (ctx) => {
      if (ctx.params.effect === "strobe") lx(ctx)?.effect("strobe", false);
    },
  });

  add({
    id: "lighting.quantize",
    label: "Lighting launch timing",
    group: "Lighting",
    description: "When colours, palettes and scenes change: immediately, or on the next beat / bar / 2 / 4 / 8 bars of the master deck (the shared scheduler). With no beat grid a timed change is refused rather than played early, unless 'no grid → now' is on.",
    params: [quantSpec],
    behaviour: "press",
    padLabel: (ctx) => ({ immediate: "NOW", "1": "BEAT", "1bar": "BAR", "2bar": "2 BAR", "4bar": "4 BAR", "8bar": "8 BAR" })[String(ctx.params.quantize)] ?? "",
    availability: (ctx) => (lx(ctx) ? null : NO_LIGHTING),
    feedback: (ctx) => {
      const l = lx(ctx);
      if (!l) return OFF;
      return l.quantize() === ctx.params.quantize ? lit(AMBER) : dim(AMBER, 0.12);
    },
    press: (ctx) => void lx(ctx)?.setSettings({ quantize: ctx.params.quantize as Quantize }),
  });

  add({
    id: "lighting.control",
    label: "Lighting control",
    group: "Lighting",
    description: "Global lighting controls. Blackout switches on instantly and is released deliberately (factory: Mixer + pad). Output arming is the reverse: Mixer + pad arms, a plain press disarms. Blackout never touches the music or the mixer.",
    params: [controlSpec],
    behaviour: "press",
    padLabel: (ctx) => SHORT[ctx.params.control as ControlId] ?? "",
    availability: (ctx) => {
      const l = lx(ctx);
      if (!l) return NO_LIGHTING;
      const c = ctx.params.control as ControlId;
      if (c === "preview.apply" && !l.isPreview()) return "Preview isn't on";
      if (c === "identify.stop" && !l.identifying()) return "Nothing is being identified";
      return null;
    },
    feedback: (ctx) => {
      const l = lx(ctx);
      if (!l) return OFF;
      const c = ctx.params.control as ControlId;
      switch (c) {
        case "blackout.on":
        case "blackout.off":
          return l.isBlackout() ? lit(RED, "pulse") : dim(RED, 0.25);
        case "output.disarm":
        case "output.arm":
          if (l.outputError()) return lit(RED, "flash");
          return l.isArmed() ? lit(GREEN) : dim(NEUTRAL, 0.12);
        case "freeze":
          return l.isFrozen() ? lit("#80c0ff") : dim("#80c0ff", 0.15);
        case "manual":
          return l.manualOverride() ? lit("#ff8020") : dim("#ff8020", 0.15);
        case "preview":
          return l.isPreview() ? lit(PREVIEW_CYAN, "pulse") : dim(PREVIEW_CYAN, 0.15);
        case "preview.apply":
          return l.isPreview() ? lit(PREVIEW_CYAN) : OFF;
        case "fade":
          return l.config.settings.fadeMs > 0 ? lit(scaleHex("#ffffff", 0.3 + Math.min(0.7, l.config.settings.fadeMs / 4000 * 0.7))) : dim(NEUTRAL, 0.1);
        case "quantize.cycle":
          return l.quantize() === "immediate" ? dim(AMBER, 0.12) : lit(AMBER);
        case "identify.stop":
          return l.identifying() ? lit(PREVIEW_CYAN) : OFF;
        case "restore":
        case "release":
        case "release.all":
          return dim(NEUTRAL, 0.25);
        default:
          return dim(NEUTRAL, 0.2);
      }
    },
    press: (ctx) => void lx(ctx)?.control(ctx.params.control as ControlId, opts(ctx)),
  });

  add({
    id: "lighting.fixture",
    label: "Lighting fixture (diagnostics)",
    group: "Lighting",
    description: "One patched fixture, in patch order. Green = its universe is sending, amber = no fixture definition, red = address conflict or output error, violet = laser (never driven), grey = its universe has no output, white = selected, cyan = being identified. Select shows its details; Identify (needs the output armed) lights it low and steady for 15 s — no flashing, no movement.",
    params: [fixtureSpec, diagModeSpec],
    behaviour: "press",
    padLabel: (ctx) => lx(ctx)?.fixtureBySlot(Number(ctx.params.fixture))?.name.slice(0, 5).toUpperCase() ?? "",
    availability: (ctx) => {
      const l = lx(ctx);
      if (!l) return NO_LIGHTING;
      return l.fixtureBySlot(Number(ctx.params.fixture)) ? null : "No fixture here";
    },
    feedback: (ctx) => {
      const l = lx(ctx);
      const f = l?.fixtureBySlot(Number(ctx.params.fixture));
      if (!l || !f) return OFF;
      if (l.identifying() === f.id) return lit(PREVIEW_CYAN, "pulse");
      if (l.selection().fixtures.includes(f.id)) return lit(NEUTRAL);
      if (f.excluded?.startsWith("Laser")) return dim(LIGHT_VIOLET, 0.5);
      if (f.excluded) return dim(AMBER, 0.5);
      if (f.warnings.some((w) => w.startsWith("Address conflict") || w.startsWith("Output error"))) return dim(RED, 0.6);
      if (!f.enabled) return dim(NEUTRAL, 0.08);
      return f.output === "connected" || f.output === "sending" ? dim(GREEN, 0.4) : dim(AMBER, 0.25);
    },
    press: (ctx) => {
      const l = lx(ctx);
      const f = l?.fixtureBySlot(Number(ctx.params.fixture));
      if (!l || !f) return;
      if (ctx.params.mode === "identify") l.identify(l.identifying() === f.id ? null : f.id);
      else l.selectFixture(f.id, "only");
    },
  });

  // ───────────── Phase L2 ─────────────

  add({
    id: "lighting.fx",
    label: "Lighting effect (L2)",
    group: "Lighting",
    description: "Runs a lighting effect on the selected fixtures, in time with the master deck (or free-running). Latch: press starts / stops it (at the launch timing). Hold: runs while the pad is held and stops on release, disconnect or profile change — it never restores an old value. A newer effect replaces older ones driving the same thing on the same fixtures; a manual colour / level / position change takes its fixtures out. Brightness effects scale each fixture's level (its level pad sets the peak). No effect strobes; with 'no rapid flashing' on, effects are slowed below the flashing range. Movement effects need calibrated moving heads and the output armed.",
    params: [fxSpec, fxModeSpec],
    behaviour: "momentary",
    padLabel: (ctx) => effectDef(ctx.params.effect as EffectType)?.short ?? "",
    availability: (ctx) => {
      const l = lx(ctx);
      if (!l) return NO_LIGHTING;
      const def = effectDef(ctx.params.effect as EffectType);
      if (!def) return "Unknown effect";
      if (def.drives.position && !l.movingHeads().some((f) => l.moveReason(f) === null)) return "No calibrated moving heads — calibrate them in Lighting → Live Performance → Moving heads";
      return noFixtures(l);
    },
    feedback: (ctx) => {
      const l = lx(ctx);
      const def = effectDef(ctx.params.effect as EffectType);
      if (!l || !def || !l.fixtures().length) return OFF;
      if (def.drives.position && !l.movingHeads().some((f) => l.moveReason(f) === null)) return OFF;
      const colour = fxColour(def);
      const s = l.effectState(def.type);
      if (s === "queued") return lit(AMBER, "flash");
      if (s === "selection") return lit(colour);
      if (s === "running") return dim(colour, 0.45);
      return dim(colour, 0.14);
    },
    press: (ctx) => {
      const l = lx(ctx);
      const t = ctx.params.effect as EffectType;
      if (!l || !effectDef(t)) return;
      if (ctx.params.mode === "hold") l.startEffect(t, { ...holdOpts(ctx), mode: "momentary" });
      else l.toggleEffect(t, opts(ctx));
    },
    release: (ctx) => {
      if (ctx.params.mode === "hold") lx(ctx)?.releaseMomentary(ctx.params.effect as EffectType, holdOpts(ctx));
    },
  });

  add({
    id: "lighting.fxParam",
    label: "Lighting effect setting (FX Mixer)",
    group: "Lighting",
    description: "One pad of a virtual fader for a setting of the FOCUSED effect (the last one started; FX ◀ ▶ changes focus): speed, intensity, spread, phase, minimum, maximum, fade-in, fade-out, movement size / centre / smoothing. With no effect running it sets the defaults for the next effect. Bottom = lowest / slowest. Mixer + pad = half-way step.",
    params: [fxKeySpec, padSpec, fineSpec],
    behaviour: "press",
    padLabel: (ctx) => (Number(ctx.params.pad) === FADER_PADS - 1 ? FX_SHORT[ctx.params.key as FxKey] ?? "" : ""),
    availability: (ctx) => (lx(ctx) ? null : NO_LIGHTING),
    feedback: (ctx) => {
      const l = lx(ctx);
      if (!l) return OFF;
      const key = ctx.params.key as FxKey;
      const steps = FX_STEPS[key];
      const pos = nearestStep(steps, l.fxValue(key));
      const pad = Number(ctx.params.pad);
      const colour = l.focusedFx() ? fxColour(effectDef(l.focusedFx()!.type)!) : "#9090a0";
      if (pad === pos) return lit(colour);
      return pad < pos ? dim(colour, 0.35) : dim(colour, 0.06);
    },
    press: (ctx) => {
      const l = lx(ctx);
      if (!l) return;
      const key = ctx.params.key as FxKey;
      const steps = FX_STEPS[key];
      const pad = Math.max(0, Math.min(steps.length - 1, Number(ctx.params.pad)));
      const target = steps[pad];
      const cur = l.fxValue(key);
      l.setFx(key, ctx.params.mode === "fine" ? (key === "speed" ? Math.sqrt(cur * target) : cur + (target - cur) / 2) : target);
    },
  });

  add({
    id: "lighting.param",
    label: "Lighting parameter fader",
    group: "Lighting",
    description: "One pad of a virtual fader for a fixture parameter on the selection: white, amber, UV (capped by the UV limit), colour temperature, zoom, focus, iris, frost, movement speed, pan / tilt (calibrated heads only), or brightness / red / green / blue. Only fixtures whose definition documents the parameter are changed; the others are skipped. Bottom = 0 %, top = 100 % of the fixture's documented range. Mixer + pad = small step. Amber = the selected fixtures differ.",
    params: [paramSpec, padSpec, fineSpec],
    behaviour: "press",
    padLabel: (ctx) => (Number(ctx.params.pad) === FADER_PADS - 1 ? paramMeta(ctx.params.param as ParamId).short : ""),
    availability: (ctx) => {
      const l = lx(ctx);
      if (!l) return NO_LIGHTING;
      const id = ctx.params.param as ParamId;
      const st = l.paramStatus(id);
      if (!l.targets().length) return "Select fixtures or a group first";
      if (!st.supported.length) return `The selected fixtures have no ${paramMeta(id).label.toLowerCase()} in their definition`;
      if ((id === "pan" || id === "tilt") && !st.supported.some((f) => l.moveReason(f) === null)) return "Calibrate the moving heads first (Lighting → Live Performance → Moving heads)";
      return null;
    },
    feedback: (ctx) => {
      const l = lx(ctx);
      if (!l) return OFF;
      const id = ctx.params.param as ParamId;
      const st = l.paramStatus(id);
      if (!st.supported.length) return OFF;
      const colour = PARAM_COLOURS[id] ?? NEUTRAL;
      const pad = Number(ctx.params.pad);
      const spec = levelSpecFor(1);
      if (st.owned && st.owned === st.supported.length) return dim(LIGHT_VIOLET, 0.3);
      if (st.value === null) return pad === 0 ? dim(colour, 0.08) : pad === FADER_PADS - 1 ? dim(colour, 0.12) : OFF;
      if (st.mixed && st.min !== null) {
        const hi = faderCell(spec, st.value, pad);
        const lo = faderCell(spec, st.min, pad);
        if (hi === "cap") return lit(AMBER);
        if (hi === "fill" && (lo === "off" || lo === "cap")) return dim(AMBER, 0.35);
      }
      return faderLed(faderCell(spec, st.value, pad), colour);
    },
    press: (ctx) => {
      const l = lx(ctx);
      if (!l) return;
      const id = ctx.params.param as ParamId;
      const cur = l.paramStatus(id).value ?? paramMeta(id).reset;
      l.setParam(id, pressValue(levelSpecFor(1), cur, Number(ctx.params.pad), ctx.params.mode === "fine" ? "fine" : "set"));
    },
  });

  add({
    id: "lighting.option",
    label: "Lighting parameter option (wheel slot, gobo, prism…)",
    group: "Lighting",
    description: "Chooses a documented option of a discrete parameter on the selection: colour-wheel slot, gobo, gobo rotation, prism, prism rotation — option N of each fixture's own definition (service, auto-program, random and strobe ranges are never offered). A pad shows the slot colour when the definition gives one. Changes follow the launch timing; discrete values switch directly (never sweep through other slots).",
    params: [optionParamSpec, optionSpec],
    behaviour: "press",
    padLabel: (ctx) => {
      const l = lx(ctx);
      const o = l?.paramStatus(ctx.params.param as ParamId).options[Number(ctx.params.option) - 1];
      return o ? o.name.slice(0, 6).toUpperCase() : "";
    },
    availability: (ctx) => {
      const l = lx(ctx);
      if (!l) return NO_LIGHTING;
      const id = ctx.params.param as ParamId;
      const st = l.paramStatus(id);
      if (!l.targets().length) return "Select fixtures or a group first";
      if (!st.supported.length) return `The selected fixtures have no documented ${paramMeta(id).label.toLowerCase()}`;
      if (!st.options[Number(ctx.params.option) - 1]) return `No option ${ctx.params.option} in the first selected fixture's definition`;
      return null;
    },
    feedback: (ctx) => {
      const l = lx(ctx);
      if (!l) return OFF;
      const id = ctx.params.param as ParamId;
      const st = l.paramStatus(id);
      const o = st.options[Number(ctx.params.option) - 1];
      if (!o) return OFF;
      if (l.queuedAction(`light:option:${id}:${Number(ctx.params.option) - 1}`)) return lit(AMBER, "flash");
      const colour = o.colour ?? PARAM_COLOURS[id] ?? NEUTRAL;
      return st.option === o.name ? lit(colour) : dim(colour, 0.25);
    },
    press: (ctx) => void lx(ctx)?.setOption(ctx.params.param as ParamId, Number(ctx.params.option) - 1, opts(ctx)),
  });

  add({
    id: "lighting.paramControl",
    label: "Lighting parameter control",
    group: "Lighting",
    description: "Next / previous option of a parameter, its safe default (open / no effect; pan / tilt: the calibrated centre), or release it back to the desk.",
    params: [anyParamSpec, paramOpSpec],
    behaviour: "press",
    padLabel: (ctx) => `${paramMeta(ctx.params.param as ParamId).short} ${({ next: "▶", prev: "◀", reset: "RST", release: "AUTO" } as Record<string, string>)[String(ctx.params.op)] ?? ""}`,
    availability: (ctx) => {
      const l = lx(ctx);
      if (!l) return NO_LIGHTING;
      return l.paramStatus(ctx.params.param as ParamId).supported.length ? null : `The selected fixtures have no ${paramMeta(ctx.params.param as ParamId).label.toLowerCase()}`;
    },
    feedback: (ctx) => {
      const l = lx(ctx);
      if (!l) return OFF;
      const id = ctx.params.param as ParamId;
      if (!l.paramStatus(id).supported.length) return OFF;
      return dim(PARAM_COLOURS[id] ?? NEUTRAL, ctx.params.op === "release" ? 0.2 : 0.4);
    },
    press: (ctx) => {
      const l = lx(ctx);
      if (!l) return;
      const id = ctx.params.param as ParamId;
      const op = String(ctx.params.op);
      if (op === "next") l.nudgeParam(id, 1);
      else if (op === "prev") l.nudgeParam(id, -1);
      else if (op === "reset") l.resetParam(id);
      else l.releaseParam(id);
    },
  });

  add({
    id: "lighting.position",
    label: "Moving head position pad",
    group: "Lighting",
    description: "An 8 × 8 pan / tilt surface for the selected moving heads, INSIDE each head's calibrated envelope (left → right = pan, bottom → top = tilt). Heads move at their calibrated speed limit — never jump. Mixer + pad = a quarter of the way there (fine). Bright = where the heads are heading; amber = held at the envelope edge or a restricted area; red = a restricted area. Needs calibrated heads and the output armed; DMX gives no position feedback — the pad shows the target, not the confirmed position.",
    params: [xSpec, ySpec, fineSpec],
    behaviour: "press",
    padLabel: (ctx) => (Number(ctx.params.x) === 0 && Number(ctx.params.y) === 7 ? "PAN/TILT" : ""),
    availability: (ctx) => {
      const l = lx(ctx);
      if (!l) return NO_LIGHTING;
      return readyHeads(l).length ? null : headsWhy(l);
    },
    feedback: (ctx) => {
      const l = lx(ctx);
      if (!l) return OFF;
      const heads = readyHeads(l);
      if (!heads.length) return OFF;
      const x = Number(ctx.params.x);
      const y = Number(ctx.params.y);
      const u = x / 7;
      const v = y / 7;
      const which = l.isPreview() ? "preview" : "live";
      let here = false;
      let constrained = false;
      for (const f of heads) {
        const p = l.positionOf(f.id, which);
        if (p && Math.round(p.u * 7) === x && Math.round(p.v * 7) === y) {
          here = true;
          if (l.isConstrained(f.id)) constrained = true;
        }
      }
      if (here) return constrained ? lit(AMBER) : lit(l.isPreview() ? PREVIEW_CYAN : "#30e060");
      const cal = l.calibration(heads[0].id);
      if (isRestricted(cal, u, v)) return dim(RED, 0.3);
      if (Math.round(cal.centre.u * 7) === x && Math.round(cal.centre.v * 7) === y) return dim(NEUTRAL, 0.3);
      return dim("#30e060", 0.06);
    },
    press: (ctx) => void lx(ctx)?.setPosition(Number(ctx.params.x) / 7, Number(ctx.params.y) / 7, ctx.params.mode === "fine"),
  });

  add({
    id: "lighting.fxPreset",
    label: "Lighting effect preset",
    group: "Lighting",
    description: "A saved effect (type + settings) launched on the selection: press toggles it (at the launch timing). Mixer + EMPTY pad stores the focused effect into it; Mixer + saved pad runs it while held. Rename, replace, import and export presets in Lighting → Live Performance → Effects (importing never starts an effect).",
    params: [presetSlotSpec, presetModeSpec],
    behaviour: "momentary",
    padLabel: (ctx) => lx(ctx)?.effectPresetBySlot(Number(ctx.params.slot))?.name.slice(0, 6).toUpperCase() ?? "",
    availability: (ctx) => {
      const l = lx(ctx);
      if (!l) return NO_LIGHTING;
      if (!l.effectPresetBySlot(Number(ctx.params.slot)) && ctx.params.mode !== "alt") return "Empty preset pad — hold Mixer and press it to store the focused effect";
      return null;
    },
    feedback: (ctx) => {
      const l = lx(ctx);
      if (!l) return OFF;
      const p = l.effectPresetBySlot(Number(ctx.params.slot));
      if (!p) return dim(NEUTRAL, 0.04);
      const s = l.effectState(p.type, p.id);
      if (s === "queued") return lit(AMBER, "flash");
      if (s === "selection") return lit(p.colour);
      if (s === "running") return dim(p.colour, 0.45);
      return dim(p.colour, 0.2);
    },
    press: (ctx) => {
      const l = lx(ctx);
      if (!l) return;
      const slot = Number(ctx.params.slot);
      const p = l.effectPresetBySlot(slot);
      if (ctx.params.mode === "alt") {
        if (!p) l.captureEffectPreset(slot);
        else l.triggerEffectPreset(slot, { ...holdOpts(ctx), mode: "momentary" });
      } else l.triggerEffectPreset(slot, opts(ctx));
    },
    release: (ctx) => {
      const l = lx(ctx);
      const p = l?.effectPresetBySlot(Number(ctx.params.slot));
      if (l && p && ctx.params.mode === "alt") l.releaseMomentary(null, holdOpts(ctx), p.id);
    },
  });

  add({
    id: "lighting.positionPreset",
    label: "Moving head position preset",
    group: "Lighting",
    description: "A saved position for moving heads (envelope-relative, per head): press recalls it at the launch timing (calibrated heads only, at their speed limit). Mixer + EMPTY pad stores where the selected heads are. Edit, import and export in Lighting → Live Performance → Moving heads (importing never moves anything).",
    params: [presetSlotSpec, posModeSpec],
    behaviour: "press",
    padLabel: (ctx) => lx(ctx)?.positionPresetBySlot(Number(ctx.params.slot))?.name.slice(0, 6).toUpperCase() ?? "",
    availability: (ctx) => {
      const l = lx(ctx);
      if (!l) return NO_LIGHTING;
      if (!l.positionPresetBySlot(Number(ctx.params.slot)) && ctx.params.mode !== "alt") return "Empty position pad — hold Mixer and press it to store where the selected heads are";
      return null;
    },
    feedback: (ctx) => {
      const l = lx(ctx);
      if (!l) return OFF;
      const p = l.positionPresetBySlot(Number(ctx.params.slot));
      if (!p) return dim(NEUTRAL, 0.04);
      if (l.queuedAction(`light:pos:${p.id}`)) return lit(AMBER, "flash");
      return dim("#30e060", 0.4);
    },
    press: (ctx) => {
      const l = lx(ctx);
      if (!l) return;
      const slot = Number(ctx.params.slot);
      if (ctx.params.mode === "alt" && !l.positionPresetBySlot(slot)) l.capturePositionPreset(slot);
      else l.recallPositionPreset(slot, opts(ctx));
    },
  });
}


export type LedFor = (ctx: ActionContext) => LedState;
