# Lighting Show Studio — Phase L4 architecture

Phase L4 (Lighting Sequencer & Show Designer) adds step patterns, arranged shows with automation, a clip launcher, a
live performance recorder, a show library with portable export / import, templates and an isolated rehearsal
workflow. It was built in four increments (L4A–L4D) on top of L1–L3 and **adds no second lighting engine, clock,
analysis or output path**. L1–L3 are described in [lighting-performance-integration.md](lighting-performance-integration.md).

**L5 additions** (see [dj-lighting-integration.md](dj-lighting-integration.md)):
* **Integration hook.** `ShowStudio.setIntegration()` lets the DJ ↔ lighting integration contribute `dj:*` looks to the same frame. A separate `integrationPreview` frame is applied only to the preview, for rehearsal and Transition Lab previews.
* **Other new methods:**
  * `evaluateDeckShow()` / `followDeckShow()` (track and set shows that follow a deck);
  * `FixtureShowLook.scale` (brightness multiplier);
  * `addShows()` (generated set shows, as one undo step);
  * `setLookahead()` (output latency compensation of deck-followed positions while playing).
* **Editing.** The Arrangement panel is now an interactive drag / trim / keyframe editor: `ShowArrangementEditor.tsx`, with the pure gesture maths in `src/lighting/show/editorMath.ts`.
* **Recording.** The L4 semantic recorder is also the lighting half of the L5 combined DJ + lighting recording.

## 1. Where it lives

| Module | Role |
|---|---|
| `src/lighting/show/types.ts` | The data model (shows, tracks, clips, lanes, markers, patterns, chains, launcher slots, recordings), limits, labels |
| `src/lighting/show/model.ts` | Constructors and sanitisers. Every load and import goes through `sanitiseShow` / `sanitiseStudio`: unknown fields are dropped, values clamped and limits enforced |
| `src/lighting/show/patterns.ts` | Pure step-pattern evaluation (resolution, direction, probability with a seeded RNG, gate length, chains) and the built-in pattern templates |
| `src/lighting/show/automation.ts` | Keyframe lanes: sampling, interpolation (linear / smooth / ease / hold), simplification |
| `src/lighting/show/evaluator.ts` | `ShowEvaluator`: a **pure** function of (show, position) → per-fixture looks and effect samples. It doesn't hold or advance any time state of its own |
| `src/lighting/show/recording.ts` | Pure conversion of a recorded take into tracks / clips / lanes (quantise, timing choice, region clearing) |
| `src/lighting/show/library.ts` | Pure library logic: references, missing resources, capabilities, compatibility, remapping, versioned export / import |
| `src/lighting/show/templates.ts` | Nine built-in show templates (generic roles, no fixtures) |
| `src/lighting/show/ShowStudio.ts` | The runtime: studio data + undo, transport, live patterns, clip launcher, recorder, library, preview / rehearsal, catalogue actions |
| `src/controllers/launchpad/showActions.ts` | Launchpad pad actions (`lighting.seq.*`, `lighting.pattern.*`, `lighting.automation.*`, `lighting.clip.*`, `lighting.show.*`, `lighting.record.*`) |
| `src/ui/lighting/ShowStudioTab.tsx` | Lighting → Show Studio (Library · Sequencer · Arrangement · Clip Launcher · Recorder) |

### Persistence and undo

* **Where studio data is stored.** Studio data (shows, patterns, chains) is stored in the existing lighting
  configuration as `performance.shows`, through `LightingService.patchPerformance`. It's saved with the rest of the
  lighting setup; there's no new store.
* **Undo / redo.** Edits build new objects and never mutate, so history keeps references instead of copies. Undo /
  redo is one 100-step history shared by the UI, the Launchpad profiles and catalogue actions.
* **What isn't saved.** Runtime state (transport, live patterns, launched clips, recorder) is never saved. A reload
  never plays anything by itself.

## 2. How it renders: the ShowLayer

`ShowStudio` implements the `ShowLayer` hook of `LightingPerformance` (L4A). On each 40 Hz lighting tick:

```
advanceLive → advanceLauncher → autoSelect → advanceTransport → advanceRecorder → evaluateNow → applySide
```

