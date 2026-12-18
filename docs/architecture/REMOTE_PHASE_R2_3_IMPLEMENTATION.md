# Remote Phase R2.3 — Remote music organisation (0.1.65)

Status: built, uncommitted. Physical iPhone/iPad testing outstanding. macOS is not claimed.

## 1. Discovery summary
All collection data already exists in authoritative stores in the renderer; Remote adds **no database and no copy**.

| Source | Store | Remote id |
|---|---|---|
| Playlists | `PlaylistStore` | `pl:<id>` (a raw playlist id is still accepted) |
| Folders, crates, smart crates, saved searches | `CollectionStore` (`kind`, `parentId`, `position`, `smart.placement`) | `c:<id>` |
| Blend groups / journeys | `BlendGroupService` | `bg:<id>` / `bj:<id>` |
| Prepared sets | AI Set Studio `sets` | `set:<id>` |
| Events / stages | `EventService` | `ev:<id>` / `st:<event>:<stage>` |
| Track values | `ResolvedTrackIntelligenceService` | — |
| Smart evaluation | shared engine `src/library/query` | — |

Ids are never file paths; track ids stay the opaque `TrackIdIndex` ids.

## 2. Design
- `src/remote/organise.ts` — read model: `listCollections`, `collectionRefs`, `collectionDetail`, `trackDetail`. Folders flatten descendants in manual order; smart crates and saved searches use `smartMembers` + `buildContext`; blends, journeys, sets, events and stages carry a `limitation` string and `readOnly: true`.
- `src/remote/librarySearch.ts` — collection scans use a ref→index cache (opening a small collection does not scan the library); a temporary sort for collection views; advanced filters (energy max, rating, tag, family, content, analysis) are expressed as a shared-engine `Query` and applied only to already-narrowed hits.
- `RemoteHost` — queries `collections`, `collection`, `track`; `queue.addMany`; `collRev` revision (bumped on playlist, collection, intelligence, blend, set and event changes; library changes are folded into one bump per 2 s).
- Phone — `Library.tsx` (All tracks / Collections with a back stack), `Collections.tsx`, `TrackBrowser.tsx`, `collStore.ts`. The store refetches the list only when `meta.collRev` changes (debounced), the open view refetches only what it shows and keeps rows and selection (keyed by track id) while it does.

## 3. Permissions (enforced in the main process)
| Capability | Grants |
|---|---|
| `library.browse` | track search, track details, artwork |
| `collections.browse` (new) | `/api/collections`, `/api/collections/:id`, searching inside a namespaced collection |
| `events.view` (new) | prepared sets, events, stages |
| `library.load` | loading to decks (deck-playing and availability rules unchanged) |
| `queue` | `queue.add`, `queue.addMany` |
Profiles: Full gets all; DJ Assistant and Auto DJ Supervisor get `collections.browse`; Read Only gets neither. Devices with stored custom caps keep exactly their stored caps (so they fall back to the old playlist-only behaviour until edited). "Execute prepared handoffs" is not offered at all (see §6).

## 4. Bulk queue (`queue.addMany`)
≤ 50 tracks per request, `confirm` required above 10, queue ≤ 300, already-queued/unavailable/unknown tracks rejected with a reason, prepared-execution queues refused, `next` keeps order (uses `playNextAt`), result `detail {added, rejected[], queueLength}` re-bounded by the server. The phone sends large selections in chunks of 50 after a preview.

## 5. Collection type support
| Type | Browse | Search/sort inside | Load/queue tracks | Queue all | Whole-collection start | Edit |
|---|---|---|---|---|---|---|
| Playlist | yes | yes | yes | yes | Auto DJ "start from playlist" (existing) | no |
| Crate | yes | yes | yes | yes | no | no |
| Smart crate / saved search | yes, dynamic | yes | yes | yes (evaluated at open) | no | no |
| Folder | yes (tree, children) | tracks flattened | yes | no | no | no |
| Blend / journey | read-only + member notes/anchors/constraint misses | yes | single tracks | no (would flatten prepared order) | no | no |
| Prepared set | read-only summary | yes | single tracks | no | no | no |
| Event / stage | read-only candidate music; needs `events.view` | yes | single tracks | no | no | no |

## 6. Limitations (deliberate)
- Whole-blend, prepared-set and event hand-off to Auto DJ is **not implemented**: a plain queue would drop transition plans and the desktop's eligibility re-check, so these are view-only with an on-screen explanation. No event execution.
- "Recently played" is **unsupported** (no play history is recorded; the shared engine also rejects it). The filter is shown disabled with that reason.
- Smart-crate membership is not listed under "In:" in track details.
- Remote cannot create, rename, delete, reorder or favourite collections.
- A whole-library advanced filter with nothing to narrow it first is the slowest request (§7).
- Physical devices not tested.

## 7. Measurements (100,000 synthetic tracks, loaded Windows machine, `tests/perf/remote-collections.perf.test.ts`)
Search with text + genre + BPM: ~18 ms, 6.3 KB response. Collection list (402 collections): ~1 ms, 79 KB. Open a 250-track crate: ~18 ms. Open a folder of 40 crates (10,000 tracks): ~2 ms. Smart crate evaluation (7,500 members): ~280 ms (detail ~100 ms). Advanced filter on the whole library (energy ≤ 3): ~1.8 s (runs on the renderer thread; after a text search narrows it, ~0.2 s). Four phones browsing serially: ~25 ms. Heap after the test: ~250 MB including the 100k-track fixture. Phone memory was not measured on a device.

## 8. Validation
Unit/integration: `tests/remote-r23.test.ts`, additions to `tests/remote-integration.test.ts` (real server, host, Auto DJ). Browser: `npm run test:remote-collections` (Chromium Pixel 8 + iPad, real app, synthetic library). The integration test found and fixed a Play-next ordering bug in the first `queue.addMany`.
