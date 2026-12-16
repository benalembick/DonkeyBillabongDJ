# Phase 6.5 — AI Set Studio and Intelligent Music Library Architecture Discovery

Status: Phase 6.5A discovery complete; Phase 6.5B and 6.5C implemented
Last updated: 2026-12-15
Scope: additive integration and controlled prepared execution; no destructive migration, controller mapping, automatic lighting activation or external-AI spend

## Phase 6.5C implementation record

Phase 6.5C adds shared structured validation, detailed snapshot review, persistent legacy decisions, an explicit immutable Prepared Stage Set Auto DJ mode, current restriction/source checks at playback boundaries, locked execution status in Live Browser, playback-aware background scheduling and recoverable suggestion persistence. See [`PREPARED_SET_VALIDATION.md`](./PREPARED_SET_VALIDATION.md), [`PERSISTENCE_AND_RECOVERY.md`](./PERSISTENCE_AND_RECOVERY.md), [`PLAYBACK_AWARE_PROCESSING.md`](./PLAYBACK_AWARE_PROCESSING.md) and [`PHASE_6_5C_PERFORMANCE.md`](./PHASE_6_5C_PERFORMANCE.md).

## Phase 6.5B implementation record (0.1.53)

The approved 6.5B contracts are implemented additively:

- `src/library/ResolvedTrackIntelligence.ts` is the pure, cached, read-only resolver. It keeps manual, legacy, audio and imported values separate with field provenance and conflict classification.
- Advanced Search/Smart Crates read actual audio energy for `energyEstimated`; Set Studio profiles consume canonical Library intelligence. New Set Studio manual edits use `TrackIntelligenceStore`.
- `src/library/events/snapshot.ts` defines immutable, versioned event-stage snapshots and comparisons. `EventService` remains candidate/eligibility authority; `SetStudioService` owns the optional event link and retained snapshot versions.
- One stage links to one project. The handoff transfers duration/energy intent and eligible candidate membership. Refresh appends a snapshot without resequencing or deleting prepared transitions.
- Event-linked playlist handoff revalidates mandatory restrictions. Direct event-linked Auto DJ start is gated until 6.5C; execution algorithms were not changed.
- `src/library/LegacyIntelligenceReview.ts` inventories preserved overrides and supports explicit canonical adoption/undo. Ambiguous identities and invalid values fail closed; no automatic migration exists.

Verification: TypeScript and production build pass; full unit suite 147 files / 2,039 passed / 3 skipped. The serial performance project passed 69 tests and reproduced one pre-existing key-lock timing failure (0.648 ms/block against 0.25 ms). Resolver cold/cache times at 100k were 310.83/22.54 ms in the controlled run. Real Electron verification is recorded separately and must not be inferred from automated results.

## 1. Outcome

The current boundaries should be extended, not replaced. Music Library owns organisation, user-approved DJ metadata, event planning and eligibility. AI Set Studio owns ordered-set construction, transition design, Auto Cue and Blend Groups. Live Performance Browser owns advisory decisions for the current event/session. Auto DJ owns playback execution. Lighting owns lighting generation and execution.

The blocker before deeper integration is split track-intelligence authority:

- `TrackIntelligenceStore`, keyed by library `ref`, owns manual energy, genre, tags, ratings, restrictions and provenance.
- `TrackPreparation.setOverrides`, reached through preparation/content identity, owns Set Studio manual energy, genre, subgenre and free-text moods.
- `SetStudioService.build()` reads preparation data and `TrackInfo`, not `TrackIntelligenceStore`.
- `PreparationStore.decorate()` writes Set Studio effective energy into `TrackInfo.energy`. Library query code can therefore label a Set Studio override as an audio estimate, while a Music Library manual energy is invisible to Set Studio.

Phase 6.5B should first add a read-only resolver with explicit provenance. New manual DJ metadata should have one canonical owner. Legacy overrides must remain readable and visibly conflicted until a migration policy is approved.

## 2. Architecture and persistence

