# Laser Studio — Phase LS0 discovery

Written 2026-12-20 · application version **0.1.68** (HEAD `a5b4ff5`, "Release 0.1.68") · branch `main`.
**LS0 is discovery only.** No application code, version, commit, tag or push was made; no library was opened; no laser was contacted.
Companion documents: [ARCHITECTURE](LASER_STUDIO_ARCHITECTURE.md) · [ROADMAP](LASER_STUDIO_ROADMAP.md) · [UX concept](LASER_STUDIO_UX_CONCEPT.md) ·
[PES fixture specification](PES_LASER_FIXTURE_SPECIFICATION.md) · [handoff](../LASER_STUDIO_CAPABILITY_HANDOFF.md).

## 1. Executive summary

* **Feasible, and mostly an integration job.** The app already has a single DMX engine, a layered output model, a pure beat-time show
  evaluator, a Show Studio with automation/undo/library/export, a Three.js Virtual Stage that already knows a `laser` fixture kind,
  a shared deck-timing module, an immutable-snapshot pattern (Event stages), a document store for new data, and Launchpad profile infrastructure.
  Laser Studio should be **a new semantic layer + one output adapter + one safety gate** on top of these, not a parallel stack.
* **The single most important finding is a safety gap in today's lighting path.** The app's arming gate is *global*. Anything patched as a
  laser (the `laser` channel type and `FixtureDef.laser` flag already exist) is *excluded from automatic drivers* (sound-to-light, performance
  controls, FULL ON), **but it is not blocked at the output**: the DMX Desk / Virtual Console can write to any patched channel; the sound-to-light
  "Allow lasers" switch exists; pre-L1 setups transmit at start (`armAtStart` migration); exit behaviour "hold last look" would hold a laser frame.
  A laser needs its **own fail-closed gate at the final frame stage**, independent of the global arm. This is the first deliverable of LS1.
* **The PES manual cannot support a verified profile.** It gives channel ranges only. It states no laser class, power, interlock, scan-fail
  protection, DMX-loss or start-up behaviour; it has an overlapping CH1 range, two tables that don't obviously match an RG unit, no pattern
  list and no colour table. The profile is therefore **provisional and virtual-only** (see the fixture specification).
* **Timing:** reuse `core/engine/timing.ts` (`deckTiming`) and the 40 Hz lighting tick; show time in **beats** for track shows (consistent with
  Show Studio). Realistic accuracy is beat-level (tens of ms), not frame-accurate; fixture latency is unknown and must be calibrated, never assumed.
* **Track Tracer is not a dependency.** It is an unfinished (uncommitted, T6/T8 awaiting approval) *production reference-mapping* tool, and its
  analysis is keyed to reference audio in `DocStore`. The app already has per-track analysis (sections, energy, RMS, bands, beat grid) and a lighting
  `MusicAnalysis`. Laser Studio should consume a small read-only `TrackAnalysisView` interface fed by those today and by Tracer later.
* **Recommended navigation:** one new **Lighting → Laser Studio** tab (consistent with the existing Show Studio / Virtual Stage tabs) with an
  internal six-item sub-navigation, not ten top-level items.
* **Recommended roadmap change:** split LS1 (safety gate first), merge most of LS4 into LS3 (beat-time from day one), and move AI (LS7) after
  DJ/Event integration (LS8).

## 2. Repository state at LS0

| Check | Finding |
|---|---|
| Version | `package.json` 0.1.68; 0.1.68 committed (not pushed per project memory) |
| Uncommitted work | 17 modified tracked files + untracked Track Tracer work (`src/tracer/`, `src/ui/TrackTracer*.tsx`, `src/ui/TracerGhost.tsx`, tests, docs). **All preserved untouched.** LS0 added only new files under `docs/` |
| Files in the Track Tracer working set that Laser Studio will also want to touch | `src/setstudio/DocStore.ts` (DOC_KINDS), `electron/library/db.ts`, `docs/CHANGELOG.md`, `src/about/features.ts`, `src/ui/styles.css`, `src/ui/lighting/LightingWorkspace.tsx`, `src/ui/help/LightingHelpArticles.tsx`, `electron/lighting/dmxNet.ts`, `tests/lighting.test.ts` — **already modified and uncommitted by other work**. LS1 must wait for those to be committed, or edit around them very carefully |
| Existing laser code | Channel type `laser`; `FixtureDef.laser`; registry `laser` (modelled, `controlled: false`); `allowLasers` in sound-to-light; Launchpad diagnostics colour "violet = laser (never driven)"; Virtual Stage `StageFixtureKind` `"laser"` (beam angle 5°, rendered as rays). No laser pattern, timeline, profile or output code |
| Tests | 179 files in `tests/`, a serial perf group (14 `*.perf.test.ts`); `tests/fakes.ts` fake bridge. Vitest needs PowerShell (project memory) |

