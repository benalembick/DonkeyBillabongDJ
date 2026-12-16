# Intelligent Music Library and Event Crate Manager

Status: Phases 1–6, 6.5B and 6.5C implemented; later work requires separate approval
Last updated: 2026-12-15

Phase 6.5 crossover discovery and proposed integration contracts are maintained in [`PHASE_6_5_ARCHITECTURE_DISCOVERY.md`](./PHASE_6_5_ARCHITECTURE_DISCOVERY.md). It records source-level findings, ownership conflicts, migration constraints and approval gates; it does not authorise implementation.

## 1. Scope and principles

The goal is to organise a track once, prepare an event quickly, and find the right track within seconds. The design is local-first and non-destructive. `TrackInfo.ref` and the `tracks.ref` SQLite key remain the authoritative track identity. Collections store references to that identity; they never create track copies or operate on audio files.

The system serves assisted and expert workflows. Automation proposes or filters; users retain manual editing, deck loading, ordering, overrides and final control. Features that are not connected and usable are not exposed as completed.

## 2. Current-state assessment

### Reused architecture

- `electron/library/db.ts` is the single local SQLite database, using Node's built-in `node:sqlite`, WAL mode and additive startup migrations.
- `LibraryStore` owns authoritative renderer-side track records. Local files remain referenced in place.
- `PlaylistStore` owns persistent ordered playlists and serialises writes to SQLite/localStorage.
- `TrackMenu`, library selection and `application/x-dbdj-track-refs` already provide shared multi-track actions and drag payloads.
- The existing Auto DJ queue is ordered, editable and persisted across restarts; Phase 1 treats it as the preparation queue instead of adding a competing queue.
- `PreparationStore` and `AnalysisService` retain BPM, key, grids, cues, waveform and analysis data independently of collection membership.
- AI Set Studio, Transition Lab and Auto DJ already consume the library and playlists by `ref`.
- `DJEngine.loadTrack` is the sole deck-loading route used by library, playlist and crate views.
- Settings use localStorage for UI preferences. Help and About have central catalogues.
- Vitest covers stores, playback, Auto DJ, set preparation and integrations; Electron smoke tests use a throwaway profile.

### Gaps found before Phase 1

- No general hierarchical collection model or virtual crate persistence.
- Playlist was the only user-created library grouping, forcing order semantics onto discovery collections.
- No shared collection-membership inspection or Add to Crate action.
- No cycle-safe nested folders, collection favourites/pins, or crate metadata.
- No collection indexes or uniqueness rule for unordered membership.
- Help/About did not distinguish crates from playlists.
- Smart rules, expanded metadata, events, live context and performance learning do not yet have authoritative schemas.

## 3. Target architecture

```text
SQLite tracks / LibraryStore (authoritative ref)
        |
        +-- PreparationStore + AnalysisService
        +-- CollectionStore -- folders -- manual crates
        +-- PlaylistStore ---- ordered playlists
        +-- Track Intelligence (Phase 2)
                    |
                    +-- Smart Rule Evaluator (Phase 3)
                    +-- Suggestion/AI layer (Phase 4, non-authoritative)
                    +-- Event Planner (Phase 5)
                              |
                              +-- Live Performance Context (Phase 6)
                              +-- Set Studio / Auto DJ adapters (Phase 7)
                              +-- Performance history (Phase 8)
                              +-- controller/lighting adapters (Phase 9)
```

Collection management is separated from audio playback. AI suggestions are separated from approved metadata. Event planning is separated from live execution. Existing engines are adapted, not replaced.

## 4. Phase 1 data model

### Existing records retained

- `tracks(ref PK, …)`: authoritative library record.
- `playlists` and `playlist_tracks`: ordered playlists; unchanged.
- preparation, waveform, set, transition and mapping tables: unchanged.

### Additive records

`collections`

| Field | Meaning |
|---|---|
| `id` | Stable `fld_*` or `crt_*` identifier |
| `kind` | `folder` or `crate`, enforced by CHECK |
| `parent_id` | Nullable self-reference with cascade delete |
| `position` | Manual sibling order |
| `name`, `description` | User metadata |
| `color`, `icon` | Optional presentation metadata |
| `pinned`, `favorite` | Independent boolean flags |
| timestamps | Creation/update ordering and future recent-use ranking |

`collection_tracks`

| Field | Meaning |
|---|---|
| `collection_id` | Collection FK with cascade delete |
| `ref` | Existing track reference; intentionally not a hard FK so missing/relocated-file membership remains diagnosable |
| `position` | Optional manual crate order |

`PRIMARY KEY(collection_id, ref)` prevents duplicate membership. `UNIQUE(collection_id, position)` protects manual order. Indexes cover hierarchy traversal and reverse membership lookup.

Deleting a folder cascades only to virtual descendants and memberships. Deleting a crate never invokes library removal or filesystem APIs. Removing a track membership is a `collection_tracks` change only.

## 5. Migration and compatibility

Migration is additive and idempotent in `migrate()`. It creates the two tables and indexes without changing existing tracks or playlist rows. Foreign keys are enabled before migration. No default crates are inserted, avoiding unsolicited empty organisation.

Desktop persists in the existing `library.sqlite`; browser preview uses versioned localStorage. Older preloads fall back to localStorage instead of failing startup. Existing playlist IDs, ordering and repeats are unchanged. Analysis, cues, waveforms, stems, saved sets, mappings, settings and lighting documents are not migrated.

Before release, migration should be exercised against copied empty, current and older populated databases. Never use the live library for destructive verification. Backup/restore remains a file-level copy of SQLite plus WAL/SHM while closed; a future maintenance screen should checkpoint before export.

## 6. Phase 1 components and responsibilities

