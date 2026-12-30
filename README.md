# Donkey Billabong DJ

A cross-platform (macOS / Windows / Linux) two-deck DJ application, built around hardware control. The first target controller is the **Pioneer DDJ-SB**.

React + TypeScript UI · Electron desktop shell · Web Audio / AudioWorklet engine · Web MIDI controller engine · normalised controller mappings with a **Mixxx mapping importer**.

> **Status: Phase 1: hardware + audio proof of concept.** The interface is deliberately utilitarian until the DDJ-SB → app → audio path has been proven on real hardware. See [docs/HARDWARE-TEST-PLAN.md](docs/HARDWARE-TEST-PLAN.md).

## Quick start

```bash
npm install
npm run dev        # desktop app with hot reload
npm test           # unit tests
npm run smoke      # launch, self-check, print a health report
```

Loading music:

- **⏏ LOAD…** on a deck (or click an empty deck's title) opens a file picker.
- **Drag files or folders** from Explorer or Finder onto a deck to load them there, or onto the library to add them.
- Library → **+ Add files… / + Add folder…**, then double-click a row, drag it onto a deck, or use the **→ A / → B** buttons.
- DDJ-SB: turn the browse encoder, then press **LOAD A/B**.

Streaming: Library → MUSIC → **Spotify** or **Apple Music** walks you through connecting your account. **Smart Match** then finds each Spotify/Apple track in your own library (by ISRC, then title, artist, version and length) and loads *your file*, or the same recording from **Audius** (free, playable in the decks) (see [docs/STREAMING-INTEGRATIONS.md](docs/STREAMING-INTEGRATIONS.md)). **Spotify → Local** turns a Spotify playlist, track or search selection into a local playlist of real files in the same order: it reuses your library, picks up files your converter saves into a watched folder, and can download missing tracks through Audius or your installed spotDL (only download tracks you have permission to), while ready tracks are already playable and queueable in Auto DJ (see [docs/SPOTIFY-LOCAL.md](docs/SPOTIFY-LOCAL.md)).

YouTube: Library → AUDIO SOURCES → **YouTube (yt-dlp)** searches YouTube or opens a pasted link (a video, a playlist or a channel) with your installed [yt-dlp](https://github.com/yt-dlp/yt-dlp), then downloads the audio into your library, straight onto a deck, or a whole playlist into a local playlist. No account is needed. Only download audio you have permission to use (see [docs/YTDLP.md](docs/YTDLP.md)).

## What works now (Phase 1)

- **Laser Studio (LS1, virtual only):** Lighting → Laser Studio adds a pattern library, virtual preview, PES profiles, hardware diagnostics and a central fail-closed laser output gate; no laser emission path exists in this build. See [the guide](docs/user-guides/laser-studio-guide.md).
- **Laser Studio effects and shows (LS2/LS3A, built after 0.1.70, virtual only):** an Effect Builder (presets, layers, keyframes, rehearsal to music) and a song-based Show Designer with a show library. No physical hardware has been tested.
- **Phase L6 creative lighting:** native desktop master-WAV recording; audio-backed semantic performance replay; saved Virtual Stage venues and logical fixture visualisation; an 8×8 Launchpad pixel editor, bounded animations and shared-analysis reactive displays; Lighting Academy; safer external Art-Net ownership; profile favourites/search/recents/pins and five visual-performance profiles. These reuse the existing audio, lighting, analysis and MIDI paths. Physical acceptance remains outstanding; virtual output is approximate. See [Phase L6 architecture](docs/architecture/phase-l6.md).

- **Playlists + Auto DJ:** persistent ordered playlists, multi-select additions, drag ordering, duplication, artwork and a temporary editable Auto DJ queue. Start a playlist to load, analyse, prepare, Sync and crossfade through the existing decks. Manual control pauses automation. See [the playlist and Auto DJ guide](docs/auto-dj.md).

- Electron desktop app (Windows verified by an automated smoke test with real audio output; macOS build configured).
- Two independent decks on a real-time AudioWorklet player: play/pause, CDJ-style CUE (set, return, hold-to-preview), tempo with ±6/10/16%/WIDE ranges, jog nudge while playing, precise jog positioning while paused, vinyl scratching, 8 hot cues, click-to-seek overview waveform (computed in a worker).
- Mixer: gain, 3-band EQ with kills, filter, channel faders, crossfader (3 curves), master, headphone cue/mix on 4-output devices, level meters.
- DDJ-SB auto-detection and hot-plug ("Pioneer DDJ-SB — Connected" / "disconnected — playback continues"), full MIDI mapping (52 physical controls, 200 bindings), LED feedback.
- **Live controller events** feed (`PLAY A`, `JOG A +4`, `TEMPO A +1.7%`, `EQ HIGH A 64`…), **MIDI monitor**, **controller test** screen with a copyable pass/fail report.
- **Mixxx mapping importer**: translates any Mixxx `.midi.xml` into our format. On the real DDJ-SB mapping it translates 183 of 220 controls, all identical to our built-in mapping.
- **STEMS**: real stem separation (vocals, drums, bass, instruments) with a local HT-Demucs model (ONNX Runtime, GPU when available). Per-deck mute, solo and volume, per-stem FX sends, STEM waveform view, DDJ-SB SAMPLER pads and keyboard control, and a content-keyed disk cache with library pre-analysis. See [docs/STEMS.md](docs/STEMS.md).
- Keyboard shortcuts (Space = Deck A play, Shift+Space = Deck B, C/M = cue, 1–4 / 7–0 = hot cues, A/D and J/L = jog, ↑/↓ browse, Shift+←/→ load, Q W E R / U I O P = stems mute, with Shift = solo). General: Ctrl+Shift+↑ expands/restores the bottom panel. Drag the line between the decks and the library (or its EXPAND pill) to resize the library, right down to the bottom of the window; drag above the decks' natural height and the panel slides over them, with the pill turned amber until it is back home (drag down, double-click the line or Esc). In Horizontal and Classic, drag the line under the waveforms to make them taller or shorter (saved per layout and per 2/4 DECK; double-click for automatic). Automatic height shrinks the waveforms when the decks would not otherwise fit, so 4 DECK shows the waveforms, all four decks and a strip of library; anything that still does not fit scrolls, and the line above the library never leaves the screen. Four decks: Ctrl+Shift+D = 2 DECK / 4 DECK, Ctrl+Shift+1 / Ctrl+Shift+2 = left / right controller side to deck C/D and back, Alt+1…4 = focus deck A–D, Shift+L = load into the focused deck (Ctrl = Cmd on macOS; see Tools → Shortcuts, and rebind workspace shortcuts in Settings → Four decks).
- **Four-deck performance engine**: four independent decks with a 2 DECK / 4 DECK switch that never interrupts playback. Decks C/D can be full, compact or slim. The four-channel mixer has an A / THRU / B crossfader assignment on each channel, and decks are colour-coded blue, orange, green and purple. Four stacked waveform lanes, DDJ-SB deck layers (SHIFT + KEY LOCK) with soft takeover, a shared master clock and independent headphone cue on each deck. See [docs/architecture/four-deck-performance-engine.md](docs/architecture/four-deck-performance-engine.md).
- **Novation Launchpad MK2** (alongside or instead of the DDJ-SB): automatic detection with an identity check, RGB LED feedback from the app's real state, a DJ Performance profile (8 hot cues and ⅛–16-beat loops for decks A/B, play/cue/sync/loop exit; bank 2 = decks C/D), a Sampler Performance profile (all 64 Sampler slots), a Virtual Launchpad that uses the same mappings, a mapping editor with custom profiles, import/export and lock, and a Hardware Diagnostics profile. Phase L1 adds Launchpad lighting control for DJ Lighting: Lighting Performance, Colours, Dimmer, Scenes and Diagnostics profiles — fixture groups, colours and palettes, levels, scenes, the existing sound-to-light effects, blackout, preview, output arming and a maximum-output limit. Phase L2 adds lighting effects in time with the music (latched or held), fixture parameters (colour wheels, gobos, prism, zoom, focus, UV, amber, colour temperature), calibrated moving-head positions and patterns, effect and position presets, and Lighting Effects, FX Mixer, Mixer, Fixture Parameters, Moving Head Position and Moving Head Patterns profiles. Phase L3 adds music-reactive lighting: one shared analysis of what the audience hears (8 frequency bands, the separated stems, beat / phrase, sections and energy, each shown with its source and confidence), reactive mappings (sound → light parameter, with a visual editor and presets), a rule-based Lighting Director (Manual, Suggest, Assisted and Automatic modes; 14 editable styles; not a trained AI model), manual overrides, configurable behaviour when the music stops, per-track lighting preferences, and Spectrum Reactive, Stem Reactive, Musical Structure, Intelligent Lighting, Reactive Mixer and Reactive Performance profiles. Phase L4 adds the Lighting Show Studio (Lighting → Show Studio): step patterns and chains, arranged lighting shows with automation lanes, a lighting clip launcher, a live lighting performance recorder (semantic actions only), a show library with versioned export / import, fixture-group remapping with capability checks, nine templates, isolated rehearsal with an explicit go-live, and Lighting Step Sequencer, Pattern Performance, Automation, Clip Launcher, Live Recorder and Show Performance profiles; *Disable rapid flashing* is now on for new lighting setups. Phase L5 adds DJ ↔ lighting integration (Lighting → DJ Integration; off by default and never arms output):
  - Auto DJ lighting modes that follow the real transition, with lighting-only hold, release and finish.
  - Cross-deck and four-deck lighting blending.
  - Transition Lab lighting lanes.
  - Configurable DJ performance lighting triggers (hot cues, loops, rolls, stems, sections…).
  - AI Set Studio set-lighting generation and Blend Steering Group lighting.
  - A lighting ownership view, rehearsal mode and a collapsible DJ-workspace dashboard.
  - Combined DJ + lighting recording: the DJ event timeline plus the lighting take. Audio isn't recorded, because there is no mix recorder.
  - Timing diagnostics and output latency calibration.
  - Drag-and-drop Show Studio timeline and keyframe editing.
  - Six hybrid Launchpad profiles: DJ + Lighting, Auto DJ + Lighting, Stems + Lighting, Transition + Lighting, Set Lighting and Hybrid Creative. Phase 2C adds a hardware mixer: native channel pan, Channel Mixer, EQ Mixer, Filter & Pan, FX Mixer, Performance Mixer and an Audio Meter Bridge on illuminated virtual faders and pad meters, sharing one mixer state with the DDJ-SB and the screen. Phase 2B adds live stems: Stems Performance, Stem Swap Performance (quantised, atomic stem swaps between paired decks), blend presets, a Stem Mixer, stem send effects and an on-screen STEM BLEND panel, all on a shared quantised-action scheduler. Phase 2A adds beat jumps and deck effects to DJ Performance, a Four Deck Performance profile (all 32 hot cues), a Beat Roll Performance profile, and — for every controller and the screen — beat jump, SLIP mode and improved beat rolls. Tools → Launchpad and Settings → MIDI & Controllers — Launchpad. An illustrated how-to is in Tools → Help. See [the Launchpad guide](docs/user-guides/launchpad-performance-guide.md).
- Diagnostics (audio backend, sample rate, latency estimate, MIDI devices, messages/sec, event log) and settings (audio device, routing, latency, sample rate, jog calibration and sensitivities, tempo direction, crossfader curve, mapping import/export).

## Interface

Choose a layout in the top bar. Your choice, the library height and the waveform zoom are remembered. Switching only changes the presentation: playback, loaded tracks and cue points are untouched.

| Layout | For |
|---|---|
| **HORIZONTAL** | Deck A and Deck B scrolling waveforms stacked full-width on one playhead for beat-matching by eye; full decks and the mixer below |
| **VERTICAL** | Parallel vertical waveforms in the centre above the mixer, with the decks on either side |
| **CLASSIC** | Slim stacked waveforms, compact decks and a bigger library |

- **Beat grid editor:** click a deck's BPM to check and correct its grid — typed BPM, ×2/÷2, tap tempo, set downbeat (snaps to the kick), auto-align, nudges, waveform dragging, phrase start, Grid looks right ✓, undo and reset. Hand-set grids are saved and survive re-analysis; every "grid unreliable" warning links here. See [docs/BEAT-GRID-EDITOR.md](docs/BEAT-GRID-EDITOR.md).
- **Waveforms:** 3-band colour (blue low, orange mid, white high) with an estimated beat grid (bar lines every 4 beats), cue and hot-cue markers, and a bar counter. Scroll to zoom; drag to move a paused track. They are drawn from cached tiles, so every layout holds 60 fps at 1080p.
- **Decks:** artwork, title and artist, source badges, BPM, key, remaining and elapsed time, overview waveform, 8 colour-coded hot cues, CUE and PLAY, VINYL, KEY LOCK, a jog wheel you can drag round or scroll over (nudge while playing, fine positioning while paused) that shows the track's artwork turning like a record label (Settings → Controllers → Controllers / Jog → "Show track artwork on the jog wheels" switches it off), and the tempo fader with range (scroll over it for fine steps, Shift+scroll finer). Loops and SYNC are shown but marked *soon*.
- **Mixer:** TRIM, HI, MID and LOW with kills, FILTER, headphone CUE, channel faders with meters, master and headphone section, crossfader.
- **FX bar:** two units with Echo, Delay, Reverb, Flanger and Filter. Each has a beat-synced time, LEVEL, parameter, deck assignment and ON. The DDJ-SB FX buttons and knob drive the same controls. The FX bar starts collapsed into one slim row (shared with the Sampler) that shows a badge for each lit effect; click **FX** or a unit chip to expand it. The open/closed choice is remembered.
- **Library:** Collection (All Tracks, Recently Added, Top Rated) and Streaming (Spotify, Apple Music, Audius). Columns sort, search filters, and star ratings are saved. The DDJ-SB browse knob follows the on-screen order.
- **Tools** (🎛 Controller, Diagnostics, ⚙ Settings) open in an overlay above the performance area.

## Roadmap

| Phase | Scope |
|---|---|
| 1 ✅ (awaiting hardware sign-off) | Hardware + audio proof of concept |
| 2 | BPM / beat grid / key analysis, scrolling + stacked waveforms, sync, loops, key lock, isolator EQ |
| 3 | SQLite library, tag reading, playlists, smart playlists, history, analysis cache |
| 4 | Mapping editor (MIDI learn), full LED coverage, FX/sampler actions for the DDJ-SB |
| 5 | Spotify / Apple Music providers, **metadata and browsing only** (see below) |
| 6 | Recording, advanced FX, 4 decks, more controllers |

**Streaming:** you can connect Spotify Premium and Apple Music accounts to browse playlists, liked or library songs and search, and tracks you also own locally are matched and loadable. Spotify's and Apple's public developer terms do not allow their audio to be mixed in third-party software; DJ integration is licensed privately to partner apps such as rekordbox and Serato. So streaming-only tracks cannot be loaded onto decks. Details are in [docs/STREAMING-INTEGRATIONS.md](docs/STREAMING-INTEGRATIONS.md).

## Documentation

- [Technical findings](docs/TECHNICAL-FINDINGS.md): architecture decision, audio, DDJ-SB, Mixxx, Spotify, Apple, risks
- [Architecture](docs/ARCHITECTURE.md)
- [AI Set Studio capability handoff](docs/AI_SET_STUDIO_CAPABILITY_HANDOFF.md): concise implemented-feature and boundary summary for another agent
- Phase 7: [discovery](docs/architecture/PHASE_7_DISCOVERY.md), [proposed architecture](docs/architecture/PHASE_7_ARCHITECTURE.md), [UX proposal](docs/architecture/PHASE_7_UX_PROPOSAL.md), [decision register](docs/architecture/PHASE_7_DECISION_REGISTER.md) and [roadmap](docs/roadmaps/phase-7-event-aware-performance.md)
- [Controller mappings](docs/CONTROLLER-MAPPINGS.md): format, DDJ-SB, Mixxx import, adding controllers, debugging MIDI
- [Audio engine](docs/AUDIO-ENGINE.md): design, latency, native backend option, adding effects
- [Streaming integrations](docs/STREAMING-INTEGRATIONS.md): provider abstraction, restrictions, adding providers
- [Audius integration](docs/AUDIUS-INTEGRATION.md): free streaming source that plays in the decks, with a tested DJ capability matrix
- [Streaming providers](docs/STREAMING-PROVIDERS.md): which service does what (metadata vs playable audio)
- [Smart Metadata Matching](docs/SMART-METADATA-MATCHING.md): Spotify/Apple Music playlists resolved to your own files (ISRC + metadata scoring)
- [Spotify → Local](docs/SPOTIFY-LOCAL.md): Spotify playlists prepared as local playlists (library reuse, watched download folder, authorised providers, Auto DJ)
- [Drum Transcriber](docs/DRUM-TRANSCRIBER.md): Production Studio audio → editable MIDI drums (pipeline, classifier, accuracy, limitations, roadmap)
- [STEMS](docs/STEMS.md): stem separation architecture, model, acceleration, measured speed, cache, controls
- [Development](docs/DEVELOPMENT.md): running, building macOS / Windows / Linux, layout, conventions
- [Linux](docs/LINUX.md): which package to choose, requirements, troubleshooting
- [Hardware test plan](docs/HARDWARE-TEST-PLAN.md) and the generated [DDJ-SB test matrix](docs/DDJ-SB-TEST-MATRIX.md)
- Lighting: [DMX lighting](docs/LIGHTING.md), [Launchpad lighting guide (L1–L4)](docs/user-guides/launchpad-lighting-guide.md), [lighting architecture (L1–L3)](docs/architecture/lighting-performance-integration.md), [Show Studio architecture (L4)](docs/architecture/lighting-show-studio.md), [DJ ↔ lighting integration (L5)](docs/architecture/dj-lighting-integration.md), [lighting roadmap (L5–L6)](docs/roadmaps/lighting-development-roadmap.md)
- Launchpad MK2: [user guide](docs/user-guides/launchpad-performance-guide.md), [architecture](docs/architecture/launchpad-performance-integration.md), [protocol reference](docs/hardware/launchpad-mk2.md), [roadmap (Phases 2–5)](docs/roadmaps/launchpad-development-roadmap.md), [hardware test checklist](docs/testing/launchpad-hardware-test-checklist.md)

## Acknowledgements

DDJ-SB MIDI layout information comes from the [Mixxx](https://mixxx.org) DDJ-SB mapping by Joan Ardiaca Jové, wingcom and Hilton Rudham (MIT-licensed script). Mixxx is not affiliated with this project. Pioneer DJ and DDJ-SB are trademarks of their owners.

## Remote Access (0.1.60)

Control decks, mixer, library and Auto DJ from a phone on the same network: Settings → Remote Access. Off by default, local only, plain HTTP. See [docs/architecture/REMOTE_COMPANION.md](docs/architecture/REMOTE_COMPANION.md) and [docs/user-guides/remote-access.md](docs/user-guides/remote-access.md).

Remote Audio Output (0.1.62): with streaming enabled and a device permitted, a phone can listen to the master mix, the headphone/CUE mix or a single deck as a live Opus/WebRTC stream, with Host only / Remote only / Host + remote output modes. Off by default; the audio is encrypted but pairing is plain HTTP. See `docs/user-guides/remote-access.md` and `docs/architecture/REMOTE_COMPANION.md` §12.

Remote R2.1 (0.1.63): diagnostics, capability detection and mobile validation tooling; see `docs/architecture/REMOTE_PHASE_R2_1_IMPLEMENTATION.md`. Physical iPhone testing is outstanding and macOS is not claimed.

Remote R3A (0.1.66): live scrolling and overview waveforms, dual/four-deck visual mixing and an Auto DJ waveform monitor on the phone; see `docs/architecture/REMOTE_PHASE_R3A_IMPLEMENTATION.md`.

Remote R2.3 (0.1.65): browse playlists, folders, crates, smart crates, saved searches and blends from the phone, with bulk queueing; see `docs/architecture/REMOTE_PHASE_R2_3_IMPLEMENTATION.md`.

Remote R2.2 (0.1.64): responsive phone/tablet/desktop layouts, persistent now-playing bar and a redesigned phone mixer; see `docs/architecture/REMOTE_PHASE_R2_2_IMPLEMENTATION.md`.
