/**
 * Mixer pad actions (Phase 2C): virtual faders, switches, resets, steps, meters and FX unit controls, all
 * reading and writing the shared MixerRegistry (core/mixer/registry.ts) or the existing FX catalogue actions —
 * the same state the DDJ-SB, the software mixer and MIDI Learn use. No audio here; LEDs come from state.
 *
 * LED language (docs/user-guides/launchpad-performance-guide.md "Mixer profiles"):
 *   fader      channel colour: lit pads up to the value (the pad it sits on brightest); bipolar faders light
 *              from the centre detent (white when exactly neutral). Bottom pad dim red = the silence pad.
 *   muted      the fader shows in dim red;   automation-owned: violet;   unavailable: dark.
 *   meter      green → amber (−6/−3 dBFS) → red top pad only at full scale (clip, latched); bright pad = peak hold.
 */
import type { ActionContext, PadActionDef, PadActionRegistry, ParamSpec } from "./registry";
import { deckLetterOf, dim, lit, OFF, SEMANTIC } from "./registry";
import type { LedState } from "./types";
import { scaleHex } from "./palette";
import { FADER_PADS, faderCell, pressValue, AMOUNT_FADER, type FaderCell, type FaderSpec } from "../../core/mixer/virtualFader";
import { MIXER_PARAMS, MIXER_RESETS, MIXER_TOGGLES, PARAM_LABELS, TOGGLE_LABELS, type MixerParam, type MixerReset, type MixerToggle } from "../../core/mixer/registry";
import { MIXER_CHANNEL_IDS } from "../../core/mixer/channels";
import { METER_SEGMENTS, segmentColour } from "../../core/mixer/meters";
import { EFFECT_COLOURS, type PadEffect } from "./performanceActions";

/** Automation-owned controls (Auto DJ mid-transition). */
export const AUTOMATION_COLOUR = "#8a3cff";
const MUTED_COLOUR = "#ff1000";
const NEUTRAL_COLOUR = "#ffffff";
const METER_COLOURS = { green: "#00ff30", amber: "#ffa000", red: "#ff0000" } as const;
const TOGGLE_COLOURS: Record<MixerToggle, string> = { mute: "#ff1000", solo: "#40c0ff", pfl: "#ffd000", "kill.high": "#ff3000", "kill.mid": "#ff3000", "kill.low": "#ff3000" };
const PARAM_SHORT: Record<MixerParam, string> = { volume: "VOL", gain: "TRIM", pan: "PAN", "eq.high": "HI", "eq.mid": "MID", "eq.low": "LOW", filter: "FILT", blend: "BLND", position: "XF" };

const CHANNEL_LABELS: Record<string, string> = Object.fromEntries(
  MIXER_CHANNEL_IDS.map((id) => [id, /^deck(\d)$/.test(id) ? `Deck ${deckLetterOf(Number(id.slice(4)) - 1)}` : /^looper\.track(\d)$/.test(id) ? `Loop track ${id.slice(12)}` : ({ sampler: "Sampler", looper: "Live Looper", vocal: "Vocal (monitor)", master: "Master", headphones: "Headphones", crossfader: "Crossfader" } as Record<string, string>)[id] ?? id]),
);