```text
audio file / library ref
  +--> LibraryStore / tracks table -------------------------+
  +--> AnalysisService --> PreparationStore ----------------+--> AI Set Studio
  |      waveform, BPM, key, grid, phrases, cues             |    sequencing / cues /
  |      content-hash identity + setOverrides                |    transitions / groups
  +--> TrackIntelligenceStore -------------------------------+--> Smart Crates / Events /
         approved DJ metadata + provenance                        Live / Assistant

Event stage --eligible refs--> playlist / Preparation Queue --explicit action--> Set Studio / Auto DJ
Set Studio --ordered playlist + pair-scoped prepared transitions----------------> Auto DJ
Set Studio set profile ----------------------------------------------------------> lighting plan
```

| Concern | Authority | Identity / persistence | Consumers |
|---|---|---|---|
| File/library record | `LibraryStore` | `TrackInfo.ref`; SQLite `tracks.ref` | all modules |
| Audio analysis | `AnalysisService` + `PreparationStore` | content hash from `contentTrackId()` | Set Studio, decorated tracks |
| Approved DJ metadata | `TrackIntelligenceStore` | library `ref`; document persistence | query, events, live, assistant |
| Collections/Smart Crates | `CollectionStore` + query engine | IDs, refs, query definitions | browser, events, live |
| Event plan | `EventStore` / `EventService` | event/stage IDs, refs, pool definitions | Event UI, Live Browser |
| Set and transitions | Set Studio stores/services | project ID, refs, pair transition data | Set Studio, Auto DJ, lighting |
| Playback | `AutoDJ` + deck/engine | runtime queue/deck state | Perform UI, played tracking |
| Live session | live session store | session/event/stage IDs and ref observations | Live Browser |

Keep `ref` at library/planning boundaries and the content hash for reusable audio preparation. Crossing records should carry both; do not create a third track ID.

## 3. Crossover matrix

| Capability | Library / Event / Live | Set Studio | Auto DJ / Lighting | Finding |
|---|---|---|---|---|
| BPM, key, waveform, grid, phrases | filters/displays decorated tracks | consumes preparation analysis | consumes prepared timing | already shared; do not reanalyse |
| Energy | manual 1–10, fallback to track energy | `setOverrides`, set analysis, legacy value | receives set model | conflicting authority/provenance |
| Genre/mood | approved genre and normalised tags | genre/subgenre and free-text moods | scoring input | vocabulary/authority conflict |
| Danceability | manual DJ rating 1–10 | audio characteristic 0–1 | scoring input | different semantics; keep distinct |
| Candidate pools | Smart Crates, event dynamic/snapshot pools, eligibility | library-wide profiles and explicit tracks | playlist/queue | stage-to-set contract missing |
| BPM/harmonic scoring | Live imports Set relations; query uses Auto DJ key compatibility | detailed relation/set scorer | transition planner | share primitives, not orchestration |
| Energy journey | stage target/range | set arc/scoring | execution only | needs immutable handoff |
| Prepared transitions | none | pair-scoped plans | validates, executes or falls back | sound boundary exists |
| Played/requests/feedback | session-local | no authority | deck observations | durable history is Phase 8 |
| Set lighting | no ownership | builds plan | lighting generates/executes | consume resolved facts; never auto-arm |

## 4. Source and dependency map

Track identity and analysis:

- `src/core/engine/types.ts` — `TrackInfo` and `ref` boundary.
- `src/preparation/types.ts` — `contentTrackId()` and preparation types.
- `src/preparation/PreparationStore.ts` — `identify()`, `decorate()` and Set Studio `effectiveEnergy()` precedence.
- `src/analysis/AnalysisService.ts` — cached/background `analyseTracks()`.
- `src/setstudio/LibraryIntelligence.ts` — requests missing preparation through the existing analysis service; no independent decode.

Library, Event and Live:

