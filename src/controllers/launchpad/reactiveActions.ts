/**
 * Music-reactive lighting pad actions (Phase L3): spectrum bands, mapping targets, audio sources, stem → group
 * mappings, Reactive Mixer faders, response curves, mapping presets, the Lighting Director (mode, style, energy,
 * palette, effect family, permissions, accept / reject / next / hold / release) and musical-structure looks.
 *
 * Every action calls the shared IntelligentLighting controller (src/lighting/intelligence) — the Virtual Launchpad
 * and the hardware run the same code. None of them arms output, leaves preview or clears blackout.
 *
 * LED language (docs/user-guides/launchpad-lighting-guide.md, "Music-reactive pads"):
 *   band / stem / source   their own colour; bright = selected or mapping on; pulsing = mapping on and signal present
 *   stem unavailable       dim red = unsupported / failed · amber flashing = preparing · dim = not prepared / no track
 *   Director mode          white Manual · cyan Suggest · amber Assisted · green Automatic (bright = current)
 *   accept                 flashing green while a suggestion waits      hold   amber while held
 *   override release       violet while manual overrides are active     faders  the shared virtual-fader cells
 */
import type { ActionContext, PadActionDef, PadActionRegistry, ParamSpec } from "./registry";
import { dim, lit, OFF, SEMANTIC } from "./registry";
import { faderCell, pressValue, type FaderSpec } from "../../core/mixer/virtualFader";
import { faderLed } from "./mixerActions";
import { ALL_GROUP, type LightingPerformance } from "../../lighting/performance/LightingPerformance";
import { BUILT_IN_PALETTES, findPalette } from "../../lighting/performance/colours";
import { DIRECTOR_PALETTES, ENERGY_BIAS_STEPS, RX_FADERS, RX_FADER_LABELS, type IntelligentLighting, type RxFaderKey } from "../../lighting/intelligence/IntelligentLighting";
import { BUILT_IN_MAPPING_PRESETS, RESPONSE_STEPS } from "../../lighting/intelligence/mapping";
import {
  AUDIO_SOURCES,
  AUDIO_SOURCE_LABELS,
  AUDIO_SOURCE_SHORT,
  BAND_COLOURS,
  BAND_IDS,
  BAND_LABELS,
  BAND_SHORT,
  DIRECTOR_MODES,
  MAPPING_TARGETS,
  PERMISSIONS,
  SECTION_LABELS,
  SECTION_NAMES,
  SECTION_SHORT,
  STEM_IDS,
  STEM_LABEL,
  TARGET_LABELS,
  TARGET_SHORT,
  type AudioSourceId,
  type BandId,
  type DirectorMode,
  type MappingTarget,
  type Permission,
  type SectionLabel,
  type StemId,
} from "../../lighting/intelligence/types";

const AMBER = SEMANTIC.queued;
const RED = SEMANTIC.warning;
const GREEN = "#00ff30";
const NEUTRAL = "#ffffff";
const CYAN = "#00e0ff";
const VIOLET = "#8a3cff";
const NO_INTEL = "Music-reactive lighting isn't available here";
const NO_FIXTURES = "No fixtures patched — add them in Lighting → Fixtures & Patch";

/** The controller; showing or pressing a reactive pad keeps the analysis running for a few seconds (live LEDs). */
const ix = (ctx: ActionContext): IntelligentLighting | null => {
  const i = ctx.host.intel ?? null;
  i?.touch();
  return i;
};
const lx = (ctx: ActionContext): LightingPerformance | null => ctx.host.lighting ?? null;
const ownerOf = (ctx: ActionContext) => (ctx.source === "hardware" ? "launchpad:hardware" : "launchpad:virtual");
const report = (ctx: ActionContext, why: string | null | void) => {
  if (why) ix(ctx)?.say(why);
};
const needFixtures = (ctx: ActionContext): string | null => {
  const i = ix(ctx);
  const l = lx(ctx);
  if (!i || !l) return NO_INTEL;
  return l.fixtures().length ? null : NO_FIXTURES;
};

export const MODE_COLOURS: Record<DirectorMode, string> = { manual: NEUTRAL, suggest: CYAN, assisted: AMBER, automatic: GREEN };
const MODE_SHORT: Record<DirectorMode, string> = { manual: "MANUAL", suggest: "SUGGEST", assisted: "ASSIST", automatic: "AUTO" };
export const SECTION_COLOURS: Record<SectionLabel, string> = {
  intro: "#3070ff",
  verse: "#ffb060",
  preChorus: "#ffd040",
  chorus: "#ff60c0",
  build: "#ff8020",
  drop: "#ff2040",
  breakdown: "#40c0ff",
  bridge: "#a070ff",
  instrumental: "#30e090",
  outro: "#6060a0",
  unknown: "#404040",
};
const PERM_LABELS: Record<Permission, string> = { colour: "Colour", dimmer: "Brightness", effects: "Effects & intensity", scenes: "Scenes", movement: "Movement (calibrated heads only)" };
const PERM_SHORT: Record<Permission, string> = { colour: "COLOUR", dimmer: "BRIGHT", effects: "EFFECTS", scenes: "SCENES", movement: "MOVE" };
const FAMILIES = ["auto", "colour", "brightness", "combined", "movement"] as const;
type Family = (typeof FAMILIES)[number];
const FAMILY_COLOURS: Record<Family, string> = { auto: NEUTRAL, colour: "#ff60c0", brightness: "#ffd060", combined: "#ff8020", movement: "#30e060" };

