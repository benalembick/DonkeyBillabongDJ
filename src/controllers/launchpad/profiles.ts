/**
 * Launchpad performance profiles: factory defaults, validation, import/export.
 * Default mappings are documented in docs/user-guides/launchpad-performance-guide.md.
 */
import { GRID_SIZE, PAD_COUNT, parseButtonId, type ButtonId } from "./surface";
import { PROFILE_SCHEMA, type ActionBinding, type LaunchpadProfile, type PadAssignment, type ProfileBank } from "./types";
import type { PadActionRegistry, ParamEnv } from "./registry";
import { beatsLabel } from "./djActions";

export const PROFILE_IDS = {
  dj: "dj-performance",
  sampler: "sampler-performance",
  fourDeck: "four-deck-performance",
  beatRoll: "beat-roll-performance",
  stems: "stems-performance",
  stemSwap: "stem-swap-performance",
  stemMixer: "stem-mixer",
  stemFx: "stem-fx-performance",
  channelMixer: "channel-mixer",
  eqMixer: "eq-mixer",
  filterPan: "filter-pan",
  fxMixer: "fx-mixer",
  performanceMixer: "performance-mixer",
  meterBridge: "audio-meter-bridge",
  diagnostics: "hardware-diagnostics",
} as const;

/**
 * Factory defaults version per factory profile. Bump it when a factory layout changes, and keep the old
 * layout reachable through `factoryProfile(id, version)` so saved edits can be migrated (see migrateProfile).
 *   DJ Performance v1 (Phase 1): rows 5–8 reserved.  v2 (Phase 2A): rows 5–6 beat jumps, 7–8 effects.
 */
export const FACTORY_VERSIONS: Record<string, number> = {
  [PROFILE_IDS.dj]: 2,
  [PROFILE_IDS.sampler]: 1,
  [PROFILE_IDS.fourDeck]: 1,
  [PROFILE_IDS.beatRoll]: 1,
  [PROFILE_IDS.stems]: 1,
  [PROFILE_IDS.stemSwap]: 1,
  [PROFILE_IDS.stemMixer]: 1,
  [PROFILE_IDS.stemFx]: 1,
  [PROFILE_IDS.channelMixer]: 1,
  [PROFILE_IDS.eqMixer]: 1,
  [PROFILE_IDS.filterPan]: 1,
  [PROFILE_IDS.fxMixer]: 1,
  [PROFILE_IDS.performanceMixer]: 1,
  [PROFILE_IDS.meterBridge]: 1,
  [PROFILE_IDS.diagnostics]: 1,
};

/** Loop lengths on DJ Performance rows 3–4 (⅛ … 16 beats) — also the roll row lengths. */
export const DJ_LOOP_ROW = [0.125, 0.25, 0.5, 1, 2, 4, 8, 16] as const;
/** Beat jump row: −16, −8, −4, −1, +1, +4, +8, +16. */
export const JUMP_ROW = [-16, -8, -4, -1, 1, 4, 8, 16] as const;
/** Effects row: the FX units' effects (no new DSP), plus all off. */
export const FX_ROW = ["echo", "reverb", "filter", "roll", "gate", "flanger", "bitcrusher"] as const;

/** Suggested Sampler rows (captions and colours only — not restrictions on what each slot holds). */
export const SAMPLER_ROWS: readonly { name: string; colour: string }[] = [
  { name: "Drum hits", colour: "#ff4030" },
  { name: "Bass sounds", colour: "#3870ff" },
  { name: "Vocal chops", colour: "#ff50c0" },
  { name: "Sound effects", colour: "#ffd020" },
  { name: "Drum loops", colour: "#ff8020" },
  { name: "Melodic loops", colour: "#30e0c0" },
  { name: "Risers and drops", colour: "#b060ff" },
  { name: "Custom samples", colour: "#e0e0e0" },
];

const emptyPads = (): (PadAssignment | null)[] => new Array(PAD_COUNT).fill(null);
const emptySide = (): (PadAssignment | null)[] => new Array(GRID_SIZE).fill(null);

const L = (d: number) => String.fromCharCode(65 + d);

// Pad builders shared by the factory profiles.
const hotcuePad = (deck: number, slot: number): PadAssignment => ({ action: "deck.hotcue", params: { deck, slot }, modifier: { action: "deck.hotcue.delete", params: { deck, slot } } });
/** Loop pad; with `rollOnModifier`, modifier + pad holds a beat roll of the same length. */
const loopPad = (deck: number, beats: number, rollOnModifier = false): PadAssignment => ({ action: "deck.beatloop", params: { deck, beats }, ...(rollOnModifier ? { modifier: { action: "deck.roll", params: { deck, beats } } } : null) });
const jumpPad = (deck: number, beats: number): PadAssignment => ({ action: "deck.beatjump", params: { deck, beats } });
/** Roll pad; modifier + pad starts (latches) a normal beat loop of the same length. */
const rollPad = (deck: number, beats: number): PadAssignment => ({ action: "deck.roll", params: { deck, beats }, modifier: { action: "deck.beatloop", params: { deck, beats } } });
/** Effect pad: hold; modifier + pad latches it on/off. */
const fxPad = (deck: number, effect: string): PadAssignment => ({ action: "deck.fx", params: { deck, effect, mode: "hold" }, modifier: { action: "deck.fx", params: { deck, effect, mode: "latch" } } });

function djBank(name: string, a: number, b: number, version: number): ProfileBank {
  const pads = emptyPads();
  const at = (row: number, col: number, p: PadAssignment) => (pads[row * GRID_SIZE + col] = p);
  for (let c = 0; c < GRID_SIZE; c++) {
    at(0, c, hotcuePad(a, c + 1));
    at(1, c, hotcuePad(b, c + 1));
    at(2, c, loopPad(a, DJ_LOOP_ROW[c]));
    at(3, c, loopPad(b, DJ_LOOP_ROW[c]));
    if (version < 2) {
      at(4, c, { action: "reserved", params: { feature: `Deck ${L(a)} beat jumps` } });
      at(5, c, { action: "reserved", params: { feature: `Deck ${L(b)} beat jumps` } });
      at(6, c, { action: "reserved", params: { feature: `Deck ${L(a)} effects` } });
      at(7, c, { action: "reserved", params: { feature: `Deck ${L(b)} effects` } });
      continue;
    }
    at(4, c, jumpPad(a, JUMP_ROW[c]));
    at(5, c, jumpPad(b, JUMP_ROW[c]));
    at(6, c, c < FX_ROW.length ? fxPad(a, FX_ROW[c]) : { action: "deck.fx.off", params: { deck: a } });
    at(7, c, c < FX_ROW.length ? fxPad(b, FX_ROW[c]) : { action: "deck.fx.off", params: { deck: b } });
  }
  const side: (PadAssignment | null)[] = [];
  for (const deck of [a, b]) for (const action of ["deck.play", "deck.cue", "deck.sync", "deck.loop.exit"]) side.push({ action, params: { deck } });
  const rows =
    version < 2
      ? [`Deck ${L(a)} hot cues`, `Deck ${L(b)} hot cues`, `Deck ${L(a)} loops`, `Deck ${L(b)} loops`, `Deck ${L(a)} beat jumps (Phase 2)`, `Deck ${L(b)} beat jumps (Phase 2)`, `Deck ${L(a)} effects (Phase 2)`, `Deck ${L(b)} effects (Phase 2)`]
      : [`Deck ${L(a)} hot cues`, `Deck ${L(b)} hot cues`, `Deck ${L(a)} loops`, `Deck ${L(b)} loops`, `Deck ${L(a)} beat jump −16 … +16`, `Deck ${L(b)} beat jump −16 … +16`, `Deck ${L(a)} effects · FX off`, `Deck ${L(b)} effects · FX off`];
  return { name, pads, side, rows };
}

