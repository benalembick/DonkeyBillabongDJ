# Event Sets and Energy Journeys

Music Library → **Event Sets**. An Event Set plans one performance; it never plays, loads or queues anything for playback, and never changes Auto DJ, recording or lighting.

- **My Events** — create (blank, template or "describe it"), search, filter by status/type, favourite, duplicate, archive/restore, delete (tracks, crates and playlists are always kept).
- **Overview** — general, audience and musical requirements. Everything is optional.
- **Energy Journey** — drag boundaries and target dots or use the numeric table; add recovery, peak and announcement stages; reorder by drag; fit to target; reset to template.
- **Event Tracks** — per-stage and event-wide pools (crate / Smart Crate / saved search / playlist; dynamic or snapshot), candidates with eligibility and "Why?", lock / select / exclude, copy or move between stages, must-play and do-not-play, and the shared library browser scoped to the stage.
- **Requests** — record, match to the library, set status and stage.
- **Readiness** — transparent status (Ready / Needs Attention / Incomplete / Blocked), per-stage coverage, actionable items and offline suggestions.
- **Event Settings** — mandatory restrictions, preparation coverage (default 2.5×), status and lifecycle.
- **Event Plan** — full-event timeline, event-wide energy inheritance, cross-stage allocation/readiness and versioned immutable planning documents.

Mandatory restrictions (family-approved, verified clean, explicit, excluded artists/genres, do-not-play, unavailable files) decide eligibility and cannot be bypassed by Smart Crate overrides, must-play, locks or selection. Preferences only rank.

Hand-offs: stage in the Preparation Queue (eligible tracks only, refused while Auto DJ runs from it), save a stage as a playlist or crate, or choose **Build Stage in AI Set Studio**.

Building a stage creates or reopens its one linked Set Studio project. The project receives the planned duration, energy range/target and an immutable snapshot of the currently resolved candidate pools and eligibility results. The Set Builder banner shows the event/stage, snapshot version, candidate count, freshness and current conflicts. Source or restriction changes are compared before an explicit refresh; refreshing appends a snapshot version and never silently replaces the prepared sequence or transitions. Unlinking keeps the saved project.

Event-linked recommendations, Next Move and Auto Fill use eligible snapshot candidates. Drafts may retain locked conflicts, but playlist handoff re-checks current mandatory restrictions. **Start Prepared Stage Set…** provides explicit current-state validation, warning acknowledgement, final revalidation and an immutable locked Auto DJ run. Event activation, project creation and validation never start playback.

## Full-event planning

The **Event Plan** tab combines every stage without taking ownership away from Event Sets or Set Studio:

- schedule stages sequentially or give them explicit start offsets; see starts, ends, gaps, overlaps, fixed/flexible intent and total-versus-target duration;
- edit a multi-point event energy curve; each music stage either inherits its effective objective or keeps an explicit override;
- apply stage exclusions and BPM/key requirements that can tighten, but never loosen, event-wide restrictions;
- inspect selected, locked and linked-project tracks across stages, with filters for stage, status, energy and title/artist/genre;
- see unapproved duplicates, explicit intentional-repeat exceptions, missing/ineligible tracks, stale snapshots, must-play allocation and prepared duration/readiness;
- open the affected stage or Set Studio project directly.

**Generate validated draft** aggregates current prepared stage projects into a compact, versioned Event Execution Plan. Required missing/blocked stages and unapproved cross-stage repeats are blockers. Reviewable schedule, duration, must-play and project warnings remain visible and must be acknowledged. Confirmation freezes event/project/snapshot revisions, constraints, schedule, effective energy and each compact Prepared Stage Set order. Confirmed history is immutable: later source edits mark a plan stale and require a new version.

This document is not a playback command. Phase 7B never starts or connects full-event playback, advances stages, prepares cross-stage transitions, arms lighting or changes controller output. Start each Prepared Stage Set through the existing explicit Set Studio validation flow.

Known limits: full-event execution coordination and cross-stage optimisation remain later Phase 7 packages; durable performance history remains Phase 8; a custom restriction rule is supported by the engine but has no editor yet; no Learn lesson yet.