- `CollectionStore`: hierarchy validation, stable state, serialised persistence, uniqueness, ordering, reverse membership and safe subtree deletion.
- `CollectionPersistence`: platform-neutral load/save/remove contract.
- SQLite collection functions: validation and atomic metadata+membership replacement.
- `CollectionNav`: compact searchable hierarchy, collapsed-state persistence, counts and drag targets.
- `CrateView`: crate search, loading, preparation, membership removal and conversion.
- `CollectionActions`: shared Add to Crate, Create from Selection and membership inspection.
- Existing `PlaylistStore`: remains authoritative for playlists; crate conversion creates a normal playlist.
- Existing Auto DJ queue: preparation queue implementation for Phase 1.

Folder-cycle validation exists in the store and parent-kind validation exists in SQLite. The store defaults drag/copy membership to add; removal requires an explicit action.

## 7. UI and navigation

The existing compact library sidebar gains **Crates & Folders**, collection search, create buttons, nested disclosure and counts. Last-opened crate and collapsed folders are remembered. Track menus share Add to Crate and membership actions. Crate empty states state the non-destructive behaviour.

Phase 1 intentionally uses existing table, toolbar, context-menu and button styling. Secondary metadata belongs in popovers/details. Later phases add configurable columns and compact chips rather than permanently widening the performance workspace.

Keyboard tree semantics and explicit copy/move/folder controls provide accessible alternatives to drag-and-drop. Crates export ordered UTF-8 M3U8 playlists and preparation actions stage to a separate playlist while Auto DJ is live.

## Phase 2 implementation

Track intelligence extends the same SQLite database through `track_intelligence`, `tags` and `track_tags`. Subjective values are nullable integers from 1–10; null means unknown and is distinct from low. Scalar values retain source, timestamp, confidence and verification provenance. Stable tag IDs and normalised names prevent duplicates while allowing rename and merge without rewriting track identity.

`TrackIntelligenceStore` is the renderer authority and uses the platform persistence port: SQLite on desktop and a versioned localStorage fallback in the browser. It serialises writes, supports add/remove/replace bulk tag semantics, and never writes embedded audio tags. The existing embedded-tag editor remains a distinct user action.

Analysis estimates remain in `PreparationStore`/`TrackInfo`. The UI labels estimated energy and user energy separately; user energy wins for display, filter and sort but does not replace analysis evidence. Reanalysis therefore cannot overwrite a manual value. Review views are ordinary indexed metadata queries, not Phase 3 smart crates.

The editor supports energy, danceability, familiarity, sing-along, genre, release year, track version, colour, content status, family suitability, review state, notes and category tags. Bulk edits leave blank fields unchanged and require confirmation before replacing all tags. Tag deletion removes relationships only and never changes audio files.

## Phase 2.5 — Music Library UI and adaptive layout

A single `LibraryPanel` hosts `MusicBrowser` (section tabs, contextual sidebar, `TrackBrowser`, `PreparationQueue`) and is shared by the embedded DJ Deck library and the Music Library module; only the surrounding layout differs, so data and state are shared by construction. View mode (`perform|browse|prepare`) is persisted in `layout.ts`; the module always shows Prepare without overwriting the saved choice. The deck stage stays mounted (hidden by CSS) so playback, deck state and DOM are preserved; `CompactDecks` is a read-only status strip.

Layout prefs (sidebar/queue width and collapse, section, last crate/playlist, recents) persist under `dbdj.library.ui.v2`; columns under `dbdj.library.columns.v2` (v1 migrated). Pure logic lives in `collectionFilters.ts`, `preparationQueue.ts`, `libraryPrefs.ts` and `columns.ts`.

The Preparation Queue is an ordinary playlist; edits lock while Auto DJ runs from it and deck-load buttons are disabled while Auto DJ is active. No schema change.

Integration points (not built): Smart Crates (new sidebar group and `LocalCollection` source), saved filters (`LibraryFilters` is serialisable), AI assistant (toolbar scope/filters), event stages (queue panel header), played-track indicators (row renderer), floating library window (`MusicBrowser` is self-contained).

## Phase 3 implementation — Smart Crates and advanced search (0.1.49)

### Reused, not replaced
Smart Crates are ordinary `collections` rows (`kind = 'crate'`) with one additive nullable column, `smart_json`. Folders, parents, colours, icons, favourites, pins, drag-to-folder, duplicate, the tree, M3U8 export, crate→playlist and Preparation staging are therefore the existing code paths. A manual crate has `smart = null`; `addTracks/removeTracks/reorderTrack` refuse smart crates. Saved searches are the same record with `placement: "search"`: hidden from the tree, listed under **☆ Searches**, and promoted to a Smart Crate by flipping `placement` (no copy, no second store).

### Shared query engine (`src/library/query/`)
| File | Role |
|---|---|
| `model.ts` | Versioned `Query` (`version: 1`): `Group{operator AND/OR, conditions[], negate?}`, `Condition{field, operator, value, negate?}`, `sort[]` (≤4 levels), `limit`. Limits: depth 5, 60 conditions. |
| `fields.ts` | Field registry (type, label, choices, how each field reads a track). Unsupported fields (`lastPlayed`, `playCount`) are registered so they are *refused with an explanation* rather than silently ignored. |
| `validate.ts` | `validateQuery` / `parseQuery`: unknown field, wrong operator for type, wrong value shape, bad enum choice, unsupported version, depth/size limits, bad sort/limit. Never throws. |
| `evaluate.ts` | `compile` → predicate closures; `filterTracks`, stable multi-level `sortTracks` (unknown always last), `runQuery`, `explainTrack` (same compiled predicate with a trace — explanations are never separate logic). |
| `smart.ts` | `SmartDefinition{query, includes[], excludes[], placement}`; `smartMembers` = rule matches − excludes + includes (exclusion wins), then saved sort/limit; dependency helpers (`referencedTags/Collections`, `rewriteTags`, `danglingIssues`, `wouldCycle`). |
| `context.ts` | `buildContext` builds the evaluation context from plain store snapshots; collection membership is resolved lazily and memoised, with a re-entrancy guard. |
| `search.ts` | Accent/case/punctuation-insensitive multi-term text search with bounded-edit-distance typo tolerance (only for terms with no exact hit), `filtersToQuery`, `describeCondition`. |
| `templates.ts` | 45 editable templates in five groups, built against the user's real tags; missing tags are reported, never guessed. History-dependent templates are withheld. |

