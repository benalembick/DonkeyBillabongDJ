/**
 * PES Intelligence Tech PES000-RG / RGY / RGB-MOTOREIGHTM01 — PROVISIONAL profiles transcribed from the two-page
 * manual scan (docs/architecture/PES_LASER_FIXTURE_SPECIFICATION.md). Nothing here is verified on hardware.
 * Range text keeps the manual's spelling. Missing information stays missing: no pattern boundaries, no pattern
 * geometry, no colour table, no intensity channel, no per-head control, no timing or protective behaviour.
 */
import { capability, type Capability } from "./capability";
import type { LaserAmbiguity, LaserChannel, LaserFixtureProfile, LaserMode, LaserRange, LaserVariant } from "./profile";
import { profileToFixtureDef, PROFILE_SCHEMA } from "./profile";

const r = (min: number, max: number, label: string, semantics: LaserRange["semantics"], extra: Partial<LaserRange> = {}): LaserRange => ({ min, max, label, semantics, ...extra });
const ch = (offset: number, name: string, role: LaserChannel["role"], ranges: LaserRange[]): LaserChannel => ({ offset, name, role, ranges, dark: 0 });

// ── Monochrome, 8 channels (manual page 2, "monochrome DMX-512 Channel function") ──
const MONO_CHANNELS: LaserChannel[] = [
  ch(1, "CH1 Mode / laser off", "mode", [
    r(0, 63, "Laser closing", "off"),
    r(64, 127, "Pattern control mode", "dmx-control"),
    r(128, 191, "Self-propelled model", "fixture-auto"),
    r(192, 255, "Audio Mode", "fixture-sound"),
  ]),
  ch(2, "CH2 Pattern", "pattern", [r(0, 255, "Pattern selection (25 patterns; boundaries not documented)", "select", { note: "Equal 25-way split is NOT assumed" })]),
  ch(3, "CH3 Rotation", "rotation", [
    r(0, 127, "Rotation angle selection", "select"),
    r(128, 191, "Positive rotation speed selection", "speed"),
    r(192, 255, "Counter rotating speed selection", "speed"),
  ]),
  ch(4, "CH4 Horizontal flip", "flipH", [r(0, 127, "Horizontal flip position selection", "select"), r(128, 255, "Horizontal flip speed selection", "speed")]),
  ch(5, "CH5 Vertical flip", "flipV", [r(0, 127, "Vertical flip position selection", "select"), r(128, 255, "Vertical flip speed selection", "speed")]),
  ch(6, "CH6 Horizontal position", "positionH", [r(0, 127, "Horizontal position selection", "select"), r(128, 255, "Horizontal movement speed selection", "speed")]),
  ch(7, "CH7 Vertical position", "positionV", [r(0, 127, "Vertical position selection", "select"), r(128, 255, "Vertical movement speed selection", "speed")]),
  ch(8, "CH8 Size", "size", [
    r(0, 63, "Fixed size", "select"),
    r(64, 127, "Low speed selection", "speed"),
    r(128, 191, "Speed selection from large to small", "speed"),
    r(192, 255, "Size scaling speed selection", "speed"),
  ]),
];

// ── Multicolour, 9 channels (manual pages 1–2, "RGY, RGB, DMX-512 channel function") ──
const MULTI_CHANNELS: LaserChannel[] = [
  ch(1, "CH1 Mode / laser off", "mode", [
    r(0, 63, "Laser turn off", "off", { note: "Manual: 0~64" }),
    r(64, 64, "UNSPECIFIED — manual lists 64 under both 'Laser turn off' (0~64) and 'Pattern control' (64~127)", "unknown", { ambiguous: true }),
    r(65, 127, "Pattern control", "dmx-control", { note: "Manual: 64~127" }),
    r(128, 191, "Auto running", "fixture-auto"),
    r(192, 255, "Volume control", "fixture-sound", { note: "Sound-activated, per the specification line" }),
  ]),
  ch(2, "CH2 Pattern", "pattern", [r(0, 255, "Pattern select (25 patterns; boundaries not documented)", "select", { note: "Equal 25-way split is NOT assumed" })]),
  ch(3, "CH3 Rotation", "rotation", [
    r(0, 127, "Rotary degree select", "select"),
    r(128, 191, "Clock rotary speed select", "speed"),
    r(192, 255, "Clock vise rotary speed select", "speed", { note: "Manual wording; direction naming unverified" }),
  ]),
  ch(4, "CH4 Horizontal change", "flipH", [r(0, 127, "Horizontal change select", "select"), r(128, 255, "Horizontal change speed select", "speed")]),
  ch(5, "CH5 Vertical change", "flipV", [r(0, 127, "Vertical change select", "select"), r(128, 255, "Vertical change speed select", "speed")]),
  ch(6, "CH6 Horizontal position", "positionH", [r(0, 127, "Horizontal position select", "select"), r(128, 255, "Horizontal movement speed select", "speed")]),
  ch(7, "CH7 Vertical position", "positionV", [r(0, 127, "Vertical position select", "select"), r(128, 255, "Vertical movement speed select", "speed")]),
  ch(8, "CH8 Size", "size", [
    r(0, 63, "Fixed size", "select"),
    r(64, 127, "Min~max speed select", "speed"),
    r(128, 191, "Min~max speed select", "speed", { note: "Identical wording to 64–127 in the manual" }),
    r(192, 255, "Size zooming speed select", "speed"),
  ]),
  ch(9, "CH9 Colour", "colour", [r(0, 127, "Color select (colour list and boundaries not documented)", "select"), r(128, 255, "Color change select", "speed")]),
];

