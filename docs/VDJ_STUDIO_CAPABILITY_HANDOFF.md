# VDJ Studio — Capability handoff (as of VD1B)

What exists and can be relied on by the next phase, and what cannot.

**Reliable now (library level, unit + real Chromium tested on Windows/Intel):** a shared audio-analysis service with a bounded consumer registry; a typed visual audio frame (measured/analysed/estimated/simulated/unavailable, never fabricated beats); a render-state contract with strict validation; a MessagePort-compatible transport with latest-wins state and reliable acked control; a lifecycle-managed engine with context-loss recovery that stays black until the operator restores; adaptive quality driven first by audio health; verified flash-safety constants, layered policy, profiles, governor and an offline assessment harness; a settings document schema.

**Not available:** any UI, any external/audience display, presets, layers, media, Auto VDJ, controller profiles, a user-facing benchmark/calibration, packaged use of the Three.js adapter. The engine is **not instantiated by the app**.

**Rules the next phase must keep:** blackout only clears by explicit operator action; never claim "safe"; audio outranks visuals; no work on the audio thread; scenes route luminance modulation through the safety limits and are assessed across their parameter ranges before any claim; hazardous test patterns stay offline.

**Known open items:** two-window intermittent slowdown unexplained (see VDJ_VISUAL_ENGINE_BENCHMARKS.md); perf-suite flakiness under load incl. clean HEAD; macOS audio-health and GPU behaviour untested; pattern (BT.1702 Guideline 2) analysis absent; clock sync only measured in-process.

---

## VD1C handoff
New modules: `src/vdj/palette/`, `src/vdj/presets/` (registry, runtime, shaders, mappings, library, assessmentStatus, thumbnails), `src/vdj/audio/syntheticFrame.ts`.
Run the real-renderer checks with `npm run test:vdj-chromium -- engine|presets|assess|latency|bench|soak`. `assessmentStatus.ts` is generated from an
assessment run: re-run `assess` after ANY change to shaders, runtime or parameter ranges and regenerate it; a stale status is a wrong status.

---