- `src/library/TrackIntelligenceStore.ts` — approved metadata, tags and per-field provenance.
- `src/library/query/context.ts`, `fields.ts`, `evaluate.ts` — shared advanced-search/Smart-Crate evaluator; `energyEstimated` reads decorated `TrackInfo.energy`.
- `src/library/events/pools.ts` — dynamic/snapshot pools and Library-first `effectiveEnergy()`.
- `src/library/events/eligibility.ts` — clean/family/stage eligibility shared with Live actions.
- `src/library/events/journey.ts`, `EventStore.ts` — stage journey plus `playlistId`/`setProjectId`.
- `src/library/live/ranking.ts`, `recommend.ts`, `related.ts`, `reference.ts` — advisory ranking, explanations and reference-deck selection.
- `src/library/live/session.ts`, `played.ts` — session identity and meaningful-audibility tracking.

Set Studio, Auto DJ and lighting:

- `src/setstudio/SetStudioService.ts::build()` — profiles use preparation and `TrackInfo`, proving the missing Library-intelligence dependency.
- `src/setstudio/scoring.ts` — shared `bpmRelation()` and `harmonic()`.
- `src/setstudio/autofill.ts`, `BlendGroups.ts` — reuse set scoring/resequencing.
- `src/setstudio/autocue.ts`, `AutoCueService.ts` — cue proposals/acceptance.
- `src/setstudio/transitionModel.ts` — transition shape, `frameAt()` and `checkPlayable()`.
- `src/setstudio/TransitionLabService.ts` — preview uses the Auto DJ transition model.
- `src/autodj/AutoDJ.ts`, `transition.ts`, `autoEq.ts` — validation, fallback and execution.
- `src/lighting/integration/setLighting.ts` — set profile to lighting plan.
- `src/ui/library/EventTracks.tsx` — current stage handoffs.
- `src/library/preparationQueue.ts` — safe staging and lock contract.

## 5. Ownership and conflict policy

| Field/decision | Canonical owner | Fallback | Policy |
|---|---|---|---|
| File metadata/path/ref | Library record | tag reader/import | never rewritten by integration |
| BPM/key/grid/phrases/waveform | Preparation analysis | imported metadata | retain version/confidence |
| Manual DJ energy/genre/content/ratings/tags | `TrackIntelligenceStore` | analysis if manual absent | approved manual wins; preserve provenance |
| Set/stage intent | set project or stage snapshot | resolved intelligence | affects planning only; never rewrites library |
| Cue points | Preparation/Auto Cue | phrase suggestion | accepted cue durable; suggestion distinguishable |
| Pair transition | Set project/Transition Lab | Auto DJ fallback | use only after facts validate |
| Event eligibility | shared Event eligibility | none | mandatory restrictions always win/recheck |
| Live ranking | Live Browser | resolved facts + session | advisory only |
| Playback | Auto DJ/manual deck | prepared transition | execution validates and safely falls back |
| Lighting execution | Lighting subsystem | inert set plan | explicit arm/start required |

Resolver precedence: operation-local event/set intent; approved Library value; flagged legacy Set override; current audio analysis; imported metadata; unknown. Do not merge the danceability meanings: expose `djDanceability10` and `audioDanceability01`.

## 6. Unified Track Intelligence contract

Add a pure read-only resolver before changing persistence:

```ts
type IntelligenceOrigin = "event-intent" | "set-intent" | "user-approved"
  | "legacy-set-override" | "audio-analysis" | "imported" | "unknown";
interface ResolvedValue<T> {
  value: T | null; origin: IntelligenceOrigin; confidence?: number;
  conflict?: { value: T; origin: IntelligenceOrigin };
}
interface ResolvedTrackIntelligence {
  ref: string; contentId?: string;
  energy10: ResolvedValue<number>; bpm: ResolvedValue<number>;
  key: ResolvedValue<string>; genre: ResolvedValue<string>;
  moods: ResolvedValue<string[]>;
  djDanceability10: ResolvedValue<number>;
  audioDanceability01: ResolvedValue<number>;
}
```

Recognition rules:

| Situation | Result |
|---|---|
| Set override, no Library manual value | expose as legacy; offer review/adoption, never silently copy |
| Library manual value differs from Set override | Library is canonical cross-module; show Set conflict |
| Reanalysis changes a value | update only analysis-origin data; never approved manual data |
| File moves, content unchanged | relocation resolves `ref`; preparation stays reusable by hash |
| Track missing | preserve memberships/plans; mark unavailable at validation |

