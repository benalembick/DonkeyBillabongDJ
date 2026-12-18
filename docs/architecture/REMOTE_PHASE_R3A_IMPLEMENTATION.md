# Remote Phase R3A — Live waveforms and visual mixing (0.1.66)

Status: built, uncommitted. Physical iPhone/iPad/Android testing is **not** done. macOS is not claimed.

## 1. Discovery (what already existed)

| Need | Existing source | Used as-is? |
|---|---|---|
| Waveform analysis | `analyzeTrack.ts`: low/mid/high peaks at 150 fps, 480+ overview buckets, `sections` with confidence; cached by `PreparationStore` | Yes. No new analysis |
| Beat grid | `DJEngine.beatGrid` (`bpm`, `firstBeat`, `confidence`, `phraseAnchor`, manual edits) — already in `RemoteDeck` (`originalBpm`, `beatOffset`, `grid`) | Yes. Phone only draws it |
| Hot cues / loop | `RemoteDeck.cues`, `RemoteDeck.loop` (already live) | Yes; one store |
| Phrase / structure | `phraseAnchor` (hand-set), automated `sections` | Shown as suggestions, labelled |
| Phase | `DJEngine.phaseError(follower, master)` | Surfaced read-only |
| Auto DJ | `TransitionPlan` (mixOut/mixIn/seconds), `transitionRegion()`, prepared transition name | Plan regions computed on the host with the canonical function |
| Position | 80 ms `tick` (`pos`, `rate`, `playing`) | Smoothed on the phone, host stays authority |
| Remote audio delay | `AudioListener.latencyMs` (`estimateLatencyMs`, excludes device output) | Optional drawing shift only |
| Colours | `deckTheme.ts` blue/orange/green/purple, 3-band ramps | Reused |

Not available and therefore **not shown**: per-band colours beyond low/mid/high, saved loops, bar numbering beyond "every 4th beat from the first beat" (the desktop convention), segmented/variable grids (the model has one bpm + first beat), "recently played".

## 2. Waveform data service

* `src/remote/waveform.ts` repacks the host's existing analysis into **DBW1**: 8-bit square-root companded low/mid/high, 75 fps detail + 480-bucket overview + section list. Content-hash revision (FNV-1a) = cache key. The phone builds a max-pyramid locally for zoom levels (not transmitted).
* `RemoteHost` encodes once per analysis object (`WeakMap`), publishes `deck.wave` (revision) in the state, and answers a `waveform` query. A re-analysis (new object, new bytes) gets a new revision.
* `GET /api/waveform/:trackId?rev=` (needs only `view`): served gzip-compressed, `immutable` when the revision matches, `no-store` if stale. Main-process cache: ≤32 entries / 24 MB, in-flight de-duplication, max 6 concurrent renderer queries. Only tracks currently on a deck are served; nothing else can be requested; no file path or audio ever leaves.
* Why no range requests / multiple resolutions on the wire: measured payload for a 60 s track is 15 KB decoded / 2.2 KB gzip; a 10 minute track is ~135 KB raw before gzip. Whole-file delivery is one small request; range retrieval would add complexity for no gain.

## 3. Timing model

Three positions are kept distinct:

1. **Host position** — what the engine reports (authoritative; used for times, seeking, commands, beat maths).
2. **Remote visual position** — host position carried on the phone's monotonic clock (`playhead.ts`): advances at the host rate between ticks, includes the measured one-way tick latency (median of propagation samples, clamped 0–300 ms), and corrects on each tick. Differences under 250 ms are slewed away (τ = 220 ms); larger ones (seek, hot-cue jump, loop wrap, load, play/pause change) snap at once. Nothing accumulates.
3. **Estimated remote audio position** — host position minus the estimated Remote Audio delay, used only for drawing when the user selects **View: Listening**. The shift is slew-limited (0.6 s/s) so switching never jumps. It is unavailable (button disabled / falls back to the host view) without a live listener estimate, never changes a command, a grid or any sync value, and is described on screen as an estimate that excludes the phone's own output (Bluetooth/AirPlay) delay. No multi-speaker synchronisation exists.

No per-frame position messages: the existing ≤12 Hz tick is reused.

## 4. UI