const MONO_MODE: LaserMode = { id: "mono-8ch", name: "8-channel (monochrome table)", channelCount: 8, channels: MONO_CHANNELS };
const MULTI_MODE: LaserMode = { id: "multi-9ch", name: "9-channel (RGY / RGB table)", channelCount: 9, channels: MULTI_CHANNELS };

export const AMBIGUITIES: LaserAmbiguity[] = [
  { id: "A1", title: "Which channel table applies to which variant", detail: "Tables are headed 'RGY, RGB' (9-ch) and 'monochrome' (8-ch); an RG unit matches neither literally. RGB matches the 9-ch heading, but that is a heading match, not a verification.", affects: ["pattern", "colour"], safety: false },
  { id: "A2", title: "CH1 value 64 overlaps (multicolour)", detail: "'0~64 Laser turn off' and '64~127 Pattern control' both contain 64. The mono table uses 0~63 / 64~127.", affects: ["blackout", "pattern"], safety: true },
  { id: "A3", title: "CH8 duplicate 'Min~max speed select' ranges", detail: "Multicolour 64–127 and 128–191 have identical wording; behaviour unknown (grow vs shrink?).", affects: ["size", "zoom"], safety: false },
  { id: "A4", title: "CH8 'Fixed size' scaling unknown", detail: "Whether size varies within 0–63, and in what units.", affects: ["size"], safety: false },
  { id: "A5", title: "Pattern selection boundaries unknown", detail: "CH2 0–255 for 25 patterns; boundaries are not documented and are not assumed equal.", affects: ["pattern"], safety: false },
  { id: "A6", title: "Pattern geometry unknown", detail: "No names or pictures for any of the 25 patterns.", affects: ["pattern"], safety: false },
  { id: "A7", title: "Colour selection boundaries / colour list unknown", detail: "CH9 0–127 'Color select' does not say how many colours or where they change.", affects: ["colour", "colourAnimation"], safety: false },
  { id: "A8", title: "Rotation direction naming unverified", detail: "'Clock rotary' vs 'Clock vise rotary' (multicolour) and 'Positive' vs 'Counter rotating' (mono).", affects: ["rotation"], safety: false },
  { id: "A9", title: "Rotation angle mapping unknown", detail: "0–127 'Rotary degree select': linear? full 360°?", affects: ["rotation"], safety: false },
  { id: "A10", title: "Parameter response curves unknown", detail: "Speed/position ranges: linear, logarithmic or stepped? Units unknown.", affects: ["rotation", "positionH", "positionV", "size", "animationModes"], safety: false },
  { id: "A11", title: "Fixture response latency unknown", detail: "Step-motor settle time and DMX-to-motion delay are not documented.", affects: ["positionH", "positionV", "rotation"], safety: false },
  { id: "A12", title: "Behaviour on DMX signal loss unknown", detail: "Hold last, blackout, fall back to auto mode, or keep running?", affects: ["blackout"], safety: true },
  { id: "A13", title: "Start-up behaviour unknown", detail: "Whether it emits at power-on before DMX arrives.", affects: ["blackout"], safety: true },
  { id: "A14", title: "Mode precedence unknown", detail: "In Auto / Sound modes (CH1 ≥ 128) whether CH2–CH9 still act.", affects: ["nativeAuto", "nativeSound"], safety: false },
  { id: "A15", title: "DIP-switch modes vs DMX CH1", detail: "A fixture left in a hardware auto/sound/test mode may ignore DMX entirely — including DMX off.", affects: ["blackout", "nativeAuto", "nativeSound"], safety: true },
  { id: "A16", title: "Master/slave behaviour not described", detail: "Wiring and behaviour unknown; not modelled.", affects: [], safety: false },
  { id: "A17", title: "Optical heads: count and independence unknown", detail: "The footer reads 四头步进 ('four-head stepping') and photographs show four apertures, but the English text never says so and the tables list one set of channels. Not assumed.", affects: ["multiHead", "independentHeads"], safety: false },
  { id: "A18", title: "Laser power and classification not stated", detail: "Nothing in the manual; a CE mark in a photograph is not a classification.", affects: ["blackout"], safety: true },
  { id: "A19", title: "Interlock / scan-failure protection not stated", detail: "Nothing in the manual about interlocks, key switches or scan-fail shutdown.", affects: ["blackout"], safety: true },
  { id: "A20", title: "Scan range ±25° interpretation", detail: "Mechanical or optical, per axis or total, per head.", affects: ["positionH", "positionV"], safety: false },
  { id: "A21", title: "Test modes only by DIP switch", detail: "'Square testing' and 'Dots testing' are hardware switch modes; never selected by software.", affects: [], safety: false },
  { id: "A22", title: "Manual translation quality", detail: "'Manuel', 'vise', 'Self-propelled model': intended meanings may differ.", affects: [], safety: false },
  { id: "A23", title: "Flip / change semantics", detail: "Mono says 'flip', multicolour says 'change'; flip, mirror or distortion is unverified.", affects: ["flipH", "flipV"], safety: false },
  { id: "A24", title: "DMX start-address mapping", detail: "How DIP switches 1–9 map to a DMX address is not described.", affects: [], safety: false },
  { id: "A25", title: "Selected RGB variant vs specification line", detail: "The specification line states 'Laser color: green and red', while the selected variant is RGB. Whether blue exists, and how it is selected, is unverified.", affects: ["colour"], safety: false },
];

