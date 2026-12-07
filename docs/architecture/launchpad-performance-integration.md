# Launchpad Performance Integration — Architecture (Phase 1)

Status: **Phase 1, Phase 2A, Phase 2B and Phase 2C implemented** (December 2026; Phase 2C — scheduler defect fix, native channel pan, shared mixer channel registry, virtual faders, six mixer profiles, pad meters — is §6; Phase 2A — beat jump, slip, beat rolls,
deck effects, Four Deck and Beat Roll profiles, shared performance timing — is §4; Phase 2B — quantised-action
scheduler, live stems, stem swapping, blend presets, Stem Mixer, stem send effects — is §5). Later phases are planned only — see
[the roadmap](../roadmaps/launchpad-development-roadmap.md). Protocol details are in
[docs/hardware/launchpad-mk2.md](../hardware/launchpad-mk2.md); the user guide is
[docs/user-guides/launchpad-performance-guide.md](../user-guides/launchpad-performance-guide.md); the manual
hardware acceptance test is [docs/testing/launchpad-hardware-test-checklist.md](../testing/launchpad-hardware-test-checklist.md).

The Novation Launchpad MK2 is a second, complementary controller: the Pioneer DDJ-SB keeps every
existing mapping and behaviour, and both controllers drive the same application state.

---

## 1. Repository assessment (before Phase 1)

| Area | What exists | Reused by the Launchpad |
|---|---|---|
| MIDI controller architecture | `ControllerManager` (Web MIDI discovery, hot-plug with a 250 ms debounce, one `onmidimessage` per port, MIDI monitor, LED refresh coalesced to a microtask). Declarative mappings (`dbdj.controller-mapping/1`) run by `MappingRuntime`. | Discovery, hot-plug, port routing, monitor. Extended with **device drivers** and SysEx. |
| DDJ-SB integration | Built-in mapping `controllers/profiles/pioneer-ddj-sb.ts`; deck layers (A/C, B/D) in `controllers/layers.ts`; soft takeover. | Untouched. Regression-tested side by side with a simulated Launchpad. |
| Mapping / MIDI Learn | Mixxx XML importer, JSON export, Controller test screen. **No MIDI Learn** (listed as planned in About). | The Launchpad mapping editor is a graphical, action-based editor; it is not MIDI Learn. |
| Command bus + action catalogue | `core/commands.ts`, `core/actions.ts` — every input (controller, keyboard, UI) dispatches action ids; the DJ engine registers handlers. | All Launchpad actions dispatch existing bus actions. Added fixed-slot sampler actions `sampler.pad1–64.play/stop`. |
| Audio engine | Web Audio, one AudioWorklet per deck (`audio/deck-processor.ts`), sample-accurate loops. | Not touched; the Launchpad never runs on the audio thread. |
| Master clock / sync | `DJEngine.masterDeck`, `getBpm`, beat grids; MasterClock UI (`ui/FourDeck.tsx`). No MIDI clock output. | Beat phase/BPM read for LED timing and optional MIDI clock to the MK2. |
| Deck state, 2 / 4 decks | Engine always runs 4 decks; 2 DECK is a view (`workspace/WorkspaceStore.ts`). | Deck actions are "unavailable" for decks hidden in 2 DECK mode. |
| Hot cues | 8 per deck; empty pad = set at playhead, set pad = jump (preview while held on a paused deck); `.clear`; suggested / embedded cue sources with acceptance via the preparation store. | `deckN.hotcue.S` / `.clear` — so cue sources, acceptance, persistence and quantise behaviour are the existing ones. |
| Loops / beat jump | Auto loops 1/32–64 beats (`deckN.beatloop.S`, press same size again to exit), rolls, manual loops, exit/reloop. **No beat jump action exists.** | Beat loops and loop exit. Beat-jump rows are reserved (Phase 2). |
| Sampler (Production Studio) | 64 pads = banks A–D × 16, modes one-shot / gate / toggle / loop, choke groups, mute/solo, pattern recording, chromatic mode, pad volume. Bank-relative `samplerN.play` actions. | Via new fixed-slot actions → `padDown/padUp/stopPad`. No parallel sampler. |
| Production Studio | Arrangement (tracks/clips), piano-roll MIDI editor, Vocal Studio, Live Looper, Drum Transcriber, Sampler. | Studio-following switches to the Sampler profile in Production Studio (opt-in). Deeper integration: Phases 3–4. |
| Live Looper, Vocal Studio | Implemented (pads/mic). | Not mapped in Phase 1 (Phase 3). |
| AI Set Studio, Auto DJ, Transition Lab, Blend Groups, Auto EQ | Implemented; Auto DJ limited to decks A/B. | Not mapped in Phase 1 (Phase 2). |
| Stems | Per-deck stem mute/solo/volume bus actions; DDJ-SB pad mode. | Reachable today through the generic *Application action* mapping; dedicated pages are Phase 2. |
| Learn | DJ Training, Teach Me: Live Looping. | Launchpad lessons: Phase 5. |
| Settings / About | Settings sections in `ui/SystemPanels.tsx`; About renders `about/features.ts`. | New Settings section; About catalogue updated. |
| Persistence | `localStorage` JSON for settings (controller layers, keymap, workspace…); SQLite/IPC for library data. | Launchpad prefs and profiles in `localStorage` key `dbdj.launchpad.v1`. |

## 2. Architecture

```
                         ┌──────────────────────── ControllerManager (one Web MIDI owner) ───────────────────────┐
   USB ──► Web MIDI ───► │ discovery · hot-plug · SysEx access · one handler per port · MIDI monitor              │
                         │   port "PIONEER DDJ-SB"  → MappingRuntime (declarative mapping, unchanged)            │
                         │   port "Launchpad MK2"   → DeviceDriver: LaunchpadMk2Driver → Mk2Session              │
                         └──────────────┬──────────────────────────────────────────┬─────────────────────────────┘
                                        │ input(button, pressed, "hardware")        ▲ diffed LED messages
                                        ▼                                           │
 Virtual Launchpad (React) ── input(button, pressed, "virtual") ──►  LaunchpadPerformance  ── "frame" ──┘
        ▲                                                     profiles · banks · modifier · long press │
        └────────────────────── same LED frame ◄────────────── selector · diagnostics · LED frames     │
                                                                          │ PadActionRegistry (actions)│
                                                                          ▼                            │
                                                   PerformanceHost (studio integration adapter)       │
                                                     dispatch → CommandBus → DJEngine / Sampler        │
                                                     state   ← DJEngine, ProductionStudio, Workspace ──┘
```

### Components (src/controllers/launchpad/)

| Responsibility (spec) | Module |
|---|---|
| MIDI Controller Manager | `controllers/ControllerManager.ts` (+ `controllers/devices.ts` driver interface) |
| Launchpad MK2 Device Adapter | `mk2.ts` (pure protocol), `Mk2Driver.ts` (identity, layout, LED diff/rate limit, MIDI clock, hot-plug) |
| Controller Action Registry | `registry.ts` (`PadActionRegistry`, `PadActionDef`), `djActions.ts`, `samplerActions.ts` |
| Performance Profile Engine | `LaunchpadPerformance.ts` (input, profiles, banks, modifier, long press, lock, studio following, persistence), `profiles.ts` (factory profiles, validation, import/export) |
| LED Feedback Engine | `LaunchpadPerformance.computeFrame()` + `Mk2Session.flush()` |
| Studio Integration Adapters | `host.ts` (`PerformanceHost` for the app), `djActions.ts` (DJ), `samplerActions.ts` (Sampler) |
| Virtual Launchpad, editor, settings | `src/ui/launchpad/*` |
| Diagnostics | `diagnostics.ts` + the Hardware Diagnostics profile |