## 3. Existing capability assessment

"Exists" = verified by reading source or the architecture documents in this repository. "Proposed" = not built.

### 3.1 Lighting core (Lighting engine, fixture profiles, effects, sequencer)

| Aspect | Finding |
|---|---|
| **Lighting engine / output ownership** | `src/lighting/DmxEngine.ts` (244 lines): universe → layer → 512 bytes. Layers are HTP-merged except channels a layer **claims** (LTP, with per-layer claim priority). Grand master applies only where `masterMask` says "intensity". Blackout zeros the merged frame (layers preserved). `LightingService.ts` (673): 40 Hz tick, **global** arm/disarm, `armAtStart`, exit behaviour (blackout/hold), blackout, output via `LightingBridge` → Electron main `electron/lighting/dmxNet.ts` (Art-Net/sACN) and `src/lighting/usbPro.ts` (USB-PRO) |
| Existing layers | desk, sound, input, perform, identify (+ ShowLayer hook) — `LAYER_*` constants |
| **Fixture profiles** | `src/lighting/fixtures.ts`: `FixtureDef` → modes → ordered channels with `type` and optional `capabilities` (named ranges). QLC+ import (`qlcImport.ts`) flags lasers. `performance/registry.ts` classifies capabilities and excludes lasers ("Laser — never driven by the performance controls") |
| **Effects / parameters** | `performance/effects.ts`, `parameters.ts` (L2 registry of 0–1 parameters, class-based override), `movement.ts`. All are intensity/colour/position oriented; none has an "option with unverified ranges" notion beyond `capabilities` |
| **Sequencer / timeline** | `src/lighting/show/*` (L4): `types.ts` (limits, `AutoParam`), `model.ts` (sanitisers), `evaluator.ts` (**pure** (show, position)→looks), `automation.ts` (keyframe interpolation), `patterns.ts`, `recording.ts`, `library.ts` (export/import/remap/capabilities), `ShowStudio.ts` (2 925 lines, runtime + undo 100 steps), UI `ShowStudioTab.tsx`, `ShowArrangementEditor.tsx` (566 lines, drag/trim/keyframe editor) with `editorMath.ts`. Stored in `LightingConfig.performance.shows` inside `lighting.json` |
| **Reusable** | Fixture patching, Fixtures/IO UI, `DmxEngine` claims, flash guard concept, parameter registry idea, `evaluator`/`automation`/`editorMath` pure maths, `ShowArrangementEditor` gesture code, show library/export pattern |
| **Constraints** | (1) Show data lives in `lighting.json` with hard limits (200 shows, 512 clips/track) and no migration framework beyond `sanitise*`; laser shows should not bloat it. (2) 4/4 only. (3) Parameter vocabulary (`AutoParam`) is closed and has no laser entries — and by design "never" includes strobe/macro/service. (4) `ShowStudio.ts` is very large; extending it further is a maintainability risk. (5) **HTP merging is wrong for laser state channels** (pattern select, position): they must be claimed/LTP. (6) Grand master/`INTENSITY_TYPES` correctly excludes the `laser` type; **blackout zeroes the frame** — which is the PES "laser off" range *as transcribed* but unverified |
| **Required changes** | Add `LAYER_LASER` (+ claim priority), a laser **output gate** in the final-frame stage of `LightingService`, laser ownership row in `ownership.ts`, laser profile → `FixtureDef` generator |
| **Risks** | Regressing the existing lighting tests (1 600+ in the whole suite at L5); accidentally touching files with uncommitted Tracer edits; `LightingWorkspace.tsx` tab addition (already modified) |