## 7. Recommendation systems

| System | Question | Context | Output |
|---|---|---|---|
| Set Builder/Auto Fill | best ordered planned set? | candidates, locks, set profile | durable order |
| Blend Groups | compatible clusters/sequences? | selected/library candidates | durable group/order |
| Next Move | planned successor at this position? | set order/profile | advisory set edit |
| Live quick actions | useful now? | event/stage, deck, session, played/requests | transient ranking/explanation |
| Auto DJ | what/how can play safely? | queue, decks, timing, prepared pair | execution decision |

Share resolved facts, BPM/harmonic relations, energy delta, eligibility and explanation fragments. Keep weights, scope, session state and side effects separate. A universal recommendation engine would erase meaningful policy differences.

## 8. Candidate pools and rule hierarchy

At event-to-set handoff, Event resolves dynamic Smart Crates, snapshots and manual lists, applies restrictions, and creates an immutable snapshot containing event/stage IDs, time, source revisions, eligible refs/results, duration and energy target. Set Studio may rank/order/exclude members but must not reinterpret family/clean rules. Recheck eligibility before playlist save, preparation staging and Auto DJ start.

Rule order:

1. Availability/playable-file validation.
2. Mandatory do-not-play, family and clean rules.
3. Explicit user exclusions.
4. Locks/must-play/selections, only while eligible.
5. Pool membership/scope.
6. Duration and energy-journey constraints.
7. Musical compatibility/preferences.
8. Diversity/tie-breaking.

Overrides may change preference/selection, never levels 1–2.

## 9. Event-to-Set Studio assessment

`EventTracks.tsx` currently selects eligible refs, creates/reuses a stage playlist, opens the Set Studio area, and associates one existing `setProjectId`. It does not import/open that playlist, transfer duration/energy/pools/restrictions, retain a pool revision, or revalidate the edited set.

First workflow: **Build stage in AI Set Studio** creates a candidate snapshot and playlist without playback; creates/opens one stage-linked project with event/stage IDs, duration, energy and revision; keeps edits explicit; reports stale/ineligible/missing tracks at save/stage; then offers only the validated ordered playlist to Auto DJ. Start with one stage ↔ one project and defer dynamic membership/multiple projects.

## 10. Auto DJ assessment

The boundary is already strong. Auto DJ consumes a playlist/start position, prepared transitions are set/pair scoped and checked by `checkPlayable()`, Transition Lab and execution share `frameAt()`, invalid plans safely fall back, and queue/pause/skip/manual-intervention state remains in Auto DJ. Preparation Queue cannot silently alter a running queue.

Phase 6.5C implements a named Prepared Stage Set mode, structured validation and origin/revision identities. Set Studio does not gain direct deck control; event activation still never starts playback.

## 11. Background work, performance and history

Analysis, Assistant jobs, Smart Crates and live ranking have different workloads; a generic job framework is not justified. Share only progress/cancellation conventions, playback-aware deferral and batched persistence guidance. Reuse current-version preparation, batch intelligence writes/invalidation, recompute by dependency revision, keep live actions bounded/read-only, and defer heavy background work during audible playback unless requested.

Existing performance figures in the maintained architecture document are reported prior measurements, not re-measured here. Reproduce the outstanding 100k timing failure in a controlled run before calling it regression or contention. Measure a persistent worker index before adding one; cloning 100k records may cost as much as the query.

Live already records stable session/event/stage identity, ref/deck/start, audible/playing time, confidence, mode, feedback and request activity. Phase 8 durable history needs an additive database schema plus retention/privacy decisions; it should not use `localStorage` or block Phase 6.5.

## 12. UI, lighting and hardware boundaries

- Music Library/Event Sets: intelligence editing, restrictions, pool readiness and **Build in Set Studio**.
- AI Set Studio: source/event banner, conflict badges, coverage, ordering and transitions.
- Live Browser: session/reference controls and advisory actions only.
- Perform/Auto DJ: validation summary and explicit playback controls.

