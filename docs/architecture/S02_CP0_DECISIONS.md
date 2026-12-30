# S02 – CP0 decisions and S02-A investigations

Date: 2026-12-28. Companion to `S02_MINI_DJ_CONSOLE_DISCOVERY.md`, which is **kept unchanged** as the original discovery record (including its baseline table and the macOS finding, which this document corrects in §D6). Decisions below are the owner's, recorded verbatim in substance; investigation results are mine and are marked as measured, read from code, or unverified.

## 1. Approved decisions

| ID | Decision | Where it is addressed |
|---|---|---|
| D1 | Console-only view model + validated commands over a MessagePort, reusing existing command paths; separate from the distributed network protocol | **Implemented in S02-A (contract + embedded adapter)**: `src/ui/minidj/consoleContract.ts` (`ConsoleView`, `validateConsoleView`), `ConsoleStore.ts`. The detached transport is S02-E; the contract was written transport-independent and is JSON round-trip tested. No commands exist yet (S02-A is monitor-only) |
| D2 | Beat Sync and Auto VDJ are not part of S02 | Not implemented. Nothing existing was removed |
| D3 | Embedded preview = reduced-resolution copy of the existing preview canvas; detached preview = investigate frame sharing | Investigated in §4; nothing built (S02-C) |
| D4 | Deck-load protection enforced at the shared authoritative boundary, for all control surfaces | Designed in §2; implemented and tested in S02-D. No loading behaviour changed in S02-A |
| D5 | Compact representation of the existing accent *parameters*, no invented trigger | Mapping findings in §3; controls are S02-C |
| D6 | Read-only investigation of the macOS workflow | Done: `docs/testing/s02/reports/S02_MACOS_RELEASE_INVESTIGATION.md` |
| D7 | Evidence stays local; concise summaries committed only when approved | Evidence under `docs/testing/s02/` (uncommitted) |

## 2. D4 – proposed shared deck-load guard (design only)

### 2.1 Where it must live
`DJEngine.loadTrack(deck, track, source?)` (`src/core/engine/DJEngine.ts`, guard block near line 1978) is the one function every path ends in. Today it refuses only (a) tracks the provider will not allow (`canLoad`), (b) a **playing** deck when `settings.lockPlayingDecks` is on (default on), and (c) tracks with `unavailableReason`. The `source` argument already exists (`"manual"`, `"auto-dj"`, or absent) but is only used for logging/behaviour of the load itself.

The existing duplicate checks in `RemoteHost.ts:296` and `distributed/live/host.ts:240` repeat only the "playing" test and give a friendlier message; they stay as pre-checks and become consumers of the shared verdict.

### 2.2 Every existing entry point found (`loadTrack` callers, outside the engine)

| Entry point | File | Source passed today | Proposed classification |
|---|---|---|---|
| Library "load to deck" buttons, browser double-click, playlist double-click, preparation queue | `src/ui/library/TrackBrowser.tsx`, `PlaylistPanel.tsx`, `ui/library/PreparationQueue.tsx`, `ui/library/LiveBar.tsx`, `ui/AudiusPane.tsx`, `ui/DiscoveryDialog.tsx`, `ui/gridEditorStore.ts` | none | **manual** (guarded) |
| Controller "load selected to deck" (`browser.load.deck{n}`) | `src/app/createApp.ts:1457` | none | **manual** (guarded) |
| Remote phone | `src/remote/RemoteHost.ts:299` | `"manual"` | **manual** (guarded; already refuses playing) |
| Distributed desktop client | `src/distributed/live/host.ts:242` | `"manual"` | **manual** (guarded; already refuses playing) |
| Spotify-local preview | `src/acquire/SpotifyLocalService.ts:1068` | none | manual (guarded) |
| Matching / mashup helpers | `src/app/matching.ts:222,244`, `src/mashup/LiveMashupService.ts:64`, `src/practice/PracticeService.ts` | none / `"manual"` | **internal-setup** (the operator asked for the workspace; load onto decks chosen by that tool): guard applies the *playing/on-air* rule only |
| Set Studio / Transition Lab / Training / Transition service | `src/setstudio/*`, `src/training/TrainingService.ts`, `src/transitions/TransitionService.ts` | `"manual"` / none | **internal-setup** as above |
| **Auto DJ and event execution** | `src/autodj/AutoDJ.ts:216` | `"auto-dj"` | **authorised automation**: may load its own reserved incoming deck; must never load a deck that is playing/on air or is the *outgoing* side of its own transition |

