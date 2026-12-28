# S02-B0 – detached VDJ preview frame-transfer prototype

Date: 2026-12-28. **Prototype only. Outside the product and the build**: source in `docs/testing/s02/prototypes/frame-transfer/` (`README.md`, `partB-main.cjs`, `preload.cjs`, `producer.html`, `consumer.html`, `partA-inject.mjs`); no file under `src/` or `electron/` was changed; `package.json` `build.files` does not package `docs/`. No second renderer or visual simulation was written: part A taps the *existing* VDJ canvas; part B uses a stand-in 2D animation only to test the transport mechanism. Raw results: `docs/testing/s02/b0/frame-transfer-part{A,B}.json` (local, not committed).

Environment: Windows 11, Electron 44.4.5 / Chromium 152.0.7977.130, simulated everything else (no second physical display). **macOS and Linux untested.** The user's own app instance was running concurrently.

## Part B – mechanism: `createImageBitmap` → `MessageChannelMain` port → separate renderer process
`MessageChannelMain` ports reach each renderer as ordinary DOM `MessagePort`s, so an `ImageBitmap` can be **transferred** (zero-copy handle in the sender, pixels serialised across the process boundary by Chromium). Producer window (hidden) → consumer window (visible), 6 s per cell, 1 frame in flight (ack from the consumer), newer ticks dropped while one is outstanding.

| Size | fps | frames sent | dropped | capture p50/p95 | send→displayed p50/p95/max | raw pixels/s |
|---|---|---|---|---|---|---|
| 160×90 | 2 / 5 / 10 / 15 | 12 / 30 / 60 / 90 | 0 | 0.2–0.3 / 0.3–0.4 ms | 0.8 / 1.1–1.5 / ≤1.6 ms | 0.1 / 0.3 / 0.6 / 0.9 MB/s |
| 320×180 | 2 / 5 / 10 / 15 | 12 / 30 / 60 / 90 | 0 | 0.2 / 0.3–0.4 ms | 0.8–0.9 / 1.1–1.3 / ≤1.5 ms | 0.5 / 1.2 / 2.3 / 3.5 MB/s |
| 480×270 | 2 / 5 / 10 / 15 | 12 / 30 / 60 / 90 | 0 | 0.2 / 0.3 ms | 0.7–0.8 / 1.1–1.4 / ≤3.1 ms | 1.0 / 2.6 / 5.2 / 7.8 MB/s |

(`send→displayed` uses `performance.timeOrigin + now()` in both processes – the same system clock; includes ack-independent receive and draw.) **Caveat:** the stand-in is a software 2D canvas, so these figures show the *transfer* is cheap; they do not include a GPU read-back of a WebGL canvas.

Lifecycle checks (320×180 @ 15 fps):
* **Hidden consumer:** the consumer reports `visibilityState` over the port; the producer stopped capturing entirely (39 suspended ticks in 2.5 s, 0 frames sent while hidden). After `show()` it resumed at once.
* **Consumer close / disconnect:** my producer did **not** detect the port closing (a DOM `MessagePort` has no `close` event) – it kept its last `hidden` state. A production design needs an **ack timeout / heartbeat** (e.g. no ack within 1–2 s ⇒ treat as disconnected, close any pending bitmap, stop capturing). Documented gap, not built.
* **Reconnect:** a new consumer window + a new `MessageChannelMain` pair resumed delivery (38 further frames, 0 errors, p95 latency ~11 ms during window start-up).
* **Back-pressure/memory:** never more than one frame in flight; `ImageBitmap.close()` called on both sides after use; 0 errors, 0 drops in the matrix.

## Part A – the real VDJ canvas, isolated build, injected over CDP
The VDJ renderer is WebGL with `preserveDrawingBuffer:false`, so a capture is only valid **in the same task right after the app has drawn**. The prototype registers its own `requestAnimationFrame` callback after the app's (callbacks in a frame run in registration order), calls `createImageBitmap(canvas,{resizeWidth,resizeHeight,resizeQuality:'low'})` at the experimental rate with 1 frame in flight, and transfers each bitmap to a Worker (same process – isolates the read-back/transfer cost from IPC). Scene: Cosmic Dust, 2 decks playing, VDJ preview visible, no audience window. 40 s per phase, single runs:

