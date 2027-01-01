# Changelog

## 0.1.91 — 2027-01-01

### Screen Wall (first stage, under Projection Mapping)

- Phones, tablets and computers join by QR code and each shows its own number and colour. No video yet.
- Tested with browsers on the DJ computer only. Not yet working from a physical phone, and not tried on macOS.

### Top bar

- Connection status is now a short overview. The full wording is in Diagnostics, under Connected hardware.
- Two-word navigation names wrap onto two lines, the deck and view buttons are stacked as VIEW OPTIONS, and Mini DJ is an icon.

## 0.1.90 — 2026-12-31

### Online Media Studio (new, under Audio Sources)

- Search, inspect and import from YouTube, SoundCloud, Vimeo, Bandcamp and Internet Archive, with playlists, a queue and history. yt-dlp is an optional download, installed from Settings. Only import what you have permission to use.
- A browser for downloads with artwork, preview and file management, a clip editor with video presets and Performance Keys assignment, live stream recording, and watched channels (nothing downloads automatically).
- Tested on Windows. Online Media Studio has not been tried on macOS.

### Karaoke

- Timed lyrics per track from subtitles or .lrc, .srt and .vtt files, shown in VDJ Studio's preview and on the audience screen.

### Library

- Track tweaks and file management, including key detection, duplicate rating and file relocation.

### Projection Mapping

- Projection Mapping: any shape can run a VDJ visual of its own, either one you saved in VDJ Studio or a built-in look (up to 4 different ones at once). Choose it under Effects › VDJ visuals, or from the shape's "VDJ visual" list.
- Projection Mapping: a crosshair and live outline while drawing a polygon or moving warp points, shown in the editor and on the projector.

### Help

- New guides: Online Media Studio and Karaoke with timed lyrics.

## 0.1.89 — 2026-12-30

### Projection Mapping (prototype)

- **Send to projector** works. It goes full screen on a second display, or opens a movable window when there is only one, keeps running while you use other screens, and is not slowed by audio-glitch protection while live. Esc in the output window stops it. Not yet tested on a physical projector, and mapping effects have no flash limiter.
- **Live Performance:** effect library (22, including six VDJ shaders), per-surface music response, scenes with transitions, a live view and automatic visuals.
- Custom polygon masks, colour correction, more blend modes, portable project packages with media and six new demonstrations.
- A **Projects** tab: saved projects as cards with previews, search, open, rename, duplicate, export and delete, plus Import and the demonstrations.
- Same styles as the redesigned Lighting module, with master, Blackout, Freeze and Send to projector together at the top right.

### Lighting redesign

- New look across the Lighting module: tabbed workspaces with a read-only Overview, and redesigned Fixtures and Patch, Live Performance, Virtual Stage, Show Studio, DJ Integration, DMX Desk, Pixel Studio, Laser Studio and Academy screens.
- Art-Net connection monitor: checks the node by ArtPoll, ping, web page and ARP, shows node details, traffic and channel values, and opens the node's settings page in your browser. Fixes a status stuck on Starting and the frame resend timer.
- Added the LightElf 16-channel RGB animation laser fixture.
- Group level presets, a larger sound control button and clearer labels.

## 0.1.88 — 2026-12-30

### Projection Mapping (prototype)

- A new **Mapping** module: surfaces (rectangle, triangle, quad, polygon), perspective and mesh warping, masks, Input and Output editing, images, video and animated GIFs from the media library, the VDJ Program, a photo guide to trace over, grouping, alignment, zoom and pan, and ten demonstration projects.
- **Output is simulated only.** Nothing is sent to a projector or second display; audio protection and hardware validation are not complete.
- The VDJ Program can keep running after you leave Mapping, with a selectable picture size up to 1280 px.
- The app page may now fetch from its own media protocol (needed for animated GIFs).

### Performance Keys WP19

- Hardware Acceptance workspace in Performance Keys Settings (30 guided tests, automatic readings, Pass/Fail/Notes, report export, pop-out test); pop-out windows recover onto a connected monitor; Quick start strip; keyboard-control overlap fixed; accessibility names and tooltips; quick-start guide and hardware testing instructions.

## 0.1.87 â€” 2026-12-30 (not committed) â€” Performance Keys WP18

- Live streaming time-stretch engine (worklet) alongside the prepared WSOLA path; panels can open in their own OS windows; take comping gets per-lane volume/mute and punch-in recording; LFOs can sync to the beat engine's tempo; loopback latency results come with plain-language advice; fixed the workspace not filling its area at interface scales other than 100 %.

## 0.1.86 â€” 2026-12-30 (local checkpoint; not released) â€” Performance Keys WP17

- Per-source mixer channels (solo, mute, cue), modulation matrix with LFOs, take comping with real waveforms, floating panels, session cards, keyboard and Launchpad maps, embedded Virtual Stage, loopback latency test. See PK17 in docs/architecture/PERFORMANCE_KEYS_CHECKPOINT_REPORTS.md. Nothing here has been heard or run on hardware.

## 0.1.85 â€” 2026-12-30 (local checkpoint; not released)

- **Performance Keys UI redesign (WP16):** shared workspace shell with ten workspaces, resource browser, keys mixer and keyboard dock.
- **Lighting from the keys made understandable:** setup checklist, per-mapping status and Test buttons, brightness sliders and a white button on the Visuals page, a "Which lights respond" table that explains why a fixture stays dark, velocity-to-brightness mappings with hold as an option, and an option to take colours from the VDJ visuals while the keys control brightness.
- **Known limitations:** no hardware, listening or macOS verification.

## 0.1.84 â€” 2026-12-30 (development; not released)

- **Performance Keys** (UMX25 keyboard instrument): Smart Play, synth and sampler instruments, beat engine and drum machine, keyboard splits, macros, take recording, show control. Hardware, listening and release acceptance are **not** complete.
- **Extension (WP10â€“WP14, uncommitted):** independent pitch/tempo and formant-aware remix with stem/region capture; multitrack audio recording of the keys and hand-off to Production Studio; resource bundles in portable packages; Show Designer keys clips; mapping editor and Virtual Stage link; Performance Sessions; Launchpad MK2 Keys profile (7 pages); shared target selector; Performance Pack manager; multisample layers.
- **Known limitations:** nothing here has been judged by ear; Launchpad and show features have not run on real hardware; pack signing is not implemented; Unified show packages do not embed Keys resources.

## 0.1.83 â€” 2026-12-29

