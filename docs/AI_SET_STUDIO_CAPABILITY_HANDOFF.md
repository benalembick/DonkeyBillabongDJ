# AI Set Studio capability handoff

Use this summary when briefing another agent. It describes functionality available now in 0.1.59, including the Phase 7B planning foundation.

## Available now

- Analyse the local library in resumable background jobs and derive energy, danceability, brightness, bass, percussiveness, structure and rule-based mood. User values remain separate and take precedence.
- Create sets by duration, energy range, templates, anchors or flexible groups. Edit an Energy Arc Map and ordered slot timeline with locks, notes, undo/redo and autosave.
- Get explainable, confidence-aware recommendations based on neighbours, BPM, key, target energy, genre/mood, structure and duration. Unknown data reduces evidence instead of becoming a false zero.
- Use Next Move steering and hard rules, or preview/apply whole-sequence Auto Fill while preserving anchors and avoiding duplicate audio.
- Import a playlist/saved set into a working copy, inspect its real curve and weak transitions, and preview replacements/resequencing before explicitly updating the source.
- Generate reviewable Auto Cue suggestions and mix regions; nothing reaches a hot-cue pad until accepted.
- Prepare exact pair transitions in Transition Lab: mix points, length, tempo/phrase behaviour, key lock, crossfader, cut-only EQ and Echo Out. Auto DJ validates them and uses its existing safe fallback when necessary.
- Create reusable Blend Groups and journeys with membership constraints, anchors, ordering and bridge suggestions.
- Link one Set Studio project to an Event stage. It receives a versioned immutable candidate snapshot, duration/energy targets and current eligibility. Snapshot changes are compared and require Retain or Refresh.
- Validate and explicitly start a Prepared Stage Set. The running order and prepared transition identities are frozen; queue edits are locked; current restrictions/files are rechecked at load boundaries; manual intervention is supported and visible.
- Generate editable set-lighting preparation through the existing lighting safety path. It never arms output.
- Save/version/duplicate/search sets; create a playlist; use normal Auto DJ for standalone sets; load/queue/audition tracks; export M3U8 or the full DonkeyBillabong set document.
- Plan a complete event in **Event Sets → Event Plan**: ordered timeline, explicit stage offsets, gaps/overlaps, fixed/flexible timing, total-versus-target duration, event-wide energy control points and inherited/override stage objectives.
- Tighten event restrictions per stage with extra artist/genre exclusions and required BPM/key metadata. A stage cannot loosen an event rule.
- Inspect cross-stage allocations from selections, locks and linked Set Studio projects; filter by stage, preparation status, energy or title/artist/genre; identify missing, ineligible, stale and duplicate use; record an explicit reasoned repeat exception.
- Review all stage candidate coverage, prepared duration and Set Studio validation in one dashboard, with direct links back to the stage or project.
- Generate a versioned validated Event Execution Plan draft and explicitly confirm it after resolving blockers and acknowledging warnings. It freezes compact prepared orders, source revisions, schedule, constraints and effective energy. Confirmed history is immutable; later source edits show as stale and require a new version.
- Use the compact planning index for large libraries: worker-backed build/deltas, bounded filters, cancellation, superseded-result rejection and a mirrored local recovery path.
- Start from 20 reference templates, including Family Christmas Disco, Networking Event and Community Event. Templates create planning shape only; they create or approve no tracks.

## Boundaries agents must preserve

- Event activation, snapshot generation, validation and confirmation do not start audio.
- `AutoDJ` is the only automated playback executor. Do not add a parallel queue/deck path.
- Event, Set Studio, Live, lighting and controller stores have separate ownership.
- Recommendations are deterministic planning aids, not guarantees or crowd-response predictions.
- A Prepared Stage Set is immutable, not adaptive. The Phase 7B full-event document is a planning artefact only: it is not connected to Auto DJ and cannot start or advance stages.
- Cross-stage transition preparation, explainable allocation optimisation, automatic event execution, restartable event sessions and adaptive future changes remain later Phase 7 packages.
- Durable performance analytics, new controller modes and automatic physical lighting execution are not currently available.

## Sources of truth

- User Help: `src/ui/help/AiSetStudioHelpArticle.tsx`, `EventSetsHelpArticle.tsx`, `AutoDjHelpArticle.tsx`, `LiveBrowserHelpArticle.tsx`.
- Architecture: `docs/architecture/AI_SET_STUDIO.md`, `PHASE_6_5_ARCHITECTURE_DISCOVERY.md`, `PREPARED_SET_VALIDATION.md`.
- Phase 7: `docs/architecture/PHASE_7_DISCOVERY.md`, `PHASE_7_ARCHITECTURE.md`, `PHASE_7B_IMPLEMENTATION.md` and `docs/roadmaps/phase-7-event-aware-performance.md`.