**Safety.** The engine never builds SQL or code from user input: values are only ever *compared as data* (a title like `'); DROP TABLE tracks;--` is just text). The SQLite boundary additionally validates that `smart_json` is JSON, size-limited, only on `crate` rows, with no stored members.

**Semantics.** Unknown never satisfies a condition — including `<`, `≠`, `contains not` — except the explicit *is unknown / is empty* operators. `hasNone`/`notMemberOf` are true for tracks with no tags / not in a *existing* collection; a deleted collection matches nothing. Group `NOT` negates the group result. An empty group matches everything. Content status and family suitability default to `unverified` / `unreviewed` (real values), so "not Explicit" includes unverified tracks — shown that way in the editor.

**Effective energy.** `energy` = your rating, else the audio estimate (Phase 2 precedence); `energyManual`, `energyEstimated` and `energySource` expose each source. Unknown stays unknown.

### Persistence and parity
Additive migration: `ALTER TABLE collections ADD COLUMN smart_json TEXT` (idempotent, old rows `NULL`). The browser fallback stores the same JSON in the existing `dbdj.collections.v1` rows. Because evaluation runs in the renderer over the snapshot loaded by *either* adapter, both environments run the identical code; `tests/smartCratesPersistence.test.ts` round-trips a real SQLite file and the fallback and asserts identical members and ordering after a "restart". An unreadable stored rule becomes a crate that matches **nothing** (never everything); its raw text is kept and re-saved untouched until the user repairs the rules.

Indexes: reviewed. Existing indexes already cover `track_intelligence(energy)`, `(genre, year)`, `(review_status)`, `(content_status, family_suitability)`, `track_tags(tag_id, ref)` and `collection_tracks(ref)`. Because rules are evaluated in memory on the loaded snapshot rather than through per-rule SQL, additional indexes would add write cost without read benefit, so none were added. Playback history does not exist yet, so there is nothing to index for it.

### Refresh strategy
Nothing re-queries on playback or engine ticks. The query context rebuilds only when tracks, collections, playlists or intelligence change. Sidebar counts are computed lazily (250 ms debounce, one crate per timer task) into a cache shared by every list that shows them; an open crate evaluates only itself. Relative-date rules re-evaluate on data changes, on **↻ Refresh**, and every 15 minutes while the library is mounted. Searching inside a Smart Crate layers temporary filters over its members and never writes the rules.

### Measured performance (Node, in-memory synthetic library, `tests/perf/smart-query.perf.test.ts`, best of 3)
| Tracks | Nested query + 3-level sort | 20 Smart Crates | 3-word text search | Typo search |
|---|---|---|---|---|
| 1,000 | 0.5 ms | 2.4 ms | 0.4 ms | 2.8 ms |
| 10,000 | 3.6 ms | 20.6 ms | 5.9 ms | 30.6 ms |
| 50,000 | 25.2 ms | 143 ms | 28.5 ms | 160 ms |
| 100,000 | 51.6 ms | 377 ms | 62 ms | 338 ms |

These are engine timings on the development machine, not full UI frame times; the track list stays virtualised and typing is debounced. Not measured: UI scrolling with 100,000 rows, SQLite load time at that size.

### UI surface
`SmartCrateEditor` (Simple/Advanced builder, live debounced preview with unknown-value and dangling warnings, overrides list, Save / Save as new), `TemplateGallery`, `SmartOptions`, `AdvancedSearch` (chips, advanced panel, deck match, saved searches, "Why is this track here?"), toolbar scope menu (*this crate/Smart Crate/view · this folder · all tracks*), customisable quick filters (`libraryPrefs.quickFilters`), search history (≤12). Tag Manager shows which Smart Crates use a tag, rewrites rules on merge and warns on delete.

### Integration points for later phases (not built)
- **Phase 4 AI assistant:** emits a `Query` and calls `validateQuery`; no SQL path exists to abuse.
- **Phase 5 events:** an event stage references a Smart Crate id and adds restrictions as extra `Query` conditions ANDed on top; overrides never bypass those.
- **Phase 6 live browser:** quick actions build temporary `Query` objects (e.g. `energy gte current+1`, `key compatibleWith`, `tempo nearBpm`) and run `runQuery`; the deck-match snapshot already does this.
- **Phase 7:** Auto DJ / Set Studio ask `runQuery`/`smartMembers` for eligible candidates.
- **Phase 8:** register `lastPlayed`, `playCount`, crowd-response fields in `fields.ts`; the registry already rejects them until they exist.
- **Phase 9:** hardware/lighting actions store a collection id or saved-search id and call the same functions.

### Known limitations and decisions
- *Last played / play count / never played* are not offered (no playback history yet); the matching templates are withheld.
- *File availability* reflects tracks flagged as needing a reconnect; the app does not scan the disk.
- *Beat grid reliability* uses the analysis confidence value.
- Smart Crates may reference manual crates, playlists and other Smart Crates; direct and indirect cycles are rejected on save.
- The Playlists section still uses the earlier playlist toolbar; scope menu covers crates, Smart Crates, collections and folders.
- Deck matching is a manual snapshot by design; a persistent "Mixable right now" Smart Crate is deferred so tempo nudges can never churn a saved crate.
- Folder scope merges the crates directly under the open crate's folder tree (manual and smart).

## Phase 4 implementation — AI Library Assistant (0.1.50)

