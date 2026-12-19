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

import { SHOW_ACTION_SLOTS } from "../lighting/show/types";
import { AUDIO_SOURCES, AUDIO_SOURCE_LABELS, BAND_IDS, BAND_LABELS, DIRECTOR_MODES, SECTION_LABELS, SECTION_NAMES, STEM_IDS, STEM_LABEL } from "../lighting/intelligence/types";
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
/** Semitone steps of the per-deck live pitch shift actions (deckN.pitchshift.up.N / .down.N, hold). */
export const PITCH_SHIFT_STEPS = [2, 5, 7, 12] as const;
/** Live playhead motions (deckN.motion.<kind>, hold): reverse, vinyl brake, slow tape-stop, one-shot backspin, automatic scratch. */
export const MOTION_KINDS = ["reverse", "brake", "tape", "spin", "scratch"] as const;
export type MotionKind = (typeof MOTION_KINDS)[number];
export const DECK_FX_TYPES = ["echo", "delay", "reverb", "flanger", "phaser", "filter", "bitcrusher", "distortion", "gate", "roll", "robot"] as const;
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
export const FX_LABELS: Record<(typeof DECK_FX_TYPES)[number], string> = { echo: "Echo", delay: "Delay", reverb: "Reverb", flanger: "Flanger", phaser: "Phaser", filter: "Filter", bitcrusher: "Bitcrusher", distortion: "Distortion", gate: "Gate", roll: "Roll", robot: "Robot" };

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
    for (const n of PITCH_SHIFT_STEPS) {
      add(`${p}.pitchshift.up.${n}`, `Pitch shift +${n} semitones on deck ${L} (hold)`, "button", g);
      add(`${p}.pitchshift.down.${n}`, `Pitch shift −${n} semitones on deck ${L} (hold)`, "button", g);
    }
    add(`${p}.pitchshift.reset`, `Pitch shift off on deck ${L}`, "button", g);
    for (const k of MOTION_KINDS) add(`${p}.motion.${k}`, `${k[0].toUpperCase()}${k.slice(1)} on deck ${L} (hold)`, "button", g);
    add(`${p}.motion.off`, `Motion effect off on deck ${L} (lands where the track would be)`, "button", g);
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

  add("performance.noise", "Performance noise riser level (master bus)", "absolute", "Performance");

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
  for (const control of ["record", "overdub", "play", "stop", "mute", "solo", "undo", "redo", "clear"] as const)
    add(`looper.${control}`, `Live Looper: ${control}`, "button", "Live Looper");
  for (let track = 1; track <= 8; track++) add(`looper.track.${track}.select`, `Live Looper: select track ${track}`, "button", "Live Looper");
  add("looper.track.next", "Live Looper: next track", "button", "Live Looper");
  add("looper.playAll", "Live Looper: play all", "button", "Live Looper");
  add("looper.stopAll", "Live Looper: stop all", "button", "Live Looper");
  add("transition.saved.next", "Transition Lab: select next saved transition", "button", "Transitions");
  add("transition.saved.previous", "Transition Lab: select previous saved transition", "button", "Transitions");
  for (let cell = 0; cell < 64; cell++) add(`pixel.cell.${cell}`, `Pixel canvas: cell ${cell + 1}`, "button", "Pixel Lighting");
  for (const control of ["clear", "undo", "redo", "save", "exit", "stop"] as const) add(`pixel.${control}`, `Pixel display: ${control}`, "button", "Pixel Lighting");
  for (const preset of ["spectrum", "vu", "beat", "energy"] as const) add(`pixel.preset.${preset}`, `Pixel display: ${preset}`, "button", "Pixel Lighting");
  for (const control of ["play", "pause", "stop", "new", "frame.add", "frame.duplicate", "frame.delete"] as const) add(`pixel.animation.${control}`, `Pixel animation: ${control}`, "button", "Pixel Lighting");
  for (const view of ["perspective", "top", "front", "side"] as const) add(`stage.view.${view}`, `Virtual Stage: ${view} view`, "button", "Virtual Stage");
  for (const mode of ["design", "preview", "rehearsal", "live", "replay"] as const) add(`stage.mode.${mode}`, `Virtual Stage: ${mode} mode`, "button", "Virtual Stage");
  for (const control of ["record", "pause", "resume", "stop"] as const) add(`mixrec.${control}`, `Mix recording: ${control}`, "button", "Recording");
  for (const control of ["replay", "pause", "stop"] as const) add(`performance.${control}`, `Performance replay: ${control}`, "button", "Recording");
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
  add("lighting.reset", "Reset all lighting (stop every lighting source)", "button", "Lighting");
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
  // Lighting performance (Phase L1, src/lighting/performance/LightingPerformance.ts).
  const LP = "Lighting performance";
  add("lighting.blackout.on", "Lighting blackout ON (stays on until released)", "button", LP);
  add("lighting.blackout.off", "Lighting blackout release", "button", LP);
  add("lighting.output.arm", "Lighting output ARM (start transmitting DMX)", "button", LP);
  add("lighting.output.disarm", "Lighting output DISARM (stop transmitting)", "button", LP);
  add("lighting.freeze", "Lighting freeze (hold the current look) on/off", "button", LP);
  add("lighting.master.up", "Lighting master +5%", "button", LP);
  add("lighting.master.down", "Lighting master −5%", "button", LP);
  add("lighting.manual", "Lighting manual override on/off (take fixtures from sound-to-light)", "button", LP);
  add("lighting.release", "Lighting release selection (back to desk / sound)", "button", LP);
  add("lighting.release.all", "Lighting release everything", "button", LP);
  add("lighting.preview", "Lighting preview on/off (changes don't reach the fixtures)", "button", LP);
  add("lighting.preview.apply", "Lighting preview: make the previewed look live", "button", LP);
  add("lighting.select.all", "Lighting select all fixtures", "button", LP);
  add("lighting.select.clear", "Lighting clear selection", "button", LP);
  add("lighting.group.bank.next", "Lighting next fixture-group bank", "button", LP);
  add("lighting.group.bank.prev", "Lighting previous fixture-group bank", "button", LP);
  for (let n = 1; n <= LIGHTING_GROUP_ACTION_SLOTS; n++) {
    add(`lighting.group${n}.select`, `Lighting select group pad ${n}`, "button", LP);
    add(`lighting.group${n}.toggle`, `Lighting add/remove group pad ${n}`, "button", LP);
    add(`lighting.group${n}.mute`, `Lighting group pad ${n} dark on/off`, "button", LP);
    add(`lighting.group${n}.dimmer`, `Lighting group pad ${n} level`, "absolute", LP);
  }
  add("lighting.dimmer", "Lighting level of the selection", "absolute", LP);
  add("lighting.dimmer.up", "Lighting level of the selection +5%", "button", LP);
  add("lighting.dimmer.down", "Lighting level of the selection −5%", "button", LP);
  for (const comp of ["red", "green", "blue"] as const) add(`lighting.rgb.${comp}`, `Lighting ${comp} of the selection`, "absolute", LP);
  for (const [id, name] of LIGHTING_COLOUR_IDS) add(`lighting.colour.${id}`, `Lighting colour ${name}`, "button", LP);
  for (const [id, name] of LIGHTING_PALETTE_IDS) add(`lighting.palette.${id}`, `Lighting palette ${name}`, "button", LP);
  for (let n = 1; n <= LIGHTING_SCENE_ACTION_SLOTS; n++) add(`lighting.scene${n}`, `Lighting scene pad ${n}`, "button", LP);
  add("lighting.scene.next", "Lighting next scene", "button", LP);
  add("lighting.scene.prev", "Lighting previous scene", "button", LP);
  add("lighting.scene.restore", "Lighting restore the previous look", "button", LP);
  // Phase L2: fixtures by stable pad slot, advanced parameters, effects, presets, moving heads.
  for (let n = 1; n <= LIGHTING_FIXTURE_ACTION_SLOTS; n++) {
    add(`lighting.fixture${n}.select`, `Lighting select fixture pad ${n}`, "button", LP);
    add(`lighting.fixture${n}.dimmer`, `Lighting fixture pad ${n} level`, "absolute", LP);
  }
  for (const [id, name] of LIGHTING_PARAM_IDS) add(`lighting.param.${id}`, `Lighting ${name} of the selection`, "absolute", LP);
  const FX = "Lighting effects";
  for (const [id, name] of LIGHTING_EFFECT_IDS) add(`lighting.fx.${id}`, `Lighting effect: ${name} on/off (selection)`, "button", FX);
  add("lighting.fx.stop", "Lighting effects: stop on the selection", "button", FX);
  add("lighting.fx.stop.all", "Lighting effects: stop all", "button", FX);
  add("lighting.fx.direction", "Lighting effect: reverse direction", "button", FX);
  for (const [id, name] of LIGHTING_FX_SETTING_IDS) add(`lighting.fx.set.${id}`, `Lighting effect ${name}`, "absolute", FX);
  for (let n = 1; n <= LIGHTING_PRESET_ACTION_SLOTS; n++) add(`lighting.fxpreset${n}`, `Lighting effect preset pad ${n}`, "button", FX);
  const MH = "Lighting moving heads";
  add("lighting.move.centre", "Moving heads: centre (calibrated heads only)", "button", MH);
  add("lighting.move.park", "Moving heads: park position", "button", MH);
  add("lighting.move.stop", "Moving heads: stop movement effects (hold position)", "button", MH);
  for (let n = 1; n <= LIGHTING_PRESET_ACTION_SLOTS; n++) add(`lighting.position${n}`, `Moving heads: position preset pad ${n}`, "button", MH);
  // Phase L3: music-reactive lighting and the rule-based Lighting Director (src/lighting/intelligence).
  const RX = "Lighting reactive";
  add("lighting.reactive.toggle", "Reactive lighting mappings on/off", "button", RX);
  add("lighting.reactive.enable", "Reactive lighting mappings on", "button", RX);
  add("lighting.reactive.disable", "Reactive lighting mappings off", "button", RX);
  add("lighting.reactive.add", "Reactive: add the selected band → parameter on the selection", "button", RX);
  add("lighting.reactive.mapping.next", "Reactive: focus the next mapping", "button", RX);
  add("lighting.reactive.mapping.prev", "Reactive: focus the previous mapping", "button", RX);
  add("lighting.reactive.mapping.toggle", "Reactive: focused mapping on/off", "button", RX);
  add("lighting.reactive.stems.prepare", "Reactive: prepare stems for the master deck", "button", RX);
  for (const s of AUDIO_SOURCES) add(`lighting.reactive.source.${s}`, `Reactive audio source: ${AUDIO_SOURCE_LABELS[s]}`, "button", RX);
  for (const b of BAND_IDS) add(`lighting.reactive.band.${b}`, `Reactive: select band ${BAND_LABELS[b]}`, "button", RX);
  for (const s of STEM_IDS) add(`lighting.reactive.stem.${s}`, `Reactive: ${STEM_LABEL[s]} → all fixtures on/off`, "button", RX);
  for (const [k, name] of REACTIVE_SETTING_IDS) add(`lighting.reactive.set.${k}`, `Reactive: ${name}`, "absolute", RX);
  for (let n = 1; n <= REACTIVE_PRESET_ACTION_SLOTS; n++) add(`lighting.reactive.preset${n}`, `Reactive: add mapping preset ${n} to the selection`, "button", RX);
  const LD = "Lighting Director";
  for (const m of DIRECTOR_MODES) add(`lighting.director.mode.${m}`, `Lighting Director mode: ${m[0].toUpperCase()}${m.slice(1)}`, "button", LD);
  for (let n = 1; n <= DIRECTOR_STYLE_ACTION_SLOTS; n++) add(`lighting.director.style${n}`, `Lighting Director style ${n}`, "button", LD);
  add("lighting.director.accept", "Lighting Director: accept the suggestion", "button", LD);
  add("lighting.director.reject", "Lighting Director: reject the suggestion", "button", LD);
  add("lighting.director.next", "Lighting Director: next suggested look", "button", LD);
  add("lighting.director.hold", "Lighting Director: hold the current look on/off", "button", LD);
  add("lighting.director.release", "Lighting Director: release automation", "button", LD);
  add("lighting.director.energy", "Lighting Director energy target (calm … hot)", "absolute", LD);
  const LS = "Lighting structure";
  for (const l of SECTION_LABELS) {
    if (l === "unknown") continue;
    add(`lighting.structure.section.${l}`, `Musical section: select ${SECTION_NAMES[l]}`, "button", LS);
    add(`lighting.structure.apply.${l}`, `Musical section: apply the ${SECTION_NAMES[l]} look`, "button", LS);
  }
  add("lighting.structure.confirm", "Musical section: correct the section at the playhead (saved with the track)", "button", LS);
  add("lighting.override.release", "Lighting overrides: release the selection (automation resumes)", "button", LP);
  add("lighting.override.release.all", "Lighting overrides: release all", "button", LP);
  add("lighting.override.hold", "Lighting overrides: hold the selection manually", "button", LP);
  // Phase L4D: Lighting Show Studio (src/lighting/show) — the lighting show transport never starts, stops or seeks a deck.
  const SH = "Lighting shows";
  add("lighting.show.play", "Lighting show: play / pause", "button", SH);
  add("lighting.show.stop", "Lighting show: stop (its looks are released)", "button", SH);
  add("lighting.show.restart", "Lighting show: restart from the top", "button", SH);
  add("lighting.show.section.next", "Lighting show: next section (queued to the bar)", "button", SH);
  add("lighting.show.section.prev", "Lighting show: previous section (queued to the bar)", "button", SH);
  add("lighting.show.loop", "Lighting show: loop the current section on/off", "button", SH);
  add("lighting.show.preview", "Lighting show: preview ↔ live target", "button", SH);
  add("lighting.show.golive", "Lighting show: go live (from preview)", "button", SH);
  for (let n = 1; n <= SHOW_ACTION_SLOTS; n++) add(`lighting.show${n}`, `Lighting show ${n}: load (library order)`, "button", SH);
  const PT = "Lighting patterns";
  for (let n = 1; n <= SHOW_ACTION_SLOTS; n++) add(`lighting.pattern${n}`, `Lighting pattern pad ${n}: launch / stop`, "button", PT);
  add("lighting.pattern.stop.all", "Lighting patterns: stop all", "button", PT);
  add("lighting.pattern.intensity", "Lighting patterns and clips: live intensity", "absolute", PT);
  add("lighting.sequencer.page.next", "Step sequencer: next page", "button", PT);
  add("lighting.sequencer.page.prev", "Step sequencer: previous page", "button", PT);
  add("lighting.sequencer.play", "Step sequencer: launch / stop the focused pattern", "button", PT);
  add("lighting.sequencer.undo", "Show Studio: undo", "button", PT);
  add("lighting.sequencer.redo", "Show Studio: redo", "button", PT);
  const CL = "Lighting clips";
  for (let n = 1; n <= 8; n++) add(`lighting.clip.row${n}`, `Lighting clip launcher: launch row ${n}`, "button", CL);
  add("lighting.clip.stop.all", "Lighting clip launcher: stop all clips", "button", CL);
  add("lighting.clip.rows.up", "Lighting clip launcher: rows up", "button", CL);
  add("lighting.clip.rows.down", "Lighting clip launcher: rows down", "button", CL);
  add("lighting.clip.tracks.left", "Lighting clip launcher: tracks left", "button", CL);
  add("lighting.clip.tracks.right", "Lighting clip launcher: tracks right", "button", CL);
  add("lighting.clip.rehearse", "Lighting clip launcher: rehearse in preview ↔ live", "button", CL);
  add("lighting.automation.page.next", "Lighting automation: next page", "button", CL);
  add("lighting.automation.page.prev", "Lighting automation: previous page", "button", CL);
  add("lighting.automation.clear", "Lighting automation: clear the focused lane (press twice)", "button", CL);
  const LR = "Lighting recorder";
  add("lighting.recording.arm", "Lighting recorder: arm (starts with the show)", "button", LR);
  add("lighting.recording.capture", "Lighting recorder: live capture (new show) / stop", "button", LR);
  add("lighting.recording.overdub", "Lighting recorder: overdub into the loaded show / stop", "button", LR);
  add("lighting.recording.replace", "Lighting recorder: replace the loop region (press twice) / stop", "button", LR);
  add("lighting.recording.automation", "Lighting recorder: record automation on armed tracks / stop", "button", LR);
  add("lighting.recording.stop", "Lighting recorder: stop", "button", LR);
  add("lighting.recording.recent", "Lighting recorder: capture the last minute", "button", LR);
  add("lighting.recording.marker", "Lighting recorder: insert a marker", "button", LR);
  add("lighting.recording.save", "Lighting recorder: save the take", "button", LR);
  add("lighting.recording.discard", "Lighting recorder: discard the take (press twice)", "button", LR);
  add("recording.toggle", "Record", "button", "Recording", false);
  add("modifier.shift", "Shift (mapping modifier)", "button", "Controller");
  return out;
}

