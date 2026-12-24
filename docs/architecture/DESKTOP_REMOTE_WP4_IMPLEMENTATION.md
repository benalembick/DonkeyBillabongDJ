# Desktop Remote — WP4 implementation (remote library and preparation tools), slice WP4A

Status: **WP4A built, uncommitted. WP4B is not started.** Checkpoint DR4 is for acceptance of WP4A and a decision on WP4B.
WP3 (DR3) is still awaiting physical macOS/Windows testing; WP4 was started on the user's instruction without it. Nothing from WP3 or WP4 has been physically tested.

## What WP4A covers
| Brief item | State |
|---|---|
| Browse, search, filter, sort (paged, bounded, opaque ids, no paths) | Built. Filters: text, analysis status, min rating, tag, collection; sort title/artist/BPM/added/year |
| Track analysis status | Built (analysed / partial / not analysed on every row and in detail) |
| Metadata editing | Built: title/artist/album/genre/year rewrite the file's tags **on the master**, always confirmed, revisioned |
| Bulk editing, ratings, tags | Built: rating, add/remove tags, genre, create tag; >25 tracks needs confirmation |
| Track Intelligence / provenance | Partial: tags, genre and resolved intelligence appear in detail; provenance fields are not shown |
| Crates and crate folders | Built: create, rename, move, delete (confirmed), add/remove/reorder tracks |
| Playlists | Built: create, add, remove by position, move, delete (confirmed). Playlist *folders* do not exist in the master's model |
| Smart Crates, saved searches, Blend Groups/Journeys, AI Set Studio sets, Event Sets, stages | **Read-only browsing only** (the mobile read model). No editing, no creation |
| Prepared Stage Sets, Event Execution Plans, Track Tracer, background task management, AI Library Assistant | **Not started** (WP4B) |
| Pagination, incremental updates, caching | Built: pages of ≤50, client page cache cleared on a `library` topic revision, collections in pages of ≤100 |
| Worker-backed processing for large libraries | **Not done.** Search runs on the master's renderer thread using the existing per-array cached index (same as the mobile remote). Measured only on 120-track test data |
| Never transfer the database / library | Honoured: only the page on screen is sent |
| Uploads: validation, duplicates, progress, cancel, approved destination, import and analysis status | Built (see below) |
| Opaque ids | Built: track ids from `TrackIdIndex`, collection ids namespaced (`c:`, `pl:`) |
| Optimistic concurrency | Built: `baseRev` (hash of editable content) on every edit of a shared entity; stale edits are refused, never merged |
| Immutable plans / snapshots / eligibility | Untouched (no WP4A operation can reach them) |

## Design
- New registered operations (`src/distributed/library/ops.ts`): `lib.*`, `col.*`, `pl.*`, `import.*` — 27 operations, validated, capability-gated (`library.browse`, `collections.browse`, new `library.edit`, `collections.edit`, `library.import`, existing `playlists.edit`). Roles: operator and library get all; observer and lighting browse only.
- Master handlers (`src/distributed/library/host.ts`) call the same store methods the desktop UI calls, so a remote edit and a local edit are the same edit. A small `library` topic (counts + revision, 250 ms debounce) tells clients when to re-read.
- Revisions are content hashes: stateless, survive restarts. Playlists reuse WP1's `PlaylistRevisions`.
- **Import path**: remote hashes the file (SHA-256) → `import.begin` → chunks of 24 KiB (4 in flight; chunks and commit are idempotent and may be re-sent, `begin` never is) → `import.commit`. The master's main process (`electron/distributed/importStage.ts`) is the only code that touches disk:
  - destination chosen from an approved list (a folder the master's operator sets in Settings, else the app's own `Remote Imports`); a remote can only pick an id from that list;
  - name reduced to a safe base name and allowed extension; content must match the format's magic bytes; ≤ 512 MiB; free-space check;
  - written to a hidden `.incoming` file, moved into place only after the checksum matches; same-name files get a unique name;
  - SHA-256 duplicate index (a duplicate is reported, not stored twice); uploads are owned by the session; max 4 per session; abandoned if the sender disconnects, the window reloads or hosting stops; leftover partials swept at start.
  - After storing, the file goes through the same `addFiles` path as a local drag-in; status moves queued → analysing → done as tags/BPM/key arrive.
- Remote UI: a **Library** tab in the remote console (browse/organise and import sub-tabs).

## Bugs found by real-Electron testing and fixed
1. After a window reload the relay kept the old page's subscription ids, silently swallowing the new page's subscriptions (the console showed "Waiting for the master's state…" while the chip said LIVE; with 6 subscriptions per page the 24-subscription limit would also be hit after a few reloads). Main now clears subscriptions and uploads when the window starts loading. Regression test added.
2. Notes inherited from the mobile read model said remotes cannot edit collections; replaced with accurate text.
3. `window.prompt` does not exist in Electron; names are typed into an inline form.

## Evidence
| Kind | Result |
|---|---|
| Automated | `tsc` clean; full suite **207 files, 2846 passed, 4 skipped**. New: distributed-library (14: browse, paging, no-path frames, revisions/stale refusal, confirm gates, permissions, import ops), distributed-import (10: real temp folders — checksum, magic bytes, duplicate, traversal-safe names, ownership, cancel, sweep, limits; status service) |
| Simulated network | the library tests run over the in-process loopback link |
| Real Electron, two instances on one Windows PC (loopback/LAN address) | Library tab lists the master's tracks; a 10 s WAV uploaded from the remote was verified, stored in the master's `Remote Imports`, added and analysed (BPM/key) on the master; the same bytes renamed were reported as a duplicate and not stored again; a fake `.mp3` was refused; a crate created from the remote (with 2 tracks) appeared in the master's own Crates view; a 4-star rating set from the remote persisted; crate and rating survived a master restart; 4 consecutive remote window reloads recovered cleanly |
| Physical two-computer / macOS | **Not run** |

## Known limits
- Large libraries (tens of thousands of tracks) are untested; no worker offload. Upload of a file reads it fully into memory to hash it (hence the 512 MiB cap).
- Upload throughput over a real network is unmeasured. Chunks are 24 KiB because of the 64 KiB control frame cap; a bulk channel would be faster.
- Smart crate / saved search / blend / set / event *editing* and everything listed "not started" above.
- The remote's library UI is purpose-built, not the master's full Music Library UI (which depends on ~a dozen local stores); reusing it needs store mirrors and is WP4B-scale work.
- Metadata edits change the audio files on the master (as the master's own editor does); a file that is playing or locked will be refused with the master's reason.
- Two remotes editing the same crate: the second gets "changed on the master, reload"; there is no merge.

## DR4 acceptance checklist (needs two real computers; one-PC results above are not a substitute)
1. Library tab on the Remote lists the master's tracks; search, filters and sorting respond; no file paths visible anywhere.
2. Rate, tag and bulk-edit tracks from the Remote; the master's own Library shows the changes.
3. Edit a track's title from the Remote (confirm dialog); the master's file tags change; a playing track is refused sensibly.
4. Create a crate/playlist, add and remove tracks, reorder; delete asks first.
5. Edit the same crate on the Master and the Remote at once: the later edit is refused as stale.
6. Import a few real files (MP3/FLAC/WAV, one 100+ MB) from the Remote over Wi-Fi; progress, cancel mid-way (no partial file left), duplicate, and a renamed non-audio file; confirm files land in the chosen folder and analyse.
7. Pull the network cable mid-upload: nothing half-written in the library, nothing resumes by itself.
8. Large library (10k+ tracks) browse/search responsiveness on the Master while the Remote searches (watch for master UI stalls).