// ───────────── param specs ─────────────
const bandSpec: ParamSpec = { key: "band", label: "Frequency band", kind: "choice", choices: BAND_IDS, labels: BAND_LABELS, default: "bass" };
const bandModeSpec: ParamSpec = { key: "mode", label: "Press", kind: "choice", choices: ["select", "add"], labels: { select: "Select the band (for ADD)", add: "Select and add / toggle the mapping on the selection" }, default: "select" };
const targetSpec: ParamSpec = { key: "target", label: "Lighting parameter", kind: "choice", choices: MAPPING_TARGETS, labels: TARGET_LABELS, default: "dimmer" };
const targetModeSpec: ParamSpec = {
  key: "mode",
  label: "Press",
  kind: "choice",
  choices: ["select", "focused", "stem"],
  labels: { select: "Select the parameter (for ADD)", focused: "Change the focused mapping's parameter", stem: "Parameter for new stem mappings" },
  default: "select",
};
const sourceSpec: ParamSpec = { key: "source", label: "Audio source", kind: "choice", choices: AUDIO_SOURCES, labels: AUDIO_SOURCE_LABELS, default: "master" };
const sourceScopeSpec: ParamSpec = { key: "scope", label: "Applies to", kind: "choice", choices: ["global", "focused"], labels: { global: "Lighting analysis source (all mappings)", focused: "The focused mapping only" }, default: "global" };
const stemSpec: ParamSpec = { key: "stem", label: "Stem", kind: "choice", choices: STEM_IDS, labels: STEM_LABEL, default: "drums" };
const groupSpec: ParamSpec = { key: "group", label: "Group pad (0 = All)", kind: "choice", choices: Array.from({ length: 65 }, (_, i) => i), default: 1 };
const bankSpec: ParamSpec = { key: "bank", label: "Group pad numbering", kind: "choice", choices: ["bank", "fixed"], labels: { bank: "Position in the current group bank", fixed: "Fixed group pad number" }, default: "bank" };
const stemModeSpec: ParamSpec = { key: "mode", label: "Press", kind: "choice", choices: ["latch", "hold"], labels: { latch: "Toggle the stem → group mapping", hold: "Run while held (momentary)" }, default: "latch" };
const faderKeys = Object.keys(RX_FADERS) as RxFaderKey[];
const faderKeySpec: ParamSpec = { key: "key", label: "Setting", kind: "choice", choices: faderKeys, labels: RX_FADER_LABELS, default: "sensitivity" };
const padSpec: ParamSpec = { key: "pad", label: "Pad (0 = bottom)", kind: "choice", choices: [0, 1, 2, 3, 4, 5, 6, 7], default: 7 };
const fineSpec: ParamSpec = { key: "mode", label: "Mode", kind: "choice", choices: ["set", "fine"], labels: { set: "Jump to this pad's value", fine: "Small step towards it" }, default: "set" };
const stepSpec: ParamSpec = { key: "step", label: "Response (0 = instant … 7 = slowest)", kind: "choice", choices: [0, 1, 2, 3, 4, 5, 6, 7], default: 3 };
const presetSpec: ParamSpec = { key: "slot", label: "Mapping preset (built-ins first, then yours)", kind: "choice", choices: Array.from({ length: 24 }, (_, i) => i + 1), default: 1 };
const modeSpec: ParamSpec = { key: "mode", label: "Director mode", kind: "choice", choices: DIRECTOR_MODES, labels: { manual: "Manual", suggest: "Suggest", assisted: "Assisted", automatic: "Automatic" }, default: "manual" };
const styleSpec: ParamSpec = { key: "slot", label: "Lighting style (built-ins first, then yours)", kind: "choice", choices: Array.from({ length: 32 }, (_, i) => i + 1), default: 1 };
const paletteSlotSpec: ParamSpec = { key: "slot", label: "Director palette (0 = the style's own)", kind: "choice", choices: Array.from({ length: DIRECTOR_PALETTES.length + 1 }, (_, i) => i), default: 0 };
const familySpec: ParamSpec = { key: "family", label: "Effect family", kind: "choice", choices: FAMILIES, labels: { auto: "The style's own", colour: "Colour effects", brightness: "Brightness effects", combined: "Combined effects", movement: "Movement (calibrated heads)" }, default: "auto" };
const permSpec: ParamSpec = { key: "perm", label: "Director may change", kind: "choice", choices: PERMISSIONS, labels: PERM_LABELS, default: "colour" };
const sectionSpec: ParamSpec = { key: "section", label: "Musical section", kind: "choice", choices: SECTION_LABELS.filter((s) => s !== "unknown"), labels: SECTION_NAMES, default: "chorus" };
const assignWhatSpec: ParamSpec = { key: "what", label: "Assign", kind: "choice", choices: ["scene", "effect", "palette"], labels: { scene: "Scene (by scene pad)", effect: "Effect preset (by preset pad)", palette: "Palette (built-in order)" }, default: "scene" };
const slotSpec: ParamSpec = { key: "slot", label: "Slot", kind: "choice", choices: Array.from({ length: 64 }, (_, i) => i + 1), default: 1 };
const timingSpec: ParamSpec = { key: "timing", label: "Change on", kind: "choice", choices: ["immediate", "beat", "bar", "phrase"], labels: { immediate: "Immediately", beat: "Next beat", bar: "Next bar", phrase: "Next phrase" }, default: "bar" };
const deckSpec: ParamSpec = { key: "deck", label: "Structure from", kind: "choice", choices: [-1, 0, 1, 2, 3], labels: { "-1": "Automatic (the master / audible deck)", "0": "Deck A", "1": "Deck B", "2": "Deck C", "3": "Deck D" }, default: -1 };

const REACTIVE_CONTROLS = [
  "toggle",
  "enable",
  "disable",
  "add",
  "mapping.next",
  "mapping.prev",
  "mapping.toggle",
  "mapping.remove",
  "mapping.reset",
  "mapping.duplicate",
  "mapping.savePreset",
  "stems.prepare",
  "override.release",
  "override.release.all",
  "override.hold",
] as const;
type ReactiveControl = (typeof REACTIVE_CONTROLS)[number];
const REACTIVE_CONTROL_LABELS: Record<ReactiveControl, string> = {
  toggle: "Reactive mappings on/off",
  enable: "Reactive mappings on",
  disable: "Reactive mappings off",
  add: "Add the selected band → parameter mapping on the selection (press again: off)",
  "mapping.next": "Focus the next mapping",
  "mapping.prev": "Focus the previous mapping",
  "mapping.toggle": "Focused mapping on/off",
  "mapping.remove": "Remove the focused mapping",
  "mapping.reset": "Reset the focused mapping's response to defaults",
  "mapping.duplicate": "Duplicate the focused mapping",
  "mapping.savePreset": "Save the focused mapping as a preset",
  "stems.prepare": "Prepare stems for the master deck (uses the existing STEMS service)",
  "override.release": "Release manual overrides on the selection (automation resumes)",
  "override.release.all": "Release all manual overrides",
  "override.hold": "Hold the selection manually (automation keeps off it)",
};
const REACTIVE_CONTROL_SHORT: Record<ReactiveControl, string> = {
  toggle: "REACT",
  enable: "RX ON",
  disable: "RX OFF",
  add: "ADD",
  "mapping.next": "MAP ▶",
  "mapping.prev": "◀ MAP",
  "mapping.toggle": "MAP ON",
  "mapping.remove": "REMOVE",
  "mapping.reset": "RESET",
  "mapping.duplicate": "DUPL",
  "mapping.savePreset": "SAVE",
  "stems.prepare": "PREP",
  "override.release": "OVR REL",
  "override.release.all": "OVR ALL",
  "override.hold": "OVR HOLD",
};
const DIRECTOR_CONTROLS = ["accept", "reject", "next", "hold", "release"] as const;
type DirectorControl = (typeof DIRECTOR_CONTROLS)[number];
const DIRECTOR_CONTROL_LABELS: Record<DirectorControl, string> = {
  accept: "Accept the suggested look",
  reject: "Reject the suggestion",
  next: "Next suggested look",
  hold: "Hold the current look (automation frozen) on/off",
  release: "Release automation (the Director's effects stop; your overrides stay)",
};
const DIRECTOR_CONTROL_SHORT: Record<DirectorControl, string> = { accept: "ACCEPT", reject: "REJECT", next: "NEXT", hold: "HOLD", release: "RELEASE" };
const STRUCT_CONTROLS = ["prev", "next", "confirm", "apply", "clear"] as const;
type StructControl = (typeof STRUCT_CONTROLS)[number];
const STRUCT_CONTROL_LABELS: Record<StructControl, string> = {
  prev: "Previous section (selection)",
  next: "Next section (selection)",
  confirm: "Correct the section at the playhead to the selected one (saved with the track)",
  apply: "Apply the selected section's look now",
  clear: "Clear the selected section's look",
};
const STRUCT_CONTROL_SHORT: Record<StructControl, string> = { prev: "◀ SECT", next: "SECT ▶", confirm: "CONFIRM", apply: "APPLY", clear: "CLEAR" };
const reactiveControlSpec: ParamSpec = { key: "control", label: "Control", kind: "choice", choices: REACTIVE_CONTROLS, labels: REACTIVE_CONTROL_LABELS, default: "toggle" };
const directorControlSpec: ParamSpec = { key: "control", label: "Control", kind: "choice", choices: DIRECTOR_CONTROLS, labels: DIRECTOR_CONTROL_LABELS, default: "accept" };
const structControlSpec: ParamSpec = { key: "control", label: "Control", kind: "choice", choices: STRUCT_CONTROLS, labels: STRUCT_CONTROL_LABELS, default: "apply" };

