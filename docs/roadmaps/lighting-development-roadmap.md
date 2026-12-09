# Lighting Development Roadmap (Launchpad + DJ Lighting)

| Phase | Scope | Status |
|---|---|---|
| L1 | Core Lighting Hardware Control: fixture registry, groups, colours & palettes, levels, master + output limit, scenes, existing effects, blackout, freeze, preview, output arming, ownership, diagnostics, five Launchpad profiles | **Implemented** — physical checklist §J outstanding |
| L2 | Advanced Lighting Performance: parameter registry (wheel / gobo / prism / beam / CT / UV), effects layer (34 effects, latched + momentary, master-deck timing), moving heads (calibration, envelope, slew, patterns, position presets), effect presets, fades from the resolved state, stable fixture slots, six new profiles + two updated | **Implemented** — physical checklist §K outstanding |
| L3 | Intelligent Music-Reactive Lighting: shared music analysis (sources, 8 bands, stems, timing, structure, energy, events — each with its confidence), reactive mapping engine, rule-based Lighting Director (4 modes, 14 styles), overrides, stopped-playback behaviour, track lighting metadata, aggregate flash guard, six new profiles | **Implemented** — physical checklist §L outstanding |
| L4 | Lighting Sequencer and Show Designer: step patterns and chains, arranged shows with automation lanes, clip launcher, live performance recorder, show library with versioned export / import, fixture-group remapping with capability checks, nine templates, isolated rehearsal with explicit go-live, six new profiles, catalogue actions, rapid-flashing restriction on by default for new setups | **Implemented** — physical checklist §M outstanding |
| L5 | Integrated DJ and Lighting Automation | Planned |
| L6 | Creative Lighting and Expansion | Planned |

L1, L2 and L3 are described in [docs/architecture/lighting-performance-integration.md](../architecture/lighting-performance-integration.md);
L4 in [docs/architecture/lighting-show-studio.md](../architecture/lighting-show-studio.md).
This roadmap runs alongside the [Launchpad DJ/Production roadmap](launchpad-development-roadmap.md) and shares its
architecture — **no second timing, sequencing, automation or controller system**:

* Timing: `src/core/engine/timing.ts` (master deck) and the shared `ActionScheduler`.
* Controls: catalogue actions first (DDJ-SB, keyboard, MIDI Learn get them), then Launchpad pad actions, then factory
  profiles (with `FACTORY_VERSIONS` bumps and migration when a layout changes).
* Lighting state: `DmxEngine` layers + claims; `LightingPerformance` for performance state; outputs only through the existing
  adapters and the arming gate. Blackout and the output limit stay highest priority.
* Ownership: the L1 model (automation owns → refuse + violet, explicit override) extended per parameter.

L5 and L6 below are **planned, not built**.

## L2 — Advanced Lighting Performance (implemented 2026-12-08)

Built as described in the architecture document's Phase L2 part. The original plan follows for reference; where the
build differs: effects render inside the single performance layer (composed per tick) rather than one engine layer per
effect; 128-fixture ticks with three effects measured 0.29 ms (simulated).

**Dependencies:** L1 · fixture-definition extensions (zoom, focus, prism, colour temperature channel types; colour-wheel slot
names from QLC+ capabilities) · an effect-generator layer in `DmxEngine` (one layer per running effect, rendered at 40 Hz from
the shared clock).

**Scope:** comprehensive Lighting Mixer profile; Advanced Effects Performance (chase, rainbow, sweep, bounce, sparkle, wave,
alternate — the dark L1 row-4 pads), effect layering and momentary effects; Moving Head Control profile — pan/tilt positioning
grid, position presets, configurable movement limits (soft limits enforced in the engine), gobo, zoom, focus; advanced colour
gradients; colour-wheel colour mapping (nearest slot, clearly marked approximate); fixture-specific parameters.

**Acceptance:** movement never exceeds configured limits; no movement on detection/reconnection; strobe-like effects obey the
rapid-flashing switch; effects render ≤ 1 ms per tick for 128 fixtures.

## L3 — Intelligent Music-Reactive Lighting (implemented 2026-12-08)

Built as described in the architecture document's Phase L3 part:
* **Shared analysis:** one shared music analysis (11 sources; 8 bands; stems from the existing STEMS service; timing,
  phrases, structure and energy, each with its provenance and confidence).
