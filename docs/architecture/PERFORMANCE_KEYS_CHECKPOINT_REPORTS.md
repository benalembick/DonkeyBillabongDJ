# Performance Keys: checkpoint reports (PK2 onward)

App version at the time of writing: 0.1.83 (branch `main`, HEAD 81f6540 + uncommitted work). Nothing in this module is committed, tagged or pushed.

Evidence levels used throughout: **implemented**, **unit-tested**, **integration-tested** (real classes, fake MIDI/audio), **run in the app** (throwaway Electron against the dev server, not your installed build), **hardware-tested** (a real UMX25 plugged in), **user-accepted**.

---

## PK2: Live instrument engine and performance mixer (WP2)

### 1. Identifier
WP2, checkpoint PK2. You approved WP2 and later asked me to continue overnight, so WP3 was started without a separate stop.

### 3. Implementation summary
A native Web Audio voice-pool synthesiser (oscillator → filter → envelope per layer), procedural effects (reverb from a generated impulse response, delay, chorus), 24 factory presets using the names in the brief, layering, a per-preset and global voice limit, voice stealing, mono/glide, pitch bend (±2 semitones), mod wheel (vibrato) and a performance mixer (volume, mute, pan, bass/treble, limiter, meter, routing master/headphones/both). A fault wrapper counts errors and, if five happen within two seconds, mutes only the keys channel.

### 4. Reused
`WebAudioEngine.createProductionOutput("keys")` (a new studio bus tag), `createMonitorOutput()` for the headphone cue, the master recorder (so keys are recorded automatically), the mixer registry (`keysProvider`), `SoftTakeover` for knobs.

### 6. Architecture decisions
Native nodes, not an AudioWorklet (approved in WP0). Procedural sounds only, so there are no licence questions. Notes are mapped and started at key-down only; a preset change never cuts a sounding note.

### 7. Files
`src/performance-keys/audio/{types,allocator,presets,fx,synth,mixer,library,PerformanceSound,benchmark}.ts`, `src/ui/PerformanceKeysSound.tsx`, `src/core/mixer/channels.ts` (keysProvider), `src/core/engine/types.ts` (`StudioBus` gains `keys`), `src/app/createApp.ts`, tests `tests/performance-keys-sound.test.ts` and `tests/helpers/fakeWebAudio.ts`.

### 8. Data model
Preset schema `dbdj.pk-preset` v1 (localStorage `dbdj.performancekeys.sound.v1`, corrupt data quarantined to `.corrupt`). Defaults for the knob parameters changed so the middle position means "as designed".

### 9. UI
Instrument panel (search, category, favourites, duplicate/delete, layer sub-mixer), mixer strip with level meter and CLIP flag, routing selector, and a Diagnostics section (reported latency, note start cost, offline benchmark button).

### 11–12. Tests
Full suite after WP2: **3793 passed, 4 skipped, 0 failed** (276 files). The original baseline had 2 failures and a crashing worker in `tests/remote-r21.test.ts` and 3 timing tests that flake under load; none failed in this run.

### 13. Performance (software only; this is not speaker latency)
| Instrument | Notes held | note-start p50 / p95 / max (ms) | Render cost (× real time) |
|---|---|---|---|
| House Piano | 4 | 0.2 / 1.3 / 1.3 | 0.064 |
| House Piano | 12 | 0.2 / 0.3 / 1.4 | 0.085 |
| Disco Strings | 8 | 0.2 / 0.3 / 0.7 | 0.110 |
| Festival Synth | 12 | 0.1 / 0.3 / 1.1 | 0.115 |
| One-Finger Festival | 12 | 0.2 / 0.4 / 1.3 | 0.118 |
| Drum Performance | 16 | 0.1 / 0.2 / 0.9 | 0.053 |

Onset timing over 24 notes: constant offset 0.05 ms, jitter 0.01 ms, none missed. Render cost of 0.05–0.12 means the instruments use roughly a tenth of one real-time budget in an offline render.

**Audio latency (browser-reported, not measured with a microphone):** base latency about 10 ms, output latency about 40 ms, so roughly 50 ms from the audio engine to the device on this PC (Windows shared mode, `latencyHint` already "interactive"). Add the keyboard's USB MIDI time (typically 1–3 ms, not measured). **The brief's target of under 20 ms is not met on this device.** It is set by the Windows audio path, not by this code. Options: a lower-latency audio device or driver, or the "latency" setting in System. A measured loopback test has not been done.

### 14. Hardware validation
UMX25 on Windows: key press/release, both wheels, the slider, all 8 knobs and the buttons were exercised and you confirmed "all buttons and knobs appear to be working" and that you heard sound. Not tested: headphone-only routing on a 4-channel device (DDJ-SB), unplug/replug while sounding, macOS.

### 15. Known defects / limits
- The first note after the app starts may be dropped while audio prepares (it is never delayed into the beat). The Performance Keys screen prepares audio when it opens, so this only affects playing before the screen was ever opened.
- The default volume is conservative (a three-note chord peaked around −21 dBFS). Adjust to taste.
- B7, B8 and the octave buttons are unassigned (explained in the hardware record).
- No sample-based instruments yet (procedural only, by decision).

### 16. Outstanding acceptance gaps
Latency loopback measurement; headphone cue on the DDJ-SB; long-session (hours) resource test; verification on macOS.

### 17. Assumptions
Volume curve is volume² so the slider feels linear; limiter threshold −3 dB, ratio 20.

### 19. Docs
`PERFORMANCE_KEYS_WP1_IMPLEMENTATION.md` and `PERFORMANCE_KEYS_UMX25_HARDWARE_RECORD.md` (earlier), and this file.

### 19b. Git
Uncommitted. New: `src/performance-keys/`, the three `src/ui/PerformanceKeys*.tsx` files, tests and docs. Modified: `createApp.ts`, `ControllerManager.ts` (+5 lines), `types.ts`, `channels.ts`, `App.tsx`, `NavIcons.tsx`, and the Unified-panel blackout pill (`UnifiedPanel.tsx`, `vdj.css`).

---

## PK3: Smart Play and One-Finger Chords (WP3)

### 3. Implementation summary
- **Musical context service** (`music/context.ts`): which deck is followed (master, a named deck, "my own key", or free), the track's key as analysed/imported/manually set, the **audible key** after pitch shift and (without key-lock) tempo change, confidence, and warnings. Original key, audible key and the performer's own key are shown separately and labelled. Unknown or low-confidence keys stay unknown; nothing is guessed.
- **Reference changes** can be immediate, on the next beat, bar or phrase, or held until released. A held or already-sounding note is never re-pitched because a note is mapped once, at key-down.
- **Smart Play modes** (`music/smartplay.ts`): Traditional, Scale Lock, Easy Play, Pentatonic, Root Note, Chord Tone, One-Finger Chords, Progression.
- **One-Finger Chords**: diatonic bank (A minor gives Am, Bdim, C, Dm, Em, F, G as in the brief), simple bank, or any chord type per key (major, minor, dim, aug, sus2, sus4, 6, 7, maj7, m7, m7♭5, dim7, add9, 9, m9, maj9, power chord); black keys give sevenths or sus; voicings close/open/spread/with bass; **voice leading** picks the inversion that moves least.
- **Progression assistant**: 14 factory progressions (pop, dance, house, ambient, cinematic) that transpose into the followed key, custom progressions typed as degrees, advance manually / on every key press / every beat / every bar / every N bars, pause, restart, back, next, with current and upcoming chord shown.
- **Four decks**: only the decks of the current layout (2 or 4) are offered. With no master set it uses the loudest playing deck and says so.
- **Beginner interface**: one-line help for each mode, a live "what each key plays" strip, the last chord played with its notes, plain-language warnings.

### 4. Reused
`camelotKey` (analysis), `ResolvedTrackIntelligenceService` for the key and its origin/confidence, the engine's deck state (rate, key-lock, pitch shift, beat grid), the existing ownership/panic/sustain path.

### 6. Architecture decisions
- A key can now own several pitches (`Voice.outNotes`); one release or Panic stops all of them. Sound-layer note ids include the voice id so overlapping chords that share a note release independently.
- The context service reads decks through an injected function and cannot change a deck.
- Smart Play errors are contained: the key then plays its own note.

### 7. Files
`src/performance-keys/music/{theory,context,smartplay}.ts`, `src/ui/PerformanceKeysSmart.tsx`, edits to `PerformanceKeys.ts`, `ownership.ts`, `audio/PerformanceSound.ts`, `createApp.ts` (context service, 100 ms timer only while Smart Play is in use), `PerformanceKeysWorkspace.tsx`. Tests: `tests/performance-keys-smartplay.test.ts` (59 tests).

### 8. Data model
`dbdj.performancekeys.smart.v1` (config only, sanitised on load, corrupt data falls back to defaults).

### 11–12. Tests
Performance Keys files: 131 tests pass. The full suite is re-run at the end of the overnight session (see the final section).

### 10. Evidence from the running app
In the throwaway Electron against the dev server: set "My own key" to A minor, chose One-Finger Chords, pressed keys on the on-screen keyboard: C3 → "Am · A2 A3 C4 E4", E3 → "C", G3 → "Em"; the key-preview strip showed the chord under each key. Not heard by ear.

### 14. Hardware validation
None specific to WP3 (the keyboard path is unchanged). **Not yet done:** a person who does not play piano trying it against real tracks, which is the checkpoint test in the brief.