### 3.2 Capability matrix for the remaining areas

| Capability | Status today | Source / services | Reuse for lasers | Constraints / risks | Required change | Depends on unfinished work? |
|---|---|---|---|---|---|---|
| **Virtual Stage** | Built (Phase 2A + 2B uncommitted per project notes) | `src/lighting/stage/*` (`VirtualStage.ts` 479, `types.ts` 283), `ui/lighting/StageViewport3D.tsx` 679, Three.js 0.187 loaded lazily; floating window; photo/model import; `StageFixtureKind` includes `laser` (beamAngle 5) | Venue geometry, projection **surfaces** (walls/floor/screens via raycast), haze/environment, floating window, layout versioning. Fixture rendering reads the *merged DMX frame* for intensity/colour/pan/tilt | Virtual tests "never enter the output merger" — keep. A laser's drawing needs pattern geometry, which DMX frames can't give (unknown pattern shapes). Second WebGL context is already avoided when floating window is open | Add `LaserRenderState` input path + `LaserBeamRenderer` (rays + projected pattern sprite on first surface hit). No new renderer | 2A/2B uncommitted; moving target |
| **Track Tracer** | T0–T5, T7 built, uncommitted; 0.1.68 committed, **T6/T8 awaiting approval** | `src/tracer/*` (types, TrackTracer, analysis, arrangement, coach, refs, timing), docs/TRACK-TRACER.md | Section types (14), bar-aligned structure with review state/provenance/confidence, per-beat curves (rms/low/mid/high/flux), grid override | Keyed to a *reference audio file* by content hash in `DocStore` kind `tracerref`; schema 1; internal to Production Studio; analysis is **heuristic**, "suggestions until confirmed". Detection is on-demand, not automatic for the library | None in LS1–LS6. Define `TrackAnalysisView` (§5.5 of architecture) and add a Tracer adapter in LS7 | **Yes** (T6/T8 and commit) |
| **Audio analysis** | Built | `src/analysis/AnalysisService.ts`, `analyzeTrack.ts`, `overview.worker.ts`; `BeatGridService`; `preparation/beatGrid.ts`; `lighting/intelligence/MusicAnalysis.ts` (401), `spectrum.ts` (8 bands), `structure.ts`, `energy.ts` | 3-band waveform, RMS, BPM, key, energy 1–10, coarse sections, beat grid (constant BPM, first downbeat, confidence, manual flag), live 8-band spectrum + phrase/structure/event detection | Grid is constant-tempo, 4/4: **no variable BPM, no tempo map, no time signature, no downbeat detection** — gaps vs brief §5.5. Analysis deferred while decks play | Nothing for LS1–LS3; document the gap; variable-tempo is a later, shared, app-wide change (not a laser feature) | No |
| **DJ playback engine** | Built | `core/engine/DJEngine.ts`, `scheduler.ts` (ActionScheduler, `deckTiming`), `timing.ts`, `audibility.ts`, four-deck engine | Deck state, master-deck choice, audible vs slip timeline, rate (tempo), loop/seek state, quantised scheduling keys + conflict groups | Lighting must **read, never drive** decks (tested for L4). Playhead = AudioWorklet position extrapolated | Read-only `LaserClockSource` over `deckTiming` | No |
| **Production Studio** | Built; timeline is audio-track based | `production/ProductionStudio.ts`, `ui/ProductionStudioWorkspace.tsx`; undo = full JSON clone ×80; `.dbdjproject` v3 | Look-and-feel, tab pattern, `getPlayClock()` anchor | **Not a good base for laser shows**: undo clones whole project; model is audio clips; no semantic lanes | None. Reuse styling and workspace-tab convention only | Modified/uncommitted (Tracer) |
| **Launchpad** | Built (MK2, Phases 1–2C, lighting L1–L5) | `src/controllers/launchpad/*` (`profiles.ts` ~2 000 lines, `registry.ts`, `lightingActions.ts`, `showActions.ts`, `palette.ts`, `host.ts`), docs/architecture/launchpad-performance-integration.md; categories dj/sampler/stems/mixer/lighting/hybrid/production/diagnostics; action catalogue in `core/actions.ts`; floating display | Pad/bank/profile model, RGB feedback, conflict handling, floating display, "opening a profile changes nothing" principle | Pad budget (8×8 + sides) is tight; profile switching already must not arm | New category `laser`, laser actions that can only *request* (never arm) | No |
| **Live FX** | Built | `controllers/launchpad/liveFx*.ts`, `core/engine` | Quantised trigger idioms | Audio-FX oriented | None (reference only) | No |
| **AI Set Studio** | Built (Phases 1–7B) | `src/setstudio/*`, docs/architecture/AI_SET_STUDIO.md, handoff doc | Explainable suggestions, review/accept workflow, locks, versioned docs, AI consent settings, set-lighting generation "never arms output" | AI is text-only via `electron/ai/complete.ts`; deterministic recommendation engine is the template | LS7 can follow the same review model | No |
| **Event Sets** | Built through 7B (uncommitted) | `src/library/events/*` (`snapshot.ts` immutable `EventStageSnapshot`, `EventPlanService`, execution plan) | **Immutable versioned snapshot + stale comparison + explicit Retain/Refresh** is exactly the `LaserShowSnapshot` pattern | Event plan is not connected to playback; "automatic physical lighting execution not available" | LS8: add optional `laserShowRef` to stage/execution-plan docs (additive) | Event plan uncommitted |
| **Auto DJ** | Built | `autodj/AutoDJ.ts`, `transition.ts`; `lighting/integration/DjLightingIntegration.ts` (957) | Transition state/progress/control state (hold/release/finish) already feed lighting ownership; `AutoDJ` is the only automated playback executor | Don't add a parallel playback path | LS8: laser "transition handoff" via the same integration object | No |
| **Remote Access** | R2A committed, R2.1–R3A built, uncommitted | `src/remote/*`, docs/architecture/REMOTE_COMPANION.md | Status/preview view-only surfaces | Remote protocol does **not** yet expose lighting (guest/lighting profiles are R4–R6). Remote **must never** arm or fire lasers | Explicit exclusion; at most a "virtual preview + status" read-only later | R-series uncommitted |
| **Background processing** | Built | Workers in `analysis/`, `library/events/planningIndex.worker.ts`, `tracer/analysis/runner.ts`, drums, mp3; `deferWhile` priority hook | Pattern for job/cancel/progress, deferral while decks play | Heavy work not needed for LS1–LS6 (evaluation is cheap) | Worker only for AI show generation (LS7) and large imports | No |
| **Persistence** | Built | SQLite via `electron/library/db.ts` (additive `CREATE IF NOT EXISTS`, **no schema version table**); `setstudio/DocStore.ts` (kind,id,data JSON; closed `DOC_KINDS`; localStorage fallback); `lighting.json` (atomic tmp+rename); `.dbdjpack` portable packages (`src/package`) | New kinds in `DocStore`; each doc carries its own `schema` number (Drum Transcriber/Tracer precedent); `package` export for portability | Closed kind list (needs coordinated edit); no relational integrity — references by stable id, checked in code; `db.ts` is in the Tracer working set | Add `laserprofile`, `lasershow`, `lasersnapshot`, `laserlib`, `lasercomm` kinds (LS1+). No SQL tables | Tracer edits to `DocStore.ts` pending |
| **Help / docs** | Built | `src/ui/help/*` (LightingHelpArticles etc.), `docs/user-guides/*`, `src/about/features.ts`, Learn area | Article registry per Lighting tab (`TAB_HELP`) | Help text must carry the virtual-only/limits language | Article per phase | No |