export function djPerformanceProfile(version = FACTORY_VERSIONS[PROFILE_IDS.dj]): LaunchpadProfile {
  return {
    schema: PROFILE_SCHEMA,
    id: PROFILE_IDS.dj,
    name: "DJ Performance",
    kind: "performance",
    factory: PROFILE_IDS.dj,
    factoryVersion: version,
    colour: "#38a4ff",
    studio: "dj",
    description:
      version < 2
        ? "Hot cues and loops for two decks; side buttons for play, cue, sync and loop exit. Bank 2 drives decks C/D in 4 DECK mode."
        : "Hot cues, loops, beat jumps and effects for two decks; side buttons for play, cue, sync and loop exit. Hold an effect pad (Mixer + pad latches it). Bank 2 drives decks C/D in 4 DECK mode.",
    banks: [djBank("Decks A / B", 0, 1, version), djBank("Decks C / D", 2, 3, version)],
  };
}

/** All four decks at once: hot cues and loop lengths for A, B, C and D (no bank switching). */
export function fourDeckPerformanceProfile(): LaunchpadProfile {
  const pads = emptyPads();
  for (let d = 0; d < 4; d++) {
    for (let c = 0; c < GRID_SIZE; c++) {
      pads[d * 2 * GRID_SIZE + c] = hotcuePad(d, c + 1);
      pads[(d * 2 + 1) * GRID_SIZE + c] = loopPad(d, DJ_LOOP_ROW[c], true);
    }
  }
  const side: (PadAssignment | null)[] = [];
  for (let d = 0; d < 4; d++) {
    side.push({ action: "deck.play", params: { deck: d }, modifier: { action: "deck.cue", params: { deck: d } } });
    side.push({ action: "deck.sync", params: { deck: d }, modifier: { action: "deck.slip", params: { deck: d } } });
  }
  return {
    schema: PROFILE_SCHEMA,
    id: PROFILE_IDS.fourDeck,
    name: "Four Deck Performance",
    kind: "performance",
    factory: PROFILE_IDS.fourDeck,
    factoryVersion: FACTORY_VERSIONS[PROFILE_IDS.fourDeck],
    colour: "#30d060",
    studio: null,
    description: "All 32 hot cues and loop lengths for decks A–D at once. Side: play and sync per deck (Mixer + play = cue, Mixer + sync = slip). Mixer + loop pad = beat roll. Decks C/D need 4 DECK mode.",
    banks: [{ name: "Decks A–D", pads, side, rows: [0, 1, 2, 3].flatMap((d) => [`Deck ${L(d)} hot cues`, `Deck ${L(d)} loops ⅛ … 16`]) }],
  };
}

/** Beat rolls and beat jumps for all four decks; side buttons: slip and performance exit per deck. */
export function beatRollPerformanceProfile(): LaunchpadProfile {
  const pads = emptyPads();
  for (let d = 0; d < 4; d++) {
    for (let c = 0; c < GRID_SIZE; c++) {
      pads[d * 2 * GRID_SIZE + c] = rollPad(d, DJ_LOOP_ROW[c]);
      pads[(d * 2 + 1) * GRID_SIZE + c] = jumpPad(d, JUMP_ROW[c]);
    }
  }
  const side: (PadAssignment | null)[] = [];
  for (let d = 0; d < 4; d++) {
    side.push({ action: "deck.slip", params: { deck: d } });
    side.push({ action: "deck.performance.exit", params: { deck: d } });
  }
  return {
    schema: PROFILE_SCHEMA,
    id: PROFILE_IDS.beatRoll,
    name: "Beat Roll Performance",
    kind: "performance",
    factory: PROFILE_IDS.beatRoll,
    factoryVersion: FACTORY_VERSIONS[PROFILE_IDS.beatRoll],
    colour: "#ff50c0",
    studio: null,
    description: "Hold a roll pad to roll, let go to carry on where the track would be. Beat jumps below each roll row. Side: slip on/off and exit (roll / slip / loop) per deck. Mixer + roll pad = normal loop. Decks C/D need 4 DECK mode.",
    banks: [{ name: "Decks A–D", pads, side, rows: [0, 1, 2, 3].flatMap((d) => [`Deck ${L(d)} rolls ⅛ … 16`, `Deck ${L(d)} beat jump −16 … +16`]) }],
  };
}

export function samplerPerformanceProfile(): LaunchpadProfile {
  const pads = emptyPads();
  for (let i = 0; i < PAD_COUNT; i++) {
    const row = Math.floor(i / GRID_SIZE);
    pads[i] = { action: "sampler.pad", params: { pad: i + 1 }, modifier: { action: "sampler.pad.stop", params: { pad: i + 1 } }, colour: SAMPLER_ROWS[row].colour };
  }
  const side = emptySide();
  side[7] = { action: "sampler.stopall" };
  return {
    schema: PROFILE_SCHEMA,
    id: PROFILE_IDS.sampler,
    name: "Sampler Performance",
    kind: "performance",
    factory: PROFILE_IDS.sampler,
    factoryVersion: FACTORY_VERSIONS[PROFILE_IDS.sampler],
    colour: "#ffb020",
    studio: "production",
    description: "All 64 Sampler slots (banks A–D, two rows per bank). Modifier + pad stops a slot; the bottom side button stops everything.",
    banks: [{ name: "Slots A1–D16", pads, side, rows: SAMPLER_ROWS.map((r, i) => `${r.name} · ${"ABCD"[Math.floor(i / 2)]}${(i % 2) * 8 + 1}–${(i % 2) * 8 + 8}`) }],
  };
}

