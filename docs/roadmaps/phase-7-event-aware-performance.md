# Phase 7 roadmap — Event-aware planning and execution

Status: Phase 7A and 7B complete; Phase 7C–7F require their package approval.

| Package | Outcome | Depends on |
|---|---|---|
| 7A | Acceptance, discovery, architecture, UX and decisions | Phase 6.5 |
| 7B | **Complete in 0.1.59:** event-wide planning foundation and compact planning index | approved 7A decisions |
| 7C | Explainable cross-stage allocation and optimisation | 7B |
| 7D | Immutable full-event confirmation and execution coordination | 7B–7C, safety review |
| 7E | Bounded adaptive future-plan amendments | 7D, policy approval |
| 7F | Live dashboard hardening and Phase 8/9 event contracts | 7D; 7E where enabled |

## 7B — Planning foundation

Implemented: additive event energy intent with inherited/override stages; fixed/flexible timeline and explicit offsets; stage-tightening constraints; cross-stage allocation/readiness visibility and explicit repeat exceptions; compact resolved-intelligence worker index with mirrored recovery, deltas, cancellation and stale-result rejection; immutable versioned `EventExecutionPlan` drafts/confirmations. The plan is intentionally not connected to playback.

Acceptance: old events and standalone Set Studio projects open unchanged; 100k index and cancellation targets are measured; planning edits record affected preparation; no audio/Auto DJ/lighting side effects; migration and confirmed-plan restart recovery are tested.

Tests: schema/property validation, migration fixtures, cache/invalidation, cancellation races, 1k–100k performance and isolated renderer workflow.

## 7C — Allocation and optimisation

Requirements: hard/soft constraint separation; cross-stage duplicate policy; must-play/request allocation; schedule/energy scoring; explainable alternatives; preview/apply to linked projects with lock and transition protection.

Acceptance: every proposal identifies inputs/revisions and reasons; infeasible requirements remain visible; applying is explicit and undoable; selected/locked tracks and prepared transitions are never silently replaced; deterministic replay from the same snapshot.

Tests: constraint matrix, duplicates/content identity, sparse metadata, empty pools, stale/cancelled jobs, proposal apply/undo and long-event benchmarks.

## 7D — Full-event confirmation and execution

Requirements: aggregate validation; atomic confirmation; event coordinator with no deck/audio ownership; manual-confirm hand-offs; paused restart recovery; compact dashboard state.

Acceptance: confirmed plan is immutable; mutable source changes cannot rewrite it; current mandatory checks run at every stage/load boundary; normal playlists behave unchanged; stage advance does not happen by activation alone; crash/restart offers explicit recovery.

Tests: service contract tests, persistence failure/rollback, stale fingerprint, missing files, invalid transitions, manual takeover/divergence, restart and production Electron workflow.

## 7E — Adaptive execution

Requirements: future-only amendments; explicit policies and limits; proposal/approval record; atomic replacement; rollback and disable control.

Acceptance: audible/committed/completed work never changes; advisory mode is default; policy bounds cannot be exceeded; any failed revalidation leaves the old future plan intact; user can stop adaptation instantly without stopping audio.

Tests: amendment boundaries, concurrent edits, policy fuzzing, late/missing tracks, schedule drift, cancellation and recovery. Do not claim crowd-response adaptation without Phase 8 evidence.

## 7F — Dashboard and integration seams

Requirements: event timeline, current/next stage, plan-vs-actual timing, blockers and recovery actions; typed performance-event envelope; read-only controller/lighting contracts.

Acceptance: dashboard remains responsive at 100k; recommendations stay advisory; event recording cannot block audio; lighting stays disarmed; no new physical modes are enabled without Phase 9 hardware acceptance.

Tests: UI accessibility, event-stream backpressure, long-session memory, virtual controller/lighting integration, isolated production build. Physical results remain outstanding until real hardware is tested.

## Migration and delivery

All schemas are additive and versioned. Existing event, set, transition and Live KV data are read unchanged. New event execution documents are created only after confirmation; no bulk migration fabricates them. Each package ships behind an explicit capability/status gate, updates Help/About only for implemented functionality, and includes rollback/compatibility fixtures.

Delivery order is 7B → 7C → 7D → 7E → 7F. 7F event-envelope contract may be prototyped with 7D, but durable analytics policy belongs to Phase 8. Stop at every package gate for acceptance and approval.

## Principal risks and mitigations

- 100k scan/memory cost: compact worker index, bounded pages, deltas and cancellation.
- Conflicting sources: frozen revisions, fingerprints and explicit refresh/apply.
- Execution coupling: coordinator has a narrow `startPrepared` dependency; Auto DJ remains sole executor.
- Partial persistence: transactional confirmation and append-only amendments.
- Over-automation: manual defaults, visible modes and explicit bounded policies.
- Regression to normal use: keep standalone playlist/set paths unchanged and test both modes.