const SRC = "PES manual (DMX Config - Laser.pdf)";
const baseCaps = (multi: boolean): Capability[] => {
  const ch = (n: number) => [n];
  return [
    capability({ id: "pattern", status: "documented", parameter: "discrete", channels: ch(2), source: `${SRC}, CH2`, limitations: ["25 slots documented", "Selection boundaries unknown (A5)", "Geometry unknown (A6)"], virtualPreview: true }),
    multi
      ? capability({ id: "colour", status: "documented", parameter: "discrete", channels: ch(9), source: `${SRC}, CH9 (0–127 select)`, limitations: ["Colour list and boundaries unknown (A7)", "Spec line says green and red; RGB variant selected (A25)"], virtualPreview: true })
      : capability({ id: "colour", status: "unsupported", source: `${SRC}: monochrome table has no colour channel`, limitations: ["Single colour; which one is not stated"], virtualPreview: true }),
    multi
      ? capability({ id: "colourAnimation", status: "documented", parameter: "continuous", channels: ch(9), source: `${SRC}, CH9 (128–255 colour change)`, limitations: ["Speed units unknown (A10)"] })
      : capability({ id: "colourAnimation", status: "unsupported", source: `${SRC}: no colour channel` }),
    capability({ id: "rotation", status: "documented", parameter: "continuous", channels: ch(3), source: `${SRC}, CH3`, limitations: ["Angle mapping unknown (A9)", "Direction naming unverified (A8)"], virtualPreview: true }),
    capability({ id: "flipH", status: "provisional", parameter: "continuous", channels: ch(4), source: `${SRC}, CH4`, limitations: ["Called 'flip' (mono) or 'change' (multi) — semantics unverified (A23)"], virtualPreview: true }),
    capability({ id: "flipV", status: "provisional", parameter: "continuous", channels: ch(5), source: `${SRC}, CH5`, limitations: ["Called 'flip' (mono) or 'change' (multi) — semantics unverified (A23)"], virtualPreview: true }),
    capability({ id: "positionH", status: "documented", parameter: "continuous", channels: ch(6), source: `${SRC}, CH6`, limitations: ["±25° scan documented, interpretation unclear (A20)", "Curve and units unknown (A10)"], virtualPreview: true }),
    capability({ id: "positionV", status: "documented", parameter: "continuous", channels: ch(7), source: `${SRC}, CH7`, limitations: ["±25° scan documented, interpretation unclear (A20)", "Curve and units unknown (A10)"], virtualPreview: true }),
    capability({ id: "size", status: "documented", parameter: "continuous", channels: ch(8), source: `${SRC}, CH8`, limitations: ["Fixed-size scaling unknown (A4)", ...(multi ? ["Duplicate ranges (A3)"] : [])], virtualPreview: true }),
    capability({ id: "zoom", status: "documented", parameter: "continuous", channels: ch(8), source: `${SRC}, CH8 (192–255 size zooming speed)`, limitations: ["Speed units unknown (A10)"], virtualPreview: true }),
    capability({ id: "animationModes", status: "provisional", parameter: "continuous", channels: [3, 4, 5, 6, 7, 8], source: `${SRC}: upper halves of CH3–CH8 are 'speed' ranges`, limitations: ["Speed behaviour and curves unknown (A10)"] }),
    capability({ id: "blackout", status: "documented", parameter: "toggle", channels: ch(1), source: `${SRC}, CH1 ${multi ? "0~64 (overlap at 64, A2)" : "0~63"} 'laser off'`, limitations: ["A fixture-side off range, NOT a safety function, interlock or emergency stop", "DMX-loss, start-up and DIP-mode behaviour unknown (A12, A13, A15)"], virtualPreview: true }),
    capability({ id: "nativeAuto", status: "documented", parameter: "toggle", channels: ch(1), source: `${SRC}, CH1 128–191`, limitations: ["Fixture decides what to show — the app cannot know or control the output", "Precedence over CH2–CH9 unknown (A14)"] }),
    capability({ id: "nativeSound", status: "documented", parameter: "toggle", channels: ch(1), source: `${SRC}, CH1 192–255`, limitations: ["Fixture decides what to show — the app cannot know or control the output", "Precedence over CH2–CH9 unknown (A14)"] }),
    capability({ id: "multiHead", status: "unsupported", source: `${SRC} footer 四头步进 / photographs`, limitations: ["Hinted, not stated in the English text — not assumed (A17)"] }),
    capability({ id: "independentHeads", status: "unsupported", source: `${SRC}`, limitations: ["The tables list one channel set; per-head control is not documented"] }),
    capability({ id: "intensity", status: "unsupported", source: `${SRC}`, limitations: ["No intensity / dimmer channel is documented — software cannot reduce laser power"] }),
    capability({ id: "strobe", status: "unsupported", source: `${SRC}`, limitations: ["No strobe / shutter channel is documented"] }),
    capability({ id: "customGraphics", status: "unsupported", source: "Fixed built-in patterns only" }),
    capability({ id: "customFrames", status: "unsupported", source: "DMX pattern laser; no frame input" }),
  ];
};