export function diagnosticsProfile(): LaunchpadProfile {
  return {
    schema: PROFILE_SCHEMA,
    id: PROFILE_IDS.diagnostics,
    name: "Hardware Diagnostics",
    kind: "diagnostics",
    factory: PROFILE_IDS.diagnostics,
    factoryVersion: FACTORY_VERSIONS[PROFILE_IDS.diagnostics],
    colour: "#ff3030",
    studio: null,
    description: "Tests buttons and LEDs. Never triggers decks, samples or recording. Hold any top button for 1 s to leave.",
    banks: [{ name: "Diagnostics", pads: emptyPads(), side: emptySide() }],
  };
}

// ───────────────────────────── Phase 2B: stems ─────────────────────────────

const STEMS = ["Vocals", "Drums", "Bass", "Instruments"];
const prepare = (deck: number) => ({ action: "stems.prepare", params: { deck } });

/** Four decks, two rows each: mute | solo, then hold-to-isolate | restore. Side: restore all / cancel queued per deck. */
export function stemsPerformanceProfile(): LaunchpadProfile {
  const pads = emptyPads();
  const side: (PadAssignment | null)[] = [];
  for (let d = 0; d < 4; d++) {
    for (let k = 0; k < 4; k++) {
      pads[d * 16 + k] = { action: "stem.mute", params: { deck: d, stem: k, mode: "toggle", quantize: "default" }, modifier: prepare(d) };
      pads[d * 16 + 4 + k] = { action: "stem.solo", params: { deck: d, stem: k, quantize: "default" }, modifier: prepare(d) };
      pads[d * 16 + 8 + k] = { action: "stem.hold", params: { deck: d, stem: k }, modifier: prepare(d) };
      pads[d * 16 + 12 + k] = { action: "stem.restore", params: { deck: d, stem: k, quantize: "default" } };
    }
    side.push({ action: "stem.restore", params: { deck: d, stem: "all", quantize: "immediate" } }, { action: "stems.cancel", params: { deck: d } });
  }
  return {
    schema: PROFILE_SCHEMA,
    id: PROFILE_IDS.stems,
    name: "Stems Performance",
    kind: "performance",
    factory: PROFILE_IDS.stems,
    factoryVersion: FACTORY_VERSIONS[PROFILE_IDS.stems],
    colour: "#ff50a0",
    studio: null,
    description: "Decks A–D, two rows each: stem mute (V D B I) | stem solo, then hold-to-isolate | restore stem. Mute/solo follow the deck quantise (amber = queued; press again to cancel). Mixer + pad prepares the deck's stems. Side: restore all / cancel queued per deck.",
    banks: [{ name: "Decks A–D", pads, side, rows: [0, 1, 2, 3].flatMap((d) => [`Deck ${L(d)} mute ${STEMS.map((x) => x[0]).join(" ")} · solo`, `Deck ${L(d)} hold-isolate · restore`]) }],
  };
}

/** Stem swapping for pairs A/B (rows 1–4) and C/D (rows 5–8): source per stem, plus presets, prep and quantise. */
export function stemSwapPerformanceProfile(): LaunchpadProfile {
  const pads = emptyPads();
  const side: (PadAssignment | null)[] = [];
  const sources = ["a", "b", "both", "none"] as const;
  const extras = (pair: "ab" | "cd", a: number, b: number): (PadAssignment | null)[][] => [
    ["vocal-swap", "drum-swap", "bass-swap", "acapella-blend"].map((preset) => ({ action: "stem.blend", params: { pair, preset, quantize: "default" } })),
    ["instrumental-blend", "double-drop", "clean-transition", "restore-all"].map((preset) => ({ action: "stem.blend", params: { pair, preset, quantize: "default" } })),
    [prepare(a), prepare(b), { action: "stem.pair.quantize", params: { pair, quantize: "immediate" } }, { action: "stem.pair.quantize", params: { pair, quantize: "1" } }],
    [{ action: "stem.pair.quantize", params: { pair, quantize: "1bar" } }, { action: "stem.pair.quantize", params: { pair, quantize: "2bar" } }, { action: "stem.pair.quantize", params: { pair, quantize: "4bar" } }, { action: "stem.pair.cancel", params: { pair } }],
  ];
  for (const [base, pair, a, b] of [[0, "ab", 0, 1], [4, "cd", 2, 3]] as const) {
    const more = extras(pair, a, b);
    for (let r = 0; r < 4; r++) {
      for (let k = 0; k < 4; k++) pads[(base + r) * 8 + k] = { action: "stem.source", params: { pair, stem: k, source: sources[r], quantize: "default" } };
      for (let c = 0; c < 4; c++) pads[(base + r) * 8 + 4 + c] = more[r][c];
    }
    side.push({ action: "stems.toggle", params: { deck: a } }, { action: "stems.toggle", params: { deck: b } }, { action: "deck.sync", params: { deck: a } }, { action: "deck.sync", params: { deck: b } });
  }
  const rows = (x: string, y: string) => [`${STEMS.map((n) => n[0]).join(" ")} from deck ${x} · Vocal/Drum/Bass swap, Acapella`, `… from deck ${y} · Instrumental, Double drop, Clean, Restore`, `… from both · prep ${x}, prep ${y}, Q now, Q beat`, `… from neither · Q bar, 2 bars, 4 bars, cancel`];
  return {
    schema: PROFILE_SCHEMA,
    id: PROFILE_IDS.stemSwap,
    name: "Stem Swap Performance",
    kind: "performance",
    factory: PROFILE_IDS.stemSwap,
    factoryVersion: FACTORY_VERSIONS[PROFILE_IDS.stemSwap],
    colour: "#c080ff",
    studio: null,
    description: "Pick which deck of a pair supplies each stem (pads 1–4: first deck / second / both / neither), blend presets, preparation and the pair's swap quantise (pads 5–8). Swaps change both decks in the same audio block on the boundary. Rows 1–4: A/B, rows 5–8: C/D. Side: STEMS on/off and SYNC per deck.",
    banks: [{ name: "Pairs A/B · C/D", pads, side, rows: [...rows("A", "B"), ...rows("C", "D")] }],
  };
}