### Principles
- **Suggestions are not metadata.** They are separate documents (`src/library/assistant/`), invisible to filters, Smart Crates and exports until the user accepts them. Accept is the only write path, via `TrackIntelligenceStore.setFields`, which records provenance (`ai-suggested`, `embedded`, `analysis`, or `user-assigned` if edited first).
- **Manual operation is complete without AI.** Local rules (embedded tags, analysis estimates, title patterns) work offline; a provider is optional.
- **Evidence strength, not probability.** `strong / moderate / limited / conflicting / insufficient`. A model’s claimed strength is capped at *moderate*; familiarity, sing-along, year and content status at *limited*.
- **User values are protected.** A stored value with no provenance, or `user-assigned`/`user-verified`, is the user’s. Fill-missing never proposes over it; Improve flags it and needs an explicit "replace my value"; bulk accept never replaces it. Undo restores the previous value and provenance.
- **Rejections stick.** Fingerprints (`ref|field|value`) plus an evidence fingerprint suppress repeats unless the evidence changes or *Re-open rejected* is chosen.
- **Family suitability is never suggested.** AI `familySuitability` is ignored; advice only moves a track to "needs review". Approval is an explicit click in the Family Review queue.

### Modules
`types` · `classify` (evidence, local drafts, finalise/merge) · `pipeline` (fill/improve modes) · `validate` (untrusted-response whitelist) · `prompts` (privacy-filtered payload: anonymous ids, no paths, notes or lyrics) · `providers` / `simulated` · `SuggestionStore` · `jobs` · `nlq` (offline NL → query, plus AI-query re-validation) · `health` · `planner` · `recommend` · `service`. Provider HTTP and API keys live only in the Electron main process (`electron/ai/complete.ts`, `secureStore`); the renderer never sees a key.

### Persistence
Reuses `setstudio_docs` with kinds `aisuggestion` (one doc per track), `aijob`, `aipref`; no new table, additive. Browser fallback uses localStorage (`dbdj.assistant.docs.`). Settings: `dbdj.assistant.settings.v1`. Suggestions flush on `visibilitychange`/`beforeunload`.

### Jobs
Chunked with a yield per chunk; pause, resume, cancel, retry failed, skip a track; a job running at shutdown becomes *interrupted* and is resumable (remaining refs persisted, capped at 20,000). Rate limit `60000/requestsPerMinute`, exponential backoff for retryable errors only, optional pause while a deck plays. ETA is withheld until 20 tracks / 2 s have been processed. Requests run one at a time (no concurrency).

### Privacy and consent
Per-provider/model/base-URL consent; offline mode blocks everything; remote endpoints must be https (local http allowed); no audio-upload option exists. The consent dialog shows the exact fields sent. The simulated provider is local and clearly labelled — it is not AI.

### External enrichment (investigated, not built)
MusicBrainz text lookup is implemented (0.1.51), off by default and ticked per job: `electron/ai/musicbrainz.ts` (main process, 1 request per 1.1 s, descriptive User-Agent, only artist + title sent) and `src/library/assistant/enrich.ts` (exact title/artist match, score ≥ 90, variants such as live/remix must agree; tags mapped onto the canonical genre list; earliest release year). Results are ordinary reviewable suggestions with source "enrichment". Offline mode blocks it. AcoustID is not implemented: it needs an audio fingerprint (chromaprint, native tooling) and an application key.

### Measured (Node, local rules + **simulated** provider, `tests/perf/assistant.perf.test.ts`)
| Tracks | Classify job | Rate | Health | Heap |
|---|---|---|---|---|
| 1,000 | 134 ms | ~7,400/s | 6 ms | 26 MB |
| 10,000 | 1.6 s | ~6,400/s | 42 ms | 120 MB |
| 50,000 | 7.6 s | ~6,600/s | 193 ms | 409 MB |

100,000 tracks was not measured (heap would extrapolate to roughly 0.8 GB with every suggestion held in memory). These figures say nothing about real-provider latency, cost or quality — no real provider call was made.

### Known limitations
Real Anthropic/OpenAI-compatible HTTP paths are untested against a live key. No concurrency. Nothing uses play history (none exists). "Complete" means genre, year and effective energy.

## Phase 5 implementation — Event Sets and Energy Journey planning (0.1.51)

### Concept boundaries
| Concept | Meaning | Owner |
|---|---|---|
| **Event Set** | The plan for one performance: profile, restrictions, stages, pools, lists, requests | `src/library/events/` (`EventDoc`) |
| **Event Stage** | An ordered section with a duration, energy band/target and optional pools; may be non-musical | `Stage` |
| **Candidate Pool** | A reference (crate, Smart Crate / saved search, playlist, rule, fixed tracks) resolved dynamically or as a snapshot | `Pool`, `pools.ts` |
| **Playlist** | An ordered sequence the user owns; a stage can be saved as one | `PlaylistStore` |
| **Preparation Queue** | Safe staging playlist; events add eligible tracks only, never while Auto DJ runs from it | `preparationQueue.ts` |
| **AI Set Studio project** | Prepared sequence/transitions; an event only references one | `SetStore` |
| **Auto DJ** | Playback and automation; not touched by Phase 5 | — |

No competing sequencing engine exists: sequencing remains AI Set Studio's; execution remains Auto DJ's.

### Reused services
Phase 3 query engine (`filterTracks`, `compile`, `buildContext`, Smart Crate members incl. overrides, `validateQuery`), `TrackIntelligenceStore`, `CollectionStore`, `PlaylistStore`, Preparation Queue helpers, `DocStore` (kind `event`), the shared `TrackBrowser` (new read-only `refs` scope), AI Set Studio's playlist picker.

### Modules (`src/library/events/`)
`types` · `templates` (17) · `eligibility` (shared evaluator — reusable by Phase 6/7) · `pools` (resolve, snapshot diff, per-stage candidates, ranking, explanations) · `journey` (pure timeline maths and edits) · `readiness` (criteria, coverage, request matching) · `proposals` (offline rule-based assistance) · `EventStore` (`EventService`: persistence, lifecycle, active context, cached evaluation).

