# DJ ↔ Lighting Integration (Lighting Phase L5)

Status: implemented 2026-12-08 (on top of L1–L4); released in 0.1.42. Physical hardware checklist §N outstanding.
Physical hardware acceptance (checklist §N) is **outstanding**. Nothing in L5 arms output.

This document covers the shared integration service, Auto DJ / Transition Lab / AI Set Studio lighting, DJ
performance triggers, the hybrid Launchpad profiles, combined recording, rehearsal, timing calibration, ownership,
safety, measured performance and known limitations. L1–L4 are described in
[lighting-performance-integration.md](lighting-performance-integration.md) and
[lighting-show-studio.md](lighting-show-studio.md).

## 1. One integration service, one output path

`src/lighting/integration/` holds the service and its pure helpers:

| File | Role |
| --- | --- |
| `DjLightingIntegration.ts` | The service (`app.djLighting`). It observes DJ state, runs the Auto DJ transition lifecycle and contributes looks. |
| `types.ts`, `config.ts` | The persisted `IntegrationConfig` (in the lighting config, `performance.integration`), with sanitisers. Everything is off by default. |
| `presets.ts` | 13 built-in lighting transition presets, curves, and the 0.35 brightness floor. |
| `blend.ts` | Deck weights (audible, crossfader or Auto DJ clock), focus, and look blending: continuous fields lerp, discrete fields switch, movement is handed over. |
| `triggers.ts` | `TriggerEngine`: DJ event → accent, with cooldown, quantised start, recursion guard, and caps of 12 accents and 60 history entries. |
| `setLighting.ts` | AI Set Studio set-lighting generation and readiness. |
| `ownership.ts` | A read-only ownership / precedence summary (§32). |
| `CombinedRecorder.ts` | Combined DJ + lighting recording (§41–§43). |
| `latency.ts` | Output latency compensation (§46). |

**The output path.** The service is not a second lighting engine:
- It plugs into the existing **ShowStudio ShowLayer** through `ShowStudio.setIntegration()`.
- On each existing 40 Hz lighting tick, ShowStudio asks it to contribute weighted looks (tagged `dj:*`) to the same show frame the arranged shows use.
- That frame then passes through `LightingPerformance` (manual overrides via `held()`, preview isolation), the grand master and maximum output, the UV limit, movement envelopes, the rapid-flashing restrictions and the final-output flash guard, exactly as before.
- Director and reactive changes travel as `frame.side` effects (the existing side overlay).

There is no new timer per trigger or lane, no second clock and no second audio analysis. DJ timing comes from the shared scheduler (`masterTiming` / `deckTiming`), sections from the L3 analysis frame, and stems from the existing stem service.

**DJ inputs:**
- `CommandBus "dispatched"`: accepted commands only. Hot cue *jumps* to an existing cue, beat jumps, effects and sampler pads.
- `ActionScheduler "action"`: only **completed** stem swaps count; rejected or cancelled ones never do.
- A per-tick state diff: track loaded, started or stopped; loop, roll and slip on/off; stem mute/restore; section changes; crossfader crossing the centre.

Events are always emitted (the `event` emitter, used by combined recording). Triggers only act when the integration and triggers are both enabled.

**Failure isolation.** Every integration step runs inside `guard()`. An exception is logged and counted (shown in DJ Integration as "errors caught"), and the tick carries on. DJ audio is never touched.

## 2. Musical event detection corrections (L5A)

- **Absolute evidence alongside auto gain:**
  - a silence gate;
  - level against the track's long-term reference;
  - bass (≤ 120 Hz) presence with hysteresis;
  - positive spectral flux.
  The references re-learn when the master track changes.
- **Confidence classes.** Low-confidence candidates are information only and never act automatically.
- **Results, on synthetic sample-pack material only:**
  - held-out recall 22/24 (92 %), 7 false (76 % precision). L3 on the same material: 0/24, 14 false.
  - Typical detection delay: drops ~1–1.8 s, breakdowns ~4.5–4.9 s (2-bar minimum), builds 2–5.5 s.
  - Analysed / known structure is unchanged: drops are anticipated 8 / 4 bars ahead.
