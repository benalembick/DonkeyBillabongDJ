# Phase 7A — Event-aware planning discovery

Status: discovery and architecture only; Phase 7B–7F are not implemented
Baseline: application 0.1.58, repository inspected 2026-12-15

## Executive summary

The Phase 6.5 foundation is suitable for Phase 7. The repository already has one canonical track-intelligence resolver, mutable event and stage plans, immutable candidate snapshots, one linked Set Studio project per stage, shared Prepared Stage Set validation, an immutable prepared Auto DJ mode, and a read-only Live Browser. Phase 7 should coordinate those components; it should not replace them.

The missing capability is an event-level plan that coordinates several prepared stages, their schedule and their hand-offs. The recommended design adds an immutable `EventExecutionPlan` made from validated `PreparedStageExecutionPlan` snapshots and a separate durable live-session/event stream. `AutoDJ` remains the only audio executor. A coordinator may validate and request a stage start, but it must never load a deck, edit a queue, arm lighting or bypass final confirmation.

The principal scale risk is repeated whole-library evaluation. Current engine measurements at 100,000 synthetic tracks show a 3.47 s cold seven-stage readiness pass and 1.48 GB process heap, although cache hits are effectively immediate. Phase 7 planning therefore needs cancellable background work over a compact mirrored index, incremental invalidation, bounded result sets and playback-aware scheduling.

## Current implementation assessment

| Capability | Existing implementation | Relevant files/services | Reusable | Changes required | Risks | Proposed phase |
|---|---|---|---|---|---|---|
| Event Manager | Persistent events, templates, active event/stage, requests, readiness | `src/library/events/EventStore.ts`, `types.ts`, `src/ui/library/EventsPanel.tsx` | Yes | Event-level plan status and links | Mutable plan confused with frozen execution | 7B |
| Stage model | Ordered stages with duration, energy, audience, pools, selected/locked/excluded tracks and project link | `src/library/events/types.ts` | Yes | Optional event energy control points and execution-plan references | Schema evolution and old-event defaults | 7B |
| Candidate selection | Dynamic pool evaluation plus immutable, versioned stage snapshots and detailed comparisons | `pools.ts`, `snapshot.ts`, `EventService` | Yes | Batch/cancel event-wide snapshots and cross-stage allocation view | 100k full scans and stale inputs | 7B–7C |
| Playlists, crates, Smart Crates | Persistent ordered lists and rule-based membership | `src/library`, `src/library/query` | Yes | No new ownership; reference as candidate sources | Source edits invalidate eligibility | 7B |
| Track Intelligence | Canonical manual values, estimates, provenance, conflict handling and legacy review | `TrackIntelligenceStore`, `ResolvedTrackIntelligence` | Yes | Compact planning projection/index | Duplicate metadata model | 7B |
| AI Set Studio | Curves, slots, recommendations, Next Move, Auto Fill, project versions and hand-offs | `src/setstudio`, `src/ui/setstudio` | Yes | Event overview and cross-stage proposal application | Silent resequencing or project overwrite | 7C |
| Energy planning | Stage min/target/max and per-set editable curve | event types, `src/setstudio/curves.ts` | Yes | Event-level curve with explicit stage inheritance | Treating unknown energy as zero | 7B |
| Auto Fill / recommendations | Explainable deterministic scoring and sequence optimisation | `scoring.ts`, `autoFill.ts`, `SetStudioService` | Yes | Event-wide allocation service using the same scorer | Expensive combinatorics; repeated tracks | 7C |
| Next Move | Position-aware steering and hard rules | Set Studio recommendation services | Yes | Keep project-local; expose from event workspace | Advice mistaken for execution | 7C |
| Transition Lab / Auto Cue | Reviewable cues, mix regions, saved pair transitions and safe fallback | `src/transitions`, Set Studio UI | Yes | Readiness aggregation across an event | Incomplete analysis and invalid offsets | 7C |
| Blend Groups | Reusable pools, constraints and journeys | `src/setstudio/groups`, `journeys` | Yes | Optional event-stage allocation input | Overlapping group membership | 7C |
| Prepared validation | Shared structured blockers/warnings, source and revision identity | `PreparedSetValidation.ts` | Yes | Compose stage reports into an event report | Validation drift between UI and executor | 7D |
| Auto DJ | Sole playback executor; normal and immutable prepared modes; queue lock and frozen transitions | `src/autodj/AutoDJ.ts` | Yes, unchanged owner | Add a narrow, validated coordinator contract only | A second execution engine would be unsafe | 7D |
| Live Browser | Advisory actions, stage/session timing, meaningful-play tracking, prepared status | `src/library/live` | Yes | Event execution dashboard and durable event IDs | Session KV is not performance history | 7D–7E |
| Assistant | Library health, review and event crate planning | `src/library/assistant` | Yes | Optional proposal explanation; never an executor | Provider consent/cost and stale responses | Later 7C |
| Persistence/recovery | SQLite/localStorage documents, serialized writes, session recovery and safe fallbacks | platform stores, `DocStore`, `LiveService` | Yes | Additive execution-plan and event-stream schemas | Partial writes and incompatible revisions | 7D |
| Lighting preparation | Set lighting generation follows existing shows and safety gates | `src/lighting/integration` | Yes | Consume read-only lifecycle events | Accidental arming or audio coupling | 7F/9 |
| Virtual Stage | Isolated preview and fixture representation | `src/lighting/virtualStage` | Yes | Event context display only | Preview mistaken for physical proof | 7F/9 |
| MIDI/controllers | Registries, mappings and command bus | `src/controllers`, Launchpad modules | Yes | Later context adapters and explicit commands | Duplicate direct hardware path | 9 |
| Performance history | Session-local observations and feedback only | `src/library/live/types.ts`, `LiveService.ts` | Partial | Durable typed event stream, retention and privacy | LocalStorage is not a history database | 8 |

