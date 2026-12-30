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
  liveFx: "live-performance-fx",
  performanceMixer: "performance-mixer",
  meterBridge: "audio-meter-bridge",
  diagnostics: "hardware-diagnostics",
  lightingDiagnostics: "lighting-diagnostics",
  lightingPerformance: "lighting-performance",
  lightingColours: "lighting-colours",
  lightingDimmer: "lighting-dimmer",
  lightingScenes: "lighting-scenes",
  // Phase L2
  lightingMixer: "lighting-mixer",
  lightingEffects: "lighting-effects",
  lightingFxMixer: "lighting-fx-mixer",
  movingHeadPosition: "moving-head-position",
  movingHeadPatterns: "moving-head-patterns",
  fixtureParameters: "fixture-parameters",
  // Phase L3
  spectrumReactive: "spectrum-reactive",
  stemReactive: "stem-reactive",
  musicalStructure: "musical-structure",
  intelligentLighting: "intelligent-lighting",
  reactiveMixer: "reactive-mixer",
  reactivePerformance: "reactive-performance",
  // Phase L4
  stepSequencer: "lighting-step-sequencer",
  patternPerformance: "lighting-pattern-performance",
  automation: "lighting-automation",
  clipLauncher: "lighting-clip-launcher",
  liveRecorder: "lighting-live-recorder",
  showPerformance: "lighting-show-performance",
  // Phase L5D (hybrid DJ + lighting)
  djLighting: "dj-lighting-performance",
  autoDjLighting: "autodj-lighting",
  stemsLighting: "stems-lighting",
  transitionLighting: "transition-lighting",
  setLighting: "set-lighting-performance",
  hybridCreative: "hybrid-creative-performance",
  pixelDisplay: "pixel-display",
  pixelArtist: "pixel-artist",
  pixelAnimator: "pixel-animator",
  virtualStage: "virtual-stage-control",
  avPerformance: "audio-visual-performance",
  // LS6
  laserPerformance: "laser-performance",
  vdjPerformance: "vdj-performance",
  unifiedShow: "unified-show-control",
  // Performance Keys (WP13)
  keys: "keys-performance",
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
  [PROFILE_IDS.liveFx]: 1,
  [PROFILE_IDS.performanceMixer]: 1,
  [PROFILE_IDS.meterBridge]: 1,
  [PROFILE_IDS.diagnostics]: 1,
  [PROFILE_IDS.lightingDiagnostics]: 1,
  // v2 (Phase L2): row 4 = real effects (sound-to-light toggles moved to Lighting Effects row 3).
  [PROFILE_IDS.lightingPerformance]: 2,
  // v2 (Phase L2): a second bank — colour-wheel slots, amber, UV, colour temperature, more saved palettes.
  [PROFILE_IDS.lightingColours]: 2,
  [PROFILE_IDS.lightingDimmer]: 1,
  [PROFILE_IDS.lightingScenes]: 1,
  [PROFILE_IDS.lightingMixer]: 1,
  [PROFILE_IDS.lightingEffects]: 1,
  [PROFILE_IDS.lightingFxMixer]: 1,
  [PROFILE_IDS.movingHeadPosition]: 1,
  [PROFILE_IDS.movingHeadPatterns]: 1,
  [PROFILE_IDS.fixtureParameters]: 1,
  [PROFILE_IDS.spectrumReactive]: 1,
  [PROFILE_IDS.stemReactive]: 1,
  [PROFILE_IDS.musicalStructure]: 1,
  [PROFILE_IDS.intelligentLighting]: 1,
  [PROFILE_IDS.reactiveMixer]: 1,
  [PROFILE_IDS.reactivePerformance]: 1,
  [PROFILE_IDS.stepSequencer]: 1,
  [PROFILE_IDS.patternPerformance]: 1,
  [PROFILE_IDS.automation]: 1,
  [PROFILE_IDS.djLighting]: 1,
  [PROFILE_IDS.autoDjLighting]: 1,
  [PROFILE_IDS.stemsLighting]: 1,
  [PROFILE_IDS.transitionLighting]: 1,
  [PROFILE_IDS.setLighting]: 1,
  [PROFILE_IDS.hybridCreative]: 1,
  [PROFILE_IDS.pixelDisplay]: 1,
  [PROFILE_IDS.pixelArtist]: 1,
  [PROFILE_IDS.pixelAnimator]: 1,
  [PROFILE_IDS.virtualStage]: 1,
  [PROFILE_IDS.avPerformance]: 1,
  [PROFILE_IDS.laserPerformance]: 1,
  [PROFILE_IDS.vdjPerformance]: 1,
  [PROFILE_IDS.unifiedShow]: 1,
  [PROFILE_IDS.keys]: 1,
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
/**
 * Live Performance FX: eight rows of performance effects aimed at the Live (audible) deck, Master or one deck.
 * Bank 1 is the instrument; bank 2 (bank buttons) picks the target and Hold / Latch. Pads whose effect the app
 * doesn't have is registered as "livefx.unavailable" (none are used by the factory layout any more).
 */
export function liveFxProfile(): LaunchpadProfile {
  const pads = emptyPads();
  const row = (r: number, f: (c: number) => PadAssignment) => { for (let c = 0; c < GRID_SIZE; c++) pads[r * GRID_SIZE + c] = f(c); };
  // Mixer + pad shifts the vocals only (the vocal stem alone, shifted).
  row(0, (c) => ({ action: "livefx.pitch", params: { semitones: [-12, -7, -5, -2, 2, 5, 7, 12][c] }, modifier: { action: "livefx.pitch", params: { semitones: [-12, -7, -5, -2, 2, 5, 7, 12][c], vocals: 1 } } }));
  row(1, (c) => ({ action: "livefx.roll", params: { beats: [0.03125, 0.0625, 0.125, 0.25, 0.5, 1, 2, 4][c] } }));
  row(2, (c) => ({ action: "livefx.effect", params: { effect: ["echo", "reverb", "flanger", "phaser", "delay", "bitcrusher", "gate", "robot"][c] } }));
  row(3, (c) => ({ action: "livefx.filter", params: { side: c < 4 ? "lp" : "hp", amount: [0.75, 0.5, 0.25, 0.1, 0.25, 0.5, 0.75, 0.9][c] } }));
  row(4, (c) => ({ action: "livefx.buildup", params: { kind: ["rise", "sweep", "noise", "spiral", "rollup", "echoup", "build", "drop"][c] } }));
  row(5, (c) => ({ action: "livefx.playback", params: { kind: ["reverse", "brake", "spin", "scratch", "tape", "stutter", "freeze", "glitch"][c] } }));
  row(6, (c) => ({ action: "livefx.stem", params: { pad: ["vocal", "drums", "bass", "other", "vecho", "vpitch", "droll", "bcut"][c] } }));
  row(7, (c) => ({ action: "livefx.combo", params: { slot: c + 1 } }));
  const reset = (what: string): PadAssignment => ({ action: "livefx.reset", params: { what } });
  const side = ["pitch", "roll", "fx", "filter", "cancel", "release", "stems", "panic"].map(reset);
  const setup = emptyPads();
  ["live", "master", "a", "b", "c", "d"].forEach((t, c) => (setup[c] = { action: "livefx.target", params: { target: t } }));
  setup[6] = { action: "livefx.mode", params: { mode: "hold" } };
  setup[7] = { action: "livefx.mode", params: { mode: "latch" } };
  return {
    schema: PROFILE_SCHEMA,
    id: PROFILE_IDS.liveFx,
    name: "Live Performance FX",
    kind: "performance",
    factory: PROFILE_IDS.liveFx,
    factoryVersion: FACTORY_VERSIONS[PROFILE_IDS.liveFx],
    colour: "#00c8ff",
    studio: "dj",
    description: "Rows: pitch shift · beat rolls · live effects · filters · build-ups · playback tricks · stem effects · eight editable combinations. Hold a pad (default) or latch. Bank 2 (bank buttons) chooses the target — Live (the audible deck), Master (all playing decks) or one deck — and Hold / Latch. Side: Pitch 0, Roll off, FX off, Filter 0, Cancel build-up, Release, Stems 0, Panic. Mixer + a pitch pad shifts the vocals only.",
    banks: [
      { name: "Performance", pads, side, rows: ["Pitch shift −12 … +12", "Beat rolls 1/32 … 4", "Live effects", "Filters LP → HP", "Build-ups and drop", "Playback tricks", "Stem effects", "Combinations 1–8"] },
      { name: "Target and mode", pads: setup, side: [null, null, null, null, null, null, null, reset("panic")], rows: ["Target: Live · Master · Deck A–D · Hold · Latch", null, null, null, null, null, null, null] },
    ],
  };
}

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

// ───────────── Phase L1: lighting profiles (src/controllers/launchpad/lightingActions.ts) ─────────────

const lc = (control: string): ActionBinding => ({ action: "lighting.control", params: { control } });
/** Blackout on every lighting profile: press = ON instantly; Mixer + press = release (deliberate). */
const blackoutPad = (): PadAssignment => ({ ...lc("blackout.on"), modifier: lc("blackout.off") });
/** Output: press = DISARM (the safe direction); Mixer + press = ARM (deliberate). */
const outputPad = (): PadAssignment => ({ ...lc("output.disarm"), modifier: lc("output.arm") });
const groupPad = (group: number, bank: "bank" | "fixed" = "bank"): PadAssignment => ({ action: "lighting.group", params: { group, bank, mode: "only" }, modifier: { action: "lighting.group", params: { group, bank, mode: "toggle" } } });
const LIGHT_LEVELS = [0, 15, 30, 45, 60, 75, 90, 100];

/** Lighting Performance: colours, palettes, groups, effects, timing, levels, scenes, global controls. `version` 1 = the Phase L1 layout. */
export function lightingPerformanceProfile(version = FACTORY_VERSIONS[PROFILE_IDS.lightingPerformance]): LaunchpadProfile {
  const pads = emptyPads();
  const at = (r: number, c: number, p: PadAssignment | null) => (pads[r * GRID_SIZE + c] = p);
  ["red", "orange", "yellow", "green", "cyan", "blue", "purple", "white"].forEach((colour, c) => at(0, c, { action: "lighting.colour", params: { colour } }));
  ["warm", "cool", "pastel", "neon", "sunset", "ocean", "fire", "custom1"].forEach((palette, c) => at(1, c, { action: "lighting.palette", params: { palette } }));
  for (let c = 0; c < 7; c++) at(2, c, groupPad(c + 1));
  at(2, 7, groupPad(0));
  if (version >= 2) {
    // Row 4 (v2): real effects — static, pulse, chase, colour fade, rainbow, sweep (calibrated heads), bounce, sparkle.
    ["static", "pulse", "chase", "colourFade", "rainbow", "sweepH", "bounce", "sparkle"].forEach((effect, c) => at(3, c, lfxPad(effect)));
  } else {
    // Row 4 (v1): only effects that existed (sound-to-light and its parts).
    (["static", "sound", "beatFlash", "downbeat", "movement", "intensityDown", "intensityUp"] as const).forEach((effect, c) => at(3, c, { action: "lighting.effect", params: { effect } }));
  }
  // Row 5: launch timing (shared scheduler) and sound-to-light speed.
  (["immediate", "1", "1bar", "2bar", "4bar", "8bar"] as const).forEach((quantize, c) => at(4, c, { action: "lighting.quantize", params: { quantize } }));
  at(4, 6, { action: "lighting.effect", params: { effect: "speedDown" } });
  at(4, 7, { action: "lighting.effect", params: { effect: "speedUp" } });
  LIGHT_LEVELS.forEach((level, c) => at(5, c, { action: "lighting.level", params: { level } }));
  for (let c = 0; c < 8; c++) at(6, c, { action: "lighting.scene", params: { scene: c + 1, mode: "launch" }, modifier: { action: "lighting.scene", params: { scene: c + 1, mode: "alt" } } });
  at(7, 0, lc("manual"));
  at(7, 1, { ...lc("release"), modifier: lc("release.all") });
  at(7, 2, lc("restore"));
  at(7, 3, { ...lc("preview"), modifier: lc("preview.apply") });
  at(7, 4, outputPad());
  at(7, 5, lc("freeze"));
  at(7, 6, { ...lc("fade"), modifier: lc("quantize.cycle") });
  at(7, 7, blackoutPad());
  const side: (PadAssignment | null)[] = [lc("restore"), { ...lc("group.bank.next"), modifier: lc("group.bank.prev") }, lc("select.all"), lc("select.clear"), lc("master.down"), lc("master.up"), { ...lc("release"), modifier: lc("release.all") }, blackoutPad()];
  return {
    schema: PROFILE_SCHEMA,
    id: PROFILE_IDS.lightingPerformance,
    name: "Lighting Performance",
    kind: "performance",
    factory: PROFILE_IDS.lightingPerformance,
    factoryVersion: version,
    colour: "#ff40ff",
    studio: null,
    description:
      version >= 2
        ? "DJ Lighting from the Launchpad. Row 1 colours · 2 palettes (last = your first saved palette) · 3 fixture groups 1–7 + All (Mixer + pad adds/removes) · 4 effects on the selection: static, pulse, chase, colour fade, rainbow, sweep (calibrated moving heads), bounce, sparkle — press = on / off, Mixer + press = while held (sound-to-light toggles are on Lighting Effects row 3) · 5 launch timing (now, beat, bar, 2/4/8 bars) and sound-to-light speed −/+ · 6 level 0–100 % · 7 scenes 1–8 (Mixer + empty pad captures) · 8 MANUAL, AUTO (release; Mixer: all), RESTORE, PREVIEW (Mixer: go live), OUTPUT (press disarms, Mixer + press ARMS), FREEZE, FADE (Mixer: timing), BLACKOUT (press = on, Mixer + press = release). Side: restore, next group bank, select all, clear, master −/+, release, blackout."
        : "DJ Lighting from the Launchpad. Row 1 colours · 2 palettes (last = your first saved palette) · 3 fixture groups 1–7 + All (Mixer + pad adds/removes) · 4 existing effects: static, sound-to-light, beat pulse, downbeat accent, moving heads, brightness −/+ · 5 launch timing (now, beat, bar, 2/4/8 bars) and speed −/+ · 6 level 0–100 % · 7 scenes 1–8 (Mixer + empty pad captures) · 8 MANUAL, AUTO (release; Mixer: all), RESTORE, PREVIEW (Mixer: go live), OUTPUT (press disarms, Mixer + press ARMS), FREEZE, FADE (Mixer: timing), BLACKOUT (press = on, Mixer + press = release). Side: restore, next group bank, select all, clear, master −/+, release, blackout.",
    banks: [{ name: "Performance", pads, side, rows: ["Colours", "Palettes", "Groups · All", version >= 2 ? "Effects" : "Effects (existing)", "Timing · speed", "Level 0–100 %", "Scenes 1–8", "Manual · Auto · Restore · Preview · Output · Freeze · Fade · Blackout"] }],
  };
}

/** Lighting Colours: 32 colours, 16 palettes, groups, fade / white / restore options; v2 adds the "Wheel · special" bank. */
export function lightingColoursProfile(version = FACTORY_VERSIONS[PROFILE_IDS.lightingColours]): LaunchpadProfile {
  const pads = emptyPads();
  const colours = ["red", "orange", "amber", "yellow", "lime", "green", "mint", "cyan", "turquoise", "sky", "blue", "indigo", "violet", "purple", "magenta", "pink", "warm-white", "neutral-white", "cool-white", "white", "rose", "coral", "gold", "chartreuse", "emerald", "teal", "azure", "lavender", "deep-red", "deep-blue", "uv-purple", "off"];
  colours.forEach((colour, i) => (pads[i] = { action: "lighting.colour", params: { colour } }));
  const palettes = ["fire", "ocean", "neon", "sunset", "ice", "tropical", "underground", "festival", "warm-ambient", "cool-ambient", "monochrome", "warm", "cool", "pastel", "custom1", "custom2"];
  palettes.forEach((palette, i) => (pads[32 + i] = { action: "lighting.palette", params: { palette } }));
  for (let c = 0; c < 7; c++) pads[48 + c] = groupPad(c + 1);
  pads[55] = groupPad(0);
  pads[56] = { ...lc("fade"), modifier: lc("quantize.cycle") };
  pads[57] = { action: "lighting.colour", params: { colour: "warm-white" } };
  pads[58] = { action: "lighting.colour", params: { colour: "cool-white" } };
  pads[59] = { ...lc("release"), modifier: lc("release.all") };
  pads[60] = lc("restore");
  pads[61] = { ...lc("preview"), modifier: lc("preview.apply") };
  pads[62] = lc("manual");
  pads[63] = blackoutPad();
  const side: (PadAssignment | null)[] = [1, 2, 3, 4, 5, 6].map((n) => ({ action: "lighting.colour", params: { colour: `custom${n}` } }) as PadAssignment);
  side.push({ ...lc("group.bank.next"), modifier: lc("group.bank.prev") }, blackoutPad());
  return {
    schema: PROFILE_SCHEMA,
    id: PROFILE_IDS.lightingColours,
    name: "Lighting Colours",
    kind: "performance",
    factory: PROFILE_IDS.lightingColours,
    factoryVersion: version,
    colour: "#ff9020",
    studio: null,
    description:
      version >= 2
        ? "Colours for the selected fixtures. Rows 1–4: 32 colours (whites light an RGBW fixture's white channel too; colour-wheel fixtures take the nearest documented slot, marked approximate) · rows 5–6: 16 palettes (spread in patch order; the last two are your saved palettes 1–2) · row 7: groups 1–7 + All · row 8: FADE time (Mixer: launch timing), warm white, cool white, AUTO (release; Mixer: all), RESTORE, PREVIEW (Mixer: go live), MANUAL, BLACKOUT. Side 1–6: your saved colours 1–6; side 7: next group bank; side 8: blackout. ▼ Bank 2 (wheel · special): colour-wheel slots 1–16, amber, UV (capped by the UV limit) and colour temperature levels, your saved palettes 3–10, groups, controls."
        : "Colours for the selected fixtures. Rows 1–4: 32 colours (whites light an RGBW fixture's white channel too) · rows 5–6: 16 palettes (spread in patch order; the last two are your saved palettes 1–2) · row 7: groups 1–7 + All · row 8: FADE time (Mixer: launch timing), warm white, cool white, AUTO (release; Mixer: all), RESTORE, PREVIEW (Mixer: go live), MANUAL, BLACKOUT. Side 1–6: your saved colours 1–6; side 7: next group bank; side 8: blackout.",
    banks: [{ name: "Colours", pads, side, rows: ["Colours 1–8", "Colours 9–16", "Whites · more", "More colours", "Palettes 1–8", "Palettes 9–16", "Groups · All", "Fade · whites · Auto · Restore · Preview · Manual · Blackout"] }, ...(version >= 2 ? [lightingColoursSpecialBank()] : [])],
  };
}