// ───────────── helpers ─────────────
const groupIdOf = (ctx: ActionContext, l: LightingPerformance): string | null => {
  const g = Number(ctx.params.group);
  if (g === 0) return ALL_GROUP;
  const slot = ctx.params.bank === "fixed" ? g : l.bankSlot(g - 1);
  return l.groupBySlot(slot)?.id ?? null;
};
const groupShort = (l: LightingPerformance, id: string) => (id === ALL_GROUP ? "ALL" : (l.groups().find((g) => g.id === id)?.name ?? "").slice(0, 6).toUpperCase());

/** FaderSpec for a Reactive Mixer column (the configured steps, bottom → top). */
export function rxFaderSpec(key: RxFaderKey): FaderSpec {
  const pos = RX_FADERS[key] as readonly number[];
  const lo = pos[0];
  const hi = pos[pos.length - 1];
  const step = (hi - lo) / 64;
  const isMs = key === "attackMs" || key === "releaseMs";
  return {
    id: `rx:${key}`,
    label: RX_FADER_LABELS[key],
    kind: "unipolar",
    positions: pos,
    neutral: pos[Math.floor(pos.length / 2)],
    nudge: (v, d) => {
      const n = Math.max(lo, Math.min(hi, v + d * step));
      return key === "priority" ? Math.round(n) : isMs ? Math.round(n) : Math.round(n * 1000) / 1000;
    },
    describe: (v) => (isMs ? `${Math.round(v)} ms` : key === "priority" ? String(Math.round(v)) : `${Math.round(v * 100)}%`),
  };
}
const FADER_COLOURS: Record<RxFaderKey, string> = {
  sensitivity: "#ff6020",
  depth: "#ffd060",
  attackMs: "#30ff90",
  releaseMs: "#20d0ff",
  smoothing: "#4070ff",
  threshold: "#c060ff",
  movement: "#30e060",
  master: "#ffffff",
  outMin: "#ff8040",
  outMax: "#ffc040",
  inMin: "#40a0ff",
  inMax: "#60e0ff",
  priority: "#ff60c0",
};
const FADER_SHORT: Record<RxFaderKey, string> = {
  sensitivity: "SENS",
  depth: "INTENS",
  attackMs: "ATTACK",
  releaseMs: "RELEASE",
  smoothing: "SMOOTH",
  threshold: "THRESH",
  movement: "MOVE",
  master: "RX MST",
  outMin: "OUT MIN",
  outMax: "OUT MAX",
  inMin: "IN MIN",
  inMax: "IN MAX",
  priority: "PRIO",
};
const paletteColour = (l: LightingPerformance | null, id: string | null | undefined) => (id && l ? findPalette(id, l.config.palettes)?.colours[0] : undefined) ?? NEUTRAL;
const stemColour = (ctx: ActionContext, s: StemId) => ctx.colours.stems[STEM_IDS.indexOf(s)] ?? NEUTRAL;