/** Eight vertical stem faders per bank (bank 1: A/B, bank 2: C/D); side = reset that column to full. */
export function stemMixerProfile(): LaunchpadProfile {
  const bank = (name: string, a: number, b: number): ProfileBank => {
    const pads = emptyPads();
    const side: (PadAssignment | null)[] = [];
    for (let c = 0; c < 8; c++) {
      const deck = c < 4 ? a : b;
      const stem = c % 4;
      for (let r = 0; r < 8; r++) pads[r * 8 + c] = { action: "stem.level", params: { deck, stem, level: 7 - r }, modifier: { action: "stem.mute", params: { deck, stem, mode: "toggle", quantize: "immediate" } } };
      side.push({ action: "stem.level", params: { deck: c < 4 ? a : b, stem: c % 4, level: 7 }, modifier: { action: "stem.restore", params: { deck: c < 4 ? a : b, stem: "all", quantize: "immediate" } } });
    }
    return { name, pads, side, rows: ["Full (0 dB)", "−3 dB", "−6 dB", "−10 dB", "−15 dB", "−21 dB", "−30 dB", "Silent"] };
  };
  return {
    schema: PROFILE_SCHEMA,
    id: PROFILE_IDS.stemMixer,
    name: "Stem Mixer",
    kind: "performance",
    factory: PROFILE_IDS.stemMixer,
    factoryVersion: FACTORY_VERSIONS[PROFILE_IDS.stemMixer],
    colour: "#40a0ff",
    studio: null,
    description: "Eight stem faders: columns = vocals, drums, bass, instruments of the first deck, then of the second. Top pad = full level, bottom = silent (perceptual dB steps, never above full). Mixer + pad mutes; side button = that stem back to full (Mixer + side: all stems of the deck restored). ▼ for decks C/D.",
    banks: [bank("Decks A / B", 0, 1), bank("Decks C / D", 2, 3)],
  };
}

/** Echo / reverb / delay sends on single stems (genuine stem effects), plus hold-isolate per stem. */
export function stemFxPerformanceProfile(): LaunchpadProfile {
  const pads = emptyPads();
  const side: (PadAssignment | null)[] = [];
  const fx = (deck: number, stem: number, effect: string): PadAssignment => ({ action: "stem.fx", params: { deck, stem, effect, mode: "hold" }, modifier: { action: "stem.fx", params: { deck, stem, effect, mode: "latch" } } });
  for (let d = 0; d < 4; d++) {
    for (let k = 0; k < 4; k++) {
      pads[d * 16 + k] = fx(d, k, "echo");
      pads[d * 16 + 4 + k] = fx(d, k, "reverb");
      pads[d * 16 + 8 + k] = fx(d, k, "delay");
      pads[d * 16 + 12 + k] = { action: "stem.hold", params: { deck: d, stem: k } };
    }
    side.push({ action: "deck.fx.off", params: { deck: d } }, { action: "stem.restore", params: { deck: d, stem: "all", quantize: "immediate" } });
  }
  return {
    schema: PROFILE_SCHEMA,
    id: PROFILE_IDS.stemFx,
    name: "Stem FX Performance",
    kind: "performance",
    factory: PROFILE_IDS.stemFx,
    factoryVersion: FACTORY_VERSIONS[PROFILE_IDS.stemFx],
    colour: "#00c8ff",
    studio: null,
    description: "Send effects on single stems: echo | reverb (row 1), delay | hold-isolate (row 2) for each of decks A–D. Hold a pad; Mixer + pad latches. One stem per FX unit at a time (FX1 = A/C, FX2 = B/D). Insert effects (filter, gate, roll, flanger, bitcrusher) can't target one stem yet. Side: FX off / restore stems per deck.",
    banks: [{ name: "Decks A–D", pads, side, rows: [0, 1, 2, 3].flatMap((d) => [`Deck ${L(d)} echo ${STEMS.map((x) => x[0]).join(" ")} · reverb`, `Deck ${L(d)} delay · hold-isolate`]) }],
  };
}

// ───────────── Phase 2C: mixer profiles (core/mixer/registry.ts; docs/user-guides "Mixer profiles") ─────────────

/** Channel Mixer columns (left → right): decks A–D, Sampler, Live Looper, Vocal, Master. */
export const MIXER_COLUMNS = ["deck1", "deck2", "deck3", "deck4", "sampler", "looper", "vocal", "master"] as const;
const DECK_CHANNELS = ["deck1", "deck2", "deck3", "deck4"] as const;
const VOLUME_ROWS = ["Full (0 dB)", "−3 dB", "−6 dB", "−10 dB", "−15 dB", "−21 dB", "−30 dB", "Silent"];
const BIPOLAR_ROWS = (top: string, bottom: string) => [`${top} (end)`, top, `${top} (less)`, "Centre (exact)", "Centre (exact)", `${bottom} (less)`, bottom, `${bottom} (end)`];

/** Mixer + pad on a fader: a fine step (1 dB for volumes) — and the explicit takeover of an Auto EQ band. */
const faderPad = (channel: string, param: string, pad: number): PadAssignment => ({ action: "mixer.fader", params: { channel, param, pad, mode: "set" }, modifier: { action: "mixer.fader", params: { channel, param, pad, mode: "fine" } } });

/** A full fader column (top row = pad 7). */
function faderColumn(pads: (PadAssignment | null)[], col: number, channel: string, param: string, extra?: (pad: number) => Partial<PadAssignment>): void {
  for (let r = 0; r < GRID_SIZE; r++) {
    const pad = GRID_SIZE - 1 - r;
    pads[r * GRID_SIZE + col] = { ...faderPad(channel, param, pad), ...(extra?.(pad) ?? null) };
  }
}

const toggle = (channel: string, t: string, mode: "set" | "fine" = "set"): ActionBinding => ({ action: "mixer.toggle", params: { channel, toggle: t, mode } });
const reset = (channel: string, what: string, mode: "set" | "fine" = "set"): ActionBinding => ({ action: "mixer.reset", params: { channel, what, mode } });
const step = (channel: string, param: string, direction: number, mode: "set" | "fine" = "set"): ActionBinding => ({ action: "mixer.step", params: { channel, param, direction, mode } });
const page = (bank: number): PadAssignment => ({ action: "controller.bank.select", params: { bank } });

const mixerProfile = (id: string, name: string, colour: string, description: string, banks: ProfileBank[]): LaunchpadProfile => ({
  schema: PROFILE_SCHEMA,
  id,
  name,
  kind: "performance",
  factory: id,
  factoryVersion: FACTORY_VERSIONS[id],
  colour,
  studio: null,
  description,
  banks,
});