* **Events:** builds, drops, breakdowns and recovery, either from known sections (anticipated) or inferred live and
  labelled as detected after they happen.
* **Mapping engine:** a reactive mapping engine with fallbacks and priorities.
* **Director:** a deterministic Lighting Director with Manual / Suggest / Assisted / Automatic modes and 14 editable
  styles.
* **Overrides and stopping:** parameter-level manual overrides, and configurable stopped-playback behaviour.
* **Per-track data:** per-track lighting metadata.
* **Launchpad:** six Launchpad profiles.
* **Safety:** an aggregate flash guard.

Where the build differs from the original plan:
* **Automation ownership.** It is shown as OVR / RX / DIR badges and per-parameter overrides rather than new violet
  LED states.
* **Latency.** "Reacts within one 40 Hz tick" holds for the processing: analysis and mapping run in the same tick,
  and the 128-fixture tick takes about 0.57 ms. Light latency on real fixtures has not been measured.
* **Event detection.** Detection is heuristic and was tested on synthetic signals only. Real-material evaluation
  remains open.

Outstanding: physical checklist §L.

**Builds for L4–L6:** later phases reuse the shared analysis frame, the mapping engine, the Director's look model,
overrides and ownership, and the master-deck timing. None of them should add a second analysis, clock or
lighting engine.

## L4 — Lighting Sequencer and Show Designer (implemented 2026-12-08)

Built in four increments (L4A patterns / transport / ShowLayer · L4B arrangement and automation · L4C clip launcher
and live recorder · L4D library, export / import, remapping, templates, rehearsal, catalogue actions, UI) as described
in the [Show Studio architecture](../architecture/lighting-show-studio.md). Where the build differs from the plan:

* **Jitter.** Show evaluation is sampled per 40 Hz lighting tick from the master-deck beat position (≤ 25 ms
  visual granularity). The "< 2 ms jitter vs the audio clock" acceptance hasn't been measured on hardware.
* **Set-based shows.** These are modelled (category "set", an AI Set Studio reference) but not generated from a set.
  That moves to L5.
* **Software editor.** The software Show Studio has a timeline view (preview, mute / solo / arm, markers). Detailed
  clip and keyframe editing is on the Launchpad Sequencer / Automation profiles and the API.
* **Event detection.** §45 validation on decoded sample-pack audio: with known structure, drops are anticipated and
  every section is marked within one frame. Live inference found 0 / 4 annotated events, with 4 false builds. See the
  architecture document §13.
* **Safety default.** "Disable rapid flashing" is now on for new setups. Existing setups keep their choice and are
  told once.

Outstanding: physical checklist §M.

The original plan follows for reference.

**Dependencies:** L2 (scenes with parameters / positions / effects, presets, quantised launching) · the shared scheduler ·
the Phase 3 Production transport (`timing.ts`). Steps and clips store L2 `SceneLook`s and `StoredEffect`s.

**Scope:**
* Lighting step sequencer: 8 fixture-group tracks; 8 / 16 / 32 / 64 steps; step colours, brightness and fades.
* Multi-track lighting patterns with pattern banks, and pattern chaining.
* Clips: scene clips, effect clips, and **reactive mapping clips** (L3 mappings switched or retuned per clip).
* Lighting timeline with keyframes.
* Live lighting recording, quantised, with undo / redo.
* Track-based and set-based shows; **musical section-based show editing** (L3 sections and section looks as the
  editing grid).
* Show import / export, validated like scenes.

**Acceptance:** sequencer jitter < 2 ms vs the audio clock before transport; recorded shows replay identically; protected deletes.

## L5 — Integrated DJ and Lighting Automation (implemented 2026-12-08; hardware checklist §N outstanding)

**Delivered:** see [dj-lighting-integration.md](../architecture/dj-lighting-integration.md). In summary:
* Detection corrections (absolute evidence, confidence classes; synthetic validation only).
* Interactive timeline and keyframe editing.
* The shared integration service.
* Auto DJ lighting (6 modes, lifecycle, lighting-only hold / resume / release / finish).
* Cross-deck and four-deck blending.
* Transition Lab lighting lanes.
* 21-event DJ performance triggers.
* AI Set Studio set lighting and Blend Steering Group lighting.
* Six hybrid Launchpad profiles.
* Combined recording (DJ timeline + semantic lighting take), preview replay and rehearsal.
* Ownership view and the DJ-workspace dashboard.
* Timing diagnostics, latency compensation and the test pulse.