## 4. Technical gaps (new capability required)

1. Laser-class **output gate** and ownership layer (does not exist).
2. Semantic laser model: pattern/transform/colour intent, fixture capability resolution, unsupported-capability reporting.
3. Laser adapters: **virtual adapter** (renderer input) and **PES DMX adapter** (disabled).
4. Pattern geometry/preview rendering (2D canvas now; Three.js ray + projection later).
5. Laser timeline document + evaluator (pure), reusing show maths.
6. Laser `TrackAnalysisView` adapter.
7. Rate limiters per parameter in the adapter (no intensity channel exists to fade; pattern/position changes are mechanical).
8. Snapshot/commissioning/audit data model.
9. Variable tempo / tempo map (app-wide gap, not laser specific).
10. Per-fixture latency calibration tooling (explicitly later).

## 5. Dependencies and conflict map

| Dependency | Type | Note |
|---|---|---|
| Commit/resolve of Track Tracer + other uncommitted work | Process | Wait before editing shared files (`DocStore.ts`, `LightingWorkspace.tsx`, `styles.css`, `features.ts`, `CHANGELOG.md`) |
| Virtual Stage 2A/2B | Soft | LS5 only |
| Tracer T6/T8 | Soft | LS7 only |
| Event Execution Plan stability | Soft | LS8 only |
| Hardware verification | Hard for LS9 | Not in software control |

