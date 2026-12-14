# Event Sets and Energy Journeys

Music Library → **Event Sets**. An Event Set plans one performance; it never plays, loads or queues anything for playback, and never changes Auto DJ, recording or lighting.

- **My Events** — create (blank, template or "describe it"), search, filter by status/type, favourite, duplicate, archive/restore, delete (tracks, crates and playlists are always kept).
- **Overview** — general, audience and musical requirements. Everything is optional.
- **Energy Journey** — drag boundaries and target dots or use the numeric table; add recovery, peak and announcement stages; reorder by drag; fit to target; reset to template.
- **Event Tracks** — per-stage and event-wide pools (crate / Smart Crate / saved search / playlist; dynamic or snapshot), candidates with eligibility and "Why?", lock / select / exclude, copy or move between stages, must-play and do-not-play, and the shared library browser scoped to the stage.
- **Requests** — record, match to the library, set status and stage.
- **Readiness** — transparent status (Ready / Needs Attention / Incomplete / Blocked), per-stage coverage, actionable items and offline suggestions.
- **Event Settings** — mandatory restrictions, preparation coverage (default 2.5×), status and lifecycle.

Mandatory restrictions (family-approved, verified clean, explicit, excluded artists/genres, do-not-play, unavailable files) decide eligibility and cannot be bypassed by Smart Crate overrides, must-play, locks or selection. Preferences only rank.

Hand-offs: stage in the Preparation Queue (eligible tracks only, refused while Auto DJ runs from it), save a stage as a playlist or crate, or choose **Build Stage in AI Set Studio**.

Building a stage creates or reopens its one linked Set Studio project. The project receives the planned duration, energy range/target and an immutable snapshot of the currently resolved candidate pools and eligibility results. The Set Builder banner shows the event/stage, snapshot version, candidate count, freshness and current conflicts. Source or restriction changes are compared before an explicit refresh; refreshing appends a snapshot version and never silently replaces the prepared sequence or transitions. Unlinking keeps the saved project.

Event-linked recommendations, Next Move and Auto Fill use eligible snapshot candidates. Drafts may retain locked conflicts, but playlist handoff re-checks current mandatory restrictions. Direct Auto DJ start is disabled for event-linked projects until the validated Phase 6.5C start workflow exists. Event activation and project creation never start playback.

Known limits: durable performance history remains Phase 8; the validated prepared-stage-set Auto DJ start remains Phase 6.5C; a custom restriction rule is supported by the engine but has no editor yet; no Learn lesson yet.