**Not done / blocked (documented):**
* **Blocked:** no DJ mix audio recorder exists, so combined sessions have no audio.
* Auto DJ stays on decks A/B.
* No continuous movement transition lanes.
* No favourites / recent Launchpad profiles.
* No saved-Lab-transition picker pad.
* The Live Looper has no pad actions.
* Real-music detection accuracy is unmeasured.

**Original plan:**

**Dependencies:** L3/L4 · Auto DJ, Transition Lab, AI Set Studio, Blend Steering Groups (exist) · Launchpad Phase 2D.

**Scope:**
* Auto DJ lighting integration: the Director prepares the next track's style and palette from its L3 track
  metadata.
* Transition Lab and AI Set Studio lighting integration.
* Blend Steering lighting configurations.
* Lighting triggers: hot cue, stem swap, and beat roll lighting effects.
* Automated lighting transitions across deck changes, using the L3 dominant-deck and master-deck sources.
* Hybrid DJ and lighting Launchpad profiles.
* Combined audio-visual performance recording.

**Acceptance:** automation never fights manual control (ownership + MANUAL); blackout and the output limit always win;
lighting never delays audio actions.

**Carried over from L4:**
* Set-based show generation from AI Set Studio sets.
* Better live event inference: bass presence relative to the track's long-term level, and a faster energy class.
  See the §45 result.
* A drag-and-drop clip / keyframe editor in the software Show Studio.
* Hardware jitter measurement of show playback against the audio clock.
* Auto DJ lighting transitions, intentionally left out of L4.

## L6 — Creative Lighting and Expansion

**Implemented 2026-12-08 (automated validation complete; physical checklist O outstanding).** Delivered native master WAV recording and sample-clock mappings, combined replay, event-validation tooling, profile navigation, shared looper/transition actions, safe effect/movement transition lanes, Virtual Stage layouts and logical-state visualisation, an 8×8 pixel studio with deterministic LED ownership, five new Launchpad profiles, Lighting Academy, external Art-Net input ownership, and expanded diagnostics. See [Phase L6 architecture](../architecture/phase-l6.md).

**Virtual Stage usability follow-up (2026-12-09):** delivered stable camera/selection behavior, unobstructed left/right views, reliable floating-window lifecycle, visual surface aiming, virtual pan/tilt ownership, named tracking targets, scene-object placeholders and editing, fixture/object management, environment presets and an in-app getting-started guide. Advanced photorealistic fixture models, photometric files and certified real-world positioning feedback remain outside this lightweight previs scope.

Deferred with explicit reasons: real-music accuracy results need authorised tracks; independent per-output advance needs a future-state output scheduler redesign; offline muxed video needs an approved rendering dependency; photometric simulation and physical acceptance remain future/hardware work. Auto DJ remains A/B.

**Builds on L2:** the 2D preview's position paths / beam dots become a 3D stage; per-pixel effects for multi-segment
fixtures (L2 drives the first channel of each kind); continuous rotation speeds where definitions document them.

**Scope:**
* Virtual 3D stage with fixture placement and beam visualisation (beyond the 2D rig preview).
* Launchpad RGB pixel fixture mode.
* Launchpad animation editor, shared with Launchpad Phase 5's `LightShow` layer.
* Music-reactive pixel animations, driven by the L3 analysis frame.
* Additional lighting protocols (WLED, OSC, MIDI, …) as new output adapters behind the existing
  `send(universe, frame)` contract.
* External lighting software integration.
* Lighting training modules.
* Advanced diagnostics.

**Added at L5 (still deferred — not started):**
* Stage design and beam visualisation on the 3D stage.
* Pixel mapping.
* Custom visual patterns.
* Interactive lighting performance lessons.
* Audio-visual performance visualisation.
* Potential offline performance video rendering. This needs an audio recording first: the L5 combined sessions carry no audio.

All of these reuse the show, recording, timing, fixture and safety architecture.

**Acceptance:** each new protocol passes its own protocol tests and is only advertised once implemented; visualisation ≤ 2 ms
per frame.

**Builds on L4:**
* Shows, patterns and templates exported in the `dbdj-lighting-show` format are the exchange format for external
  lighting software. Add a schema version rather than a second format.
* The Launchpad animation editor should reuse the step-pattern model (lanes × steps) rather than invent one.