- **Much smaller app package.** The `docs`, `tests`, `src`, `scripts`, `.tmp` folders and source maps were being packed into the app archive on every build. They are now excluded (Windows archive measured 1,718 MB â†’ 44 MB; macOS not yet measured). A release size report script (`scripts/release-size-report.mjs`) fails if development files are packed and warns on growth.
- **Colour accuracy:** an accurate colour-following mode (per-channel smoothing, no off-target colours between regions), a colour test source, a direct fixture colour test, and a pipeline/DMX trace panel.
- **Colour only from VDJ:** an option for the VDJ to control colour on sound-responsive fixtures while sound-to-light keeps intensity, strobe and on/off.
- **Fixes:** the saturation slider no longer produces paler colours at some higher settings (e.g. 2.0 vs 1.9); choosing the active region layout again resets the areas but keeps the assigned lights.
- **Known limitations:** all physical and macOS verification remains NOT RUN.

## 0.1.82 â€” 2026-12-29

- **Unified Show Control: integration and hardware-acceptance tooling.**
- **Persistent Program:** the VDJ picture keeps running (same engine, no copy) while you use other tabs when colour sync, a Virtual Stage screen, or "Keep running when I leave" needs it; it releases when nothing does. "Start Program in background" on a Virtual Stage screen.
- **Colour sync:** response profiles (Ambient / Balanced / Responsive / Custom), minimum-change and hold controls, and a timing report that separates measured from estimated values.
- **Packages:** lighting scene / effect references inside combined scenes and timeline clips are re-pointed on import; musical rules travel but arrive disabled; an import summary lists remapped, resolved, unresolved and conflicting items.
- **Show Designer:** duplicate, copy/paste, undo/redo (a drag is one step), track lock and reorder.
- **Hardware tools:** 9-stage physical DMX test wizard, fixture diagnostics and one-fixture identify (never arms), latency calibration store, Launchpad diagnostics isolation, and an in-app hardware acceptance register seeded from the checklist (sections Jâ€“N and Z added).
- **Fixes:** a layer created with a partial transform no longer crashes VDJ Studio; package export/import error messages no longer echo macOS/Linux home paths.
- **Known limitations:** all verification is simulated. No physical DMX hardware, real lighting network, physical audience display or macOS machine has been tested; every physical checklist item is NOT RUN.

## 0.1.81 â€” 2026-12-29

- **Creative Studio & Show Designer:** visual transport clock shared by operator and audience (sync median 0.0 ms in simulation), direct canvas editing, chroma key, image masks, video scrub, shapes / SVG / rich text / title templates, keyframe animation with easing and presets, beat-synchronised animation, a multi-track Show Designer (preview / live, hold markers), Event Set stage-clock follow, drag-and-drop media import, bulk relink and portable show packages.
- **Safety:** a second, finer regional flash-guard scale; non-finite samples fail closed; blackout verified over animation, shows and transitions.
- **Fixes:** layers restored at start-up now draw immediately; the VDJ side panel scrolls, is resizable (double-click for home) and its tabs are grouped into icon-led sections.
- **Known limitations:** simulated audience display only; no physical hardware or macOS pass.

## 0.1.80 â€” 2026-12-29

- **Interactive Mini DJ Console:** a compact deck console that can be docked in VDJ Studio or detached into its own always-on-top window (size and position remembered), with named console profiles and a small visual preview of the output.
- **Visual Layer Composer:** build compositions from up to four visualiser layers, image and logo layers and up to four muted video layers, with Preview/Next and Program operation, scenes, templates, undo/redo and a prepared-next TAKE.
- **Media Library:** import, tag, collect and favourite images and videos; grid or list view, thumbnail size, multi-select with bulk tag / collection / favourite / make-playlist.
- **Perform tab and clip launcher:** 32 slots in four banks (scenes, videos, images, overlays, looks, playlists), prepare/take/toggle/one-shot/loop/hold triggers, pinned quick controls, master intensity and looks.
- **Launchpad "VDJ Performance" profile** for the Launchpad MK2 using the existing Launchpad connection (simulated-surface tested only).
- **Playlists and photo slideshows:** slideshow layers with per-item durations, shuffle, repeat, crossfade and gentle zoom; "Slideshow from folder".
- **Scene transitions:** cut, fade, dissolve, wipe, slide and zoom, with automatic fall-back to fade-through-black if the picture is being dimmed or frames are slow.
- **Layer effects and masks:** brightness, contrast, saturation, blur, tint, vignette, rectangle and ellipse masks with radius and feather; copy/paste, align, snap, nudge and keyboard shortcuts.
- **Filters** ("looks"): pop, comic, neon, noir, vintage, warm, cool.
- **Event Sets (initial):** assign a scene or playlist to an event stage and prepare or take it when you step stages. Operator-approved; no stage clock yet.
- **Safety:** a regional flash guard checks about 35 overlapping areas of the final picture for luminance and saturated-red flashing. A defect that stopped the whole-picture flash detector from ever firing is fixed. Blackout overrides layers, videos, transitions and previews.
- **Known limitations:** this is not a photosensitivity compliance certification; flashing regions smaller than about 1/36 of the picture height can be averaged away. Nothing in this release was tested on physical hardware (Launchpad, DDJ-SB, projector/LED wall) or on macOS. Slideshow timers in preview and audience windows can drift slightly.
## 0.1.79 â€” 2026-12-28

- **VDJ Studio (live visuals) is included in this release:** 12 visualisers / 54 looks with safety profiles, automatic musical sensitivity, shared cinematic camera, Controls tab tidy-up and a VDJ Studio section in the Help centre.
- **External audience output:** send the visuals to a television or projector on a second display. It opens only when you press Start, never on your main screen, has its own audience blackout that stays on until you restore it, and shows a measured picture-delay readout.
- **Manual camera moves** (drag, scroll, keys on the preview) are mirrored on the audience screen.
- **Defaults:** VDJ Studio opens in the Performance profile with Unassessed range ticked.
- **Fix:** visuals no longer repeatedly drop to black ("held black to protect audio") when a second screen is connected; the hold now needs five consecutive bad audio checks.
- **Heads-up:** the stricter safety re-assessment locks eight looks (all of Magnetic Universe among them) until they are reworked.

## 0.1.78 â€” 2026-12-26

- **Settings shortcut:** Ctrl+, (Windows/Linux) or Cmd+, (macOS) opens Settings from anywhere.
- **Headphone cue tip:** when 4-channel routing falls back to stereo, Settings â†’ Audio and the audio log now explain the macOS fix (Audio MIDI Setup â†’ Configure Speakers â†’ Multichannel â†’ Quadraphonic â†’ Apply, then restart the app). On a Mac the DDJ-SB's 4 outputs are only seen by the app once that layout is applied.

## 0.1.77 â€” 2026-12-26

- **Copy audio report** (Settings â†’ Diagnostics): collects your audio settings, live status, every output device with the channel count the app can use (headphone cue needs a device with 4+ channels), connected controllers and recent audio log lines, and copies them for troubleshooting. Nothing is played or sent anywhere.