- **Real-music accuracy has not been measured.** The UI and About don't claim it.

## 3. Software timeline and keyframe editing (L5A)

Show Studio → Arrangement now has an interactive editor (`src/ui/lighting/ShowArrangementEditor.tsx`, pure gesture maths in `src/lighting/show/editorMath.ts`):

- **Clips:** drag to move and trim clips (snap, zoom); split, duplicate, copy/paste, mute and delete; loop region by drag.
- **Tracks:** name, mute, solo, record-arm and order.
- **Markers.**
- **Automation:** an SVG keyframe lane per parameter. Add, drag, multi-select, delete, duplicate and copy/paste keyframes; numeric beat/value editing; interpolation, colour and option choice.
- **Undo:** every committed gesture is one undo step through the existing ShowStudio history.

## 4. Auto DJ lighting

**Modes** (`autoDj.mode`):

| Mode | Behaviour |
| --- | --- |
| Disabled (default) | No Auto DJ lighting. |
| Track preferences | Each track's prepared style / palette / section looks. |
| Track shows | The track's own show follows its deck. |
| Intelligent | The Director. |
| Set show | The active set's generated shows and transitions. |
| Hybrid | The set show, falling back to the track show, then to the configured fallback. |

**Lifecycle** (`transition()`, §20). It is read from Auto DJ's own state and clock (`AutoDJ.transitionProgress()`):

- **States:** armed → queued (≤ 30 s) → started → progressing → held / resumed → completed. Off-path outcomes are cancelled, failed and takeover.
- **Resume:** Auto DJ restarts its progress at 0, so the lighting maps it onto the remainder.
- **Which lighting is used:** a saved Transition Lab transition's own lighting first. Otherwise (Set show / Hybrid) the set's generated transition. Otherwise a Blend Steering Group's lighting. Otherwise the default preset.
- **After completion:** the incoming track's show takes over (`followDeckShow`).
- **When Auto DJ stops:** the lighting holds or releases according to `stopBehaviour`. It never blacks out.
- **Decks:** Auto DJ drives decks A/B only (`AUTO_DJ_DECKS`). This is documented, not extended.

**Blending** (§15–§16).
- **Weight source:** what's audible (deck output gain and crossfader assignment, the default), the crossfader, or the Auto DJ clock, shaped by the preset curve (equal power by default).
- **Continuous parameters** lerp.
- **Discrete parameters** (wheel slots, gobos, effects, scenes, Director style) switch once, at w ≥ 0.5.
- **Movement is handed over, never mixed.** The outgoing look fades out until halfway, then the incoming look fades in.
- **Brightness** never dips below 35 %.
- **Four-deck focus:** master, loudest, a pair, all playing decks combined, or per-group decks.

**Lighting-only transition controls** (`lightingControl`, L5D):
- **Hold** freezes the lighting blend.
- **Resume** follows the audio again.
- **Release** drops the transition's lighting.
- **Finish** jumps to the end look.

None of these pause, cancel or finish the **audio** transition. They reset when the next transition starts.

## 5. Transition Lab lighting

`TransitionConfig.lighting` (optional, sanitised) holds a preset and automation lanes:
- brightness, colour blend, effect intensity, reactive depth and per-group intensity;
- discrete lanes for effect selection, Director style, movement and scene (forced to "hold").

The Lab's Lighting panel edits it. Previewing in the Lab rehearses the lighting **in the lighting preview only** (the separate `integrationPreview` frame): the live output never sees a Lab preview. Saved transitions carry their lighting into Auto DJ.

Not implemented (documented): continuous `movement` / `movementIntensity` lanes and an effect-*selection* lane beyond switching.

## 6. DJ performance triggers

There are 21 events: hot cue, loop on/off, roll on/off, slip, beat jump, effect on/off, sampler, stem mute/restore/swap, section, track loaded/started/stopped, crossfader, and Auto DJ started/completed.

**Actions:**
- a look (colour / palette);
- dim;
- scene;
- Director style;
- reactive depth;
- effect intensity;
- release.