/** Eight channel faders; side buttons mute (Mixer + side: CUE/PFL or solo; hold: channel sound to neutral). */
export function channelMixerProfile(): LaunchpadProfile {
  const pads = emptyPads();
  const side = emptySide();
  MIXER_COLUMNS.forEach((ch, c) => faderColumn(pads, c, ch, "volume"));
  // Press again to restore (un-mute). No long press here: it would only fire after the mute had toggled.
  DECK_CHANNELS.forEach((ch, d) => (side[d] = { ...toggle(ch, "mute"), modifier: toggle(ch, "pfl") }));
  side[4] = { action: "sampler.stopall", params: {}, label: "Stop all pads" };
  side[5] = { ...toggle("looper", "mute") };
  side[6] = { ...toggle("vocal", "mute"), label: "Monitoring off" };
  // side[7]: Master — never muted or soloed from a controller.
  const loopPads = emptyPads();
  const loopSide = emptySide();
  for (let i = 0; i < GRID_SIZE; i++) {
    faderColumn(loopPads, i, `looper.track${i + 1}`, "volume");
    loopSide[i] = { ...toggle(`looper.track${i + 1}`, "mute"), modifier: toggle(`looper.track${i + 1}`, "solo") };
  }
  return mixerProfile(PROFILE_IDS.channelMixer, "Channel Mixer", "#ffd000",
    "Eight channel faders: decks A–D, Sampler (pad volume), Live Looper, Vocal (monitor level), Master. Top = full (unity, never above), bottom = silent; Mixer + pad = 1 dB fine step. Side button n = the column's channel: mute — press again to un-mute (Mixer + side: CUE/PFL). Sampler side: stop all pads. EQ, filter and pan go back to neutral from the EQ Mixer and Filter & Pan resets. Master is never muted. Unavailable channels stay dark (decks C/D in 2 DECK mode, Vocal without a mic input). ▼ for the eight loop tracks (side: mute, Mixer + side: solo).",
    [{ name: "Channels", pads, side, rows: VOLUME_ROWS }, { name: "Loop tracks", pads: loopPads, side: loopSide, rows: VOLUME_ROWS }]);
}

/** One EQ band across decks A–D (columns 1–4) with each deck's kill and resets (columns 5–8); High / Mid / Low pages. */
export function eqMixerProfile(): LaunchpadProfile {
  const bank = (band: "high" | "mid" | "low", label: string): ProfileBank => {
    const pads = emptyPads();
    const side = emptySide();
    DECK_CHANNELS.forEach((ch, d) => {
      // Bottom pad + Mixer = kill toggle; hold a centre pad = all three bands flat.
      faderColumn(pads, d, ch, `eq.${band}`, (pad) => (pad === 0 ? { modifier: toggle(ch, `kill.${band}`, "fine") } : pad === 3 || pad === 4 ? { longPress: reset(ch, "eq", "fine") } : {}));
      pads[0 * GRID_SIZE + 4 + d] = { ...toggle(ch, `kill.${band}`), modifier: toggle(ch, `kill.${band}`, "fine") };
      pads[1 * GRID_SIZE + 4 + d] = { ...reset(ch, `eq.${band}`), modifier: reset(ch, `eq.${band}`, "fine") };
      pads[2 * GRID_SIZE + 4 + d] = { ...reset(ch, "eq"), modifier: reset(ch, "eq", "fine") };
      pads[7 * GRID_SIZE + 4 + d] = { ...toggle(ch, "pfl") };
    });
    side[0] = page(1);
    side[1] = page(2);
    side[2] = page(3);
    return { name: label, pads, side, rows: [`+6 dB · ${label} kill A–D`, `+4 dB · reset ${label} A–D`, "+2 dB · reset all EQ A–D", "Flat", "Flat", "−6 dB", "−12 dB", "Full cut · CUE A–D"] };
  };
  return mixerProfile(PROFILE_IDS.eqMixer, "EQ Mixer", "#ff3000",
    "One EQ band at a time for decks A–D (columns 1–4): the two middle pads are exactly flat, up to +6 dB, down to a full cut (the mixer's existing EQ range). Mixer + pad = fine step (and takes the band over from Auto EQ during an Auto DJ transition); Mixer + bottom pad = kill; hold a middle pad = all bands flat. Columns 5–8 (decks A–D): kill, reset this band, reset all bands, CUE. Side 1–3: High / Mid / Low pages. Only the decks have EQ.",
    [bank("high", "High"), bank("mid", "Mid"), bank("low", "Low")]);
}

/** Channel filter and the new native pan for decks A–D, with resets and steps. */
export function filterPanProfile(): LaunchpadProfile {
  const filter = emptyPads();
  const pan = emptyPads();
  DECK_CHANNELS.forEach((ch, d) => {
    faderColumn(filter, d, ch, "filter");
    filter[0 * GRID_SIZE + 4 + d] = { ...reset(ch, "filter") };
    filter[1 * GRID_SIZE + 4 + d] = { ...step(ch, "filter", 1), modifier: step(ch, "filter", 1, "fine") };
    filter[2 * GRID_SIZE + 4 + d] = { ...step(ch, "filter", -1), modifier: step(ch, "filter", -1, "fine") };
    faderColumn(pan, d, ch, "pan");
    pan[0 * GRID_SIZE + 4 + d] = { ...reset(ch, "pan") };
    pan[1 * GRID_SIZE + 4 + d] = { ...step(ch, "pan", 1), modifier: step(ch, "pan", 1, "fine"), label: `${L(d)} PAN ▶` };
    pan[2 * GRID_SIZE + 4 + d] = { ...step(ch, "pan", -1), modifier: step(ch, "pan", -1, "fine"), label: `◀ ${L(d)} PAN` };
  });
  const side = () => {
    const s = emptySide();
    s[0] = page(1);
    s[1] = page(2);
    return s;
  };
  return mixerProfile(PROFILE_IDS.filterPan, "Filter & Pan", "#30d0ff",
    "Filter page: the channel colour filter for decks A–D — up = high-pass, down = low-pass, the two middle pads = open (exact). Pan page: stereo balance — up = right, down = left, middle pads = exact centre. Mixer + pad = fine step. Columns 5–8 (decks A–D): reset, step up, step down. Side 1–2: Filter / Pan. The filter's resonance is fixed (no resonance control); only the decks have filter and pan.",
    [
      { name: "Filter", pads: filter, side: side(), rows: BIPOLAR_ROWS("High-pass", "Low-pass").map((r, i) => (i === 0 ? `${r} · reset A–D` : i === 1 ? `${r} · step ▲ A–D` : i === 2 ? `${r} · step ▼ A–D` : r)) },
      { name: "Pan", pads: pan, side: side(), rows: BIPOLAR_ROWS("Right", "Left").map((r, i) => (i === 0 ? `${r} · centre A–D` : i === 1 ? `${r} · step right A–D` : i === 2 ? `${r} · step left A–D` : r)) },
    ]);
}