### Key decisions

1. **Device drivers inside ControllerManager, not a second MIDI stack.** Web MIDI ports are discovered once; a
   port matching a driver gets that driver's session instead of a `MappingRuntime`. This keeps one
   `onmidimessage` per port (no duplicate actions), one hot-plug path, and leaves the DDJ-SB code untouched.
   A mapping forced onto a port by the user still wins over a driver.
2. **One mapping engine for physical and virtual.** `LaunchpadPerformance.input()` is the only entry point;
   the Virtual Launchpad calls it with `source: "virtual"`. Physical and virtual presses are tracked separately.
3. **Actions dispatch existing bus actions.** No deck, loop, hot-cue or sampler behaviour was reimplemented.
   The registry adds what a pad controller needs on top: parameters, availability, behaviour, LED state.
4. **LEDs come from application state.** Each action's `feedback()` reads the engine/sampler; the frame is
   recomputed (≤ 30/s) when the engine, sampler or workspace emits a change; the device adapter sends only
   LEDs that changed, static colours in one batched RGB SysEx message, at most every 20 ms.
5. **Identity before model-specific output.** The MK2 is driven only after its Device Inquiry reply proves
   it is an MK2 (product byte 69h–78h). Without SysEx or a reply it stays idle unless the user opts to trust the
   port name. Other Launchpad models are recognised and reported as unsupported.
6. **Session layout is enforced.** The adapter selects Session layout on connect and re-selects it if notes arrive
   on another channel (a User layout), so a layout change can't silently invalidate pad mappings.
7. **Top row is global; pads and side buttons belong to the profile's bank.** The modifier is a held button
   (default Mixer); a quick tap of that button still runs its own action (profile selector).
8. **Factory profiles are never lost.** Editing a factory profile stores an override; *Restore defaults* removes it.
   Custom profiles are separate documents that can be renamed, exported and deleted.
9. **Deck colours.** The Launchpad uses the app's deck identity (A blue, B orange, C green, D purple — `ui/deckTheme.ts`)
   and the on-screen hot cue pad colours, rather than the spec's suggested blue/purple for A/B, so the hardware
   matches the screen. Semantic colours (green playing/active, amber queued/cue, red warning, dim white available,
   off unavailable) follow the spec.

### Data model

* `LaunchpadProfile` (`dbdj.launchpad-profile/1`): id, name, kind (`performance` | `diagnostics`), factory,
  colour, studio, banks[] → { name, pads[64], side[8], rows? }.
* `PadAssignment`: `{ action, params, modifier?, longPress?, colour?, label? }`.
* `LaunchpadPrefs` (`dbdj.launchpad.v1`): default profile, banks per profile, lock, follow-studio + studio→profile,
  feedback, brightness, beat lighting, modifier button, top-row navigation, long-press time, profiles (custom +
  edited factory), preferred port, trust-port-name.

### Input handling (performance & reliability)

* A press of a button already down from the same source is ignored (duplicate protection).
* A release always reaches the action its press went to (stored at press time), even after a profile, bank or
  modifier change — no stuck preview, gate pad or momentary action.
* Disconnecting the hardware releases everything it held (`releaseAll("hardware")`); losing window focus or
  unmounting the Virtual Launchpad releases virtual holds. Lost note-offs are covered by these releases.
* Destructive actions (delete hot cue) are only valid as modifier actions (validated on save and import).
* Profile switches, bank switches and disconnects never call the audio engine (asserted in tests).
* Nothing is triggered by a (re)connection; the current profile and LEDs are pushed after the identity check.

### Beat-synchronised lighting

| Setting | Behaviour |
|---|---|
| Off (default) | Hardware flash/pulse at the MK2's own rate (120 BPM default, manual p.12). |
| Hardware clock | The adapter schedules 24-ppqn MIDI clock (F8h) at the master deck's BPM using Web MIDI timestamps (look-ahead 120 ms), clamped to 40–240 BPM; stops while the master isn't playing. Tempo follows; phase alignment to the downbeat is not guaranteed by the protocol. |
| Software | The LED engine renders flash/pulse itself from the master deck's beat phase (static RGB frames, ~8 per beat). |

## 3. Testing (Phase 1)

| Suite | Covers |
|---|---|
| `tests/launchpad-mk2.test.ts` | identification, decoding, coordinates, LED index round trip, RGB/palette/flash encoding (byte values from the manual) |
| `tests/launchpad-performance.test.ts` | hot cue trigger/create/delete, loops, loop exit, reserved rows, transport, profiles, banks, selector, lock, studio following, release routing, duplicates, long press, modifier latch, validation, Sampler triggering/LEDs, persistence, import/export, diagnostics, frame throttling, software beat lighting — real `DJEngine` |
| `tests/launchpad-device.test.ts` | the real `ControllerManager` with fake Web MIDI, a simulated MK2 (`tests/helpers/fakeMidi.ts`) and a DDJ-SB side by side: identity, Session layout, layout drift, SysEx refused, unconfirmed identity, shared state and LEDs both ways, single dispatch after rescans, no raw-MIDI Sampler leakage, virtual→hardware LEDs, diffed output, disconnect/reconnect, MIDI clock |

Physical testing: see the [hardware checklist](../testing/launchpad-hardware-test-checklist.md).

---

## 4. Phase 2A — Advanced DJ Performance

### 4.1 What existed, what was added

| Capability | Before | Phase 2A |
|---|---|---|
| Beat jump | none | `DJEngine.beatJump()`; actions `deckN.beatjump.forward/back.{1,2,4,8,16,32}`, size-based `deckN.beatjump.forward/back`, `.size.halve/.double` |
| Slip | `deckN.slip` catalogued, unimplemented; loop rolls had a private "slip" | `DeckState.slip/slipping`, one slip *shadow* per deck shared by loops, hot cue jumps, scratches, (optionally) beat jumps and rolls |
| Beat rolls | `deckN.beatloop.roll.*` (single size, wall-clock return) | stacked sizes, shadow-based return, QUANTIZE-aware start, `deckN.performance.exit`, release on controller disconnect |
| Quantize | catalogued, unimplemented | `deckN.quantize` (default on): rolls and auto loops start on the grid; off = at the playhead |
| Effects | two FX units × 3 slots (echo, delay, reverb, flanger, phaser, filter, bitcrusher, distortion, gate, roll), deck routing | `DJEngine.setDeckFx()` — per-deck triggering on the same units (`deckN.fx.<type>` hold, `.toggle` latch, `deckN.fx.off`) — **no new DSP** |
| Timing | MasterClock UI read beat phase itself; Launchpad host computed phase | `src/core/engine/timing.ts`: `deckTiming`, `quantizeBoundary`, `msUntil`, `PerformanceClock` (master source, transport, epoch on discontinuities, heard position) |
| Auto DJ ownership | "manual actions leave automation active" | `DJEngine.setPerformanceGuard` — while Auto DJ is `TRANSITIONING`, time-moving performance actions on decks A/B are refused with a message |