## Reuse and capability gaps

Reuse unchanged: deck/audio engine, Auto DJ queue and transition execution, mandatory event eligibility, snapshot comparison, Track Intelligence precedence, Set Studio project/slot ownership, prepared transition validation, lighting arming boundaries, controller registries and command bus.

Extend: EventService with event-plan references and event-wide freshness; Set Studio with cross-stage proposals; Prepared validation with an aggregate report; Live Browser with event/stage execution status; persistence with additive immutable plan/session records.

Do not duplicate: track metadata, event stages, Set Studio projects, candidate membership, execution queues, audio scheduling, lighting ownership or controller actions.

## Phase 6.5 acceptance evidence

The automated suite covers candidate snapshots, resolved intelligence, event persistence, Set Studio curves/scoring/Auto Fill/groups/cues/transitions, prepared validation, Auto DJ immutability and Live session behaviour. The current user-facing Help describes the workflow in `src/ui/help/AiSetStudioHelpArticle.tsx`, `EventSetsHelpArticle.tsx`, `AutoDjHelpArticle.tsx` and `LiveBrowserHelpArticle.tsx`.

An isolated production-profile walkthrough was performed with synthetic data only. Results and any scenarios that could not honestly be exercised interactively are recorded in `docs/testing/PHASE_7A_ACCEPTANCE.md`; automated evidence is not described as physical hardware or live-event proof.

### Three skipped tests

| Test | Purpose | Reason skipped on this machine |
|---|---|---|
| two cases in `tests/transcode.test.ts` | Verify the macOS `afconvert` fallback decodes Apple Lossless and rejects unreadable data | Platform-gated on Windows; the Windows/non-macOS no-op branch passed |
| `real Mixxx mapping` in `tests/mixxxImporter.test.ts` | Run the importer against an external real-world Mixxx mapping | Optional fixture path was not configured; all bundled importer cases passed |

The lighting validation and drum sample-pack suites were available and ran. Their reports still document known inference limits; passing them is not a claim of universal musical-event accuracy.

## Confirmed defects, debt and limitations

- Phase 6.5C implementation and documentation were previously inconsistent in the roadmap; this discovery updates it to implemented.
- `DocStore` serialises writes and provides compatibility fallback, but future multi-document event confirmation needs an explicit atomic persistence boundary.
- Prepared execution state is intentionally owned by the running `AutoDJ`; it is not yet a durable multi-stage event plan.
- Live session persistence supports restart recovery but is bounded, mutable session state—not an auditable Phase 8 history.
- At 100k tracks, cold event/live operations are not suitable for the renderer or playback-critical path without a compact worker index.
- No physical controller, physical lighting, real audience, long-duration live event or macOS transcode acceptance was performed.

## Recommendations

1. Approve the ownership and safety decisions in `PHASE_7_DECISION_REGISTER.md` before implementation.
2. Implement the compact planning index and immutable `EventExecutionPlan` contracts in 7B before event-wide optimisation.
3. Keep all optimisation cancellable, explainable and proposal-based; apply only after user review.
4. Make stage advancement manual by default. Adaptive changes may replace only uncommitted future plan segments after revalidation.
5. Add durable performance observations only in Phase 8 after retention/privacy decisions.
6. Keep hardware and lighting as consumers of typed lifecycle events through existing registries and safety gates.

