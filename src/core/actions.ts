/**
 * The application action catalogue: the stable, serialisable vocabulary that
 * controller mappings, keyboard shortcuts and the UI all use to drive the DJ
 * engine (e.g. "deck1.play", "mixer.channel2.eq.high", "browser.load.deck1").
 *
 * Value conventions (what an input delivers for each value type):
 *  - button:   1 = pressed, 0 = released
 *  - absolute: 0..1 (0.5 = centre for bipolar controls such as EQ/filter/tempo)
 *  - relative: signed tick delta (e.g. jog wheel +4 / -2)
 */
export type ActionValueType = "button" | "absolute" | "relative";

export interface ActionMeta {
  id: string;
  label: string;
  valueType: ActionValueType;
  group: string;
  /** False when the action is part of the vocabulary but the engine does not implement it yet. */
  implemented: boolean;
}

export const MAX_DECKS = 4;
export const STEM_NAMES = ["vocals", "drums", "bass", "instruments"] as const;
export type StemName = (typeof STEM_NAMES)[number];
export const STEM_LABELS: Record<StemName, string> = { vocals: "Vocals", drums: "Drums", bass: "Bass", instruments: "Instruments" };
export const HOTCUE_COUNT = 8;
export const BEATLOOP_SIZES = ["0.03125", "0.0625", "0.125", "0.25", "0.5", "1", "2", "4", "8", "16", "32", "64"] as const;
/** Fixed beat-jump sizes (deckN.beatjump.forward.<n> / .back.<n>). */
export const BEATJUMP_SIZES = [1, 2, 4, 8, 16, 32] as const;
/** Every effect type the FX units provide (DJEngine.FX_TYPES is this list); also the per-deck deckN.fx.<type> actions. */
export const DECK_FX_TYPES = ["echo", "delay", "reverb", "flanger", "phaser", "filter", "bitcrusher", "distortion", "gate", "roll"] as const;
/** Effects that can take a single stem (send effects; the FX units' stem send — DJEngine.STEM_SEND_FX). */
export const STEM_SEND_FX = ["echo", "delay", "reverb"] as const;
/** Built-in stem blend presets (src/stems/StemPerformance.ts defines what each one does). */
export const BUILT_IN_BLENDS = [
  ["acapella-blend", "Acapella Blend"],
  ["bass-swap", "Bass Swap"],
  ["drum-swap", "Drum Swap"],
  ["vocal-swap", "Vocal Swap"],
  ["instrumental-blend", "Instrumental Blend"],
  ["double-drop", "Double Drop"],
  ["clean-transition", "Clean Stem Transition"],
  ["restore-all", "Restore All Stems"],
] as const;
export const FX_LABELS: Record<(typeof DECK_FX_TYPES)[number], string> = { echo: "Echo", delay: "Delay", reverb: "Reverb", flanger: "Flanger", phaser: "Phaser", filter: "Filter", bitcrusher: "Bitcrusher", distortion: "Distortion", gate: "Gate", roll: "Roll" };

export function deckLetter(deckIndex: number): string {
  return String.fromCharCode(65 + deckIndex);
}