### Eligibility versus preference
Mandatory (eligibility): family approved, verified clean, no explicit, available file, excluded artists/genres, do-not-play, optional custom rule; a stage may only tighten family approval. Unknown metadata fails a requirement. Preferences (energy fit, familiarity, danceability, sing-along, genres, decades, a preference query) rank and warn only. Event-wide pools supply a stage only with tracks whose energy fits that stage; stage pools always supply. A locked, selected or must-play track that is ineligible is a *conflict* (visible, blocks readiness), never silently dropped or auto-fixed.

### Pools
Dynamic: re-resolved from current data. Snapshot: stored refs, with `diffSnapshot` before refresh, convert both ways. Deleted crate/playlist/tag or an invalid rule → the pool is *invalid*: empty, flagged, readiness Blocked; never widened. Restrictions are always evaluated against current metadata, including for snapshots.

### Readiness and coverage
Blocked > Incomplete > Needs Attention > Ready (criteria are shown in the UI). Unique candidate seconds count a track once; totals show repeats; desired coverage = music minutes × multiplier (default 2.5, a preference). Backup music has its own total.

### Persistence
Documents in `setstudio_docs` (kind `event`, ids `evt_…`), localStorage fallback `dbdj.events.docs.`; active event/stage in `dbdj.events.active.v1`. `validateEvent` fills defaults for older/sparse documents. No table or column was added, so no migration exists to verify.

### Invalidation
`EventService` caches stage results and readiness per event, keyed by the event's strictly increasing `updatedAt` plus identity stamps of the library, collections and playlists arrays and the intelligence revision. Unrelated app state never re-evaluates. A change to *any* of those inputs re-evaluates the whole event (not per stage); per-stage invalidation is future work.

### Measured (Node, engine only; `tests/perf/events.perf.test.ts`; 7 stages × 3 pools, two Smart Crate pools covering most of the library — a deliberately heavy case)
| Tracks | First readiness | Cache hit | After metadata change | Heap |
|---|---|---|---|---|
| 1,000 | 31 ms | 0.03 ms | 19 ms | 29 MB |
| 10,000 | 221 ms | 0.03 ms | 197 ms | 146 MB |
| 50,000 | 1.07 s | 0.06 ms | 1.4 s | 647 MB |
| 100,000 | 3.6 s | 0.03 ms | 3.3 s | 1.1 GB |
These exclude rendering, scrolling and playback, which were not measured. At 50k+ an edit re-evaluation takes seconds on this machine and runs on the UI thread.

### Known limitations and decisions
Custom restriction rule: engine only, no editor. No live stage progression, playback history, crowd response or event-aware Auto DJ (Phases 6–8). Event proposals are rule-based and offline; the AI provider is not used for events. Staging records origin on the event; the Preparation Queue panel does not yet group by stage. Drag from the library table to a stage works through the shared drag payload; copy/move between stages is selection-only. No Learn lesson.

## Phase 6 implementation — Live Performance Browser and DJ decision support (0.1.52)

### Phase 6A — performance and reliability
| Item | Before | After | Notes |
|---|---|---|---|
| Bulk accept, 6,000 tracks / 12,000 suggestions, engine only (in-memory persistence) | 22.3 s, 12,000 writes, 12,000 intelligence change events | 0.14 s, 24 writes, 24 events | quadratic cost: every accepted field copied the whole record map, recounted every tag and wrote once |
| Same operation in the real Electron app (SQLite over IPC, audio playing) | per-field `accept()` measured at 33 ms each (40 samples); 12,000 would be several minutes | accept loop 1.5 s; every value visible at once | the 6,000 suggestion *documents* still persist in the background (≈26 s, paced; see below) |
| Event edit re-evaluation | whole event (all stages) | only the stages whose own inputs changed | event-wide inputs (restrictions, do-not-play, event pools, library, intelligence, crates, playlists) still re-evaluate every stage — never stale |

`TrackIntelligenceStore.setFieldsMany` is a transactional batch (all-or-nothing validation, one state update, one persistence write). `SuggestionStore.acceptMany` plans in chunks (default 500), writes once per chunk, groups document updates per track, supports progress and cancellation (committed chunks stay applied and individually undoable), de-duplicates entries and keeps every safeguard (user-set values are never replaced, advice only flags a track for review, new tags still need approval). The suggestion write-behind queue (`drainBatch` / `drainDelay`) is paced down while any deck is playing and runs unthrottled on an explicit flush (shutdown / tab hidden).

`EventService` keeps a per-stage signature (`stageSig`) plus a wide signature; a stage is re-evaluated only when its own signature changed and the wide signature did not.

**Web Worker decision.** Not implemented. Engine-only measurements (below) show the live actions at the default stage scope stay under ~115 ms at 100,000 tracks, wider scopes 0.2–0.6 s. Copying 100,000 slim tracks with `structuredClone` costs ≈220 ms — as much as the work it would offload — so a worker only pays if it keeps a persistent mirrored index and receives deltas. That is a larger redesign with its own consistency risks and was left as technical debt rather than half-built.

### Live context and modules (`src/library/live/`)
`types` · `session` (pure lifecycle, timing, notices, feedback) · `reference` (audibility-aware reference deck + change-stable key) · `played` (meaningful-play detection) · `ranking` (profiles, evidence-aware scoring, explanations) · `recommend` (quick actions, scope, the mandatory gate) · `related` · `prefs` (toolbar, shortcuts) · `liveNl` (offline phrase → action) · `LiveService` (the context: persistence, requests with undo, staging revalidation). UI: `src/ui/library/LiveBar.tsx` mounted by `MusicBrowser`.

Plan / session / playback stay separate: the **Event Set** is the plan and is changed only by explicit, user-initiated calls (request status, saving timing); the **Session** is temporary observation persisted to `localStorage` (`dbdj.live.session.v1`, prefs `dbdj.live.prefs.v1`, no schema change); **playback** is read through `DeckSnapshot` (loaded ref, playing, `outputGain` = `channelRouting().outputGain × master`, effective BPM). The module imports nothing that can write to the engine, Auto DJ, recording or lighting (a test scans for this).