## 0.1.76 â€” 2026-12-26

- **Fix (mode switching in the installed app):** switching to or from Desktop Remote never reloaded the window, so a computer set to Desktop Remote kept showing and playing the local app. The app blocked all page navigation (to stop dropped files replacing the window) and that included reloading itself; a reload of the same page is now allowed.
- **One "Choose your DJ mode" screen.** The start-up dialog and the Desktop Remote connect screen share one design: full mode cards, "Remember my choice and skip this screen next time", and a big continue button (Start, Start hosting, Connect to <master>). Choosing Desktop Remote shows the master list in the same dialog and only reloads when you press Connect. After you switch mode yourself the question is not asked again.
- **Masters list:** paired masters always appear with a Connect button, even when automatic discovery finds nothing; "Connect by address" opens when the list is empty.
- **Tooltips** on every button in the distributed settings and connect screens.
- **Settings â†’ Remote & network redesigned:** an Overview of cards and separate pages for Operating mode, Mobile remote, Desktop remote, Devices, Remote audio and Network & diagnostics, with a breadcrumb and a side sub-menu. Nothing was removed; "Enable Remote Access" is now "Enable Mobile remote".

## 0.1.73 â€” 2026-12-25

- **Desktop Remote: lighting and Virtual Stage.** Read-only lighting status, patch and live DMX mirror; the Virtual Stage is rendered locally on the remote and venues sync both ways with conflict copies. No arming, blackout, DMX or patch control exists remotely.
- **Desktop Remote: Shows tab.** Revision-checked editing of Show Studio, lighting libraries/music-sync settings and Laser Studio effects, shows, previews and patterns (design data only; universes, safety, laser profiles and verification are not reachable).
- **Presence and attribution.** An "N connected" badge lists connected computers and recent actions by name.
- **Settings sub-menu.** Settings is now split into Audio, Controllers, Decks & display, Remote & network and Library & streaming, with a side menu (your last section is remembered).
- New docs: `docs/DISTRIBUTED-DESKTOP.md`, `docs/DISTRIBUTED-TEST-PLAN.md`. Physical two-computer tests have not been run.

## 0.1.72

- **Fix:** a Desktop Remote in the desktop app could not see its granted capabilities, so capability-gated subscriptions (remote controller LED/identity feedback) never started. Capabilities are now derived from the role the master granted. Also makes the backpressure test independent of timer resolution (it failed on the macOS CI runner).

## 0.1.71

- **Distributed Desktop DJ (Master / Desktop Remote), WP0â€“WP6.** One master instance plus full-desktop-UI remotes over pinned-TLS (distributed protocol 2; the mobile remote protocol 1 is unchanged). Live deck/mixer/FX/Auto DJ control, remote library browse/edit/crates/playlists and file upload, remote audio monitoring (master / cue, local device and buffer, stream health) and local track preview, and relaying a DDJ-SB or Launchpad MK2 plugged into a remote (MIDI only; relayed controllers can never arm lighting/laser output). Master-side switches for audio monitoring and remote controllers are OFF by default. Verified by automated and simulated-link tests and a one-PC two-instance run; **physical two-computer, audio-latency and controller tests have not been run.** See docs/architecture/DESKTOP_REMOTE_WP*_IMPLEMENTATION.md.

### Laser Studio (carried from Unreleased)