/** Lighting Colours bank 2 (v2): colour-wheel slots, amber / UV / colour-temperature levels, more palettes. */
function lightingColoursSpecialBank(): ProfileBank {
  const pads = emptyPads();
  const at = (r: number, c: number, p: PadAssignment | null) => (pads[r * GRID_SIZE + c] = p);
  for (let i = 0; i < 16; i++) at(Math.floor(i / 8), i % 8, optionPad("colorWheel", i + 1));
  // Horizontal level rows: pad c = 0 % … 100 % (the lighting.param fader's positions).
  for (let c = 0; c < 8; c++) at(2, c, paramPad("amber", c));
  for (let c = 0; c < 8; c++) at(3, c, paramPad("uv", c));
  for (let c = 0; c < 8; c++) at(4, c, paramPad("colorTemp", c));
  for (let c = 0; c < 8; c++) at(5, c, { action: "lighting.palette", params: { palette: `custom${c + 3}` } });
  for (let c = 0; c < 7; c++) at(6, c, groupPad(c + 1));
  at(6, 7, groupPad(0));
  at(7, 0, { action: "lighting.paramControl", params: { param: "colorWheel", op: "reset" }, modifier: paramCtl("colorWheel", "release") });
  at(7, 1, paramCtl("amber", "release"));
  at(7, 2, paramCtl("uv", "release"));
  at(7, 3, paramCtl("colorTemp", "release"));
  at(7, 4, { ...lc("fade"), modifier: lc("quantize.cycle") });
  at(7, 5, { ...lc("preview"), modifier: lc("preview.apply") });
  at(7, 6, lc("manual"));
  at(7, 7, blackoutPad());
  const side: (PadAssignment | null)[] = [7, 8].map((n) => ({ action: "lighting.colour", params: { colour: `custom${n}` } }) as PadAssignment);
  side.push(lc("select.all"), lc("select.clear"), { ...lc("release"), modifier: lc("release.all") }, lc("restore"), { ...lc("group.bank.next"), modifier: lc("group.bank.prev") }, blackoutPad());
  return { name: "Wheel · special", pads, side, rows: ["Colour wheel 1–8", "Colour wheel 9–16", "Amber 0–100 %", "UV 0–100 % (limited)", "Colour temperature", "Saved palettes 3–10", "Groups · All", "Wheel default · amber / UV / CT auto · fade · preview · manual · blackout"] };
}

/** Lighting Dimmer: group / fixture level faders + the grand master. */
export function lightingDimmerProfile(): LaunchpadProfile {
  const bank = (name: string, target: "group" | "fixture", first: number): ProfileBank => {
    const pads = emptyPads();
    const fader = (col: number, t: string, index: number) => {
      for (let r = 0; r < GRID_SIZE; r++) {
        const pad = GRID_SIZE - 1 - r;
        pads[r * GRID_SIZE + col] = { action: "lighting.fader", params: { target: t, index, pad, mode: "set" }, modifier: { action: "lighting.fader", params: { target: t, index, pad, mode: "fine" } } };
      }
    };
    for (let c = 0; c < 7; c++) fader(c, target, first + c);
    fader(7, "master", 1);
    const side: (PadAssignment | null)[] = [];
    for (let c = 0; c < 7; c++)
      side.push(target === "group" ? { action: "lighting.groupMute", params: { group: first + c, bank: "fixed" } } : { action: "lighting.fixture", params: { fixture: first + c, mode: "select" } });
    side.push(blackoutPad());
    return { name, pads, side, rows: ["100 %", "90 %", "75 %", "60 %", "45 %", "30 %", "15 %", "0 %"] };
  };
  return {
    schema: PROFILE_SCHEMA,
    id: PROFILE_IDS.lightingDimmer,
    name: "Lighting Dimmer",
    kind: "performance",
    factory: PROFILE_IDS.lightingDimmer,
    factoryVersion: FACTORY_VERSIONS[PROFILE_IDS.lightingDimmer],
    colour: "#ffd060",
    studio: null,
    description:
      "Eight faders: columns 1–7 = fixture groups on group pads 1–7 (▼: pads 8–14, then fixtures 1–7 and 8–14 in patch order), column 8 = the grand master (its top pad = the configured maximum output). Bottom pad = 0 %, top = 100 %; Mixer + pad = small step. A group whose fixtures differ shows its range in amber. Side 1–7: hold that group dark (fixture banks: select it); side 8: blackout. The master scales the output — it never changes the stored levels.",
    banks: [bank("Groups 1–7", "group", 1), bank("Groups 8–14", "group", 8), bank("Fixtures 1–7", "fixture", 1), bank("Fixtures 8–14", "fixture", 8)],
  };
}

/** Lighting Scenes: 64 scene pads per bank (two banks). */
export function lightingScenesProfile(): LaunchpadProfile {
  const bank = (name: string, first: number): ProfileBank => {
    const pads = emptyPads();
    for (let i = 0; i < PAD_COUNT; i++) pads[i] = { action: "lighting.scene", params: { scene: first + i, mode: "launch" }, modifier: { action: "lighting.scene", params: { scene: first + i, mode: "alt" } } };
    const side: (PadAssignment | null)[] = [lc("scene.prev"), lc("scene.next"), lc("restore"), { ...lc("preview"), modifier: lc("preview.apply") }, lc("quantize.cycle"), lc("freeze"), { ...lc("release.all") }, blackoutPad()];
    return { name, pads, side };
  };
  return {
    schema: PROFILE_SCHEMA,
    id: PROFILE_IDS.lightingScenes,
    name: "Lighting Scenes",
    kind: "performance",
    factory: PROFILE_IDS.lightingScenes,
    factoryVersion: FACTORY_VERSIONS[PROFILE_IDS.lightingScenes],
    colour: "#30e0ff",
    studio: null,
    description:
      "64 scene pads (▼: scenes 65–128). Press = launch at the launch timing (queued = amber flashing; press again to cancel). Mixer + empty pad = capture the current look into it; Mixer + saved scene = preview it (never reaches the fixtures). Bright = active, red = it refers to fixtures that no longer exist. Rename, replace and delete in Lighting → Live Performance. Side: previous / next scene, restore, preview (Mixer: go live), timing, freeze, release all, blackout.",
    banks: [bank("Scenes 1–64", 1), bank("Scenes 65–128", 65)],
  };
}

/** Lighting Diagnostics: one pad per patched fixture; identify safely. */
export function lightingDiagnosticsProfile(): LaunchpadProfile {
  const bank = (name: string, first: number): ProfileBank => {
    const pads = emptyPads();
    for (let i = 0; i < PAD_COUNT; i++) pads[i] = { action: "lighting.fixture", params: { fixture: first + i, mode: "select" }, modifier: { action: "lighting.fixture", params: { fixture: first + i, mode: "identify" } } };
    const side: (PadAssignment | null)[] = [lc("identify.stop"), outputPad(), lc("select.clear"), null, null, null, null, blackoutPad()];
    return { name, pads, side };
  };
  return {
    schema: PROFILE_SCHEMA,
    id: PROFILE_IDS.lightingDiagnostics,
    name: "Lighting Diagnostics",
    kind: "performance",
    factory: PROFILE_IDS.lightingDiagnostics,
    factoryVersion: FACTORY_VERSIONS[PROFILE_IDS.lightingDiagnostics],
    colour: "#60c060",
    studio: null,
    description:
      "One pad per patched fixture in patch order (▼: 65–128). Green = its universe is sending, amber = no definition, red = address conflict or output error, violet = laser, grey = no output, white = selected. Press = select (details in Tools → Launchpad → Lighting; no output change). Mixer + pad = identify: a low, steady light for 15 s — only with the output armed, never flashing or moving. Side 1: stop identifying; 2: OUTPUT (press disarms, Mixer + press arms); 3: clear selection; 8: blackout. Opening this profile changes nothing on the rig.",
    banks: [bank("Fixtures 1–64", 1), bank("Fixtures 65–128", 65)],
  };
}

// ───────────── Phase L2: advanced lighting profiles ─────────────