const channelSpec: ParamSpec = { key: "channel", label: "Channel", kind: "choice", choices: MIXER_CHANNEL_IDS, labels: CHANNEL_LABELS, default: "deck1" };
const paramSpec: ParamSpec = { key: "param", label: "Control", kind: "choice", choices: MIXER_PARAMS, labels: PARAM_LABELS, default: "volume" };
const padSpec: ParamSpec = { key: "pad", label: "Pad (0 = bottom)", kind: "choice", choices: [0, 1, 2, 3, 4, 5, 6, 7], default: 7 };
const modeSpec: ParamSpec = { key: "mode", label: "Mode", kind: "choice", choices: ["set", "fine"], labels: { set: "Jump to this pad's value", fine: "Fine step towards it (takes over Auto EQ)" }, default: "set" };
const toggleSpec: ParamSpec = { key: "toggle", label: "Switch", kind: "choice", choices: MIXER_TOGGLES, labels: TOGGLE_LABELS, default: "mute" };
const resetSpec: ParamSpec = { key: "what", label: "Reset", kind: "choice", choices: MIXER_RESETS, labels: { pan: "Pan centre", eq: "EQ flat (all bands)", "eq.high": "EQ high", "eq.mid": "EQ mid", "eq.low": "EQ low", filter: "Filter open", volume: "Volume to full", all: "Channel sound to neutral (EQ, filter, pan)" }, default: "eq" };
const dirSpec: ParamSpec = { key: "direction", label: "Direction", kind: "choice", choices: [1, -1], labels: { "1": "Up / right", "-1": "Down / left" }, default: 1 };
const segmentSpec: ParamSpec = { key: "segment", label: "Segment (0 = bottom)", kind: "choice", choices: [0, 1, 2, 3, 4, 5, 6, 7], default: 0 };
const unitSpec: ParamSpec = { key: "unit", label: "FX unit", kind: "choice", choices: [1, 2], default: 1 };
const fxControlSpec: ParamSpec = { key: "control", label: "Control", kind: "choice", choices: ["mix", "slot1", "slot2", "slot3"], labels: { mix: "Level (dry/wet)", slot1: "Slot 1 parameter", slot2: "Slot 2 parameter", slot3: "Slot 3 parameter" }, default: "mix" };
const slotSpec: ParamSpec = { key: "slot", label: "Slot", kind: "choice", choices: [1, 2, 3], default: 1 };
const slotOpSpec: ParamSpec = { key: "op", label: "Do", kind: "choice", choices: ["toggle", "next", "prev"], labels: { toggle: "On/off", next: "Next effect", prev: "Previous effect" }, default: "toggle" };
const deckSpec: ParamSpec = { key: "deck", label: "Deck", kind: "deck", default: 0 };
const bankSpec: ParamSpec = { key: "bank", label: "Bank", kind: "choice", choices: [1, 2, 3, 4, 5, 6, 7, 8], default: 1 };

const reg = (ctx: ActionContext) => ctx.host.mixer ?? null;
const NO_MIXER = "The mixer isn't available here";
const chan = (ctx: ActionContext) => String(ctx.params.channel);
const fine = (ctx: ActionContext) => ctx.params.mode === "fine";

/** The channel's identity colour: deck colour for decks, fixed colours for the rest. */
export function channelColour(ctx: ActionContext, id: string): string {
  const d = /^deck(\d)$/.exec(id);
  if (d) return ctx.colours.decks[Number(d[1]) - 1] ?? "#ffffff";
  if (id.startsWith("looper")) return "#30e0c0";
  return ({ sampler: "#ff9020", vocal: "#ff50c0", master: "#ffffff", headphones: "#ffd000", crossfader: "#c0c0c0" } as Record<string, string>)[id] ?? "#ffffff";
}

/** Paint one virtual-fader cell (shared with the Stem Mixer). */
export function faderLed(cell: FaderCell, colour: string): LedState {
  switch (cell) {
    case "off":
      return OFF;
    case "fill":
      return dim(colour, 0.35);
    case "cap":
      return lit(colour);
    case "floor":
      return dim(SEMANTIC.warning, 0.1);
    case "floor-active":
      return lit(SEMANTIC.warning);
    case "centre":
      return dim(NEUTRAL_COLOUR, 0.12);
    case "centre-active":
      return lit(scaleHex(NEUTRAL_COLOUR, 0.9));
  }
}

function faderSpecOf(ctx: ActionContext): FaderSpec | null {
  return reg(ctx)?.channel(chan(ctx))?.params[ctx.params.param as MixerParam] ?? null;
}