### Safety order in `recommend()`
1. resolve candidate refs for the scope/action → 2. run `makeEvaluator` (the Phase 5 evaluator) on **every** candidate whatever its source → 3. only eligible tracks are filtered by the action and ranked. Refused tracks come back as `excluded` with reasons (a must-play or request that is refused is therefore visible, not dropped). Staging and deck loads re-run `EventService.eligibility` immediately before acting. Scope expansion (`stage → event → backup → library`) only changes which refs are considered.

### Ranking
Factors with weights per profile: energy fit, stage suitability, BPM (`bpmRelation`, optional half/double), key (`harmonic`), familiarity, danceability, sing-along, genre, decade, mood, rating, event pool, request, must-play, unplayed, family (ranking only), tagged purpose. A factor with no data is omitted from numerator and denominator; the result is then shrunk toward 50 by `0.4 + 0.6 × evidence`. Ties break by title, artist, ref. Fit is *relative*, never a probability. Explanations are generated from the evaluated factors only; there is no performance history, so none is claimed.

### Reference deck
Auto: loudest playing deck above the engine ON-AIR gain (0.01) → else a playing but silent deck (flagged not audible) → else the loaded deck furthest into its track. A tempo key bucketed to ~1 % stops auto-refresh from re-ranking on tiny pitch moves.

### Played tracking
`tickPlayed` accumulates audible time per (deck, track): playing and `outputGain ≥ 0.01`. Counted after `min(60 s, 25 % of the track)` (min 5 s). Unknown audibility is never counted automatically ("unconfirmed"). Stalls are capped at 5 s per tick. Manual mark/undo override. This is a **session observation**; for Phase 8 the `PlayObservation` list (deck, start, playing/audible ms, stage, event, manual vs Auto DJ) can be migrated into a history table together with `Session.feedback` and `requestLog`.

### Measured (Node, engine only; `tests/perf/live.perf.test.ts`; 6 stages, one all-track pool, family + clean restrictions)
| Tracks | Stage results cold | One-stage edit (stages re-evaluated) | Metadata change | Related tracks | Worst quick action | Heap |
|---|---|---|---|---|---|---|
| 1,000 | 15 ms | 5 ms (1/6) | 16 ms | 3 ms | 9 ms | 30 MB |
| 10,000 | 84 ms | 34 ms (1/6) | 97 ms | 4 ms | 45 ms | 100 MB |
| 50,000 | 450 ms | 154 ms (1/6) | 572 ms | 28 ms | 340 ms | 352 MB |
| 100,000 | 1.6 s | 0.5 s (1/6) | 1.6 s | 78 ms | 611 ms (event scope, Surprise Me) | 982 MB |
These are not directly comparable with the Phase 5 table (different pool shape). They exclude React rendering and scrolling.

### Real Electron verification (isolated profile, generated test tones, master level 0.18)
See the completion report. Audio underrun counters (`AudioContext.playoutStats`) are **not available** in this Electron; only the audio clock versus wall clock and event-loop lag were measured, so dropout-free operation is not claimed.

### Known limitations and decisions
Session storage is `localStorage` (survives restart; cleared with the profile). Headphone preview could not be exercised without a cue output. No Learn lesson. The detailed configuration lives in the toolbar's ⚙ menu (also in the dedicated Music Library, which uses the same component); there is no separate settings page. Ranking weights are editable only as Custom through stored preferences (no slider UI yet). Stage reminders are evaluated while the toolbar is mounted. In four-deck Perform layout the results panel is short; use Browse. Recommendations are not columns of the shared TrackBrowser (they use their own compact table). Hardware mapping, event-aware Auto DJ and performance intelligence are Phases 7–9.

## 8. Future conceptual data model

These are target concepts, not an instruction to create one table per bullet:

- Track intelligence: scalar values, multi-valued tags, review state, provenance and confidence.
- Tag/category and track-tag relationships with normalised names and merge history.
- Smart crate rule tree: rule groups, conditions, explicit inclusions/exclusions and cached invalidation state.
- Events: template, event, ordered stages, collection references, track membership, restrictions, requests and must-play priority.
- Performance: session, immutable playback observation, transition reference, crowd response and notes.
- Suggestions: proposed value, source/model version, confidence, evidence, status and superseding user decision.

Historical playback rows snapshot display metadata and context alongside nullable track refs so reports remain meaningful after library removal or metadata edits.

## 9. Search and indexing

Phase 1 uses in-memory filtering for collection names and crate tracks, matching current library behaviour. Phase 2 adds indexes for year, genre, energy/review status and tag joins. Phase 3 compiles validated visual rules into parameterised SQL; no user-authored SQL is accepted. Frequently used smart-crate counts may be cached with dependency-based invalidation on imports, metadata/tag/rating/history changes and a time-bound refresh for relative dates.

Large-library work must paginate/virtualise track results, avoid artwork/waveform loads until visible, and perform analysis/rule evaluation off the audio and UI-critical paths.

## 10. Track intelligence and AI enrichment

Phase 2 separates measurable audio energy from subjective familiarity, crowd impact and sing-along potential. Unknown is null, never zero. User-approved values have highest precedence. Provenance values are imported, embedded, analysed, AI-suggested, user-assigned and user-verified.

Phase 4 runs only after explicit opt-in. Local metadata and cached analysis are preferred. Audio is never uploaded without separate explicit approval. Suggestions enter a review queue and never overwrite verified values. Provider/model/version, confidence and evidence are retained for audit and reanalysis.

## 11. Integration strategy

