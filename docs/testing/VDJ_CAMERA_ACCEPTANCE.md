# VDJ Studio - Camera acceptance (CV2B.3B.1)

Evidence folder: `docs/testing/vdj-ui/cv2/cv2b3/camera/` (real isolated production build driven through the actual UI; `camera-run.json`, `camera-perf-cdp.json`, sequences `seq-*`, contact sheets `sheet-*`, manual-control frames `man-*`, static/seed/feedback/restore frames).

## Manual checklist (user)
1. Visuals -> Cosmic Drift -> Controls -> Camera group (open). Pick each of the six modes; watch the viewpoint change (Static is fixed; the others move).
2. Drag the preview (orbit), Shift-drag (pan), scroll (zoom). The chip shows "<mode> - Manual override"; the picture does not snap back. Click **Return to automatic** (or press 0 with the preview focused): it eases back.
3. Static mode: set Orbit angle / Pan / Camera distance in Advanced camera; **Reset camera** returns to the variation's values.
4. Cinematic Journey: **New camera seed** changes the journey and not the formation; **Restart camera journey** replays it from the start.
5. Save a preset in Static with an orbit angle; select another variation; load the saved preset: the camera settings return.
6. Press B with the preview focused: blackout; change camera mode while blacked out: stays black until Restore.
7. Switch to Electric Organism: no camera group (not supported yet). All 54 variation thumbnails still show.
8. Close VDJ Studio while music plays: audio continues.

## Recorded results (this checkpoint)
Unit/typecheck: `tests/vdj-camera.test.ts` 21 tests; full Vitest 3163 passed / 4 skipped (226 files) after raising the parameter caps; typecheck clean. One existing contract test (`vdj-engine.test.ts`, "oversize params") used 60 params against the old cap of 48; it now uses 100 against the new cap of 80 (the cap was deliberately raised; no assessment threshold was touched).
Chromium `feedback --only=cosmic`: 40/40 (deterministic, repeated twice with identical numbers). Cosmic GPU time (harness, incl. readback) 8.5-9.9 ms/frame (CV2B.3A: 8.2-8.9; difference within what this harness shows run to run, not proven either way).
Real isolated production build (`camera-run.json`): all six modes selectable with correct labels; drag, Shift-drag pan and wheel zoom each produce "Manual override" and persist for 6+ s without snapping; Return to automatic and key 0 clear it; B blacks out with the canvas focused and a mode change while black stays black; Reset camera returned distance/speed/mode (2/2 -> 1/1/Drift); Static drag edits the saved Orbit angle (0.6 -> 0.72); New camera seed 7 -> 734 with formation seed unchanged; save/restore of Static + angle 0.4 + seed + persistence; Electric Organism shows no camera group; all 25 variation thumbnails of five checked visuals load; audio position advanced 4.03 s in 4 s after leaving VDJ Studio; no page errors.
## Honest findings
- Transient low-fps dips (3-15 fps for 3-8 s) appeared in 6 of 24 mode visits (`camera-perf-cdp.json`: Orbit 2, Fly Through 1, Musical 2, Journey 1, Drift start 1; Static 0 of 4) with the user's own app running on the same GPU. Not attributed to the camera (the CPU step is 2-3 microseconds and the shader got cheaper); CV2B.3A saw the same kind of dip. A clean, uncontended benchmark is CV2B.3B.4.
- Measured musical response vs CV2B.3A: with the default Drift camera, mid-range motion 6x (was ~25x) and treble +6% (was +40-55%) in the pixel-difference metric; with a Static camera (low travel) mid is 24x and the treble check FAILS (motion 8.5e-5 -> 2.3e-5). The metric is dominated by travel motion and the treble shimmer is sub-pixel, so treble remains the weakest measured response. Thresholds untouched.
- Attraction centres moved to double-precision CPU maths: a formation seed lays out centres differently from CV2B.3A. The shipped thumbnails were NOT regenerated and may differ slightly from the live formations.
- Not done here (later checkpoints): automatic framing/depth, particle clipping/stretched-star fix, Magnetic/Organism camera, audio-aware quality, context-loss retest, benchmarks, final-output flash/luminance assessment with camera motion, beat/onset response measurement.

## CV2B.3B.2 verification (2026-12-27)
* Typecheck clean; full Vitest 228 files / 3195 passed / 4 skipped (after the last code change; no timing-test flakes observed in this run).
* Chromium `feedback --only=cosmic`: 39 pass / 1 fail (legacy "treble movement increases fine motion", not loosened – see VDJ_MUSICAL_RESPONSIVENESS.md).
* Dev quick assessment `assess --only=cosmic-drift --quick=1 --res=320x180`: 499 configurations, 404 passed implemented checks, 0 failed, 95 requires-review (3B.1: 444/0/55). Targeted dev check, not a recorded assessment. Review count rose; not yet analysed.
* Cosmic Drift thumbnails (6) regenerated; real-UI load of all 12 + 54 thumbnails NOT yet verified.
* NOT done: 640×360/1280×720/1920×1080 assessment, WebGL context-loss with framing, isolated Electron 70-step acceptance, performance comparison, screenshots/sequences. Outstanding.