**Per trigger:**
- scope: deck, track, set, cue, stem or section;
- group;
- intensity;
- quantised start (beats);
- duration (or until the action is released);
- fades: minimum 120 ms;
- cooldown: minimum 250 ms;
- priority;
- minimum section confidence.

**Limits:** at most 12 simultaneous accents (the lowest priority is dropped) and 60 history entries. A recursion guard prevents trigger → lighting → trigger loops: commands from source `"lighting"` are ignored. Triggers are created **disabled**.

Hot cue / roll hammering is bounded by the cooldown and fades, then by the existing rapid-flashing restriction and flash guard.

## 7. AI Set Studio lighting (L5C)

`generateSetLighting(tracks, settings)` builds one **editable** track show per set track (category "Set show preparations"), with:
- Colour, Brightness and Effects tracks;
- optional Director and Movement tracks (calibrated heads only);
- markers from the analysed sections.

There are three modes:
- **consistent** — a shared palette;
- **energy** — brightness and effects follow energy;
- **personality** — the palette follows key / mood.

Transitions are chosen from the energy step:
- a rise ≥ 1.5 → build-release;
- a fall ≤ −1.5 → breakdown;
- otherwise palette-exchange (personality) or smooth-colour.

**Saving:** it is one undo step. An existing set's lighting is **never replaced silently** (it needs `replace`), and older shows are kept.

**Timing model:** set shows are *track* shows. They follow the actual deck playing that track (seek, loop, beat jump and slip included), so skipped tracks, re-ordered play and manual mixing simply pick the show of whatever is really playing. A pair transition's lighting applies only when that out→in pair actually happens.

**Readiness** (per track): ready, partial, preparing, missing resources, unsupported capability (only when *no* fixture in the target can do it), no prepared lighting, or disabled.

**Blend Steering Groups** may carry optional `lighting` with these settings:
- preset;
- colour;
- brightness (steady / dip / lift, floor 0.6);
- effects;
- reactive;
- movement (hold or hand over);
- Director style;
- trigger suppression.

It applies when both tracks of an Auto DJ transition are in the group.

## 8. Ownership and precedence (§32)

Highest first. `ownership.ts` reports this order, which the DJ Integration tab and the dashboard display:

1. **Blackout / output safety.** Always wins and never stops DJ audio.
2. **Manual overrides.** Held until released; no automation overwrites them.
3. **DJ performance triggers.** Only their parameters, only while their accent runs.
4. **Auto DJ / Transition Lab lighting.** Only the parameters its lanes / preset assign.
5. **Playing show.** Track, set or arranged shows, and launched clips.
6. **Lighting Director / reactive mappings.** On compatible parameters no one above owns.
7. **Manual desk / sound-to-light base look.**

Layers compose inside the single frame, so no two services overwrite each other on alternate ticks.

## 9. Hybrid Launchpad profiles (L5D)

There are six new factory profiles, in the new **Hybrid DJ + lighting** category on selector page 6:

- DJ + Lighting Performance;
- Auto DJ + Lighting;
- Stems + Lighting;
- Transition + Lighting;
- Set Lighting Performance;
- Hybrid Creative Performance.

They're built only from actions in the shared registry. The new actions, in `src/controllers/launchpad/integrationActions.ts`, are:

| Action | What it does |
| --- | --- |
| `autodj.transport` | Hold / resume / mix now. |
| `autodj.setting` | Transition style, length, Auto EQ and prepared transitions. |
| `autodj.stop` | Stops Auto DJ. Destructive: **modifier-only**. |
| `djlight.control` | Enable, triggers, rehearsal, lifecycle status, and lighting hold / resume / release / finish. |
| `djlight.mode`, `djlight.preset`, `djlight.focus` | Auto DJ lighting mode, transition preset and deck focus. |
| `setlight.track` | Readiness LED for the playing / next track. Press loads its show **stopped**; Mixer + press loads it into the preview. |

**Layout rules:**
- **Side button 8 is lighting BLACKOUT** on every bank of every hybrid profile. Blackout affects lighting only: deck, stem and sampler pads keep working.
- **Decks C/D:** DJ + Lighting and Stems + Lighting use bank 2.
- **Live Looper:** it has no controller actions. Hybrid Creative's looper zone is dark apart from the real `mixer.looper.mute` application action. Users customise zones by copying the profile in Launchpad → Edit.
- **Factory IDs, older profiles and custom profiles are unchanged.**

