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