All new engine features are catalogue actions, so the DDJ-SB (via mapping), keyboard shortcuts, the screen and
future MIDI Learn get them too. The built-in DDJ-SB mapping was **not** changed (its existing roll pads now use the
improved roll engine; see §4.6).

### 4.2 Shared performance timing (`src/core/engine/timing.ts`)

There is no Launchpad clock and no new audio clock. The clock **is** the master deck: its AudioWorklet playhead
(extrapolated by the audio engine between reports) and its beat grid.

* `deckTiming(deck, grid, position, rate, playing)` → BPM (base and heard), beat (fractional, since the first
  downbeat), **phase**, **beat in bar**, **bar**, **current downbeat**, next beat, next downbeat, grid status and
  `reliable` (manual or confidently analysed).
* `quantizeBoundary(timing, unitBeats, "next" | "nearest")` → grid-aligned track time (bars when unit = 4);
  `msUntil(timing, trackTime)` → wall-clock delay at the deck's rate. These are what quantised Sampler launching,
  Looper recording, the step sequencer and clip launching will schedule against (Phases 2E–4).
* `PerformanceClock.snapshot()` → `{ source: "master-deck" | "none", deck, timing, transport, epoch }`. The
  **epoch** increments on every discontinuity — master change, start/stop, BPM/grid edit, or a playhead that is
  > 30 ms (track time) away from where the previous read predicted (seek, beat jump, loop wrap, roll, slip return).
  Consumers re-derive their schedules on a new epoch instead of extrapolating across a jump.
* Positions are the **heard** position: `DJEngine.getPosition()` → `WebAudioEngine.getPosition()` extrapolates the
  worklet's (render-time) reports on the audio output timestamp. *Correction in Phase 2B:* Phase 2A subtracted the
  output latency a second time in `PerformanceClock`, so software beat lighting and MIDI clock ran late by the output
  latency (typically 10–60 ms). The app no longer passes a latency; the parameter remains only for render-time sources.

**Accuracy, separated:**

| Path | Accuracy | Limited by |
|---|---|---|
| Audio actions (beat jump, roll, loop, slip return) | sample-accurate seek/loop in the worklet; position read ≤ one render quantum (2.7 ms) stale | audio engine (unchanged) |
| Quantise maths (`quantizeBoundary`) | exact on the grid | grid correctness (manual grids respected) |
| Software LED blink | frame scheduled at the next ⅛-beat boundary; typical error = timer jitter (~4–16 ms) + USB MIDI | renderer timers |
| Hardware flash/pulse with MIDI clock | **tempo** matches; pulses are beat-aligned (every 24th on a heard beat, timestamped ahead), but the MK2's own flash cycle **phase is not controllable** — the manual documents no MIDI Start / Song Position handling | MK2 firmware |

So: use **Software** beat lighting when the blink must sit on the beat/downbeat; **Hardware clock** gives smooth
tempo-matched flashing with an arbitrary but constant phase offset.

### 4.3 Beat jump

* Jump = `beats × 60 / gridBpm` track seconds (grid BPM, else the tag BPM) — always a whole number of beats,
  so the phase relative to the grid is preserved; a hand-corrected grid is what is used.
* Paused or playing; rate, key lock and SYNC are untouched (a seek), so a synced deck stays locked.
* **Boundaries:** before the start → the earliest same-phase beat ≥ 0; within 50 ms of the end or past it →
  refused with a message (never an accidental stop).
* **Active loop:** the loop moves with the playhead (keeps looping) — refused if it would leave the track.
* **Grids:** no BPM → refused ("needs a beat grid"); tag BPM only or an unreliable analysed grid → performed,
  with a one-time warning per track, the `deckN.grid.reliable` feedback key = 0 (Launchpad jump pads amber, the deck's
  jump size amber).
* **Slip:** only with SLIP on **and** Settings → "SLIP also makes beat jumps temporary": then the jump lasts while
  held and the release returns to the shadow.

### 4.4 Slip

One shadow per deck: `{ pos, at, cause }`, advanced with the deck's rate while playing (brought up to date before
every play/pause/rate change, and on read). Causes and their ends:

| Cause (SLIP on, deck playing) | Starts | Ends → returns to shadow |
|---|---|---|
| loop | any loop becoming active (auto, manual, saved, reloop) | that loop deactivating (exit, same size again) |
| hotcue | jumping to a set hot cue | releasing the hot cue |
| scratch | touching the jog in vinyl mode | letting go |
| beatjump | a beat jump (only with the setting) | releasing the jump |
| roll | **every** beat roll, SLIP on or off | releasing the last held roll |