Not implemented: favourites / recently used profiles / shortcuts (§40, "where practical"), and a pad that picks a specific saved Transition Lab transition.

## 10. Combined recording, replay and rehearsal

**Blocker: there is no DJ mix audio recorder.** `recording.toggle` has no handler, and L5 does not add an audio pipeline. A combined session therefore holds:

- **The DJ event timeline.** Every confirmed DJ event and Auto DJ state change, timestamped in ms since start, with the lighting recorder's beat.
- **Sync points.** Taken every 4 s and on every Auto DJ change. Each maps:
  - session time;
  - monotonic time;
  - lighting beat;
  - master deck;
  - tempo;
  - each deck's track and position;
  - the Auto DJ state.

  Pauses, transitions, master changes, beat jumps and loops therefore show as discontinuities.
- **The lighting take.** It is the L4 semantic recorder's live capture, saved as a "Recorded performances" show. It contains semantic actions only: never DMX values, output arming, blackout release or safety settings.
- **`audio: { kind: "none" }`.**

**Limits:** 8 sessions, 1500 events each and 1800 sync points (2 hours), stored in the integration config. Events beyond the cap are dropped and flagged.

**Timing precision:** DJ state changes are observed on the 25 ms lighting tick. Commands are stamped when accepted. This is not sample-accurate, and physical lighting latency is not included.

**Replay** loads the lighting take into the **isolated preview** and plays it: seek and pause via the Show Studio transport. It cannot replay arming or blackout, because they were never recorded. The DJ timeline is shown for inspection (DJ Integration → Combined recording → Timeline). Audio playback of the performance isn't possible (no recording).

**Rehearsal mode** (`setRehearsal`) sends every integration contribution to the preview-only frame, with no Director changes. Rehearsal can show:
- the playing / next track's readiness, with "preview its show";
- the set's shows;
- sections;
- triggers;
- reactive mappings;
- Director reasoning;
- moving-head calibration.

Starting rehearsal never arms output.

## 11. Dashboard

`DjLightingDashboard` is a slim strip in the DJ stage, shown only while the integration is enabled. It can be collapsed (one line), expanded or hidden; the preference is in localStorage.

**The collapsed line** shows:
- output arming;
- blackout;
- the top owner;
- transition progress;
- a warning count.

**Expanded**, it adds:
- now / next track and section;
- next-track readiness;
- the current and next look;
- the Auto DJ lighting state;
- show status;
- reactive mappings and Director mode;
- manual overrides;
- the ownership stack;
- the lighting-only transition controls;
- warnings.

## 12. Timing diagnostics and latency calibration

**Diagnostics.** `LightingService.timing` is passive. It measures the existing tick → output path:
- frame interval and jitter (standard deviation);
- missed frames (> 1.5 × nominal) and late frames (> nominal + 5 ms);
- compute time and submit time;
- scheduler delay;
- action → frame time.

It reports driver completion and physical response as **"not measured"**. The calibration panel is in DJ Integration → Lighting latency calibration.

**Compensation** (`latency.ts`). Users enter delays per protocol (Art-Net, sACN, USB DMX) and per universe, from 0 to 250 ms.
- **One frame for all universes:** every universe gets the same frame on each tick, so the applied advance is the **largest** offset among universes that output. A spread larger than one tick is warned about.
- **What gets advanced** (known-ahead content only):
  - deck-followed track / set show positions (`ShowStudio.setLookahead`, only while the deck plays);
  - Auto DJ transition progress (the transition length is known);
  - quantised trigger starts (never earlier than "now");
  - the test pulse.
- **What is never advanced:** live inferred events (sections, reactive levels, Director decisions, immediate triggers).
- **DJ audio is never delayed.**

**Test pulse.** A bar-locked white pulse on a chosen group: on for the first beat of each bar, about 0.5 Hz at 120 BPM. It runs for 16 bars with the compensation applied, and arming is unchanged.