export function registerReactiveActions(registry: PadActionRegistry): void {
  const add = (def: PadActionDef) => registry.register(def);

  // ───────────── spectrum ─────────────
  add({
    id: "lighting.reactive.band",
    label: "Reactive: frequency band",
    group: "Lighting reactive",
    description: "Selects a frequency band (sub-bass … air) for the next ADD; 'add' mode also adds (or toggles) the band → parameter mapping on the selected fixtures. Bright = selected; pulsing = a mapping from this band is on. The pad brightness follows the band level while analysis runs.",
    params: [bandSpec, bandModeSpec],
    behaviour: "press",
    live: true,
    padLabel: (ctx) => BAND_SHORT[ctx.params.band as BandId] ?? "",
    availability: (ctx) => (ix(ctx) ? null : NO_INTEL),
    feedback: (ctx) => {
      const i = ix(ctx);
      const b = ctx.params.band as BandId;
      if (!i || !BAND_COLOURS[b]) return OFF;
      const colour = BAND_COLOURS[b];
      if (i.draft.band === b) return lit(colour, i.bandMapping(b) ? "pulse" : "static");
      if (i.bandMapping(b)) return lit(colour, "pulse");
      const lvl = i.analysis.frame?.bands[b]?.level ?? 0;
      return dim(colour, 0.08 + 0.3 * lvl);
    },
    press: (ctx) => {
      const i = ix(ctx);
      const b = ctx.params.band as BandId;
      if (!i || !BAND_LABELS[b]) return;
      i.draft = { ...i.draft, band: b };
      if (ctx.params.mode === "add") report(ctx, i.addFromDraft());
      else i.emit("change", undefined);
    },
  });

  add({
    id: "lighting.reactive.target",
    label: "Reactive: lighting parameter",
    group: "Lighting reactive",
    description: "Chooses what a reactive mapping drives: brightness, colour intensity, hue, palette position, white, amber, UV (within the UV limit), zoom, focus, iris, frost, effect intensity, effect speed (never past the safe rate) or movement size (calibrated heads only). 'select' sets it for the next ADD; 'focused' changes the focused mapping; 'stem' sets it for new stem mappings.",
    params: [targetSpec, targetModeSpec],
    behaviour: "press",
    padLabel: (ctx) => TARGET_SHORT[ctx.params.target as MappingTarget] ?? "",
    availability: (ctx) => {
      const i = ix(ctx);
      if (!i) return NO_INTEL;
      if (ctx.params.mode === "focused" && !i.focused()) return "No mapping focused — add one first";
      return null;
    },
    feedback: (ctx) => {
      const i = ix(ctx);
      const t = ctx.params.target as MappingTarget;
      if (!i) return OFF;
      const colour = t === "movement" ? "#30e060" : t === "uv" ? VIOLET : t.startsWith("fx") ? "#ff8020" : "#ffd060";
      const on = ctx.params.mode === "focused" ? i.focused()?.target === t : ctx.params.mode === "stem" ? (i.draft.stemTarget ?? null) === t : i.draft.target === t;
      return on ? lit(colour) : dim(colour, 0.15);
    },
    press: (ctx) => {
      const i = ix(ctx);
      const t = ctx.params.target as MappingTarget;
      if (!i || !TARGET_LABELS[t]) return;
      if (ctx.params.mode === "focused") report(ctx, i.patchFocused({ target: t }));
      else {
        i.draft = ctx.params.mode === "stem" ? { ...i.draft, stemTarget: i.draft.stemTarget === t ? null : t } : { ...i.draft, target: t };
        i.emit("change", undefined);
      }
    },
  });

  add({
    id: "lighting.reactive.source",
    label: "Reactive: audio source",
    group: "Lighting reactive",
    description: "The audio the lighting analysis listens to: master output (default — what the audience hears), a deck, the tempo-master deck, the dominant audible deck, all audible decks combined, Sampler + Production Studio (one shared bus), Looper or the external input (microphone). Deck sources follow the channel fader and crossfader: a faded-out deck doesn't drive the lights. Headphone cue audio is never used. 'focused' sets the source for the focused mapping only. Red = no signal path for this source.",
    params: [sourceSpec, sourceScopeSpec],
    behaviour: "press",
    padLabel: (ctx) => AUDIO_SOURCE_SHORT[ctx.params.source as AudioSourceId] ?? "",
    availability: (ctx) => {
      const i = ix(ctx);
      if (!i) return NO_INTEL;
      if (ctx.params.scope === "focused" && !i.focused()) return "No mapping focused — add one first";
      return null;
    },
    feedback: (ctx) => {
      const i = ix(ctx);
      const s = ctx.params.source as AudioSourceId;
      if (!i) return OFF;
      const chosen = ctx.params.scope === "focused" ? (i.focused()?.source.audio ?? i.config.source) === s : i.config.source === s;
      const f = i.analysis.frame;
      if (chosen && f && f.source === s && f.sourceIssue) return lit(RED, "flash");
      return chosen ? lit(CYAN) : dim(CYAN, 0.12);
    },
    press: (ctx) => {
      const i = ix(ctx);
      const s = ctx.params.source as AudioSourceId;
      if (!i || !AUDIO_SOURCE_LABELS[s]) return;
      if (ctx.params.scope === "focused") {
        const m = i.focused();
        if (m) report(ctx, i.saveMapping({ ...m, source: { ...m.source, audio: s === i.config.source ? null : s } }));
      } else i.setSource(s);
    },
  });

  // ───────────── stems ─────────────
  add({
    id: "lighting.reactive.stem",
    label: "Reactive: stem → group",
    group: "Lighting reactive",
    description: "Drives a fixture group from a separated stem (vocals, drums, bass, instruments) of the playing decks — the STEMS service's own data, never a second separation. Latch toggles the mapping; hold runs it while held. A stem only drives lights while it's audible (mute, solo, stem volume, channel fader and crossfader count) unless the analysis is set to 'raw'. Dim red = stems unsupported / failed; amber flashing = preparing; dim = not prepared (prepare them with PREP). Colours = the app's stem colours.",
    params: [stemSpec, groupSpec, bankSpec, stemModeSpec],
    behaviour: "momentary",
    live: true,
    padLabel: (ctx) => {
      const l = lx(ctx);
      const id = l ? groupIdOf(ctx, l) : null;
      return l && id ? groupShort(l, id) : "";
    },
    availability: (ctx) => {
      const why = needFixtures(ctx);
      if (why) return why;
      return groupIdOf(ctx, lx(ctx)!) ? null : "No fixture group on this pad (create groups in Lighting → Live Performance)";
    },
    feedback: (ctx) => {
      const i = ix(ctx);
      const l = lx(ctx);
      const s = ctx.params.stem as StemId;
      if (!i || !l || !l.fixtures().length || !STEM_LABEL[s]) return OFF;
      const id = groupIdOf(ctx, l);
      if (!id) return OFF;
      const colour = stemColour(ctx, s);
      const st = i.analysis.frame?.stems[s];
      const m = i.stemMappingFor(s, id);
      if (st?.availability === "preparing") return lit(AMBER, "flash");
      if (st?.availability === "unsupported" || st?.availability === "failed") return dim(RED, 0.25);
      if (m?.enabled) {
        if (st && st.muted) return dim(RED, 0.4);
        return (st?.level ?? 0) > 0.15 ? lit(colour, "pulse") : lit(colour);
      }
      if (m) return dim(colour, 0.35);
      return dim(colour, st && st.level !== null ? 0.12 : 0.05);
    },
    press: (ctx) => {
      const i = ix(ctx);
      const l = lx(ctx);
      const id = l ? groupIdOf(ctx, l) : null;
      if (!i || !id) return;
      report(ctx, i.stemPad(ctx.params.stem as StemId, id, { hold: ctx.params.mode === "hold", owner: ownerOf(ctx) }));
    },
    release: (ctx) => {
      const i = ix(ctx);
      const l = lx(ctx);
      const id = l ? groupIdOf(ctx, l) : null;
      if (!i || !id || ctx.params.mode !== "hold") return;
      i.stemPad(ctx.params.stem as StemId, id, { release: true, owner: ownerOf(ctx) });
    },
  });

  // ───────────── Reactive Mixer ─────────────
  add({
    id: "lighting.reactive.fader",
    label: "Reactive Mixer fader",
    group: "Lighting reactive",
    description: "A column of eight pads as a fader for the focused mapping's sensitivity, intensity (depth), attack, release, smoothing, threshold, output / input range or priority — or the Director's movement intensity, or the reactive master amount (scales every mapping without changing them; the physical grand master stays a separate final limit). Bottom = least. Mixer + pad = a small step. Dark = no mapping focused.",
    params: [faderKeySpec, padSpec, fineSpec],
    behaviour: "press",
    live: true,
    padLabel: (ctx) => (Number(ctx.params.pad) === 7 ? FADER_SHORT[ctx.params.key as RxFaderKey] ?? "" : ""),
    availability: (ctx) => {
      const i = ix(ctx);
      if (!i) return NO_INTEL;
      return i.faderValue(ctx.params.key as RxFaderKey) === null ? "No mapping focused — add one or press ◀ MAP / MAP ▶" : null;
    },
    feedback: (ctx) => {
      const i = ix(ctx);
      const key = ctx.params.key as RxFaderKey;
      if (!i || !RX_FADERS[key]) return OFF;
      const v = i.faderValue(key);
      if (v === null) return OFF;
      return faderLed(faderCell(rxFaderSpec(key), v, Number(ctx.params.pad)), FADER_COLOURS[key]);
    },
    press: (ctx) => {
      const i = ix(ctx);
      const key = ctx.params.key as RxFaderKey;
      if (!i || !RX_FADERS[key]) return;
      const v = i.faderValue(key);
      if (v === null) return report(ctx, "No mapping focused — add one first");
      report(ctx, i.setFader(key, pressValue(rxFaderSpec(key), v, Number(ctx.params.pad), ctx.params.mode === "fine" ? "fine" : "set")));
    },
  });

  add({
    id: "lighting.reactive.response",
    label: "Reactive: response",
    group: "Lighting reactive",
    description: "Response of the focused mapping: attack, release and smoothing together, from instant (0) to slow and smooth (7). With rapid-flashing protection on, fast attacks are slowed to the safe minimum anyway.",
    params: [stepSpec],
    behaviour: "press",
    padLabel: (ctx) => ["INST", "SNAP", "FAST", "NORM", "SMOOTH", "SLOW", "GLIDE", "DRIFT"][Number(ctx.params.step)] ?? "",
    availability: (ctx) => (!ix(ctx) ? NO_INTEL : ix(ctx)!.focused() ? null : "No mapping focused — add one first"),
    feedback: (ctx) => {
      const m = ix(ctx)?.focused();
      if (!m) return OFF;
      const r = RESPONSE_STEPS[Number(ctx.params.step)];
      const on = !!r && r.attackMs === m.attackMs && r.releaseMs === m.releaseMs && r.smoothing === m.smoothing;
      return on ? lit("#40d0ff") : dim("#40d0ff", 0.1 + Number(ctx.params.step) * 0.02);
    },
    press: (ctx) => report(ctx, ix(ctx)?.applyResponse(Number(ctx.params.step)) ?? NO_INTEL),
  });

  add({
    id: "lighting.reactive.preset",
    label: "Reactive: mapping preset",
    group: "Lighting reactive",
    description: `Adds a mapping preset's mappings to the selected fixtures / groups (built-ins: ${BUILT_IN_MAPPING_PRESETS.map((p) => p.name).join(", ")}; then your saved presets). Adding never arms output.`,
    params: [presetSpec],
    behaviour: "press",
    padLabel: (ctx) => (ix(ctx)?.presets()[Number(ctx.params.slot) - 1]?.name ?? "").split(" ")[0].slice(0, 6).toUpperCase(),
    availability: (ctx) => {
      const why = needFixtures(ctx);
      if (why) return why;
      return ix(ctx)!.presets()[Number(ctx.params.slot) - 1] ? null : "No mapping preset in this slot yet";
    },
    feedback: (ctx) => {
      const p = ix(ctx)?.presets()[Number(ctx.params.slot) - 1];
      if (!p || !lx(ctx)?.fixtures().length) return OFF;
      return dim(p.builtIn ? "#ff8020" : "#ff60c0", 0.35);
    },
    press: (ctx) => {
      const i = ix(ctx);
      const p = i?.presets()[Number(ctx.params.slot) - 1];
      if (i && p) report(ctx, i.applyPreset(p.id));
    },
  });

  add({
    id: "lighting.reactive.control",
    label: "Reactive: control",
    group: "Lighting reactive",
    description: "Reactive mapping controls: on / off, ADD, focus ◀ ▶, focused mapping on / off, remove, reset, duplicate, save as preset, prepare stems, and manual-override release / hold. Switching mappings on never arms output and nothing reactive runs at start-up.",
    params: [reactiveControlSpec],
    behaviour: "press",
    padLabel: (ctx) => REACTIVE_CONTROL_SHORT[ctx.params.control as ReactiveControl] ?? "",
    availability: (ctx) => {
      const i = ix(ctx);
      const c = ctx.params.control as ReactiveControl;
      if (!i) return NO_INTEL;
      if (c.startsWith("mapping.") && c !== "mapping.next" && c !== "mapping.prev" && !i.focused()) return "No mapping focused";
      if ((c === "add" || c.startsWith("override.")) && !lx(ctx)?.fixtures().length) return NO_FIXTURES;
      return null;
    },
    feedback: (ctx) => {
      const i = ix(ctx);
      const l = lx(ctx);
      if (!i) return OFF;
      const c = ctx.params.control as ReactiveControl;
      switch (c) {
        case "toggle":
        case "enable":
          return i.config.reactiveOn ? lit(GREEN) : dim(GREEN, 0.15);
        case "disable":
          return i.config.reactiveOn ? dim(RED, 0.3) : lit(RED);
        case "add":
          return l?.fixtures().length ? dim(BAND_COLOURS[i.draft.band], 0.45) : OFF;
        case "mapping.toggle": {
          const m = i.focused();
          return !m ? OFF : m.enabled ? lit(GREEN) : dim(GREEN, 0.2);
        }
        case "mapping.remove":
          return i.focused() ? dim(RED, 0.3) : OFF;
        case "mapping.next":
        case "mapping.prev":
          return i.mappings().length ? dim(NEUTRAL, 0.25) : OFF;
        case "stems.prepare": {
          const f = i.analysis.frame;
          const avail = f ? STEM_IDS.map((s) => f.stems[s].availability) : [];
          if (avail.includes("preparing")) return lit(AMBER, "flash");
          if (avail.includes("ready") || avail.includes("partial")) return dim(GREEN, 0.3);
          return dim(AMBER, 0.25);
        }
        case "override.release":
        case "override.release.all":
          return l && l.overriddenFixtures().length ? lit(VIOLET) : dim(VIOLET, 0.12);
        case "override.hold":
          return l && l.targets().some((f) => l.hasOverride(f.id, "colour")) ? lit(VIOLET) : dim(VIOLET, 0.12);
        default:
          return i.focused() ? dim(NEUTRAL, 0.3) : OFF;
      }
    },
    press: (ctx) => {
      const i = ix(ctx);
      const l = lx(ctx);
      if (!i) return;
      const m = i.focused();
      switch (ctx.params.control as ReactiveControl) {
        case "toggle":
          return i.setReactive(!i.config.reactiveOn);
        case "enable":
          return i.setReactive(true);
        case "disable":
          return i.setReactive(false);
        case "add":
          return report(ctx, i.addFromDraft());
        case "mapping.next":
          return report(ctx, i.stepFocus(1));
        case "mapping.prev":
          return report(ctx, i.stepFocus(-1));
        case "mapping.toggle":
          return m ? i.setMappingEnabled(m.id, !m.enabled) : undefined;
        case "mapping.remove":
          return m ? i.removeMapping(m.id) : undefined;
        case "mapping.reset":
          return m ? report(ctx, i.resetMapping(m.id)) : undefined;
        case "mapping.duplicate":
          return m ? report(ctx, i.duplicateMapping(m.id)) : undefined;
        case "mapping.savePreset":
          return report(ctx, i.saveFocusedAsPreset());
        case "stems.prepare":
          return report(ctx, i.prepareStems());
        case "override.release":
          if (l) l.releaseOverrides(l.targets().map((f) => f.id));
          return;
        case "override.release.all":
          l?.releaseOverrides(null);
          return;
        case "override.hold":
          return report(ctx, l?.holdOverride(["colour", "dimmer", "param", "effect", "position"]) ?? null);
      }
    },
  });

  // ───────────── Lighting Director ─────────────
  add({
    id: "lighting.director.mode",
    label: "Lighting Director mode",
    group: "Lighting Director",
    description: "Manual (the Director does nothing), Suggest (it proposes looks; ACCEPT applies one), Assisted (it changes only what its permissions allow — by default colours and effect intensity) or Automatic (it runs the look within its permissions; movement only if you allow it). The Director is a set of transparent rules, not a trained AI model. Changing mode never arms output, leaves preview or clears blackout.",
    params: [modeSpec],
    behaviour: "press",
    padLabel: (ctx) => MODE_SHORT[ctx.params.mode as DirectorMode] ?? "",
    availability: (ctx) => (ix(ctx) ? null : NO_INTEL),
    feedback: (ctx) => {
      const i = ix(ctx);
      const m = ctx.params.mode as DirectorMode;
      if (!i || !MODE_COLOURS[m]) return OFF;
      return i.config.director.mode === m ? lit(MODE_COLOURS[m], m !== "manual" && i.isHeld() ? "pulse" : "static") : dim(MODE_COLOURS[m], 0.15);
    },
    press: (ctx) => ix(ctx)?.setMode(ctx.params.mode as DirectorMode),
  });

  add({
    id: "lighting.director.style",
    label: "Lighting Director style",
    group: "Lighting Director",
    description: "Chooses the lighting style the Director follows (built-in styles first, then yours): its palettes, effects, brightness range, movement amount, how fast it changes and what it does on drops and breakdowns. A track's own style (saved with the track) takes priority.",
    params: [styleSpec],
    behaviour: "press",
    padLabel: (ctx) => (ix(ctx)?.styleBySlot(Number(ctx.params.slot))?.name ?? "").split(/[\s/]/)[0].slice(0, 7).toUpperCase(),
    availability: (ctx) => (!ix(ctx) ? NO_INTEL : ix(ctx)!.styleBySlot(Number(ctx.params.slot)) ? null : "No lighting style in this slot"),
    feedback: (ctx) => {
      const i = ix(ctx);
      const s = i?.styleBySlot(Number(ctx.params.slot));
      if (!i || !s) return OFF;
      const colour = paletteColour(lx(ctx), s.looks.high.palette);
      return i.style().id === s.id ? lit(colour) : dim(colour, 0.2);
    },
    press: (ctx) => {
      const i = ix(ctx);
      const s = i?.styleBySlot(Number(ctx.params.slot));
      if (i && s) report(ctx, i.setStyle(s.id));
    },
  });

  add({
    id: "lighting.director.energy",
    label: "Lighting Director energy target",
    group: "Lighting Director",
    description: "Biases the energy the Director reads: bottom pads = calmer looks than the music suggests, pad 4 = as measured, top pads = hotter. The measured energy level pulses.",
    params: [padSpec],
    behaviour: "press",
    live: true,
    padLabel: (ctx) => (Number(ctx.params.pad) === 3 ? "AS IS" : Number(ctx.params.pad) === 0 ? "CALM" : Number(ctx.params.pad) === 7 ? "HOT" : ""),
    availability: (ctx) => (ix(ctx) ? null : NO_INTEL),
    feedback: (ctx) => {
      const i = ix(ctx);
      if (!i) return OFF;
      const p = Number(ctx.params.pad);
      const colour = ["#3070ff", "#30a0ff", "#30e0c0", "#ffffff", "#ffd040", "#ffa020", "#ff6020", "#ff2040"][p];
      const steps: readonly number[] = ENERGY_BIAS_STEPS;
      const bias = i.config.director.energyBias;
      let chosen = 0;
      steps.forEach((v, k) => {
        if (Math.abs(v - bias) < Math.abs(steps[chosen] - bias)) chosen = k;
      });
      const f = i.analysis.frame;
      const measured = f ? Math.round(Math.max(0, Math.min(1, f.energy.smoothed)) * 7) : -1;
      if (p === chosen) return lit(colour);
      if (p === measured) return lit(colour, "pulse");
      return dim(colour, 0.12);
    },
    press: (ctx) => ix(ctx)?.updateDirector({ energyBias: ENERGY_BIAS_STEPS[Number(ctx.params.pad)] ?? 0 }),
  });

  add({
    id: "lighting.director.palette",
    label: "Lighting Director palette",
    group: "Lighting Director",
    description: "The palette the Director prefers (0 = the style's own palettes). The Director only uses palettes and effects that already exist.",
    params: [paletteSlotSpec],
    behaviour: "press",
    padLabel: (ctx) => {
      const n = Number(ctx.params.slot);
      if (n === 0) return "STYLE";
      return (BUILT_IN_PALETTES.find((p) => p.id === DIRECTOR_PALETTES[n - 1])?.name ?? "").slice(0, 6).toUpperCase();
    },
    availability: (ctx) => (ix(ctx) ? null : NO_INTEL),
    feedback: (ctx) => {
      const i = ix(ctx);
      if (!i) return OFF;
      const n = Number(ctx.params.slot);
      const id = n === 0 ? null : DIRECTOR_PALETTES[n - 1] ?? null;
      if (n > 0 && !id) return OFF;
      const colour = id ? paletteColour(lx(ctx), id) : NEUTRAL;
      return i.config.director.palette === id ? lit(colour) : dim(colour, 0.2);
    },
    press: (ctx) => {
      const i = ix(ctx);
      const n = Number(ctx.params.slot);
      if (i) i.updateDirector({ palette: n === 0 ? null : DIRECTOR_PALETTES[n - 1] ?? null });
    },
  });

  add({
    id: "lighting.director.family",
    label: "Lighting Director effect family",
    group: "Lighting Director",
    description: "The kind of effect the Director prefers: colour, brightness, combined or movement (movement only on calibrated heads, and only with the movement permission). 'auto' = the style's own choice.",
    params: [familySpec],
    behaviour: "press",
    padLabel: (ctx) => ({ auto: "FX AUTO", colour: "COLOUR", brightness: "BRIGHT", combined: "COMBO", movement: "MOVE" })[ctx.params.family as Family] ?? "",
    availability: (ctx) => (ix(ctx) ? null : NO_INTEL),
    feedback: (ctx) => {
      const i = ix(ctx);
      const fam = ctx.params.family as Family;
      if (!i || !FAMILY_COLOURS[fam]) return OFF;
      const cur = i.config.director.family ?? "auto";
      return cur === fam ? lit(FAMILY_COLOURS[fam]) : dim(FAMILY_COLOURS[fam], 0.15);
    },
    press: (ctx) => {
      const fam = ctx.params.family as Family;
      ix(ctx)?.updateDirector({ family: fam === "auto" ? null : fam });
    },
  });

  add({
    id: "lighting.director.permission",
    label: "Lighting Director permission",
    group: "Lighting Director",
    description: "What the Director may change in the current mode (Assisted or Automatic; in Manual / Suggest this sets Automatic's): colour, brightness, effects, scenes, movement. Green = allowed. Movement stays off until you allow it, and needs calibrated heads and armed output.",
    params: [permSpec],
    behaviour: "press",
    padLabel: (ctx) => PERM_SHORT[ctx.params.perm as Permission] ?? "",
    availability: (ctx) => (ix(ctx) ? null : NO_INTEL),
    feedback: (ctx) => {
      const i = ix(ctx);
      const p = ctx.params.perm as Permission;
      if (!i || !PERM_LABELS[p]) return OFF;
      const d = i.config.director;
      const set = d.mode === "assisted" ? d.assisted : d.automatic;
      return set[p] ? lit(GREEN) : dim(RED, 0.2);
    },
    press: (ctx) => {
      const i = ix(ctx);
      const p = ctx.params.perm as Permission;
      if (!i || !PERM_LABELS[p]) return;
      const d = i.config.director;
      const which = d.mode === "assisted" ? "assisted" : "automatic";
      i.updateDirector({ [which]: { ...d[which], [p]: !d[which][p] } });
    },
  });

  add({
    id: "lighting.director.control",
    label: "Lighting Director control",
    group: "Lighting Director",
    description: "ACCEPT the suggested look (flashing green while one waits), REJECT it, NEXT suggestion, HOLD the current look (automation frozen until pressed again) and RELEASE automation (the Director's effects stop; manual overrides stay).",
    params: [directorControlSpec],
    behaviour: "press",
    padLabel: (ctx) => DIRECTOR_CONTROL_SHORT[ctx.params.control as DirectorControl] ?? "",
    availability: (ctx) => (ix(ctx) ? null : NO_INTEL),
    feedback: (ctx) => {
      const i = ix(ctx);
      if (!i) return OFF;
      const sug = i.suggestion();
      switch (ctx.params.control as DirectorControl) {
        case "accept":
          return sug ? lit(GREEN, "flash") : dim(GREEN, 0.12);
        case "reject":
          return sug ? lit(RED) : dim(RED, 0.12);
        case "next":
          return i.analysis.frame ? dim(CYAN, 0.4) : dim(CYAN, 0.1);
        case "hold":
          return i.isHeld() ? lit(AMBER) : dim(AMBER, 0.15);
        case "release":
          return lx(ctx)?.directorEffects().length ? lit(VIOLET) : dim(VIOLET, 0.12);
      }
      return OFF;
    },
    press: (ctx) => {
      const i = ix(ctx);
      if (!i) return;
      switch (ctx.params.control as DirectorControl) {
        case "accept":
          return report(ctx, i.acceptSuggestion());
        case "reject":
          return report(ctx, i.rejectSuggestion());
        case "next":
          return report(ctx, i.nextSuggestion());
        case "hold":
          return i.setHold(!i.isHeld());
        case "release":
          return i.releaseAutomation();
      }
    },
  });

  // ───────────── musical structure ─────────────
  add({
    id: "lighting.structure.section",
    label: "Musical section",
    group: "Lighting structure",
    description: "Selects a musical section (intro, verse, pre-chorus, chorus, build, drop, breakdown, bridge, instrumental, outro) for the look pads below it. Pulsing = the section at the playhead (user-confirmed › analysed › estimated). Bright = selected.",
    params: [sectionSpec],
    behaviour: "press",
    live: true,
    padLabel: (ctx) => SECTION_SHORT[ctx.params.section as SectionLabel] ?? "",
    availability: (ctx) => (ix(ctx) ? null : NO_INTEL),
    feedback: (ctx) => {
      const i = ix(ctx);
      const s = ctx.params.section as SectionLabel;
      if (!i || !SECTION_COLOURS[s]) return OFF;
      const colour = SECTION_COLOURS[s];
      const now = i.analysis.frame?.structure.current?.label === s;
      if (i.selectedSection === s) return lit(colour, now ? "pulse" : "static");
      if (now) return lit(colour, "pulse");
      return dim(colour, i.sectionLook(s) ? 0.35 : 0.1);
    },
    press: (ctx) => {
      const i = ix(ctx);
      if (!i) return;
      i.selectedSection = ctx.params.section as SectionLabel;
      i.emit("change", undefined);
    },
  });

  add({
    id: "lighting.structure.assign",
    label: "Section look: assign",
    group: "Lighting structure",
    description: "Assigns an existing scene, effect preset or palette to the selected section's look (press again to clear it). Looks use the scenes, effect presets and palettes you already have — nothing is copied.",
    params: [assignWhatSpec, slotSpec],
    behaviour: "press",
    padLabel: (ctx) => {
      const l = lx(ctx);
      const n = Number(ctx.params.slot);
      if (!l) return "";
      const name = ctx.params.what === "scene" ? l.sceneBySlot(n)?.name : ctx.params.what === "effect" ? l.effectPresetBySlot(n)?.name : BUILT_IN_PALETTES[n - 1]?.name;
      return (name ?? "").slice(0, 6).toUpperCase();
    },
    availability: (ctx) => {
      const l = lx(ctx);
      const n = Number(ctx.params.slot);
      if (!ix(ctx) || !l) return NO_INTEL;
      const ok = ctx.params.what === "scene" ? l.sceneBySlot(n) : ctx.params.what === "effect" ? l.effectPresetBySlot(n) : BUILT_IN_PALETTES[n - 1];
      return ok ? null : "Nothing saved in this slot yet";
    },
    feedback: (ctx) => {
      const i = ix(ctx);
      const l = lx(ctx);
      const n = Number(ctx.params.slot);
      if (!i || !l) return OFF;
      const look = i.config.sectionLooks[i.selectedSection];
      if (ctx.params.what === "scene") {
        const s = l.sceneBySlot(n);
        return !s ? OFF : look?.scene === s.id ? lit(s.colour) : dim(s.colour, 0.2);
      }
      if (ctx.params.what === "effect") {
        const p = l.effectPresetBySlot(n);
        return !p ? OFF : look?.effectPreset === p.id ? lit(p.colour) : dim(p.colour, 0.2);
      }
      const p = BUILT_IN_PALETTES[n - 1];
      return !p ? OFF : look?.palette === p.id ? lit(p.colours[0]) : dim(p.colours[0], 0.2);
    },
    press: (ctx) => {
      const i = ix(ctx);
      const l = lx(ctx);
      const n = Number(ctx.params.slot);
      if (!i || !l) return;
      if (ctx.params.what === "scene") {
        const s = l.sceneBySlot(n);
        if (s) i.assignSection(i.selectedSection, { scene: s.id });
      } else if (ctx.params.what === "effect") {
        const p = l.effectPresetBySlot(n);
        if (p) i.assignSection(i.selectedSection, { effectPreset: p.id });
      } else {
        const p = BUILT_IN_PALETTES[n - 1];
        if (p) i.assignSection(i.selectedSection, { palette: p.id });
      }
    },
  });

  add({
    id: "lighting.structure.timing",
    label: "Section look: change timing",
    group: "Lighting structure",
    description: "When the selected section's look takes over: immediately, on the next beat, bar or phrase. Without a reliable beat grid, boundaries are estimated (and labelled so).",
    params: [timingSpec],
    behaviour: "press",
    padLabel: (ctx) => ({ immediate: "NOW", beat: "BEAT", bar: "BAR", phrase: "PHRASE" })[String(ctx.params.timing)] ?? "",
    availability: (ctx) => (ix(ctx) ? null : NO_INTEL),
    feedback: (ctx) => {
      const i = ix(ctx);
      if (!i) return OFF;
      const look = i.config.sectionLooks[i.selectedSection];
      return look && look.timing === ctx.params.timing ? lit(AMBER) : dim(AMBER, look ? 0.2 : 0.08);
    },
    press: (ctx) => {
      const i = ix(ctx);
      if (!i) return;
      if (!i.config.sectionLooks[i.selectedSection]) return report(ctx, `Assign a scene, effect preset or palette to ${SECTION_NAMES[i.selectedSection]} first`);
      i.assignSection(i.selectedSection, { timing: ctx.params.timing as "immediate" | "beat" | "bar" | "phrase" });
    },
  });

  add({
    id: "lighting.structure.intensity",
    label: "Section look: intensity",
    group: "Lighting structure",
    description: "Effect intensity of the selected section's look (bottom = gentle, top = full).",
    params: [padSpec],
    behaviour: "press",
    padLabel: (ctx) => (Number(ctx.params.pad) === 7 ? "INTENS" : ""),
    availability: (ctx) => (ix(ctx) ? null : NO_INTEL),
    feedback: (ctx) => {
      const i = ix(ctx);
      if (!i) return OFF;
      const look = i.config.sectionLooks[i.selectedSection];
      const p = Number(ctx.params.pad);
      const at = look?.intensity === null || look?.intensity === undefined ? -1 : Math.round(look.intensity * 7);
      if (p === at) return lit("#ffd060");
      return p < at ? dim("#ffd060", 0.35) : dim("#ffd060", 0.06);
    },
    press: (ctx) => {
      const i = ix(ctx);
      if (!i) return;
      if (!i.config.sectionLooks[i.selectedSection]) return report(ctx, `Assign a scene, effect preset or palette to ${SECTION_NAMES[i.selectedSection]} first`);
      i.assignSection(i.selectedSection, { intensity: Number(ctx.params.pad) / 7 });
    },
  });

  add({
    id: "lighting.structure.deck",
    label: "Structure deck",
    group: "Lighting structure",
    description: "Which deck's track structure (sections, energy) the lighting follows: automatic (the tempo-master / dominant audible deck) or a fixed deck.",
    params: [deckSpec],
    behaviour: "press",
    padLabel: (ctx) => (Number(ctx.params.deck) < 0 ? "AUTO" : `DECK ${String.fromCharCode(65 + Number(ctx.params.deck))}`),
    availability: (ctx) => {
      if (!ix(ctx)) return NO_INTEL;
      const d = Number(ctx.params.deck);
      if (d >= 0 && d >= ctx.host.deckCount) return "That deck doesn't exist";
      return null;
    },
    feedback: (ctx) => {
      const i = ix(ctx);
      if (!i) return OFF;
      const d = Number(ctx.params.deck);
      const colour = d < 0 ? NEUTRAL : ctx.colours.decks[d] ?? NEUTRAL;
      const cur = i.structureDeck();
      const following = i.analysis.frame?.structure.deck ?? null;
      if ((cur ?? -1) === d) return lit(colour);
      if (d >= 0 && following === d) return dim(colour, 0.45);
      return dim(colour, 0.12);
    },
    press: (ctx) => {
      const d = Number(ctx.params.deck);
      ix(ctx)?.setStructureDeck(d < 0 ? null : d);
    },
  });

  add({
    id: "lighting.structure.control",
    label: "Musical structure control",
    group: "Lighting structure",
    description: "Section ◀ ▶ (selection), CONFIRM (corrects the section at the playhead to the selected one, saved with the track's preparation data), APPLY (the selected section's look now) and CLEAR (the selected section's look).",
    params: [structControlSpec],
    behaviour: "press",
    padLabel: (ctx) => STRUCT_CONTROL_SHORT[ctx.params.control as StructControl] ?? "",
    availability: (ctx) => (ix(ctx) ? null : NO_INTEL),
    feedback: (ctx) => {
      const i = ix(ctx);
      if (!i) return OFF;
      const hasLook = !!i.sectionLook(i.selectedSection);
      switch (ctx.params.control as StructControl) {
        case "confirm":
          return i.analysis.frame?.structure.current ? dim(GREEN, 0.4) : dim(GREEN, 0.08);
        case "apply":
          return hasLook ? lit(SECTION_COLOURS[i.selectedSection]) : dim(NEUTRAL, 0.08);
        case "clear":
          return i.config.sectionLooks[i.selectedSection] ? dim(RED, 0.35) : OFF;
        default:
          return dim(NEUTRAL, 0.25);
      }
    },
    press: (ctx) => {
      const i = ix(ctx);
      if (!i) return;
      switch (ctx.params.control as StructControl) {
        case "prev":
          return i.stepSection(-1);
        case "next":
          return i.stepSection(1);
        case "confirm":
          return report(ctx, i.confirmSection());
        case "apply":
          return report(ctx, i.applySectionLook(i.selectedSection));
        case "clear": {
          const looks = { ...i.config.sectionLooks };
          delete looks[i.selectedSection];
          return i.update({ sectionLooks: looks });
        }
      }
    },
  });
}