/** The two FX units: levels and slot parameters as faders; effects, beats, target and deck assignment. */
export function fxMixerProfile(): LaunchpadProfile {
  const fxFader = (pads: (PadAssignment | null)[], col: number, unit: number, control: string) => {
    for (let r = 0; r < GRID_SIZE; r++) {
      const pad = GRID_SIZE - 1 - r;
      pads[r * GRID_SIZE + col] = { action: "mixer.fx.fader", params: { unit, control, pad, mode: "set" }, modifier: { action: "mixer.fx.fader", params: { unit, control, pad, mode: "fine" } } };
    }
  };
  const side = () => {
    const s = emptySide();
    for (const u of [1, 2]) {
      for (let k = 1; k <= 3; k++) s[(u - 1) * 4 + k - 1] = { action: "mixer.fx.slot", params: { unit: u, slot: k, op: "toggle" } };
      s[(u - 1) * 4 + 3] = { action: "mixer.fx.reset", params: { unit: u } };
    }
    return s;
  };
  const levels = emptyPads();
  for (const u of [1, 2]) ["mix", "slot1", "slot2", "slot3"].forEach((c, i) => fxFader(levels, (u - 1) * 4 + i, u, c));
  const routing = emptyPads();
  for (const u of [1, 2]) {
    const top = (u - 1) * 4;
    for (let k = 1; k <= 3; k++) {
      routing[top * GRID_SIZE + k - 1] = { action: "mixer.fx.slot", params: { unit: u, slot: k, op: "toggle" } };
      routing[(top + 1) * GRID_SIZE + k - 1] = { action: "mixer.fx.slot", params: { unit: u, slot: k, op: "next" } };
      routing[(top + 2) * GRID_SIZE + k - 1] = { action: "mixer.fx.slot", params: { unit: u, slot: k, op: "prev" } };
    }
    routing[top * GRID_SIZE + 3] = { action: "mixer.fx.target", params: { unit: u } };
    routing[top * GRID_SIZE + 4] = { action: "mixer.fx.beats", params: { unit: u, direction: -1 } };
    routing[top * GRID_SIZE + 5] = { action: "mixer.fx.beats", params: { unit: u, direction: 1 } };
    routing[top * GRID_SIZE + 6] = { action: "mixer.fx.reset", params: { unit: u } };
    for (let d = 0; d < 4; d++) routing[(top + 1) * GRID_SIZE + 4 + d] = { action: "mixer.fx.assign", params: { unit: u, deck: d } };
  }
  return mixerProfile(PROFILE_IDS.fxMixer, "FX Mixer", "#00c8ff",
    "The two existing FX units. Page 1: faders for FX1 level, slot 1–3 parameters (columns 1–4) and the same for FX2 (columns 5–8); Mixer + pad = fine step. Page 2: slot on/off, next / previous effect, target (whole deck or one stem — lit in the stem's colour), beat length, reset, and which decks feed each unit (lit in the deck's colour). A unit serves every deck assigned to it — it is not a per-channel effect. Violet = Auto DJ's Echo Out is using the unit (refused until it ends). Side: slot on/off and reset for FX1 (1–4) and FX2 (5–8).",
    [
      { name: "Levels & parameters", pads: levels, side: side(), rows: ["100%", "86%", "71%", "57%", "43%", "29%", "14%", "0%"] },
      { name: "Effects & routing", pads: routing, side: side(), rows: ["FX1 on/off · target · beats · reset", "FX1 next effect · assign A–D", "FX1 previous effect", null, "FX2 on/off · target · beats · reset", "FX2 next effect · assign A–D", "FX2 previous effect", null] },
    ]);
}

/** Common mixing and transport controls for all four decks at once (two columns per deck). */
export function performanceMixerProfile(): LaunchpadProfile {
  const pads = emptyPads();
  DECK_CHANNELS.forEach((ch, d) => {
    const a = 2 * d;
    const b = a + 1;
    const at = (r: number, c: number, p: PadAssignment) => (pads[r * GRID_SIZE + c] = p);
    at(0, a, { ...toggle(ch, "kill.high"), modifier: reset(ch, "eq.high", "fine") });
    at(1, a, { ...toggle(ch, "kill.mid"), modifier: reset(ch, "eq.mid", "fine") });
    at(2, a, { ...toggle(ch, "kill.low"), modifier: reset(ch, "eq.low", "fine") });
    at(3, a, { ...reset(ch, "eq"), modifier: reset(ch, "eq", "fine") });
    at(0, b, { action: "deck.play", params: { deck: d }, modifier: { action: "deck.cue", params: { deck: d } } });
    at(1, b, { action: "deck.sync", params: { deck: d } });
    at(2, b, { ...toggle(ch, "pfl") });
    at(3, b, { ...toggle(ch, "mute") });
    at(4, a, { ...step(ch, "filter", -1), modifier: reset(ch, "filter"), label: `${L(d)} LPF ▼` });
    at(4, b, { ...step(ch, "filter", 1), modifier: reset(ch, "filter"), label: `${L(d)} HPF ▲` });
    at(5, a, { ...step(ch, "pan", -1), modifier: reset(ch, "pan"), label: `◀ ${L(d)} PAN` });
    at(5, b, { ...step(ch, "pan", 1), modifier: reset(ch, "pan"), label: `${L(d)} PAN ▶` });
    at(6, a, { ...step(ch, "volume", -1), modifier: step(ch, "volume", -1, "fine") });
    at(6, b, { ...step(ch, "volume", 1), modifier: step(ch, "volume", 1, "fine") });
    at(7, a, { action: "deck.fx", params: { deck: d, effect: "echo", mode: "latch" }, label: `${L(d)} FX ON` });
    at(7, b, { action: "deck.fx.off", params: { deck: d } });
  });
  return mixerProfile(PROFILE_IDS.performanceMixer, "Performance Mixer", "#ff8020",
    "All four decks at once, two columns each (A, B, C, D left → right). Rows: high kill | play (Mixer: cue) · mid kill | sync · low kill | CUE (PFL) · EQ reset | mute · filter ▼ low-pass | filter ▲ high-pass (Mixer: open) · pan left | pan right (Mixer: centre) · volume down | up (Mixer: 1 dB) · echo on | effects off. Mixer + kill = reset that band. The DJ mixer has no channel solo, so CUE (PFL) takes its place. Decks C/D stay dark in 2 DECK mode.",
    [{ name: "Decks A–D", pads, side: emptySide(), rows: ["High kill · play", "Mid kill · sync", "Low kill · CUE", "EQ reset · mute", "Filter ▼ · ▲", "Pan ◀ · ▶", "Volume − · +", "Echo on · FX off"] }]);
}

