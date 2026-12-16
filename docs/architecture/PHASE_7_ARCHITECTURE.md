# Phase 7 — Advanced event-aware planning architecture

Status: Phase 7A approved; Phase 7B planning foundation implemented in 0.1.59. Execution coordination, optimisation and adaptation remain unimplemented.

## Phase 7B implementation boundary

Phase 7B implements the additive `EventDoc` planning fields, full-event workspace, compact worker index and immutable `EventExecutionPlan` document service. It deliberately stops before the proposed Event Run Coordinator: confirmed event plans are not passed to Auto DJ and cannot start or advance playback. The existing Prepared Stage Set remains the only event-linked execution path.

## System context and ownership

```text
Library + Track Intelligence ──> EventService ──> immutable stage snapshots
                                      │
                                      v
                            Event Planning Service
                                      │ proposals only
                                      v
                           Set Studio stage projects
                                      │ validated snapshots
                                      v
                         EventExecutionPlan (immutable)
                                      │ explicit confirmed request
                                      v
                            Event Run Coordinator
                                      │ startPrepared(plan)
                                      v
                         AutoDJ ──> Deck/Audio engine
                                      │ read-only observations
                         Live dashboard / event stream
                                      │
                       Phase 8 analytics; Phase 9 adapters
```

Ownership is strict:

- `TrackIntelligenceStore` owns approved DJ metadata; the resolver owns precedence/provenance views.
- `EventService` owns mutable event intent, stages, candidate sources and snapshots.
- `SetStudioService` owns each stage's editable order, curve, cues and prepared transitions.
- `EventExecutionPlanStore` will own immutable confirmed multi-stage execution documents.
- `AutoDJ` remains the sole queue/transition executor and the audio engine remains the sole real-time scheduler.
- `LiveExecutionSessionStore` will own actual observations and plan amendments, never master metadata.
- Lighting and controllers remain separate consumers through their existing registries and safety gates.

## Proposed data model

```ts
interface EventExecutionPlan {
  schemaVersion: 1;
  version: number; // event-plan lineage
  id: string;
  eventId: string;
  eventRevision: number;
  createdAt: number;
  confirmedAt: number | null;
  status: "draft" | "confirmed";
  advancementPolicy: "manual-confirm"; // future policy value reserved
  stages: EventExecutionStage[];
  crossStageTransitionPolicy: "stage-boundary-safe-stop";
  validationFingerprint: string;
}

interface EventExecutionStage {
  stageId: string;
  plannedStartMin: number;
  plannedEndMin: number;
  energy: { mode: "inherited" | "override"; min: number; target: number; max: number };
  constraints: FrozenStageConstraints;
  projectId: string;
  projectRevision: number;
  snapshotId: string;
  snapshotRevision: number;
  prepared: PreparedStageExecutionPlan | null; // compact frozen copy
}

interface LiveExecutionSession {
  version: 1;
  id: string;
  executionPlanId: string;
  eventId: string;
  startedAt: number;
  endedAt: number | null;
  currentStageId: string | null;
  planRevision: number;
  amendments: PlanAmendment[];
}
```

The existing `EventDoc`, `Stage`, `DJSet`, candidate snapshot and `PreparedStageExecutionPlan` stay authoritative in their current scopes. The event plan stores a compact frozen prepared copy so execution cannot drift when the editable sources change. References and revisions preserve traceability.

Event-wide energy intent is additive: normalised control points across event time plus per-stage policy (`inherited` or `override`). The existing 1–10 energy scale, unknown semantics and provenance remain canonical. An offset policy is deferred.

## Planning lifecycle

1. Edit event, stage constraints and candidate sources.
2. Generate/version stage snapshots outside the playback path.
3. Produce an event-wide allocation proposal using resolved intelligence and hard eligibility.
4. Review allocation conflicts, uncovered requirements, duplicates and confidence.
5. Apply accepted proposals to linked Set Studio projects; never silently overwrite locks or prepared transitions.
6. Prepare cues/transitions and validate each stage.
7. Aggregate validation, review schedule and stage hand-offs.
8. Confirm to create an immutable `EventExecutionPlan`.
9. Revalidate at the explicit start boundary. Source edits produce warnings/new proposals but do not mutate a running plan.

## Integration contracts

- `PlanningIndex.build/delta/query`: compact resolved-intelligence projection; cancellable and versioned.
- `EventPlanner.propose(input, signal)`: pure, deterministic proposal with score factors, exclusions and constraint evidence.
- `EventPlanValidator.validate(plan, currentContext)`: structured blockers/warnings and stable fingerprint.
- `EventRunCoordinator.requestStageStart(planId, stageId, expectedFingerprint)`: revalidates, then calls existing `AutoDJ.startPrepared` only after required confirmation.
- `AutoDJ.executionState()`: existing running/paused/diverged/completed state exposed read-only.
- `PerformanceEventSink.append(envelope)`: asynchronous, bounded and never awaited by audio scheduling.

