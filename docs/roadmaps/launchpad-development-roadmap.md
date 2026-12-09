# Launchpad Development Roadmap

| Phase | Scope | Status |
|---|---|---|
| 1 | MK2 adapter, DJ / Sampler / Diagnostics profiles, Virtual Launchpad, mapping editor | **Implemented** — physical button/LED checklist outstanding |
| 2A | Beat jump, slip, beat rolls, deck effects, Four Deck and Beat Roll profiles, shared performance timing | **Implemented** — physical checklist §G outstanding |
| 2B | Stems Performance, stem swapping, blend presets, Stem Mixer, stem send FX, quantised-action scheduler | **Implemented** — physical checklist §H outstanding |
| 2C | Hardware Mixer and Audio Control: scheduler fix, channel pan, mixer registry, virtual faders, six mixer profiles, pad meters | **Implemented** — physical checklist §I outstanding |
| L1 | Lighting: core Launchpad lighting control (see the [lighting roadmap](lighting-development-roadmap.md)) | **Implemented** — physical checklist §J outstanding |
| L2–L4 | Lighting: advanced performance, reactive, Show Studio profiles | **Implemented** — physical checklists §K–§M outstanding |
| L5 | Six hybrid DJ + lighting profiles (Hybrid category, selector page 6), Auto DJ / DJ-lighting / set-lighting pad actions ([dj-lighting-integration.md](../architecture/dj-lighting-integration.md) §9) | **Implemented** — physical checklist §N outstanding |
| 2D | Intelligent Mixing | Planned |
| 2E | Performance Timing and Sampling | Planned |
| 3 | Production and Live Looping | Planned |
| 4 | Arrangement and Hybrid Performance | Planned |
| 5 | Training and Creative Expansion | Planned |

Phases 1, 2A, 2B and 2C are described in
[docs/architecture/launchpad-performance-integration.md](../architecture/launchpad-performance-integration.md) (§1–3, §4, §5, §6).
Every later phase schedules its quantised actions through the Phase 2B scheduler (`src/core/engine/scheduler.ts`) and
reaches mixer controls through the Phase 2C registry (`src/core/mixer/registry.ts`).
Everything below is **planned, not built**. Every phase extends the same pieces — catalogue/engine actions first
(so the DDJ-SB, keyboard and MIDI Learn get them too), then pad actions in a studio adapter, then factory profiles
(with a `FACTORY_VERSIONS` bump and migration when an existing layout changes). Standing rules: actions go through the
command bus; LEDs come from state; nothing runs on the audio thread; destructive actions need the modifier or a
confirmation; temporary actions are released on disconnect; Auto DJ ownership is respected (`setPerformanceGuard`);
timing comes from `src/core/engine/timing.ts`, never a separate clock.

---

## Phase 2B — Stems Performance (implemented)

See architecture §5. Carried forward: per-stem **insert** effects (filter, gate, roll, flanger, bitcrusher…) need a
worklet/FX topology change (still open after 2C — see below); several stems on one FX unit at once; configurable deck
pairs beyond A/B and C/D (the preset format is pair-relative already). The commit-window limitation was fixed in 2C.

## Phase 2C — Hardware Mixer and Audio Control (implemented)