/** Eight level meters (dBFS) with peak hold and clip lights. Read-only: pads never change audio. */
export function meterBridgeProfile(): LaunchpadProfile {
  const pads = emptyPads();
  MIXER_COLUMNS.forEach((ch, c) => {
    for (let r = 0; r < GRID_SIZE; r++) pads[r * GRID_SIZE + c] = { action: "mixer.meter", params: { channel: ch, segment: GRID_SIZE - 1 - r } };
  });
  const side = emptySide();
  side[7] = { action: "mixer.meter.reset", params: {} };
  return mixerProfile(PROFILE_IDS.meterBridge, "Audio Meter Bridge", "#00ff30",
    "Level meters for decks A–D (after the channel fader), Sampler/studio return, Live Looper, Vocal (mic input) and Master (before the clip guard), in dBFS. Green, amber from −6 dBFS, the top pad red only when the signal reaches full scale (latched for 2 s). The bright pad is the peak hold. Pressing a meter clears its peak hold; side 8 clears all. Unavailable channels stay dark. Rate, scale and release: Settings → Launchpad.",
    [{ name: "Meters", pads, side, rows: ["0 dBFS — clip", "−3 dBFS", "−6 dBFS", "−12 dBFS", "−21 dBFS", "−30 dBFS", "−39 dBFS", "−48 dBFS"] }]);
}

/** Profile categories (selector pages and the profile list): page 1 = DJ, Sampler and Stems, page 2 = Mixer + Diagnostics. */
export type ProfileCategory = "dj" | "sampler" | "stems" | "mixer" | "production" | "diagnostics";
export const CATEGORY_LABELS: Record<ProfileCategory, string> = { dj: "DJ", sampler: "Sampler", stems: "Stems", mixer: "Mixer", production: "Production", diagnostics: "Diagnostics" };
const CATEGORY_BY_FACTORY: Record<string, ProfileCategory> = {
  [PROFILE_IDS.dj]: "dj",
  [PROFILE_IDS.fourDeck]: "dj",
  [PROFILE_IDS.beatRoll]: "dj",
  [PROFILE_IDS.sampler]: "sampler",
  [PROFILE_IDS.stems]: "stems",
  [PROFILE_IDS.stemSwap]: "stems",
  [PROFILE_IDS.stemMixer]: "stems",
  [PROFILE_IDS.stemFx]: "stems",
  [PROFILE_IDS.channelMixer]: "mixer",
  [PROFILE_IDS.eqMixer]: "mixer",
  [PROFILE_IDS.filterPan]: "mixer",
  [PROFILE_IDS.fxMixer]: "mixer",
  [PROFILE_IDS.performanceMixer]: "mixer",
  [PROFILE_IDS.meterBridge]: "mixer",
  [PROFILE_IDS.diagnostics]: "diagnostics",
};
/** A profile's category: its factory's (custom profiles inherit the one they started from). */
export function profileCategory(p: Pick<LaunchpadProfile, "id" | "factory" | "kind" | "studio">): ProfileCategory {
  if (p.kind === "diagnostics") return "diagnostics";
  return CATEGORY_BY_FACTORY[p.factory ?? ""] ?? CATEGORY_BY_FACTORY[p.id] ?? (p.studio === "production" ? "production" : "dj");
}

/** Order = profile selector rows (8 per page; ▲ ▼ page) and ◀ ▶ stepping (which skips Diagnostics). */
export function factoryProfiles(): LaunchpadProfile[] {
  return [
    djPerformanceProfile(),
    samplerPerformanceProfile(),
    fourDeckPerformanceProfile(),
    beatRollPerformanceProfile(),
    stemsPerformanceProfile(),
    stemSwapPerformanceProfile(),
    stemMixerProfile(),
    stemFxPerformanceProfile(),
    channelMixerProfile(),
    eqMixerProfile(),
    filterPanProfile(),
    fxMixerProfile(),
    performanceMixerProfile(),
    meterBridgeProfile(),
    diagnosticsProfile(),
  ];
}

function deepFreeze<T>(o: T): T {
  if (o && typeof o === "object" && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o as Record<string, unknown>)) deepFreeze(v);
  }
  return o;
}

let factoryCache: readonly LaunchpadProfile[] | null = null;

/**
 * The current factory profiles, built once and shared (deep-frozen: callers clone before editing — the
 * LED engine reads them for every button of every frame, so rebuilding them each time was costly).
 */
export function factoryProfileList(): readonly LaunchpadProfile[] {
  return (factoryCache ??= deepFreeze(factoryProfiles()));
}

/** A factory profile — the current defaults (shared, read-only), or an older `version` of them (for migrating saved edits). */
export function factoryProfile(id: string, version?: number): LaunchpadProfile | null {
  if (id === PROFILE_IDS.dj && version !== undefined) return djPerformanceProfile(Math.max(1, Math.min(version, FACTORY_VERSIONS[id])));
  return factoryProfileList().find((p) => p.id === id) ?? null;
}

/**
 * Bring a saved factory profile (the user's edits of a factory layout) up to the current factory defaults.
 * A pad, side button or row caption is replaced only if it still has its OLD default — anything the user
 * changed is kept. Custom profiles (their own ids) are never changed; "Restore defaults" gives them the
 * current layout of the factory profile they came from. Returns the same object when nothing changes.
 */
export function migrateProfile(p: LaunchpadProfile): LaunchpadProfile {
  const current = FACTORY_VERSIONS[p.id];
  if (current === undefined || p.factory !== p.id) return p;
  const from = p.factoryVersion ?? 1;
  if (from >= current) return p;
  const old = factoryProfile(p.id, from);
  const now = factoryProfile(p.id);
  if (!old || !now) return p;
  const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  const banks = p.banks.map((bank, bi) => {
    const ob = old.banks[bi];
    const nb = now.banks[bi];
    if (!ob || !nb) return bank;
    return {
      ...bank,
      pads: bank.pads.map((a, i) => (same(a, ob.pads[i]) ? nb.pads[i] : a)),
      side: bank.side.map((a, i) => (same(a, ob.side[i]) ? nb.side[i] : a)),
      rows: bank.rows?.map((r, i) => (same(r, ob.rows?.[i]) ? nb.rows?.[i] ?? r : r)) ?? nb.rows,
    };
  });
  return { ...p, banks, factoryVersion: current, description: same(p.description, old.description) ? now.description : p.description };
}