const PROVENANCE = { document: "DMX Config - Laser.pdf", pages: 2, transcribedOn: "2026-12-20", note: "Two-page scanned manual, machine-translated English; transcription kept verbatim" };

const build = (id: string, mode: LaserMode, variants: LaserVariant[], selected: LaserVariant["id"], multi: boolean): LaserFixtureProfile => ({
  schema: PROFILE_SCHEMA,
  id,
  baseRevision: 1,
  stateRevision: 1,
  manufacturer: "PES Intelligence Tech",
  model: "PES000-RG/RGY/RGB-MOTOREIGHTM01 series",
  mode,
  variants,
  selectedVariant: selected,
  provenance: PROVENANCE,
  capabilities: baseCaps(multi),
  ambiguities: AMBIGUITIES,
  patternSlots: 25,
  status: "provisional",
  outputEligibility: "virtual-only",
});

export const PES_MULTI_ID = "pes/motoreightm01-multi-9ch";
export const PES_MONO_ID = "pes/motoreightm01-mono-8ch";

export const PES_MULTI_PROFILE = build(
  PES_MULTI_ID,
  MULTI_MODE,
  [
    { id: "RGB", label: "RGB", tableNote: "Manual heading 'RGY, RGB' matches this 9-channel table (heading match only; the spec line says green and red — A25)" },
    { id: "RGY", label: "RGY", tableNote: "Manual heading 'RGY, RGB' matches this 9-channel table" },
    { id: "RG", label: "RG", tableNote: "Not named in any table heading — table assignment unspecified (A1)" },
  ],
  "RGB",
  true,
);

export const PES_MONO_PROFILE = build(
  PES_MONO_ID,
  MONO_MODE,
  [
    { id: "monochrome", label: "Monochrome", tableNote: "Manual heading 'monochrome DMX-512 Channel function'" },
    { id: "RG", label: "RG", tableNote: "Not named in any table heading — table assignment unspecified (A1)" },
  ],
  "monochrome",
  false,
);

export const BUILTIN_LASER_PROFILES: readonly LaserFixtureProfile[] = [PES_MULTI_PROFILE, PES_MONO_PROFILE];
/** The initially selected profile: the provisional RGB variant (9-channel table). */
export const DEFAULT_LASER_PROFILE_ID = PES_MULTI_ID;

export const builtinProfile = (id: string): LaserFixtureProfile | undefined => BUILTIN_LASER_PROFILES.find((p) => p.id === id);

/** Fixture definitions generated from the built-in profiles (added to the lighting patch catalogue). */
export const LASER_FIXTURE_DEFS = BUILTIN_LASER_PROFILES.map(profileToFixtureDef);