### 15. Known defects / limits
- "Follow the selected deck" is not offered: the app has no selected-deck concept to read. Use master or a named deck.
- Beat/bar/phrase timing assumes bar 1 starts at beat 0 of the grid; a phrase is 16 beats. The app's phrase anchor is not used yet.
- Hold / toggle sustain / one-shot / beat-synced / strummed / repeating / arpeggiated chord styles are **not** in WP3. Only hold-to-play works. They belong with the scheduler work in WP4.
- Current chord and upcoming harmonic changes from the track itself are not detected (no reliable data exists); the chord shown is the progression the performer chose, labelled as such.
- Melody Assist, Phrase Play, Call and Response and Smart Bass are WP4/WP5 items.

### 16. Outstanding acceptance gaps
Real tracks with different keys and a pitch-fader/key-shift pass by ear; four-deck pass with real decks; non-pianist trial.

### 17. Assumptions
Root Note mode: C-position keys give the root, the G position the fifth, B the octave. Black keys in Easy Play default to the same note an octave up. Low confidence means under 50%.

### 20–22. Next
Recommended: WP4 (beat-synchronised performance), which also finishes the chord play styles above. Decisions needing you: whether the default Smart Play mode should stay Traditional (current) or start in Easy Play; whether the "no master → loudest deck" fallback is what you want.

---

## PK4: Beat-synchronised performance and accompaniment (WP4)

### 3. Implementation summary
- **Beat engine** (`rhythm/engine.ts`): reads the followed deck's position in beats, tempo, playing state and grid confidence (read-only) and schedules notes about 60 ms ahead with an audio-time offset. Targets are kept in beats, so a tempo change re-times everything.
- **Quantised single notes**: a key can land on the next 16th, 8th, beat, bar or phrase. While queued it shows on screen with a Cancel button; releasing the key before the line cancels it. Queue is capped at 32. With no usable beat clock the note just plays.
- **Arpeggiator**: up, down, up-down, down-up, random, as played, chord repeat, octave pattern; rate from whole to 32nd and triplets; gate; octave range (1–4); swing; velocity (as played or fixed); pattern length; latch (press the same key again to stop); retrigger (restart on the beat or continue).
- **Patterns**: 16 built-in (bass, chord stabs, pulses, pad, rhythmic gate), per-step rests, accents, probability, velocity, gate, octave; swing, humanise, note-length scale; start on the next step, beat or bar.
- **Auto Accompaniment**: 11 original procedural styles (House, Disco, Trance, Dance, Pop, Funk, Rock, Ambient, Cinematic, Build-up, Breakdown), each a bass part plus a chord/arp part on the held chord. You start it by holding a key and stop it by releasing (or Latch + press again, Stop rhythm, or Panic).
- **Single-Key Performance**: accompaniment with different styles for different key ranges.
- **Pattern editor**: step grid, save/duplicate/delete, export/import as JSON, transposes with the key you play.
- **Hold / toggle / one-shot** note behaviour for ordinary notes.
- **Saved setups** (live performance presets): one click restores follow mode, key, Smart Play, rhythm settings and instrument. Applying one never starts a sound.

### Behaviour defined for the brief's list
| Event | What happens |
|---|---|
| Tempo change | Re-timed from beats; no duplicate or missed step (tested) |
| Master deck change | Pattern re-aligns to the next grid line of the new deck; queued notes retarget |
| Track load / deck stop | Pattern pauses with the reason shown; queued notes are handed back (they play at once if the key is still held); resumes aligned |
| Seek / loop wrap / beat-grid correction | Detected as a jump of more than 0.6 beat; re-aligns to the next step, never replays a backlog |
| Slip mode | Handled only as far as it moves the reported position (a jump re-aligns); no special slip logic |
| Loss of grid confidence | Pauses (default) or keeps going at your tempo (setting) |
| Controller unplugged | Its keys and any latched arpeggio are released |
| Accumulation | A late step (over 80 ms) is skipped, never played in a burst; at most 32 steps per pass |

### 4. Reused
`musicalContext` for the followed deck, `beatGrid` from deck state, the existing `Emitter`, ownership/Panic, the sound layer's audio-time scheduling.

### 7. Files
`src/performance-keys/rhythm/{patterns,engine}.ts`, `src/performance-keys/livepresets.ts`, `src/ui/PerformanceKeysRhythm.tsx`, edits to `PerformanceKeys.ts`, `ownership.ts`, `audio/PerformanceSound.ts`, `createApp.ts`, `PerformanceKeysWorkspace.tsx`. Tests: `tests/performance-keys-rhythm.test.ts` (54), `tests/perf/performance-keys-rhythm.perf.test.ts`.

### 8. Data model
`dbdj.performancekeys.rhythm.v1` (settings + your patterns; mode always loads as Off), `dbdj.performancekeys.liveset.v1` (saved setups). Pattern files: `dbdj.pk-pattern` v1; setup files: `dbdj.pk-liveset` v1.

### 11–13. Tests and measurements
- 185 Performance Keys tests pass (5 files) plus the perf file.
- Real-timer check (Node, 128 BPM 16th arpeggio over 4 s, 35 notes): scheduling error from the ideal grid p50 0.0 ms, p95 1.0 ms, max 1.0 ms (1 ms is the clock resolution); each scheduling pass costs about 0.07 ms. **This is scheduling accuracy only; the audio device's output latency (about 50 ms here) is separate and adds to everything.**
- In the throwaway Electron window with "My own tempo" at 120 BPM, holding the on-screen C3 with the arpeggiator on produced audio on the level meter after the next bar and stopped on release.

### 15. Known defects / limits
- Not run against a real loaded track: tempo change, seek, loop and master-deck changes are proven with a simulated clock only. The `createApp` clock reader (followed deck → beats) is untested against real decks.
- Accompaniment plays every part on the current instrument (a bass line on a piano preset sounds like a piano). A separate bass instrument per part is not built.
- Percussion accompaniment is not included; drums arrive with WP5.
- "Phrase" is 16 beats from beat 0 of the grid, not the track's real phrase marker.
- Melody Assist, Phrase Play and Call and Response (Smart Play modes) are still not built.
- Strummed and arpeggiated chords exist as the Arpeggiator and chord patterns, not as a one-key "strum" option.

### 16. Outstanding acceptance gaps
By-ear check of timing against a real track; four-deck follow check; long-running (hours) arpeggio soak.

### 17. Assumptions
Late-step threshold 80 ms; resync threshold 0.6 beat; lookahead 60 ms; accompaniment velocity levels are my own picks.

### 22. Decisions for you
Whether accompaniment parts should each get their own instrument (needs a multi-instrument layer in the sound engine); whether to default Rhythm to Off at launch (currently yes, on purpose).


---

# PK5 – Live Remix, Pitch Play, sampler and drum machine (built overnight 2026-12-30, not reviewed by you)

### 1–3. What was built
- Original synthesised sounds (no licensed or recorded content): kick, snare, clap, hats, toms, crash, ride, shaker, rim, cowbell, conga, plus riser, downlifter, impact, sweep, noise burst, drum roll, crowd, air horn, stinger (`src/performance-keys/sampler/dsp.ts`, `kits.ts`).
- `SamplerInstrument`: kit pads, **Pitch Play** (one sample across the keys by playback rate), **slicer** (equal / per beat / find hits / shuffle order / every-other-reversed / pitch variation), choke groups, per-pad and global polyphony (40), hold vs one-shot, loop, reverse, trim.
- Sample library (IndexedDB audio + settings storage), import of audio files, **capture the last N beats of a deck** (snapped to the beat grid, a copy; the deck is untouched), favourites, import/export of sound sets.
- Drum machine on the beat engine: 9 patterns + 3 fills, four layers you add and remove without losing the groove, fills that replace one bar at the next bar line, level, starts only when you press Start.
- UI: Drum machine and Sampler panels in the Performance Keys workspace.

### 8–10. Tests
`tests/performance-keys-sampler.test.ts` (50 tests): sound sanity (finite, not silent, not clipping, no end click), note resolution, playback (pitch, choke, polyphony, reverse, trim, loop, mono, missing samples), slicing, capture, library persistence/quarantine, drum timing on the grid, tempo follow, layers, fills, resync, persistence. All pass.

### 12. Real-app evidence
In the throwaway Electron window (not your app): the Sampler panel loads, selecting the Performance Kit works, a key press made a note that was recorded. **No by-ear listening to the kit by me.**

### 15. Known defects / limits
- **No time-preserving pitch.** Pitch Play changes speed as well as pitch. A real time-stretch engine is not built.
- Capture needs a beat grid on the track. Stem capture (vocals/drums only) is not built; capture is of the full mix.
- Per-pad editing UI is minimal (setup-level controls only; pad-level trim/choke are in the data model and tests, not in the panel).
- A sound set that points at a deleted sample plays nothing for that pad (counted as "missed").
- Simultaneous Launchpad + keyboard operation was not hardware-tested.
- `airHorn` in dsp.ts has one harmless stray expression statement.

### 22. Decisions for you
Whether Pitch Play needs real time-stretching (a larger piece of work); whether to capture stems.

---

# PK6 – Advanced FX, macros and split profiles