## Execution state model

```text
draft -> validating -> ready -> confirmed -> starting -> running
                    \-> blocked                  │
running -> paused -> running                     ├-> diverged -> paused/recovered
running -> stage-complete -> awaiting-handoff -> next stage
running/paused -> stopped
final stage -> event-complete
```

Stage advancement is manual-confirm by default. A configured bounded policy may pre-authorise advancement, but it still uses the same validation/start boundary. Event activation alone never starts audio.

## Adaptive execution

Modes are explicit: Manual, Assisted, Prepared Auto DJ and Adaptive Auto DJ. Adaptive mode is not permission to rewrite history. An amendment may change only future uncommitted slots or later stages; it cannot change the audible track, a preloaded/committed transition, completed observations or the saved Set Studio project. Every proposal records trigger, alternatives, constraints, confidence and actor. Application is atomic after validation and is either explicitly confirmed or allowed by a narrow pre-approved policy.

Recommended initial adaptive triggers are schedule overrun/underrun, newly unavailable future track and an explicit DJ request. Crowd inference and autonomous taste changes remain out of scope until Phase 8 evidence and policy exist.

## Persistence and recovery

- Add versioned SQLite document kinds/tables for immutable event plans, live sessions, amendments and typed event envelopes; use additive migrations.
- Confirm the event plan and its stage references in one transaction.
- Append performance events asynchronously in batches with bounded memory and retry diagnostics.
- On restart, restore the session paused, compare the frozen plan with current files/restrictions, and require an explicit resume/recovery choice.
- Never reconstruct an execution plan from a mutable playlist after restart.
- Keep corrupt/unknown documents quarantined and report recovery; do not fail application startup.

## Validation and safety boundaries

- Hard constraints: missing/unreadable source, mandatory eligibility, event/stage identity, duplicate audio where forbidden, invalid prepared transition, and unsafe/stale execution identity.
- Soft preferences: energy fit, harmony, genre/mood, novelty and schedule fit. They can warn or affect score, never masquerade as eligibility.
- A newly ineligible audible track is warned, not abruptly cut. Future loads fail closed.
- Auto DJ queue locking and frozen transitions remain unchanged.
- Background work yields while audio is active. No planner, persistence flush, AI request, lighting calculation or analytics runs on the real-time audio path.
- Lighting output remains disarmed by default; event planning cannot arm it.

## Performance strategy and targets

Measured Windows engine baseline (synthetic data):

| Work | 10k tracks | 100k tracks |
|---|---:|---:|
| seven-stage event readiness, cold | 143 ms | 3,468 ms |
| cached event readiness | 0.03 ms | 0.05 ms |
| stage-only edit | 27 ms | 928 ms |
| worst live action | 36 ms | 836 ms |
| immutable snapshot comparison | 4.3 ms | 111.2 ms |
| 180-track prepared validation | — | 1.53 ms |
| compact mirror build | 9.4 ms | 52.5 ms |

Phase 7 targets:

- Audio callbacks and deck commands: no planner work; zero additional underruns attributable to planning.
- Cached UI status/readiness: p95 under 50 ms.
- Recommendation result at 100k: first useful bounded page under 500 ms; cancellable by 100 ms after request.
- Stage-only invalidation at 100k: p95 under 250 ms in worker after index warm-up.
- Full event proposal at 100k/10 stages: progress within 250 ms, cancellable, complete under 5 s on reference hardware, no renderer task over 50 ms.
- Prepared start validation: p95 under 50 ms for 250 tracks.
- Planning index incremental update: p95 under 20 ms per 1,000 changed tracks; bounded steady-state memory target under 300 MB for the compact projection.

Measure wall time, cancellation latency, event-loop delay, peak renderer/worker heap, cache hit rate and audio underrun delta. Store baselines by hardware/OS; do not turn a single development machine into a universal guarantee.

## Phase 8 and Phase 9 seams

Performance events use an envelope with session, execution-plan, event, stage, project, track/content, transition, timestamp/monotonic offset, actor, mode, outcome and reason. Phase 8 decides retention, privacy, aggregation and user correction before enabling durable analytics.

Phase 9 maps existing controller actions to coordinator commands and renders read-only state. Lighting consumes lifecycle/transition events through the existing integration layer. Neither receives direct plan-store or audio-engine ownership.