const lfxPad = (effect: string): PadAssignment => ({ action: "lighting.fx", params: { effect, mode: "latch" }, modifier: { action: "lighting.fx", params: { effect, mode: "hold" } } });
const fxParamPad = (key: string, pad: number): PadAssignment => ({ action: "lighting.fxParam", params: { key, pad, mode: "set" }, modifier: { action: "lighting.fxParam", params: { key, pad, mode: "fine" } } });
const paramPad = (param: string, pad: number): PadAssignment => ({ action: "lighting.param", params: { param, pad, mode: "set" }, modifier: { action: "lighting.param", params: { param, pad, mode: "fine" } } });
const optionPad = (param: string, option: number): PadAssignment => ({ action: "lighting.option", params: { param, option } });
const paramCtl = (param: string, op: string): ActionBinding => ({ action: "lighting.paramControl", params: { param, op } });
const FADER_ROWS = ["Top (100 %)", "", "", "", "", "", "", "Bottom (0 %)"];
/** Vertical faders: column c = params[c]; row 0 = top pad. */
function paramFaders(pads: (PadAssignment | null)[], cols: readonly string[], pad: (param: string, p: number) => PadAssignment): void {
  cols.forEach((param, col) => {
    for (let r = 0; r < GRID_SIZE; r++) pads[r * GRID_SIZE + col] = pad(param, GRID_SIZE - 1 - r);
  });
}
const lpProfile = (id: string, name: string, colour: string, description: string, banks: ProfileBank[]): LaunchpadProfile => ({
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
const lightingSide = (): (PadAssignment | null)[] => [lc("select.all"), lc("select.clear"), { ...lc("release"), modifier: lc("release.all") }, { ...lc("preview"), modifier: lc("preview.apply") }, lc("manual"), lc("master.down"), lc("master.up"), blackoutPad()];

/** Lighting Mixer: parameter faders on pages (colour mix, beam / position). */
export function lightingMixerProfile(): LaunchpadProfile {
  const page = (name: string, cols: readonly string[]): ProfileBank => {
    const pads = emptyPads();
    paramFaders(pads, cols, paramPad);
    return { name, pads, side: lightingSide(), rows: FADER_ROWS };
  };
  return lpProfile(
    PROFILE_IDS.lightingMixer,
    "Lighting Mixer",
    "#ffb000",
    "Parameter faders for the selected fixtures (eight columns, bottom = 0 %, top = 100 % of each fixture's documented range; Mixer + pad = small step; amber = the fixtures differ). Page 1: brightness, red, green, blue, white, amber, UV (capped by the UV limit), colour temperature. ▼ Page 2: zoom, focus, iris, frost, movement-speed channel, pan, tilt (calibrated heads only), brightness. Fixtures without a parameter are skipped; a column with no supporting fixture stays dark. Side: select all, clear, AUTO (Mixer: all), PREVIEW (Mixer: go live), MANUAL, master −/+, blackout.",
    [page("Colour mix", ["dimmer", "red", "green", "blue", "white", "amber", "uv", "colorTemp"]), page("Beam · position", ["zoom", "focus", "iris", "frost", "movementSpeed", "pan", "tilt", "dimmer"])],
  );
}

/** Lighting Effects: colour / brightness / combined effects, speed, intensity, spread, groups, controls. */
export function lightingEffectsProfile(): LaunchpadProfile {
  const pads = emptyPads();
  const at = (r: number, c: number, p: PadAssignment | null) => (pads[r * GRID_SIZE + c] = p);
  ["static", "colourFade", "colourCycle", "rainbow", "alternate", "gradient", "paletteChase", "colourWave"].forEach((e, c) => at(0, c, lfxPad(e)));
  ["pulse", "sine", "chase", "centreOut", "outsideIn", "bounce", "scanner", "sparkle"].forEach((e, c) => at(1, c, lfxPad(e)));
  ["randomLevel", "buildUp", "fadeOut", "dropAccent", "mirrorChase", "altGroups"].forEach((e, c) => at(2, c, lfxPad(e)));
  // Row 3 ends with the existing sound-to-light toggles (moved here from Lighting Performance row 4 in v2).
  at(2, 6, { action: "lighting.effect", params: { effect: "sound" } });
  at(2, 7, { action: "lighting.effect", params: { effect: "beatFlash" } });
  for (let c = 0; c < 8; c++) at(3, c, fxParamPad("speed", c));
  for (let c = 0; c < 8; c++) at(4, c, fxParamPad("intensity", c));
  for (let c = 0; c < 8; c++) at(5, c, fxParamPad("spread", c));
  for (let c = 0; c < 7; c++) at(6, c, groupPad(c + 1));
  at(6, 7, groupPad(0));
  at(7, 0, { ...lc("fx.stop"), modifier: lc("fx.stop.all") });
  at(7, 1, lc("fx.focus.prev"));
  at(7, 2, lc("fx.focus.next"));
  at(7, 3, lc("fx.direction"));
  at(7, 4, lc("fx.speed.half"));
  at(7, 5, lc("fx.speed.double"));
  at(7, 6, { ...lc("quantize.cycle"), modifier: lc("fade") });
  at(7, 7, outputPad());
  const side: (PadAssignment | null)[] = [lc("select.all"), lc("select.clear"), { ...lc("release"), modifier: lc("release.all") }, { ...lc("preview"), modifier: lc("preview.apply") }, lc("manual"), lc("master.down"), lc("master.up"), blackoutPad()];
  return lpProfile(
    PROFILE_IDS.lightingEffects,
    "Lighting Effects",
    "#ff60c0",
    "Effects on the selected fixtures, in time with the master deck. Press = latch on / off (at the launch timing; queued = amber flashing); Mixer + press = run while held. Row 1 colour effects: static, fade, cycle, rainbow, alternate, gradient, palette chase, colour wave · 2 brightness: pulse, wave, chase, centre-out, outside-in, bounce, scanner, sparkle · 3 combined: random, build-up, fade-out, drop accent, mirrored chase, alternating halves + sound-to-light, beat pulse · 4 speed (left = 32 beats … right = ¼ beat) · 5 intensity · 6 spread · 7 groups 1–7 + All · 8 FX STOP (Mixer: all), focus ◀ ▶, reverse, half / double speed, launch timing (Mixer: fade), OUTPUT. Rows 4–6 change the FOCUSED effect (bright = running on the selection). No effect strobes. Side: select all, clear, AUTO, PREVIEW, MANUAL, master −/+, blackout.",
    [{ name: "Effects", pads, side, rows: ["Colour effects", "Brightness effects", "Combined · sound-to-light", "Speed", "Intensity", "Spread", "Groups · All", "Stop · focus · direction · speed · timing · output"] }],
  );
}

/** Lighting FX Mixer: eight faders for the focused effect's settings (two pages). */
export function lightingFxMixerProfile(): LaunchpadProfile {
  const side = (): (PadAssignment | null)[] => [lc("fx.focus.prev"), lc("fx.focus.next"), lc("fx.direction"), { ...lc("fx.stop"), modifier: lc("fx.stop.all") }, lc("fx.speed.half"), lc("fx.speed.double"), { ...lc("preview"), modifier: lc("preview.apply") }, blackoutPad()];
  const page = (name: string, keys: readonly string[]): ProfileBank => {
    const pads = emptyPads();
    paramFaders(pads, keys, fxParamPad);
    return { name, pads, side: side(), rows: ["Top", "", "", "", "", "", "", "Bottom"] };
  };
  return lpProfile(
    PROFILE_IDS.lightingFxMixer,
    "Lighting FX Mixer",
    "#c060ff",
    "Faders for the FOCUSED effect (the last one started; side 1–2 change focus). Page 1: speed (bottom = 32 beats per cycle, top = ¼ beat), intensity, spread, phase, minimum, maximum, fade-in, fade-out. ▼ Page 2 (movement): size, tilt size, centre pan, centre tilt, smoothing, speed, intensity, spread. With no effect running the faders set the defaults for the next effect. Mixer + pad = half-way step. Side: focus ◀ ▶, reverse, FX STOP (Mixer: all), half / double speed, PREVIEW (Mixer: go live), blackout.",
    [page("Effect settings", ["speed", "intensity", "spread", "phase", "min", "max", "fadeIn", "fadeOut"]), page("Movement", ["size", "sizeTilt", "centrePan", "centreTilt", "smoothing", "speed", "intensity", "spread"])],
  );
}

/** Moving Head Position: an 8 × 8 pan / tilt surface inside the calibrated envelope. */
export function movingHeadPositionProfile(): LaunchpadProfile {
  const pads = emptyPads();
  for (let r = 0; r < GRID_SIZE; r++)
    for (let c = 0; c < GRID_SIZE; c++) pads[r * GRID_SIZE + c] = { action: "lighting.position", params: { x: c, y: GRID_SIZE - 1 - r, mode: "set" }, modifier: { action: "lighting.position", params: { x: c, y: GRID_SIZE - 1 - r, mode: "fine" } } };
  const side: (PadAssignment | null)[] = [lc("move.centre"), lc("move.park"), lc("move.stop"), lc("select.all"), lc("select.clear"), { ...lc("release"), modifier: lc("release.all") }, outputPad(), blackoutPad()];
  return lpProfile(
    PROFILE_IDS.movingHeadPosition,
    "Moving Head Position",
    "#30e060",
    "Pan (left → right) and tilt (bottom → top) for the selected moving heads, inside each head's CALIBRATED envelope — uncalibrated heads never move. Heads travel at their calibrated speed limit (no jumps); Mixer + pad = a quarter of the way (fine). Bright green = where the heads are heading, amber = held at the envelope edge or a restricted area, red = restricted area, white = centre. Needs the output armed. DMX gives no position feedback: the pads show the target. Side: CENTRE, PARK, HOLD (stop movement effects), select all, clear, AUTO, OUTPUT, blackout.",
    [{ name: "Position", pads, side, rows: ["Tilt top", "", "", "", "", "", "", "Tilt bottom"] }],
  );
}

/** Moving Head Patterns: movement effects, size, speed, spread, position presets, groups, controls. */
export function movingHeadPatternsProfile(): LaunchpadProfile {
  const pads = emptyPads();
  const at = (r: number, c: number, p: PadAssignment | null) => (pads[r * GRID_SIZE + c] = p);
  ["circle", "ellipse", "figure8", "sweepH", "sweepV", "sweepDiag", "rectangle", "diamond"].forEach((e, c) => at(0, c, lfxPad(e)));
  ["fan", "mirror", "follow", "randomMove"].forEach((e, c) => at(1, c, lfxPad(e)));
  at(1, 4, lc("move.centre"));
  at(1, 5, lc("move.park"));
  at(1, 6, lc("move.stop"));
  at(1, 7, { ...lc("fx.stop"), modifier: lc("fx.stop.all") });
  for (let c = 0; c < 8; c++) at(2, c, fxParamPad("size", c));
  for (let c = 0; c < 8; c++) at(3, c, fxParamPad("speed", c));
  for (let c = 0; c < 8; c++) at(4, c, fxParamPad("spread", c));
  for (let c = 0; c < 8; c++) at(5, c, { action: "lighting.positionPreset", params: { slot: c + 1, mode: "recall" }, modifier: { action: "lighting.positionPreset", params: { slot: c + 1, mode: "alt" } } });
  for (let c = 0; c < 7; c++) at(6, c, groupPad(c + 1));
  at(6, 7, groupPad(0));
  at(7, 0, lc("fx.focus.prev"));
  at(7, 1, lc("fx.focus.next"));
  at(7, 2, lc("fx.direction"));
  at(7, 3, lc("fx.speed.half"));
  at(7, 4, lc("fx.speed.double"));
  at(7, 5, { ...lc("quantize.cycle"), modifier: lc("fade") });
  at(7, 6, { ...lc("preview"), modifier: lc("preview.apply") });
  at(7, 7, outputPad());
  const side: (PadAssignment | null)[] = [lc("select.all"), lc("select.clear"), { ...lc("release"), modifier: lc("release.all") }, lc("manual"), null, null, null, blackoutPad()];
  return lpProfile(
    PROFILE_IDS.movingHeadPatterns,
    "Moving Head Patterns",
    "#20c0a0",
    "Movement patterns for the selected CALIBRATED moving heads, inside their envelopes, at their speed limit, in time with the master deck. Press = latch, Mixer + press = while held. Row 1: circle, ellipse, figure 8, horizontal / vertical / diagonal sweep, rectangle, diamond · 2 fan, mirror, follow, bounded random, CENTRE, PARK, HOLD, FX STOP (Mixer: all) · 3 size · 4 speed · 5 spread (phase between heads) · 6 position presets 1–8 (Mixer + empty pad stores) · 7 groups 1–7 + All · 8 focus ◀ ▶, reverse, half / double speed, timing (Mixer: fade), PREVIEW, OUTPUT. Movement needs the output armed. Side: select all, clear, AUTO, MANUAL, blackout.",
    [{ name: "Patterns", pads, side, rows: ["Patterns", "More · centre · park · hold · stop", "Size", "Speed", "Spread", "Position presets 1–8", "Groups · All", "Focus · direction · speed · timing · preview · output"] }],
  );
}

/** Fixture Parameters: colour-wheel slots, gobos, rotation and prism options (from the fixture definitions). */
export function fixtureParametersProfile(): LaunchpadProfile {
  const pads = emptyPads();
  const at = (r: number, c: number, p: PadAssignment | null) => (pads[r * GRID_SIZE + c] = p);
  for (let i = 0; i < 16; i++) at(Math.floor(i / 8), i % 8, optionPad("colorWheel", i + 1));
  for (let i = 0; i < 16; i++) at(2 + Math.floor(i / 8), i % 8, optionPad("gobo", i + 1));
  for (let c = 0; c < 8; c++) at(4, c, optionPad("goboRotation", c + 1));
  for (let c = 0; c < 8; c++) at(5, c, optionPad("prism", c + 1));
  for (let c = 0; c < 8; c++) at(6, c, optionPad("prismRotation", c + 1));
  at(7, 0, { action: "lighting.paramControl", params: { param: "colorWheel", op: "reset" }, modifier: paramCtl("colorWheel", "release") });
  at(7, 1, { action: "lighting.paramControl", params: { param: "gobo", op: "reset" }, modifier: paramCtl("gobo", "release") });
  at(7, 2, { action: "lighting.paramControl", params: { param: "goboRotation", op: "reset" }, modifier: paramCtl("goboRotation", "release") });
  at(7, 3, { action: "lighting.paramControl", params: { param: "prism", op: "reset" }, modifier: paramCtl("prism", "release") });
  at(7, 4, { action: "lighting.paramControl", params: { param: "prismRotation", op: "reset" }, modifier: paramCtl("prismRotation", "release") });
  at(7, 5, { ...lc("quantize.cycle"), modifier: lc("fade") });
  at(7, 6, { ...lc("preview"), modifier: lc("preview.apply") });
  at(7, 7, { ...lc("release"), modifier: lc("release.all") });
  const side: (PadAssignment | null)[] = [lc("select.all"), lc("select.clear"), { ...lc("group.bank.next"), modifier: lc("group.bank.prev") }, groupPad(1), groupPad(2), groupPad(3), lc("manual"), blackoutPad()];
  return lpProfile(
    PROFILE_IDS.fixtureParameters,
    "Fixture Parameters",
    "#ffe040",
    "Documented options of the selected fixtures (option N of each fixture's OWN definition; service, auto-program, random and strobe ranges are never offered; a pad with no such option stays dark). Rows 1–2: colour-wheel slots 1–16 (pad = the slot colour when the definition gives one) · 3–4 gobos 1–16 · 5 gobo rotation · 6 prism · 7 prism rotation · 8 safe default (open / no effect) of wheel, gobo, gobo rotation, prism, prism rotation (Mixer: release to the desk), launch timing (Mixer: fade), PREVIEW, AUTO. Changes follow the launch timing and switch directly — never sweeping through other slots. Side: select all, clear, group bank, groups 1–3, MANUAL, blackout.",
    [{ name: "Parameters", pads, side, rows: ["Colour wheel 1–8", "Colour wheel 9–16", "Gobo 1–8", "Gobo 9–16", "Gobo rotation", "Prism", "Prism rotation", "Defaults · timing · preview · auto"] }],
  );
}

// ───────────── Phase L3: music-reactive lighting profiles (src/controllers/launchpad/reactiveActions.ts) ─────────────

const rx = (control: string): ActionBinding => ({ action: "lighting.reactive.control", params: { control } });
const dc = (control: string): ActionBinding => ({ action: "lighting.director.control", params: { control } });
const sc = (control: string): ActionBinding => ({ action: "lighting.structure.control", params: { control } });
const rxToggle = (): PadAssignment => ({ ...rx("toggle"), modifier: rx("disable") });
const overridePad = (): PadAssignment => ({ ...rx("override.release"), modifier: rx("override.release.all") });
const mappingPad = (): PadAssignment => ({ ...rx("mapping.toggle"), modifier: rx("mapping.remove") });
const previewPad = (): PadAssignment => ({ ...lc("preview"), modifier: lc("preview.apply") });
const releasePad = (): PadAssignment => ({ ...lc("release"), modifier: lc("release.all") });
const bandPad = (band: string): PadAssignment => ({ action: "lighting.reactive.band", params: { band, mode: "select" }, modifier: { action: "lighting.reactive.band", params: { band, mode: "add" } } });
const targetPad = (target: string, mode: "select" | "stem" = "select"): PadAssignment => ({ action: "lighting.reactive.target", params: { target, mode }, modifier: { action: "lighting.reactive.target", params: { target, mode: "focused" } } });
const sourcePad = (source: string): PadAssignment => ({ action: "lighting.reactive.source", params: { source, scope: "global" }, modifier: { action: "lighting.reactive.source", params: { source, scope: "focused" } } });
const stemPad = (stem: string, group: number): PadAssignment => ({ action: "lighting.reactive.stem", params: { stem, group, bank: "bank", mode: "latch" }, modifier: { action: "lighting.reactive.stem", params: { stem, group, bank: "bank", mode: "hold" } } });
const rxFader = (key: string, pad: number): PadAssignment => ({ action: "lighting.reactive.fader", params: { key, pad, mode: "set" }, modifier: { action: "lighting.reactive.fader", params: { key, pad, mode: "fine" } } });
const responsePad = (step: number): PadAssignment => ({ action: "lighting.reactive.response", params: { step } });
const modePad = (mode: string): PadAssignment => ({ action: "lighting.director.mode", params: { mode } });
const energyPad = (pad: number): PadAssignment => ({ action: "lighting.director.energy", params: { pad } });
const sectionPad = (section: string): PadAssignment => ({ action: "lighting.structure.section", params: { section } });
/** Stem rows of Stem Reactive (top → bottom) — the spec's order: drums, bass, vocals, instruments. */
export const STEM_ROWS = ["drums", "bass", "vocals", "instruments"] as const;
/** Spectrum Reactive row 3 / Reactive Performance targets. */
export const SPECTRUM_TARGETS = ["dimmer", "colourIntensity", "hue", "palette", "white", "fxIntensity", "fxSpeed", "movement"] as const;
export const SPECTRUM_SOURCES = ["master", "deck0", "deck1", "deck2", "deck3", "dominant", "combined", "mic"] as const;
export const REACTIVE_MIXER_PAGES = [
  ["sensitivity", "depth", "attackMs", "releaseMs", "smoothing", "threshold", "movement", "master"],
  ["outMin", "outMax", "inMin", "inMax", "priority", "depth", "movement", "master"],
] as const;

/** Spectrum Reactive: frequency bands → lighting parameters on the selected groups. */
export function spectrumReactiveProfile(): LaunchpadProfile {
  const pads = emptyPads();
  const at = (r: number, c: number, p: PadAssignment | null) => (pads[r * GRID_SIZE + c] = p);
  ["sub", "bass", "lowMid", "mid", "upperMid", "presence", "high", "air"].forEach((b, c) => at(0, c, bandPad(b)));
  for (let c = 0; c < 7; c++) at(1, c, groupPad(c + 1));
  at(1, 7, groupPad(0));
  SPECTRUM_TARGETS.forEach((t, c) => at(2, c, targetPad(t)));
  for (let c = 0; c < 8; c++) at(3, c, rxFader("sensitivity", c));
  for (let c = 0; c < 8; c++) at(4, c, responsePad(c));
  ["warm", "cool", "pastel", "neon", "sunset", "ocean", "fire", "custom1"].forEach((palette, c) => at(5, c, { action: "lighting.palette", params: { palette } }));
  SPECTRUM_SOURCES.forEach((s, c) => at(6, c, sourcePad(s)));
  at(7, 0, rxToggle());
  at(7, 1, { ...rx("add"), modifier: rx("mapping.remove") });
  at(7, 2, { action: "lighting.director.control", params: { control: "hold" } });
  at(7, 3, lc("manual"));
  at(7, 4, previewPad());
  at(7, 5, lc("freeze"));
  at(7, 6, lc("restore"));
  at(7, 7, blackoutPad());
  const side: (PadAssignment | null)[] = [lc("select.all"), lc("select.clear"), rx("mapping.prev"), rx("mapping.next"), mappingPad(), overridePad(), outputPad(), blackoutPad()];
  return lpProfile(
    PROFILE_IDS.spectrumReactive,
    "Spectrum Reactive",
    "#ff6020",
    "Frequency bands drive lighting parameters on the selected fixtures. Row 1 bands: sub-bass, bass, low mids, mids, upper mids, presence, highs, air (press = choose, Mixer + press = add / toggle that band → parameter on the selection) · 2 groups 1–7 + All · 3 parameter: brightness, colour intensity, hue, palette position, white, effect intensity, effect speed, movement size (Mixer + press = change the focused mapping) · 4 sensitivity of the focused mapping · 5 response: instant … slow · 6 palettes · 7 audio source: master (default), deck A–D, dominant audible deck, all audible decks, external input (Mixer + press = the focused mapping only) · 8 REACT on / off (Mixer: off), ADD (Mixer: remove the focused mapping), HOLD, MANUAL, PREVIEW (Mixer: go live), FREEZE, RESTORE, BLACKOUT. Several mappings can run at once; the Reactive Mixer edits the focused one. Nothing reacts until you switch REACT on; output is never armed from here. Side: select all, clear, mapping ◀ ▶, focused mapping on / off (Mixer: remove), OVERRIDE release (Mixer: all), OUTPUT, blackout.",
    [{ name: "Spectrum", pads, side, rows: ["Bands", "Groups · All", "Parameter", "Sensitivity", "Response", "Palettes", "Audio source", "React · add · hold · manual · preview · freeze · restore · blackout"] }],
  );
}

/** Stem Reactive: separated stems → fixture groups (the STEMS service's own data). */
export function stemReactiveProfile(): LaunchpadProfile {
  const pads = emptyPads();
  const at = (r: number, c: number, p: PadAssignment | null) => (pads[r * GRID_SIZE + c] = p);
  STEM_ROWS.forEach((stem, r) => {
    for (let c = 0; c < 7; c++) at(r, c, stemPad(stem, c + 1));
    at(r, 7, stemPad(stem, 0));
  });
  ["dimmer", "colourIntensity", "hue", "palette", "white", "fxIntensity", "fxSpeed", "movement"].forEach((t, c) => at(4, c, targetPad(t, "stem")));
  [1, 3, 5, 7].forEach((p, c) => at(5, c, rxFader("sensitivity", p)));
  [1, 3, 5, 7].forEach((s, c) => at(5, 4 + c, responsePad(s)));
  ["master", "deck0", "deck1", "deck2", "deck3", "masterDeck", "dominant", "combined"].forEach((s, c) => at(6, c, sourcePad(s)));
  at(7, 0, rxToggle());
  at(7, 1, rx("stems.prepare"));
  at(7, 2, rx("mapping.prev"));
  at(7, 3, rx("mapping.next"));
  at(7, 4, mappingPad());
  at(7, 5, overridePad());
  at(7, 6, previewPad());
  at(7, 7, outputPad());
  const side: (PadAssignment | null)[] = [7, 8, 9, 10].map((slot) => ({ action: "lighting.reactive.preset", params: { slot } }) as PadAssignment);
  side.push(lc("select.all"), lc("select.clear"), lc("manual"), blackoutPad());
  return lpProfile(
    PROFILE_IDS.stemReactive,
    "Stem Reactive",
    "#ffc830",
    "Separated stems drive fixture groups — the STEMS service's own data (no second separation). Rows 1–4: drums, bass, vocals, instruments → groups 1–7 + All (press = mapping on / off, Mixer + press = only while held; a stem can drive several groups). Pads use the stem colours; dim red = stems unsupported / failed, amber flashing = preparing, dim = not prepared, red = the stem is muted. Stems only drive lights while audible (mute, solo, stem volume, fader and crossfader). Row 5: parameter for new stem mappings (Mixer + press = change the focused mapping) · 6 sensitivity (left) and response (right) of the focused mapping · 7 audio source / deck: master, deck A–D, tempo master, dominant, combined · 8 REACT (Mixer: off), PREP stems for the master deck, mapping ◀ ▶, focused mapping on / off (Mixer: remove), OVERRIDE release (Mixer: all), PREVIEW (Mixer: go live), OUTPUT. Side: stem presets (drums pulse, bass level, vocal colour, instrument texture), select all, clear, MANUAL, blackout.",
    [{ name: "Stems", pads, side, rows: ["Drums → groups", "Bass → groups", "Vocals → groups", "Instruments → groups", "Parameter", "Sensitivity · response", "Source · deck", "React · prep · mapping · override · preview · output"] }],
  );
}

/** Musical Structure: a lighting look per musical section (existing scenes, effect presets and palettes). */
export function musicalStructureProfile(): LaunchpadProfile {
  const pads = emptyPads();
  const at = (r: number, c: number, p: PadAssignment | null) => (pads[r * GRID_SIZE + c] = p);
  ["intro", "verse", "chorus", "build", "drop", "breakdown", "bridge", "outro"].forEach((s, c) => at(0, c, sectionPad(s)));
  for (let c = 0; c < 8; c++) at(1, c, { action: "lighting.structure.assign", params: { what: "scene", slot: c + 1 } });
  for (let c = 0; c < 8; c++) at(2, c, { action: "lighting.structure.assign", params: { what: "effect", slot: c + 1 } });
  for (let c = 0; c < 8; c++) at(3, c, { action: "lighting.structure.assign", params: { what: "palette", slot: c + 1 } });
  ["immediate", "beat", "bar", "phrase"].forEach((timing, c) => at(4, c, { action: "lighting.structure.timing", params: { timing } }));
  at(4, 4, sc("clear"));
  at(4, 5, sc("apply"));
  at(4, 6, sc("prev"));
  at(4, 7, sc("next"));
  for (let c = 0; c < 8; c++) at(5, c, { action: "lighting.structure.intensity", params: { pad: c } });
  [-1, 0, 1, 2, 3].forEach((deck, c) => at(6, c, { action: "lighting.structure.deck", params: { deck } }));
  at(6, 5, sc("confirm"));
  at(6, 6, dc("hold"));
  at(6, 7, dc("release"));
  ["manual", "suggest", "assisted", "automatic"].forEach((m, c) => at(7, c, modePad(m)));
  at(7, 4, previewPad());
  at(7, 5, lc("freeze"));
  at(7, 6, overridePad());
  at(7, 7, outputPad());
  const side: (PadAssignment | null)[] = [lc("select.all"), lc("select.clear"), releasePad(), lc("manual"), lc("restore"), lc("master.down"), lc("master.up"), blackoutPad()];
  return lpProfile(
    PROFILE_IDS.musicalStructure,
    "Musical Structure",
    "#a070ff",
    "A lighting look for each musical section, built from your existing scenes, effect presets and palettes. Row 1: intro, verse, chorus, build, drop, breakdown, bridge, outro (press = select; pulsing = the section at the playhead — user-confirmed, analysed or estimated; ◀ ▶ reach pre-chorus and instrumental) · 2 scenes 1–8 · 3 effect presets 1–8 · 4 palettes → the selected section's look (press again to clear) · 5 change on: now, beat, bar, phrase · CLEAR · APPLY now · section ◀ ▶ · 6 intensity · 7 structure from: auto, deck A–D · CONFIRM (corrects the section at the playhead, saved with the track) · Director HOLD · RELEASE automation · 8 Director mode: Manual, Suggest, Assisted, Automatic · PREVIEW (Mixer: go live) · FREEZE · OVERRIDE release (Mixer: all) · OUTPUT. Section looks follow the music only with the Director in Assisted / Automatic (and its permissions). Side: select all, clear, AUTO, MANUAL, RESTORE, master −/+, blackout.",
    [{ name: "Structure", pads, side, rows: ["Sections", "Scenes", "Effect presets", "Palettes", "Timing · clear · apply · ◀ ▶", "Intensity", "Deck · confirm · hold · release", "Director mode · preview · freeze · override · output"] }],
  );
}

/** Intelligent Lighting: the rule-based Lighting Director (styles, energy, palettes, permissions, modes). */
export function intelligentLightingProfile(): LaunchpadProfile {
  const pads = emptyPads();
  const at = (r: number, c: number, p: PadAssignment | null) => (pads[r * GRID_SIZE + c] = p);
  for (let c = 0; c < 8; c++) at(0, c, { action: "lighting.director.style", params: { slot: c + 1 } });
  for (let c = 0; c < 8; c++) at(1, c, { action: "lighting.director.style", params: { slot: c + 9 } });
  for (let c = 0; c < 8; c++) at(2, c, energyPad(c));
  for (let c = 0; c < 8; c++) at(3, c, { action: "lighting.director.palette", params: { slot: c } });
  ["auto", "colour", "brightness", "combined", "movement"].forEach((family, c) => at(4, c, { action: "lighting.director.family", params: { family } }));
  at(4, 5, dc("accept"));
  at(4, 6, dc("reject"));
  at(4, 7, dc("next"));
  for (let c = 0; c < 8; c++) at(5, c, rxFader("movement", c));
  ["colour", "dimmer", "effects", "scenes", "movement"].forEach((perm, c) => at(6, c, { action: "lighting.director.permission", params: { perm } }));
  at(6, 5, dc("hold"));
  at(6, 6, dc("release"));
  at(6, 7, rxToggle());
  ["manual", "suggest", "assisted", "automatic"].forEach((m, c) => at(7, c, modePad(m)));
  at(7, 4, previewPad());
  at(7, 5, lc("freeze"));
  at(7, 6, lc("manual"));
  at(7, 7, overridePad());
  const side: (PadAssignment | null)[] = [lc("select.all"), lc("select.clear"), releasePad(), lc("restore"), outputPad(), lc("master.down"), lc("master.up"), blackoutPad()];
  return lpProfile(
    PROFILE_IDS.intelligentLighting,
    "Intelligent Lighting",
    "#00e0ff",
    "The Lighting Director: transparent rules (not a trained AI model) that choose your existing palettes, effects and scenes from the music's energy, structure and stems. Rows 1–2: lighting styles 1–16 (built-ins, then yours) · 3 energy target: calm … as measured (pad 4) … hot; the measured level pulses · 4 palette: the style's own, then 7 palettes · 5 effect family: auto, colour, brightness, combined, movement · ACCEPT (flashing = a suggestion waits) · REJECT · NEXT suggestion · 6 movement intensity · 7 permissions in the current mode (green = allowed): colour, brightness, effects, scenes, movement · HOLD the look · RELEASE automation · REACT on / off · 8 mode: Manual, Suggest, Assisted, Automatic · PREVIEW (Mixer: go live) · FREEZE · MANUAL override · OVERRIDE release (Mixer: all). Selecting this profile or a mode never arms output, leaves preview or clears blackout. Side: select all, clear, AUTO, RESTORE, OUTPUT, master −/+, blackout.",
    [{ name: "Director", pads, side, rows: ["Styles 1–8", "Styles 9–16", "Energy target", "Palette", "Effect family · accept · reject · next", "Movement intensity", "Permissions · hold · release · react", "Mode · preview · freeze · manual · override"] }],
  );
}

/** Reactive Mixer: virtual faders for the focused reactive mapping (two pages). */
export function reactiveMixerProfile(): LaunchpadProfile {
  const side = (): (PadAssignment | null)[] => [rx("mapping.prev"), rx("mapping.next"), mappingPad(), rx("mapping.reset"), rx("mapping.duplicate"), rx("mapping.savePreset"), rxToggle(), blackoutPad()];
  const page = (name: string, keys: readonly string[]): ProfileBank => {
    const pads = emptyPads();
    paramFaders(pads, keys, rxFader);
    return { name, pads, side: side(), rows: ["Top", "", "", "", "", "", "", "Bottom"] };
  };
  return lpProfile(
    PROFILE_IDS.reactiveMixer,
    "Reactive Mixer",
    "#ff8040",
    "Faders for the FOCUSED reactive mapping (side ◀ ▶ change focus; dark = no mapping). Page 1: sensitivity, intensity (depth), attack, release, smoothing, threshold, Director movement intensity, reactive master amount. ▼ Page 2: output minimum / maximum, input minimum / maximum, priority, intensity, movement, master. Mixer + pad = a small step. The reactive master scales every mapping without changing their own settings; the lighting grand master stays a separate final limit. Choose a mapping's source and parameter on Spectrum Reactive (Mixer + pad). Side: mapping ◀ ▶, focused mapping on / off (Mixer: remove), RESET, DUPLICATE, SAVE as preset, REACT (Mixer: off), blackout.",
    REACTIVE_MIXER_PAGES.map((keys, i) => page(i === 0 ? "Response" : "Range · priority", keys)),
  );
}

/** Reactive Performance: the most used reactive, structure, effect, scene and Director controls together. */
export function reactivePerformanceProfile(): LaunchpadProfile {
  const pads = emptyPads();
  const at = (r: number, c: number, p: PadAssignment | null) => (pads[r * GRID_SIZE + c] = p);
  ["master", "deck0", "deck1", "dominant"].forEach((s, c) => at(0, c, sourcePad(s)));
  ["vocals", "drums", "bass", "instruments"].forEach((stem, c) => at(0, 4 + c, stemPad(stem, 0)));
  ["pulse", "chase", "sine", "sparkle", "colourFade", "rainbow", "colourWave", "dropAccent"].forEach((e, c) => at(1, c, lfxPad(e)));
  ["red", "orange", "yellow", "green", "cyan", "blue", "purple", "white"].forEach((colour, c) => at(2, c, { action: "lighting.colour", params: { colour } }));
  for (let c = 0; c < 7; c++) at(3, c, groupPad(c + 1));
  at(3, 7, groupPad(0));
  ["intro", "verse", "chorus", "build", "drop", "breakdown", "outro"].forEach((s, c) => at(4, c, sectionPad(s)));
  at(4, 7, sc("apply"));
  for (let c = 0; c < 8; c++) at(5, c, energyPad(c));
  for (let c = 0; c < 8; c++) at(6, c, { action: "lighting.scene", params: { scene: c + 1, mode: "launch" }, modifier: { action: "lighting.scene", params: { scene: c + 1, mode: "alt" } } });
  ["manual", "suggest", "assisted", "automatic"].forEach((m, c) => at(7, c, modePad(m)));
  at(7, 4, dc("hold"));
  at(7, 5, rxToggle());
  at(7, 6, previewPad());
  at(7, 7, outputPad());
  const side: (PadAssignment | null)[] = [lc("select.all"), lc("select.clear"), releasePad(), overridePad(), lc("manual"), lc("freeze"), { ...dc("accept"), modifier: dc("reject") }, blackoutPad()];
  return lpProfile(
    PROFILE_IDS.reactivePerformance,
    "Reactive Performance",
    "#ff2080",
    "Music-reactive lighting in one page. Row 1: audio source (master, deck A, deck B, dominant; Mixer + press = the focused mapping only) and stems → all fixtures (vocals, drums, bass, instruments; Mixer + press = while held) · 2 effects: pulse, chase, wave, sparkle, colour fade, rainbow, colour wave, drop accent (press = on / off, Mixer + press = while held) · 3 colours · 4 groups 1–7 + All · 5 sections: intro, verse, chorus, build, drop, breakdown, outro (pulsing = now) + APPLY the selected section's look · 6 energy target · 7 scenes 1–8 · 8 Director mode: Manual, Suggest, Assisted, Automatic, HOLD, REACT (Mixer: off), PREVIEW (Mixer: go live), OUTPUT. Customise it with the mapping editor like any profile. Side: select all, clear, AUTO, OVERRIDE release (Mixer: all), MANUAL, FREEZE, ACCEPT suggestion (Mixer: reject), blackout.",
    [{ name: "Reactive", pads, side, rows: ["Source · stems", "Effects", "Colours", "Groups · All", "Sections · apply", "Energy target", "Scenes 1–8", "Director mode · hold · react · preview · output"] }],
  );
}

// ───────────── Phase L4: Lighting Show Studio ─────────────
const seqLane = (lane: number, mode: "mute" | "focus" = "mute"): ActionBinding => ({ action: "lighting.seq.lane", params: { lane, mode } });
const seqControl = (control: string): ActionBinding => ({ action: "lighting.seq.control", params: { control } });
/** Step Sequencer side column: lanes 1–7 mute (Mixer + side 7 = lane 8 mute), side 8 = blackout. */
const seqSide = (): (PadAssignment | null)[] => [0, 1, 2, 3, 4, 5].map((l) => ({ ...seqLane(l) }) as PadAssignment).concat([{ ...seqLane(6), modifier: seqLane(7) }, blackoutPad()]);

/** Lighting Step Sequencer: 8 lanes × 8 steps per page of the focused pattern, plus a pattern / tools page. */
export function stepSequencerProfile(): LaunchpadProfile {
  const steps = emptyPads();
  for (let r = 0; r < GRID_SIZE; r++) for (let c = 0; c < GRID_SIZE; c++) steps[r * GRID_SIZE + c] = { action: "lighting.seq.step", params: { lane: r, col: c }, modifier: seqLane(r, "focus") };
  const tools = emptyPads();
  const at = (r: number, c: number, p: PadAssignment | null) => (tools[r * GRID_SIZE + c] = p);
  for (let c = 0; c < 8; c++) at(0, c, { action: "lighting.pattern.launch", params: { slot: c + 1, mode: "focus" }, modifier: { action: "lighting.pattern.launch", params: { slot: c + 1, mode: "create" } } });
  for (let c = 0; c < 8; c++) at(1, c, { action: "lighting.pattern.launch", params: { slot: c + 9, mode: "focus" }, modifier: { action: "lighting.pattern.launch", params: { slot: c + 9, mode: "create" } } });
  for (let c = 0; c < 8; c++) at(2, c, { action: "lighting.seq.page", params: { page: c } });
  ["toggle", "intensity", "probability", "duration"].forEach((mode, c) => at(3, c, { action: "lighting.seq.edit", params: { mode } }));
  ["forward", "reverse", "pingpong", "random"].forEach((dir, c) => at(3, 4 + c, { action: "lighting.seq.direction", params: { dir } }));
  [4, 8, 12, 16, 24, 32, 48, 64].forEach((length, c) => at(4, c, { action: "lighting.seq.length", params: { length } }));
  ["1/16", "1/8", "1/4", "1/2", "1"].forEach((res, c) => at(5, c, { action: "lighting.seq.resolution", params: { res } }));
  at(5, 5, seqControl("seed"));
  at(5, 6, seqControl("new"));
  at(5, 7, seqControl("duplicate"));
  ["clear", "shift.left", "shift.right", "copy.prev", "undo", "redo", "play", "stop.all"].forEach((control, c) => at(6, c, seqControl(control)));
  for (let c = 0; c < 8; c++) at(7, c, { ...seqLane(c), modifier: seqLane(c, "focus") });
  return lpProfile(
    PROFILE_IDS.stepSequencer,
    "Lighting Step Sequencer",
    "#ff9030",
    "Program lighting step patterns. Page 1 (Steps): rows = lanes 1–8 of the focused pattern, columns = 8 steps of the current step page (press = step on / off — or its intensity, probability or gate in those edit modes; Mixer + pad = focus that lane; white column = playhead while it plays live). Each lane drives its own groups / fixtures (set in Lighting → Show Studio; a lane with none uses nothing). ▼ Page 2 (Pattern): rows 1–2 focus patterns 1–16 (Mixer + empty pad = new blank pattern there) · 3 step pages 1–8 (steps 1–8 … 57–64) · 4 edit mode: on / off, intensity, probability, gate · direction: forward, reverse, ping-pong, random · 5 length 4 … 64 · 6 resolution 1/16 … 1 bar · SEED · NEW · DUPLICATE · 7 CLEAR lane · SHIFT ◀ ▶ · COPY previous page · UNDO · REDO · PLAY live (quantised) · STOP all · 8 lane mute 1–8 (Mixer: focus). Patterns only change looks through the normal lighting path: the grand master, safety limits, the no-rapid-flashing guard and blackout always apply; nothing here arms output. Side: lane 1–7 mute (Mixer + side 7 = lane 8), blackout.",
    [
      { name: "Steps", pads: steps, side: seqSide(), rows: ["Lane 1", "Lane 2", "Lane 3", "Lane 4", "Lane 5", "Lane 6", "Lane 7", "Lane 8"] },
      { name: "Pattern", pads: tools, side: seqSide(), rows: ["Patterns 1–8", "Patterns 9–16", "Step pages", "Edit mode · direction", "Length", "Resolution · seed · new · duplicate", "Lane tools · undo · play · stop", "Lane mute 1–8"] },
    ],
  );
}

/** Lighting Pattern Performance: launch patterns and chains live, quantised to the master deck. */
export function patternPerformanceProfile(): LaunchpadProfile {
  const pads = emptyPads();
  const at = (r: number, c: number, p: PadAssignment | null) => (pads[r * GRID_SIZE + c] = p);
  for (let r = 0; r < 4; r++) for (let c = 0; c < 8; c++) {
    const slot = r * 8 + c + 1;
    at(r, c, { action: "lighting.pattern.launch", params: { slot, mode: "launch" }, modifier: { action: "lighting.pattern.launch", params: { slot, mode: "layer" } } });
  }
  for (let c = 0; c < 8; c++) at(4, c, { action: "lighting.pattern.chain", params: { slot: c + 1, mode: "launch" }, modifier: { action: "lighting.pattern.chain", params: { slot: c + 1, mode: "advance" } } });
  ["immediate", "1", "1bar", "2bar", "4bar"].forEach((q, c) => at(5, c, { action: "lighting.pattern.quantize", params: { q } }));
  at(5, 5, { action: "lighting.pattern.control", params: { control: "layer" } });
  at(5, 6, { action: "lighting.pattern.control", params: { control: "stop" } });
  at(5, 7, previewPad());
  for (let c = 0; c < 8; c++) at(6, c, { action: "lighting.pattern.intensity", params: { pad: c } });
  for (let c = 0; c < 8; c++) at(7, c, { ...seqLane(c), modifier: seqLane(c, "focus") });
  const side: (PadAssignment | null)[] = [seqControl("undo"), seqControl("redo"), releasePad(), overridePad(), lc("freeze"), lc("restore"), outputPad(), blackoutPad()];
  return lpProfile(
    PROFILE_IDS.patternPerformance,
    "Lighting Pattern Performance",
    "#ffb040",
    "Launch step patterns and chains live. Rows 1–4: patterns 1–32 (press = launch at the launch timing, replacing the running patterns; again = stop; Mixer + press = add as a layer; amber flashing = queued — press again to cancel; pulsing = live) · 5 chains 1–8 (Mixer + press = next entry now) · 6 launch timing: now, beat, bar, 2 bars, 4 bars (the master deck's grid through the shared scheduler; nothing playing = now) · LAYER mode · STOP all · PREVIEW (Mixer: go live) · 7 live pattern intensity · 8 lane mute 1–8 of the focused pattern (Mixer: focus the lane). Live patterns sit above the arranged show and under your manual changes; overrides you make while they run hold until released. Nothing here arms output. Side: UNDO, REDO, AUTO, OVERRIDE release (Mixer: all), FREEZE, RESTORE, OUTPUT, blackout.",
    [{ name: "Patterns", pads, side, rows: ["Patterns 1–8", "Patterns 9–16", "Patterns 17–24", "Patterns 25–32", "Chains", "Timing · layer · stop · preview", "Intensity", "Lane mute 1–8"] }],
  );
}

const autoControl = (control: string): ActionBinding => ({ action: "lighting.automation.control", params: { control } });

/** Lighting Automation: keyframe values across eight time positions of the focused lane. */
export function automationProfile(): LaunchpadProfile {
  const grid = emptyPads();
  for (let r = 0; r < GRID_SIZE; r++) for (let c = 0; c < GRID_SIZE; c++) grid[r * GRID_SIZE + c] = { action: "lighting.automation.cell", params: { col: c, row: r, mode: "set" }, modifier: { action: "lighting.automation.cell", params: { col: c, row: r, mode: "fine" } } };
  const lanes = emptyPads();
  const at = (r: number, c: number, p: PadAssignment | null) => (lanes[r * GRID_SIZE + c] = p);
  for (let c = 0; c < 8; c++) at(0, c, { action: "lighting.automation.track", params: { slot: c + 1 } });
  for (let c = 0; c < 8; c++) at(1, c, { action: "lighting.automation.lane", params: { slot: c + 1 } });
  for (let c = 0; c < 8; c++) at(2, c, { action: "lighting.automation.param", params: { slot: c + 1 } });
  ["hold", "linear", "smooth", "easeIn", "easeOut", "easeInOut"].forEach((interp, c) => at(3, c, { action: "lighting.automation.interp", params: { interp } }));
  at(3, 6, autoControl("key.add"));
  at(3, 7, autoControl("remove"));
  [0.5, 1, 2, 4, 8, 16].forEach((beats, c) => at(4, c, { action: "lighting.automation.res", params: { beats } }));
  at(4, 6, autoControl("page.prev"));
  at(4, 7, autoControl("page.next"));
  ["preview", "play", "stop", "undo", "redo", "clear"].forEach((control, c) => at(5, c, autoControl(control)));
  at(5, 6, autoControl("lane.prev"));
  at(5, 7, autoControl("lane.next"));
  at(7, 4, previewPad());
  at(7, 5, releasePad());
  at(7, 6, overridePad());
  at(7, 7, outputPad());
  const side = (): (PadAssignment | null)[] => [autoControl("page.prev"), autoControl("page.next"), autoControl("lane.prev"), autoControl("lane.next"), autoControl("remove"), autoControl("undo"), autoControl("redo"), blackoutPad()];
  return lpProfile(
    PROFILE_IDS.automation,
    "Lighting Automation",
    "#c060ff",
    "Draw automation for the focused lane of a lighting show. Page 1 (Values): columns = 8 time positions (resolution and time page on page 2 or the side ◀ ▶), rows = values: top 100 % … bottom 0 % (colour lanes: red, orange, yellow, green, cyan, blue, purple, white; discrete lanes: the fixtures' documented options only — gobos and wheels switch, never sweep). Press = keyframe; Mixer + press = a small step towards that row; the lit cell per column = the lane's value there (bright = a keyframe on that column). ▼ Page 2 (Lane): row 1 tracks 1–8 · 2 lanes of the track · 3 parameters the track's fixtures support (press = focus / add that lane; movement only on calibrated heads) · 4 interpolation: hold, linear, smooth, ease in / out / in-out · + KEY at the playhead · REMOVE mode · 5 time resolution ½ beat … 4 bars · PAGE ◀ ▶ · 6 PREVIEW (isolated), PLAY / pause, STOP the show (never a deck), UNDO, REDO, CLEAR (press twice), LANE ◀ ▶ · 8 PREVIEW (Mixer: go live), AUTO, OVERRIDE release, OUTPUT. No lane can drive arming, blackout, strobe or service channels. Side: page ◀ ▶, lane ◀ ▶, REMOVE, UNDO, REDO, blackout.",
    [
      { name: "Values", pads: grid, side: side(), rows: ["100 %", "86 %", "71 %", "57 %", "43 %", "29 %", "14 %", "0 %"] },
      { name: "Lane", pads: lanes, side: side(), rows: ["Tracks", "Lanes", "Parameters", "Interpolation · key · remove", "Resolution · page", "Preview · play · stop · undo · redo · clear · lane", "", "Preview · auto · override · output"] },
    ],
  );
}

const clipCtl = (control: string): ActionBinding => ({ action: "lighting.clip.control", params: { control } });
const clipRow = (row: number): ActionBinding => ({ action: "lighting.clip.row", params: { row } });
const showCtl = (control: string): ActionBinding => ({ action: "lighting.show.transport", params: { control } });
const recCtl = (control: string): ActionBinding => ({ action: "lighting.record.control", params: { control } });
/** Clip Launcher side column: rows 1–7 (Mixer + side 7 = row 8), side 8 = blackout. */
const clipSide = (): (PadAssignment | null)[] => [0, 1, 2, 3, 4, 5].map((r) => ({ ...clipRow(r) }) as PadAssignment).concat([{ ...clipRow(6), modifier: clipRow(7) }, blackoutPad()]);

/** Lighting Clip Launcher: a session grid of lighting clips (columns = show tracks, rows = clip rows). */
export function clipLauncherProfile(): LaunchpadProfile {
  const grid = emptyPads();
  for (let r = 0; r < GRID_SIZE; r++) for (let c = 0; c < GRID_SIZE; c++) grid[r * GRID_SIZE + c] = { action: "lighting.clip.slot", params: { row: r, col: c, mode: "launch" }, modifier: { action: "lighting.clip.slot", params: { row: r, col: c, mode: "stop" } } };
  const tools = emptyPads();
  const at = (r: number, c: number, p: PadAssignment | null) => (tools[r * GRID_SIZE + c] = p);
  for (let c = 0; c < 8; c++) at(0, c, { action: "lighting.clip.track", params: { col: c, mode: "stop" } });
  for (let c = 0; c < 8; c++) at(1, c, { action: "lighting.clip.track", params: { col: c, mode: "arm" } });
  for (let c = 0; c < 8; c++) at(2, c, { action: "lighting.clip.track", params: { col: c, mode: "mute" } });
  for (let c = 0; c < 8; c++) at(3, c, { action: "lighting.show.select", params: { slot: c + 1 }, modifier: { action: "lighting.show.select", params: { slot: c + 9 } } });
  ["rows.up", "rows.down", "tracks.left", "tracks.right"].forEach((control, c) => at(4, c, clipCtl(control)));
  at(4, 7, clipCtl("stop.all"));
  ["play", "stop", "restart", "preview"].forEach((control, c) => at(5, c, showCtl(control)));
  for (let c = 0; c < 8; c++) at(6, c, { action: "lighting.clip.slot", params: { row: 0, col: c, mode: "duplicate" } });
  at(7, 4, previewPad());
  at(7, 5, releasePad());
  at(7, 6, overridePad());
  at(7, 7, lc("freeze"));
  return lpProfile(
    PROFILE_IDS.clipLauncher,
    "Lighting Clip Launcher",
    "#40e0a0",
    "A session grid of lighting clips. Page 1 (Clips): columns = the launcher show's tracks, rows = clip rows (8 per bank). Press = launch at the clip's launch timing (the master deck's grid through the shared scheduler — the track's clip is replaced at that moment; nothing playing = now); press a playing clip = stop it; press a queued clip = cancel. Mixer + pad = stop that track. Dark = empty, clip colour = available, amber flashing = queued, bright = playing (pulsing = your manual change holds some of its fixtures), red = recording, dim = stopped, dark red = can't play (the reason shows on screen). A clip whose slot, show or resources change before it launches is not launched. Loop clips repeat; one-shots play once; follow actions move to the next / previous / first / a random clip, again, or stop. ▼ Page 2 (Tracks): row 1 stop track 1–8 · 2 track record arm · 3 track mute · 4 launcher show 1–8 (Mixer: 9–16) · 5 clip rows ▲ ▼, tracks ◀ ▶, STOP ALL · 6 show PLAY, STOP, RESTART, PREVIEW (never a deck) · 7 duplicate row 1's clips to the next empty row · 8 PREVIEW (Mixer: go live), AUTO, OVERRIDE release, FREEZE. Nothing here arms output. Side: launch rows 1–7 (Mixer + side 7 = row 8), blackout.",
    [
      { name: "Clips", pads: grid, side: clipSide(), rows: ["Row 1", "Row 2", "Row 3", "Row 4", "Row 5", "Row 6", "Row 7", "Row 8"] },
      { name: "Tracks", pads: tools, side: clipSide(), rows: ["Stop track", "Record arm", "Mute", "Launcher show", "Banks · stop all", "Show transport", "Duplicate row 1", "Preview · auto · override · freeze"] },
    ],
  );
}

/** Lighting Live Recorder: record lighting performances into shows (never DJ audio, never output arming). */
export function liveRecorderProfile(): LaunchpadProfile {
  const pads = emptyPads();
  const at = (r: number, c: number, p: PadAssignment | null) => (pads[r * GRID_SIZE + c] = p);
  ["arm", "capture", "overdub", "replace", "automation", "stop", "recent", "marker"].forEach((control, c) => at(0, c, recCtl(control)));
  ["save", "discard", "undo", "redo"].forEach((control, c) => at(1, c, recCtl(control)));
  ["off", "beat", "bar", "step"].forEach((q, c) => at(1, 4 + c, { action: "lighting.record.quantise", params: { q } }));
  for (let c = 0; c < 8; c++) at(2, c, { action: "lighting.clip.track", params: { col: c, mode: "arm" } });
  ["dimmer", "colour", "zoom", "pan", "tilt", "fx.intensity", "rx.depth", "director.intensity"].forEach((param, c) => at(3, c, { action: "lighting.record.param", params: { param } }));
  ["play", "stop", "restart", "preview"].forEach((control, c) => at(4, c, showCtl(control)));
  at(4, 4, recCtl("resolved"));
  at(4, 5, lc("manual"));
  at(4, 6, releasePad());
  at(4, 7, lc("freeze"));
  ["red", "orange", "yellow", "green", "cyan", "blue", "purple", "white"].forEach((colour, c) => at(5, c, { action: "lighting.colour", params: { colour } }));
  for (let c = 0; c < 8; c++) at(6, c, { action: "lighting.scene", params: { scene: c + 1, mode: "launch" } });
  ["pulse", "chase", "sine", "sparkle", "colourFade", "rainbow", "colourWave", "dropAccent"].forEach((e, c) => at(7, c, lfxPad(e)));
  const side: (PadAssignment | null)[] = [lc("select.all"), lc("select.clear"), groupPad(1), groupPad(2), groupPad(3), groupPad(0), { ...lc("master.up"), modifier: lc("master.down") }, blackoutPad()];
  return lpProfile(
    PROFILE_IDS.liveRecorder,
    "Lighting Live Recorder",
    "#ff3050",
    "Record your lighting performance while music or a show plays. Row 1: record ARM (starts when the show plays) · ● REC live capture (a new show in Recorded performances) · OVERDUB into the loaded show · REPLACE the loop region (press twice to confirm) · AUTO REC the chosen parameter on armed tracks · ■ STOP · RECENT (turn the last minute of recent actions into a recording) · MARKER · 2 SAVE · DISCARD (press twice) · UNDO · REDO · recording quantise: as played, beat, bar, step (non-destructive — the original stays with the show) · 3 track record arm 1–8 · 4 parameter for AUTO REC: brightness, colour, zoom, pan, tilt, effect intensity, reactive depth (focused mapping), Director intensity · 5 show PLAY, STOP, RESTART, PREVIEW · RESOLVED capture on / off · MANUAL · AUTO · FREEZE · 6 colours · 7 scenes 1–8 · 8 effects (Mixer + press = while held). Records semantic actions from every control (this Launchpad, the virtual one, the lighting screen, MIDI and keyboard mappings) with musical timestamps — never DMX values, output arming, blackout release or safety settings. Independent of DJ audio recording; recording never arms output. Side: select all, clear, groups 1–3, All, master + (Mixer: −), blackout.",
    [{ name: "Recorder", pads, side, rows: ["Record", "Save · undo · quantise", "Track arm", "Parameter", "Show · resolved · manual · auto · freeze", "Colours", "Scenes 1–8", "Effects"] }],
  );
}

/** Lighting Show Performance: run arranged shows live — sections, loops, intensity and the usual overrides. */
export function showPerformanceProfile(): LaunchpadProfile {
  const pads = emptyPads();
  const at = (r: number, c: number, p: PadAssignment | null) => (pads[r * GRID_SIZE + c] = p);
  for (let c = 0; c < 8; c++) at(0, c, { action: "lighting.show.select", params: { slot: c + 1 }, modifier: { action: "lighting.show.select", params: { slot: c + 9 } } });
  ["play", "pause", "stop", "restart", "prev", "next", "loop", "unloop"].forEach((control, c) => at(1, c, showCtl(control)));
  for (let c = 0; c < 8; c++) at(2, c, { action: "lighting.show.section", params: { slot: c + 1, mode: "jump" }, modifier: { action: "lighting.show.section", params: { slot: c + 1, mode: "loop" } } });
  for (let c = 0; c < 8; c++) at(3, c, { action: "lighting.scene", params: { scene: c + 1, mode: "launch" } });
  ["pulse", "chase", "sine", "sparkle", "colourFade", "rainbow", "colourWave", "dropAccent"].forEach((e, c) => at(4, c, lfxPad(e)));
  for (let c = 0; c < 8; c++) at(5, c, { action: "lighting.show.intensity", params: { pad: c } });
  at(6, 0, lc("manual"));
  at(6, 1, dc("hold"));
  at(6, 2, releasePad());
  at(6, 3, lc("freeze"));
  at(6, 4, showCtl("preview"));
  at(6, 5, overridePad());
  at(6, 6, lc("restore"));
  at(6, 7, clipCtl("stop.all"));
  for (let c = 0; c < 7; c++) at(7, c, groupPad(c + 1));
  at(7, 7, groupPad(0));
  const side: (PadAssignment | null)[] = [showCtl("prev"), showCtl("next"), showCtl("play"), showCtl("stop"), showCtl("loop"), showCtl("unloop"), lc("freeze"), blackoutPad()];
  return lpProfile(
    PROFILE_IDS.showPerformance,
    "Lighting Show Performance",
    "#40c0ff",
    "Run arranged lighting shows live. Row 1: shows 1–8 (Mixer: 9–16; white = loaded, pulsing green = playing) · 2 PLAY / pause, PAUSE (holds the look), STOP (releases it), RESTART, ◀ section, section ▶ (at the next bar — amber flashing = queued, again = cancel), LOOP the current section, UNLOOP · 3 sections 1–8 of the show (pulsing = now; press = jump at the next bar; Mixer + press = loop it) · 4 scenes 1–8 · 5 effects (Mixer + press = while held) · 6 show intensity 0 … 100 % · 7 MANUAL override, HOLD the automation's look, AUTO release, FREEZE, PREVIEW (the show in the isolated preview), OVERRIDE release (Mixer: all), RESTORE, STOP ALL clips · 8 groups 1–7, All. The show transport never starts, stops or seeks a DJ deck (track shows follow their deck and can't be moved from here). Your manual changes win over the show and hold until released. Nothing here arms output. Side: ◀ ▶ section, play, stop, loop, unloop, freeze, blackout.",
    [{ name: "Show", pads, side, rows: ["Shows 1–8", "Transport · sections · loop", "Sections 1–8", "Scenes 1–8", "Effects", "Show intensity", "Manual · hold · auto · freeze · preview · override · restore · stop clips", "Groups · All"] }],
  );
}

// ───────────── Phase L5D: hybrid DJ + lighting profiles (src/controllers/launchpad/integrationActions.ts) ─────────────
// Built only from actions already in the shared registry. Side button 8 is always lighting BLACKOUT (lighting
// only — DJ audio and every audio pad keep working). Functions with no controller action stay dark.

const adj = (control: string): ActionBinding => ({ action: "autodj.transport", params: { control } });
const adjSet = (setting: string): ActionBinding => ({ action: "autodj.setting", params: { setting } });
const djl = (control: string): ActionBinding => ({ action: "djlight.control", params: { control } });
/** Auto DJ HOLD; Mixer + press STOPS Auto DJ (two-handed — never a single ambiguous press). */
const adjHoldPad = (): PadAssignment => ({ ...adj("hold"), modifier: { action: "autodj.stop" } });
const trackLxPad = (which: "current" | "next"): PadAssignment => ({ action: "setlight.track", params: { which, target: "live" }, modifier: { action: "setlight.track", params: { which, target: "preview" } } });
const lxPresetPad = (preset: string): PadAssignment => ({ action: "djlight.preset", params: { preset } });
const lxModePad = (mode: string): PadAssignment => ({ action: "djlight.mode", params: { mode } });
const styleSlotPad = (slot: number): PadAssignment => ({ action: "lighting.director.style", params: { slot } });
const HYBRID_COLOURS = ["red", "orange", "yellow", "green", "cyan", "blue", "purple", "white"];
const HYBRID_EFFECTS = ["pulse", "chase", "sine", "sparkle", "colourFade", "rainbow", "colourWave", "dropAccent"];
const LX_PRESETS = ["smooth-colour", "brightness-crossfade", "palette-exchange", "bass-exchange", "vocal-carryover", "drum-exchange", "build-release", "breakdown", "ambient-handover", "coordinated-drop", "movement-handover", "hold-current"];
const STEM_BLENDS = ["vocal-swap", "drum-swap", "bass-swap", "acapella-blend", "instrumental-blend", "double-drop", "clean-transition", "restore-all"];
const LX_MODES = ["disabled", "trackPreferences", "trackShows", "intelligent", "setShow", "hybrid"];

/** DJ + Lighting Performance: bank 1 = decks A / B, bank 2 = decks C / D (lighting rows identical). */
function djLightingBank(a: number, b: number, bankIndex: number): ProfileBank {
  const pads = emptyPads();
  const at = (r: number, c: number, p: PadAssignment | null) => (pads[r * GRID_SIZE + c] = p);
  for (let c = 0; c < 8; c++) {
    at(0, c, hotcuePad(a, c + 1));
    at(1, c, hotcuePad(b, c + 1));
  }
  [1, 2, 4, 8].forEach((beats, c) => {
    at(2, c, loopPad(a, beats, true));
    at(2, 4 + c, loopPad(b, beats, true));
  });
  (["echo", "reverb", "filter"] as const).forEach((effect, c) => {
    at(3, c, fxPad(a, effect));
    at(3, 4 + c, fxPad(b, effect));
  });
  at(3, 3, { action: "deck.fx.off", params: { deck: a } });
  at(3, 7, { action: "deck.fx.off", params: { deck: b } });
  HYBRID_COLOURS.forEach((colour, c) => at(4, c, { action: "lighting.colour", params: { colour } }));
  HYBRID_EFFECTS.forEach((e, c) => at(5, c, lfxPad(e)));
  for (let c = 0; c < 8; c++) at(6, c, { action: "lighting.scene", params: { scene: c + 1, mode: "launch" }, modifier: { action: "lighting.scene", params: { scene: c + 1, mode: "alt" } } });
  at(7, 0, dc("accept"));
  at(7, 1, dc("next"));
  at(7, 2, modePad("assisted"));
  at(7, 3, lc("manual"));
  at(7, 4, releasePad());
  at(7, 5, previewPad());
  at(7, 6, lc("freeze"));
  at(7, 7, overridePad());
  const side: (PadAssignment | null)[] = [
    { action: "deck.play", params: { deck: a } },
    { action: "deck.play", params: { deck: b } },
    { action: "deck.sync", params: { deck: a } },
    { action: "deck.sync", params: { deck: b } },
    { ...lc("group.bank.next"), modifier: lc("group.bank.prev") },
    { action: "controller.bank.select", params: { bank: bankIndex === 0 ? 2 : 1 } },
    dc("hold"),
    blackoutPad(),
  ];
  const A = L(a);
  const B = L(b);
  return { name: `Decks ${A} / ${B}`, pads, side, rows: [`Deck ${A} hot cues`, `Deck ${B} hot cues`, `Loops ${A} 1·2·4·8 | ${B} 1·2·4·8 (Mixer: roll)`, `FX ${A} echo·reverb·filter·off | ${B}`, "Lighting colours", "Lighting effects", "Lighting scenes 1–8", "Director accept·next·assisted · manual · auto · preview · freeze · override"] };
}

export function djLightingProfile(): LaunchpadProfile {
  return lpHybrid(
    PROFILE_IDS.djLighting,
    "DJ + Lighting Performance",
    "#9070ff",
    "DJ decks and lighting on one page. Rows 1–2: deck hot cues 1–8 · 3: loops 1, 2, 4, 8 beats per deck (Mixer + pad = roll) · 4: deck effects echo, reverb, filter (hold; Mixer latches) and FX off · 5: lighting colours · 6: lighting effects (Mixer + press = while held) · 7: lighting scenes 1–8 · 8: Director ACCEPT, NEXT, ASSISTED mode, MANUAL, AUTO (release), PREVIEW (Mixer: go live), FREEZE, OVERRIDE release. Side: play / sync for both decks, next fixture group bank, BANK (decks C / D ↔ A / B), HOLD the lighting look, BLACKOUT (lighting only — the decks keep playing). Nothing here arms output.",
    [djLightingBank(0, 1, 0), djLightingBank(2, 3, 1)],
  );
}

export function autoDjLightingProfile(): LaunchpadProfile {
  const pads = emptyPads();
  const at = (r: number, c: number, p: PadAssignment | null) => (pads[r * GRID_SIZE + c] = p);
  at(0, 0, adjHoldPad());
  at(0, 1, adj("resume"));
  at(0, 2, adj("launch"));
  at(0, 3, djl("status"));
  at(0, 4, trackLxPad("current"));
  at(0, 5, trackLxPad("next"));
  at(0, 6, adjSet("autoEq"));
  at(0, 7, adjSet("prepared"));
  ["style.smart", "style.beat-mix", "style.crossfade", "style.quick-fade", "bars.auto", "bars.8", "bars.16", "bars.32"].forEach((s, c) => at(1, c, adjSet(s)));
  LX_MODES.forEach((m, c) => at(2, c, lxModePad(m)));
  at(2, 6, djl("enable"));
  at(2, 7, djl("triggers"));
  LX_PRESETS.slice(0, 8).forEach((p, c) => at(3, c, lxPresetPad(p)));
  for (let c = 0; c < 8; c++) at(4, c, styleSlotPad(c + 1));
  (["intro", "verse", "build", "drop", "chorus", "breakdown", "bridge", "outro"] as const).forEach((s, c) => at(5, c, sectionPad(s)));
  for (let c = 0; c < 8; c++) at(6, c, { action: "lighting.scene", params: { scene: c + 1, mode: "launch" } });
  (["manual", "suggest", "assisted", "automatic"] as const).forEach((m, c) => at(7, c, modePad(m)));
  at(7, 4, dc("hold"));
  at(7, 5, releasePad());
  at(7, 6, previewPad());
  at(7, 7, lc("freeze"));
  const side: (PadAssignment | null)[] = [djl("light.hold"), djl("light.resume"), djl("light.release"), djl("light.finish"), djl("rehearsal"), lc("manual"), overridePad(), blackoutPad()];
  return lpHybrid(
    PROFILE_IDS.autoDjLighting,
    "Auto DJ + Lighting",
    "#40e0ff",
    "Auto DJ and its lighting. Row 1: Auto DJ HOLD (Mixer + HOLD = STOP Auto DJ — two-handed), RESUME, MIX NOW, transition STATUS (amber flashing = queued, pulsing green = running, amber = held, red = cancelled / takeover), NOW LX / NEXT LX (the playing / upcoming track's lighting readiness — press loads its show stopped; Mixer: into the preview), AUTO EQ, PREPARED transitions · 2: transition style (smart, beat mix, crossfade, quick) and length (auto, 8, 16, 32 bars) · 3: Auto DJ lighting mode (off, track preferences, track shows, intelligent, set show, hybrid), DJ LIGHT on / off, TRIGGERS · 4: lighting transition presets · 5: lighting styles 1–8 · 6: musical section looks · 7: scenes 1–8 · 8: Director mode (manual, suggest, assisted, automatic), HOLD look, AUTO (release override), PREVIEW, FREEZE. Side: transition LIGHTING hold, resume, release, finish (the audio transition is never paused or cancelled by these), REHEARSE (preview only), MANUAL, OVERRIDE release, BLACKOUT (lighting only). Stopping Auto DJ never blacks out; lighting never stops Auto DJ.",
    [{ name: "Auto DJ", pads, side, rows: ["Auto DJ hold (Mixer: stop) · resume · mix now · status · now / next lighting · Auto EQ · prepared", "Transition style · length", "Lighting mode · DJ light · triggers", "Lighting transition presets", "Lighting styles 1–8", "Section looks", "Scenes 1–8", "Director mode · hold · auto · preview · freeze"] }],
  );
}

/** Stems + Lighting: bank 1 = decks A / B, bank 2 = decks C / D. Stem order V D B I (the app's stem colours). */
function stemsLightingBank(a: number, b: number, pair: "ab" | "cd", bankIndex: number): ProfileBank {
  const pads = emptyPads();
  const at = (r: number, c: number, p: PadAssignment | null) => (pads[r * GRID_SIZE + c] = p);
  for (let k = 0; k < 4; k++) {
    at(0, k, { action: "stem.mute", params: { deck: a, stem: k, mode: "toggle", quantize: "default" }, modifier: prepare(a) });
    at(0, 4 + k, { action: "stem.mute", params: { deck: b, stem: k, mode: "toggle", quantize: "default" }, modifier: prepare(b) });
    at(1, k, { action: "stem.solo", params: { deck: a, stem: k, quantize: "default" }, modifier: prepare(a) });
    at(1, 4 + k, { action: "stem.solo", params: { deck: b, stem: k, quantize: "default" }, modifier: prepare(b) });
    at(2, k, { action: "stem.source", params: { pair, stem: k, source: "a", quantize: "default" } });
    at(2, 4 + k, { action: "stem.source", params: { pair, stem: k, source: "b", quantize: "default" } });
  }
  STEM_BLENDS.forEach((preset, c) => at(3, c, { action: "stem.blend", params: { pair, preset, quantize: "default" } }));
  (["vocals", "drums", "bass", "instruments"] as const).forEach((stem, k) => {
    at(4, k, stemPad(stem, 1));
    at(4, 4 + k, stemPad(stem, 2));
  });
  HYBRID_EFFECTS.forEach((e, c) => at(5, c, lfxPad(e)));
  for (let c = 0; c < 7; c++) at(6, c, groupPad(c + 1));
  at(6, 7, groupPad(0));
  for (let c = 0; c < 4; c++) at(7, c, { action: "lighting.scene", params: { scene: c + 1, mode: "launch" } });
  at(7, 4, rxToggle());
  at(7, 5, modePad("manual"));
  at(7, 6, modePad("automatic"));
  at(7, 7, overridePad());
  const side: (PadAssignment | null)[] = [
    { action: "stems.toggle", params: { deck: a } },
    { action: "stems.toggle", params: { deck: b } },
    { action: "stem.pair.cancel", params: { pair } },
    { action: "controller.bank.select", params: { bank: bankIndex === 0 ? 2 : 1 } },
    lc("manual"),
    previewPad(),
    lc("freeze"),
    blackoutPad(),
  ];
  const A = L(a);
  const B = L(b);
  return { name: `Decks ${A} / ${B}`, pads, side, rows: [`Stem mute ${A} V D B I | ${B}`, `Stem solo ${A} | ${B}`, `Stem source: from ${A} | from ${B}`, "Stem swap presets", "Stem-reactive lighting: group 1 V D B I | group 2", "Lighting effects", "Fixture groups · All", "Scenes 1–4 · reactive · Director manual / automatic · override"] };
}

export function stemsLightingProfile(): LaunchpadProfile {
  return lpHybrid(
    PROFILE_IDS.stemsLighting,
    "Stems + Lighting",
    "#ff60c0",
    "Stem performance with stem-reactive lighting. Row 1: stem mute for both decks (vocals, drums, bass, instruments — the app's stem colours; Mixer + pad prepares the deck's stems) · 2: stem solo · 3: stem source for the pair (from the first | second deck) · 4: stem swap presets · 5: stem-reactive lighting — each stem drives fixture group 1 or 2 (press = latch; Mixer + press = while held) · 6: lighting effects · 7: fixture groups 1–7, All · 8: scenes 1–4, REACTIVE on / off, Director MANUAL / AUTOMATIC, OVERRIDE release. Side: stems on / off per deck, cancel queued stem swaps, BANK (decks C / D ↔ A / B), MANUAL, PREVIEW, FREEZE, BLACKOUT (lighting only — stems and decks keep playing).",
    [stemsLightingBank(0, 1, "ab", 0), stemsLightingBank(2, 3, "cd", 1)],
  );
}

export function transitionLightingProfile(): LaunchpadProfile {
  const pads = emptyPads();
  const at = (r: number, c: number, p: PadAssignment | null) => (pads[r * GRID_SIZE + c] = p);
  at(0, 0, adjHoldPad());
  at(0, 1, adj("resume"));
  at(0, 2, adj("launch"));
  at(0, 3, djl("status"));
  ["style.smart", "style.beat-mix", "style.crossfade", "style.quick-fade"].forEach((s, c) => at(0, 4 + c, adjSet(s)));
  ["bars.auto", "bars.4", "bars.8", "bars.16", "bars.32"].forEach((s, c) => at(1, c, adjSet(s)));
  at(1, 5, adjSet("autoEq"));
  at(1, 6, adjSet("prepared"));
  at(1, 7, { action: "lighting.quantize", params: { quantize: "1bar" } });
  LX_PRESETS.slice(0, 8).forEach((p, c) => at(2, c, lxPresetPad(p)));
  LX_PRESETS.slice(8, 12).forEach((p, c) => at(3, c, lxPresetPad(p)));
  at(3, 4, djl("light.hold"));
  at(3, 5, djl("light.resume"));
  at(3, 6, djl("light.release"));
  at(3, 7, djl("light.finish"));
  STEM_BLENDS.forEach((preset, c) => at(4, c, { action: "stem.blend", params: { pair: "ab", preset, quantize: "default" } }));
  LX_MODES.forEach((m, c) => at(5, c, lxModePad(m)));
  at(5, 6, djl("enable"));
  at(5, 7, djl("rehearsal"));
  for (let c = 0; c < 8; c++) at(6, c, { action: "lighting.scene", params: { scene: c + 1, mode: "launch" } });
  at(7, 0, lc("manual"));
  at(7, 1, dc("hold"));
  at(7, 2, releasePad());
  at(7, 3, previewPad());
  at(7, 4, lc("freeze"));
  at(7, 5, overridePad());
  at(7, 6, lc("restore"));
  at(7, 7, djl("triggers"));
  const side: (PadAssignment | null)[] = [adjHoldPad(), adj("resume"), adj("launch"), djl("status"), djl("light.hold"), djl("light.release"), djl("light.finish"), blackoutPad()];
  return lpHybrid(
    PROFILE_IDS.transitionLighting,
    "Transition + Lighting",
    "#ffb040",
    "Perform Auto DJ transitions and their lighting. Row 1: Auto DJ HOLD (Mixer + HOLD = STOP — two-handed), RESUME, MIX NOW (launch the next transition), lifecycle STATUS (amber flashing = queued, pulsing green = running, amber = held, red = cancelled / manual takeover), transition style · 2: transition length (auto, 4, 8, 16, 32 bars), AUTO EQ, PREPARED (Transition Lab) transitions, lighting launch timing (next bar) · 3–4: lighting transition presets, then transition LIGHTING hold, resume, release, finish — lighting only: these never pause, cancel or finish the audio · 5: stem transition options (swap presets, decks A / B) · 6: Auto DJ lighting mode, DJ LIGHT on / off, REHEARSE (preview only) · 7: scenes 1–8 · 8: MANUAL takeover, HOLD look, AUTO (release), PREVIEW, FREEZE, OVERRIDE release, RESTORE, TRIGGERS. Saved Transition Lab transitions are used automatically when Auto DJ plays a prepared pair (no pad picks one). Side: hold (Mixer: stop), resume, mix now, status, lighting hold / release / finish, BLACKOUT (lighting only).",
    [{ name: "Transition", pads, side, rows: ["Auto DJ hold · resume · mix now · status · style", "Length · Auto EQ · prepared · launch timing", "Lighting transition presets 1–8", "Presets 9–12 · lighting hold · resume · release · finish", "Stem transition options (A / B)", "Lighting mode · DJ light · rehearse", "Scenes 1–8", "Manual · hold · auto · preview · freeze · override · restore · triggers"] }],
  );
}

export function setLightingPerformanceProfile(): LaunchpadProfile {
  const pads = emptyPads();
  const at = (r: number, c: number, p: PadAssignment | null) => (pads[r * GRID_SIZE + c] = p);
  for (let c = 0; c < 8; c++) at(0, c, { action: "lighting.show.select", params: { slot: c + 1 }, modifier: { action: "lighting.show.select", params: { slot: c + 9 } } });
  at(1, 0, trackLxPad("current"));
  at(1, 1, trackLxPad("next"));
  at(1, 2, djl("status"));
  ["play", "stop", "restart", "prev", "next"].forEach((control, c) => at(1, 3 + c, showCtl(control)));
  for (let c = 0; c < 8; c++) at(2, c, { action: "lighting.show.section", params: { slot: c + 1, mode: "jump" }, modifier: { action: "lighting.show.section", params: { slot: c + 1, mode: "loop" } } });
  for (let c = 0; c < 8; c++) at(3, c, { action: "lighting.scene", params: { scene: c + 1, mode: "launch" } });
  for (let c = 0; c < 8; c++) at(4, c, styleSlotPad(c + 1));
  for (let c = 0; c < 8; c++) at(5, c, { action: "lighting.show.intensity", params: { pad: c } });
  at(6, 0, dc("hold"));
  at(6, 1, rxToggle());
  at(6, 2, lc("manual"));
  at(6, 3, releasePad());
  at(6, 4, previewPad());
  at(6, 5, lc("freeze"));
  at(6, 6, overridePad());
  at(6, 7, lxModePad("setShow"));
  for (let c = 0; c < 7; c++) at(7, c, groupPad(c + 1));
  at(7, 7, groupPad(0));
  const side: (PadAssignment | null)[] = [showCtl("prev"), showCtl("next"), showCtl("play"), showCtl("stop"), djl("enable"), djl("rehearsal"), lc("freeze"), blackoutPad()];
  return lpHybrid(
    PROFILE_IDS.setLighting,
    "Set Lighting Performance",
    "#60ffa0",
    "Run a prepared set's lighting. Row 1: lighting shows 1–8 (Mixer: 9–16 — generated set shows are in the show library; selecting one only LOADS it, it never starts a DJ set or a deck) · 2: NOW LX / NEXT LX (the playing / upcoming Auto DJ track's lighting readiness: green ready, amber partial, red missing — press loads its show; Mixer: into the preview), transition STATUS, show PLAY, STOP, RESTART, ◀ section, section ▶ · 3: sections 1–8 (press = jump at the next bar; Mixer = loop) · 4: prepared looks (scenes 1–8) · 5: lighting styles 1–8 · 6: show intensity 0 … 100 % · 7: HOLD look, REACTIVE on / off, MANUAL override, AUTO (release), PREVIEW, FREEZE, OVERRIDE release, SET SHOW mode · 8: groups 1–7, All. Side: ◀ ▶ section, play, stop, DJ LIGHT on / off, REHEARSE (preview only), FREEZE, BLACKOUT (lighting only).",
    [{ name: "Set", pads, side, rows: ["Shows 1–8 (Mixer: 9–16)", "Now / next lighting · status · play · stop · restart · ◀ ▶", "Sections 1–8", "Prepared looks (scenes)", "Lighting styles 1–8", "Show intensity", "Hold · reactive · manual · auto · preview · freeze · override · set mode", "Groups · All"] }],
  );
}

export function hybridCreativeProfile(): LaunchpadProfile {
  const pads = emptyPads();
  const at = (r: number, c: number, p: PadAssignment | null) => (pads[r * GRID_SIZE + c] = p);
  // Top-left: DJ hot cues 1–4 and loops (decks A / B).
  for (let c = 0; c < 4; c++) {
    at(0, c, hotcuePad(0, c + 1));
    at(1, c, hotcuePad(1, c + 1));
  }
  [1, 2, 4, 8].forEach((beats, c) => {
    at(2, c, loopPad(0, beats, true));
    at(3, c, loopPad(1, beats, true));
  });
  // Top-right: Sampler slots A1–A16.
  for (let i = 0; i < 16; i++) at(Math.floor(i / 4), 4 + (i % 4), { action: "sampler.pad", params: { pad: i + 1 }, modifier: { action: "sampler.pad.stop", params: { pad: i + 1 } }, colour: SAMPLER_ROWS[Math.floor(i / 8)].colour });
  // Bottom-left: shared actions on the existing Live Looper (no duplicate looping engine).
  ["record", "overdub", "play", "stop", "mute", "solo", "undo", "redo"].forEach((control, i) => at(4 + Math.floor(i / 4), i % 4, { action: "app.command", params: { command: `looper.${control}` }, colour: "#30e0c0" }));
  at(7, 0, { action: "app.command", params: { command: "looper.clear" }, colour: "#ff5030" });
  // Bottom-right: lighting colours, scenes, effects and controls.
  ["red", "blue", "green", "white"].forEach((colour, c) => at(4, 4 + c, { action: "lighting.colour", params: { colour } }));
  for (let c = 0; c < 4; c++) at(5, 4 + c, { action: "lighting.scene", params: { scene: c + 1, mode: "launch" } });
  ["pulse", "chase", "colourFade", "sparkle"].forEach((e, c) => at(6, 4 + c, lfxPad(e)));
  at(7, 4, lc("manual"));
  at(7, 5, releasePad());
  at(7, 6, previewPad());
  at(7, 7, lc("freeze"));
  const side: (PadAssignment | null)[] = [{ action: "deck.play", params: { deck: 0 } }, { action: "deck.play", params: { deck: 1 } }, { action: "deck.sync", params: { deck: 0 } }, { action: "deck.sync", params: { deck: 1 } }, { action: "sampler.stopall" }, dc("hold"), overridePad(), blackoutPad()];
  return lpHybrid(
    PROFILE_IDS.hybridCreative,
    "Hybrid Creative Performance",
    "#ffe040",
    "Four zones. Top-left: DJ — deck A / B hot cues 1–4 and loops 1, 2, 4, 8 beats. Top-right: Sampler slots A1–A16. Bottom-left: the existing Live Looper's record, overdub, play, stop, mute, solo, undo, redo and confirmed clear actions. Bottom-right: lighting colours, scenes, effects, MANUAL, AUTO, PREVIEW and FREEZE. Side 8 is BLACKOUT (lighting only).",
    [{ name: "Zones", pads, side, rows: ["DJ hot cues A · Sampler A1–A4", "DJ hot cues B · Sampler A5–A8", "Loops A · Sampler A9–A12", "Loops B · Sampler A13–A16", "Looper record/overdub/play/stop · lighting colours", "Looper mute/solo/undo/redo · scenes 1–4", "Looper · lighting effects", "Looper clear · manual · auto · preview · freeze"] }],
  );
}

const commandPad = (command: string, colour = "#30d8ff"): PadAssignment => ({ action: "app.command", params: { command }, colour });
export function pixelDisplayProfile(): LaunchpadProfile {
  const pads = emptyPads(); ["spectrum", "vu", "beat", "energy"].forEach((x, i) => pads[i] = commandPad(`pixel.preset.${x}`));
  return lpProfile(PROFILE_IDS.pixelDisplay, "Pixel Display", "#20d8ff", "Explicit dedicated 8×8 RGB display. The main grid is decorative only after a preset is selected. Side 8 exits and restores normal controller feedback; no pad arms lighting output.", [{ name: "Display", pads, side: [commandPad("pixel.preset.spectrum"), commandPad("pixel.preset.vu"), commandPad("pixel.preset.beat"), commandPad("pixel.preset.energy"), null, null, commandPad("pixel.stop", "#ff8030"), commandPad("pixel.exit", "#ff3040")], rows: ["Reactive presets", "Display", "Display", "Display", "Display", "Display", "Display", "Display"] }]);
}
export function pixelArtistProfile(): LaunchpadProfile {
  const pads = emptyPads(); for (let i = 0; i < 64; i++) pads[i] = commandPad(`pixel.cell.${i}`, "#b040ff");
  return lpProfile(PROFILE_IDS.pixelArtist, "Pixel Artist", "#b040ff", "Draw on the saved 8×8 pixel canvas with physical pads. Side controls clear, undo, redo, save and exit. Hybrid ownership never obscures an assigned performance control.", [{ name: "Canvas", pads, side: [commandPad("pixel.clear"), commandPad("pixel.undo"), commandPad("pixel.redo"), commandPad("pixel.save"), null, null, null, commandPad("pixel.exit", "#ff3040")], rows: Array(8).fill("Pixel canvas") }]);
}
export function pixelAnimatorProfile(): LaunchpadProfile {
  const pads = emptyPads(); ["play", "pause", "stop", "new", "frame.add", "frame.duplicate", "frame.delete"].forEach((x, i) => pads[i] = commandPad(`pixel.animation.${x}`, "#ff40b0"));
  return lpProfile(PROFILE_IDS.pixelAnimator, "Pixel Animator", "#ff40b0", "Bounded pixel animation playback and editing controls. Animation output is capped and exiting restores controller feedback.", [{ name: "Animator", pads, side: [commandPad("pixel.animation.play"), commandPad("pixel.animation.pause"), commandPad("pixel.animation.stop"), null, null, null, null, commandPad("pixel.exit", "#ff3040")], rows: ["Transport and frames", "Animation", "Animation", "Animation", "Animation", "Animation", "Animation", "Animation"] }]);
}
export function virtualStageProfile(): LaunchpadProfile {
  const pads = emptyPads(); ["perspective", "top", "front", "side"].forEach((x, i) => pads[i] = commandPad(`stage.view.${x}`, "#39dca0")); ["design", "preview", "rehearsal", "live", "replay"].forEach((x, i) => pads[8 + i] = commandPad(`stage.mode.${x}`, "#39dca0"));
  return lpProfile(PROFILE_IDS.virtualStage, "Virtual Stage Control", "#39dca0", "Camera views and virtual-stage modes. All controls are visual only and never move physical fixtures or arm output.", [{ name: "Stage", pads, side: [commandPad("stage.view.perspective"), commandPad("stage.view.top"), commandPad("stage.view.front"), commandPad("stage.view.side"), null, null, null, blackoutPad()], rows: ["Views", "Modes", "Virtual only", "Virtual only", "Virtual only", "Virtual only", "Virtual only", "Virtual only"] }]);
}
export function avPerformanceProfile(): LaunchpadProfile {
  const pads = emptyPads(); ["record", "pause", "resume", "stop"].forEach((x, i) => pads[i] = commandPad(`mixrec.${x}`, "#ff3050")); ["replay", "pause", "stop"].forEach((x, i) => pads[8 + i] = commandPad(`performance.${x}`, "#40c0ff"));
  return lpHybrid(PROFILE_IDS.avPerformance, "Audio-Visual Performance", "#ff6050", "Master recording and isolated performance-replay controls. Blackout affects lighting only and never stops audio recording or DJ playback.", [{ name: "A/V", pads, side: [commandPad("mixrec.record"), commandPad("mixrec.pause"), commandPad("mixrec.resume"), commandPad("mixrec.stop"), commandPad("performance.replay"), commandPad("performance.pause"), commandPad("performance.stop"), blackoutPad()], rows: ["Master recorder", "Preview replay", "Performance", "Performance", "Performance", "Performance", "Performance", "Performance"] }]);
}

/** LS6: 16 effect slots — rows 1–2 HOLD, rows 3–4 LATCH (same slots). Side: blackout (hold), blackout (latch), stop all, record, quantise. Pads only request; they never enable physical output. */
export function laserPerformanceProfile(): LaunchpadProfile {
  const pads = emptyPads();
  const slot = (n: number, mode: "hold" | "latch"): PadAssignment => ({ action: "laser.slot", params: { slot: n, mode }, colour: mode === "hold" ? "#20c8ff" : "#a060ff" });
  for (let i = 0; i < 16; i++) { pads[i] = slot(i + 1, "hold"); pads[16 + i] = slot(i + 1, "latch"); }
  const side: (PadAssignment | null)[] = [{ action: "laser.blackout", params: { mode: "hold" } }, { action: "laser.blackout", params: { mode: "latch" } }, { action: "laser.stop" }, { action: "laser.record" }, { action: "laser.quantise" }, null, null, null];
  return lpProfile(PROFILE_IDS.laserPerformance, "Laser Performance", "#40ff70", "Trigger Laser Studio effects live: slots 1–16 as hold pads (rows 1–2) and latch pads (rows 3–4). Side: blackout hold / latch, stop all, record, quantise. Pads only request: the real lasers are driven only while 'Perform live to lasers' is on in Laser Studio and Lighting output is armed. A blackout pad is not a safety function.", [{ name: "Laser", pads, side, rows: ["Slots 1–8 · hold", "Slots 9–16 · hold", "Slots 1–8 · latch", "Slots 9–16 · latch", null, null, null, null] }]);
}

/** WP4: four banks mirroring the launcher banks (rows 1–4 = 32 slots); rows 5–8 are shared controls. Pads only call the same visual services as the Perform tab. */
export function vdjPerformanceProfile(): LaunchpadProfile {
  const banks: ProfileBank[] = [1, 2, 3, 4].map((bank) => {
    const pads = emptyPads();
    for (let i = 0; i < 32; i++) pads[i] = { action: "visual.slot", params: { bank, slot: i + 1 } };
    for (let i = 0; i < 8; i++) pads[32 + i] = { action: "visual.layer", params: { layer: i + 1 }, colour: "#40e0a0" };
    ["pop", "comic", "neon", "noir", "vintage", "warm", "cool", "none"].forEach((look, i) => { pads[40 + i] = { action: "visual.look", params: { look }, colour: ["#ff40c0", "#ffd010", "#20ffd0", "#c0c0c0", "#c09050", "#ff9020", "#40a0ff", "#808080"][i] }; });
    [0, 15, 30, 45, 60, 75, 90, 100].forEach((level, i) => { pads[48 + i] = { action: "visual.master", params: { level } }; });
    pads[56] = { action: "visual.take" }; pads[57] = { action: "visual.clear" };
    pads[58] = { action: "visual.transition", params: { kind: "fade" } }; pads[59] = { action: "visual.transition", params: { kind: "cut" } };
    [400, 800, 1500].forEach((ms, i) => { pads[60 + i] = { action: "visual.transition.time", params: { ms } }; });
    pads[63] = { action: "visual.blackout" };
    const side: (PadAssignment | null)[] = [{ action: "visual.take" }, { action: "visual.clear" }, { action: "visual.transition", params: { kind: "fade" } }, { action: "visual.transition", params: { kind: "cut" } }, { action: "visual.transition", params: { kind: "dissolve" } }, { action: "visual.transition", params: { kind: "wipe" } }, { action: "visual.transition", params: { kind: "slide" } }, { action: "visual.blackout" }];
    return { name: `Visuals ${bank}`, pads, side, rows: ["Launcher slots 1–8", "Launcher slots 9–16", "Launcher slots 17–24", "Launcher slots 25–32", "Layer show / hide 1–8", "Looks", "Master intensity", "TAKE · clear · transition · blackout"] };
  });
  return lpHybrid(PROFILE_IDS.vdjPerformance, "VDJ Performance", "#3b82f6", "Drive the VDJ clip / scene launcher: rows 1–4 are the launcher slots (one profile bank per launcher bank), row 5 layer show/hide, row 6 looks, row 7 master intensity, row 8 TAKE / clear / fade / cut / fade times / blackout; side buttons add dissolve, wipe and slide. Pads call the same services as the Perform tab, so the safety guard, blackout and audience-output authorisation always apply. Visual only: audio, lasers and lighting are untouched.", banks);
}

/**
 * Unified Show Control (visual + lighting together). Bank 1: rows 1–2 TAKE combined scenes 1–16, rows 3–4 PREPARE the same 16,
 * row 5 shared palettes 1–8, row 6 combined intensity, row 7 lighting effect / movement presets 1–8, row 8 TAKE · clear · hold ·
 * rules · direction · blackout. Bank 2: scenes 17–32 (take / prepare), automation modes, direction, more palettes and presets.
 */
export function unifiedShowProfile(): LaunchpadProfile {
  const TEAL = "#14b8a6";
  const sceneRows = (pads: (PadAssignment | null)[], from: number) => { for (let i = 0; i < 16; i++) { pads[i] = { action: "unified.scene.take", params: { slot: from + i }, colour: TEAL }; pads[16 + i] = { action: "unified.scene.prepare", params: { slot: from + i }, colour: "#60a5fa" }; } };
  const b1 = emptyPads(); sceneRows(b1, 1);
  for (let i = 0; i < 8; i++) b1[32 + i] = { action: "unified.palette", params: { slot: i + 1 } };
  [0, 15, 30, 45, 60, 75, 90, 100].forEach((level, i) => { b1[40 + i] = { action: "unified.level", params: { level }, colour: "#ffe070" }; });
  for (let i = 0; i < 8; i++) b1[48 + i] = { action: "unified.preset", params: { slot: i + 1 } };
  b1[56] = { action: "unified.takePrepared" }; b1[57] = { action: "unified.clear" }; b1[58] = { action: "unified.hold" }; b1[59] = { action: "unified.rules" };
  b1[60] = { action: "unified.direction", params: { dir: "visual-to-lighting" } }; b1[61] = { action: "unified.direction", params: { dir: "lighting-to-visual" } }; b1[62] = { action: "unified.direction", params: { dir: "off" } }; b1[63] = { action: "unified.blackout" };
  const side1: (PadAssignment | null)[] = [{ action: "unified.takePrepared" }, { action: "unified.clear" }, { action: "unified.hold" }, { action: "unified.armed" }, null, null, null, { action: "unified.blackout" }];
  const b2 = emptyPads(); sceneRows(b2, 17);
  for (let i = 0; i < 8; i++) b2[32 + i] = { action: "unified.palette", params: { slot: 9 + i } };
  (["off", "suggest", "assisted", "automatic"] as const).forEach((mode, i) => { b2[40 + i] = { action: "unified.automation", params: { mode } }; });
  b2[44] = { action: "unified.hold" }; b2[45] = { action: "unified.rules" }; b2[46] = { action: "unified.direction", params: { dir: "visual-to-lighting" } }; b2[47] = { action: "unified.direction", params: { dir: "lighting-to-visual" } };
  for (let i = 0; i < 8; i++) b2[48 + i] = { action: "unified.preset", params: { slot: 9 + i } };
  b2[56] = { action: "unified.takePrepared" }; b2[57] = { action: "unified.clear" }; b2[63] = { action: "unified.blackout" };
  const banks: ProfileBank[] = [
    { name: "Scenes", pads: b1, side: side1, rows: ["Take combined scenes 1–8", "Take combined scenes 9–16", "Prepare scenes 1–8", "Prepare scenes 9–16", "Shared palettes 1–8", "Combined intensity", "Effect / movement presets 1–8", "TAKE · clear · hold · rules · direction · blackout"] },
    { name: "Automation", pads: b2, side: side1, rows: ["Take scenes 17–24", "Take scenes 25–32", "Prepare scenes 17–24", "Prepare scenes 25–32", "Shared palettes 9–16", "Automation · hold · rules · direction", "Presets 9–16", "TAKE · clear · blackout"] },
  ];
  return lpHybrid(PROFILE_IDS.unifiedShow, "Unified Show Control", TEAL, "Run visuals and lights together: take or prepare combined scenes, shared palettes, combined intensity, lighting effect and movement presets, automation hold / resume, sync direction and one BLACKOUT for both. Pads call the same services as the Unified tab: blackout always wins, movement runs only on calibrated heads, output is never armed by a pad and lasers are never touched.", banks);
}

/**
 * Performance Keys on the Launchpad (WP13): seven pages (banks). 1 Smart Chords, 2 Scale Performance, 3 Drum Pads, 4 Samples / Pitch Play,
 * 5 Arpeggiator / Patterns, 6 Instruments / Sessions, 7 Macros. Pads call the same Performance Keys services as the keyboard.
 */
const KEYS_WHITE = [0, 2, 4, 5, 7, 9, 11] as const;
const keysWhite = (base: number, idx: number): number => base + 12 * Math.floor(idx / 7) + KEYS_WHITE[idx % 7]!;
export function keysPerformanceProfile(): LaunchpadProfile {
  const PINK = "#e040a0";
  const side = (): (PadAssignment | null)[] => { const s = emptySide(); s[7] = { action: "pk.panic" }; return s; };
  const bank = (name: string, fill: (p: (PadAssignment | null)[]) => void, rows: string[]): ProfileBank => { const pads = emptyPads(); fill(pads); pads[56] = { action: "pk.panic" }; return { name, pads, side: side(), rows }; };
  const modes = (p: (PadAssignment | null)[], at: number, list: readonly string[], action: string) => list.forEach((value, i) => { p[at + i] = { action, params: { value } }; });
  const keyRows = (p: (PadAssignment | null)[], firstRow: number, bases: number[], offsets: readonly number[] = [0, 2, 4, 5, 7, 9, 11, 12]) => bases.forEach((base, r) => offsets.forEach((o, c) => { p[(firstRow + r) * 8 + c] = { action: "pk.note", params: { note: base + o } }; }));
  const banks: ProfileBank[] = [
    bank("Smart Chords", (p) => { modes(p, 0, ["one-finger", "progression", "chord-tone", "easy-play", "pentatonic", "scale-lock", "root", "traditional"], "pk.smartmode"); keyRows(p, 1, [72, 60, 48, 36]); },
      ["Playing mode", "Keys C5–C6", "Keys C4–C5", "Keys C3–C4", "Keys C2–C3", "", "", "Panic"]),
    bank("Scale Performance", (p) => { modes(p, 0, ["easy-play", "pentatonic", "scale-lock", "chord-tone", "root"], "pk.smartmode"); for (let r = 0; r < 6; r++) for (let c = 0; c < 8; c++) p[(1 + r) * 8 + c] = { action: "pk.note", params: { note: keysWhite(36, (5 - r) * 3 + c) } }; },
      ["Playing mode", "Scale ladder, top", "", "", "", "", "Scale ladder, bottom", "Panic"]),
    bank("Drum Pads", (p) => { p[0] = { action: "pk.drums" }; ["fill-snare", "fill-toms", "fill-sync"].forEach((fill, i) => { p[1 + i] = { action: "pk.fill", params: { fill } }; }); [0, 1, 2].forEach((r) => { for (let c = 0; c < 8; c++) p[(1 + r) * 8 + c] = { action: "pk.drum", params: { pitch: 36 + (2 - r) * 8 + c }, colour: ["#ff8040", "#ffb040", "#ffd860"][2 - r] ?? null }; }); },
      ["Drum machine · fills", "Drums 52–59", "Drums 44–51", "Drums 36–43 (kick, snare, hats…)", "", "", "", "Panic"]),
    bank("Samples", (p) => { for (let r = 0; r < 4; r++) for (let c = 0; c < 8; c++) p[r * 8 + c] = { action: "pk.sample", params: { index: (3 - r) * 8 + c + 1 } }; },
      ["Sound set pads 25–32", "Pads 17–24", "Pads 9–16", "Pads 1–8", "", "", "", "Panic"]),
    bank("Arp & Patterns", (p) => { modes(p, 0, ["off", "arp", "pattern", "accompaniment"], "pk.rhythmmode"); p[4] = { action: "pk.drums" }; modes(p, 8, ["up", "down", "updown", "downup", "random", "played", "chord", "octaves"], "pk.arpmode"); for (let i = 0; i < 16; i++) p[16 + i] = { action: "pk.style", params: { index: i + 1 } }; },
      ["Beat engine mode · drums", "Arpeggio pattern", "Backing styles 1–8", "Backing styles 9–16", "", "", "", "Panic"]),
    bank("Instruments & Sessions", (p) => { for (let i = 0; i < 16; i++) p[i] = { action: "pk.session", params: { index: i + 1 } }; for (let i = 0; i < 32; i++) p[16 + i] = { action: "pk.instrument", params: { index: i + 1 } }; },
      ["Sessions 1–8", "Sessions 9–16", "Instruments 1–8", "Instruments 9–16", "Instruments 17–24", "Instruments 25–32", "", "Panic"]),
    bank("Macros", (p) => { for (let i = 0; i < 16; i++) p[i] = { action: "pk.macro", params: { index: i + 1 } }; modes(p, 24, ["off", "arp", "pattern", "accompaniment"], "pk.rhythmmode"); p[32] = { action: "pk.drums" }; },
      ["Macros 1–8 (hold)", "Macros 9–16 (hold)", "", "Beat engine mode", "Drums", "", "", "Panic"]),
  ];
  return lpProfile(PROFILE_IDS.keys, "Performance Keys", PINK, "Play and steer Performance Keys from the pads: Smart Chords, a scale ladder, drum pads, sample pads, arpeggio and backing styles, instruments and sessions, and macros. Pads use the same Smart Play, zones and beat engine as the keyboard. The bottom-left pad and the last side button are Panic.", banks);
}

const lpHybrid = (id: string, name: string, colour: string, description: string, banks: ProfileBank[]): LaunchpadProfile => ({ ...lpProfile(id, name, colour, description, banks), studio: "dj" });

/** Profile categories (selector pages and the profile list): page 1 = DJ, Sampler and Stems; page 2 = Mixer, Hardware and Lighting Diagnostics; page 3 = Lighting. */
export type ProfileCategory = "dj" | "sampler" | "stems" | "mixer" | "lighting" | "hybrid" | "production" | "keys" | "diagnostics";
export const CATEGORY_LABELS: Record<ProfileCategory, string> = { dj: "DJ", sampler: "Sampler", stems: "Stems", mixer: "Mixer", lighting: "Lighting", hybrid: "Hybrid DJ + lighting", production: "Production", keys: "Performance Keys", diagnostics: "Diagnostics" };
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
  [PROFILE_IDS.liveFx]: "mixer",
  [PROFILE_IDS.performanceMixer]: "mixer",
  [PROFILE_IDS.meterBridge]: "mixer",
  [PROFILE_IDS.diagnostics]: "diagnostics",
  [PROFILE_IDS.lightingPerformance]: "lighting",
  [PROFILE_IDS.lightingColours]: "lighting",
  [PROFILE_IDS.lightingDimmer]: "lighting",
  [PROFILE_IDS.lightingScenes]: "lighting",
  [PROFILE_IDS.lightingDiagnostics]: "lighting",
  [PROFILE_IDS.lightingMixer]: "lighting",
  [PROFILE_IDS.lightingEffects]: "lighting",
  [PROFILE_IDS.lightingFxMixer]: "lighting",
  [PROFILE_IDS.movingHeadPosition]: "lighting",
  [PROFILE_IDS.movingHeadPatterns]: "lighting",
  [PROFILE_IDS.fixtureParameters]: "lighting",
  [PROFILE_IDS.spectrumReactive]: "lighting",
  [PROFILE_IDS.stemReactive]: "lighting",
  [PROFILE_IDS.musicalStructure]: "lighting",
  [PROFILE_IDS.intelligentLighting]: "lighting",
  [PROFILE_IDS.reactiveMixer]: "lighting",
  [PROFILE_IDS.reactivePerformance]: "lighting",
  [PROFILE_IDS.stepSequencer]: "lighting",
  [PROFILE_IDS.patternPerformance]: "lighting",
  [PROFILE_IDS.automation]: "lighting",
  [PROFILE_IDS.clipLauncher]: "lighting",
  [PROFILE_IDS.liveRecorder]: "lighting",
  [PROFILE_IDS.showPerformance]: "lighting",
  [PROFILE_IDS.djLighting]: "hybrid",
  [PROFILE_IDS.autoDjLighting]: "hybrid",
  [PROFILE_IDS.stemsLighting]: "hybrid",
  [PROFILE_IDS.transitionLighting]: "hybrid",
  [PROFILE_IDS.setLighting]: "hybrid",
  [PROFILE_IDS.hybridCreative]: "hybrid",
  [PROFILE_IDS.pixelDisplay]: "lighting",
  [PROFILE_IDS.pixelArtist]: "lighting",
  [PROFILE_IDS.pixelAnimator]: "lighting",
  [PROFILE_IDS.virtualStage]: "lighting",
  [PROFILE_IDS.avPerformance]: "hybrid",
  [PROFILE_IDS.laserPerformance]: "lighting",
  [PROFILE_IDS.keys]: "keys",
};

/** Phase L4: lighting profiles split further for filtering (the selector pages and categories don't change). */
export type LightingSubcategory = "performance" | "parameters" | "reactive" | "sequencing" | "diagnostics";
export const LIGHTING_SUBCATEGORY_LABELS: Record<LightingSubcategory, string> = { performance: "Lighting performance", parameters: "Lighting parameters & movement", reactive: "Lighting reactive", sequencing: "Lighting sequencing & shows", diagnostics: "Lighting diagnostics" };
const SUBCATEGORY_BY_FACTORY: Record<string, LightingSubcategory> = {
  [PROFILE_IDS.lightingDiagnostics]: "diagnostics",
  [PROFILE_IDS.lightingPerformance]: "performance",
  [PROFILE_IDS.lightingColours]: "performance",
  [PROFILE_IDS.lightingDimmer]: "performance",
  [PROFILE_IDS.lightingScenes]: "performance",
  [PROFILE_IDS.lightingMixer]: "performance",
  [PROFILE_IDS.lightingEffects]: "performance",
  [PROFILE_IDS.lightingFxMixer]: "performance",
  [PROFILE_IDS.movingHeadPosition]: "parameters",
  [PROFILE_IDS.movingHeadPatterns]: "parameters",
  [PROFILE_IDS.fixtureParameters]: "parameters",
  [PROFILE_IDS.spectrumReactive]: "reactive",
  [PROFILE_IDS.stemReactive]: "reactive",
  [PROFILE_IDS.musicalStructure]: "reactive",
  [PROFILE_IDS.intelligentLighting]: "reactive",
  [PROFILE_IDS.reactiveMixer]: "reactive",
  [PROFILE_IDS.reactivePerformance]: "reactive",
  [PROFILE_IDS.stepSequencer]: "sequencing",
  [PROFILE_IDS.patternPerformance]: "sequencing",
  [PROFILE_IDS.automation]: "sequencing",
  [PROFILE_IDS.clipLauncher]: "sequencing",
  [PROFILE_IDS.liveRecorder]: "sequencing",
  [PROFILE_IDS.showPerformance]: "sequencing",
  [PROFILE_IDS.pixelDisplay]: "performance",
  [PROFILE_IDS.pixelArtist]: "performance",
  [PROFILE_IDS.pixelAnimator]: "sequencing",
  [PROFILE_IDS.virtualStage]: "performance",
  [PROFILE_IDS.laserPerformance]: "performance",
};
/** A lighting profile's sub-category (custom profiles inherit their factory's), or null for non-lighting profiles. */
export function lightingSubcategory(p: Pick<LaunchpadProfile, "id" | "factory" | "kind" | "studio">): LightingSubcategory | null {
  if (profileCategory(p) !== "lighting") return null;
  return SUBCATEGORY_BY_FACTORY[p.factory ?? ""] ?? SUBCATEGORY_BY_FACTORY[p.id] ?? "performance";
}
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
    liveFxProfile(),
    performanceMixerProfile(),
    meterBridgeProfile(),
    diagnosticsProfile(),
    // Phase L1. Selector page 2 ends with the two diagnostics profiles; page 3 is the lighting performance profiles.
    lightingDiagnosticsProfile(),
    lightingPerformanceProfile(),
    lightingColoursProfile(),
    lightingDimmerProfile(),
    lightingScenesProfile(),
    // Phase L2 (selector page 3 continues, then page 4).
    lightingEffectsProfile(),
    lightingFxMixerProfile(),
    lightingMixerProfile(),
    fixtureParametersProfile(),
    movingHeadPositionProfile(),
    movingHeadPatternsProfile(),
    // Phase L3 (selector page 4 continues: 32 profiles = four full pages).
    spectrumReactiveProfile(),
    stemReactiveProfile(),
    musicalStructureProfile(),
    intelligentLightingProfile(),
    reactiveMixerProfile(),
    reactivePerformanceProfile(),
    // Phase L4 (selector page 5).
    stepSequencerProfile(),
    patternPerformanceProfile(),
    automationProfile(),
    clipLauncherProfile(),
    liveRecorderProfile(),
    showPerformanceProfile(),
    // Phase L5D (selector page 6): hybrid DJ + lighting.
    djLightingProfile(),
    autoDjLightingProfile(),
    stemsLightingProfile(),
    transitionLightingProfile(),
    setLightingPerformanceProfile(),
    hybridCreativeProfile(),
    pixelDisplayProfile(),
    pixelArtistProfile(),
    pixelAnimatorProfile(),
    virtualStageProfile(),
    avPerformanceProfile(),
    // LS6: live laser performance.
    laserPerformanceProfile(),
    // WP4: VDJ visual performance (launcher, TAKE, looks, master, layers, blackout).
    vdjPerformanceProfile(),
    // Unified Show Control: combined scenes, palettes, direction, automation, intensity, presets, blackout.
    unifiedShowProfile(),
    keysPerformanceProfile(),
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
  if (id === PROFILE_IDS.lightingPerformance && version !== undefined) return lightingPerformanceProfile(Math.max(1, Math.min(version, FACTORY_VERSIONS[id])));
  if (id === PROFILE_IDS.lightingColours && version !== undefined) return lightingColoursProfile(Math.max(1, Math.min(version, FACTORY_VERSIONS[id])));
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
  // Banks the new version adds are appended (only when the user hasn't added or removed banks themselves).
  if (p.banks.length === old.banks.length && now.banks.length > old.banks.length) banks.push(...structuredClone(now.banks.slice(old.banks.length)));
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