## 6. Functional requirements (summary)

F1 Author laser shows without hardware. F2 Pattern catalogue per fixture with verification status. F3 Reusable effects from supported
capabilities only. F4 Beat-synchronised, deterministic timeline with scene/parameter/keyframe levels. F5 Virtual preview with visible accuracy
limits. F6 Live performance banks with quantised triggers. F7 Show library with versions, snapshots, import/export, compatibility reporting.
F8 Editable AI drafts (later). F9 Launchpad profile that cannot arm. F10 Track/event association with immutable prepared snapshots.
F11 Explicit virtual/physical state indicator everywhere output state is shown.

## 7. Non-functional requirements

* **Safety:** fail-closed; physical laser output disabled at startup/restart/reconnect/profile change; separate from global arm; independent of any AI.
* **Audio first:** no laser work in an audio callback; evaluation budget and preview throttling (see architecture §12).
* **Determinism:** state = pure function of (show, position/beat, config).
* **Local-first, cross-platform** (Windows/macOS; USB-PRO via Web Serial and Art-Net/sACN already work on both; Web-Serial behaviour is a known per-platform risk for other lighting work).
* **Portable & versioned** data; **no silent upgrade** of prepared shows.
* **Honest UI:** every preview labelled "illustrative"; no certification/safety implication.

## 8. Risks (top)

| # | Risk | Mitigation |
|---|---|---|
| R1 | Existing paths can already write DMX to a patched laser (Desk, VC, sound `allowLasers`, legacy `armAtStart`, hold-on-exit) | LS1A laser gate (fail-closed, per-fixture, cannot be bypassed by any layer). Decision D3 on migrating existing users |
| R2 | Manual-derived profile is wrong or mis-selected (A1, A2, A5) | Profile provisional, tables carried verbatim, no assumed boundaries, virtual-only |
| R3 | Timing expectations exceed hardware reality | Publish realistic accuracy (architecture §7.6); latency calibration is later and measured by the user |
| R4 | Scope explosion (ten workspaces) | Six sub-nav items, phased, simple Scene level first |
| R5 | Duplication of timeline/engine | Reuse evaluator/automation maths; own doc kind; no new clock or output path |
| R6 | Merge conflicts with uncommitted work | Sequence: LS1 starts after commit of current work |
| R7 | `ShowStudio.ts` growth | Do not extend it; laser has its own service sharing pure modules |
| R8 | Tracer instability | Interface + adapter, manual shows work without analysis |
| R9 | Variable tempo gap | Document; constant-tempo only, warn on tempo-change tracks |
| R10 | Perceived safety (preview mistaken for assessment) | Mandatory banners; no "safe" wording |

## 9. Open questions for the user

See the decision register in the ROADMAP. Hardware questions (exact model/variant, four heads, DIP switches, supplier documentation, jurisdiction)
are in the PES specification §7.

## Update — decisions and confirmation (2026-12-20)

- **D1:** physical connectivity is in scope with safeguards (no auto-emission on connect; unverified capabilities restricted; explicit operator authorisation; assessment conditions required; no audience scanning; no unattended tests).
- **D3:** a central fail-closed per-fixture gate was built. **D4/D5:** Track Tracer was committed and released as 0.1.69; RGB is the provisional variant; heads not assumed.
- **LS0 findings confirmed by tracing** in LS1A: Desk, Virtual Console, sound-to-light (`allowLasers`), performance, identify, external input, legacy `armAtStart` and hold-last-look could all reach a patched laser; Remote could not. See `LASER_STUDIO_LS1A_IMPLEMENTATION.md` §2.