/** Top row (Up, Down, Left, Right, Session, User 1, User 2, Mixer) — global across profiles. */
export function defaultNavigation(): (PadAssignment | null)[] {
  return [
    { action: "controller.bank.previous" },
    { action: "controller.bank.next" },
    { action: "controller.profile.previous" },
    { action: "controller.profile.next" },
    { action: "controller.profile.selector" },
    { action: "controller.profile.select", params: { profile: PROFILE_IDS.dj } },
    { action: "controller.profile.select", params: { profile: PROFILE_IDS.sampler } },
    { action: "controller.profile.selector" },
  ];
}

/** Hold the Mixer button for the modifier (a quick tap still opens the profile selector). */
export const DEFAULT_MODIFIER_BUTTON: ButtonId = "top:7";

// ───────────────────────────── validation ─────────────────────────────

function validateBinding(b: ActionBinding, where: string, slot: "main" | "modifier" | "longPress", registry: PadActionRegistry, env: ParamEnv): string[] {
  const def = registry.get(b.action);
  if (!def) return [`${where}: unknown action "${b.action}"`];
  const errors = registry.validateParams(def, b.params, env).map((e) => `${where}: ${e}`);
  if (def.destructive && slot !== "modifier") errors.push(`${where}: "${def.label}" is destructive — it can only be a modifier action`);
  if (def.planned && def.id !== "reserved") errors.push(`${where}: "${def.label}" isn't implemented yet`);
  if (slot !== "main" && def.planned) errors.push(`${where}: a reserved pad can't be a ${slot === "modifier" ? "modifier" : "long-press"} action`);
  return errors;
}

export function validateAssignment(a: PadAssignment, where: string, registry: PadActionRegistry, env: ParamEnv): string[] {
  const errors = validateBinding(a, where, "main", registry, env);
  if (a.modifier) errors.push(...validateBinding(a.modifier, `${where} (modifier)`, "modifier", registry, env));
  if (a.longPress) errors.push(...validateBinding(a.longPress, `${where} (long press)`, "longPress", registry, env));
  if (a.colour != null && !/^#[0-9a-f]{6}$/i.test(a.colour)) errors.push(`${where}: colour must be #rrggbb`);
  if (a.label != null && (typeof a.label !== "string" || a.label.length > 40)) errors.push(`${where}: label must be text up to 40 characters`);
  return errors;
}

/** Everything wrong with a profile (empty = valid). */
export function validateProfile(p: LaunchpadProfile, registry: PadActionRegistry, env: ParamEnv): string[] {
  const errors: string[] = [];
  if (!p || typeof p !== "object") return ["Not a profile"];
  if (p.schema !== PROFILE_SCHEMA) errors.push(`Unsupported profile format (expected ${PROFILE_SCHEMA})`);
  if (typeof p.id !== "string" || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(p.id)) errors.push("Profile id must be lowercase letters, digits and dashes");
  if (typeof p.name !== "string" || !p.name.trim() || p.name.length > 60) errors.push("Profile name must be 1–60 characters");
  if (p.kind !== "performance" && p.kind !== "diagnostics") errors.push("Profile kind must be performance or diagnostics");
  if (typeof p.colour !== "string" || !/^#[0-9a-f]{6}$/i.test(p.colour)) errors.push("Profile colour must be #rrggbb");
  if (!Array.isArray(p.banks) || p.banks.length < 1 || p.banks.length > 16) {
    errors.push("A profile needs 1–16 banks");
    return errors;
  }
  p.banks.forEach((bank, bi) => {
    const bw = `Bank ${bi + 1}`;
    if (!bank || typeof bank.name !== "string") errors.push(`${bw}: missing name`);
    if (!Array.isArray(bank?.pads) || bank.pads.length !== PAD_COUNT) errors.push(`${bw}: needs exactly ${PAD_COUNT} pads`);
    if (!Array.isArray(bank?.side) || bank.side.length !== GRID_SIZE) errors.push(`${bw}: needs exactly ${GRID_SIZE} side buttons`);
    if (p.kind === "diagnostics") return;
    bank?.pads?.forEach((a, i) => {
      if (a) errors.push(...validateAssignment(a, `${bw}, pad row ${Math.floor(i / GRID_SIZE) + 1} col ${(i % GRID_SIZE) + 1}`, registry, env));
    });
    bank?.side?.forEach((a, i) => {
      if (a) errors.push(...validateAssignment(a, `${bw}, side ${i + 1}`, registry, env));
    });
  });
  return errors;
}

// ───────────────────────────── import / export ─────────────────────────────

export const EXPORT_KIND = "dbdj.launchpad-profile-export";

export function exportProfileJson(p: LaunchpadProfile): string {
  return JSON.stringify({ kind: EXPORT_KIND, exportedAt: new Date().toISOString(), profile: p }, null, 2);
}

export type ImportResult = { ok: true; profile: LaunchpadProfile } | { ok: false; errors: string[] };

/**
 * Parses an exported profile. The imported copy always becomes a custom profile (never replaces a
 * factory profile) and gets a fresh id when `takenIds` already has it.
 */
export function importProfileJson(text: string, registry: PadActionRegistry, env: ParamEnv, takenIds: readonly string[]): ImportResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    return { ok: false, errors: [`Not valid JSON: ${err instanceof Error ? err.message : String(err)}`] };
  }
  const candidate = (raw && typeof raw === "object" && "profile" in raw ? (raw as { profile: unknown }).profile : raw) as LaunchpadProfile;
  if (!candidate || typeof candidate !== "object") return { ok: false, errors: ["The file doesn't contain a Launchpad profile"] };
  const profile: LaunchpadProfile = structuredClone({ ...candidate, factory: null });
  if (profile.kind === "diagnostics") return { ok: false, errors: ["Diagnostics profiles can't be imported"] };
  if (typeof profile.id === "string" && takenIds.includes(profile.id)) profile.id = uniqueId(profile.id, takenIds);
  const errors = validateProfile(profile, registry, { ...env, profileIds: [...env.profileIds, profile.id] });
  return errors.length ? { ok: false, errors } : { ok: true, profile };
}

export function uniqueId(base: string, taken: readonly string[]): string {
  const stem = base.replace(/-\d+$/, "").replace(/[^a-z0-9-]/g, "-").slice(0, 56) || "profile";
  for (let n = 2; ; n++) {
    const id = `${stem}-${n}`;
    if (!taken.includes(id)) return id;
  }
}

export function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "profile";
}

/** Short pad caption for loop rows etc. (used by docs/tests). */
export function describeLoopRow(): string {
  return DJ_LOOP_ROW.map(beatsLabel).join(", ");
}

export function isValidButtonId(id: unknown): id is ButtonId {
  return typeof id === "string" && parseButtonId(id) !== null;
}