### 1–3. What was built
- **Zones / split profiles** (`fx/zones.ts`): a zone plays notes (own octave, Smart Play on or off), stays silent, fires **DJ FX**, or fires **show presets**. Factory splits: whole keyboard, bass + lead, play + DJ FX keys, play + show keys, full DJ FX keyboard. User splits persist; factory ones are copied before editing; overlaps are reported.
- **DJ FX keyboard**: each key holds an existing deck action while pressed (echo, delay, reverb, filter, flanger, phaser, gate, bit crusher, robot, loop rolls, pitch shift, reverse, brake, tape stop, backspin, scratch) on Master, "the other deck", or Deck A–D. Release or Panic lets go.
- **Macros** (`fx/macros.ts`): Build-Up, Breakdown, Transition, Drop. Each moves several parameters with range, curve, inversion, smoothing, a dead zone, release mode (restore or hold), required condition, staged actions quantised to the beat or bar, one explicit owner per parameter with conflict reporting, and restoration. The mod wheel can drive one chosen macro. Panic restores everything a macro moved.
- UI: Keyboard zones panel and Performance macros panel with an editor (copy before editing the factory ones).

### 8–10. Tests
`tests/performance-keys-fx.test.ts` (21 tests) including a real bug it found and I fixed: a second macro taking a parameter from a first used to restore the wrong value.

### 15. Known defects / limits
- "Selected deck" and "selected stem" targets are not offered: the app has no single selected deck concept the keyboard can read. "Master" and "the other deck" are offered.
- FX acting on "performance instrument", "sampler" and "master output" use the instrument's own Filter / Reverb / Delay parameters through macros; the keyboard FX keys act on decks only.
- The brief's checkpoint ("complete live performance with DDJ-SB, Launchpad and UMX25 together") was **not done**: no hardware tested. The code never claims DDJ-SB or Launchpad ports.
- Macro "Drop" does not request lighting or visuals directly; that comes through the show presets (PK8).

---

# PK7 – Performance recording and Production Studio

### 1–3. What was built
- **Recorder** (`record/recorder.ts`): starts only when you press Record. Captures what you pressed (raw keys), what sounded (played / generated / on-screen), controller moves, and markers (instrument, key and tempo changes, actions, Panic). A draft is saved every 2 s and recovered after a crash (once).
- **Piano roll** (SVG): select, add, quantise (full or half-way), lengths, transpose, velocity, move, delete, undo/redo, bake generated notes, loop, overdub (library function).
- **Standard MIDI File** export (with or without generated notes; or the raw keys pressed) and import (single/multi track; refuses damaged or SMPTE files).
- **Studio-to-Live**: "Use as a live pattern" turns a clip into a rhythm pattern that plays its rhythm and shape on whatever chord you hold. One note per step (overlaps reported); clips over 64 steps are cut and it says so.

### 8–10. Tests
`tests/performance-keys-record.test.ts` (17 tests).

### 15. Known defects / limits (important)
- **Not wired into the existing Production Studio / Track Tracer projects.** The hand-off is a `.mid` file. Studio-to-Live of chord progressions, drum patterns, sample banks, macros and profiles as one package is not built (each has its own export, but there is no single bundle).
- **Performance audio is not recorded** (no audio tap on the keys bus yet). Automation is recorded as events but there is no automation lane editor.
- Step recording, step sequencing, chord-progression editing and "overdub while recording" (as a live mode) are not built; overdub and loop exist as note functions only.
- Takes live in browser storage: a very long take could hit the storage limit (a warning appears in the panel).
- Not reviewed on the Mac.

---

# PK8 – Lighting, VDJ and Unified Show Control

### 1–3. What was built
- **Show bridge** (`show/bridge.ts`): four combined presets (Festival Build-Up, Musical Chord Visualiser, Drum Performance, Atmospheric Breakdown) mixing Performance Keys actions (macro, riser, drums), existing lighting actions (palette, effect) and VDJ studio calls (look, palette, parameter), each step optionally waiting for the next beat or bar. Steps that cannot run are skipped and reported.
- **Musical audiovisual mappings**, all **off by default** and individually switchable: velocity, pitch, bend, mod wheel, arpeggiator rate, drum hits, chord changes, key changes → lighting effect settings or VDJ global parameters, with range, curve, smoothing and rate limiting.
- Show keys: a "Play + show keys" split puts presets on keys.
- **Safety:** the whole feature is off until you tick "Let the keyboard drive lighting and visuals". It can **never** send lighting output arm/disarm, any blackout action, lighting reset, desk clear or show go-live. This is enforced when a preset or mapping is loaded and again when it runs, and tested.

### 8–10. Tests
`tests/performance-keys-show.test.ts` (15 tests) check the factory presets only reference real catalogue actions.

### 15. Known defects / limits
- **No lighting or fixture hardware was involved and none was armed.** The lighting actions are dispatched through the same bus as the Launchpad; whether they look right on a real rig is untested.
- The VDJ port uses `vdjStudio.setParam` on global parameters, so the studio's own safety envelope and profile limits still apply.
- Virtual Stage: shown only as a "Recent show events" list. A live Virtual Stage visualisation of keys events is **not built**.
- Show Designer, show timelines, Event Set automation and portable show packages do **not** reference Performance Keys resources yet.
- Colour sync, "note pitch → colour" (hue) and chord-quality → visual style are not built; only the numeric mappings above.

---

# PK9 – Final integration and release readiness (overnight)

- `tsc --noEmit`: clean.
- Full test suite from PowerShell: **283 files, 4010 passed, 4 skipped, 0 failed** (earlier baseline flakes in `remote-r21` did not occur this run).
- Renderer production build to an **isolated folder** (`<scratchpad>\pk-build`, 37 MB): succeeded. **`dist/` and your running app were not touched.** The Electron main process was not rebuilt (nothing in it changed).
- Throwaway-window check (not your app): all workspace panels render with no error text; sampler kit selected; a recording was made and its piano roll opened; a split profile could be selected.
- **Not done:** hardware acceptance of WP3–WP9, macOS, a multi-hour soak, accessibility review, beginner usability review, packaging (`electron-builder`), documentation beyond these reports, migration testing.
- **Nothing committed, tagged, pushed or released.** To see the new panels in your app you need a normal build and restart.
- Release readiness: **not ready for release** until you have run the hardware checklists and decided the items below.

### Decisions for you
1. Pitch Play time-stretching, and stem capture.
2. Whether to wire takes into Production Studio projects (needs its project model) rather than the MIDI hand-off.
3. Whether the keys-bus audio should be recordable (adds an audio tap).
4. Virtual Stage live view and portable-package references for Performance Keys resources.
5. Commit, version number and release.

---

# PK10 — Advanced Live Remix (WP10)

| Status | Implemented | Automated | Run in app | Hardware | Audible acceptance |
|---|---|---|---|---|---|
| Independent pitch / tempo | yes | yes (measured) | not yet | n/a | **no** |
| Stem and region capture | yes | yes (pure paths) | not yet | n/a | **no** |
| Formant preservation | yes (voiced mono) | yes | not yet | n/a | **no** |
| Root detection, slices-to-kit, remix UI | yes | yes | not yet | n/a | **no** |

**Implemented.** `sampler/stretch.ts` (WSOLA time-stretch, Catmull-Rom resample, pitch shift = stretch then resample, `processFormant`, `detectRoot`, byte-bounded `VariantCache`); `sampler/variants.ts` (`RemixPrep`: queue, prepared variants, nearest-the-root-first keyboard preparation); `remix.worker.ts` + `remixRunner.ts` (DSP off the scheduling thread, inline fallback); `sampler/capture.ts` (region resolution for beats, bars, loop and manual; stem summing from the cache layout; provenance); `RemixPanel` UI. `SamplerSetup.remix` (mode, sample/target BPM or "deck", stretch, fine cents, formant, quality). Classic resampling remains the default and the fallback.

**Reused.** Existing pitch tracker (`production/vocal/pitchTrack.ts`) for root detection and PSOLA (`psola.ts`) for formants; `stemTracks` layout and `StemService.renderData` for stems; `WebAudioEngine.exportRegion`; the shared sampler library, IndexedDB store, setups and `musicalContext` tempo. The deck's key-lock is a WSOLA worklet with no imports, so it cannot be called offline: `stretch.ts` is the same technique, written separately. No new dependencies.

**Decisions.**
1. A note whose variant is not ready plays classic (pitch and speed together) for that note only and queues the variant; `stats.fallbacks` counts these. Pitch Play queues keys 36–84 as soon as a setup is selected or edited.
2. Formant preservation is TD-PSOLA: genuine for one voice; polyphonic material or unvoiced noise (<20 % voiced) falls back to a plain shift and the result reports that.
3. "Source" vs "output": every capture is tagged `captureKind: "source"` (copy of the track or stems, before faders/effects). WP11 output recordings are tagged `"output"`.
4. Stem capture never starts a separation; it needs a complete cache entry and says so otherwise.
5. Slices → kit creates pads pointing at regions of the same sample (no audio copied).

**Targeted tests.** 25 new tests in `tests/performance-keys-remix.test.ts`: measured duration and frequency for stretch ×0.6/1.25/1.8, shifts −5/+3/+7/+12, combined +12 & ×2, channel alignment, root detection (220 Hz → A3, low confidence on noise), formant shift to +5 semitones, cache bounds, instrument fallback then variant at rate 1, deck-tempo following (120 → 90 BPM gives ×1.33 length), region resolution, stem summing (instruments + three = original), provenance, slice-to-kit. All 313 Performance Keys tests pass; `tsc` clean.