- AI Set Studio imports crate/event refs through adapters and keeps its existing sequencing/intelligence engine.
- Set Builder accepts snapshots; changes do not silently rewrite source crates.
- Transition Lab uses existing saved transitions and compatibility analysis.
- Auto DJ adds optional modes; existing playlist mode is the unchanged default.
- Controller actions dispatch existing commands or collection/event actions; defaults are never overwritten.
- Lighting receives optional event-stage/energy context through the existing integration ownership and safety paths. It never arms output.
- Recordings attach an event/session ID and semantic events using the existing recording timeline.

## 12. Performance, reliability, offline and privacy

- All core collection, tagging, rule, event and history operations work offline.
- SQLite writes are transactional; renderer stores serialise writes to prevent stale resurrection.
- No collection code reads, writes, moves or deletes audio.
- Missing refs remain visible as recoverable/missing membership in future UI rather than being silently discarded.
- Analysis is cached and deduplicated; real-time audio has priority over background work.
- External AI is optional and sends the minimum approved fields.
- Requester/audience data is minimised and retention will be configurable before Phase 8.

## 13. Testing strategy

Every phase requires unit, persistence, migration, integrity, UI interaction, drag-and-drop, compatibility and regression coverage. Test matrices include empty/new/copied populated databases, missing metadata/files, large libraries, two/four decks, manual playback, Auto DJ, Set Studio, saved transitions and virtual lighting.

Phase 1 automated coverage asserts multi-crate membership, per-crate uniqueness, copy-vs-move behaviour, nested deletion, cycle rejection and non-destructive removal. Type checking, full Vitest and production build are release gates. Electron smoke uses a throwaway profile. Physical controller/lighting verification is never inferred from simulation.

## 14. Phased implementation plan and acceptance gates

### Phase 1 — Library and crate foundation

Deliver folders, crates, compact navigation, shared actions, membership, preparation queue reuse, playlist conversion and persistence. Accept when nested hierarchy and membership survive restart; duplicate membership and cycles are prevented; existing playlists/decks/analysis remain operational; removal is non-destructive; tests/build pass.

### Phase 2 — Metadata, tagging and energy

Add normalised tags, extended nullable metadata, provenance, confidence, compact energy indicators, single/bulk editor and tag management. Accept when add/remove/replace bulk semantics are previewed and safe, verified values survive reanalysis, unknown differs from low, and existing analysis/cues are unchanged.

### Phase 3 — Smart crates and advanced search

Add versioned rule AST, visual nested AND/OR builder, parameterised evaluator, live preview/count, explicit overrides, snapshots and filter chips. Accept when invalidation covers every dependency, rules work offline at large-library scale, missing-value queries are correct, and static snapshots do not mutate rules.

### Phase 4 — AI library assistant

Add opt-in enrichment, review queue, confidence/evidence, natural-language query-to-filter translation and batch controls. Accept when no audio/metadata leaves the device without approval, suggestions cannot overwrite verified values, rejection is retained, and manual operation is complete without AI.

### Phase 5 — Event set management

Add events/templates, audience/occasion restrictions, ordered stages, stage targets, must/avoid lists, requests and duration/energy planning. Accept when an event is reusable, conflicts are visible, plan edits do not alter master metadata, and event data survives offline/restart.

### Phase 6 — Live performance browser

Add active-event mode, compact crate bar, context-aware next-track candidates, played/request state and fast steering. Accept when results update from live deck context without blocking audio, restrictions and prior plays are respected, explanations are visible, and manual selection always wins.

### Phase 6.5 — AI Set Studio and Intelligent Music Library integration contracts

- **6.5A (complete):** source-level discovery, crossover and ownership matrices, boundary assessment, technical debt and approval decisions.
- **6.5B (implemented in 0.1.53):** resolved intelligence with provenance, corrected energy labelling, immutable event-stage candidate snapshots, one-stage/one-set planning handoff and explicit legacy review/adoption.
- **6.5C (implemented in 0.1.58):** eligibility revalidation, detailed snapshot review, shared prepared-stage validation, immutable Auto DJ execution, playback-aware background policy and controlled large-library measurement.
- Discovery does not authorise migration, playback expansion, controller mapping, automatic lighting execution or external-AI cost.

### Phase 7 — Advanced event-aware planning and execution

**7A discovery is complete; 7B–7F are proposed, not implemented.** Build event-wide planning, explainable cross-stage allocation, immutable full-event confirmation, bounded future-only adaptation and a live event dashboard on the resolved-intelligence, candidate-snapshot and validated-execution contracts. Auto DJ remains the sole playback executor. See [`PHASE_7_ARCHITECTURE.md`](./PHASE_7_ARCHITECTURE.md) and the [Phase 7 roadmap](../roadmaps/phase-7-event-aware-performance.md).

### Phase 8 — Performance intelligence

Record meaningful playback, event context, optional crowd response and immutable observations; add review dashboard/actions. Accept when reports reflect recorded facts, response is editable and never inferred from volume, recommendations expose sample counts/context, and old history/recordings remain readable.

### Phase 9 — Hardware and lighting

Add optional Launchpad/controller mappings and event-stage lighting context through existing registries. Accept when old profiles/mappings are intact, virtual preview cannot arm output, lighting integration is optional, recording association works, and physical validation is labelled accurately.

At every gate: review scope/criteria; run focused and regression tests, typecheck and build; verify in the packaged app; update this tracker, Help/Learn/About, migrations, limitations and next-phase recommendation. Do not proceed automatically.

## 15. Progress tracker

