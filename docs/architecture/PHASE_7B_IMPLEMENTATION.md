# Phase 7B implementation — event-wide planning foundation

Status: implemented in 0.1.59

## Delivered capability

- Event schema 2 adds a planning revision, event-wide energy control points, inherited/override stage objectives, explicit start offsets, fixed/flexible timing intent, tightening stage constraints, repeat exceptions and preparation-impact records.
- The integrated Event Plan workspace shows the full timeline, gaps/overlaps, target-duration comparison, energy curve, effective/estimated stage energy, cross-stage allocations and per-stage preparation/readiness.
- Allocation remains observational. It reads existing stage selections and linked Set Studio orders, identifies missing/ineligible/stale/duplicate use, and records explicit repeat exceptions; it never redistributes or resequences tracks.
- `EventPlanService` generates validated, versioned drafts and explicitly confirms immutable Event Execution Plans. A plan freezes compact stage orders plus event, project, snapshot, constraint, schedule and energy identities. Blockers prevent confirmation and warnings require review in the UI.
- The compact planning index contains only fields needed for planning. It supports worker build, incremental update, bounded query, abort/supersession, revision tagging and local mirrored recovery.
- Templates now include family Christmas, networking and community reference plans alongside the existing event types.

## Ownership and safety

`EventService` still owns mutable event intent. `SetStudioService` still owns stage order and prepared transitions. Track Intelligence and its resolver remain canonical for DJ metadata. Confirmed Event Execution Plans are frozen evidence, not a competing editable source.

There is no Event Run Coordinator in 7B. Generating or confirming a plan does not call Auto DJ, decks, audio, recording, controllers or lighting. Cross-stage transitions are explicitly represented as a safe-stop/manual-handoff boundary. Automatic advancement and adaptive changes remain disabled.

## Invalidation

Planning-sensitive edits increment `planningRevision` and record affected stage IDs/reasons. Descriptive edits do not invalidate preparation. Confirmed plans compare their stored revision with the current event and display stale/protected status; they are never rewritten.

## Performance

The renderer builds a compact projection after library/intelligence/preparation changes and sends only changed/removed rows after the first build. Updates are debounced more conservatively while audio is playing. The authoritative library and intelligence stores are not duplicated in the plan documents.

See `tests/perf/phase7b.perf.test.ts` and `docs/testing/PHASE_7B_ACCEPTANCE.md` for the measured development-machine baseline and verification scope.