* **Single deck (portrait)**: live scrolling waveform (fixed centre playhead, 4/8/16/32 s zoom via −/+, pinch, wheel, double-tap reset), full-track overview with played/unplayed, cues, loop, Auto DJ mix regions, automated section strip; times, zoom, seek lock, host/listening view, collapse/expand. Overview height is a preference (small/medium/large).
* **Dual deck (landscape / tablet)**: two stacked live waveforms + overviews, distinct deck colours, beat grid, BPM, and a phase row that only shows what the host's sync engine can compare (both playing, follower on SYNC); otherwise says what it needs. Labelled as visual monitoring.
* **Four deck (tablet/desktop)**: four overviews; selected decks (default: the selected deck) get a live waveform via Expand/Collapse; on-air and Auto DJ decks highlighted. Never four live waveforms on a phone.
* **Auto DJ screen**: "Waveform monitor" with the playing and incoming tracks, orange mix-out / green mix-in regions, transition progress, plan kind/length, prepared transition name, readiness. Display only.
* Grid not trusted → dashed dim grid lines and a visible warning. Sections are ≥50 % confidence structural suggestions drawn muted; they are never presented as confirmed.
* Until analysis exists (or on a corrupt/missing payload) the basic progress bar and a clear message are shown; controls never move.

## 5. Seek safeguards (host-enforced)

* Requires `decks` capability (read-only devices can view but not seek).
* Auto DJ owns deck A/B while ACTIVE/TRANSITIONING → refused (`refused`, names Auto DJ).
* A playing deck needs `confirm:true`; the phone sends it only after the **Seek lock** (default on) is deliberately unlocked. Tap/drag on the overview seeks (drag shows a preview time, commits on release; vertical movement is left to page scrolling). Dragging the live waveform **scratches** (added after the first R3A report): a narrow `{k:"scratch", deck, p:begin|move|end, s}` command (capability `decks`, step bounded to ±2 s) drives the desktop's own `beginScratch/scratchBy/endScratch`, so the scratched sound is heard on the host and on Remote Audio. The host owns the session: one device per deck, refused on Auto DJ's decks, a 3 s watchdog (the phone sends a heartbeat), and it always ends on disconnect, lock or stop. A playing deck is protected by Seek lock on the phone. The audio engine follows the finger with a lag and a velocity limit, exactly as on the desktop.

## 6. Rendering

Canvas 2D, device-pixel-ratio capped at 2, one shared render loop (`waveSched.ts`): only visible canvases draw (IntersectionObserver), nothing in a hidden tab, canvases repaint only when something they show changed (paused decks cost nothing), automatic drop to 30 fps if frames exceed budget, sleep when idle. WebGL was not justified: ~0.3–3 ms/frame measured.

## 7. Caching

Phone: LRU (≤8 tracks / 24 MB) keyed by format+track+revision; same track on two decks = one request; request aborted when the last user leaves; failures cool down 15 s; corrupt data is rejected by a strict decoder. Browser HTTP cache keeps the immutable response. Host: see §2.

## 8. Measurements (same machine, headless Chromium/WebKit "phones" at the host's LAN address; **not** real Wi-Fi, **not** physical devices)

| Metric | Result |
|---|---|
| 60 s track payload | 15,088 B decoded · 2,194 B on the wire · fetch 2–4 ms |
| Visual position error vs host (40 samples) | median 1.8–3.1 ms · max 6–8 ms |
| Steady playback corrections | 0 snaps / 5 s; p95 slew 0 ms |
| Render | 49–60 fps, 0.3–3.0 ms per frame (Chromium); WebKit 37 fps |
| Browser JS heap | ≈ 10 MB |
| Server cache | 4 clients: 17 requests, 13 hits, 4 misses; host query ≈ 5 ms total |
| Whole-app CPU (Electron, idle-ish) | 4–6 % |
| Remote Audio delay estimate while rendering | ≈ 100 ms |

Not measured: host CPU attributable to waveforms alone, real-device CPU/battery, long-track and four-live-deck stress on a phone, large-library interaction (waveform path never touches the library).

## 9. Validation

Typecheck, build, full vitest (2,286 pass; stem-mix perf timing fails only under full-suite load and passes alone), `tests/remote-waveform.test.ts` (36), `tests/remote-r3a.test.ts` (4), `npm run test:remote-waves` (65 checks), and the existing layout (125), browser (69), resilience (27), collections (35) and audio (see report) suites.

## 10. Limitations

Physical devices untested (touch pinch is simulated only by double-tap in automation); background-tab pause verified by logic, not a real hidden Chromium tab; no saved-loop markers; no segmented grids; phase only for SYNC followers; section labels are automated suggestions; listening view is an estimate; the debug hook `window.__dbdjRemote` is read-only positions/counters.