**External measurement** (recommended procedure):
1. Film a fixture and a speaker together at ≥ 120 fps, or use a light sensor plus a microphone recorded on one device.
2. Play a track with a clear kick on the master deck.
3. Count the frames between the downbeat and the light.
4. Add that to the protocol delay.

The application doesn't invent fixture response figures.

## 13. Safety (§47)

Everything above passes through the existing safety chain. Covered by automated tests:

- **Arming:** DJ actions, Auto DJ, generated shows, recording, rehearsal and config reloads never arm.
- **Blackout:**
  - holds through Auto DJ transitions, set-show playback and DJ triggers;
  - doesn't stop decks;
  - only Mixer + side 8 releases it on Launchpad profiles.
- **Maximum output** caps combined integration contributions.
- **Rapid triggering** is rate-limited by cooldowns (≥ 250 ms) and fades (≥ 120 ms), then by the rapid-flashing restriction and flash guard.
- **Failure isolation:** a failing integration port doesn't interrupt audio or the lighting tick.
- **Preview isolation:** rehearsal, Lab previews and replays use the preview frame only.
- **Movement:** only calibrated heads move, and movement is handed over, not mixed.
- **Imported shows** don't play or arm (L4).
- **The rapid-flashing default is unchanged from L4.** New setups restrict flashing. Existing setups keep their preference, with the one-time notice.

The flash guard is a safety measure, **not certified photosensitivity protection**. No new strobe or laser functionality was added.

## 14. Performance (serial perf suite, simulated output)

Measured 2026-12-08 on the development machine with the fake bridge (no network / USB). The thresholds are the L4 ones, unchanged: 12 ms per 40 Hz tick and 15 ms per LED frame + tick.

| Scenario | Result |
| --- | --- |
| L4 64-track show tick (128 fixtures), for comparison | ~0.59 ms |
| Integration present but disabled vs absent | no measurable difference (within noise) |
| Auto DJ transition blending two 16-track set shows, with triggers (128 fixtures) | ~1.5 ms (6 % of a tick) |
| The same with two 64-track set shows | ~1.8 ms (7 % of a tick) |
| Trigger processing per DJ command (16 triggers) | ~0.6–10 µs |
| Combined recording overhead per tick (64-track set show playing) | ~+0.1–0.4 ms |
| Hybrid profile LED frame + tick (64 fixtures, transition running) | ~1.0–1.8 ms |

Audio-thread work is unchanged: lighting never runs on the audio thread. Four-deck / stems / keylock audio benchmarks are the existing mixer and stem-mix perf tests, and they still pass.

## 15. L5 known limitations (superseded by L6)

- **No DJ mix audio recording.** Sessions have no audio and replay is lighting-only.
- **Event detection is validated on synthetic material only.**
- **Transition lanes:** no continuous movement / movement-intensity lanes.
- **Auto DJ** is limited to decks A/B.
- **Per-universe compensation** is a single advance (the largest offset).
- **Launchpad:** no favourites / recent profiles, and no pad for picking a saved Lab transition. The Live Looper has no pad actions.
- **Physical timing, fixture response and real-hardware behaviour** are unverified until checklist §N is run.

## 16. L6 integration update

L6 keeps this integration on the same 40 Hz logical-lighting path. Combined sessions can reference the post-master WAV and carry monotonic audio-frame synchronization points. Transition automation also accepts defined effect-selection, effect-intensity and calibrated movement-intensity values. It never interpolates arbitrary DMX channels.

The Launchpad pixel display consumes the existing shared analysis frame and MIDI connection. Controller feedback and diagnostics retain ownership of assigned pads; decorative output is limited to explicitly available cells and stops on display exit. External Art-Net input is disabled by default and is admitted only through the configured universe/group ownership gate. It cannot arm output or clear blackout.

Current L6 limits are real-music validation (awaiting authorised tracks), Auto DJ decks C/D, physical acceptance, and independent output timing. The output layer still has one logical future state per tick; independent per-protocol advancement requires future-state evaluation and queue invalidation below that shared state. Blackout, disarm and ownership loss continue to bypass or invalidate delayed work.