/** Builds the catalogue for `deckCount` decks. Pure: usable without an engine (validation, editors, docs). */
export function buildActionCatalog(deckCount = MAX_DECKS): ActionMeta[] {
  const out: ActionMeta[] = [];
  const add = (id: string, label: string, valueType: ActionValueType, group: string, implemented = true) =>
    out.push({ id, label, valueType, group, implemented });

  for (let d = 1; d <= deckCount; d++) {
    const L = deckLetter(d - 1);
    const g = `Deck ${L}`;
    const p = `deck${d}`;
    add(`${p}.play`, `Play/Pause ${L}`, "button", g);
    add(`${p}.cue`, `Cue ${L}`, "button", g);
    add(`${p}.sync`, `Sync ${L}`, "button", g);
    add(`${p}.master`, `Master ${L}`, "button", g);
    add(`${p}.keylock`, `Key Lock ${L}`, "button", g);
    add(`${p}.vinyl`, `Vinyl/Scratch mode ${L}`, "button", g);
    add(`${p}.slip`, `Slip mode ${L}`, "button", g);
    add(`${p}.quantize`, `Quantize ${L}`, "button", g);
    add(`${p}.performance.exit`, `Exit roll / slip / loop ${L}`, "button", g);
    for (const n of BEATJUMP_SIZES) {
      add(`${p}.beatjump.back.${n}`, `Beat jump back ${n} ${L}`, "button", g);
      add(`${p}.beatjump.forward.${n}`, `Beat jump forward ${n} ${L}`, "button", g);
    }
    add(`${p}.beatjump.back`, `Beat jump back (jump size) ${L}`, "button", g);
    add(`${p}.beatjump.forward`, `Beat jump forward (jump size) ${L}`, "button", g);
    add(`${p}.beatjump.size.halve`, `Beat jump size halve ${L}`, "button", g);
    add(`${p}.beatjump.size.double`, `Beat jump size double ${L}`, "button", g);
    for (const t of DECK_FX_TYPES) {
      add(`${p}.fx.${t}`, `${FX_LABELS[t]} on deck ${L} (hold)`, "button", g);
      add(`${p}.fx.${t}.toggle`, `${FX_LABELS[t]} on deck ${L} (on/off)`, "button", g);
    }
    add(`${p}.fx.off`, `All effects off on deck ${L}`, "button", g);
    add(`${p}.reverse`, `Reverse ${L}`, "button", g, false);
    add(`${p}.brake`, `Brake ${L}`, "button", g, false);
    add(`${p}.eject`, `Eject ${L}`, "button", g);
    add(`${p}.deckToggle`, `Deck toggle ${L}`, "button", g, false);
    add(`${p}.seek`, `Seek (track position) ${L}`, "absolute", g);
    add(`${p}.stems`, `STEMS on/off ${L}`, "button", g);
    for (const s of STEM_NAMES) {
      const n = STEM_LABELS[s];
      add(`${p}.stem.${s}.toggle`, `${n} mute/unmute ${L}`, "button", g);
      add(`${p}.stem.${s}.isolate`, `${n} solo ${L}`, "button", g);
      add(`${p}.stem.${s}.volume`, `${n} volume ${L}`, "absolute", g);
      add(`${p}.stem.${s}.mute`, `${n} mute ${L} (quantised)`, "button", g);
      add(`${p}.stem.${s}.unmute`, `${n} unmute ${L} (quantised)`, "button", g);
      add(`${p}.stem.${s}.solo`, `${n} solo on/off ${L} (quantised, several allowed)`, "button", g);
      add(`${p}.stem.${s}.unsolo`, `${n} unsolo ${L} (quantised)`, "button", g);
      add(`${p}.stem.${s}.hold`, `${n} momentary isolation ${L} (hold)`, "button", g);
      add(`${p}.stem.${s}.restore`, `${n} restore ${L} (unmute, unsolo, full level)`, "button", g);
      add(`${p}.stem.${s}.gain.reset`, `${n} level reset ${L}`, "button", g);
      for (const t of STEM_SEND_FX) {
        add(`${p}.stem.${s}.fx.${t}`, `${n} ${t} send ${L} (hold)`, "button", g);
        add(`${p}.stem.${s}.fx.${t}.toggle`, `${n} ${t} send ${L} (on/off)`, "button", g);
      }
    }
    add(`${p}.stems.restore`, `Restore all stems ${L}`, "button", g);
    add(`${p}.stems.prepare`, `Prepare (separate) stems ${L}`, "button", g);
    add(`${p}.stems.cancel`, `Cancel queued stem actions ${L}`, "button", g);
    add(`${p}.tempo`, `Tempo ${L}`, "absolute", g);
    add(`${p}.tempo.range`, `Tempo range cycle ${L}`, "button", g);
    add(`${p}.tempo.reset`, `Tempo reset ${L}`, "button", g);
    add(`${p}.jog.touch`, `Jog touch ${L}`, "button", g);
    add(`${p}.jog.platter`, `Jog platter (top) ${L}`, "relative", g);
    add(`${p}.jog.ring`, `Jog ring (side) ${L}`, "relative", g);
    add(`${p}.jog.search`, `Jog fast search ${L}`, "relative", g);
    for (let h = 1; h <= HOTCUE_COUNT; h++) {
      add(`${p}.hotcue.${h}`, `Hot cue ${h} ${L}`, "button", g);
      add(`${p}.hotcue.${h}.clear`, `Clear hot cue ${h} ${L}`, "button", g);
    }
    add(`${p}.loop.in`, `Loop in ${L}`, "button", g);
    add(`${p}.loop.out`, `Loop out ${L}`, "button", g);
    add(`${p}.loop.exit`, `Loop exit/reloop ${L}`, "button", g);
    add(`${p}.loop.halve`, `Loop halve ${L}`, "button", g);
    add(`${p}.loop.double`, `Loop double ${L}`, "button", g);
    add(`${p}.loop.move.back`, `Loop move back ${L}`, "button", g);
    add(`${p}.loop.move.forward`, `Loop move forward ${L}`, "button", g);
    for (const s of BEATLOOP_SIZES) {
      add(`${p}.beatloop.${s}`, `Auto loop ${s} beats ${L}`, "button", g);
      add(`${p}.beatloop.roll.${s}`, `Loop roll ${s} beats ${L}`, "button", g);
    }

    const m = `mixer.channel${d}`;
    const mg = `Mixer ch ${d}`;
    add(`${m}.gain`, `Gain/Trim ch${d}`, "absolute", mg);
    add(`${m}.eq.high`, `EQ High ch${d}`, "absolute", mg);
    add(`${m}.eq.mid`, `EQ Mid ch${d}`, "absolute", mg);
    add(`${m}.eq.low`, `EQ Low ch${d}`, "absolute", mg);
    add(`${m}.eq.high.kill`, `EQ High kill ch${d}`, "button", mg);
    add(`${m}.eq.mid.kill`, `EQ Mid kill ch${d}`, "button", mg);
    add(`${m}.eq.low.kill`, `EQ Low kill ch${d}`, "button", mg);
    add(`${m}.filter`, `Filter ch${d}`, "absolute", mg);
    add(`${m}.volume`, `Channel fader ch${d}`, "absolute", mg);
    add(`${m}.cue`, `Headphone cue ch${d}`, "button", mg);
    add(`${m}.mute`, `Mute ch${d}`, "button", mg);
    add(`${m}.xfader.a`, `Crossfader assign A ch${d}`, "button", mg);
    add(`${m}.xfader.thru`, `Crossfader assign THRU ch${d}`, "button", mg);
    add(`${m}.xfader.b`, `Crossfader assign B ch${d}`, "button", mg);
    add(`${m}.xfader.cycle`, `Crossfader assign A/THRU/B cycle ch${d}`, "button", mg);
    // Phase 2C: native channel pan, resets, stepped volume.
    add(`${m}.pan`, `Pan ch${d}`, "absolute", mg);
    add(`${m}.pan.reset`, `Pan centre ch${d}`, "button", mg);
    add(`${m}.pan.left`, `Pan step left ch${d}`, "button", mg);
    add(`${m}.pan.right`, `Pan step right ch${d}`, "button", mg);
    add(`${m}.eq.reset`, `EQ reset (flat, kills off) ch${d}`, "button", mg);
    for (const b of ["high", "mid", "low"] as const) add(`${m}.eq.${b}.reset`, `EQ ${b[0].toUpperCase()}${b.slice(1)} reset ch${d}`, "button", mg);
    add(`${m}.filter.reset`, `Filter reset (open) ch${d}`, "button", mg);
    add(`${m}.volume.up`, `Channel fader step up ch${d}`, "button", mg);
    add(`${m}.volume.down`, `Channel fader step down ch${d}`, "button", mg);
    add(`workspace.focus.deck${d}`, `Focus deck ${L} (keyboard / Load to focused deck)`, "button", "Workspace");

    add(`browser.load.deck${d}`, `Load selected into deck ${L}`, "button", "Browser");
  }

  // Stem swapping between paired decks (A/B, C/D): which deck supplies each stem; blend presets.
  for (const [pair, label] of [["ab", "A/B"], ["cd", "C/D"]] as const) {
    const G = `Stem swap ${label}`;
    for (const s of STEM_NAMES) {
      for (const [src, who] of [["a", `deck ${label[0]}`], ["b", `deck ${label[2]}`], ["both", "both decks"], ["none", "neither deck"]] as const) add(`stems.swap.${pair}.${s}.${src}`, `${STEM_LABELS[s]} from ${who}`, "button", G);
    }
    for (const [id, name] of BUILT_IN_BLENDS) add(`stems.blend.${pair}.${id}`, `${name} (${label})`, "button", G);
    add(`stems.swap.${pair}.cancel`, `Cancel queued stem swaps (${label})`, "button", G);
  }
  // Four-deck workspace and controller deck layers (docs/architecture/four-deck-performance-engine.md).
  add("workspace.bottomPanel.toggle", "Expand / restore bottom panel", "button", "Workspace");
  add("workspace.deckMode.toggle", "Switch 2 DECK / 4 DECK", "button", "Workspace");
  add("workspace.deckMode.2", "2 DECK mode", "button", "Workspace");
  add("workspace.deckMode.4", "4 DECK mode", "button", "Workspace");
  add("browser.load.focused", "Load selected into the focused deck", "button", "Browser");
  for (const side of ["left", "right"] as const) {
    const S = side === "left" ? "Left" : "Right";
    const [a, b] = side === "left" ? [1, 3] : [2, 4];
    add(`controller.layer.${side}.toggle`, `${S} controller side: toggle deck ${deckLetter(a - 1)}/${deckLetter(b - 1)}`, "button", "Controller");
    add(`controller.layer.${side}.deck${a}`, `${S} controller side: deck ${deckLetter(a - 1)}`, "button", "Controller");
    add(`controller.layer.${side}.deck${b}`, `${S} controller side: deck ${deckLetter(b - 1)}`, "button", "Controller");
  }
  add("mixer.crossfader", "Crossfader", "absolute", "Mixer");
  add("mixer.crossfader.center", "Crossfader centre", "button", "Mixer");
  add("mixer.master.level", "Master level", "absolute", "Mixer");
  add("mixer.headphone.mix", "Headphone cue/master mix", "absolute", "Mixer");
  add("mixer.headphone.level", "Headphone level", "absolute", "Mixer");
  // Studio channels of the shared mixer registry (core/mixer/channels.ts).
  add("mixer.sampler.volume", "Sampler pad volume (max 100%)", "absolute", "Mixer");
  add("mixer.looper.volume", "Live Looper output level", "absolute", "Mixer");
  add("mixer.looper.mute", "Live Looper output mute", "button", "Mixer");
  add("mixer.vocal.monitor.level", "Vocal Studio monitor level", "absolute", "Mixer");
  add("mixer.vocal.monitor.off", "Vocal Studio monitoring OFF (never switches it on)", "button", "Mixer");

  add("browser.scroll", "Browse scroll", "relative", "Browser");
  add("browser.select", "Browse select/enter", "button", "Browser", false);
  add("browser.back", "Browse back", "button", "Browser", false);
  add("browser.playlist.scroll", "Browse playlists", "relative", "Browser", false);
  add("browser.preview", "Preview selected", "button", "Browser", false);

  for (let u = 1; u <= 2; u++) {
    const G = `FX ${u}`;
    for (let k = 1; k <= 3; k++) {
      add(`fx.unit${u}.button${k}`, `FX${u} button ${k} (slot ${k} on/off)`, "button", G);
      add(`fx.unit${u}.slot${k}.toggle`, `FX${u} slot ${k} on/off`, "button", G);
      add(`fx.unit${u}.slot${k}.next`, `FX${u} slot ${k} next effect`, "button", G);
      add(`fx.unit${u}.slot${k}.prev`, `FX${u} slot ${k} previous effect`, "button", G);
      add(`fx.unit${u}.slot${k}.param`, `FX${u} slot ${k} parameter`, "absolute", G);
    }
    add(`fx.unit${u}.knob`, `FX${u} level (dry/wet)`, "absolute", G);
    add(`fx.unit${u}.knob.shift`, `FX${u} parameter (all slots)`, "absolute", G);
    add(`fx.unit${u}.chain.next`, `FX${u} slot 1 next effect`, "button", G);
    add(`fx.unit${u}.chain.prev`, `FX${u} slot 1 previous effect`, "button", G);
    add(`fx.unit${u}.on`, `FX${u} on/off (all slots)`, "button", G);
    add(`fx.unit${u}.mix`, `FX${u} level (dry/wet)`, "absolute", G);
    add(`fx.unit${u}.param`, `FX${u} parameter (all slots)`, "absolute", G);
    add(`fx.unit${u}.beats.next`, `FX${u} longer beat`, "button", G);
    add(`fx.unit${u}.beats.prev`, `FX${u} shorter beat`, "button", G);
    for (let d = 1; d <= deckCount; d++) add(`fx.unit${u}.assign.deck${d}`, `FX${u} assign deck ${deckLetter(d - 1)}`, "button", G);
    add(`fx.unit${u}.target.next`, `FX${u} target (deck / single stem)`, "button", G);
    add(`fx.unit${u}.reset`, `FX${u} reset (all off, level and parameters to default)`, "button", G);
  }
  // Sampler pads 1-16 (Production Studio → Sampler), playable from the DJ screen and controllers.
  for (let s = 1; s <= 16; s++) {
    add(`sampler${s}.play`, `Sampler pad ${s} play (current bank)`, "button", "Sampler");
    add(`sampler${s}.stop`, `Sampler pad ${s} stop`, "button", "Sampler");
    add(`sampler${s}.load`, `Sampler pad ${s} load (Sampler editor sample)`, "button", "Sampler");
    add(`sampler${s}.eject`, `Sampler pad ${s} eject`, "button", "Sampler");
  }
  // Fixed Sampler slots 1-64 (A1-D16), independent of the current bank — for 64-pad controllers (Launchpad).
  for (let n = 1; n <= 64; n++) {
    const slot = `${"ABCD"[Math.floor((n - 1) / 16)]}${((n - 1) % 16) + 1}`;
    add(`sampler.pad${n}.play`, `Sampler slot ${slot} play`, "button", "Sampler slots");
    add(`sampler.pad${n}.stop`, `Sampler slot ${slot} stop`, "button", "Sampler slots");
  }
  add("sampler.stopall", "Sampler stop all pads", "button", "Sampler");
  for (const bank of ["a", "b", "c", "d"]) add(`sampler.bank.${bank}`, `Sampler pad bank ${bank.toUpperCase()}`, "button", "Sampler");
  add("sampler.bank.next", "Sampler next pad bank", "button", "Sampler");
  add("sampler.bank.prev", "Sampler previous pad bank", "button", "Sampler");
  add("sampler.volume", "Sampler pad volume", "absolute", "Sampler");
  // Lighting (stable ids so a DDJ-SB / MIDI controller can be mapped to them)
  add("lighting.blackout", "Lighting blackout (toggle)", "button", "Lighting");
  add("lighting.master", "Lighting master brightness", "absolute", "Lighting");
  add("lighting.desk.clear", "Lighting desk clear", "button", "Lighting");
  add("training.tap", "Training: tap a phrase start", "button", "Training");
  add("lighting.sound.enable", "Sound-to-light on/off", "button", "Lighting");
  add("lighting.sound.beatFlash", "Sound-to-light beat flash on/off", "button", "Lighting");
  add("lighting.sound.downbeatAccent", "Sound-to-light downbeat accent on/off", "button", "Lighting");
  add("lighting.sound.brightness", "Sound-to-light brightness", "absolute", "Lighting");
  add("lighting.sound.sensitivity", "Sound-to-light sensitivity", "absolute", "Lighting");
  add("lighting.sound.speed", "Sound-to-light speed / response", "absolute", "Lighting");
  add("lighting.sound.movement", "Moving heads follow the music on/off", "button", "Lighting");
  add("lighting.strobe", "Strobe (hold; or press on/off with latch)", "button", "Lighting");
  add("lighting.strobe.toggle", "Strobe on/off", "button", "Lighting");
  add("lighting.sound.movement.size", "Moving heads: movement size", "absolute", "Lighting");
  add("recording.toggle", "Record", "button", "Recording", false);
  add("modifier.shift", "Shift (mapping modifier)", "button", "Controller");
  return out;
}

let cachedCatalog: Map<string, ActionMeta> | null = null;
export function actionCatalog(): Map<string, ActionMeta> {
  if (!cachedCatalog) cachedCatalog = new Map(buildActionCatalog().map((a) => [a.id, a]));
  return cachedCatalog;
}
