/**
 * Written guides for every factory Launchpad profile (Help → "Launchpad profile guides").
 *
 * Layouts, row captions and descriptions are read from the real profiles at run time, so the pad maps stay right if a
 * layout changes; this file holds the human explanation: what the profile is for, how to use it, and tips. A profile
 * without an entry still gets its pad map and the full reference text from the profile itself.
 */
import { PROFILE_IDS } from "../../controllers/launchpad/profiles";

export interface ProfileGuide {
  /** One or two sentences: what this profile is for. */
  summary: string;
  /** Step-by-step "how to use it". */
  use: string[];
  tips?: string[];
  /** What must be set up first (a track playing, stems prepared, fixtures patched…). */
  needs?: string;
  /** Another help article worth reading next. */
  see?: { id: string; label: string };
}

const lighting = { id: "launchpad-lighting", label: "Lighting on the Launchpad" } as const;
const LIGHTING_NEEDS = "Lighting set up (Lighting tab): fixtures patched and an output chosen. Nothing here arms the output — that stays a deliberate step in the Lighting tab.";

export const PROFILE_GUIDES: Record<string, ProfileGuide> = {
  // ───────────────────────── DJ ─────────────────────────
  [PROFILE_IDS.dj]: {
    summary: "The everyday DJ page: hot cues, loops, beat jumps and effects for two decks at once. Bank 2 does the same for decks C and D.",
    use: [
      "Rows 1–2 are hot cues 1–8 for decks A and B (in the deck colours). Press an empty pad to set a cue where the track is now; press a lit pad to jump to it. Mixer + pad deletes a cue.",
      "Rows 3–4 are loop lengths from ⅛ to 16 beats. Press one to loop that many beats (it lights green); press it again to leave the loop.",
      "Rows 5–6 are beat jumps (−16 … +16 beats) that keep the track on the beat.",
      "Rows 7–8 are effects: hold a pad for the effect, let go to stop it; Mixer + pad latches it on. The white pad switches every effect on that deck off.",
      "The side buttons are play, cue, sync and loop exit for each deck.",
    ],
    tips: ["Decks C and D appear on bank 2 (use the bank buttons ◀ ▶) and need 4 DECK mode."],
  },
  [PROFILE_IDS.fourDeck]: {
    summary: "All four decks on one page: hot cues and loop lengths for decks A–D, with play and sync on the side buttons.",
    use: [
      "Each deck gets a block of two rows: hot cues on top, loop lengths below.",
      "Side buttons: play and sync per deck. Mixer + play = cue, Mixer + sync = SLIP.",
      "Mixer + a loop pad holds a beat roll of the same length instead of a normal loop.",
    ],
    needs: "4 DECK mode (decks C and D are hidden in 2 DECK mode).",
  },
  [PROFILE_IDS.beatRoll]: {
    summary: "Stutter the beat on any of the four decks while the track carries on underneath.",
    use: [
      "Hold a roll pad (⅛ … 16 beats) — the deck repeats that slice. Let go and the track lands where it would have been.",
      "The row under each roll row is beat jumps for that deck.",
      "Side buttons: SLIP on/off and EXIT (ends a roll, slip or loop) for each deck.",
      "Mixer + a roll pad makes a normal loop instead.",
    ],
    tips: ["Rolls need a BPM — an amber pad means the beat grid is estimated; fix it in the beat grid editor."],
  },
  // ───────────────────────── Sampler ─────────────────────────
  [PROFILE_IDS.sampler]: {
    summary: "All 64 Sampler slots (banks A–D, two rows per bank) under your fingers.",
    use: [
      "Press a pad to play the slot loaded in it (labels A1–D16 match the Sampler in Production Studio). Gate pads play while held.",
      "Mixer + pad stops that slot. The bottom side button stops everything.",
      "Row captions suggest what to put where: drum hits, bass, vocal chops, effects, loops, risers.",
    ],
    needs: "Samples loaded into Sampler slots (Production Studio → Sampler).",
  },
  // ───────────────────────── Stems ─────────────────────────
  [PROFILE_IDS.stems]: {
    summary: "Mute, solo and hold-to-isolate each stem (vocals, drums, bass, instruments) on decks A–D.",
    use: [
      "Each deck has two rows. Row 1: mute V D B I, then solo. Row 2: hold to hear only that stem; let go and the mix returns — and a restore pad.",
      "Mute and solo follow the deck's quantise setting: an amber flashing pad is queued for the next beat or bar; press again to cancel.",
      "Mixer + a pad prepares that deck's stems if they haven't been separated yet.",
      "Side buttons: restore all stems and cancel anything queued, per deck.",
    ],
    needs: "Stems separated for the playing tracks (a pulsing pad means separation is in progress).",
  },
  [PROFILE_IDS.stemSwap]: {
    summary: "Swap stems between two decks — for instance one track's vocals over another's drums — in the same audio block on the boundary.",
    use: [
      "Pads 1–4 in each row choose which deck supplies a stem: first deck, second deck, both, or neither.",
      "Pads 5–8 are blend presets, preparation and the pair's swap quantise.",
      "Rows 1–4 are decks A/B, rows 5–8 are C/D. Side buttons turn STEMS and SYNC on or off per deck.",
    ],
    needs: "Stems prepared on both decks of the pair.",
  },
  [PROFILE_IDS.stemMixer]: {
    summary: "Eight faders for stem levels: the four stems of one deck, then the four stems of the other.",
    use: [
      "Each column is a fader: top pad = full level, bottom = silent, in perceptual dB steps — never above full.",
      "Mixer + a pad mutes that stem. A side button puts that stem back to full; Mixer + side restores every stem on the deck.",
      "Bank 2 (▼ / bank buttons) is decks C and D.",
    ],
    needs: "Stems prepared on the decks.",
  },
  [PROFILE_IDS.stemFx]: {
    summary: "Send echo, reverb or delay to a single stem — for example, echo on just the vocals.",
    use: [
      "Each deck has two rows: echo and reverb per stem, then delay and hold-isolate.",
      "Hold a pad for the effect; Mixer + pad latches it.",
      "One stem per FX unit at a time (FX 1 serves decks A/C, FX 2 serves B/D).",
      "Side buttons: FX off and restore stems, per deck.",
    ],
    needs: "Stems prepared. Filter, gate, roll, flanger and crush can't target one stem yet — use Live Performance FX for deck-wide versions.",
  },
  // ───────────────────────── Mixer ─────────────────────────
  [PROFILE_IDS.channelMixer]: {
    summary: "Eight channel faders on the pads: decks A–D, Sampler, Live Looper, Vocal monitor and Master.",
    use: [
      "Top pad = full level (unity — never above), bottom = silent. Mixer + a pad moves in 1 dB steps.",
      "The side button for a column mutes that channel (press again to un-mute); Mixer + side = headphone cue (PFL).",
      "Bank 2 holds the loop tracks.",
    ],
  },
  [PROFILE_IDS.eqMixer]: {
    summary: "One EQ band at a time for decks A–D: high, mid or low on the three banks.",
    use: [
      "The two middle pads are exactly flat. Up goes to +6 dB, down to a full cut.",
      "Mixer + pad = fine step (and takes the band over from Auto EQ during an Auto DJ transition). Mixer + the bottom pad = kill.",
      "Hold a middle pad to put every band flat.",
    ],
  },
  [PROFILE_IDS.filterPan]: {
    summary: "The channel colour filter and stereo pan for decks A–D.",
    use: [
      "Filter page: up = high-pass, down = low-pass, the two middle pads = open (exact).",
      "Pan page: up = right, down = left, middle pads = exact centre.",
      "Mixer + a pad = fine step. Columns 5–8 give reset, step up and step down per deck.",
      "Side 1 and 2 switch between the Filter and Pan pages.",
    ],
  },
  [PROFILE_IDS.fxMixer]: {
    summary: "The two FX units: levels, parameters, slot on/off, routing and effect choice.",
    use: [
      "Page 1: faders for FX 1 level and its three slot parameters (columns 1–4), and the same for FX 2 (columns 5–8). Mixer + pad = fine step.",
      "Page 2: slot on/off, next/previous effect, target (whole deck or one stem), beat length, reset, and which decks feed each unit.",
      "Use ◀ ▶ bank buttons to switch pages.",
    ],
    tips: ["Auto DJ's Echo Out borrows an FX unit; FX Mixer pads are refused until it finishes."],
  },
  [PROFILE_IDS.liveFx]: {
    summary: "Your performance effects instrument: pitch, rolls, live effects, filters, build-ups, playback tricks, stem effects and eight editable combinations — aimed at whichever deck is audible.",
    use: [
      "Pick the target on bank 2 (use the bank buttons): Live (the audible deck — the playing deck with the loudest fader), Master (every playing deck) or one deck. Also pick Hold or Latch there. Hold is the default, so nothing is left running by accident.",
      "Row 1 pitch: −12 … +12 semitones without changing tempo. Hold Mixer + a pad to shift the vocals only (you hear just the vocal stem, shifted).",
      "Row 2 beat rolls: 1/32 … 4 beats. Move between pads for faster rolls; let go and the track lands where it would have been.",
      "Row 3 effects: Echo, Reverb, Flanger, Phaser, Delay, Crush, Gate, Robot.",
      "Row 4 filters: LP 75/50/25/10 then HP 25/50/75/90 — slide across to sweep; letting go opens the filter.",
      "Row 5 build-ups: Rise, Sweep, Noise, Spiral, Roll Up, Echo Up, Build, and Drop. They run over the length you set in the Live FX tab (4–32 beats). Drop or Cancel ends them and puts everything back.",
      "Row 6 playback: Reverse, Brake, Spin (backspin), Scratch, Tape stop, Stutter, Freeze, Glitch. All land where the track would have been.",
      "Row 7 stems: Vocal / Drums / Bass / Other isolate, V Echo, V Pitch, D Roll, B Cut.",
      "Row 8 combinations: The Drop, Alien Invasion, Monster Voice, Underwater, Festival Build, Time Warp, Vocal Dream, Goodbye. Edit them in Tools → Launchpad → Live FX.",
      "Side buttons: Pitch 0, Roll off, FX off, Filter 0, Cancel build-up, Release, Stems 0 and Panic (clears everything).",
    ],
    needs: "A playing deck. Stem pads need separated stems; rolls need a BPM.",
    tips: [
      "Tools → Launchpad → Live FX has the same target and mode controls, Test buttons, Reset FX and the combination editor.",
      "Pads that can't run right now are dim; press one and the Input monitor says why (nothing playing, no BPM, stems not ready, or Auto DJ is mid-transition).",
      "V Pitch and D Roll isolate the vocals or drums first — shifting or rolling one stem inside a full mix isn't possible with the current stem engine.",
    ],
  },
  [PROFILE_IDS.performanceMixer]: {
    summary: "A compact four-deck mixer: every deck gets two columns of transport, EQ kills, filter, pan, volume and effects.",
    use: [
      "Columns are A, B, C, D left to right (two per deck: a left and a right).",
      "Rows: high kill | play · mid kill | sync · low kill | CUE (PFL) · EQ reset | mute · filter low-pass | high-pass · pan left | right · volume down | up · echo | effects off.",
      "Mixer + a pad gives the secondary action (cue, open filter, centre pan, 1 dB volume step).",
    ],
  },
  [PROFILE_IDS.meterBridge]: {
    summary: "Level meters for every channel on the pads, in dBFS.",
    use: [
      "Decks A–D (after the fader), Sampler, Live Looper, Vocal and Master (before the clip guard).",
      "Green, amber from −6 dBFS, and the top pad turns red only at full scale (held for 2 seconds). The bright pad is the peak hold.",
      "Press a meter to clear its peak hold.",
    ],
  },
  [PROFILE_IDS.diagnostics]: {
    summary: "A hardware test: lights and button checks for the Launchpad itself.",
    use: [
      "Press buttons to see them light and be reported — nothing here triggers decks, samples or recording.",
      "Hold any top button for one second to leave.",
    ],
    tips: ["Use it when a pad seems dead or a colour looks wrong. Tools → Launchpad → Diagnostics shows the same tests on screen."],
  },

  // ───────────────────────── Lighting ─────────────────────────
  [PROFILE_IDS.lightingDiagnostics]: {
    summary: "One pad per patched fixture, coloured by its health — a quick look at the rig.",
    use: ["Green = sending, amber = no definition, red = address conflict or output error, violet = laser, grey = no output, white = selected.", "Press to select a fixture; Mixer + pad identifies it with a low steady light (never a strobe).", "▼ shows fixtures 65–128."],
    needs: LIGHTING_NEEDS, see: lighting,
  },
  [PROFILE_IDS.lightingPerformance]: {
    summary: "DJ lighting from the Launchpad: colours, palettes, groups, effects and scenes on one page.",
    use: ["Row 1 colours · row 2 palettes · row 3 fixture groups 1–7 + All (Mixer + pad adds or removes) · row 4 effects on the selection (press = on/off; Mixer + press = while held).", "Rows 5–8 hold dimmers and scenes."],
    needs: LIGHTING_NEEDS, see: lighting,
  },
  [PROFILE_IDS.lightingColours]: {
    summary: "Pick colours and palettes for the selected fixtures.",
    use: ["Rows 1–4: 32 colours. Rows 5–6: 16 palettes (the last two are your saved ones). Row 7: groups 1–7 + All. Row 8: FADE time.", "Bank 2 covers colour wheels and special options."],
    needs: LIGHTING_NEEDS, see: lighting,
  },
  [PROFILE_IDS.lightingDimmer]: {
    summary: "Eight faders for group levels and the grand master.",
    use: ["Columns 1–7 are fixture groups; column 8 is the grand master (its top pad is your configured maximum output).", "Bottom pad = 0 %, top = 100 %; Mixer + pad = small step. Amber = the group's fixtures differ.", "Banks give groups 8–14 and individual fixtures."],
    needs: LIGHTING_NEEDS, see: lighting,
  },
  [PROFILE_IDS.lightingScenes]: {
    summary: "Launch saved lighting scenes — 64 per page.",
    use: ["Press to launch at the launch timing (amber flashing = queued; press again to cancel).", "Mixer + an empty pad captures the current look into it; Mixer + a saved scene previews it without touching the fixtures.", "Bright = active; red = it refers to fixtures that no longer exist."],
    needs: LIGHTING_NEEDS, see: lighting,
  },
  [PROFILE_IDS.lightingEffects]: {
    summary: "Colour, brightness, movement and special effects on the selected fixtures, timed to the master deck.",
    use: ["Press = latch on/off (at the launch timing); Mixer + press = run while held.", "Row 1 colour effects, row 2 brightness effects, then movement and specials."],
    needs: LIGHTING_NEEDS, see: lighting,
  },
  [PROFILE_IDS.lightingFxMixer]: {
    summary: "Faders for the focused lighting effect: speed, intensity, spread, phase and more.",
    use: ["The focused effect is the last one started; side buttons 1–2 change focus.", "Page 1: speed, intensity, spread, phase, minimum, maximum, fade in/out. Page 2 (▼): movement size, tilt, centre pan/tilt, smoothing."],
    needs: "A lighting effect running.", see: lighting,
  },
  [PROFILE_IDS.lightingMixer]: {
    summary: "Parameter faders for the selected fixtures: brightness, RGB, white, amber, UV, colour temperature — then zoom, focus, iris and more.",
    use: ["Eight columns; bottom = 0 %, top = 100 % of each fixture's documented range. Mixer + pad = small step. Amber = the fixtures differ.", "Page 2 is beam controls."],
    needs: LIGHTING_NEEDS, see: lighting,
  },
  [PROFILE_IDS.fixtureParameters]: {
    summary: "The documented options of the selected fixtures: colour wheel slots, gobos, rotation and more.",
    use: ["Rows 1–2 colour-wheel slots 1–16, rows 3–4 gobos 1–16, then rotation and other options.", "A pad with no such option on the fixture stays dark; service and auto-program ranges are never offered."],
    needs: LIGHTING_NEEDS, see: lighting,
  },
  [PROFILE_IDS.movingHeadPosition]: {
    summary: "Aim calibrated moving heads: pan left-to-right, tilt bottom-to-top.",
    use: ["Heads travel at their calibrated speed limit — no jumps. Mixer + pad = a quarter of the way.", "Bright green = where the heads are heading; amber = held at the edge of the safe envelope."],
    needs: "Moving heads calibrated (uncalibrated heads never move).", see: lighting,
  },
  [PROFILE_IDS.movingHeadPatterns]: {
    summary: "Movement patterns for calibrated moving heads, in time with the master deck.",
    use: ["Row 1: circle, ellipse, figure 8, sweeps, rectangle, diamond. Row 2: fan, mirror, follow, bounded random, CENTRE, PARK.", "Press = latch; Mixer + press = while held."],
    needs: "Calibrated moving heads.", see: lighting,
  },
  [PROFILE_IDS.spectrumReactive]: {
    summary: "Let frequency bands (sub-bass to air) drive lighting parameters.",
    use: ["Row 1 bands · row 2 groups · row 3 parameter (brightness, colour intensity, hue…).", "Press = choose; Mixer + press = add or toggle that band → parameter mapping."],
    needs: LIGHTING_NEEDS, see: lighting,
  },
  [PROFILE_IDS.stemReactive]: {
    summary: "Let separated stems (drums, bass, vocals, instruments) drive fixture groups.",
    use: ["Rows 1–4 are the four stems → groups 1–7 + All. Press = mapping on/off; Mixer + press = only while held. A stem can drive several groups.", "Dim red = stems unsupported or failed."],
    needs: "Stems separated for the playing track.", see: lighting,
  },
  [PROFILE_IDS.musicalStructure]: {
    summary: "A different look for each musical section: intro, verse, chorus, build, drop, breakdown, bridge, outro.",
    use: ["Row 1: press to select a section's look; pulsing = the section at the playhead.", "Lower rows pick the scenes, effects and palettes used for it."],
    needs: "Analysed tracks with sections; your existing scenes and palettes.", see: lighting,
  },
  [PROFILE_IDS.intelligentLighting]: {
    summary: "The Lighting Director: transparent rules that choose palettes, effects and scenes from the music's energy, structure and stems.",
    use: ["Rows 1–2: lighting styles 1–16. Row 3: energy target (calm … hot). Row 4: palette; further rows control what the Director may change.", "These are rules, not a trained AI model — you can see why it chose each look."],
    needs: LIGHTING_NEEDS, see: lighting,
  },
  [PROFILE_IDS.reactiveMixer]: {
    summary: "Faders for the focused music-reactive mapping: sensitivity, depth, attack, release, smoothing, threshold.",
    use: ["Side ◀ ▶ change focus; dark = no mapping.", "Page 2: output and input ranges, priority and master amounts."],
    needs: "A reactive mapping created in Spectrum Reactive, Stem Reactive or Reactive Performance.", see: lighting,
  },
  [PROFILE_IDS.reactivePerformance]: {
    summary: "Music-reactive lighting on one page: audio source, stems and a set of reactive effects.",
    use: ["Row 1: audio source (master, deck A, deck B, dominant) and stems → all fixtures.", "Row 2: pulse, chase, wave, sparkle, colour fade, rainbow, colour wave, drop accent (press = on/off)."],
    needs: LIGHTING_NEEDS, see: lighting,
  },
  [PROFILE_IDS.stepSequencer]: {
    summary: "Program lighting step patterns, eight lanes by eight steps.",
    use: ["Rows are lanes 1–8 of the focused pattern; columns are the eight steps of the current page. Press = step on/off.", "Mixer + pad focuses a lane; the white column is the playhead while it plays.", "Bank 2 edits the pattern."],
    needs: LIGHTING_NEEDS, see: lighting,
  },
  [PROFILE_IDS.patternPerformance]: {
    summary: "Launch lighting step patterns and chains live.",
    use: ["Rows 1–4 are patterns 1–32: press = launch (replacing the running ones), again = stop, Mixer + press = add as a layer.", "Row 5 chains, row 6 launch timing. Amber flashing = queued."],
    needs: "Patterns programmed in the Step Sequencer.", see: lighting,
  },
  [PROFILE_IDS.automation]: {
    summary: "Draw automation for a lighting show lane, a column at a time.",
    use: ["Columns are time positions; rows are values (top 100 %, bottom 0 %). Colour lanes use red … white; discrete lanes offer only the fixtures' documented options.", "Bank 2 sets resolution and time page."],
    needs: "A lighting show open with a focused lane.", see: lighting,
  },
  [PROFILE_IDS.clipLauncher]: {
    summary: "A session grid of lighting clips, like a clip launcher.",
    use: ["Columns are the launcher show's tracks, rows are clips. Press = launch at the clip's timing; press a playing clip = stop it.", "Launches use the master deck's grid; with nothing playing they start immediately."],
    needs: LIGHTING_NEEDS, see: lighting,
  },
  [PROFILE_IDS.liveRecorder]: {
    summary: "Record your lighting performance while the music or a show plays.",
    use: ["Row 1: ARM (starts when the show plays) · ● REC · OVERDUB · REPLACE (press twice to confirm) · AUTO REC · ■ STOP · RECENT.", "Recorded performances appear as new shows."],
    needs: LIGHTING_NEEDS, see: lighting,
  },
  [PROFILE_IDS.showPerformance]: {
    summary: "Run arranged lighting shows live: play, pause, jump sections, loop.",
    use: ["Row 1: shows 1–8 (Mixer: 9–16). White = loaded, pulsing green = playing.", "Row 2: PLAY, PAUSE (holds the look), STOP, RESTART, section ◀ ▶, LOOP and UNLOOP. Section jumps happen at the next bar; amber flashing = queued.", "Row 3: sections 1–8 of the loaded show."],
    needs: "A lighting show in the library.", see: lighting,
  },

  // ───────────────────────── Hybrid ─────────────────────────
  [PROFILE_IDS.djLighting]: {
    summary: "DJ decks and lighting on one page.",
    use: ["Rows 1–2 hot cues, row 3 loops (Mixer + pad = roll), row 4 deck effects (hold; Mixer latches) and FX off, row 5 lighting colours, row 6 lighting effects, row 7 scenes, row 8 Director controls."],
    needs: LIGHTING_NEEDS, see: lighting,
  },
  [PROFILE_IDS.autoDjLighting]: {
    summary: "Auto DJ transport and its lighting readiness.",
    use: ["Row 1: HOLD (Mixer + HOLD = STOP — a two-handed safety), RESUME, MIX NOW, transition STATUS, NOW LX / NEXT LX (lighting readiness of the playing and upcoming tracks).", "Status: amber flashing = queued, pulsing green = running, amber = held, red = cancelled or manual takeover."],
    needs: "Auto DJ running; a lighting library for NOW/NEXT LX.", see: lighting,
  },
  [PROFILE_IDS.stemsLighting]: {
    summary: "Stem performance with stem-reactive lighting.",
    use: ["Row 1 stem mute (both decks) · row 2 solo · row 3 stem source for the pair · row 4 swap presets · row 5 stem-reactive lighting — each stem drives a group of fixtures."],
    needs: "Stems prepared; lighting set up.", see: lighting,
  },
  [PROFILE_IDS.transitionLighting]: {
    summary: "Perform Auto DJ transitions and their lighting together.",
    use: ["Row 1: HOLD / RESUME / MIX NOW and the transition status. Row 2: transition length and style. Further rows choose the lighting that goes with it."],
    needs: "Auto DJ running; lighting set up.", see: lighting,
  },
  [PROFILE_IDS.setLighting]: {
    summary: "Run a prepared set's lighting.",
    use: ["Row 1: lighting shows 1–8 (Mixer: 9–16) — selecting one only loads it; it never starts a DJ set or deck.", "Row 2: NOW LX / NEXT LX readiness: green ready, amber partial, red missing."],
    needs: "A prepared set with generated lighting shows.", see: lighting,
  },
  [PROFILE_IDS.hybridCreative]: {
    summary: "Four zones: DJ, Sampler, Live Looper and lighting — all on one grid.",
    use: ["Top-left: deck A/B hot cues 1–4 and loops. Top-right: Sampler slots A1–A16. Bottom-left: Live Looper record, overdub, play, stop, mute, solo, undo, redo. Bottom-right: lighting colours, scenes, effects, MANUAL, AUTO, PREVIEW and FREEZE."],
    needs: LIGHTING_NEEDS, see: lighting,
  },
  [PROFILE_IDS.pixelDisplay]: {
    summary: "Turns the pad grid into a dedicated 8×8 RGB display.",
    use: ["Select a preset; the grid then shows it and is decorative only.", "Side 8 exits and restores normal controller feedback."],
    tips: ["No pad here arms lighting output."], see: lighting,
  },
  [PROFILE_IDS.pixelArtist]: {
    summary: "Draw on the saved 8×8 pixel canvas with the pads.",
    use: ["Press pads to paint. Side buttons: clear, undo, redo, save and exit."],
    see: lighting,
  },
  [PROFILE_IDS.pixelAnimator]: {
    summary: "Play and edit bounded pixel animations.",
    use: ["Playback and editing controls; output is capped, and exiting restores the normal Launchpad feedback."],
    see: lighting,
  },
  [PROFILE_IDS.virtualStage]: {
    summary: "Camera views and modes for the Virtual Stage.",
    use: ["Controls are visual only — they never move physical fixtures or arm output."],
    see: lighting,
  },
  [PROFILE_IDS.avPerformance]: {
    summary: "Master recording and isolated performance-replay controls.",
    use: ["Blackout affects lighting only; it never stops audio recording or DJ playback."],
    see: lighting,
  },
  [PROFILE_IDS.laserPerformance]: {
    summary: "Trigger Laser Studio effects live: 16 slots as hold and latch pads, blackout, stop, record and quantise.",
    use: [
      "Assign an effect to each slot in Laser Studio → Perform. Rows 1–2 are hold pads (active while held); rows 3–4 latch the same slots.",
      "Side buttons: blackout (hold), blackout (latch), stop all, record and quantise (off → beat → bar, from the master deck).",
      "Pads only request. The real lasers are driven only while “Perform live to lasers” is on in Laser Studio and Lighting output is armed; no pad turns it on. A blackout pad is not a safety function.",
    ],
    see: lighting,
  },
  [PROFILE_IDS.unifiedShow]: {
    summary: "Run the picture and the lights together: combined scenes, shared palettes, combined intensity, effect and movement presets, automation hold / resume, sync direction and one blackout.",
    use: [
      "Save combined scenes on VDJ Studio → Unified. Rows 1–2 TAKE scenes 1–16 (the lights launch slightly ahead of the picture by your measured latency); rows 3–4 PREPARE the same scenes (the picture goes to Next only) and the TAKE pad then puts the prepared scene on air.",
      "Pad colours: dim = available, flashing amber = prepared, bright = on air, pulsing red = a scene is missing its visual.",
      "Row 5 uses a shared palette for colour sync and the linked layers. Row 6 sets the visual master and the lighting master together. Row 7 runs lighting effect presets; movement presets run only on calibrated moving heads.",
      "Row 8: TAKE, clear prepared, HOLD / resume automation, musical rules on / off, sync direction (visual → lighting, lighting → visual, independent) and BLACKOUT ALL (press again to restore).",
      "Bank 2 adds scenes 17–32, more palettes and presets, and the automation mode pads (off / suggest / assisted / automatic).",
    ],
    tips: ["The ARMED? side pad only shows whether lighting output is armed; no pad arms or disarms anything.", "Blackout always wins over automation, rules and show clips. Automatic mode and rules always start off after a restart."],
    needs: "VDJ Studio visuals running and a patched lighting rig. Output stays disarmed until you arm it in Lighting.",
  },
  [PROFILE_IDS.keys]: {
    summary: "Play Performance Keys from the Launchpad: chords and scale pads, drums, sample pads, arpeggio and backing styles, instruments and sessions, and macros, over seven pages.",
    use: [
      "Use the page buttons to move between the seven pages: Smart Chords, Scale Performance, Drum Pads, Samples, Arp & Patterns, Instruments & Sessions and Macros.",
      "Smart Chords and Scale Performance: the top row picks the playing mode (the lit pad is in use); the pads below play keys through Smart Play and your keyboard profile, exactly like the keyboard.",
      "Drum Pads: the first pad starts and stops the drum machine, the next three are fills, and the rest hit General MIDI drum sounds.",
      "Samples: pad 1–32 of the sound set chosen in Keys → Sampler (kit pads, a pitched sound across the keys, or slices).",
      "Arp & Patterns: pick the beat engine mode, an arpeggio pattern and a backing style. Nothing starts until you press a key.",
      "Instruments & Sessions: the first two rows recall saved sessions; the rest choose instrument sounds. Recalling a session lets go of held notes first.",
      "Macros: hold a pad to raise that macro to full; letting go restores everything it moved.",
    ],
    tips: ["The bottom-left pad and the last side button are Panic: they release every held note and restore every macro.", "A faint pad is available but idle; flashing or pulsing means active."],
    needs: "Performance Keys running (the Keys tab). No keyboard is needed: the pads are another way to play.",
  },
  [PROFILE_IDS.vdjPerformance]: {
    summary: "Run the VDJ visuals from the Launchpad: the clip / scene launcher on rows 1–4, then layer show/hide, looks, master intensity, TAKE, transitions and blackout.",
    use: [
      "Set up your clips and scenes on the VDJ Studio → Perform tab (drag media or scenes onto a slot). Each profile bank (Visuals 1–4) mirrors the launcher bank of the same number.",
      "Press a launcher pad. What happens depends on that slot\u2019s trigger mode: Prepare puts it in NEXT (the audience sees nothing yet), Take puts it on air, Toggle / Loop switch it on and off, One-shot plays a video once, Hold shows it only while held.",
      "Pad colours: dim = available, flashing amber = prepared, bright = on air, pulsing red = unavailable (missing media), black = empty slot.",
      "Row 5 shows / hides layers 1–8 of the program. Row 6 applies a colour look (press the lit one again to remove it). Row 7 sets master intensity (it only dims).",
      "Row 8 and the side buttons: TAKE, clear prepared, Fade / Cut, fade time, and BLACKOUT. Press blackout again to restore; restore is refused while the visual configuration is restricted.",
    ],
    tips: ["The on-screen launcher and the pads are the same state: press on one and the other updates.", "Visual only — audio, lasers and lighting are never touched, and the safety guard still checks everything you launch."],
    needs: "VDJ Studio visuals running. For the audience screen, open the Output tab.",
  },
};
