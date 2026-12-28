# S01 External Audience Output — acceptance record (2026-12-28, version 0.1.78, uncommitted)

**Test environment.** Isolated production build (`npm run build` in a copy of the repository; the user's `dist/`, running app and library were not touched), real Electron 44, isolated user-data directories, Windows 11, one physical monitor (1920×1200). Audio: synthesised stand-in WAV files and a 124 BPM test tone — *not* real recordings. **The "second display" was SIMULATED** (`DBDJ_AUDIENCE_SIM=1`, a 960×600 display placed on part of the one real monitor). **No physical second monitor, TV, projector, mixed-DPI setup or macOS machine was tested.** Evidence: `docs/testing/vdj-ui/s01/` (production, production-run1-watchdog-defect, perf, perf-run1-before-stagger, perf-preview-only, quiet, legacy, assess, help, final).

Status key: **Accepted(sim)** = verified in the production build on the simulated display; **Unit** = automated tests only; **Not tested**.

| # | Checklist item | Result | Evidence |
|---|---|---|---|
| 1 | Open Studio, select display | Accepted(sim) | Output tab lists Display 1 (primary) and the simulated display with name, resolution, scale, refresh, position |
| 2 | Identify displays | Accepted(sim) | Identify windows opened on each display for ~3 s (`03-identify-window.png`) |
| 3 | Start output | Accepted(sim) | status "Audience output active"; start → first live frame 2.1 s / 3.5 s / 4.4 s in three runs (window creation + renderer init); first picture 0.06–0.12 s after the audience page was ready |
| 4 | Fullscreen / windowed | Accepted(sim) | windowed 880×520 ↔ fullscreen 1920×1200 on the real monitor (simulated display is on it); returns to windowed. Fullscreen on a *separate* physical display not tested |
| 5 | Fit / Fill / Stretch / aspect | Accepted(sim) | geometry measured in the audience window: Fit 855×481 in 864×481 (bars), Fill 864×486 (cropped), Stretch 864×481; 4:3 renders 800×600 and is placed 641×481; 21:9 and 1:1 also exercised |
| 6 | All 12 visualisers / 54 variations | Accepted(sim) for 46; 8 restricted | 46 permitted variations each rendered live on the audience (view "live"); 8 are restricted by the new assessment (see below) and cannot be selected |
| 7 | Camera / formation / palette / response sync | Accepted(sim), approximate | audience follows each change within the 3 s settle; picture similarity vs preview (8×5 luminance grid correlation) 0.47–0.78 for Cosmic Drift (see divergence) |
| 8 | Independent preview / audience quality | Accepted(sim) | preview capped (low/minimal/standard) independently of audience Low/Standard/Enhanced/Automatic; Enhanced measured 60 fps p95 16.8 ms, Low/Standard 30 fps p95 33.4 ms (capped to the 960×540 the simulated display can show) |
| 9 | Audience blackout, preview available | Accepted(sim) | audience mean luminance 0 while the operator preview kept rendering |
| 10 | Global blackout precedence | Accepted(sim) | global blackout blanked the audience; global Restore did NOT restore a latched audience blackout |
| 11 | Deliberate restore | Accepted(sim) | only Restore audience cleared it (mean luminance 0 → 19) |
| 12 | Preview-only | Accepted(sim) | Stop closed the window; preview unaffected |
| 13 | Test patterns | Accepted(sim) | five patterns drawn; under blackout a requested pattern stayed black (luminance 0) |
| 14 | Display disconnect / reconnect | Accepted(sim) (simulated events) | removal → "Display unavailable", window closed, nothing shown on the primary screen, DJ deck kept playing; reconnection → "suspended", nothing visible; Start → picture black until Restore |
| 15 | Renderer closure / recovery | Accepted(sim) | `forcefullyCrashRenderer` → automatic reopen, black, Restore required; window closed by the user → "stopped", settings kept |
| 16 | Output prefs after restart | Accepted | display id/label/size, mode, fit, aspect, profile, preview quality persisted; status "stopped" and only one window after restart |
| 17 | Legacy preset restore through the real app | Accepted | `docs/testing/vdj-ui/s01/legacy/legacy.json` |
| 18 | CV2B.4 feedback compatibility | Accepted for recorded; ambiguity documented | explicit fbOn 1/0 restored as saved; presets with no recorded choice open with feedback off, flagged, with a one-click Turn on feedback; new saves always record it. **Automatic recovery of indistinguishable older data is not claimed** |
| 19 | Quiet music / genuine silence | Accepted with stand-in material | see quiet-music section |
| 20 | DJ playback continues | Accepted(sim) | deck stayed playing through disconnect, renderer kill and window close; music uninterrupted by output changes (audio counters below) |
| — | Leave VDJ page with output live | Accepted(sim) | audience kept rendering (30 fps) while the operator was on another page (headless engine) |
| — | VDJ Help category | Accepted | 3 guides in the production build |

## Defects found by this verification and fixed in S01
1. **Audience failsafe on a heavy visual switch.** Switching to Electric Organism put the audience into failsafe black and it stayed black for every later visual (0 fps) because the 1.5 s receiver watchdog treats an operator/page stall as a lost link and the latch needs Restore. Fix: stall-aware watchdog (late ticks get a 600 ms grace) and a 4 s audience failsafe. Evidence before/after in `production-run1-watchdog-defect` and `production`.
2. **Concurrent shader compile in both windows.** The same switch in the integrated run produced 29 audio underrun events (292 ms) in the 240 s window. Fix: the audience is told of a new scene 1.5 s after the preview (scene stagger). Re-run: audience stayed live through all six heavy switches; +5 underruns (49 ms) in the 240 s window.
3. **Silence threshold** still flapped for quiet material near −62 dBFS (fader 0.3): entry moved from −64 to −68 dBFS, exit −60 → −64 (genuine near-silence at −74 dBFS still Silence).
4. `--stream` runner option was declared but not forwarded (an assessment option; fixed).

## Performance (short, targeted, not endurance)
* Preview-only baseline, Cosmic Drift, Standard: 60 fps p95 17–21 ms except transient dips (5–22 fps for 10–20 s) in 2 of 3 runs shortly after the visual was first shown; one run recorded 17 and 12 fps near t = 50–60 s (cause not established).
* Dual-window, Standard audience (960×540 effective on the simulated display), 240 s with six heavy visual switches: audience live all the time, avg 29.1 fps, min 15.9 fps (at switches), p95 up to 161 ms during switches; preview avg 55.5 fps, min 6 fps, p95 up to 390 ms during switches.
* Audio: **intermittent short underruns remain.** Preview-only run: 9 events / 86 ms over 259 s with 6 visual switches. Dual-window after fixes: +5 events / 49 ms over 240 s. Before fixes: +29 / 292 ms. Single-window quiet-music runs: 0 over 168 s (twice). Counters are the app's own `getPerformance()`; no CPU/GPU timing was captured. Root cause not established; shader compilation on first display of a heavy visual coincides with them. Not classified as environmental.
* Clock stalls: 0–1 (≤33 ms) per run.
* Rendering at higher resolutions (1080p30/60, 4K) was **not measured** on a real display: the simulated display capped the effective size to 960×540 (Enhanced 60 fps was reached at that size).

## Quiet music and silence (synthesised stand-ins, not recordings)
Tap RMS measured in the app: quiet-acoustic stand-in −40.9 dBFS at fader 1.0, −49.9 at 0.6, −61.8 at 0.3, −74.1 at 0.15; rock/pop −31.3 / −40.0 / −51.9 / −64.2.
* Before the change, quiet acoustic at fader 0.3 read Silence for 19 of 30 s. After: "Quiet Passage" for 30 of 30 s, 0 Silence. At fader 1.0: Calibrated 30/30.
* Genuine silence (breakdown track, digital silence): Silence for 9–10 s of the silent segment; music afterwards recognised again. −74 dBFS (fader 0.15 on quiet material) is still Silence by design; noise-floor material (−72 dBFS) is still Silence and is not amplified.
* No pre-fader analysis tap was added (would touch the audio engine). Analysis is post-fader.

## Assessment / Boost (WP8)
Full calibrated-stream run, 128×72 @ 30: **7 182 configurations, all 54 variations (12 presets) reassessed** at runtime-assessment revision 5 (kept at 5). Outcomes: 5 700 passed, 1 168 failed implemented checks, 314 requires-review (cell level; 1 161 profile-flash-rate, 577 general-flash, 50 mean-luminance reasons, many cells in boost sweeps by design).
Per variation × profile: Standard pass 36 / review 1 / fail 17; Family pass 46 / fail 8; Reduced Motion pass 44 / fail 10; Ambient pass 44 / fail 10; Performance pass 40 / review 5 / fail 9.
Boost: variations with at least one passing boost combination — Standard 40, Family 45, Performance 35 (of 54); before S01 revision 5 left none (all stale).
**Newly failed (previously "pass" in the old, pre-cinematic table): 53 profile cells**, including **every Magnetic Universe look in every profile**, Neon Tunnel Hexagonal, Reactive Plasma Aurora and Lava, and several Geometric Pulse looks. A controlled comparison (Magnetic Universe, legacy stream vs calibrated stream) gave identical failures (72 of 200 cells), so the cause is the current visuals — recorded after the cinematic changes — not CV2B.5 or the calibrated stream; some failing cells use silent input. Thresholds were not changed. Per the existing policy a recorded failure restricts the variation: **those 8 looks are now locked in the app (Magnetic Universe is fully locked) until the visuals are fixed or the owner decides otherwise.** The previous table is kept at `assess/assessmentStatus.before-s01.ts.txt`.
Spot check at 640×360: Liquid Light 200/200 cells passed (consistent with 128×72). A four-visual 640×360 spot run timed out and recorded nothing. No other representative-resolution run was done.
Legacy (manual-sensitivity) stream was not re-assessed in full (only the Magnetic comparison).

## Automated verification
`tsc` clean. New test files: `vdj-output` (23), `vdj-quiet-music` (6), `vdj-legacy-presets` (5). Full run: 3 340 passed, 4 skipped, 1 failed (`tests/perf/stem-mix.perf.test.ts` four-deck timing, 1 596 µs vs 800 µs limit under full-suite load; **passes when run alone**, 3/3). Files in `final/`.
Two studio tests were adapted to the new assessment evidence (Neon Tunnel under Standard; the extended-range test now uses Infinite Feedback instead of the now-restricted Magnetic Universe).

## Not verified / outstanding
Physical TV/projector/second monitor, mixed DPI, macOS, 4K, 1080p60 on real hardware, long-duration soak, real-microphone/real-music quiet material, exact phase sync between preview and audience (independent clocks), audio underrun root cause.
