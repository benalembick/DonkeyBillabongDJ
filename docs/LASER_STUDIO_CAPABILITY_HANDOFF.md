# Laser Studio capability handoff (for future development agents)

**Current phase: LS0 (discovery) complete — nothing is implemented. LS1A is the proposed next phase and must not start without the user's approval.**
Full detail: `docs/architecture/LASER_STUDIO_{DISCOVERY,ARCHITECTURE,ROADMAP,UX_CONCEPT}.md`, `docs/architecture/PES_LASER_FIXTURE_SPECIFICATION.md`.

## Objective
A Laser Studio inside Lighting to design, preview, record and (much later, if ever) perform music-synchronised laser shows. Hardware-independent; first fixture = PES000 MOTOREIGHTM01 DMX laser, **provisional, virtual-only**.

## Architectural decisions (proposed, awaiting approval)
* Semantic intents → capability resolver → adapters (virtual / PES DMX). Shows never store raw DMX.
* No new engine/clock/scheduler/analysis. Clock = `core/engine/timing.ts` `deckTiming` (beats; track shows). Evaluation is a pure function of (show, beat) on the existing 40 Hz lighting tick.
* Output only via `DmxEngine` (new `LAYER_LASER`, claimed channels) and `LightingService`, behind a new fail-closed **LaserOutputGate** (LS1A).
* Persistence: `DocStore` kinds (`laserprofile`, `lasershow`, `laserlib`, `lasersnapshot`, `lasercomm`); no SQL tables. Snapshots follow `src/library/events/snapshot.ts`.
* UI: one Lighting tab "Laser Studio", six sub-nav items. Own service; do **not** extend `ShowStudio.ts`.
* Track analysis via a read-only `TrackAnalysisView`; Track Tracer is *not* a dependency.

## Existing integration points
`src/lighting/DmxEngine.ts`, `LightingService.ts` (arm, 40 Hz, exit behaviour, `armAtStart`), `fixtures.ts` (`FixtureDef.laser`, channel type `laser`), `integration/ownership.ts`, `integration/latency.ts`,
`timing/TimingDiagnostics.ts`, `show/{evaluator,automation,editorMath,recording,library}.ts`, `ui/lighting/{LightingWorkspace,ShowArrangementEditor,StageViewport3D}.tsx`, `lighting/stage/*`,
`core/engine/{timing,scheduler}.ts`, `setstudio/DocStore.ts`, `library/events/snapshot.ts`, `controllers/launchpad/{profiles,registry,lightingActions}.ts`, `analysis/AnalysisService.ts`, `lighting/intelligence/MusicAnalysis.ts`.

## Dependencies / conflicts
Uncommitted Track Tracer and other work touches `DocStore.ts`, `db.ts`, `LightingWorkspace.tsx`, `styles.css`, `features.ts`, `CHANGELOG.md`, `dmxNet.ts` — do not overwrite; wait for commit. Virtual Stage 2A/2B and Remote R-series are uncommitted. Tracer T6/T8 await approval.

## Safety constraints (non-negotiable)
* Physical laser output stays **disabled**: at startup, restart, reconnect, profile change, show load, Launchpad profile switch. Separate laser arm, session-only, operator-initiated only; never from Remote, AI, Auto DJ, Launchpad or a show.
* Unverified profiles are blocked from physical output. Never invent pattern tables, colours, directions, power, class, interlock or timing. Value 64 on multicolour CH1 is ambiguous: never emit it.
* No audience scanning. Software blackout ≠ emergency stop/interlock. Virtual Stage ≠ safety assessment. AI output = editable draft only.
* No test may require emission; never send commands to a laser during development.
* Before any physical work: manufacturer documentation, competent-person venue assessment, regulatory compliance, independent e-stop/interlock (PES spec §9).

## Future phase boundaries
LS1A gate/capability → LS1B profile/catalogue/virtual → LS2 effects → LS3 timeline → LS4 sync robustness → LS5 Virtual Stage → LS6 Launchpad → LS8 DJ/Event → LS7 AI → LS9 commissioning (design-only unless approved) → LS10 advanced. Do not pull later-phase work forward.

## Unresolved decisions
See roadmap decision register (D1–D17). Must-answer before LS1: D1 (physical scope), D3 (blocking existing desk writes to a patched laser), D4 (commit current work), D5 (which PES variant/table, head count).

## Update — LS1A / LS1B built (2026-12-20)

Built and uncommitted: gate, capability model, adapters, verification workflow, PES provisional profiles, pattern library, virtual preview, Laser Studio tab. See `docs/architecture/LASER_STUDIO_LS1A_IMPLEMENTATION.md`, `..._LS1B_IMPLEMENTATION.md`, `..._LS1_ACCEPTANCE.md`.
Rules for future phases: never write laser DMX except through `LAYER_LASER` and the gate; the production build has no emission path; the independent assessment's conditions are required before any emission work; no hardware was tested in LS1; do not start LS2 without approval.

## Update — LS1C / LS2 / LS3A built (2026-12-20, uncommitted on top of 0.1.70)

0.1.70 (LS1A + LS1B) is committed locally (`cfcd986`, tag `v0.1.70`, not pushed). LS1C hardware-readiness workflow, LS2 Effect Builder/animation/music preview and LS3A Show Designer are built on top and uncommitted. Read `docs/architecture/LASER_STUDIO_{LS1C,LS2,LS3A}_IMPLEMENTATION.md`, `..._EFFECT_MODEL.md`, `..._TIMELINE_MODEL.md`, `..._HARDWARE_READINESS.md` and the three `..._ACCEPTANCE.md` records.
Rules for the next agent: **real DMX interface and fixture acceptance never happened** (no hardware); "assessments complete" is a user-confirmed decision whose conditions are not in the repo — do not invent them; keep compatibility, assessment, authorisation and hardware acceptance as separate states; effects and shows are virtual evaluators and must never write DMX except through the existing gate; no audience scanning, automated emission sweeps or unattended emission tests; LS3B and later are not started and need approval. Electron has no `window.prompt` — use `usePrompt`.