Only the `source` values need extending (e.g. `"manual" | "auto-dj" | "internal"`); existing callers keep working unchanged because an absent source is treated as `manual`.

### 2.3 Guard contract (proposal)
```
deckLoadVerdict(input): { allow: true } | { allow: false; code: "playing"|"on-air"|"transition"|"automation-owned"|"event-owned"|"stale"; reason: string }
input = { deck, source, deckState, onAir: boolean|"unknown", transition: {outDeck,inDeck}|null,
          reservation: "automation"|"manual", autoDj: {status, executionStatus|null}, stateFresh: boolean }
```
| Deck condition | Verdict for manual / internal-setup | Verdict for `auto-dj` |
|---|---|---|
| Empty | allow | allow (if reservation = automation) |
| Idle, off air, unprotected | allow | allow (reservation rules as today) |
| Paused, off air | allow (existing rules) | allow |
| Playing | reject `playing` (existing rule, `lockPlayingDecks`) | reject |
| On air (routed to master, `audibility()` = on-air, **including paused-with-tail**) | reject `on-air` | reject |
| In an active transition (Auto DJ `TRANSITIONING`, `plan` decks) | reject `transition` | allow only for the incoming deck it prepared |
| Reserved `automation` and Auto DJ running | reject `automation-owned` unless operator confirms | allow |
| Event execution running (`execution.status` in starting/running/paused) and the deck is in its plan | reject `event-owned` | allow (its own plan) |
| State not yet hydrated / stale (remote, reconnect) | reject `stale` | n/a |

An explicit operator **confirm** override (for the manual cases only, not for `transition`/`stale`) is proposed so a DJ is never locked out of their own decks. Auto DJ and event execution are never blocked by rows that do not apply to their own deck, so nothing in automation changes.

### 2.4 Information available and gaps
* On-air: `core/engine/audibility.ts` (`audibility()`, `ON_AIR_GAIN`, `TAIL_LEVEL`) + `engine.channelRouting(deck)`; used by FourDeck and RemoteHost. **Gap:** the tail test needs the channel's post-fader peak (meters), which the engine does not hold; the S02-A view therefore reports on-air from routing only (no tails) and the guard needs the meter reading injected.
* Transition: `AutoDJState.plan` / `status === "TRANSITIONING"` and the app's transition object (`snapshot.ts` `transition`), **not** known to `DJEngine` – needs an injected context provider from `createApp`.
* Reservation: `EngineState.reservations` exists in the engine.
* Event ownership: `AutoDJState.execution` (immutable plan + status); same injection.
* Stale: not applicable to the local engine; needed for the distributed/remote path.

### 2.5 Test matrix (to be implemented in S02-D)
Each of the 9 condition rows × {manual, internal-setup, auto-dj} × {main window, remote, distributed, controller}; plus: Auto DJ still loads its incoming deck during a normal mix; an event plan runs end to end unchanged; paused-with-tail is refused; stale state refused; override path works for manual and is impossible for transition/stale.

### 2.6 Risk
Training, Transition Lab and Set Studio load onto decks for their own sessions; an over-strict guard could break them. The proposal therefore gives them the lighter "internal-setup" class and S02-D must run their existing tests unchanged.

## 3. D5 – accent parameters (read from `src/vdj/presets/registry.ts`, group "Musical accents", `SWG`)

| Param id | Label | Range | Default | Notes |
|---|---|---|---|---|
| `waveOn` | Musical accents on strong beats | 0–1 (on/off) | 0 (off) | on/off |
| `waveType` | Accent type | 0–5 (Magnetic Universe) / 0–2 (Electric Organism) | 0 | discrete list |
| `waveSrc` | Accent trigger | 0–2 (Beat / Onset / Energy peak) | 0 | discrete list |
| `waveAmt` | Accent strength | 0–2 | 1 (0.6 Organism) | subtle → dramatic |
| `waveSpeed` | Accent speed | 0.4–2.5 | 1 | |
| `waveAtk`, `waveDec`, `waveDur`, `waveCool` | attack, decay, duration, cooldown (seconds) | 0.02–1, 0.1–4, 0.5–6, 0.3–6 | 0.15–0.3, 1.2, 2.4–2.6, 1 | timing detail |
| `waveMusic` | Musical influence | 0–2 | 1 | |