The resulting per-fixture looks are composed **under** everything the performer launches. That output then goes
through the existing render → effects → safety → flash guard → output path:
* Blackout, the output limit, the UV limit and the rapid-flashing restriction always apply to show output.
* Show output is DMX only through the existing adapters and the arming gate.
* Steps and clips are semantic: colours, levels, scenes, effects, parameters and presets. They're never raw DMX
  messages.

## 3. Timing: no second clock

Show timing comes from existing sources:

| Show mode | Clock |
|---|---|
| **Standalone** | The master deck's beat clock when a deck is playing, otherwise the show's own tempo. A free-running position is advanced by the lighting tick |
| **Track** | Follows the deck playing the associated library track: the audible playhead, or slip mode's underlying timeline if chosen |
| **Live** | Beats since launch at the master tempo |

* **Reading, never driving, the decks.** Deck timing is read from `ActionScheduler.deckTiming` / `timing.ts`. The
  lighting transport **never starts, stops or seeks a DJ deck**; this is tested.
* **Quantised actions.** Quantised launches (patterns, chains, clips, section jumps) go through the shared
  `ActionScheduler`. Keys are `lighting:clip:<show>:<track>:<row>` and `lighting:showjump:…`, and the conflict
  groups mean a new request on a track replaces the queued one.
* **Waiting.** With no reliable grid, timed launches fall back to immediate, or are refused, as in L1.
* **Precision.** Show evaluation is sampled at 40 Hz from the beat position, so visual changes land within one tick
  (≤ 25 ms) of their beat. Jitter against the audio clock has not been measured on hardware.

## 4. The pieces

### Step patterns (L4A)
* **Shape.** Up to 8 lanes per pattern and 4–64 steps, at 1/16 … 1/1 resolution. Directions are forward, reverse,
  ping-pong and random. Each step has on/off, intensity, probability, gate length, colour, scene, effect, parameter
  and fade.
* **Determinism.** Probability uses a seeded RNG, so a pattern replays identically.
* **Chains.** Chains link patterns. Each entry has a repeat count, a launch timing, an intensity and a crossfade, and
  after its repeats it continues to the next entry, stops, or keeps looping until NEXT. A chain can loop as a whole.
* **Launching.** Patterns launch live with layer / replace / hold modes, quantised.
* **Targets.** Each lane drives its own groups / fixtures. **A lane with no fixtures drives nothing.**

### Arrangement and automation (L4B)
* **Tracks.** There are 11 track kinds: group, fixture, colour, brightness, movement, parameter, scene, effect,
  pattern, reactive and director. A show holds up to 64 tracks.
* **Clip data.** Clips hold scene, effect, pattern, colour, brightness, movement, parameter, reactive-mapping,
  director or automation data, each with an end behaviour: restore, hold, fade out, release or continue.
* **Clip editing.** Clips can be moved, resized, split, duplicated, copied and pasted, looped and muted.
* **Overlaps.** Clips on one track never overlap: a newly placed clip removes, trims or splits what it covers.
  Tracks resolve by priority; on equal priority a later track composes over an earlier one.
* **Automation.** Automation lanes (per clip or per track) cover dimmer, colour, RGB, white, zoom, focus, iris,
  frost, pan / tilt (inside the calibrated envelope), wheel / gobo / prism options, effect intensity / speed / spread
  / phase, movement size, reactive depth / sensitivity and Director intensity.
* **Markers and sections.** Markers and sections can be imported from L3 track structure; sections are never
  written back to track preparation data.

### Clip launcher (L4C)
* **Layout.** The grid is show tracks × clip rows, in 8 × 8 banks.
* **Slot settings.** Each slot has its own launch timing (immediate, beat, bar, 2 bars or 4 bars), loop or
  one-shot mode, and a follow action (next, previous, first, random (seeded), again or stop) after N beats.