- **Laser Shape Lab** (Patterns tab): send any slot to the real laser with every other channel adjustable (raw 0â€“255 with the manual's range label), then capture the initial shape and variations (exact DMX, note, optional photo, auto-diff vs the initial shape).
- **Laser colours** now use the CH9 values observed on the PES000: 1â€“21 all colours, 55â€“65 red, 66â€“76 green, 77â€“87 blue.

- **Laser output enabled (owner decision).** Operator-managed gate: patched lasers are driven once Lighting output is armed; desk, console and shows can all write laser channels; blackout still darkens. Laser Studio shows a status bar (green when ready, listed problems otherwise) and a one-screen Laser test (pattern slot, colour, rotation, position). "Send to physical lasers" in Effects and Designer. Pattern/colour DMX values are an even-split estimate.
- **LS3B (first slice).** Fixture groups, lane targets (all / group / fixture), chase and mirror-alternate; per-fixture evaluation `evaluateShowFixtures`.
- **LS4 (first slice).** `LaserDeckSync`: follow a deck as the show clock; scrub/jog/reverse/stall/wrong-track darken the physical path, loop wrap and tempo change handled, latency offset, auto deck choice. Read-only.
- **LS5 (first slice).** The Virtual Stage draws a patched laser from its real DMX values (`decodeLaserDmx`): scan envelope (Â±25Â°, unverified), beam lines to sampled shape points, and the effect's shape when previewing a virtual pattern; a fixture's own pattern geometry is unknown so it shows a spot + cross, never an invented shape. "Open stage window" in Effects, Designer and the Laser test adds patched lasers to the stage and opens the floating 3D window.
- **LS6 (first slice).** Laser Studio â†’ Perform: 16 effect slots (hold / latch), blackout (hold / latch), stop all, quantise to next beat / bar (master deck), and record â†’ save as an editable show. New Launchpad profile "Laser Performance" (`laser.slot`, `laser.blackout`, `laser.stop`, `laser.record`, `laser.quantise`). Pads only request; the real lasers are driven only while the on-screen "Perform live to lasers" switch is on and Lighting output is armed. A live performance overrides the Designer / effect / test output while active, and releases back to it.

- **Laser Studio LS1C: hardware readiness and verification.** Four-track readiness panel (software, interface, fixture, operation) with a checklist and recorded project decisions; verification records gain serial, firmware, head count, controllable colours, assessment status and acceptance status; a verified-pattern form that refuses "verified" without mapping evidence and a date; shortcuts to the existing Inputs / Outputs and Fixtures screens. **No DMX interface or fixture was available, so real hardware acceptance is pending.**
- **Laser Studio LS2: Effect Builder.** 28 editable presets, a searchable effect library (favourites, recents, import/export, undo/redo), animation layers with ten generators and five combination modes, a keyframe and curve editor, musical timing (seconds, beats, bars, phrases), a speakers-only rehearsal clock with a simulated-clock option, shared animated thumbnails (hover by default) and a Virtual Stage preview. Virtual only.
- **Laser Studio LS3A: Show Designer.** A timeline with waveform, bar rulers, markers, lanes, clips, blackout regions, snapping, loop, undo/redo and keyboard shortcuts; songs identified by audio content; immutable effect snapshots; a five-axis compatibility report; 8 templates; a show library with import/export.
- Six new Laser Studio Help articles (quick start, hardware, effects, musical timing, the Designer, compatibility and troubleshooting).

## 0.1.70 â€” 2026-12-20

- **Laser Studio Phase LS1A + LS1B (virtual only).** New Lighting â†’ Laser Studio tab: Overview with hardware connectivity and diagnostics, a verification-record workflow, two provisional PES Motoreight profiles (multicolour 9-channel and mono 8-channel), a pattern library (25 unnamed fixture slots and 14 illustrative virtual patterns) with names, tags, notes, favourites and undo, and a virtual preview (rotate, flip, move, size, colour) including a preview on the Virtual Stage. **Safety:** a central fail-closed output gate in the single DMX path holds every patched laser dark â€” the Desk, Virtual Console, sound-to-light "Allow lasers", Performance, Launchpad, identify and external Art-Net input can no longer drive a laser, and legacy auto-arm and hold-last-look no longer leave one running. This release has no laser emission path and no hardware was tested. New "Getting Started with Laser Studio" Help article. Restart the app after updating (new document kinds). **0.1.70 is the virtual-first foundation release â€” it is not physical hardware acceptance.** Found and fixed in real-Electron acceptance: the main-process document store rejected Laser Studio document ids, so Laser Studio data did not persist.

## 0.1.69 â€” 2026-12-20

- **Track Tracer Phase T5: Production Coach and guided workflow.** A new Production Coach tab: a seven-step guided workflow (choose the reference â†’ map it â†’ kick / bass / clap and hats / hook / FX â†’ main drop â†’ full arrangement â†’ mix â†’ finish) with ticks you control, skip / revisit / reset and "detected" badges that never count as progress; rule-based coaching against the reference's confirmed structure (empty sections, missing layers, a breakdown that keeps the low end, no riser in a build-up, identical drops, drops that add no layers, length / phrase / tempo / key) with the evidence shown, Beginner / Intermediate / Advanced levels and plain-language terms; a progress dashboard, personal notes, custom section tasks and milestones you can compare. An optional AI explanation uses your Library Assistant provider only after you preview and send the exact, text-only payload.
- **Track Tracer Phase T7: reference set, composite templates and genre library.** Compare up to 8 references (tempo, length, drops, section lengths, side-by-side structure, energy curves), give them roles (arrangement, energy, groove, mix), build a composite structural template from what they share, and use it in the Arrangement Builder. The Templates tab now holds the whole library with genre filter, bundle export / import, and all fifteen genre examples (original and generic). Guide, notes, milestones and the reference set are saved in the production project; Undo / Redo keep them.

- **Track Tracer Phase T4: Arrangement Builder, ghost overlay and templates.** Turn a reference's structure (or a saved template) into an editable production framework: pick a source, adapt it (radio / extended / short length, target minutes, tempo, number of drops, intro / breakdown / build-up / drop / outro bars), preview, then create section markers, empty instrument tracks, empty MIDI clips, notes and a task checklist â€” optionally with an original generic starter drum groove â€” as one undo step, without deleting or overwriting anything. The Arrangement tab shows section markers and a ghost of the reference (sections, role dots, energy, phrase lines; combined / reference-only / mine-only, opacity, lock) that is drawing only and never exported or recorded. Compare section lengths and layers against your own arrangement. Save, duplicate, rename, favourite, archive, delete, search, export and import templates; five original starters are built in. Structure and generic text only â€” no reference audio, melody, bass or vocals. Restart the app after updating (new document kind).

- **Track Tracer (Production Studio, Phase T1).** A new tab for learning from a reference track: pick a local track from your library (search, playlists, crates, Smart Crates, favourites, recents, drag and drop, or right-click â†’ Open in Track Tracer), listen to it on its own channel (default âˆ’8 dB), draw and edit its sections on a bar grid with snapping to beats, bars and 4/8/16/32-bar phrases, loop a section or 2/4/8/16 bars, and A/B it against your production. SYNC plays it with the arrangement, lined up by an offset. Match project tempo and Create Production from Reference always ask first. The reference is never added to the arrangement and never appears in an export or a mix recording. See docs/TRACK-TRACER.md.
- **Track Tracer Phase T3: Musical Layers and Rhythm & Groove.** Musical Layers shows per-bar activity of the low end, kick-region hits, mids and hats, plus drums / bass / vocals / instruments when the track has separated stems, with a table of what enters and leaves at each section. Rhythm & Groove reads up to 16 bars into a 16th-note step grid (kick / clap / hats regions), with swing and repetition, from the mix or the drums stem, and can loop those bars. Activity and frequency regions only â€” no instrument recognition. Also: a built-in step-by-step guide, and a fix so the playhead and transport can run past 16 s when the reference is longer than the production (the arrangement stopped the reference at its own end; the export length is unaffected).
- **Track Tracer structure analysis (T2a + T2b).** Structure â†’ ANALYSE measures energy and low/mid/high band curves per beat, finds a phrase grid, builds a bar-by-bar similarity map and suggests sections with labels, reasons, confidence and repetition groups (for example two matching drops). It runs in a cancellable background worker (slowed while decks play), is cached with the beat grid it used, and never overwrites sections you drew, confirmed or rejected; the result is one undo step. Heuristic and validated only on synthetic tracks â€” no accuracy claim on real music.

## 0.1.68 â€” 2026-12-19

- **Launchpad profile guides.** New Help article with a dropdown of every Launchpad profile, each with a written guide and its real pad map. Open it from the new "? Profile help" button on the Launchpad page, the "?" on the over-decks popup, or the "Guide for each profile" section of the general guide, which is unchanged.

- Launchpad: new **Live Performance FX** profile, listed right after FX Mixer (Mixer group). Rows: pitch shift Â· beat rolls Â· live effects Â· filters Â· build-ups Â· playback tricks Â· stem effects Â· eight editable combinations (The Drop, Alien Invasion, Monster Voice, Underwater, Festival Build, Time Warp, Vocal Dream, Goodbye). Pads act on the Live (audible) deck, Master (all playing decks) or one deck; Hold is the default, Latch optional (bank 2 of the profile). Side buttons: Pitch 0, Roll off, FX off, Filter 0, Cancel build-up, Release, Stems 0, Panic.
- Tools â†’ Launchpad â†’ **Live FX** tab: effect target (Live / Master / Deck Aâ€“D), Hold or Latch, build-up length, Test flanger / Test pitch +12, Reset FX, a live status line, and an editor for the eight effect combinations (rename, add/remove up to six steps of effect, beat roll, filter, pitch or stem, Test, Save, Revert, Factory). Saved combinations are what the pads run.
- New live **pitch shift** on every deck (deckN.pitchshift.up/down.2/5/7/12, hold): shifts pitch without changing tempo using the key-lock time-stretcher. Not yet audited by ear â€” best within Â±7 semitones.
- Every Live Performance FX pad is now a real effect: **Robot** (ring-mod + comb insert effect, also available in the FX units), **Reverse**, **Brake** (vinyl stop, ~0.7 s), **Tape** stop (~2 s), **Spin** (one-second backspin) and **Scratch** (automatic baby scratch) â€” all slip-aware, so letting go lands where the track would have been â€” a master-bus **Noise** riser, **Spiral** (sweep + phaser + echo), and Mixer + a pitch pad for **vocals-only pitch** (the vocal stem alone, shifted). **V Pitch** and **D Roll** isolate the vocals / drums first (the vocal stem alone up a fifth; the drums alone rolling in eighths): shifting or rolling one stem inside a full mix isn't possible with the current stem engine. New step types for combinations: playback trick, noise and fade-out; Festival Build now has real noise, Time Warp the tape stop, Goodbye a fade-out.
- New bus actions: deckN.motion.reverse / brake / tape / spin / scratch / off and performance.noise.
- The profile selector pages shift by one row after FX Mixer (Performance Mixer, Meter Bridge and everything after move down one place).

## 0.1.67 â€” 2026-12-18

- Mac: the deck waveform/playhead no longer sits at the start of the track while playing. The UI's playhead extrapolation trusted the browser's output-timestamp even when it was stuck or lagging (seen on macOS); it is now checked against the render clock and ignored when implausible.
- Faster startup with large libraries (tested against a 20,000-track trace): track intelligence no longer takes seconds to load (it was O(nÂ²)), the window shows the UI before the audio device opens instead of staying black, and the track-preparation database loads in slices so the app stays responsive.
- Library lookups by file are now instant, which removes the long sluggish period while tags and analysis catch up after launch.

## 0.1.66 â€” 2026-12-18

- Remote: dragging the scrolling waveform now scratches the deck (heard on the host and over Remote Audio); landscape cue pads and the PAUSED pill no longer blow out; iOS no longer enlarges text on rotation.
- Remote: new **Performance** layout, now the default for new devices (More > Layout > Standard brings back the original deck cards; a choice you make is remembered): a landscape DJ view with a platter, pitch fader, level meter, transport and eight hot-cue pads per deck, two stacked scrolling waveforms and overviews in the middle, and a crossfader. Dragging a platter or waveform scratches the deck. It works in portrait (decks side by side under the waveforms) and landscape. A full-screen button appears in the top bar (iPad, Android and desktop use the Fullscreen API; iPhone Safari cannot hide its bars from a web page, so the button explains Add to Home Screen, which opens the remote without browser bars).

### Added (Remote Phase R3A: live waveforms and visual mixing)
- Phone waveforms drawn from the host's own analysis: full-track overview and a smooth scrolling waveform with beat/bar lines, hot cues, loops, intro/outro suggestions, zoom (buttons, pinch, double-tap reset), collapse, and a configurable overview height.
- Layouts: single deck (portrait), stacked dual-deck (landscape/tablet) with a host-sync phase readout, compact four-deck with per-deck expand.
- Auto DJ waveform monitor (playing + incoming tracks, mix-out/mix-in regions, transition progress).
- Compact cached waveform payload `GET /api/waveform/:id` (gzip, revisioned, bounded caches); no audio or images are sent.
- Playhead timing model (host position, remote visual position, optional Remote-Audio-delay listening view) with smoothing and immediate snaps for seeks/jumps.
- Seek safeguards enforced on the host: Auto DJ-owned decks refuse waveform seeks; a playing deck needs a deliberate unlock + confirmation; read-only devices cannot seek.
- `npm run test:remote-waves`.

### Changed
- The R2.2 progress bar placeholder is now the real overview; it remains the fallback until the host has analysed a track.

## 0.1.65 â€” 2026-12-18

### Added (Remote Phase R2.3: remote music organisation)
- Library tab now has **All tracks** and **Collections**. Collections browse the existing playlists, folders, crates, smart crates, saved searches, blend groups and journeys, and (with the new "events.view" permission) prepared sets, events and stages. Nothing is copied: the phone reads the same stores the desktop uses, and smart crates and saved searches are evaluated by the shared query engine.
- Folder tree with expand/collapse, breadcrumbs, type chips, favourites/pinned and recent cards, collection-name search, dynamic and view-only labels, and warnings for broken rules.
- Track browser: more filters (energy range, rating, tag, family suitability, content, analysis state), a temporary sort that never changes a collection's stored order, basic/detailed rows with loaded-on-deck and queued badges, and a track sheet with Load Aâ€“D (with the reason when disabled), Add to queue, Play next and details.
- Bulk queueing: select several tracks or "Queue all" (playlists, crates, smart crates, saved searches; first 300), see count and duration, duplicates and unavailable tracks first, confirm, and get a partial-success report. Never replaces the queue.
- Revision-aware sync: the phone refetches only what it is showing when collections, playlists, blends, events or the library change; a deleted collection shows a clear message.
- New permissions "collections.browse" and "events.view". Read Only devices get neither; the DJ Assistant and Auto DJ Supervisor profiles get collections.browse.
- `npm run test:remote-collections` (Playwright) and a 100,000-track performance test.

### Fixed
- "Play next" for several tracks at once keeps their order.

### Not done / outstanding
- Remote devices cannot create, edit, rename, delete or reorder collections, start a whole blend/journey/prepared set/event, or filter by "recently played" (the app does not record play history yet). Physical iPhone/iPad testing is outstanding.

## 0.1.64 â€” 2026-12-18

### Added (Remote Phase R2.2: mobile interface redesign)
- Responsive Remote layouts from one codebase: iPhone portrait (one deck, quick Aâ€“D switching), iPhone landscape (two compact decks, mini mixer, left navigation rail), iPad portrait (two decks plus optional Library / Mixer / Auto DJ panels), iPad landscape and desktop browsers (multi-panel workspace with collapsible panels).
- Persistent now-playing bar on every screen except Decks (Auto DJ deck or on-air deck, progress, remaining time, play/pause) and a Remote Audio status line with a quick mute.
- Phone mixer: a Faders view (all faders and the crossfader on screen at once) and an EQ & filter view; full strips on larger screens.
- Clearer deck states: ON AIR / PLAYING / CUE / PAUSED / EMPTY / LOADING / ERROR / AUTO DJ shown in words and symbols, not colour alone.
- Reusable waveform containers and library components (search, breadcrumbs, playlist cards, track rows, load-more, empty/loading states) ready for later phases.
- Display preferences on this device (density, start screen, track position area, compact library list, audio status line). Presentation only.
- `npm run test:remote-layouts` (Playwright WebKit and Chromium).

### Changed
- Horizontal sliders no longer move when you scroll the page; a deliberate sideways drag is needed away from the handle.
- Important controls are about 44 px; browser zoom is allowed again.

### Not done / outstanding
- Physical iPhone/iPad testing; real waveforms (R3A); collections and folders (R2.3).

## 0.1.63 â€” 2026-12-17

### Added (Remote Phase R2.1: stabilisation and mobile validation)
- Remote diagnostics: desktop panel and phone panel with control and audio health measured separately, JSON export that never contains tokens, PINs, paths or audio.
- Capability detection on the phone: unsupported audio features are hidden or disabled with an explanation; "Resume audio" when the browser pauses sound; optional Keep Screen Awake (needs HTTPS, so unavailable over plain HTTP; the page says why).
- "Host only/Remote only/Host + remote" wording now clearly describes the host speakers; phones can still monitor privately.
- A "No reply from the DJ computer" banner when the control link goes quiet.
- Physical device acceptance checklist (also in the phone's More tab with Pass/Fail/Not tested/N/A).
- Automated validation tooling: `npm run test:remote-browsers`, `test:remote-resilience`, `test:remote-audio` (Playwright, throwaway profile, synthetic music).

### Security
- Audio listen offers are rate-limited per client. Diagnostics input is bounded and sanitised.

### Not done / outstanding
- Physical iPhone/iPad results; HTTPS; macOS is not claimed.

## 0.1.62 â€” 2026-12-17

### Fixed (post-review)
- Remote phone page: the bottom tab bar is now fixed at one constant size at the bottom of the screen on every page (it used to balloon when no banner was showing). The page itself scrolls, so Safari can hide its address bar while you scroll; "Add to Home Screen" still gives true full screen.
- Remote Access: "Open here" now works (it was blocked by the external-link allow-list).
- Pairing: a page opened from an old QR code now says so instead of reporting "Wrong PIN".

- Added **Remote Audio Output (Phase R2A)**: authorised phones, tablets and browsers can listen to the live mix from the one DJ engine as a stereo Opus stream over WebRTC (no files transferred, no OS loopback capture, no new dependency). Sources: Master mix, Headphone/CUE mix, Deck Aâ€“D, tapped inside the engine (`WebAudioEngine.getRemoteTap`); encoding and networking run on the browser's WebRTC threads, off the audio render thread, and a failing stream only closes that listener.
- Output modes: **Host only** (default), **Remote only** (the host speaker path is gated to silence while a listener is actually receiving; the stream, recorder, meters, lighting analysis and host headphones are unaffected; the speakers return if the last listener leaves unless "stay muted" is chosen) and **Host + remote** (optional host speaker delay, off by default, only while listeners are live). Changing mode never interrupts playback, resets a deck or restarts Auto DJ. Mode returns to Host only at every launch; only the host can choose it.
- Permissions: streaming is off by default; each device has its own listening permission (`off | master only | all sources`), independent of its control profile (Read Only devices can be allowed to listen; guests/unpaired devices cannot). Existing pairing, sessions and revocation are reused; revoking, disconnecting or removing permission ends the stream at once. At most 4 listeners; audio signalling is rate-limited and strictly validated (single audio m-section only).
- Desktop: Settings â†’ Remote Access â†’ **Remote Audio Output** (enable, mode, fallback, default quality, host delay, listeners with source, volume, mute, per-device delay, estimated delay, buffering/loss, disconnect, per-device permission) and a compact **OUT** selector on the DJ Decks page.
- Phone: new **Audio** tab (Start/Stop listening with the Safari-required tap, source, quality, local volume and mute that never touch the host master, status, buffer, estimated delay, output-device picker / AirPlay button where the browser provides them) and a quick mute chip.
- Quality presets: Low latency (96 kbps, 10 ms packets), Balanced (128 kbps), High quality (192 kbps), with simple adaptive bitrate. Measured on this PC (Chromium phone, same machine, excluding output hardware): Low 62.5 ms, Balanced 70.2 ms, High 150.6 ms mix-to-phone. Bluetooth/AirPlay add more; devices are never sample-synchronised.
- Security note: the audio is DTLS-SRTP encrypted but its set-up messages use the existing plain-HTTP WebSocket; this is documented and not described as secure transport.
- Not tested: real iPhone/iPad Safari, Android, Mac browsers, Bluetooth/AirPlay, real Wi-Fi or congestion, macOS hosts. 30 new unit/integration tests; real-app run 38/38.
- Fixed the unused `Stage` import that made `tsc` fail in `EventOptimisationService.ts`.

## 0.1.61 â€” 2026-12-17

- Release pipeline fix: the 0.1.60 Windows build failed its test gate on a stale event-schema assertion (events are schema 3). No app changes beyond 0.1.60.

## 0.1.60 â€” 2026-12-16

- Added **Remote Access** (R1â€“R2 and a basic R4 Auto DJ supervisor): an opt-in, local-network web companion for iPhone / iPad / Android / desktop browsers. Embedded HTTP + WebSocket server in the main process on one chosen LAN interface (default port 8765), PIN + QR pairing with single-use challenges, host approval, revocable hashed sessions, permission profiles enforced on the server, Host/Origin checks against DNS rebinding and cross-site requests, rate limits, size limits and a strict command allowlist.
- Phone app (served locally, no CDN): Decks (hot cues, tempo, seek, sync, key lock, eject with confirmation), Mixer (EQ, filter, gain, faders, crossfader, headphone cue, meters), paginated library search with filters and artwork (opaque track ids, no file paths), Auto DJ monitor and queue management, connection status, layouts remembered per device, safe areas, Add to Home Screen.
- Settings â†’ Remote Access panel and top-bar indicator: enable, interface and port, QR + PIN, approvals, connected devices with latency, per-device profile, revoke, lock remote control, protect master, diagnostics.
- Safeguards: no load over a playing deck or onto Auto DJ's decks, confirmation for eject / clear cue / stopping Auto DJ, held CUE released on disconnect, no command replay after reconnect, stale / duplicate command rejection, lock stops control but not music.
- Limitations: plain HTTP (not encrypted), no mDNS name, no waveforms / loops / effects / stems / events / lighting / guest requests yet. Not tested on physical iPhone/iPad or on macOS. See docs/architecture/REMOTE_COMPANION.md.

## 0.1.59 â€” 2026-12-15

- Added the integrated **Event Plan** workspace: multi-stage scheduling with explicit offsets, fixed/flexible timing, gaps/overlaps and duration-target comparison; event-wide energy control points with inherited or overridden stage objectives; and stage constraints that only tighten event rules.
- Added cross-stage allocation and readiness visibility across selected, locked and linked Set Studio tracks, with stage/status/energy/text filters, missing/ineligible/stale diagnostics, unapproved-duplicate blocking and explicit intentional-repeat exceptions.
- Added versioned Event Execution Plan drafts and confirmation. Plans aggregate schedule, constraints, effective energy, project/snapshot revisions and compact Prepared Stage Set orders. Confirmed history is immutable and source changes create a new stale state/version instead of rewriting it.
- Added a compact worker-backed planning index with incremental updates, cancellation, superseded-result protection and a mirrored local recovery path, plus 100k synthetic-library performance coverage.
- Added Family Christmas Disco, Networking Event and Community Event reference templates, updated Help/About/user guides/architecture, and migrated historical events additively while preserving their prior explicit stage energy.
- Safety boundary: confirming an Event Execution Plan does not start Auto DJ, load decks, advance stages, prepare cross-stage transitions, arm lighting or change controller behaviour. Those remain later Phase 7 work.

## 0.1.58 â€” 2026-12-15

- Added the validated **Prepared Stage Set** workflow for event-linked AI Set Studio projects: detailed current-state readiness, warning acknowledgement, stale-report rejection and an explicit final start action.
- Auto DJ now runs a frozen ordered copy with a locked queue, frozen Transition Lab definitions, per-load event/stage/source/file/restriction checks, safe pause/recovery and live running/diverged/completed status. Event activation and validation still never start audio or lighting.
- Snapshot review now distinguishes membership, mandatory eligibility, missing-file and duration/energy changes and shows affected selected, locked, must-play and transition work. Refresh remains versioned and never silently resequences.
- Legacy Intelligence Review decisions persist and become stale when compared values change. Safe bulk adoption is one rollback-safe transaction with coherent undo; original legacy data is retained.
- Background intelligence work now defaults to deferring when any deck is playing, with Balanced and Maximum Processing options. Assistant write-behind reports save state and keeps failed documents queued for retry.
- Added/updated in-app Help, user guides and architecture/performance records for the full AI Set Studio, Event Sets, Auto DJ and Live Browser workflow.

## 0.1.57 â€” 2026-12-14

- **Packages:** Import packageâ€¦ now sits in the same place on the Playlists screen as on Crates (left list). Playlists have a right-click menu (Open, Duplicate, Create Crate, Export packageâ€¦, Import packageâ€¦, Deleteâ€¦), and the playlist header buttons wrap instead of overlapping the toolbar.
- **Drag to reorder:** crates and folders in the Crates tree, and tracks inside manual crates and playlists.
- **AI Set Studio Auto Fill** can be limited to a chosen playlist, crate, Smart Crate or folder ("Fill from"). A missing source gives an empty pool, never the whole library.
- **Review â†’ Duplicates:** lists the same track imported more than once (same artist and title, lengths within 3 s; different mixes are kept apart), with a suggested copy to keep. Remove a copy from the library (the file stays on disk; the kept copy takes its place in crates and playlists) or rename it (writes the title/artist tags, desktop only).
- **Review â†’ Missing Key:** tracks with no key or Camelot code, with a button to analyse just those tracks.
- Fixed Assistant suggestion saving emitting a change event per queued write, which made bulk accept slow.

## 0.1.56 â€” 2026-12-14

- Fixed the release build: a portable-package test (packing aborted by a missing source file) could leave an unhandled stream error on CI (Node 22), which failed the test run on macOS and sometimes Windows, so 0.1.54 and 0.1.55 shipped without a macOS installer. `writePackage` now never writes to, or reports an error from, an abandoned archive. This release is 0.1.54 plus that fix and the macOS installer.

## 0.1.55 â€” 2026-12-14

- Release pipeline fix: 0.1.54's build failed on flaky timing-sensitive tests on the CI runners, so its release shipped the Windows installer only. CI now retries failed tests (twice, CI only) and reports failing test names as annotations. This release is 0.1.54 plus that fix, with the macOS installer; no app changes.

## 0.1.54 â€” 2026-12-14

- Added a **Grid** column to the music library: âœ“ Auto (trusted analysis), âœŽ Hand (set by hand), âš  Weak (not trusted â€” Beat Mix won't use it), âš  Off grid and âš  Ã—2 / Ã·2?. The tooltip explains each; clicking a badge opens the beat grid editor (loading the track onto a free deck if needed). The column sorts tracks that need attention first and is in the DJ prep and Compact presets (tick "Beat grid" in the column picker otherwise).
- Added a **Beat grid** filter and a "Grid âš " quick chip, plus Smart Crate / advanced-search fields **Beat grid type** and **Beat grid check**, to find and batch-fix tracks whose grids need a look.
- Added a read-only background **grid check**: a hand-set grid that doesn't line up with the audio while the analysed grid does is flagged "Off grid", and an unusually slow (< 75 BPM) or fast (> 175 BPM) grid whose double/half tempo also holds is flagged as a possible octave error. Nothing is changed automatically: right-click â†’ **Apply suggested grid fix** (use the analysed grid, Ã—2 or Ã·2) with the usual undo. A note clears as soon as the grid is edited and is re-checked afterwards.
- Added portable library packages (.dbdjpack): export and import tracks with their preparation data.
- Additive: the grid check is stored as an optional field on the existing preparation record; no schema change and no change to playback, analysis or Auto DJ.
- AI Library Assistant â†’ **Spreadsheet (CSV)**: download every track (or only those with something missing) as a UTF-8 CSV with every field the app needs, a plain-language guide to each column, then upload the filled-in file to preview and apply the differences. Blank cells never erase data, invalid cells are rejected individually, new tags are created on request, and values are stored as user-entered with provenance. Audio files and embedded tags are never modified.
- MusicBrainz lookup now retries without mix text, treats a different mix of the same song as a limited-strength match, and falls back to artist tags when a recording has none.

## 0.1.53 â€” 2026-12-14

- Added provenance-aware Resolved Track Intelligence. Approved Music Library energy, genre and normalised mood/subgenre tags now reach AI Set Studio while audio estimates, DJ danceability (1â€“10), audio danceability (0â€“1) and legacy Set Studio overrides remain separate.
- Corrected advanced-search/Smart-Crate energy provenance: â€œaudio estimateâ€ now means an audio-derived value, not a decorated legacy manual override.
- New manual metadata edits from AI Set Studio now write through Track Intelligence. Existing preparation overrides are preserved and visibly identified; no automatic migration occurs.
- Added **Build Stage in AI Set Studio**: creates or reopens one project per event stage with an immutable, versioned candidate snapshot, duration and energy targets, current eligibility and source diagnostics. Snapshot refresh never silently resequences tracks or removes prepared transitions.
- Event-linked projects limit recommendations and Auto Fill to snapshot-eligible candidates and revalidate mandatory restrictions before playlist handoff. Direct event-linked Auto DJ start remains disabled pending Phase 6.5C.
- Added a Legacy Review inventory with explicit adoption, conflict/identity safeguards, safe bulk review and undo. Original legacy values remain preserved.
- Additive document changes only; no destructive database migration and no audio/playback/lighting algorithm changes.

## 0.1.52 â€” 2026-12-14

- Added the Live Performance Browser, a collapsible two-row toolbar in the embedded library: session timer, manual stage progression (extend / shorten / finish / skip optional), reference deck (Auto or Aâ€“D), search scope with Expand, 15 configurable quick actions (Raise / Maintain / Lower Energy, Floor Fillers, Sing-Alongs, Rescue Floor, Mixable Now, Change Genre / Decade, Surprise Me, Next Stage, Last Song, Requests, Must Play, Not Played), ranking profiles with explanations, related tracks, session played tracking, live requests with undo, must-play reminders and optional per-track session feedback.
- Recommendations are advisory and deterministic. Every candidate passes the Phase 5 mandatory event restrictions first (family approval, verified clean, do-not-play â€¦); Smart Crate overrides, locks, must-play, requests and wider search scopes never bypass them. Nothing is loaded, played or changed except by an explicit row button, which re-checks the restrictions.
- Played tracking counts a track only after it has been audible on a deck (fader Ã— crossfader Ã— mute Ã— master) for a meaningful time. Previews, loads, cues and muted decks never count; Mark / Undo Played are manual.
- Performance: bulk-accepting AI suggestions is now transactional and chunked (6,000 tracks / 12,000 suggestions applied in about 1.5 s in the app, previously a per-field write each). Event evaluation re-evaluates only the stages an edit affects. Suggestion write-behind slows itself while a deck is playing.
- Fixed: a quietly-monitored live deck is now recognised as audible (threshold matches the engine ON-AIR level).
- Additive: no schema change. The live session and preferences are stored in the profile's local storage.

## 0.1.51 â€” 2026-12-14

- Optional MusicBrainz lookup in the AI Assistant (off by default, online, artist + title only) to fill missing genre and year as reviewable suggestions. The Analyse tab explains zero-result runs.
- Added Event Sets in the Music Library: plan a performance with an event profile, 17 editable templates (including a Scouts Christmas Disco), ordered stages and a visually editable Energy Journey.
- Added dynamic and snapshot candidate pools from crates, Smart Crates, saved searches and playlists, with refresh previews, "why is this track here?" and invalid-pool protection (never widened).
- Added a shared event eligibility evaluator: family approval, verified-clean content, explicit, excluded artists/genres, do-not-play and unavailable files. Smart Crate overrides, must-play, locks and selection cannot bypass it.
- Added must-play / do-not-play lists, requests with library matching, a readiness dashboard with music-coverage calculations, offline preparation proposals, and Preparation Queue / AI Set Studio hand-offs.
- Added event activation with a compact stage bar in every library layout. Activation never starts playback or changes Auto DJ, recording or lighting.
- Fixed: resuming an AI classification job immediately after pausing it could silently do nothing.
- Fixed: Analyse-tab mode options were mis-aligned.
- Additive: events reuse the existing document table; no schema change.

## 0.1.50 â€” 2026-12-14

- Added the AI Library Assistant inside the Music Library: Library Health, Analyse, Review Suggestions, Family Review, Ask AI, Smart Crate Assistant and Settings.
- Suggestions never change your metadata until you accept them; your own values are protected, rejections are remembered and every accept can be undone.
- Works fully offline with local rules; an optional Anthropic or OpenAI-compatible provider can be added with explicit consent. Audio, file paths and notes are never sent, and API keys stay in the main process.
- Added pausable, resumable background jobs, natural-language search with an offline parser, event-based crate planning and transparent preference learning.
- Playlists now use the same toolbar, search, filters and columns as the rest of the library while keeping manual order.
- Additive: reuses existing document storage; no existing data changed.

## 0.1.49 â€” 2026-12-13

- Added Smart Crates: saved rules whose tracks are derived and kept up to date as metadata, tags, ratings and the library change.
- Added a visual rule builder with Simple and Advanced modes, nested AND/OR/Not groups, live preview, sorting, ~45 editable templates and "Why is this track here?" explanations.
- Added always-include / always-exclude overrides, dependency handling for tags (rename, merge, delete) and collections, and self-reference protection.
- Added advanced library search: typo-tolerant text search, decade/mood/audience/occasion filters, active-filter chips, folder and library scope, saved searches and recent history.
- Added deck-based BPM and harmonic matching, and saving results as static crates, playlists, M3U8 or Preparation Queue entries.
- Introduced a single shared query engine and a versioned, validated query model for later AI-assistant, event and live-performance features. Additive SQLite migration; no existing data changed.

## 0.1.48 â€” 2026-12-13

- Redesigned the library as a compact three-panel browser: contextual resizable sidebar, track-first centre with a permanent search/filter toolbar, and an optional Preparation Queue panel.
- Replaced the EXPAND control with a PERFORM / BROWSE / PREPARE switch in the separator; switching never interrupts audio or resets deck state, and the choice is remembered.
- Added a dedicated Music Library main-nav item sharing the same library, data and state as the embedded browser.
- Added filters, quick chips, column picker, collapsible panels, keyboard shortcuts (/, Alt+B, Alt+Q, Esc) and in-app naming dialogs (Electron has no window.prompt).
- Preparation Queue is locked while Auto DJ runs from it and never alters a running Auto DJ.

## 0.1.47 â€” 2026-12-13

- Added local-first track intelligence with nullable 1â€“10 ratings, descriptive metadata, content/family review fields, notes and per-field provenance.
- Added normalised multi-category tags, single-track and bulk editing, tag management, quick actions and review queues.
- Kept analysis energy visibly separate from user energy; manual values take precedence in library display, filtering and sorting and survive reanalysis.
- Added configurable library column presets, crate M3U8 export, explicit track copy/move controls, folder moves and keyboard tree navigation.
- Added safe preparation staging while Auto DJ is live, historical SQLite migration coverage and browser persistence fallback.

## 0.1.46 â€” 2026-12-13

- Added non-destructive virtual crates and nested collection folders backed by the existing local library database.
- Added multi-crate membership, manual ordering, favourites, pins, collection search and drag-and-drop organisation.
- Added shared track actions for Add to Crate, Create Crate from Selection and collection membership inspection.
- Reused the persistent Auto DJ queue for track preparation and added crate-to-playlist conversion.
- Added crate Help/About documentation, architecture for all nine planned phases and collection integrity tests.