## CV1 handoff (Classic Visualizers, uncommitted)
* New presets in category "Classic Visualizers": Magnetic Universe, Liquid Light, Harmonic Ribbons (5 variations each). Shaders: `src/vdj/presets/classicShaders.ts`; integration: `registry.ts` (presets + `CLASSIC_DYNAMIC_PARAM_IDS`), `runtime.ts` (classic `resp`, pixel-budgeted particle count), `engine/ThreeRenderer.ts` (magnetic points geometry, ribbon mesh, `uP[24]`).
* Availability semantics changed (see docs/architecture/VDJ_CREATIVE_CONSTRAINT_REVIEW.md): only a recorded failure restricts a visual; review/unassessed/stale are "caution" and selectable, with no boost above 1×.
* Assessment: `assess --only=magnetic,liquid,ribbons` then `node scripts/vdj-chromium/genstatus.mjs <legacy.json> <classic.json>` (several full runs may be merged; each run's rows apply only while the variation fingerprint still matches). `--quick=1` is a development subset and is never used to record the table.
* Do not change shaders, registry ranges/defaults, runtime or fingerprint inputs without re-running the assessment.
* Not started: CV2 (Electric Organism, Infinite Feedback, Cosmic Drift) and later. Liquid "smear" is a warp-iteration stand-in, not frame feedback.

## Unassessed range (post-CV1)

Opt-in, Classic Visualizers only, Performance profile only, session-only. See docs/architecture/VDJ_CREATIVE_CONSTRAINT_REVIEW.md ("Unassessed range"). Not assessed; runtime protections unchanged. CV2 not started.

## CV2A — frame feedback + Infinite Feedback (2026-12-27, uncommitted)

* New reusable pipeline: `engine/feedbackChain.ts` (ping-pong targets, glow targets, composite), `presets/feedbackShaders.ts`, `presets/evolution.ts`; `ProgramDraw.kind: "feedback"`. See docs/architecture/VDJ_FRAME_FEEDBACK.md.
* New preset `factory.infinite-feedback` (5 variations, 36 parameters). Total library: 10 presets / 44 variations. Not yet assessed (selectable, "caution").
* Final-output per-pixel flash-rate (reversal-hold) + luminance-slew limiters live in the feedback step pass; harness suite `npm run test:vdj-chromium -- feedback`.
* Limits raised: `MAX_PARAMS` and `MAX_PARAM_KEYS` 32 → 48. `PresetRuntime` is now retained across slider moves for the same preset.
* Assessment fingerprints of the CV1 presets are unchanged (CV1 envelope id list frozen as `CV1_DYNAMIC_PARAM_IDS`).

* CV2B.1: the reversal hold is now a per-AREA limiter on a 16×9 protection grid in the presentation stage (not per pixel, not in the feedback history); see `docs/architecture/VDJ_FRAME_FEEDBACK.md` (CV2B.1). The line above about per-pixel reversal holds is superseded.

* CV2B.2: Electric Organism (`factory.electric-organism`, program `organism`) = second source (`ORG_STEP_FRAG`) in the feedback chain; see `docs/architecture/VDJ_ORGANIC_BRANCHING.md`. Classic Visualizers now 5 presets / 25 variations; registry 11 presets / 49 variations.

* CV2B.3A: Cosmic Drift (`factory.cosmic-drift`, program `cosmic`) = third source (`COSMIC_STEP_FRAG`, `uSrc` 2) in the feedback chain; analytic stateless particles over world-fixed depth planes + procedural nebulae; see `docs/architecture/VDJ_COSMIC_DRIFT.md` and `VDJ_PARTICLE_INFRASTRUCTURE.md`. `uP` is now 48 floats (organism still packs 36). Library: 12 presets / 54 variations. Thumbnails now exist for every variation of every preset (`feedback --part=t`). Unassessed; shared camera modes are CV2B.3B.

## CV2B.3B.1 - shared cinematic camera
Reusable `CameraService` (`src/vdj/camera/`) + capability contract; Cosmic Drift is the first adopter (six modes, manual orbit/pan/zoom with temporary override, target tracking on CPU-computed attraction centres, camera seed independent of formation seed, 17 saved `cam*` params; `MAX_PARAMS`/`MAX_PARAM_KEYS` raised to 80). Not yet: automatic framing/depth (3B.2), Magnetic Universe / Electric Organism camera and shared particle infrastructure (3B.3), audio-aware quality, context-loss retest, clean benchmarks (3B.4), integrated acceptance (3B.5). Details: `docs/architecture/VDJ_CINEMATIC_CAMERA.md`, `docs/testing/VDJ_CAMERA_ACCEPTANCE.md`.

## CV2B.4 - classic visualiser refinement (source feedback)
Magnetic Universe, Liquid Light and Harmonic Ribbons can use genuine frame feedback: `ThreeRenderer.drawProgram` renders the visual into `FeedbackChain.sourceTarget()` when the program uniforms carry `uSrc: 3`; `SRCFB_STEP_FRAG` carries the history forward (uFbA/uFbB/uFbC from `PresetRuntime.sourceFeedback`), then the shared low-pass / area-limiter / composite stages run unchanged (composite skips its tone curve for source feedback, `uGlow.z`). Feedback params are CPU-side. Liquid uses uP 17–22 (23 spare), Ribbons uP 17–23. Demonstrations: `CLASSIC_DEMOS` in `creative.ts` (the six cinematic `DEMO_CONFIGS` are unchanged). Roadmap: CV2B.5, CV3, external output and the integrated cinematic acceptance remain open (see `VDJ_CINEMATIC_WORKSTREAM_PROGRESS.md`).

## CV2B.5 - automatic musical sensitivity
`SensitivityCalibrator` (`src/vdj/audio/sensitivity.ts`) runs inside `ReactivityProcessor` and adds an optional `cal` block to `VisualAudioFrame` (validated in `contracts/audioFrame.ts`, frame stays < 2048 B). `PresetRuntime` uses the calibrated stream when `sensAuto > 0.5` and `cal` exists, otherwise the legacy stream × `manualGain(sensManual)`. Style layer (`presets/response.ts`): weights ≤ 1, `shapeDrive`, movement scales `gl.move` + classic motion-response params, brightness scales only governed beat drive/`lumResp`; raw beat stays a timing trigger. Params live in section `response` (cap 16, `MAX_PARAMS` 224); `ALL_GLOBAL_SPECS = GLOBAL_PARAM_SPECS + RESPONSE_PARAM_SPECS`. Legacy presets: `LEGACY_RESPONSE_VALUES`, `LEGACY_POST_BASELINE` (`fbOn:0`), `legacyFill` in `library.ts`. `RUNTIME_ASSESSMENT_REVISION` is 5 (do not lower). Custom style lives in `VdjSettings.responseCustom`.
Roadmap: re-run assessments on the calibrated stream; real-recording calibration study; consider splitting Liquid Light Viscosity into separate controls; Frequency Weave head starbursts (shared by all ribbon variations).

## S01 External Audience Output (handoff)
* New code: `src/vdj/output/{displays,audienceRenderer,autoQuality,outputController,testPatterns}.ts`, `src/audience/main.ts` + `audience.html`, `electron/audienceOutput.ts` + `electron/audiencePreload.ts`, `src/ui/vdj/AudienceOutputPanel.tsx`, `src/ui/help/VdjStudioGuides.tsx`. Narrow changes to `electron/main.ts` (register + closeAll), `electron/preload.ts` (port forwarder + `dbdjDesktop.audience`), `scripts/build-electron.mjs`, `vite.config.ts`, `src/app/createApp.ts`.
* Contract additions: `setOutput` / `testPattern` commands, `AudienceStats` (`astat` link message), `MAX_RENDER_STATE_BYTES` 12 KiB, receiver `localStalls`.
* Tunables: `AUDIENCE_FAILSAFE_MS` 4000, `SCENE_STAGGER_MS` 1500, watchdog stall grace 600 ms, Silence enter/exit −68/−64 dBFS relative to the −70 dBFS noise floor.
* Test hook: `DBDJ_AUDIENCE_SIM=1` adds display simulation IPC (never set in normal use).
* Assessment table regenerated by `genstatus.mjs` (revision 5); previous table kept under `docs/testing/vdj-ui/s01/assess/`.
* Not done: physical-display acceptance; pre-fader analysis tap; layers/dual decks/media/Virtual Stage/LED wall outputs (the link is designed so they could subscribe later).