Only two visuals have this group today (Magnetic Universe – currently locked by the safety assessment, TD-028 – and Electric Organism); the other visuals have no accent controls, so the console control must hide itself when the current look has none.
**Proposed compact representation (S02-C):** an "Accents" row = On/Off toggle (`waveOn`), Type selector (`waveType`), Trigger selector (`waveSrc`) and one Strength slider (`waveAmt`), with "More in Controls" for the rest. All writes go through `VdjStudio.setParam`, which already clamps to the safety envelope and refuses restricted configurations. Update-rate: `setParam` is called per slider event and persisted through the existing settings document (48 KiB, debounced by the studio); the console must coalesce slider drags (≤ 30/s) as the existing Controls tab does. Photosensitivity: accents are brightness/shape pulses; they remain inside the existing flash limiter and `maxFlashesPerSecond`, and `waveCool` (cooldown) is the existing rate limiter – the console must not offer a cooldown below the parameter's own minimum.

## 4. D3 – preview architecture investigation (read from code; **nothing measured or built**)

Facts: the VDJ picture is drawn by `ThreeRenderer` into one WebGL canvas in the operator renderer, created with `preserveDrawingBuffer: false` (`src/vdj/engine/ThreeRenderer.ts:55`). S01 already sends full render **states** (not pixels) to the audience window over a `MessagePort`.

| Option | CPU | GPU / readback | Memory | IPC | Latency | Windows/macOS | Lifecycle | Safety fit |
|---|---|---|---|---|---|---|---|---|
| **A. Embedded `drawImage` copy of the preview canvas** (approved) | low | copy stays on the GPU in Chromium *in principle*; **to be measured**. With `preserveDrawingBuffer:false` the copy must run in the same task right after the render (needs a post-render hook in `VdjStudio`/`ThreeRenderer`) | one small 2D canvas | none | ≤ 1 frame | same on both | trivial (same window) | shows exactly what the preview shows, so it inherits blackout/limiters |
| **B. Detached: second small renderer driven by the same state stream** | a second scene simulation (the S01 `AudienceRenderer` already does this at full size) | a second GPU render at ≈320×180 | second feedback buffers/GL context | existing port | ≈ audience latency (+1.5 s after a visual switch by design, S01) | same | another renderer to supervise | uses safety-checked states, but duplicates the simulation – **rejected by D3 ("no second rendering pipeline")** |
| **C. Detached: bitmap snapshots over a MessagePort** (`createImageBitmap(canvas)`/`toBlob` at 5–10 fps) | JPEG/PNG encode or bitmap copy on the operator renderer, competing with audio | readback to CPU unless the browser keeps the bitmap GPU-backed – unknown | few small frames | 5–10 messages/s of ~10–40 KB | ≈ 100–200 ms | to verify: structured-clone/transfer of `ImageBitmap` across processes via Electron `MessageChannelMain` is **not confirmed** | bounded queue needed (drop, never queue) | pixels come from the already-safe preview, so nothing new to assess |
| **D. Electron offscreen/shared-texture capture** (`webContents` frame subscription / `useSharedTexture`) | low-moderate | zero-copy only on some platforms; experimental API; macOS support unverified | one texture | handle transfer | ≈ 1 frame | **uncertain** | needs a hidden offscreen window or a capture of the main window – much heavier lifecycle | would capture the whole window, not just the picture |
| **E. `canvas.captureStream()` → `MediaStream`/WebRTC loopback between windows** | encode + decode (VP8/H.264) | GPU-assisted encode on some hardware | moderate | local loopback, no IPC copy of pixels | ≈ 100–300 ms | works in Chromium on both; heavy | peer-connection setup/teardown, signalling over the existing port | same as C |

Recommendation (unchanged by this investigation): **A for the embedded console; for detached, evaluate C first** (simplest, bounded, drops frames under load) at 5–10 fps and 240×135 with measurement of the operator renderer cost and audio underruns, **before** any approval; E is the fallback if C's cost is unacceptable; B stays rejected. What I could not establish without building a prototype: whether `ImageBitmap` can be transferred over `MessageChannelMain`, and the real GPU/CPU cost of A and C on this machine. These are S02-C questions.

## 5. S02-A scope check (what was and was not done)
Implemented: contract, pure builder, embedded adapter, embedded read-only UI in VDJ Studio, presentation preferences, tests. **Not** implemented (by instruction): transport/cue/sync/mixer controls, waveforms, meters, VDJ controls, preview, detached window, library search/loading, the load guard, profiles, adaptive quality, underrun remediation.
