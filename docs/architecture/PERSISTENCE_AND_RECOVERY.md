# Phase 6.5C Persistence and Recovery

Prepared execution stores compact immutable references and revision identities in Auto DJ state; the project, event snapshot and transitions remain in their existing stores. Queue state is retained for ordinary stop/restart recovery. Missing event/stage context, invalid sources, unavailable files and current restriction failures fail closed.

Legacy Intelligence Review decisions are persisted as Set Studio documents. Keep/adopt/defer decisions include fingerprints of both canonical and legacy values; when either side changes, the decision becomes stale and reopens for review. Safe bulk adoption is one Track Intelligence transaction and one undo unit. Persistence failure rolls the in-memory canonical values back; original legacy records are never removed.

AI Assistant suggestion write-behind exposes `saved`, `pending`, `saving`, `retrying` and `failed` states. A document leaves the queue only after a successful save. Failure keeps the newest document queued, shows the error, and supports explicit retry; shutdown flush stops on a known failure rather than spinning or silently discarding work.

All changes are additive. Existing documents remain readable, no audio file is modified, and no destructive migration is required.

# Phase 7B event-plan persistence

Event documents migrate additively to schema 2 with planning revision, event energy control points, stage timing/energy modes, tightening stage restrictions, repeat exceptions and the last preparation-impact record. Historical stages default to an explicit energy override so migration preserves their prior objective; newly templated stages inherit the event curve.

Draft and confirmed Event Execution Plans use `setstudio_docs` kind `eventplan`. Each version records the event planning revision, schedule, effective energy, frozen constraints, linked project/snapshot revisions and compact Prepared Stage Set execution data. Confirmation creates a deeply frozen document; there is no confirmed-plan update or delete operation in the service. Later source changes create a new version and leave confirmed history intact.

The desktop document-kind whitelist is additive. A local document fallback remains available when a still-running older Electron main process does not yet recognise `eventplan`; a restart returns writes to SQLite. Corrupt or unsupported event-plan documents are rejected independently and do not prevent other data loading.

The planning index is derived, compact and rebuildable, not authoritative persistence. A renderer worker receives compact projections and deltas. A mirrored local index permits recovery if the worker fails. Playback data, audio files and existing Set Studio documents are not migrated or rewritten.