**Limitations.** Not auditioned by ear: stretch artefacts on drums/transients ("fast" quality in particular) and PSOLA artefacts on breathy vocals are expected and unjudged. No whole-chain run in the real app yet. Variant preparation cost grows with sample length (≈14 ms per 0.4 s of stereo audio in the inline path); very long samples are LRU-evicted at 96 MB. Pitch Play beyond ±12 semitones from the root will sound processed. No transient-preserving mode. Capture of *processed output* (what the DJ hears) needs the WP11 taps. A stem capture of a loop longer than the cached stem region is refused rather than padded.

---

# PK11 — Recording and Production Integration (WP11)

| Status | Implemented | Automated | Run in app | Hardware | Audible acceptance |
|---|---|---|---|---|---|
| Keys audio taps and multitrack WAV | yes | yes (fake taps and writer) | **no** | n/a | **no** |
| Open in Production Studio | yes | yes (fake studio port) | **no** | n/a | n/a |
| Publish to Performance Keys | yes | yes | **no** | n/a | **no** |

**Implemented.**
- *Taps* (`PerformanceSound.tapNode`, `KEYS_TAPS`): Keys output after the fader/tone/limiter; Keys mix before the fader; synth dry (before filter and effects); synth with effects; sampler; drum machine. Each tap lists what it contains, whether effects are included and whether it is before/after the Keys fader.
- *Recorder* (`record/audioRecorder.ts`): starts one WAV per chosen tap together under one session; each file carries its first audio-clock frame, and the take stores `takeLeadSec` (where the take's beat 0 falls in the audio) so MIDI, audio and automation markers share one timebase. Warns if the sound graph was rebuilt mid-recording, a tap is unavailable, or samples were dropped.
- *Existing infrastructure reused:* the master recorder class (now over an injectable `CaptureSource`), its bounded queue, `dbdj-mix-capture` worklet (one extra instance per tap, idle until started), the desktop WAV writer with `.partial.wav` recovery. The main-process writer now allows several concurrent tap recordings (up to 12 per window; the master mix stays single) and has a `read` IPC limited to files in its own recordings folder. **This needs a normal build (`dist-electron`) and restart; it was type-checked, not run.**
- *Master inclusion:* the Keys feed the studio bus into the master, so the existing DJ master recording already includes them (unless routing is "headphones only").
- *Open in Production Studio* (`record/production.ts`, per-take button): new project (tempo, key, name) or add after existing material; editable MIDI of what sounded and/or what was pressed (pressed is muted); each recorded file as an aligned audio track; provenance marker plus context markers. It lists what it could not carry: knob/macro automation (no Studio equivalent), the Keys instrument (plays on a Studio synth), generated-note provenance, tempo mismatch in "add" mode, dropped samples.
- *Publish to Performance Keys* (Production Studio inspector, `PublishToKeys`): MIDI clip, chord progression, melody, drum pattern, arpeggio, accompaniment pattern (→ Rhythm patterns and an editable take), audio loop (→ Pitch Play set that follows the deck tempo using WP10), sample kit (→ pad kit cut at the audio's hits), instrument from a synth track (→ Keys preset). Metadata, resource dependencies and provenance are stored; loading refuses when a dependency was removed.

**Targeted tests.** `tests/performance-keys-studio.test.ts` (16): multitrack start/stop, shared timebase, unavailable taps, second start, rebuilt graph, take persistence, project tempo/key/markers/MIDI/audio alignment, unsupported-information report, add mode, dropped audio, chord/drum/arp publishing, load and missing dependencies, audio loop and kit publishing, synth → instrument. All 354 related tests pass; `tsc` clean.

**Limitations.** Not run in the real app: taps were exercised against fakes, so worklet connection, the multi-file writer and WAV read-back are unverified. Accompaniment/arpeggio audio is not a separate tap (it is inside the instrument that plays it). Published chord progressions load as a chord *pattern* plus a take; the Keys have no chord-sequence player. Production Studio cannot hold Keys knob automation. Opening audio in "add" mode at a different tempo drifts (warned). Recordings are 16-bit WAV at the engine rate.

---

# PK12 — Audiovisual integration (WP12)

| Status | Implemented | Automated | Run in app | Hardware | Audible acceptance |
|---|---|---|---|---|---|
| Portable resource bundles and `.dbdjpack` carriage | yes | yes | yes (isolated Electron: install/remove) | n/a | n/a |
| Show Designer keys clips | yes | yes | not run (Show Designer not opened) | n/a | n/a |
| Mapping editor (filter, quantise, release) | yes | yes | panel renders | n/a | n/a |
| Live Virtual Stage link | yes (existing stage window) | not unit-testable | opens, canvas draws | n/a | n/a |

**Implemented.**
- *One resource model* (`packs/bundle.ts`): a bundle is JSON resources (`instrument, sampler, sample, pattern, macro, zones, mapping, showpreset, published, session, launchpad`), each with an id and the resources it needs. Samples are 16-bit WAV (base64) with a content hash, so the same sound is stored and imported once. Built-in resources are never packaged. `buildBundle` walks needs and lists anything that no longer exists as a warning; `previewImport` says new / same / conflict / incompatible without changing anything; `applyImport` keeps both by default (the incoming copy gets a fresh id and everything pointing at it is repointed), or replaces, or skips, per resource.
- *Adapters* (`packs/adapters.ts`) are thin views over the existing libraries. Each library gained a small `put` that keeps the incoming id and refuses factory ids (`PresetLibrary.put`, `SamplerLibrary.put`, `ZoneEngine.put`, `RhythmEngine.putPattern`, `ShowBridge.putMapping`, `PublishedLibrary.put`, `SessionLibrary.put`). `putMapping` still refuses forbidden lighting actions.
- *Portable packages*: `PackageData.pk` and `PackageManifest.pk` carry a bundle inside the existing `.dbdjpack` (no second format, no main-process change). `PackageService.export(plan, {pk})`, `open()` returns a preview with the bundle's import preview, `import(preview, dir, {pk})` applies it. Share and import panel in the Keys tab.
- *Show Designer*: four new clip kinds (`pksession, pkpattern, pkmacro, pkinstrument`) in the existing timeline. A pattern clip schedules a start and a stop at `t + dur`. A **rehearsal only logs** them; the keys are touched only live. Missing references are reported by the existing validation. They never reach lighting.
- *Mapping editor* (`PerformanceKeysMapping.tsx`): per-mapping source, searchable target picker, value filter range, output range, curve, invert, smoothing, release behaviour (hold or ease back), pulse quantisation (event / beat / bar) and rate limit. New `AvMapping` fields are optional, so saved mappings load unchanged. `ShowBridge.tick()` runs the release easing from the existing show timer.
- *Virtual Stage*: a panel that opens the existing floating, read-only stage window. It follows the lighting engine's ticks; the keys reach it through show control mappings. It cannot arm an output.

**Reused.** `.dbdjpack` format and service, `ShowBridge` and its forbidden-action guard, Show Designer timeline and validation, `StageDemoWindow`, action catalogue.

**Targeted tests.** `performance-keys-packs.test.ts` (11): export closure and missing needs, round trip, malformed and duplicate resources, newer format, preview, keep-both repointing, replace/skip, no duplicate install, missing needs and too-new packs, hashing, versions, WAV round trip. `performance-keys-sessions.test.ts` (10) covers the registry over the *real* libraries (instrument + zones + macro + session across two fresh installs; sample + sound set without duplication; forbidden mapping refused). `performance-keys-av.test.ts` (11): filter, quantised pulses, release easing, forbidden targets, keys clips (sanitise, start+stop events, missing reference, rehearsal vs live).

**Limitations.** Unified (`dbdj-unified-show-package`) show packages do **not** embed Keys resources: a show that uses a session needs that session on the other machine (Show Designer reports it). Show Designer was not driven in the isolated app. No cross-machine import was done (one machine). Samples travel inside JSON (base64), so very large sample sets make big packages; the existing 4 GB package audio path is not used for them.

---

# PK13 — Advanced performance control (WP13)

| Status | Implemented | Automated | Run in app | Hardware | Audible acceptance |
|---|---|---|---|---|---|
| Shared target selector, conflicts | yes | yes | panel renders | n/a | n/a |
| Performance Sessions | yes | yes | yes (recall, save, restore) | n/a | not judged |
| Launchpad MK2 Keys profile (7 pages) | yes | yes (fake host) | profile loads (7 banks) | **no** | n/a |

**Implemented.**
- *Shared target list* (`performance-keys/targets.ts`, `ui/TargetPicker.tsx`): one searchable list built from the app's own action catalogue (implemented actions only), the Keys parameters and the VDJ global parameters; grouped; continuous-only for macros; forbidden lighting actions never listed. It shows who else already drives a chosen target (other macros, enabled mappings). Used by the macro editor and the mapping editor. MIDI Learn for assigning a *control* to a target remains the existing Learn button on the Keys controller profile page.
- *Performance Sessions* (`packs/sessions.ts`, Sessions panel): a session stores the live setup (Smart Play, beat engine, instrument, follow, key, timing), sound set, keyboard profile, wheel macro, mix (pan, routing, tone, volume), switched-on show mappings and a Launchpad layout name, plus the resources it needs. Save, overwrite, duplicate, rename, favourite, tags, search, export/import, validation, and recall **now / next beat / next bar**. Recall first releases held notes (panic, which also restores macros) and stops running patterns; a missing resource is reported and that part is left alone (never faked); a newer choice cancels a pending one. Six factory sessions: Festival Keys, Vocal Remix, Disco Keys, Ambient Breakdown, Drum Performance, Beginner Easy Play (small patches over the current setup). A recall never starts a sound and never touches lighting outputs; it can switch show control on/off only if the session was saved that way.
- *Launchpad MK2 Keys profile* (`keysActions.ts`, `keysAdapter.ts`, `keysPerformanceProfile`): seven pages (banks) Smart Chords, Scale Performance, Drum Pads, Samples, Arp & Patterns, Instruments & Sessions, Macros; pads call the same Smart Play, zones, beat engine, sessions and macros as the keyboard; LED state shows held, active mode, session, instrument, macro level; Panic on every page (bottom-left pad and last side button). New category "Performance Keys", a written guide, and a factory-list entry (the one existing test that lists every factory profile gained the new id at the end; no other expectation changed). Existing Launchpad profiles and the DDJ-SB layer are untouched.

**Macros.** The existing engine already has several targets per macro, ranges, curves, invert, smoothing, restore/hold/spring release, staged actions with beat/bar quantisation, ownership and conflict reporting, and the corrected overlapping-macro restore. **No toggle mode was added.**

**Targeted tests.** `performance-keys-sessions.test.ts` (sessions: factory needs exist, CRUD/search, release-before-apply, missing parts reported, beat/bar and "newer wins", file export/import, partial live merge, needs listed once); `performance-keys-av.test.ts` (target list safe/searchable, claimants); `launchpad-keys.test.ts` (9: pads, availability without the service, profile shape and registered actions, no lighting actions, adapter and held-note tracking); existing Launchpad suites re-run.

**Limitations.** No Launchpad hardware, and no simultaneous DDJ-SB + UMX25 + Launchpad session was run (the three use separate MIDI owners and the existing tests exercise Launchpad beside a simulated DDJ-SB; nothing ran all three). The on-screen Launchpad shows the new profile through the existing renderer (no separate extended display was built). Session recall timing on the beat uses the existing 15 ms poll for the bar line, like macros.

---

# PK14 — Instrument and Performance Pack manager (WP14)

| Status | Implemented | Automated | Run in app | Hardware | Audible acceptance |
|---|---|---|---|---|---|
| Pack install / update / switch off-on / remove | yes | yes | yes (isolated Electron, macro pack) | n/a | n/a |
| Licence, provenance, compatibility, pack dependencies | yes | yes | not run | n/a | n/a |
| Multisample instruments | yes (engine + editor) | yes (pure choice) | editor renders | n/a | **no** |

**Implemented.**
- `PackManager` (`packs/manager.ts`): a pack is a bundle with `PackMeta` (id, name, version, author, description, licence name/text/url, provenance, `minApp`, `dependsOn`). Preview says install / update / same / downgrade / incompatible and lists missing pack dependencies and resources. A licence must be accepted before install. The bundle is kept in an **IndexedDB pack store (user data, not the app install)**, so a pack can be switched off (its resources leave every list; edited ones stay) and on again, and large packs never enlarge the install. Update removes what the pack installed, then installs the new version under the same ids, so sessions that use them keep working. Remove keeps anything you changed and refuses (listing what needs it) while another resource still depends on the pack's items, unless forced. Identical resources you already had are not owned by the pack, so removal never deletes them. Storage is reported per pack and in total; the same sample content is never imported twice.
- *Packs panel* and *"As a pack"* option in Share and import (author, version, licence for a pack of your own).
- *Multisample instruments*: Pitch Play sets can have layers `{sample, root, key range, velocity range, gain}`. The engine picks by velocity then key range, nearest root; with no layer in range it uses the nearest-root layer for that velocity; a note with no layer for its velocity is silent. Layers replace the single sample. Editor in the Keys → Remix area (user sound sets only). Independent time/pitch (WP10) is not prepared for layers; they play classic.
- *No marketplace*: only local files. Size on disk: none added to the install (see PK15).

**Targeted tests.** `performance-keys-packmanager.test.ts` (10): install and ownership, licence/plain-bundle/newer-app/pack-dependency refusals, action kinds, in-place update, switch off/on and blocking, removal keeping edits and blocked by dependants, persistence, layer choice, layer playback rate, layer cleaning.

**Limitations.** Pack **signing and checksum verification are not implemented**: provenance and licence are what the author wrote, not verified. No pack browser online. Switching a pack off while a session using it is saved is blocked, not worked around. Pack store (IndexedDB) was exercised only through the in-memory fake in tests and through the isolated app in the same Electron process; a restart round trip of the store was not run. No real third-party pack exists to try.

---

# PK15 — Final consolidated report (WP10–WP15)

Written for review. Nothing below is committed, pushed, tagged, released or built over `dist/`.

## Status in four parts
| | Result |
|---|---|
| **Implementation** | WP10–WP14 are built (see PK10–PK14). WP15 (acceptance, measurements, build, documentation) is done as far as it can be without hardware or listening. |
| **Automated verification** | `tsc --noEmit` clean. Full Vitest run (PowerShell, once): **290 of 291 files passed, 4098 tests passed, 4 skipped**. The one file, `remote-r21.test.ts`, lost its worker process mid-run (exit code 3221226505, a native crash under full-suite load, not a test failure); it **passes alone (10/10)** on re-run. New this extension: 97 tests in 8 files (remix 25, studio 16, packs 11, sessions 10, av 11, launchpad-keys 9, packmanager 10, short perf group 5). One existing test's expected list gained the new Launchpad profile id at the end; no test was removed, weakened or disabled. |
| **Physical verification** | No keyboard, Launchpad, DDJ-SB or lighting hardware was used for WP10–WP14. In a **throwaway Electron** (new main process bundled to a scratch folder, scratch user data, Vite on another port; your running app, `dist/` and `dist-electron/` untouched): all new panels render without error; Keys audio recording wrote two valid 48 kHz 16-bit stereo WAVs through the new main-process writer, read back through the new read IPC and opened in Production Studio with aligned audio, MIDI and markers; remix prepared 49 pitch variants in the Worker in ~3.6 s and a played note used one; sessions recalled, saved and restored; a pack installed, switched off, on and removed; the Launchpad Keys profile loaded with 7 banks; the Virtual Stage window opened and drew. My two probe recordings were removed from the Recordings folder again afterwards. |
| **Audible acceptance** | **None.** Nothing was judged by ear. Measured only: stretch/shift output duration and frequency within tolerance (tests), and that sounds were non-silent (peaks 0.09–0.30). |

## Completed / incomplete features
* Complete in code: WP10 remix, stem/region capture; WP11 audio recording, Studio hand-off and publishing; WP12 bundles/packages, Show Designer clips, mapping editor, Virtual Stage link; WP13 sessions, shared target list, Launchpad Keys profile; WP14 pack manager, multisample layers.
* **Not done / only partly:** macro toggle mode; MIDI Learn is the existing control-learn (no new learn for macro targets); no separate extended on-screen Launchpad display (the existing virtual Launchpad shows the new profile); Unified show packages do not embed Keys resources; pack signing/verification; independent time/pitch is not applied to multisample layers; real stem capture not exercised; no cross-machine import; Show Designer UI not driven by hand.

## Version, Git, checkpoint
Version stays **0.1.84** (no `package.json` change since the checkpoint). Checkpoint commit for WP0–WP9: `8f9f744` on `main`. Uncommitted now: 34 modified tracked files and the new files for WP10–WP14 (sources under `src/performance-keys/{packs,record,sampler}`, `src/controllers/launchpad/keys*.ts`, `src/ui/PerformanceKeys{Audio,Mapping,Packs,Remix,Sessions}.tsx`, `PublishToKeys.tsx`, `TargetPicker.tsx`, eight test files, four new docs). Unrelated untracked `docs/testing/*` folders were left alone. Nothing is staged.

## Size and build
* Isolated renderer build: `C:\Users\balembic\AppData\Local\Temp\claude\s\432031762384\scratchpad\pk-build-final` — **37.6 MB** vs 37.1 MB for the WP0–WP9 build (+0.5 MB, including the remix Worker). The main process was bundled to a scratch folder for the in-app check only and is not a deliverable.
* No new npm dependencies, no licence changes. Packs, samples and the pack store live in user data (IndexedDB/localStorage), not in the install.
* Windows only was exercised. The new code uses no OS-specific API (Electron path/IPC, IndexedDB, Web Audio, Worker); macOS is untested.

## Short measurements (software only; no audio device, no MIDI hardware)
Single pass, serial perf group: offline stretch + shift of 5 s stereo: 347 ms (14× real time); show mappings, 8 per event: p95 0.004 ms; multisample choice over 64 layers: p95 0.003 ms; 500-resource bundle build + preview + install: 10 ms; Launchpad pad note on+off: p95 0.0004 ms. All far inside the 2 ms processing budget. **Physical and audio-output latency were not measured**; the earlier measured output latency of about 50 ms still misses the 20 ms goal.

## Defects found and fixed during this run
* WAV payload round trip was not stable (quantising twice drifted by one step, so re-importing a sample looked "different" and duplicated it): encode now rounds and decode is symmetric.
* An early draft of the show timer would have been declared twice; merged into the existing show timer.
* `keysAudio` is now stopped on window unload.

## Remaining acceptance and next steps
See `docs/PERFORMANCE_KEYS_ACCEPTANCE_REGISTER.md`. Highest value next: (1) a normal build and restart so your app has the new main process, (2) a hardware pass with the UMX25 and Launchpad, (3) a listening pass on stretch/pitch/formant, (4) your decisions on the open items there (pack signing, Unified show package embedding, macro toggle mode).

**Not ready for release.** I have stopped here for your review, as instructed: no commit of the extension, no production build, no release.

---

# PK16 — WP16 UI/UX redesign checkpoint (WP16A–WP16F)

Status in four parts. **Implementation:** built. **Automated verification:** passed (below). **Physical verification:** none (no hardware used). **Audible acceptance:** none. Uncommitted; nothing pushed, published or released.

## What changed
The single long-scrolling Performance Keys page is now a workspace shell (`src/ui/PerformanceKeysWorkspace.tsx`, new `src/ui/pk/`). Engines are untouched (one read-only method, `RhythmEngine.beatInBar()`, was added for the beat display). Panels from WP1–WP15 were re-homed, not rewritten, so every setting, profile, resource and integration still works.

| Piece | Where | Real data behind it |
|---|---|---|
| Context bar | `pk/ContextBar.tsx` | Musical context service (followed deck/track, key, confidence, BPM, key source), deck clock beat, controller list, active session, Panic |
| Ten tabs | `pk/layout.ts`, shell | Live, Smart Play, Instruments, Rhythm, Remix, Recording, Visuals, Sessions, Packs, Settings; arrow-key navigation |
| Resource browser | `pk/ResourceBrowser.tsx` | Instruments, sessions, patterns, sampler setups, samples, takes, show presets, packs, profiles by tab; search, favourites, click or drag onto the workspace |
| Keys mixer | `pk/KeysMixer.tsx` | The one real keys channel: fader, measured meter and clip, pan, mute, CUE (headphones-only routing), output routing, bass/treble, per-layer levels |
| Keyboard dock | `pk/KeyboardDock.tsx` | Sounding notes, followed-key scale and root, split-zone colours, pitch and mod wheels, octave, computer keys, 25/37/49/61 keys |
| Layout memory | `pk/layout.ts` | Tab, panel sizes, side-panel visibility, collapsed panels, interface scale, Live layout; defensive load |
| Live | `Workspaces.tsx` | Easy / Professional / Custom layouts over 8 panels |
| Smart Play | `pk/ChordPads.tsx` | Diatonic chord pads for the followed key, sevenths, bass, inversions, fingering diagram; existing progression and voicing panels |
| Instruments | `pk/SynthEditor.tsx` | Draggable ADSR graph, filter response graph, oscillator waveform buttons and knobs, all editing real layer data (factory sounds are copied first) |
| Rhythm | `pk/RhythmViews.tsx` | Step sequencer with playhead and velocity; drum lane grid with layer switches |
| Remix | `pk/WaveformEditor.tsx` | Large waveform with draggable slice markers; equal/hit/beat slicing |
| Settings | `PerformanceKeysSettings.tsx` | Devices, control tiles with live values and MIDI Learn, parameters as knobs, profiles, MIDI monitor, split zones, audio diagnostics |

Also: `App.tsx` now opens Performance Keys with the lower pane maximised, like Lighting and VDJ Studio ("Show decks" restores them). Without this the DJ stage left the workspace too little room.

## Deviations from the mockups (and why)
- Global header, logo, navigation and deck strip are the app's own, as instructed.
- **Mixer:** the mockup's Instrument/Chords/Drums/Samples/Master strips do not exist in the engine: everything sums into one keys channel. Shown honestly as one strip plus layer levels. No Solo (nothing to solo against). No Master strip (the deck master is not this module's).
- **Modulation matrix, LFO, per-instrument chorus/overdrive/room-size controls, aftertouch routing:** no engine support. Not drawn. Reverb, delay and FX mix are the existing parameters, shown as knobs.
- **Sessions** are a list with the existing recall/duplicate/update controls, not the mockup's thumbnail cards (no thumbnails exist). **Packs** keep the existing manager; no download progress, storage-drive bar or "available packs" because there is no marketplace.
- **Recording:** MIDI piano roll is the existing editor, opened from a take's Edit button; there is no multitrack audio waveform view, take comping or overdub. Audio take recording, exports and Production Studio hand-off are the WP12 ones.
- **Remix:** the mockup's stem buttons, Time-Stretch and Formant controls are in the existing Remix panel, not repeated as a toolbar. No ping-pong or play-direction switch beyond the setup's existing reverse options.
- **Visuals:** no new embedded 3D stage or VDJ video preview. The existing lightweight Virtual Stage preview opens from its panel. Show-designer timeline is not drawn in this workspace.
- **Settings:** UMX25 and Launchpad are not drawn as hardware pictures; controls appear as tiles built from the profile, with live values. The Launchpad grid is managed in its own Settings area.
- **Detachable panels:** not built (panels collapse and resize; side panels hide). Detaching needs a second window and shared state, which is a substantial piece of work.
- Functional colours follow the brief: blue instruments, green Smart Play, amber rhythm/remix, purple arpeggiation, pink/red recording and show.

## Tests (proportionate, as asked)
- `tsc --noEmit`: clean.
- `tests/performance-keys-ui.test.ts`: 9 new tests (tab order, damaged-data fallback, size clamping, restart persistence, refusing storage, subscribe/reset, Easy ⊂ Professional, beat position).
- `tests/performance-keys*` and `tests/launchpad-keys*`: 17 files, 389 tests pass. No existing test was changed or weakened. A full-suite run was not repeated, as instructed.
- Isolated Electron (scratch profile, real new main process, the user's app untouched): all ten workspaces render with no error text. 22 scripted checks: ten tabs; chord pads for A minor; pad makes sound; MIDI note lights and clears the on-screen key; scale and root highlight; drums keep running after visiting all ten tabs; keyboard resize and collapse persist; mixer hide/show; mute/unmute; step edit saves a user pattern; envelope edit makes a user copy; waveform draws and a click adds a slice; Easy 5 vs Professional 8 panels; Custom checklist; browser click selects an instrument. (One of the 22 reads as a failure only when the script is run twice against the same profile, because the second run edits the already-copied pattern in place.)
- Screenshots of all ten: `docs/testing/pk/wp16/pk-*.png`.
- Isolated renderer build: 37.82 MB versus 37.62 MB before (+0.2 MB: about 50 KB JS and 15 KB CSS, plus source maps). No new dependencies. `dist/` and `dist-electron/` untouched.

## Outstanding
- All earlier hardware, listening, macOS and release-acceptance gaps remain (UMX25 + Launchpad + DDJ-SB together, audible checks, audio latency re-measure).
- Not tested: touchscreen, interface scale other than 100%, windows below about 1200 px wide, a real deck playing (the beat indicator and chord pads were exercised with a manual key and no deck).
- The Live "Easy" layout's contents were chosen by me; adjust to taste.
- Panels still containing older native controls (sliders, selects): the Rhythm and Remix panels inherited from WP4/WP10, Sessions and Packs lists.

## Architectural notes
- Layout memory lives in `localStorage` (`dbdj.pk.layout.v1`) and is never exported or packaged.
- Engines stay in the app object, so tab changes never stop sound, patterns or recording (checked).
- Drag-and-drop uses one shared pick function for browser clicks and drops, so both paths do the same thing.

## Version
Repository is 0.1.84 (released). Suggest 0.1.85 for this redesign. Not changed; no commit, push, tag or release.

# PK17 — Completion and stabilisation (WP17A–F)

Written 2026-12-30. Baseline: local checkpoint commit `d1bc916` (package version 0.1.85, **not tagged, not pushed**). Everything below is **uncommitted** on top of it. Screenshots: `docs/testing/pk/wp17/`.

| Status | Result |
|---|---|
| **Implementation** | Built as listed below. Items marked "not built" in the gaps section are not done. |
| **Automated verification** | `tsc --noEmit` clean. Full Vitest run once: **300 files, 4149 passed, 4 skipped, 0 failed** (152 s). Isolated renderer build 38.0 MB (+0.2 MB vs WP16, no new dependencies); `dist/` untouched. |
| **Physical verification** | **None.** No UMX25, Launchpad MK2, DDJ-SB, DMX fixture or microphone was used. |
| **Audible acceptance** | **None.** Nothing was judged by ear. Audio behaviour was measured only (meters, offline renders). |

## WP17A – Stabilisation
- Lighting "Which lights respond" table: now also flags an RGB fixture whose colour is black (the real cause of the PARs staying dark), and a **Set selected fixtures to white** button was added. Verified in a throwaway Electron (3 fixtures patched in a scratch profile, unarmed): black PARs show ✖ with the reason, the button sets red/green/blue to 100 % and the rows turn ✔.
- All ten workspaces opened three times over in the throwaway Electron with no error text, JS heap +2 MB over the loop, ~61 fps idle on Live, worst frame 43–79 ms on a tab switch (development build; unminified).

## WP17B – UI completion
- **Floating panels:** every panel has a detach/dock button. A detached panel is a free-floating window inside the workspace: drag by its header, resize by the corner, position and size remembered; the grid keeps a "floating" stub. It is visible only while its workspace tab is open (not an operating-system window; the app denies extra windows in the main process).
- **Session cards:** Sessions workspace shows a card per session with nine lit/dark facets (Smart Play, Rhythm, Instrument, Sampler, Zones, Macros, Mix, Visuals, Launchpad) drawn from the session's real contents, plus recall (with the beat/bar timing choice) and favourite.
- **Hardware maps (Settings):** a keyboard diagram drawn from the selected keyboard profile (wheels, slider, knobs, buttons, keys; live values and held notes; click a control to MIDI-Learn) and a Launchpad MK2 diagram for all seven Performance Keys banks from the factory profile. Both are schematic layouts arranged by control type, not photographs, and the Launchpad one shows the factory layout rather than your edits.

## WP17C – Instruments and mixer
- **Per-source mixer:** Synth, Sampler, Drums and Transitions each have their own fader, mute, solo and headphone cue, feeding the existing KEYS MASTER strip. Real Web Audio nodes; meters read the signal after mute/solo; persisted. Cue is a post-fader send to the DJ headphone output and says why it is refused when there is no headphone output. Checked live: muting the synth strip took its meter to 0, restoring brought it back, lowering the fader lowered it.
- **Modulation:** each instrument can have two free-running LFOs (sine/triangle/square/saw, 0.05–20 Hz) and up to eight routes from LFO 1/2, velocity, mod wheel or key pitch to filter cutoff, resonance, pitch, loudness or pan. Editor under the Instruments synth editor. Checked in offline renders: tremolo route raises level variation from 2.2× to 5.4×; mod wheel → cutoff −100 % darkens the tone (brightness 0.009 vs 0.033); velocity → loudness louder at velocity 100. Old presets have no modulation and are unchanged.

## WP17D – Remix and recording
- **Take comping:** Recording workspace → "Multitrack audio and take comping": choose up to six audio takes, see each one's real waveform (read back from the recorded WAV), line them up on their MIDI start, nudge in ms, drag a stretch and "Use in comp" so that stretch plays that take; equal-power crossfades; audition; add to the sampler library; save as WAV. Checked with two real recordings made in the throwaway Electron.
- Independent pitch and time-stretch already existed (WP10: WSOLA time-stretch, resample pitch shift, PSOLA formants, prepared in a background worker; a note whose variant is not ready plays the classic way). **A streaming real-time stretcher was not built.**

## WP17E – Audiovisual integration
- The full Virtual Stage (the same component as Lighting → Virtual Stage) is embedded in Visuals behind a "Show the full Virtual Stage here" switch (off by default, so it costs nothing otherwise). Rendered in the throwaway Electron with a 3D canvas. The existing mapping, lighting and VDJ paths are reused, not duplicated.

## WP17F – Performance and latency
- **Reported:** Web Audio reports 10 ms base + 40 ms output ≈ **50 ms** on this PC. Trying `interactive`, `balanced`, `0`, `0.005`, `playback`, `0.02` gave the same 10/40 ms floor (or worse), so the app's `interactive` setting is already the best this Windows shared-mode path allows. The brief's <20 ms is not reachable through Web Audio here; it needs an exclusive-mode/ASIO path the Chromium audio stack does not offer.
- **Measured (software only):** notes start at the audio clock immediately (no extra scheduling lead); note-on cost ≈ 0.1–0.4 ms; onset jitter 0.01 ms (offline).
- **Measure it yourself:** Settings → audio diagnostics → **Measure real latency (loopback)** plays five clicks through the Keys output and records them on your default input (microphone next to a speaker, or a cable). It reports the round trip and half of it as an *estimate*. The analysis is unit-tested against a synthetic delay; the live microphone path was **not** run (no input hardware used).

## Remaining gaps
- Floating panels are not separate OS windows and are only visible on their own tab.
- Streaming real-time time-stretch; stretch/formant quality unjudged by ear.
- Comping assumes takes start from the same point (nudge otherwise); no crossfade-curve editing, no punch-in recording, no per-lane volume.
- Modulation: LFOs are free-running (no per-note retrigger or tempo sync); no envelope sources; destinations limited to five.
- Per-source cue is a post-fader send; no pre/post choice.
- Hardware maps are schematic; the Launchpad map is the factory profile.
- Not verified: UMX25, Launchpad, DDJ-SB, lighting hardware, microphone loopback, touch, scales other than 100 %, narrow windows, macOS, listening.

## Manual hardware acceptance checklist
1. **UMX25 diagram:** Settings → Keyboard map: press keys (they light), move both wheels, the slider, all knobs and B1–B6 (values move). Click a knob, move it: MIDI-Learn assigns it.
2. **Launchpad MK2:** Settings → Launchpad map: step through the seven banks and confirm pad labels match what the real Launchpad does (note, drum, sample, session, macro). Report any mismatch.
3. **Mixer:** play Smart Play + drum machine + a sample. Mute, solo and fader each strip and listen; **C** on a strip with the DDJ-SB headphones: that source only in the cue.
4. **Modulation:** Instruments → add route LFO 1 → Filter cutoff +50 %, play a held chord; mod wheel → pitch; check it sounds as labelled and stops cleanly when notes end.
5. **Latency:** Settings → Measure real latency, with a microphone by a speaker at low volume; record the figure.
6. **Comping:** record three audio takes of the same part, comp them, audition, add to the sampler, play it on the keys.
7. **Lighting:** Visuals → "Which lights respond": every real fixture ✔; press **Set selected fixtures to white**; with output armed *by you*, play keys: the PARs follow velocity.
8. **Virtual Stage:** tick the embedded stage; it mirrors the rig while you play.
9. **Floating panel:** detach the step sequencer, resize, switch tabs and back; dock it.
10. **Sessions:** recall cards on the beat and bar; confirm the instrument, macros and visual mappings change.

# PK18 – WP18 final feature completion and acceptance (built 2026-12-30; uncommitted on top of local checkpoint cb71482 / 0.1.86)

**Status in four parts.** *Implementation:* every WP18A item is built. *Automated verification:* tsc clean; full Vitest 301 files, 4164 passed, 4 skipped, 0 failed; isolated renderer build 38.1 MB (+0.1 MB; `dist/` untouched). *Physical verification:* none (no UMX25, DDJ-SB, Launchpad, microphone loopback, second monitor, macOS). *Audible acceptance:* not done. **Not release-ready** while the hardware, listening and macOS gaps below remain.

## WP18A – Remaining features
- **Streaming time-stretch (live engine).** `sampler/stretchCore.ts` is a streaming granular WSOLA/overlap-add core (Hann grains, correlation search, zero look-ahead, no allocation in the audio block) run in an AudioWorklet (`pk-stretch-processor.ts`, a single self-contained 3.3 kB file in the production build). Tempo and pitch are independent and can be changed while a note sounds. Remix → **Engine: Prepared / Live**. *Prepared* (the WP10 background-rendered variants with WSOLA) stays the default and the fallback; *Live* is used only when chosen and the worklet loaded. Verified through the real worklet in an OfflineAudioContext: tempo 1/pitch 0 → 440 Hz in 1.0 s; tempo 0.5 → 440 Hz in 1.99 s; +12 semitones → 880 Hz in 0.99 s; tempo 2 and −12 → 220 Hz in 0.53 s; sampler plays with `livePlays` counted. **Not judged by ear.**
- **Detachable panels as OS windows.** The ↗ button opens a panel in its own window (`window.open` about:blank child, content portalled from the same renderer so state is shared); ⧉ still floats it in the app, ⤓ docks, ⇄ moves it to the next monitor (uses the browser's multi-screen API when permitted; otherwise says so). Window bounds are remembered per panel. Verified in a throwaway Electron: real OS window, styled, survives tab switches, clicking a step in the popup changed the main app's stored pattern, closing restores the docked panel. **Multi-monitor not verified (single display). Needs the app rebuilt** (main-process `setWindowOpenHandler` change; it only allows `about:blank` windows named `pkx-panel-*`).
- **Punch-in and per-lane volume/mute.** Comping lanes have a volume slider (0–150 %) and Mute (applied to audition and to the rendered comp; muted lanes keep their regions). **Punch in over selection** plays the comp with up to 2 s lead-in, records the Keys output (the chosen source tap) over the selected stretch, adds the result as a new lane and makes it the comp for that stretch. Verified end to end in the throwaway app (recorded, new lane, region set); the placement adds the measured capture-start latency and the lane can be nudged. It records the Keys graph, not a microphone.
- **Tempo-synced LFOs.** Each LFO is Free (Hz) or Synced to 4/1 … 1/32 incl. triplets; synced LFOs follow the same tempo as the beat engine (deck tempo; 120 BPM when none), refreshed every 0.4 s, retuned smoothly. Unit-tested (rate maths, fallback, sanitising). **Not heard.**
- **Review of WP0–WP17 gaps.** Closed: no-streaming-stretch, floating-only-in-app, no punch-in, no per-lane volume, no LFO tempo sync. Still open (by design or needing hardware): per-note LFO retrigger and envelope mod sources; per-source cue is post-fader only; hardware maps are schematic; stretch quality unjudged.

## WP18B – Performance and usability
- **Low-latency alternatives (investigated, engine not replaced).** Web Audio reports 10 ms base + 40 ms output ≈ 50 ms here. Every `latencyHint` (interactive, balanced, playback, 0, 0.005, 0.02) gave the same or worse, so the output floor is the Windows shared-mode device buffer, not the app. Options considered: *WASAPI exclusive / ASIO* – not reachable from Chromium Web Audio; would need a native addon (large install, new risk), rejected for now. *AudioWorklet synth* – lowers main-thread jitter but not device latency; current note-on cost is already ≈ 0.1–0.4 ms. *Different output device or a USB audio interface with its own low-latency Windows driver* – the realistic gain, and the diagnostics now say so. *Hardware monitoring on the keyboard* – not applicable to the UMX25. Conclusion: no engine change; keep measuring and guiding.
- **Latency diagnostics.** The loopback result now has a plain-language verdict (tight < 20 ms, good < 40, noticeable < 80, high) and concrete steps: wired/USB output, close other audio programs, disable audio enhancements, 48 kHz device format, jitter and noise-floor warnings, partial-click warnings, and a comparison with the browser's reported figure. Tested (`adviseLatency`).
- **Visual consistency and scaling.** All ten workspaces were rendered at 1100×700, 1600×960 and 2400×1200 at interface scales 80 %, 100 % and 140 %: no page-level horizontal overflow, no errors. **Found and fixed a WP16 bug:** at any scale other than 100 % the Performance Keys workspace did not fill its area (height `calc(100% / scale)` combined with the `zoom` property; at 140 % about 30 % of the window stayed empty). Also capped the keyboard strip at 28 % of the workspace so panels keep room on short windows. Cosmetic: at 140 % in a 700 px-high window the OCTAVE label crowds the pitch/mod wheel labels.
- **Integration.** With Performance Keys running in the throwaway app every top-level area (DJ Deck, Library, Mashup, AI Set Studio, Production Studio, Learn, Audio Sources, Lighting, VDJ Studio, 2/4 deck, settings and tools pages) opened without errors (VDJ Studio shows two ordinary notices); the PK ↔ lighting, Virtual Stage and Production Studio hand-offs were exercised in earlier packages. No physical DJ-deck, Show Designer or live-output test.

## WP18C – Acceptance preparation
Interactive checklist: `docs/testing/pk/wp18/HARDWARE_ACCEPTANCE.md` (UMX25, DDJ-SB, Launchpad MK2, combined controllers, headphone routing, audible quality, lighting, latency; each with expected result and Pass/Fail/Notes). Everything possible without hardware is listed above.

## Remaining gaps
- No hardware ever tested (UMX25, DDJ-SB, Launchpad MK2, DMX/lighting fixtures), no microphone loopback figure, no second monitor, no macOS, no listening judgement of stretch, synth, LFO sync or comp quality.
- The user's installed build has none of WP17 or WP18 until rebuilt; the pop-out needs the rebuilt main process.
- Nothing committed for WP18; no push, tag or release.

## Screenshots
`docs/testing/pk/wp18/`: `pk-live|smart|instruments|rhythm|remix|recording|visuals|sessions|packs|settings.png`, `pk-narrow-1.4.png` (1100×700 at 140 %), `pk-lfo-sync.png`, `pk-comp-punch.png`.

# PK19 – WP19 hardware acceptance and final refinement (built 2026-12-30; uncommitted on top of local checkpoint e6f9d72 / 0.1.87)

**Status in four parts.** *Implementation:* every WP19 item that does not need physical hardware is built. *Automated verification:* tsc clean; Performance Keys tests 27 files / 440 passed (new: acceptance 7, monitors 5); isolated renderer build 38.2 MB (+0.1 MB), `dist/` untouched; no full-suite repeat (WP18's full run was 301 files / 4164 passed; since then only Performance Keys files changed). *Physical verification:* none. *Audible acceptance:* none. **Not release-ready**; no acceptance is claimed.

## Accept WP18 and checkpoint
Repository checked (28 changed paths as reported, tsc clean). Version bumped to 0.1.87 and committed locally as **e6f9d72** (not tagged, not pushed). WP19 work is uncommitted on top of it.

## Reconciliation of WP0–WP18 reports
Closed since the original reports: no streaming stretch (WP18), floating panels not OS windows (WP18), no punch-in / lane volume (WP18), no LFO tempo sync (WP18), "Performance audio is not recorded" (WP11), "Virtual Stage not live" (WP17), "Show Designer clips not driven in the UI" (**driven now**, below), page scaling (WP18/19). Still open and **needing you**: all hardware passes (UMX25 feel, DDJ-SB, Launchpad, combined), headphone cue, measured latency, listening (stretch, instruments, LFO sync, comp, punch-in), real fixtures, second monitor, macOS, a cross-machine pack import, real stem capture. Still open by design: accompaniment plays on one instrument (no per-part instruments), Smart Play follows "master"/named deck (no "selected deck"), phrase = 16 beats from grid start, per-source cue is post-fader only, no pack signing. The consolidated register is updated (`docs/PERFORMANCE_KEYS_ACCEPTANCE_REGISTER.md`).

## What was built
- **Hardware Acceptance workspace** (Settings, top): 30 guided tests in 12 sections (UMX25, DDJ-SB, Launchpad MK2, combined controllers, MIDI mapping, headphone routing, audio latency, instrument quality, time-stretch, recording/comping, audiovisual integration, windows/monitors) reusing the WP18 checklist, each with **Do / Expect**, automatic readings beside it, and manual **Pass / Fail / Skip + Notes**, kept on this computer, with Copy / Save report. **Run diagnostics** captures: UMX25 / DDJ / Launchpad by port name, keyboard profile (warns if a UMX25 is not on its profile), audio state and sample rate, reported latency plus the saved loopback measurement, live-stretch worklet, desktop recorder, screens, pop-out test result, fixture count, lighting armed state (read only), show control, Production Studio items. **Test pop-out window now** opens a throw-away window, checks content, copied styles and linkage to the app, and closes it. Automatic readings never tick a physical or listening test (tested). Lighting is never armed or changed.
- **Pop-out recovery and monitors:** window position is checked against the connected screens (`monitors.ts`, tested incl. a left monitor with negative coordinates, a disconnected monitor and oversize windows); a window remembered on a missing monitor opens on the primary one. The screen list comes from the desktop app's read-only display list (the browser multi-screen permission is refused in the app). ⇄ cycles monitors, or says plainly that only one is available.
- **Cosmetics:** keyboard side controls (pitch/mod wheels, OCTAVE, computer-keys, key count) no longer overlap at 140 % in a 700 px window (screenshot `keyboard-1100x700-140.png`); dock has a minimum height.
- **Beginner usability:** a dismissible four-step **Quick start** strip on Live with live ticks (keyboard found, sound ready) and buttons to the right tabs, restorable in Settings. An accessibility audit of all ten workspaces found five unnamed or untooltipped controls (waveform "Sq"/"Tri" buttons, two root-note −/+ buttons, three search boxes); fixed, and segmented controls now show their label as a tooltip. Factory content reviewed: 28 instruments, seven sessions (including **Beginner Easy Play**), UMX25 profile auto-selected (confirmed on the connected UMX25: "factory.behringer-umx25").
- **Documentation:** `docs/PERFORMANCE_KEYS_USER_GUIDE.md` has a new five-minute quick start and workspace map; `docs/testing/pk/HARDWARE_TESTING.md` is the step-by-step hardware instruction sheet.

## Verification in the throwaway Electron (isolated profile; not your app)
- Hardware acceptance panel renders; Run diagnostics saved 15 readings (the UMX25 plugged into this PC was seen as connected with its factory profile; DDJ-SB and Launchpad correctly "not found"; audio ready 48 kHz; live-stretch worklet loaded; recorder available; 3 fixtures, not armed); results persist.
- **Pop-out test passed:** window opened, drew content, styles copied, linked to the app, closed. **Multi-monitor not verified: this PC reports one display.** The placement and recovery logic is unit-tested only.
- **Show Designer:** a Keys session clip was added to the timeline in the UI and assigned (7 sessions offered; "Festival Keys" selected). First time this was driven in the UI.
- **Production Studio:** "Open in Production Studio" on a take with audio opened it ("Opened… Keys output (as sent to master)").
- Every top-level area, all ten workspaces at three window sizes and three scales: no errors (WP18); Lighting, VDJ and Virtual Stage hand-offs were exercised in WP12/WP17 and not re-driven physically.

## Low-latency options (investigated again, no engine change)
The output path is the limit: Web Audio reports 10 ms base + 40 ms output ≈ 50 ms here and no `latencyHint` improves it. Practical options, in order: (1) a USB audio interface or the DDJ-SB's own driver with a small buffer, then re-measure with the loopback test; (2) set the device to 48 kHz and turn off Windows audio enhancements (the diagnostics now say this); (3) avoid Bluetooth; (4) a native exclusive-mode (WASAPI/ASIO) output would be the real fix but means a native addon (install size, risk): **not undertaken**; worth deciding only if the measured figure is too high on your best device.

## Remaining gaps
All physical and listening acceptance (see above), second monitor, macOS, real fixtures. The installed app has none of WP17–WP19 until rebuilt. Nothing committed for WP19; no push, tag or release.

## Screenshots
`docs/testing/pk/wp19/`: `hardware-acceptance.png`, `quick-start.png`, `keyboard-1100x700-140.png`, `show-designer-keys-clip.png`, `production-studio-from-take.png`.