| Phase | CPU (% of one core) | underrun events | frames sent / dropped | resolve p50 / p95 / max | VDJ preview fps (reported) |
|---|---|---|---|---|---|
| no capture | 97 | 0 | – | – | 40 |
| 160×90 @ 5 | 97 | 0 | 205 / 0 | 0.3 / 1.2 / 3.4 ms | 50 |
| 320×180 @ 10 | 95 | 0 | 497 / 2 | 0.3 / 0.9 / 9.7 ms | 55 |
| 480×270 @ 15 | 79 | 0 | 569 / 0 | 0.2 / 0.3 / 0.7 ms | 60 |
| no capture | 97 | 1 | – | – | 39 |
| 480×270 @ 15 (repeat) | 90 | 0 | 581 / 2 | 0.3 / 0.8 / 6.4 ms | 50 |
| no capture | 82 | 8 | – | – | 60 |

* Capture adds **no measurable CPU, working-set or underrun cost** at any tested setting; the "no capture" phases themselves show 0–8 events and 39–60 fps, i.e. the run-to-run noise exceeds any capture effect. The VDJ's own fps changed between phases for reasons unrelated to capture (adaptive quality), so fps cannot be attributed.
* **Safety:** a 160×90 capture before blackout had mean RGB ≈ 7.4 (a dark scene, non-zero – so the tap really reads the canvas); **after `blackout()` the captured frame was 0 (black) 2.5 s later**. Because the tap runs from the renderer's own frame loop it can only ever show what the renderer drew, but a production version must (a) read blackout/safety state in the same place and send a black/"unavailable" frame, (b) never replay a cached frame, (c) on consumer disconnect stop capturing. Not tested: the ~100 ms window around the blackout instant; the restricted looks (not enabled); a stalled renderer (stale frame).
* **Not measured (unavailable):** GPU utilisation/memory, GPU→CPU read-back cost for cross-process delivery of a WebGL-backed bitmap (parts A and B were measured separately), IPC bandwidth beyond the raw-pixel figures above.

## Findings and limits
1. **Technically viable on Windows**: capture of the existing canvas at ≤ 480×270 @ 15 fps and cross-process transfer each cost ≈ 1 ms or less in these tests, with a bounded queue (1 in flight, latest-wins).
2. A **frame hook in the VDJ render loop is required** (`preserveDrawingBuffer:false`): the tap must run in the same task as the draw. That is a small, production-owned hook in `ThreeRenderer`/engine (e.g. an `onFrameDrawn` callback), **not** a second pipeline – but it is a change to the VDJ render loop, so it needs approval before S02-C.
3. The audience window and the operator preview already render the same scene independently (S01). A third consumer should be a **tap of the operator canvas** (as here), not a third render.
4. Needs before production: disconnect heartbeat; blackout/unavailable frame handling in the tap; hidden/minimised suspension (works); resolution/fps selection by the future load governor; cleanup of `ImageBitmap`s on every path; cross-platform check (macOS GPU-backed canvas read-back behaviour is unverified).
5. Estimated worst-case bandwidth at the largest tested setting (480×270 @ 15 fps) is ≈ 7.8 MB/s of raw pixels – small; a 320×180 @ 10 fps preview (2.3 MB/s) is a sensible default candidate.

## Recommendation
**Detached preview is viable** with the architecture: *existing canvas → `onFrameDrawn` hook → `createImageBitmap` (small, latest-frame-only, ack-gated) → `MessageChannelMain` port → console window*, with heartbeat, blackout-aware tap, and suspension when the consumer is hidden/minimised. Proceed to production integration only after separate approval, an `onFrameDrawn` hook design review, and a macOS check. Do not merge this prototype.