Rules: an explicit seek (waveform, CUE, jog search, saved loop recall) **cancels** the shadow (no return — the DJ chose
a place). Track load/eject cancels it (SLIP itself stays on, like key lock). Pause pauses the shadow. SYNC is
unaffected (the shadow follows the rate). SLIP off mid-action discards the shadow and keeps playing where it is (a
roll still returns). The shadow is never persisted; hot cues and saved loops are never changed by it (an auto
loop still becomes the deck's "last loop", as before). Since Phase 2B the shadow integrates the rate the audio engine is
really playing (every rate change goes through `setAudioRate`, including SYNC's phase corrections), so it no longer
drifts against a synced deck; jog nudges (pitch bend) are still not integrated (tiny, short).

### 4.5 Beat rolls

`deckN.beatloop.roll.<size>`: press = roll (loop of that size, grid-aligned start with QUANTIZE on), release =
return to the shadow. Several held sizes: the newest plays; releasing it falls back to the newest still held; the
last release ends the roll. Ends safely on: `deckN.performance.exit`, track load/eject, **a Launchpad disconnect**
(the profile engine releases what the unit held), **a mapped controller (DDJ-SB) disconnect** (ControllerManager now
dispatches the release of every button still held on a vanished port — this also fixes a pre-existing stuck-roll /
stuck-preview case on the DDJ-SB). Profile switches don't end a roll: the release still reaches it.

### 4.6 Deck effects

`setDeckFx(deck, type, on)`: uses the FX unit feeding the deck (else FX1 for A/C, FX2 for B/D); uses a slot already
holding that effect, else borrows one (an idle slot, else FX3), routes the unit to the deck if needed — and undoes
all of it when the effect goes off (a borrowed slot gets its effect back unless someone changed it meanwhile). The
saved FX assignments (`settings.fxAssign`) are never changed. Hold = on while held (released on disconnect),
latch = `.toggle`. `deckN.fx.off` switches everything on the deck's units off. Effect parameters stay on the FX bar /
DDJ-SB FX knobs (unit level, beats, parameter). Unit level is whatever the FX unit is set to — at 0 an effect is
silent (by design, existing behaviour).

### 4.7 Auto DJ interaction

Auto DJ owns its transition schedule (existing policy). During `TRANSITIONING`, beat jumps, beat rolls and deck
effects on decks A/B are refused (one message per 3 s per deck; Launchpad pads dim red with the reason in the tooltip;
`deckN.performance.blocked` feedback). Outside a transition, and on decks C/D (reserved for manual use), everything
works. Hot cues, loops and transport keep their existing behaviour (unguarded) — unchanged from before Phase 2A.

### 4.8 Launchpad profiles

| Profile | Version | Layout |
|---|---|---|
| DJ Performance | **v2** | rows 1–2 hot cues A/B, 3–4 loops A/B, **5–6 beat jumps A/B (−16 −8 −4 −1 +1 +4 +8 +16)**, **7–8 effects A/B (Echo, Reverb, Filter, Roll, Gate, Flanger, Bitcrusher, FX off)**; side play/cue/sync/loop exit; bank 2 = C/D |
| Four Deck Performance | v1 (new) | rows = A cues, A loops, B cues, B loops, C cues, C loops, D cues, D loops; side = play/sync per deck |
| Beat Roll Performance | v1 (new) | rows = A rolls, A jumps, … D rolls, D jumps; side = slip / exit per deck |
| Sampler Performance, Hardware Diagnostics | v1 | unchanged |

Modifier (hold Mixer): hot cue → delete; effect → latch; Four Deck loop → roll of that length, play → cue, sync →
slip; Beat Roll roll → normal loop.

**Factory migration** (`profiles.ts`: `FACTORY_VERSIONS`, `factoryProfile(id, version)`, `migrateProfile`): a saved
*edit of a factory profile* is moved to the current version pad by pad — a pad/side/caption still equal to the old
default gets the new default, anything the user changed is kept — and saved once. **Custom profiles are never
changed**; *Restore defaults* gives them the current layout of their factory profile.

New pad actions (`performanceActions.ts`): `deck.beatjump`, `deck.roll`, `deck.slip`, `deck.performance.exit`,
`deck.fx` (effect + hold/latch), `deck.fx.off` — available in the mapping editor ("Deck performance" group).

### 4.9 Phase 2A tests

| Suite | Covers |
|---|---|
| `tests/performanceEngine.test.ts` | beat jump (paused/playing, phase, boundaries, loops, corrected/unreliable/missing grids, sizes, independence), slip (loops, rate, pause, hot cues, cancel rules, configured beat jumps, per deck), rolls (hold/return, overlapping sizes, quantize, exit, roll in slip loop), deck FX (slot reuse, borrowing without changing settings, deck routing, all off), Auto DJ guard, timing (beat/bar/downbeat/phase, quantise boundaries, clock epochs) |
| `tests/launchpad-phase2a.test.ts` | DJ v2 jumps and effects, unreliable-grid colours, FX from other controllers, bank 2; Four Deck (all 32 hot cues, independent loops, modifiers, 2 DECK fallback, no playback interruption); Beat Roll (layout, hold/release, rapid switching, disconnect, profile switch, slip LEDs, exit); held effects released on disconnect/profile switch; virtual/hardware parity; Auto DJ dimming; factory migration and custom-profile preservation |
| `tests/launchpad-device.test.ts` (added) | beat-aligned MIDI clock (pulse grid, continuity, re-derivation after jumps, tempo folding); DDJ-SB unplugged mid-roll; DDJ-SB and Launchpad on different decks at once |

---

## 5. Phase 2B — Stems Performance and Quantised Action Scheduling

### 5.1 Existing stem capabilities (assessment)

| Area | What exists |
|---|---|
| Stems | 4: **vocals, drums, bass, instruments** (`STEM_NAMES`; "other" = instruments) |
| Separation | local HT-Demucs (ONNX Runtime) in a separate worker process (`src/stems/StemService.ts`, `protocol.ts`, `separator.ts`); modes Automatic / Pre-analyse / Realtime / Off; quality setting |
| Caching | local files cached on disk keyed by audio content (tags excluded); Audius in memory only; library pre-analysis |
| Playback | precomputed regions (Int16 vocals/drums/bass, instruments = mix − others) streamed to the deck worklet as they finish, starting at the playhead; the worklet crossfades original ⇄ stem mix (12 ms) only where regions exist |
| Gains | per-stem gain smoothing in the worklet (6 ms); engine state `volume[]`, `muted[]`; actions `deckN.stem.<s>.toggle` / `.isolate` (exclusive solo) / `.volume`, `deckN.stems` |
| FX | each FX unit can be targeted at one stem (`FxUnitState.target`): the worklet sends only that stem into **send** effects (echo, delay, reverb); insert effects always process the whole channel |
| Stale results | each deck job has an identity; results for a replaced track are dropped |
| Limits | separation speed depends on CPU/GPU (GPU via DirectML/CoreML when available); with several decks playing, automatic separation of decks nobody switched STEMS on for waits ("live playback first") |

Nothing was replaced: no second separation engine, no extra decks or players.

### 5.2 Shared quantised-action scheduler (`src/core/engine/scheduler.ts`)

`ActionScheduler.request({ type, key, label, source, owner, decks, quantize, clock, conflictGroup, onConflict,
fallbackImmediate, validate, run, audioScheduled })` → `ScheduledAction { id, status, reason, boundary {deck,
trackTime}, dueInMs, reliable, identity, requestedAt, executedAt }`.

* **Quantise:** Immediate, ⅟16, ⅛, ¼, ½ beat, 1 beat, 2 beats, 1 / 2 / 4 / 8 bars. Bars assume **4/4** — beat grids
  carry no time signature; `firstBeat` is a downbeat (the Beat grid editor's "Set downbeat here").
* **Clock:** the first target deck's grid (`clock: "deck"`) or the master deck's (`"master"`, used for pair swaps).
  No separate clock: `timing.ts` reads the decks.
* **Lifecycle:** requested → queued → executing → completed, or cancelled / rejected / failed (with a reason).
  Observable: `pending()`, `recent()`, `queued(key)`, events `change` / `action`.
* **Execution:** every 10 ms the queue is re-checked. Audio actions (`audioScheduled`) are committed
  80 ms + the renderer's work-ahead before the boundary with the boundary's **audio-clock** time; the deck worklets
  apply the change at the start of the render quantum that contains it — all target decks in the same quantum.
  Other actions run on a JS timer at the boundary.

| Discontinuity | Behaviour |
|---|---|
| Tempo change | boundary is a track time; the wait is recomputed every tick |
| Master deck change | master-clocked actions re-anchor to the new master's next boundary |
| Pause (reference deck) | waits; resumes counting when it plays |
| Seek / beat jump / loop wrap / roll / slip return (playhead > 30 ms off prediction) | re-anchored to the next boundary after the new position — never "catches up" |
| Beat-grid correction | re-anchored on the corrected grid |
| Track load on any target deck | **cancelled** (identity check) — never runs on the new track |
| Reference deck loses its grid | cancelled ("timing lost") |
| No timing (no grid / no master) at request | **rejected**, unless the user enabled "no grid → now" (`fallbackImmediate`) |
| Estimated / unreliable grid | queued, flagged `reliable: false` |
| Auto DJ takes the deck before the boundary | **rejected at execution** (ownership re-checked) |
| Same conflict group queued | replaced (default) or refused (`onConflict: "keep"`) |
| Controller disconnect | its actions (`owner`) are cancelled; others survive. Profile switches keep queued actions (they were explicit) |

**Measured accuracy** (tests/stemScheduling.test.ts, real worklet code, sample-exact comparison against an
identical control deck): the change starts on the first sample of the quantum containing `at`, never before
`at − ½ quantum`, at most ½ quantum (1.33 ms at 48 kHz) off; two decks with the same `at` change in the same
quantum. End-to-end (live app) adds the playhead estimate error (≤ ~1 render quantum) and a late commit when the
renderer stalls > ~80 ms (then the change applies immediately, late). Not sample-accurate; not yet measured
on hardware audio output.

~~Known limitation~~ **fixed in Phase 2C (§6.1):** an *immediate* stem change on a deck during the ~100 ms commit
window of a queued change on the same deck used to apply the queued change early.

### 5.3 Stem engine additions (`DJEngine`)

* State per deck: `muted[]` (base), `soloed[]` (several allowed: only soloed play), `held[]` (momentary isolation
  layer), `trim[]` (blend gain protection, separate from the user's `volume[]`). `stemGains()` combines them;
  every change sends the heard mix plus the scheduled timeline (`stemsMix(deck, enabled, gains, schedule)` — §6.1).
* `setStemState(deck, patch, at?, tag?)` (sparse patches since 2C), `holdStem(deck, k, on, owner)`, `releaseStemHolds(owner?)`,
  `restoreStems(deck, at?)`, `stemReadiness(deck)`.
* **Layering:** a hold never edits `muted`/`soloed`; releasing removes only that owner's hold, so a mute or solo made
  while holding survives the release. Holds release on controller disconnect (owner) and are cleared by restore.
* **Readiness:** `unsupported` (no model / mode off / stream) · `failed` · `not-prepared` · `preparing` · `partial`
  (separating, but stems exist at the playhead) · `ready`. Stem actions need `ready` or `partial` — an unprepared
  stem pad is refused (never "mutes the deck" silently); restore always works. `StemService.prepare(deck)` starts a
  waiting separation (Pre-analyse cache miss, or automatic held back while several decks play) on the existing worker.
* **Stem send effects:** `setStemFx(deck, stem, echo|delay|reverb, on)` targets the deck's FX unit at the stem and
  uses the Phase 2A slot borrowing; restores the unit's target afterwards. One stem per FX unit at a time (FX1 A/C,
  FX2 B/D). Needs separated stems at the playhead.

### 5.4 Stem FX — supported and deferred

| Effect | Per-stem? | Why |
|---|---|---|
| Echo, Delay, Reverb | **Yes** (send) | the worklet already sends a single stem into a unit (stem mask) |
| Filter, Gate, Roll, Flanger, Bitcrusher, Phaser, Distortion | **Deferred** | inserts run on the whole channel after the worklet. Per-stem inserts need either 4 stem outputs per deck worklet feeding per-stem insert chains (4 × 7 nodes × 4 decks, ~4× FX CPU) or insert DSP inside the worklet per stem. Estimated effort: worklet output topology + FX graph rebuild; to be planned with Phase 2C/2E |
| Several stems on one unit at once | Deferred | the stem mask is per unit and the engine exposes one target |

### 5.5 StemPerformance service (`src/stems/StemPerformance.ts`)

One implementation behind the Launchpad pads, the catalogue actions and the Stem Blend panel:
`request(op, {quantize, source, owner})` for `mute | solo | restore | level | source | blend`, `hold`, `prepare`,
`cancelDeck`, `cancelPair`, `pairSources`, `queuedSourceFor`, presets. A second request with the same key while
queued cancels it.

**Swaps** (`source`, `blend`): pair A/B or C/D; per stem "a" | "b" | "both" | "none" set as mute flags + trim on both
decks with **one audio-clock time** — outgoing and incoming copies ramp in the same 6 ms window (no gap, no
doubling). "Both" = −3 dB each (preset `bothGainDb`). Validation at request **and** execution: both decks loaded,
in the workspace, stems ready, unchanged tracks, timing, Auto DJ ownership. Warnings (non-blocking): a source deck that
isn't audible (fader/crossfader/mute), decks not beat-matched (> 2 % BPM apart, neither synced). Never changes
crossfader, faders, playback or sync.

**Preset format** (`dbdj.stem-blend/1`, custom presets in `localStorage` `dbdj.stemBlendPresets.v1`):

```json
{ "schema": "dbdj.stem-blend/1", "id": "my-vocal-swap", "name": "My Vocal Swap", "builtIn": false,
  "description": "…", "sources": { "vocals": "b", "drums": "a", "bass": "both", "instruments": "a" },
  "bothGainDb": -3, "quantize": "default" }
```

Pair-relative ("a" = the pair's first deck) so Transition Lab / Blend Steering Groups (Phase 2D) can reuse it.

| Built-in | vocals | drums | bass | instruments |
|---|---|---|---|---|
| Acapella Blend | 1 | 2 | 2 | 2 |
| Bass Swap | 1 | 1 | 2 | 1 |
| Drum Swap | 1 | 2 | 1 | 1 |
| Vocal Swap | 2 | 1 | 1 | 1 |
| Instrumental Blend | — | 1 | 1 | both |
| Double Drop | both | both | both | both |
| Clean Stem Transition | — | 2 | 2 | 1 |
| Restore All Stems | everything back on both decks (mutes, solos, holds, trims cleared) | | | |

Settings (`dbdj.stemPerformance.v1`): deck quantise (default next beat), swap quantise per pair (default next bar),
"no grid → now" fallback (off).

### 5.6 Launchpad profiles (Phase 2B)

| Profile | Layout |
|---|---|
| Stems Performance | per deck A–D two rows: pads 1–4 mute V D B I, 5–8 solo; then 1–4 hold-to-isolate, 5–8 restore stem. Side: restore all / cancel queued per deck. Mixer + pad = prepare stems |
| Stem Swap Performance | rows 1–4 (A/B) and 5–8 (C/D): pads 1–4 = stem from first deck / second / both / neither; pads 5–8: Vocal, Drum, Bass Swap, Acapella · Instrumental, Double Drop, Clean, Restore · prep, prep, Q now, Q beat · Q bar, Q 2 bars, Q 4 bars, cancel. Side: STEMS on/off and SYNC per deck |
| Stem Mixer | bank 1 A/B, bank 2 C/D: 8 columns (V D B I × 2 decks), top = 0 dB … −3, −6, −10, −15, −21, −30 dB, bottom = silent. Mixer + pad = mute; side = column back to 0 dB (Mixer + side = restore all stems of the deck) |
| Stem FX Performance | per deck two rows: echo V D B I · reverb V D B I; delay V D B I · hold-isolate. Hold, Mixer + pad latches. Side: FX off / restore stems per deck |

New pad actions (`stemActions.ts`): `stem.mute`, `stem.solo`, `stem.hold`, `stem.restore`, `stem.level`, `stem.fx`,
`stems.prepare`, `stems.cancel`, `stems.toggle`, `stem.source`, `stem.blend`, `stem.pair.quantize`, `stem.pair.cancel`.
The profile selector now pages (8 profiles per page; ▲ ▼ while it is open) — there are 9 factory profiles. No
existing factory layout changed, so no migration; custom profiles untouched.

LED states: bright stem colour = playing · dim = muted/available · white = soloed / held · amber flashing = queued ·
pulsing = separating · near-black = not prepared · dim red = failed / Auto DJ owns the deck · off = unavailable.

### 5.7 Test infrastructure and performance

* `vite.config.ts` → two Vitest projects: **unit** (all functional files, parallel) and **serial**
  (`tests/perf/**`, `keylock.test.ts`, `separator.test.ts`: one file at a time, after the unit group, `groupOrder 1`).
  `npm test` runs both; `npm run test:perf` runs the serial group. Thresholds unchanged.
* `tests/perf/stem-mix.perf.test.ts` (real worklet, all decks per 128-frame quantum = 2.67 ms; this laptop, Node/V8):

| Load | Measured (3 runs) | Budget used | Test limit |
|---|---|---|---|
| 2 decks, stems + key lock | 465–476 µs | ≈ 17.6 % | 800 µs |
| 4 decks, stems + key lock | 862–930 µs | ≈ 33 % | 1600 µs |
| 4 decks, stems, no key lock | 145–150 µs | ≈ 5.5 % | 800 µs |

Key lock (time-stretch) dominates; stem mixing itself is cheap. Separation (ONNX in the worker process) is not part
of these numbers. In the browser the worklet competes with the UI thread differently; check Diagnostics →
render load on the real setup.

### 5.8 Tests (Phase 2B)

`tests/scheduler.test.ts` (17), `tests/stemPerformance.test.ts` (24), `tests/stemScheduling.test.ts` (4, real
worklet), `tests/launchpad-stems.test.ts` (21), `tests/perf/stem-mix.perf.test.ts` (3), plus the slip-rate test in
`tests/performanceEngine.test.ts`.

## 6. Phase 2C — Hardware Mixer and Audio Control

### 6.1 Scheduler defect (Phase 2B) — root cause and fix

**Symptom.** An immediate stem change on a deck within ~100 ms before a queued change on the same deck made the
queued change play early.

**Root cause** — two coupled faults:
1. `DJEngine.patchStems(deck, patch, at)` wrote the queued change into the deck's *heard* JS state at **commit** time
   (~100 ms before the boundary) and only delayed the audio. The next immediate change then sent the whole gain array,
   which already contained the queued change, as "now".
2. The worklet's immediate `stemsMix` cleared its pending list ("the newest full mix wins"), so the scheduled point
   was dropped too.
Patches were also whole arrays, so a queued mute of one stem carried stale values for the others.

**Fix** (no reduction in timing accuracy, no disabled scheduling):
* **Two layers in the engine:** `state.decks[d].stems` is what is heard; `stemQueue[d]` holds changes committed for an
  audio-clock time. `setStemState(deck, patch, at, tag)` queues when `at` is in the future, applies otherwise.
  Patches are **sparse** (`StemPatch`: only the stems an action sets; `null` = keep), so an immediate change to
  another stem composes with a queued one, and a queued change sets its stems to its value at the boundary whatever
  happened in between — the result is the same whether an immediate change lands before or inside the commit window.
* **Whole timeline per message:** `AudioEngine.stemsMix(deck, enabled, gains, schedule)` sends the heard mix *and* the
  deck's complete timeline (one point per distinct time, each the full mix from then). The worklet applies the
  heard mix now and **replaces** its pending list with `schedule`; a message without `schedule` keeps pending points
  (an immediate change never consumes them). Points are still applied at the start of the render quantum containing
  `at` — multi-deck atomicity unchanged.
* **Folding:** a queued change becomes heard state when the audible clock passes it (`settleStems`, called by the
  scheduler on completion, by any stem write, and by a self-re-arming timer), so UI/LEDs follow the audio rather
  than the commit.
* **Scheduler lifecycle:** a committed audio action stays live (`status: "executing"`, still in `pending()`, pads keep
  flashing) until the audible clock reaches it, then `completed` + `settle()`. Until the renderer is within
  `REVOKE_MARGIN_S` (8 ms) + render-ahead of it, it can be **revoked** (`ActionRequest.revoke(id)` →
  `engine.cancelStemChanges("sched:<id>")`) by: second press, explicit cancel, cancel buttons, controller disconnect
  (`cancelOwner`), replacement by the same conflict group, track change, Auto DJ taking the deck, and timing
  discontinuities (seek, jump, loop wrap, grid change, pause or tempo change → revoked and re-anchored to the next
  valid boundary, re-committed when due). Inside the margin it is already playing: cancel returns false.
* **Explicit replacement is unchanged:** an immediate action in the *same conflict group* (e.g. solo on the stem a
  mute was queued for) replaces the committed change — that is the only way an immediate action touches it.

Regression tests: `tests/schedulerRegression.test.ts` (19, deterministic manual clock + fake audio clock): immediate
changes 500/150/95/60/30/12 ms before the boundary, same-group replacement, other-action same-stem equivalence,
several pending actions on two decks (one shared audio time), different boundaries in order, second press inside the
lookahead, too-late cancel, controller disconnect, track change, seek re-anchor, pause, Auto DJ ownership, sparse
engine timeline, tag revoke. Worklet: `tests/stemScheduling.test.ts` (immediate message keeps the pending point,
timeline replacement, empty timeline revokes).

### 6.2 Existing mixer architecture (assessment)

| Piece | Where | Notes |
|---|---|---|
| Deck channel A–D | `WebAudioEngine` graph per deck | worklet → trim → EQ low/mid/high (shelf/peak/shelf; `mixerMath` −40 dB kill … +6 dB) → HPF → LPF (single colour-filter knob, fixed Q 1, no resonance control) → FX slots (two units × three slots, dry/wet) → *[pan, new]* → fader × crossfader × mute → post-fader meter (AnalyserNode) → master bus; PFL send from before the fader |
| State | `DJEngine.state.mixer` (`ChannelState`: gain, eqHigh/Mid/Low, kills, filter, volume, pfl, mute) | **not persisted across restarts** (only captured by manual mashup setups) |
| Master | master gain → clip guard (soft limit above −1 dBFS) → output; master meter is before the clip guard | `masterLevel` fader curve v² (max = unity) |
| Headphones | cue bus + master → head mix → head level → outputs 3/4 | **4-output routing only**; stereo = no headphone path |
| Crossfader | `crossfaderGains` (smooth / additive / sharp), A / THRU / B per channel | Auto DJ drives it mid-transition |
| Smoothing | every AudioParam `setTargetAtTime(…, 8 ms)`; stems 6 ms in the worklet | |
| FX units | 2 units, 3 slots, `mix`, `beats`, deck assignment, `target` (deck or one stem, send FX only) | Phase 2A performance FX borrow slots and put them back; Auto DJ Echo Out borrows a unit and restores it |
| Sampler | Production Studio pad bus (`padVolume` 0–150 %) | → `createProductionOutput()` |
| Production / arrangement / previews / count-ins / Teach Me | each `createProductionOutput()` | track gain/pan baked at playback start (not live-controllable) |
| Live Looper | its own bus → track gains (volume/mute/solo, live) | → `createProductionOutput()` |
| Vocal Studio | mic → trim → meter; monitor gain (`monitorLevel`, `monitor`) → `createMonitorOutput()` (headphones in quad) | own mic level meter |
| Meters | AnalyserNode peaks: decks (post-fader), master | none on studio sources (added: see 6.4) |
| Soft takeover | `controllers/softTakeover.ts` via `engine.getActionValue()` | any absolute action the engine can read |
| Auto DJ ownership | `setPerformanceGuard` (decks A/B mid-transition), Auto EQ per-band takeover on manual input | |

What did **not** exist: channel pan; any channel abstraction across decks and studios; a Looper output level; meters
on studio outputs; channel solo on the DJ mixer (it has PFL — not added).

### 6.3 Native channel pan

* **Law** (`mixerMath.panGains`): a stereo **balance**. Centre (±2 % detent) is exactly `[1, 1]` — image and level
  untouched. Turning one way only attenuates the other side (cosine: −3 dB half-way, silent at the end); gain is never
  added, the channels are never summed (no mono fold-down, no phase cancellation). Chosen over Web Audio's
  `StereoPannerNode`, whose stereo mode folds one side into the other (up to +6 dB on correlated material).
* **Mono/stereo:** the deck worklet always outputs two channels (a mono file plays on both); the pan input node is
  forced to 2 channels ("explicit", "speakers"), so any mono input is up-mixed before the split and moves across the
  field; its level falls towards the extremes (balance, not equal-power panning).
* **Placement:** post-FX, **post-PFL tap, pre-fader**: `post → splitter → gain L / gain R → merger → fader → meter →
  master`. The headphone cue never follows the pan; the meter shows the panned signal.
* **Smoothing:** the two gains use the mixer's 8 ms `setTargetAtTime`, like every other channel parameter.
* **State/persistence:** `ChannelState.pan` (0..1, 0.5 = centre), like EQ and volume: captured by manual mashup
  setups (older setups restore centred), reset on restart (channel state isn't persisted). Actions
  `mixer.channelN.pan` (absolute — soft takeover/MIDI Learn), `.pan.reset`, `.pan.left/right` (steps between the
  virtual fader's positions). UI: a thin balance slider above CUE in each strip (double-click = centre).
* Only the deck channels have pan. The studio channels have none (their audio is mono-summed or already panned per
  track inside Production Studio); not added.

### 6.4 Shared mixer channel registry (`src/core/mixer/`)

* `registry.ts` — `MixerRegistry` of `MixerProvider`s. A `MixerChannel` declares its controls (`params`: volume, gain,
  pan, eq.*, filter, blend, position — each with a `FaderSpec`), `toggles` (mute, solo, pfl, kill.*) and meter source.
  `MixerChannelState` reports values, toggles, `unavailable` (whole channel), `disabled` (one control), `owners`
  (automation) and `overridable`. `set / toggle / reset` refuse unknown, unsupported, unavailable, disabled and owned
  controls (owned + `override` only where the owner supports takeover). A future studio registers a provider — the
  Launchpad driver doesn't change.
* `channels.ts` — the real channels:

| Channel | Controls | Meter | Notes |
|---|---|---|---|
| Deck A–D | volume, trim, pan, EQ ×3 + kills, filter, mute, PFL | post-fader | via the same bus actions as the DDJ-SB. No solo (DJ mixer has PFL). C/D unavailable in 2 DECK mode. PFL disabled without 4-output routing |
| Master | volume | before clip guard | never muted/soloed from a controller |
| Headphones | level, cue/master blend | — | unavailable without 4-output routing — never re-routed to the master |
| Crossfader | position | — | owned by Auto DJ mid-transition (no override) |
| Sampler | pad volume (shown/set ≤ 100 %) | studio return | **shared bus**: Sampler pads, Production Studio playback, previews, count-ins and Teach Me sounds |
| Live Looper | output level, mute (new, persisted `dbdj.looper.output`) | looper return | its existing bus |
| Loop track 1–8 | volume, mute, solo | — | existing track controls |
| Vocal | monitor level; mute = monitoring OFF | mic input (after trim) | controllers can **never** switch monitoring on (feedback); unavailable without a mic input |

* **Studio returns** (`WebAudioEngine.createProductionOutput(tag)`): inputs with the same tag sum at unity into the
  master with one AnalyserNode each — `"studio"` (default) and `"looper"`. Audio is unchanged (unity sum); this adds
  the missing meters, it is not a second mixer. `getLevels().buses`.
* `meters.ts` — `MeterBank` ballistics on those existing levels (see 6.7).
* `virtualFader.ts` — fader maths (6.5). Catalogue actions for the studio channels: `mixer.sampler.volume`,
  `mixer.looper.volume`, `mixer.looper.mute`, `mixer.vocal.monitor.level`, `mixer.vocal.monitor.off` — through the
  registry (same checks).

New engine catalogue actions per deck channel: `pan`, `pan.reset`, `pan.left`, `pan.right`, `eq.reset`,
`eq.high/mid/low.reset`, `filter.reset`, `volume.up`, `volume.down`; global `mixer.crossfader.center`,
`fx.unitN.reset` (releases performance/stem FX on the unit first — borrowed slots restored — then all off, level
and parameters to defaults; effect choices and assignment kept).

### 6.5 Virtual faders (`src/core/mixer/virtualFader.ts`)

* **Unipolar** — 8 pads, bottom = minimum, top = maximum = **unity** for every volume (never above).
  Volume pads: −∞, −30, −21, −15, −10, −6, −3, 0 dB (`VOLUME_FADER` on the channel fader curve v²; `GAIN_FADER` for
  linear gains — Sampler, Looper, Vocal; the Stem Mixer uses the same scale). Display: the pad **at or below** the
  value (never over-states the level).
* **Bipolar** — pan, EQ, filter, trim, crossfader: the two middle pads are **both** the exact neutral (a double-width
  centre detent); three pads each side. EQ: full cut, −12, −6, flat, flat, +2, +4, +6 dB (the existing range);
  filter: LPF end … open … HPF end; pan: L100, L67, L33, centre, centre, R33, R67, R100.
* **Fine** (Mixer modifier + pad): a step towards the pad — 1 dB for volumes (from silence: −60 dB first), 1/64 of the
  travel otherwise; a centre pad resets. Also the explicit takeover of an Auto EQ band.
* **Cells** (`faderCell`): off · fill · cap · floor (silence pad) · floor-active · centre · centre-active; painted by
  `faderLed` (shared with the Stem Mixer).

### 6.6 Launchpad mixer profiles

Pad actions (`src/controllers/launchpad/mixerActions.ts`): `mixer.fader`, `mixer.toggle`, `mixer.reset`,
`mixer.step`, `mixer.meter` (live), `mixer.meter.reset`, `mixer.fx.fader`, `mixer.fx.slot`, `mixer.fx.assign`,
`mixer.fx.target`, `mixer.fx.beats`, `mixer.fx.reset`, `controller.bank.select`. Parameters are "choice" params
(channel ids, controls), so the mapping editor, import validation and MIDI Learn handle them without special cases.
Factory profiles (all `factoryVersion` 1; no existing layout changed → no migration):

| Profile | Layout |
|---|---|
| Channel Mixer | columns Deck A–D, Sampler, Live Looper, Vocal, Master: volume faders. Side n = column n: mute (press again to restore; Mixer + side = PFL / solo); Sampler side = stop all pads; Master side unassigned. ▼ bank 2: loop tracks 1–8 (side mute, Mixer + side solo) |
| EQ Mixer | pages High / Mid / Low (side 1–3). Columns 1–4: that band for decks A–D (Mixer + bottom pad = kill; hold a centre pad = all bands flat). Columns 5–8 (decks A–D): kill, reset band, reset all bands, CUE |
| Filter & Pan | page Filter: decks A–D filter (up = HPF, down = LPF, centre = open), columns 5–8 reset / step ▲ / step ▼. Page Pan: decks A–D pan, columns 5–8 centre / step right / step left. Side 1–2 pages |
| FX Mixer | page 1: FX1 level + slot 1–3 parameters (cols 1–4), FX2 the same (5–8). Page 2: per unit slot on/off, next/previous effect, target, beats −/+, reset, deck assignment A–D. Side: slot on/off + reset per unit |
| Performance Mixer | two columns per deck A–D: high kill · play, mid kill · sync, low kill · CUE, EQ reset · mute, filter ▼ · ▲, pan ◀ · ▶, volume − · +, echo on · FX off. Mixer: kills → reset band, play → cue, filter/pan → neutral, volume → 1 dB |
| Audio Meter Bridge | 8 meter columns (Channel Mixer order); press = clear that peak; side 8 = clear all |

Suggested-but-unsupported assignments: **Solo** on Performance Mixer → CUE (PFL); **filter resonance** → none (fixed
Q); **per-channel FX** → the two shared units, shown as such (assignment lit in deck colours, target in the stem's
colour, violet while Auto DJ's Echo Out uses the unit — refused then). The Master is never muted or soloed.

**Navigation:** unchanged global top row (▲▼ banks, ◀▶ profiles, Session selector, User 1 DJ, User 2 Sampler, Mixer =
modifier). Pages inside a profile via `controller.bank.select` on side buttons or ▲▼. Profiles are categorised
(`profileCategory`: DJ, Sampler, Stems, Mixer, Diagnostics); the factory order puts DJ/Sampler/Stems on selector
page 1 and the six Mixer profiles + Diagnostics on page 2.

**LED language:** channel colour fader (cap bright, fill 35 %), dim red silence pad, white exact centre, muted =
dim red fader, violet = automation-owned, dark = unavailable or unsupported. Meters: green, amber (−6/−3 dBFS), red
top pad only at full scale.

### 6.7 Meters and MIDI traffic

* Scale (dBFS): segments −48, −39, −30, −21, −12 (green), −6, −3 (amber), 0 (red, only when a sample reaches full
  scale — never a visual threshold; latched 2 s). Floor selectable −60 / −48 / −36. Instant attack, release 24 dB/s
  (6–60), peak hold 1.5 s (bright pad). Reads existing analysers; no second pipeline.
* Refresh only while a meter is on the grid (`PadActionDef.live`), at 10 / 15 / **20** / 30 fps (Settings →
  Launchpad). The MK2 session sends only changed LEDs, batched in ≤ 80-LED SysEx messages.
* Measured (tests/launchpad-mixer.test.ts, all 8 meters random-walking every 20 ms for 10 s, 20 fps, real
  `Mk2Session`): **184 bytes/s, 11.5 messages/s, ≈ 23 LED updates/s**; nothing at all while levels are steady.
  For scale: MIDI 1.0 DIN carries 3125 bytes/s; the MK2 is USB. Real music will differ — not measured on hardware.

### 6.8 Multi-controller synchronisation and ownership

* One state: deck controls go through the command bus (`source: "midi"`), studios through their own setters; LEDs,
  the software mixer and the Tools → Launchpad → Mixer readout all read the same state. A DDJ-SB move updates the
  Launchpad fader within one LED frame (≤ 33 ms coalescing); stem gains never touch channel volume (separate state).
* **Pickup:** the existing soft takeover reads `engine.getActionValue()` (now including pan): after a Launchpad change
  the DDJ-SB's knob/fader waits for pickup instead of jumping (tested). DDJ-SB mapping unchanged.
* **Auto DJ:** mid-transition it owns the crossfader (refused, no override), decks A/B's Auto EQ bands (refused unless
  the Mixer modifier is held = the existing Auto EQ takeover for that band and transition), and the FX unit its Echo
  Out borrowed (refused). Everything else stays available — volume, trim, pan, filter, mute, PFL on A/B, all of C/D,
  the studio channels. Nothing cancels Auto DJ.
* **Safety:** registry writes clamp to the control's range (no channel or master above unity); Vocal monitoring can only
  be switched off; profile switches, controller disconnect and reconnect change no mixer state (momentary actions
  are released; mutes stay).

### 6.9 Performance (Phase 2C)

| Measurement (main thread unless noted) | Result |
|---|---|
| `panGains` | 0.09–0.18 µs per call |
| Mixer parameter change (registry → bus → engine → audio params) | 12–17 µs |
| Channel Mixer pad press + release end to end | 18–28 µs |
| LED frame, Audio Meter Bridge (64 meter pads) | 0.10–0.19 ms (≤ 0.4 % of a 20 fps frame) |
| LED frame, Channel Mixer | 0.16–0.18 ms |
| LED frame, DJ Performance (after the profile-cache fix) | ≈ 0.21 ms (before: ≈ 7 ms — estimated from component costs) |
| Deck worklet (audio thread) | `process()` unchanged; pan = 2 native GainNodes per deck (not measurable offline) |

**Defect found and fixed by the perf test:** `LaunchpadPerformance.getProfiles()` rebuilt every factory profile on
every call, and the LED engine called it for every button of every frame — 11 ms (Meter Bridge) to 19 ms (Channel
Mixer) per frame with 15 factory profiles. Factory profiles are now built once (deep-frozen, `factoryProfileList()`)
and the merged list cached until saved profiles change: ~100× faster frames for every profile.

Stem/key-lock worklet budget (`npm run test:perf`), measured while the user's own DBDJ app was running and busy
(≈ one core): 2 decks + key lock 507–611 µs, 4 decks + key lock 1013–1115 µs, 4 decks no key lock 205–208 µs — all
inside the unchanged limits; higher than the quiet-machine Phase 2B figures (465–476 / 862–930 / 145–150) because
of that load (Phase 2C did not change the worklet's `process()` path). Offline figures only — not real audio-output
latency or headroom.

### 6.10 Tests (Phase 2C)

`tests/schedulerRegression.test.ts` (19), `tests/virtualFader.test.ts` (16), `tests/meters.test.ts` (8),
`tests/mixer.test.ts` (30 — pan law/engine/Web Audio graph via `tests/helpers/fakeAudioContext.ts`, registry,
ownership, FX reset, soft takeover), `tests/launchpad-mixer.test.ts` (29 — six profiles, navigation, persistence,
import validation, parity, disconnect, MIDI traffic), `tests/perf/mixer.perf.test.ts` (5, serial), 2 new worklet
tests in `tests/stemScheduling.test.ts`.