/** Channel unavailable / control unsupported → dark (null = show it). */
function hidden(ctx: ActionContext, control: MixerParam | MixerToggle | null): boolean {
  const r = reg(ctx);
  const c = r?.channel(chan(ctx));
  if (!r || !c) return true;
  if (control && !(control in c.params) && !c.toggles.includes(control as MixerToggle)) return true;
  return !!r.state(c.id)?.unavailable;
}

export function registerMixerActions(registry: PadActionRegistry): void {
  const add = (def: PadActionDef) => registry.register(def);

  add({
    id: "mixer.fader",
    label: "Mixer fader",
    group: "Mixer",
    description: "One pad of a virtual fader (a column of eight). Unipolar (volume): bottom = silent, top = full (unity — never above). Bipolar (pan, EQ, filter, trim): the two middle pads are the exact centre. 'Fine' moves a small step towards the pad (1 dB for volumes) and may take an EQ band over from Auto EQ.",
    params: [channelSpec, paramSpec, padSpec, modeSpec],
    behaviour: "press",
    padLabel: (ctx) => {
      const c = reg(ctx)?.channel(chan(ctx));
      if (!c) return "";
      const pad = Number(ctx.params.pad);
      if (pad === FADER_PADS - 1) return c.short;
      if (pad === 0) return PARAM_SHORT[ctx.params.param as MixerParam] ?? "";
      return "";
    },
    availability: (ctx) => {
      const r = reg(ctx);
      if (!r) return "The mixer isn't available here";
      return r.blocked(chan(ctx), ctx.params.param as MixerParam, { override: fine(ctx) });
    },
    feedback: (ctx) => {
      const r = reg(ctx);
      const spec = faderSpecOf(ctx);
      if (!r || !spec || hidden(ctx, ctx.params.param as MixerParam)) return OFF;
      const s = r.state(chan(ctx))!;
      const param = ctx.params.param as MixerParam;
      const v = s.values[param] ?? spec.neutral;
      const cell = faderCell(spec, v, Number(ctx.params.pad));
      if (s.disabled?.[param]) return cell === "off" ? OFF : dim("#606060", 0.2);
      if (s.owners[param]) return cell === "off" ? OFF : cell === "fill" || cell === "centre" || cell === "floor" ? dim(AUTOMATION_COLOUR, 0.25) : lit(AUTOMATION_COLOUR);
      const colour = s.toggles.mute ? scaleHex(MUTED_COLOUR, 0.6) : channelColour(ctx, chan(ctx));
      return faderLed(cell, colour);
    },
    press: (ctx) => {
      const r = reg(ctx);
      const spec = faderSpecOf(ctx);
      if (!r || !spec) return;
      const param = ctx.params.param as MixerParam;
      const v = r.state(chan(ctx))?.values[param] ?? spec.neutral;
      r.set(chan(ctx), param, pressValue(spec, v, Number(ctx.params.pad), fine(ctx) ? "fine" : "set"), { override: fine(ctx) });
    },
  });

  add({
    id: "mixer.toggle",
    label: "Mixer switch",
    group: "Mixer",
    description: "Mute, solo (loop tracks), CUE/PFL (decks, 4-output routing) or an EQ kill. Lit = on. The master is never muted or soloed.",
    params: [channelSpec, toggleSpec, { ...modeSpec, labels: { set: "Normal", fine: "Override automation (Auto EQ kills)" } }],
    behaviour: "press",
    padLabel: (ctx) => {
      const c = reg(ctx)?.channel(chan(ctx));
      const t = ctx.params.toggle as MixerToggle;
      return c ? `${c.short} ${t === "pfl" ? "CUE" : t === "mute" ? "M" : t === "solo" ? "S" : t.slice(5).toUpperCase() + "✕"}` : "";
    },
    availability: (ctx) => (reg(ctx) ? reg(ctx)!.blocked(chan(ctx), ctx.params.toggle as MixerToggle, { override: fine(ctx) }) : NO_MIXER),
    feedback: (ctx) => {
      const r = reg(ctx);
      const t = ctx.params.toggle as MixerToggle;
      if (!r || hidden(ctx, t)) return OFF;
      const s = r.state(chan(ctx))!;
      if (s.owners[t]) return s.toggles[t] ? lit(AUTOMATION_COLOUR) : dim(AUTOMATION_COLOUR, 0.25);
      if (s.disabled?.[t] && !s.toggles[t]) return dim("#606060", 0.15);
      return s.toggles[t] ? lit(TOGGLE_COLOURS[t]) : dim(TOGGLE_COLOURS[t], 0.12);
    },
    press: (ctx) => void reg(ctx)?.toggle(chan(ctx), ctx.params.toggle as MixerToggle, { override: fine(ctx) }),
  });

  add({
    id: "mixer.reset",
    label: "Mixer reset",
    group: "Mixer",
    description: "Puts a control back to neutral: pan centre, EQ flat (kills off), filter open. 'Channel sound' resets EQ, filter and pan together but leaves volume and mute alone (no sudden level jump).",
    params: [channelSpec, resetSpec, { ...modeSpec, labels: { set: "Normal", fine: "Override automation (Auto EQ)" } }],
    behaviour: "press",
    padLabel: (ctx) => `${reg(ctx)?.channel(chan(ctx))?.short ?? ""} ↺`,
    availability: (ctx) => (reg(ctx) ? reg(ctx)!.blocked(chan(ctx), null) : NO_MIXER),
    feedback: (ctx) => {
      const r = reg(ctx);
      if (!r || hidden(ctx, null)) return OFF;
      const s = r.state(chan(ctx))!;
      const what = ctx.params.what as MixerReset;
      const v = s.values;
      const off = (k: MixerParam) => v[k] !== undefined && Math.abs(v[k]! - 0.5) > 1e-4;
      const kills = !!(s.toggles["kill.high"] || s.toggles["kill.mid"] || s.toggles["kill.low"]);
      const active = what === "pan" ? off("pan") : what === "filter" ? off("filter") : what === "volume" ? (v.volume ?? 1) < 0.9999 : what === "all" ? off("pan") || off("filter") || off("eq.high") || off("eq.mid") || off("eq.low") || kills : what === "eq" ? off("eq.high") || off("eq.mid") || off("eq.low") || kills : off(what as MixerParam) || !!s.toggles[`kill.${what.slice(3)}` as MixerToggle];
      return active ? lit(NEUTRAL_COLOUR) : dim(NEUTRAL_COLOUR, 0.1);
    },
    press: (ctx) => void reg(ctx)?.reset(chan(ctx), ctx.params.what as MixerReset, { override: fine(ctx) }),
  });

  add({
    id: "mixer.step",
    label: "Mixer step",
    group: "Mixer",
    description: "Moves a control one fader position up or down (pan: left/right; filter: towards high-pass / low-pass). 'Fine' moves a small step instead (1 dB for volumes).",
    params: [channelSpec, paramSpec, dirSpec, modeSpec],
    behaviour: "press",
    padLabel: (ctx) => `${reg(ctx)?.channel(chan(ctx))?.short ?? ""} ${PARAM_SHORT[ctx.params.param as MixerParam] ?? ""}${Number(ctx.params.direction) > 0 ? "▲" : "▼"}`,
    availability: (ctx) => (reg(ctx) ? reg(ctx)!.blocked(chan(ctx), ctx.params.param as MixerParam, { override: fine(ctx) }) : NO_MIXER),
    feedback: (ctx) => {
      const r = reg(ctx);
      const spec = faderSpecOf(ctx);
      if (!r || !spec || hidden(ctx, ctx.params.param as MixerParam)) return OFF;
      const s = r.state(chan(ctx))!;
      const v = s.values[ctx.params.param as MixerParam] ?? spec.neutral;
      const dir = Number(ctx.params.direction);
      const atEnd = dir > 0 ? v >= spec.positions[FADER_PADS - 1] - 1e-4 : v <= spec.positions[0] + 1e-4;
      if (s.owners[ctx.params.param as MixerParam]) return dim(AUTOMATION_COLOUR, 0.3);
      return atEnd ? dim(channelColour(ctx, chan(ctx)), 0.06) : dim(channelColour(ctx, chan(ctx)), 0.4);
    },
    press: (ctx) => {
      const r = reg(ctx);
      const spec = faderSpecOf(ctx);
      if (!r || !spec) return;
      const param = ctx.params.param as MixerParam;
      const v = r.state(chan(ctx))?.values[param] ?? spec.neutral;
      const dir = Number(ctx.params.direction) > 0 ? 1 : -1;
      let next: number;
      if (fine(ctx)) next = spec.nudge(v, dir);
      else {
        // The next fader position in that direction (bipolar: the centre is one position).
        const steps = [...new Set(spec.positions)];
        next = dir > 0 ? steps.find((p) => p > v + 1e-4) ?? v : [...steps].reverse().find((p) => p < v - 1e-4) ?? v;
      }
      r.set(chan(ctx), param, next, { override: fine(ctx) });
    },
  });

  add({
    id: "mixer.meter",
    label: "Level meter",
    group: "Mixer",
    description: "One segment of a channel's level meter (a column of eight, dBFS). Green, amber from −6 dBFS, the top pad red only when the signal reaches full scale (clipping). The bright pad is the peak hold. Pressing it only clears that channel's peak hold and clip light — it never changes audio.",
    params: [channelSpec, segmentSpec],
    behaviour: "press",
    live: true,
    padLabel: (ctx) => (Number(ctx.params.segment) === METER_SEGMENTS - 1 ? reg(ctx)?.channel(chan(ctx))?.short ?? "" : ""),
    availability: (ctx) => {
      const r = reg(ctx);
      const c = r?.channel(chan(ctx));
      if (!r || !c) return "The mixer isn't available here";
      if (!c.meter) return `${c.label} has no level meter`;
      return r.state(c.id)?.unavailable ?? null;
    },
    feedback: (ctx) => {
      const r = reg(ctx);
      const c = r?.channel(chan(ctx));
      if (!r || !c?.meter || r.state(c.id)?.unavailable) return OFF;
      const m = ctx.host.meters?.reading(c.id);
      const seg = Number(ctx.params.segment);
      if (!m) return OFF;
      if (seg === METER_SEGMENTS - 1) return m.clip ? lit(METER_COLOURS.red) : OFF;
      const colour = METER_COLOURS[segmentColour(seg)];
      if (seg < m.lit) return dim(colour, 0.55);
      if (seg === m.peakSeg) return lit(colour);
      return seg === 0 ? dim(METER_COLOURS.green, 0.06) : OFF; // faint base: the meter is live
    },
    press: (ctx) => ctx.host.meters?.resetPeaks(chan(ctx)),
  });

  add({
    id: "mixer.meter.reset",
    label: "Reset peak holds",
    group: "Mixer",
    description: "Clears every meter's peak hold and clip light. Never changes audio.",
    params: [],
    behaviour: "press",
    padLabel: () => "PK ↺",
    availability: (ctx) => (ctx.host.meters ? null : "Meters aren't available here"),
    feedback: (ctx) => (ctx.host.meters ? dim(NEUTRAL_COLOUR, 0.2) : OFF),
    press: (ctx) => ctx.host.meters?.resetPeaks(),
  });

  // ───────────── FX units (the existing two units; nothing per channel that doesn't exist) ─────────────

  const unit = (ctx: ActionContext) => Number(ctx.params.unit) - 1;
  const fxView = (ctx: ActionContext) => ctx.host.fx?.(unit(ctx)) ?? null;
  const fxBlocked = (ctx: ActionContext): string | null => {
    const f = fxView(ctx);
    if (!f) return "That FX unit doesn't exist";
    return f.owner;
  };
  const fxValue = (ctx: ActionContext): number => {
    const f = fxView(ctx)!;
    const c = String(ctx.params.control);
    return c === "mix" ? f.mix : f.slots[Number(c.slice(4)) - 1]?.param ?? 0.5;
  };
  const fxUnitColour = (ctx: ActionContext) => (unit(ctx) === 0 ? "#00c8ff" : "#ff60c0");

  add({
    id: "mixer.fx.fader",
    label: "FX unit fader",
    group: "Mixer FX",
    description: "One pad of a virtual fader for an FX unit's level (dry/wet) or a slot's parameter. The unit is shared by every deck assigned to it — see the assignment pads.",
    params: [unitSpec, fxControlSpec, padSpec, modeSpec],
    behaviour: "press",
    padLabel: (ctx) => (Number(ctx.params.pad) === FADER_PADS - 1 ? `FX${ctx.params.unit} ${ctx.params.control === "mix" ? "LVL" : `P${String(ctx.params.control).slice(4)}`}` : ""),
    availability: fxBlocked,
    feedback: (ctx) => {
      const f = fxView(ctx);
      if (!f) return OFF;
      const cell = faderCell(AMOUNT_FADER, fxValue(ctx), Number(ctx.params.pad));
      if (f.owner) return cell === "off" ? OFF : dim(AUTOMATION_COLOUR, cell === "cap" ? 1 : 0.25);
      return cell === "floor" ? dim(fxUnitColour(ctx), 0.08) : cell === "floor-active" ? lit(fxUnitColour(ctx)) : faderLed(cell, fxUnitColour(ctx));
    },
    press: (ctx) => {
      const v = pressValue(AMOUNT_FADER, fxValue(ctx), Number(ctx.params.pad), fine(ctx) ? "fine" : "set");
      const c = String(ctx.params.control);
      ctx.host.dispatch(c === "mix" ? `fx.unit${ctx.params.unit}.mix` : `fx.unit${ctx.params.unit}.${c}.param`, v);
    },
  });

  add({
    id: "mixer.fx.slot",
    label: "FX slot",
    group: "Mixer FX",
    description: "An FX unit slot: on/off, or choose the next/previous effect. Affects every deck the unit is assigned to.",
    params: [unitSpec, slotSpec, slotOpSpec],
    behaviour: "press",
    padLabel: (ctx) => {
      const s = fxView(ctx)?.slots[Number(ctx.params.slot) - 1];
      if (!s) return "";
      return ctx.params.op === "toggle" ? s.type.slice(0, 5).toUpperCase() : ctx.params.op === "next" ? "FX ▶" : "◀ FX";
    },
    availability: fxBlocked,
    feedback: (ctx) => {
      const f = fxView(ctx);
      const s = f?.slots[Number(ctx.params.slot) - 1];
      if (!f || !s) return OFF;
      const colour = EFFECT_COLOURS[s.type as PadEffect] ?? fxUnitColour(ctx);
      if (f.owner) return s.on ? lit(AUTOMATION_COLOUR) : dim(AUTOMATION_COLOUR, 0.2);
      if (ctx.params.op !== "toggle") return dim(colour, 0.25);
      return s.on ? lit(colour) : dim(colour, 0.14);
    },
    press: (ctx) => void ctx.host.dispatch(`fx.unit${ctx.params.unit}.slot${ctx.params.slot}.${ctx.params.op}`, 1),
  });

  add({
    id: "mixer.fx.assign",
    label: "FX unit assignment",
    group: "Mixer FX",
    description: "Which decks feed an FX unit (lit = assigned). One unit serves every deck assigned to it at once.",
    params: [unitSpec, deckSpec],
    behaviour: "press",
    padLabel: (ctx) => `FX${ctx.params.unit}→${deckLetterOf(Number(ctx.params.deck))}`,
    availability: (ctx) => {
      const d = Number(ctx.params.deck);
      if (d >= ctx.host.deckCount) return `Deck ${deckLetterOf(d)} doesn't exist`;
      if (!ctx.host.deckInWorkspace(d)) return `Deck ${deckLetterOf(d)} is hidden in 2 DECK mode`;
      return fxBlocked(ctx);
    },
    feedback: (ctx) => {
      const f = fxView(ctx);
      const d = Number(ctx.params.deck);
      if (!f || d >= ctx.host.deckCount || !ctx.host.deckInWorkspace(d)) return OFF;
      const colour = ctx.colours.decks[d] ?? "#ffffff";
      if (f.owner) return f.decks[d] ? lit(AUTOMATION_COLOUR) : dim(AUTOMATION_COLOUR, 0.15);
      return f.decks[d] ? lit(colour) : dim(colour, 0.1);
    },
    press: (ctx) => void ctx.host.dispatch(`fx.unit${ctx.params.unit}.assign.deck${Number(ctx.params.deck) + 1}`, 1),
  });

  add({
    id: "mixer.fx.target",
    label: "FX unit target",
    group: "Mixer FX",
    description: "Cycles what the unit takes from its decks: the whole deck, or one stem (send effects only). Lit in the stem's colour while targeted at a stem.",
    params: [unitSpec],
    behaviour: "press",
    padLabel: (ctx) => {
      const t = fxView(ctx)?.target ?? "deck";
      return t === "deck" ? "DECK" : t.slice(0, 5).toUpperCase();
    },
    availability: fxBlocked,
    feedback: (ctx) => {
      const f = fxView(ctx);
      if (!f) return OFF;
      const k = ["vocals", "drums", "bass", "instruments"].indexOf(f.target);
      return k >= 0 ? lit(ctx.colours.stems[k] ?? "#ffffff") : dim(NEUTRAL_COLOUR, 0.2);
    },
    press: (ctx) => void ctx.host.dispatch(`fx.unit${ctx.params.unit}.target.next`, 1),
  });

  add({
    id: "mixer.fx.beats",
    label: "FX beat length",
    group: "Mixer FX",
    description: "Longer or shorter beat-synced time (echo/delay/gate/roll).",
    params: [unitSpec, dirSpec],
    behaviour: "press",
    padLabel: (ctx) => `${fxView(ctx)?.beats ?? ""}♩${Number(ctx.params.direction) > 0 ? "+" : "−"}`,
    availability: fxBlocked,
    feedback: (ctx) => (fxView(ctx) ? dim(fxUnitColour(ctx), 0.3) : OFF),
    press: (ctx) => void ctx.host.dispatch(`fx.unit${ctx.params.unit}.beats.${Number(ctx.params.direction) > 0 ? "next" : "prev"}`, 1),
  });

  add({
    id: "mixer.fx.reset",
    label: "FX unit reset",
    group: "Mixer FX",
    description: "Every slot off, level and parameters to default. Performance effects held on decks are released first, so borrowed slots are put back. Effect choices and deck assignment stay.",
    params: [unitSpec],
    behaviour: "press",
    padLabel: (ctx) => `FX${ctx.params.unit} ↺`,
    availability: fxBlocked,
    feedback: (ctx) => {
      const f = fxView(ctx);
      if (!f) return OFF;
      return f.slots.some((s) => s.on) ? lit(NEUTRAL_COLOUR) : dim(NEUTRAL_COLOUR, 0.1);
    },
    press: (ctx) => void ctx.host.dispatch(`fx.unit${ctx.params.unit}.reset`, 1),
  });

  add({
    id: "controller.bank.select",
    label: "Select bank",
    group: "Controller",
    description: "Shows one page (bank) of the current profile — e.g. the EQ Mixer's High / Mid / Low pages.",
    params: [bankSpec],
    behaviour: "press",
    padLabel: (ctx) => `PAGE ${ctx.params.bank}`,
    availability: (ctx) => (Number(ctx.params.bank) > ctx.nav.bankCount ? "This profile has no such bank" : null),
    feedback: (ctx) => (Number(ctx.params.bank) > ctx.nav.bankCount ? OFF : ctx.nav.bank === Number(ctx.params.bank) - 1 ? lit(SEMANTIC.navActive) : lit(SEMANTIC.navIdle)),
    press: (ctx) => void ctx.nav.selectBank(Number(ctx.params.bank) - 1),
  });
}