/** Phase L3 catalogue slots: mapping presets (built-ins first, then yours) and Director styles. */
export const REACTIVE_PRESET_ACTION_SLOTS = 16;
export const DIRECTOR_STYLE_ACTION_SLOTS = 16;
export const REACTIVE_SETTING_IDS: readonly [string, string][] = [
  ["sensitivity", "focused mapping sensitivity"],
  ["depth", "focused mapping intensity"],
  ["attackMs", "focused mapping attack"],
  ["releaseMs", "focused mapping release"],
  ["smoothing", "focused mapping smoothing"],
  ["threshold", "focused mapping threshold"],
  ["master", "reactive master amount"],
];

/** Lighting catalogue slots (group pads / scene pads addressable from any controller). */
export const LIGHTING_GROUP_ACTION_SLOTS = 64;
export const LIGHTING_SCENE_ACTION_SLOTS = 128;
/** Phase L2: fixtures (stable pad slots), effect presets and position presets addressable from any controller. */
export const LIGHTING_FIXTURE_ACTION_SLOTS = 128;
export const LIGHTING_PRESET_ACTION_SLOTS = 64;
/** Continuous parameters with a catalogue action (kept in step with lighting/performance/parameters.ts by a test). */
export const LIGHTING_PARAM_IDS: readonly [string, string][] = [
  ["white", "white"], ["amber", "amber"], ["uv", "UV"], ["colorTemp", "colour temperature"], ["pan", "pan (calibrated heads)"], ["tilt", "tilt (calibrated heads)"],
  ["movementSpeed", "movement speed channel"], ["zoom", "zoom"], ["focus", "focus"], ["iris", "iris"], ["frost", "frost"],
];
/** Effect ids (kept in step with lighting/performance/effects.ts by a test). */
export const LIGHTING_EFFECT_IDS: readonly [string, string][] = [
  ["static", "Static colour"], ["colourFade", "Colour fade"], ["colourCycle", "Colour cycle"], ["rainbow", "Rainbow"], ["alternate", "Alternating colours"], ["gradient", "Colour gradient"], ["paletteChase", "Palette chase"],
  ["pulse", "Smooth pulse"], ["sine", "Sine wave"], ["chase", "Sequential chase"], ["centreOut", "Centre-out"], ["outsideIn", "Outside-in"], ["bounce", "Bounce"], ["scanner", "Scanner"], ["sparkle", "Smooth sparkle"], ["randomLevel", "Random intensity"],
  ["colourWave", "Colour wave"], ["buildUp", "Build-up"], ["fadeOut", "Fade-out"], ["dropAccent", "Drop accent"], ["mirrorChase", "Mirrored colour chase"], ["altGroups", "Alternating fixture halves"],
  ["circle", "Circle"], ["ellipse", "Ellipse"], ["figure8", "Figure eight"], ["sweepH", "Horizontal sweep"], ["sweepV", "Vertical sweep"], ["sweepDiag", "Diagonal sweep"], ["rectangle", "Rectangle"], ["diamond", "Diamond"],
  ["fan", "Fan"], ["mirror", "Mirror (pairs)"], ["follow", "Follow"], ["randomMove", "Bounded random"],
];
/** Settings of the focused effect (FX Mixer) with a catalogue action. */
export const LIGHTING_FX_SETTING_IDS: readonly [string, string][] = [
  ["speed", "speed"], ["intensity", "intensity"], ["spread", "spread"], ["phase", "phase"], ["min", "minimum"], ["max", "maximum"], ["fadeIn", "fade-in"], ["fadeOut", "fade-out"], ["size", "movement size"],
];
/** Built-in lighting colour and palette ids for catalogue actions (kept in step with lighting/performance/colours.ts by a test). */
export const LIGHTING_COLOUR_IDS: readonly [string, string][] = [
  ["red", "Red"], ["orange", "Orange"], ["amber", "Amber"], ["yellow", "Yellow"], ["lime", "Lime"], ["green", "Green"], ["mint", "Mint"], ["cyan", "Cyan"],
  ["turquoise", "Turquoise"], ["sky", "Sky blue"], ["blue", "Blue"], ["indigo", "Indigo"], ["violet", "Violet"], ["purple", "Purple"], ["magenta", "Magenta"], ["pink", "Pink"],
  ["warm-white", "Warm white"], ["neutral-white", "Neutral white"], ["cool-white", "Cool white"], ["white", "White"], ["rose", "Rose"], ["coral", "Coral"], ["gold", "Gold"], ["chartreuse", "Chartreuse"],
  ["emerald", "Emerald"], ["teal", "Teal"], ["azure", "Azure"], ["lavender", "Lavender"], ["deep-red", "Deep red"], ["deep-blue", "Deep blue"], ["uv-purple", "UV purple (RGB)"], ["off", "Off (black)"],
];
export const LIGHTING_PALETTE_IDS: readonly [string, string][] = [
  ["warm", "Warm"], ["cool", "Cool"], ["pastel", "Pastel"], ["neon", "Neon"], ["sunset", "Sunset"], ["ocean", "Ocean"], ["fire", "Fire"], ["ice", "Ice"],
  ["tropical", "Tropical"], ["underground", "Underground"], ["festival", "Festival"], ["warm-ambient", "Warm Ambient"], ["cool-ambient", "Cool Ambient"], ["monochrome", "Monochrome"],
];

let cachedCatalog: Map<string, ActionMeta> | null = null;
export function actionCatalog(): Map<string, ActionMeta> {
  if (!cachedCatalog) cachedCatalog = new Map(buildActionCatalog().map((a) => [a.id, a]));
  return cachedCatalog;
}