| Capability | Status | Evidence / remaining work |
|---|---|---|
| Nine-phase architecture | Implemented | This document |
| Additive folder/crate schema and indexes | Implemented | `electron/library/db.ts` |
| Store, persistence, uniqueness and cycle safety | Implemented | `CollectionStore`, unit tests |
| Nested sidebar, counts, search, collapsed/last state | Implemented | `CollectionPanel`, `LibraryPanel` |
| Add/create/membership shared track actions | Implemented | `TrackMenu`, `CollectionActions` |
| Drag tracks into crates; drag nodes into folders | Implemented | `CollectionNav`, `CrateView` |
| Favourite/pin and manual crate track order | Implemented | Store and crate controls |
| Colour/icon/description | Implemented | Crate toolbar editor; folder style editor remains a follow-up |
| Copy/move membership APIs | Implemented | Explicit selected-track copy/move picker and folder destination control |
| Crate → playlist | Implemented | Crate toolbar |
| Playlist → crate | Implemented | Playlist toolbar and create-from-selection |
| Preparation queue | Implemented safely | Existing Auto DJ queue while off; a normal Preparation Queue playlist while live so the active performance is never changed |
| Export crate playlist file | Implemented | Ordered UTF-8 M3U8 with missing-track warning |
| Keyboard tree/context management | Implemented | Tree roles, roving focus, arrows, disclosure and keyboard-accessible buttons; drag remains optional |
| Migration against copied historical DB | Verified | Idempotent old-schema fixture preserves tracks and JSON preparation data |
| Phase 2 schema, persistence and browser fallback | Implemented | Nullable CHECK-constrained fields, indexes, tags/join table, IPC and localStorage port |
| Single-track intelligence editor | Implemented | Subjective ratings, descriptive fields, notes, review, tags and provenance |
| Bulk metadata and tag operations | Implemented | Unchanged-by-default fields; add/remove/replace with replace confirmation |
| Tag manager | Implemented | Create, rename, recolour, describe, favourite, reorder, merge, delete and usage count |
| Energy distinction and precedence | Implemented | Estimated confidence is labelled; manual value wins list display/filter/sort and survives analysis |
| Review workflow and configurable columns | Implemented | Six review views, persistent visibility and three presets |
| Real app visual walkthrough | Verified | Isolated throwaway Electron profile: Review navigation, presets and empty crate controls rendered; no live library/audio/hardware touched |
| Shared query model, validation and evaluator | Implemented | `src/library/query/*`, `tests/smartCrates.test.ts` |
| Smart Crates (create/edit/duplicate/delete/move/favourite/pin) | Implemented | Collections with `smart_json`; Electron walkthrough 42/42 |
| Visual rule builder, live preview, Simple/Advanced | Implemented | `SmartCrateEditor`, `RuleBuilder` |
| Automatic membership, overrides, explanations | Implemented | Derived membership; include/exclude; "Why is this track here?" |
| Templates (45) | Implemented | History-dependent templates withheld |
| Advanced search, chips, scope, saved searches, history | Implemented | Toolbar, `AdvancedSearch` |
| BPM / harmonic / reference-deck search | Implemented (manual snapshot) | Persistent contextual Smart Crates deferred |
| Tag/collection dependency safety | Implemented | Rewrite on merge, warnings on delete, cycle rejection |
| Large-library performance | Measured (engine only) | See table above |
| AI Library Assistant (health, analyse, review, family review, Ask AI, crate planner, settings) | Implemented (simulated provider tested) | `src/library/assistant/`, `tests/assistant.test.ts`, `tests/assistantPersistence.test.ts` |
| Real AI provider round-trip | Not verified | Needs a user-supplied key; never run during development |
| Event Sets: events, templates, stages, Energy Journey, pools, eligibility, readiness, requests, lists | Implemented | `src/library/events/`, `tests/events.test.ts`, `tests/eventsPersistence.test.ts` |
| Event Sets real-app walkthrough (isolated profile) | Verified (partial: no real audio/Auto DJ run) | 28 scripted checks; see completion report |
| Phase 6A: batched bulk accept, per-stage event invalidation | Implemented, measured | `setFieldsMany`, `acceptMany`, `EventService` stage signatures; `tests/phase6a.test.ts`, `tests/perf/bulkaccept.perf.test.ts` |
| Live Performance Browser (session, stages, reference deck, 15 quick actions, scope, ranking, explanations, related tracks, played tracking, requests, must-play reminders, feedback, toolbar, shortcuts, offline NL) | Implemented, tested | `src/library/live/`, `src/ui/library/LiveBar.tsx`, `tests/live.test.ts` (75) |
| Live browser real-app walkthrough (isolated profile, real audio, Auto DJ running) | Verified (partial) | Preview blocked (no cue output); no underrun counters; no physical controller or lighting; see completion report |
| Web Worker offload of event evaluation | Not done | Measured; needs a persistent mirrored index |
| Phase 6.5A architecture discovery | Complete | `docs/architecture/PHASE_6_5_ARCHITECTURE_DISCOVERY.md`; documentation only |
| Phase 6.5B integration contracts | Implemented, tested | Resolver, event snapshots/linkage and explicit legacy adoption; no destructive migration |
| Phase 6.5C validated execution | Implemented | Explicit Prepared Stage Set validation and immutable Auto DJ execution; event activation remains planning-only |
| Phase 7A discovery and architecture | Complete | Discovery, architecture, UX, decision register and acceptance record; no Phase 7 execution features implemented |
| Phase 7B–7F features | Proposed | Awaiting approval; see `docs/roadmaps/phase-7-event-aware-performance.md` |
| Phase 8–9 features | Planned | Not started |

## 16. Risks and decisions

- `ref` is currently a path for local tracks; relocation handling must reuse identity/matching work rather than introduce a second ID. Membership intentionally tolerates missing refs.
- Enabling SQLite foreign keys can expose pre-existing invalid data in future writes; copied-library migration tests are mandatory.
- Preparation writes to Auto DJ only while it is off. While Auto DJ is active, tracks are staged in the ordinary `Preparation Queue` playlist to preserve the running performance.
- Track colour/icon vocabularies need a controlled picker before starter templates are offered.
- Default starter crates are not auto-created. An opt-in template wizard belongs after templates can avoid empty clutter.
- Historical snapshots, retention and privacy choices must be finalised before Phase 8 schema migration.
- No core-stack replacement, destructive migration or external AI dependency is required. Any future proposal that changes this requires explicit approval.