* **Launching.** Launches are quantised through the scheduler, and cancelling one or launching again replaces it.
* **Missing resources.** A clip whose resource is missing is refused with a reason when it comes to play ("Clip not
  launched: …"). It's never silently skipped.
* **Over the transport.** Launched clips temporarily override the arranged clips on their track.

### Live recorder (L4C)
* **What it records.** Semantic actions only: looks, scenes, effect start / stop, FX moves, reactive and Director
  changes, releases and markers.
* **What it never records.** DMX values, output arming, blackout release or safety-setting changes. None of these
  can be replayed.
* **Three times per action.** Each action keeps the time it was requested, the quantise boundary it was scheduled
  for, and the time it executed. The user picks which one placement uses.
* **Modes.**
  * Live capture creates a new "Recorded performances" show.
  * Overdub adds new tracks.
  * Replace needs an explicit region and two presses, and clears only that region on armed tracks.
  * Automation samples a parameter on armed tracks at 8 Hz.
* **Other features.**
  * Optional resolved-look capture: 4 Hz, simplified.
  * A retrospective buffer ("capture the last minute"): 512 actions / 600 s.
  * Non-destructive re-quantise: the original take is kept with the show.
  * Save / discard: discard asks for a second press.

### Library, import / export, templates, rehearsal (L4D)
These are covered in sections 5–8 below.

## 5. Ownership and conflict resolution

Ownership follows a fixed order, from highest priority to lowest:

1. **Blackout and output safety** (output limit, UV limit, rapid-flashing restriction, flash guard) always win.
2. **Explicit manual overrides** (L1 / L3 parameter-level overrides) take precedence over show automation. A
   released override hands the parameter back.
3. **Launched clips** temporarily override the arrangement on their own track.
4. **Arranged tracks** resolve by track priority (on ties, the later track wins). A track plays one clip at a time.
5. **Automation lanes** drive only their own parameter.
6. **Reactive mappings and the Director** act through their own L3 ownership. Show clips switch or retune them;
   they don't fight them.

**Where ownership is shown.**
* **Show Studio:** Arrangement → Ownership lists the tracks driving each fixture now.
* **Lighting → Performance:** the L1–L3 OVR / RX / DIR badges.
* **API:** `ShowStudio.ownersOf(fixtureId)`.

## 6. Show library and portable export / import (L4D)

### Library
* **Organising.** Shows have categories (track, standalone, live, set, template, recorded) and tags, and can be
  searched by name, description, tag or associated track title.
* **Editing.** The library offers save as, duplicate, delete with undo, and rename.
* **Track association.** A show can be associated with a library track, by its stable ref.
* **Warnings.**
  * **Missing resources** (scenes, effect / position presets, patterns, reactive mappings, styles): the clips are
    kept and flagged, never removed silently.
  * **Unmapped tracks:** non-Director tracks without fixtures.

### Export format

The export is versioned JSON: `"format": "dbdj-lighting-show"`, `"schema": 1`. It contains:
* the shows and the patterns they use;
* optionally, copies of the referenced scenes and effect presets;
* a requirements block: the groups and fixtures the tracks drive, with their logical roles and capabilities, plus the
  references by id and name.

It never contains fixture patch addresses or universes.

### Import
* **Analysis.** Analysis validates the format, the schema version (newer schemas are refused with "update the app")
  and each show (sanitised; unreadable ones are reported). It detects conflicts:
  * **same id:** imported as a renamed copy, or skipped;
  * **same name:** imported as "… (imported)".

  It also suggests a group here for each source group (same id → same name → a group named like the role), and
  reports missing references and capabilities. **Analysis changes nothing.**
* **Applying.** Applying an import uses the user's decisions: group map, optional fixture map, replacement ids for
  missing resources, and copy / skip on conflicts.
* **Guarantees.**
  * New ids are used on conflicts. Existing shows, patterns, scenes and presets are **never overwritten**.
  * Included scenes / presets are added only if absent, on free pads.
  * Imported shows are **not loaded, played, preferred for a track or record-armed**.
  * Output is **never armed**, and fixture patch addresses are **never changed**.

## 7. Remapping and capability compatibility

* **Remapping.** `remapShow` re-targets tracks by group id or by logical role ("Front wash", "Left moving heads"…).
* **Capabilities.** A track's needs are derived from its clips, slots and lanes: dimmer, colour, position
  (calibrated pan / tilt) or a named parameter. Each need is checked against what the **patched fixture definitions
  document** (`capabilityEnv`). Nothing is guessed: no invented capabilities, channels or fixture definitions.
* **Compatibility results.** Each need gets one of three statuses:
  * **ok:** every fixture supports it.
  * **partial:** some do, named with "n of m".
  * **incompatible / none:** for example, movement mapped to static PARs.

  Incompatible clips simply drive nothing on those fixtures, and the remap reports them.
* **Template patterns.** Remapping a role also spreads the **empty** lanes of that track's patterns over the role's
  fixtures, in patch order (lane 1 → first fixture, cycling). Lanes that already have fixtures are never touched.

## 8. Templates

There are nine built-in templates:
* Ambient warm-up
* Club
* Drum and Bass
* House
* Festival-style
* Vocal
* Simple stage wash
* Music-reactive
* Eight-track blank

**How they're built.**
* Tracks carry logical roles and **no fixtures or groups**.
* Pattern lanes start empty.
* Reactive clips ask you to choose a mapping (nothing is guessed).

**Defaults.** The defaults are conservative: 80 % show intensity, slow effects and gentle fades, **no strobe, no
laser**, and only built-in Director styles. A template drives nothing until its roles are remapped, then it's an
ordinary, fully editable show. You can save any show as your own template.

## 9. Preview, rehearsal and go-live

* **Isolated preview.** The L1 preview state is separate from the live output. A show, clip, pattern or section
  can be heard there without the live output changing:
  * **Clips and patterns:** a transient, never-saved `preview:` show.
  * **Sections:** the show itself, from the section's marker.
* **Rehearsing launches.** Clip launching can be rehearsed on the preview target.
* **Going live.** Going live is always explicit (GO LIVE / `lighting.show.golive`). It switches the transport and the
  launcher to the live output. A transient clip / pattern preview can't go live: play the show itself.
* **Rehearsal recording.** Rehearsal recording captures only preview actions, and takes are named "Rehearsal …".
  When not rehearsing, preview actions are never recorded and live actions aren't recorded while rehearsing.

## 10. Shared controller actions

### Catalogue actions

The catalogue actions are in `src/core/actions.ts`, groups "Lighting shows / patterns / clips / recorder". They're
available to MIDI Learn, keyboard mappings and custom DDJ-SB mappings; the **factory DDJ-SB mapping is unchanged**.

| Area | Actions |
|---|---|
| Shows | `lighting.show.play` (play / pause), `.stop`, `.restart`, `.section.next`, `.section.prev`, `.loop`, `.preview`, `.golive`, `lighting.show1…16` |
| Patterns | `lighting.pattern1…16`, `lighting.pattern.stop.all`, `lighting.pattern.intensity` (absolute) |
| Sequencer | `lighting.sequencer.page.next`, `.page.prev`, `.play`, `.undo`, `.redo` |
| Clips | `lighting.clip.row1…8`, `.stop.all`, `.rows.up`, `.rows.down`, `.tracks.left`, `.tracks.right`, `.rehearse` |
| Automation | `lighting.automation.page.next`, `.page.prev`, `.clear` |
| Recorder | `lighting.recording.arm`, `.capture`, `.overdub`, `.replace`, `.automation`, `.stop`, `.recent`, `.marker`, `.save`, `.discard` |

Handlers are `ShowStudio.registerBusActions`: presses only, and releases do nothing. The DJ audio recorder
(`recording.toggle`) is a separate action.

### Launchpad profiles

There are six new factory profiles, all in the "Lighting sequencing & shows" sub-category:
* Lighting Step Sequencer
* Lighting Pattern Performance
* Lighting Automation
* Lighting Clip Launcher
* Lighting Live Recorder
* Lighting Show Performance

Launchpad settings can filter the profile list by category and lighting sub-category. Custom profiles are preserved.

## 11. Rapid-flashing default (L4D safety migration)

* **New setups.** "Disable rapid flashing" is **on** for new lighting setups (`DEFAULT_SAFETY.noRapidFlashing = true`).
* **Existing setups.** Setups saved before L4D keep their stored value; an absent field means **off**, the behaviour
  they always had. They are told once: if flashing is still allowed, a notice at the top of the Lighting workspace
  explains the new default with two choices:
  * **Disable rapid flashing** switches the restriction on.
  * **Keep flashing allowed** leaves it off.
* **Who controls it.** The setting stays the performer's. Changing the switch yourself also ends the notice. The
  marker is `safety.flashDefaultReviewed`.
* **What it is.** This is a best-effort software restriction, **not certified photosensitivity protection**.

## 12. Performance (simulated, fake bridge)

These figures are from the serial perf group, `tests/perf/lighting.perf.test.ts`. The thresholds are the L3 ones,
unchanged.

| Measurement | Result | Threshold |
|---|---|---|
| 40 Hz tick, 128 fixtures, 8-track show playing | 0.18 ms | 12 ms |
| 40 Hz tick, 128 fixtures, 16-track show | 0.21 ms | 12 ms |
| 40 Hz tick, 128 fixtures, 64-track show (colour + automated brightness + effect per track, 16 groups) | 0.29 ms (1.2 % of the tick) | 12 ms |
| Seek + tick (64 tracks) | 0.44 ms | 12 ms |
| Clip launch + tick (64 tracks) | 0.33 ms | 12 ms |
| Recording overhead per colour change + tick | +0.08 ms | 12 ms |
| LED frame + tick, each L4 profile (64 fixtures, 16-track show) | 0.18–0.23 ms | 15 ms |
| L3 reference tick: 128 fixtures, analysis + 6 mappings + Director | 0.48 ms | 12 ms |

These are main-thread costs measured with a fake bridge, not physical fixture latency. The rapid-flashing restriction
is now on by default, so the L2 / L3 perf rigs measure with the output flash guard active. Their figures stayed
within the same thresholds.

## 13. Analysis validation (§45)

`tests/lightingAnalysisValidation.test.ts` composes an annotated 116-second arrangement from the repository's
example sample pack (MP3s decoded with ffmpeg-static). The arrangement has these sections:
* quiet intro
* gradual build
* drop
* breakdown
* vocal-dominant section
* abrupt drop
* silence
* instrumental section with variable energy

The arrangement runs through the L3 `MusicAnalysis` the same way the app does: 2048-point Blackman spectra, 40 Hz
frames, 120 BPM analysed grid. The pack is itself synthesised, so this is **not real-music validation**. The user's
music library was not read.

**Results (2026-12-08).**

| Path | Correct | Missed | False | Timing error | Confidence |
|---|---|---|---|---|---|
| Known structure (analysed sections supplied): anticipated + "at" events | 5 / 5 sections marked; both drops anticipated (8 and 4 bars ahead) | 0 | 0 | 0–25 ms (one frame) | 0.80 (the section confidence) |
| Live inference (no structure) | 0 / 4 annotated events | 4 | 4 ("build" at 0.6 s, 8.6 s, 83 s, 107 s) | — | 0.61–0.73 |

**Why live inference misses.** Per-band auto-gain keeps the normalised bass band at 0.6–0.8 even where no bass
instrument plays, because the melodic loop's low end is lifted. The "bass < 0.25 for 2 bars" condition behind the
breakdown and drop inference therefore never holds. The energy class also stays "high" for about 9 bars into the
breakdown.

**What was not changed.** The L3 heuristics are unchanged in L4. Improving them is an L5 item: bass presence relative
to the track's long-term level, and a faster energy class.

**Other gaps.**
* Silence was handled correctly: no signal, no events.
* Vocal-dominant vs instrumental needs separated stems, which this test doesn't have, so it wasn't measured.
* Inferred events are only ever labelled "detected / inferred". Anticipated events appear only with known structure.

**Do not treat live event detection as reliable.**

## 14. Known limitations

* **Physical hardware.** Not tested on physical fixtures or a physical Launchpad (checklist §M).
* **Jitter.** Jitter against the audio clock hasn't been measured. Show evaluation is tick-sampled at 40 Hz.
* **Editing in the UI.** Detailed clip / keyframe editing in the software UI is limited to the timeline view (preview,
  mute / solo / arm, markers, track add). Full editing is on the Launchpad Automation / Sequencer profiles and through
  the API. A drag-and-drop clip editor is an L5 / L6 UI item.
* **Set-based shows.** Set-based show preparation (category "set", an AI Set Studio reference) is modelled, but not
  generated from a set. That is part of L5.
* **Auto DJ.** Auto DJ lighting remains intentionally limited to decks A/B.

## 15. L6 visual-performance integration

Show Studio recordings remain semantic and backward compatible. New combined sessions may add a WAV reference plus exact application-time/audio-frame mappings; older event-only sessions remain labelled as such. Performance Studio replays the recorded audio and semantic lighting timeline in isolated preview, with seeking and event markers. It does not rebuild audio from deck commands.

Virtual Stage rehearsal reads the existing logical or preview state and the existing fixture registry. Venue coordinates never alter patch addresses or fixture calibration. Pixel artwork and bounded frame animations use the same Launchpad adapter; per-LED MIDI messages are not stored in the performance timeline.

Pixel clip authoring, custom review layouts/notes and offline video export remain deferred. Reliable video export needs an approved media/rendering dependency and a cancellable offline renderer that cannot touch physical output.