Lighting may use resolved energy/phrase/transition plans to generate an inert plan. It must not arm fixtures, alter routing or start a show. Controller mapping stays in Phase 9; Phase 6.5 adds no hardware mapping.

## 13. Migration and technical debt

Migration sequence: add resolver/diagnostics without persistence changes; inventory legacy overrides; show equal/unique/conflicting values; offer explicit adoption into `TrackIntelligenceStore`; dual-read while all new manual DJ metadata writes canonically; remove fallback only after copied-library round-trip tests and a rollback path. No destructive/bulk automatic migration is approved.

| ID | Debt | Phase |
|---|---|---|
| TD-65-01 | split manual energy/genre/mood authority | 6.5B |
| TD-65-02 | decorated override can be labelled audio-estimated | 6.5B |
| TD-65-03 | incompatible danceability scales/meanings | 6.5B |
| TD-65-04 | event-to-set snapshot/revision/duration contract absent | 6.5B |
| TD-65-05 | no shared event revalidation report at save/start | 6.5C |
| TD-65-06 | harmonic query/scorer detail differs | 6.5B; share primitive only |
| TD-65-07 | no common playback-aware background policy | 6.5C |
| TD-65-08 | large-library worker strategy unresolved | measure before Phase 7 |
| TD-65-09 | Live history session-local | Phase 8 |
| TD-65-10 | relocation identity remains future work | library roadmap |
| TD-65-11 | controlled event and lighting performance timing reruns | before 6.5C release gate |
| TD-65-12 | persistent worker strategy and extreme-library responsiveness | 6.5C investigation |
| TD-65-13 | background suggestion persistence durability | assistant follow-up |
| TD-65-14 | historical populated-library migration verification | release gate |
| TD-65-15 | headphone preview and native M3U8 dialog verification | real-device/app verification |
| TD-65-16 | Smart Crate Assistant walkthrough and adaptive-layout verification | UI verification |
| TD-65-17 | track-browser scrolling measurements | performance follow-up |
| TD-65-18 | missing Learn lessons | documentation/training backlog |

## 14. Revised roadmap and work packages

- **6.5A (complete):** dependency tracing, crossover/ownership matrices, boundary assessment, debt and approvals.
- **6.5B (implemented):** resolved intelligence/provenance, corrected energy labelling, event-stage snapshots, one-stage/one-set planning link and legacy inventory/adoption.
- **6.5C (implemented in 0.1.58):** detailed revalidation and snapshot comparison, prepared-stage-set validation, immutable Auto DJ execution, playback-aware background policy and controlled scale measurements.
- **Phase 7A (complete):** acceptance, source-level discovery, architecture, UX and decision register. Phase 7B–7F remain proposals and require approval; see [`PHASE_7_DISCOVERY.md`](./PHASE_7_DISCOVERY.md).

| Package | Deliverable | Acceptance evidence |
|---|---|---|
| WP1 | resolver/conflict diagnostics | precedence/provenance tests; no storage change |
| WP2 | immutable candidate handoff | event-mutation/stale-snapshot tests |
| WP3 | one stage-linked project UX | real-app walkthrough; no playback effects |
| WP4 | save/stage/start revalidation | restrictions regression tests |
| WP5 | reviewable legacy adoption | copied-library round trip/rollback fixture |
| WP6 | controlled 10k/100k measurement | repeatable thresholds/contention notes |

## 15. Decisions requiring approval

Recommended decisions:

1. Make `TrackIntelligenceStore` canonical for all new manual DJ intelligence.
2. Preserve/flag legacy Set overrides until explicit review; never silently migrate conflicts.
3. Implement one event stage linked to one Set Studio project first.
4. Snapshot dynamic pools at handoff and revalidate at consequential actions.
5. Add prepared-stage-set Auto DJ mode before broader autonomous execution.
6. Defer dynamic Blend sources, controller mapping, durable analytics and automatic lighting execution.

Primary risks are silent precedence changes, stale eligibility, `ref`/content-hash drift, performance conclusions from unrepeatable measurements, and UI implying work occurred when only a reference was created. Provenance, immutable snapshots, explicit actions and staged gates address them.