See architecture §6: the Phase 2B early-execution scheduler defect fixed (heard state vs queued timeline, revocable
commits), native post-fader channel pan (balance law), the shared mixer channel registry (`src/core/mixer/`),
reusable virtual faders (also used by the Stem Mixer), pad meters on the existing analysers, and six profiles —
Channel Mixer, EQ Mixer, Filter & Pan, FX Mixer, Performance Mixer, Audio Meter Bridge. Physical checklist §I
outstanding. Carried forward: per-stem **insert** effects (worklet per-stem outputs); filter resonance (the colour
filter has a fixed Q); channel solo on the DJ mixer (it has PFL); EQ/filter/pan on studio channels (Production
tracks' gain/pan are baked at playback start — live control needs a Production transport change, Phase 3); a
separate Sampler bus distinct from the shared studio return; configurable deck pairs beyond A/B and C/D.

## Phase 2D — Intelligent Mixing

**Dependencies:** Auto DJ, Transition Lab, Blend Steering Groups, Auto EQ, AI Set Studio (all exist) · the 2A ownership
guard · the 2B scheduler and stem blend presets · the 2C mixer registry (ownership display, automation colours).

**Scope:**
* Auto DJ hardware control — start/stop, hold, skip, **queue management** (next / add / remove / reorder the upcoming list).
* **Transition Lab integration** — **saved transition triggering** for the loaded pair, previewing what it will do.
* **AI Set Studio integration** — next-track actions from the playing set.
* **Blend Steering Groups** selection; **Auto EQ** controls (on/off, style).
* **Stem Blend presets** in transitions (Transition Lab steps and Blend Steering Groups referencing `dbdj.stem-blend/1`).
* **Quantised transition triggering** through the scheduler (start on a phrase/bar boundary, cancellable while queued).
* **Stem Transition Designer** — an editor for timed stem-blend sequences (preset → preset over N bars), stored
  alongside Transition Lab transitions; no second mixing engine (it drives the existing stem actions).
* A Live Transition profile: smooth blend, bass swap, echo out, quick cut, loop blend, filter sweep, drop swap — each an
  existing Auto DJ plan or Transition Lab preset.

**Acceptance:** a transition launched from the Launchpad produces the same plan as Auto DJ / Transition Lab for that
pair; automation-owned controls stay violet and refused (explicit override only where supported); cancelling
returns control cleanly; nothing fights the DJ's manual controls outside the transition.

## Phase 2E — Performance Timing and Sampling

**Dependencies:** Phase 2A timing, the Phase 2B/2C scheduler (now with revocable audio-clock commits).

**Scope:**
* **Quantised Sampler launching** (queued pads flash amber — the Launchpad already has the state); Sampler voices live in
  a separate graph — schedule them on the shared AudioContext time.
* **Sample retrigger** vs restart vs ignore options.
* **Scheduled beat jumps** and **scheduled beat rolls** where appropriate (start on a boundary through the scheduler).
* **Shared scheduling refinements:** MIDI clock / Ableton Link output from `PerformanceClock`; tempo-synced samples
  (existing key-lock time-stretch); per-stem insert effects if the worklet gains per-stem outputs.
* (The early-execution scheduler defect planned here was resolved in Phase 2C.)

**Acceptance:** queued pads start on the boundary within one render quantum; clock output tempo error < 0.1 BPM, jitter
< 1 ms; all measured with the serial perf suite.

---

## Phase 3 — Production and Live Looping

**Dependencies:** 2E quantised launching · Live Looper (exists) · Sampler pattern recording (exists) · Drum
Transcriber (exists) · a Production transport service built on `timing.ts`.

**Architecture:** `looperActions.ts` (record / overdub / play / stop / mute / solo / clear with modifier + double press,
undo/redo, loop length); a Step Sequencer model in Production Studio (8/16/32/64 steps, banks, swing, per-step velocity,
probability, ratchets, duplicate; seeded from Drum Transcriber MIDI) with the Launchpad as an editor/view; instrument
mode (chromatic and in-key layouts, chords, arpeggiator, octave, key matching with the deck key); vocal chop and Vocal
Studio effect/harmony pages. The MK2 has no velocity: fixed per-pad velocity, an accent modifier, optional humanisation.

**Acceptance:** loop record start/stop within the Looper's quantise tolerance; sequencer jitter < 2 ms at 120 BPM
(scheduled on the audio clock); protected clearing; patterns persist and undo with the project.

## Phase 4 — Arrangement and Hybrid Performance

**Dependencies:** Phase 3 transport · Production arrangement model (exists).

**Architecture:** an 8-track × 8-scene clip session in Production Studio (quantised launch, scene launch on the side
buttons, clip recording, performance capture to the arrangement); **zones** — `ProfileBank.zones[]`, rectangles each
with its own adapter and bank, e.g. top-left 4 × 4 hot cues, top-right samples, bottom-left looping, bottom-right
stems/FX; shareable templates = exported profiles with zones (same import validator).

**L5 note:** Hybrid Creative Performance already arranges four fixed quadrants (DJ, Sampler, Live Looper, lighting)
using ordinary pads, with no zone model. Users customise it by copying and editing the profile. Real `zones[]` (with
per-zone banks) and Live Looper pad actions remain Phase 3/4 work.

**Acceptance:** clip launch exact to the bar on the audio clock; queued clips flash amber; scenes launch atomically;
zones validate and persist; each zone's LEDs come only from its own adapter.

## Phase 5 — Training and Creative Expansion

**L6 delivery note (2026-12-08):** Pixel Display, Pixel Artist, Pixel Animator, Virtual Stage Control and Audio-Visual Performance factory profiles are implemented. Pixel ownership reuses the existing LED engine/MIDI connection, is bounded to 20 fps, and restores normal feedback explicitly. Profile search, categories, favourites, recents, pins, shortcut banks and last-used restoration are implemented. Existing Live Looper actions are exposed in Hybrid Creative Performance; unsupported Production Studio work remains later-roadmap scope.

**Dependencies:** Learn area (DJ Training, Teach Me: Live Looping), Practice scoring (exist).

**Architecture:** lesson profiles inside the Learn framework (prompts light pads; hits scored from the same `input()`
events against `timing.ts`); finger drumming, timing, hot cue juggling, beat-jump and roll drills, looping, chords,
guided remixing, rhythm games with accuracy/progress tracking; a `LightShow` layer that may replace the LED frame
(never the actions): spectrum, beat ripples, level meters; a Light Show Editor on the arrangement timeline; further
Launchpad models as separate `DeviceDriver`s with their own identity checks.

**Acceptance:** lesson timing ±5 ms against the audio clock; visualisation frames < 1 ms; each new device passes its own
protocol tests and hardware checklist before it is listed as supported.
