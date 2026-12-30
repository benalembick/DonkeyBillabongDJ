# Distributed Desktop DJ – WP7A: lighting status and Virtual Stage on a Desktop Remote

Status: **first slice (7A)** built, uncommitted. Checkpoint **DR7: show-module integration and safety regression review required; no physical lighting/laser hardware was involved in any test.** 7B (below) is NOT started.

## What 7A delivers
- **Read-only lighting mirror** (`lighting` + `dmx` topics, cap `lighting.view`): armed/disarmed, blackout, frozen, master level, per-universe link state (no addresses/ports/device names), safety notice, patched fixtures, custom fixture definitions, and live DMX values (≈12 Hz, only while subscribed, changed universes only). `RemoteLighting` has no arm / disarm / blackout / master / desk / patch / IO methods at all (tested); unknown calls from reused UI resolve to logged no-ops.
- **Virtual Stage rendered locally.** The remote runs its own `VirtualStage` (the master's class, unchanged UI/3D viewport) fed by the mirror. Venue data (rooms, stage, fixtures, objects, cameras-as-saved-views, floor plans, measurements) syncs both ways at venue granularity; **camera, view, mode, undo history, Listen settings, rigs/library and window layout stay local** (separate `dbdj.remote.*` storage keys; the standalone venues are never touched).
- **Venue sync protocol** (`stage.*`, cap `stage.edit` for edits): revisioned (FNV content rev + `baseRev`), chunked (36 KiB, ≤12 MiB), per-session upload cap, non-idempotent begin/commit, delete needs confirmation. Concurrent edits are never lost: the remote's version is kept as "<name> (my changes)" and the master's wins under the original name. First connection mirrors the master. Offline edits reconcile on reconnect by the same rules (design data only; no performance command is queued).
- **Roles:** operator and lighting: view + edit venues; observer: view only (edits refused, shown in the UI); library: nothing (tab hidden, no subscription).
- **Safety (unchanged by construction):** physical output ownership, arming, blackout, patch edits, DMX/laser output and emergency behaviour are not reachable remotely: no such operation exists, the registry refuses forbidden namespaces, and the Lighting tab states that output is controlled on the master only.
- UI: remote **Lighting** tab (status panel + the Virtual Stage tab).

## Bug found and fixed during this work (affects 0.1.71)
`IpcAdapter.negotiated()` returned `null`, so in a real Electron remote **capability-gated subscriptions never started**: this silently disabled the WP6 `midi.out` LED/identity feedback subscription (and would have disabled Lighting). Automated tests missed it because they used the in-process adapter. Fixed (capabilities are derived from the role main reports; regression test added). **0.1.71 contains the bug; the fix needs 0.1.72.** WP6 controller relay has therefore never worked end-to-end in real Electron before this fix; DR6 physical testing should use the fixed build.

## Evidence
| Level | Result |
|---|---|
| Automated | `tests/distributed-lighting.test.ts` (10) + IPC regression test: registry/caps, no output-capable op ids, read-only mirror (no control methods, no addresses leak), role without `lighting.view` gets nothing, first-connection mirror, remote→master and master→remote edit, personal state stays local, concurrent edit kept as copy, observer edit refused, standalone venues untouched. Full suite: 210 files, 2890 passed (+1 IPC test), 4 skipped. `tsc` clean. |
| Real Electron, one PC | Lighting tab appears for an operator; status panel (disarmed, blackout off, 1 universe, no errors); Virtual Stage renders (WebGL canvas) in the remote; master venue rename reached the remote's local copy; standalone keys untouched. Remote→master push verified only in automated tests (no remote venue-edit gesture was driven in the real window). |
| **Physical (macOS master, real lighting rig/lasers)** | **NOT RUN. Nothing was ever armed or transmitted.** |

## Limits (7A)
- Binary stage assets (imported 3D models, photos in IndexedDB) are not transferred; such objects show as missing on the remote. Layout JSON ≤ 12 MiB.
- Live DMX is sampled (~12 Hz), enough for previs, not a monitor of exact frames.
- Fixture **patch** and venue I/O settings are view-only on the remote (patch edits change physical output addressing; they need a separate safety review).
- The remote's Virtual Stage "Live monitor" shows the master's values; test looks and Listen mode are local previews only.

## 7B (not started) – needs your go-ahead
Show Studio (shows, sequencer, templates), effect/palette/scene libraries, music-synchronised lighting settings and Laser Studio creative editing / virtual preview, each as revisioned documents with the same sync rules; possibly asset transfer and patch editing under explicit safety rules.

## DR7 checklist
1. macOS master + Windows remote with a real rig attached but DISARMED: confirm remote shows status, cannot arm; confirm master arming/blackout/emergency behave exactly as before.
2. Arm on the master; watch the remote's virtual rig follow live values; disconnect/sleep the remote: output unaffected.
3. Edit a venue on both sides at once: copy kept, nothing lost. Large venue with photos (known asset limit).
4. Observer/lighting role behaviour. 5. Wi-Fi vs wired DMX preview smoothness.

---

# WP7B — Show documents (Show Studio, lighting libraries, music-sync, Laser Studio creative documents)

**Status: built, uncommitted. Checkpoint DR7B.**

## What a Desktop Remote can do

A new **Shows** tab (caps `shows.view` / `shows.edit`) lists and edits *design documents* held by the master:

| Key | Content | Reaches the master through |
|---|---|---|
| `lighting:shows` | Show Studio: shows, patterns, chains, track-show preferences | `sanitiseStudio` (same as loading a saved setup) |
| `lighting:library` | colours, palettes, scenes, effect presets, position presets, groups, music-sync (intelligence) settings | `migratePerformance`; only these sections are applied back |
| `laser:lasereffect:<id>` / `lasershow` / `laserpreview` / `laserpattern` | Laser Studio effects, shows, saved virtual previews, pattern catalogue | the document store's own migration (`DocStore.ingest`) |

Roles: operator and lighting get view + edit; observer gets view; library gets nothing.

## Rules (same as WP7A, plus)

- **Revisioned.** Every document has a content revision. A save carries the revision it was fetched at; if the master changed meanwhile the save is refused with "stale" and **nothing is merged**; the editor keeps the user's text.
- **Allow-list keys.** The key grammar is closed (`DOC_KEY`). There is no path, no table name, no config section name.
- **Not reachable at all:** universes / network outputs (IPs, ports), the patch, safety settings, arm-at-start, laser profiles, laser verification records, movement calibration, pad slots, general performance settings, DJ-lighting integration (Auto DJ lighting triggers).
- **Music-sync cannot be switched on remotely.** The intelligence section is passed through `atStartup`, which forces reactive mode off, exactly as after a restart.
- **Writing never outputs.** Nothing here arms, starts a show, transmits DMX or opens a laser gate; shows only play through the existing master-side controls, behind the existing arm/laser gates.
- Removal is only offered for laser creative documents, with revision check and confirmation; Show Studio and library documents are singletons and cannot be removed.
- Resource limits: 4 MiB per document, 36 KiB chunks, 3 uploads per session, uploads dropped when the session disconnects.

## Deliberately not done in WP7B (honest scope)

- The Shows tab is a **revision-checked document editor (JSON)**, not the full Show Studio / Laser Studio timelines running on the remote. Running those studios locally needs each studio to be decoupled from the master's scheduler, `LightingPerformance` and the laser gate; that is a larger change and is proposed for a later step.
- Stage assets (imported 3D models and photos in IndexedDB) are not transferred.
- Patch / fixture editing stays master-only.
- No change signal topic: the panel polls the document list (6 s while the tab is open).

## Verification

- `tests/distributed-shows.test.ts` (12 tests): registry, closed key grammar, roles, list/fetch/save, stale refusal, create/mismatch/garbage, sanitised library and shows saves (excluded sections untouched, reactive forced off), removal rules, view-only role, multi-chunk transfer.
- Automated and simulated-link only. **No physical test, no lighting or laser hardware, nothing armed or transmitted.**
