# VDJ Studio – Cosmic Drift musical responsiveness (CV2B.3B.2)

Method: harness `framing --part=mus` (320×180, Static camera, flow 0, one band at a time, fresh engine per condition; motion = mean absolute frame difference; beat/onset measured by event-triggered response). "legacy" = CV2B.3B.1 behaviour (`--legacy=all`). These are dev measurements, not a recorded assessment.

| Band | Control 0→3 (legacy → current) | Finding |
|---|---|---|
| Bass | 4.1e-6 → 9.8e-5 (g1), 8.7e-5 (g3); unchanged | expansion works; framing absorbs part of the time-averaged spacing growth (Preserve) |
| Mid | g1 4.9e-5 → 5.4e-5; g3 1.04e-4 → 9.2e-5 | ≈ neutral; drives the orbital phase rate (analytic test) |
| Treble | g3 1.03e-5 → 1.0e-5 | per-star small-loop jitter is present analytically but **not measurable in the pixel metric**; treble remains the weakest band |
| Beat | g3 2.5e-6 → 5.3e-6 (2.1×) | peak lag ~17 ms, half-decay ~33 ms |
| Onset | legacy saturated/non-monotonic → 1.14e-5 (5.6×) | peak lag ~150–217 ms; soft-saturating nudge |
| Camera movement | independent of particle orbit (test) | |
| Particle movement | inclined, radius-dependent, seeded orbits | baseline motion at 0 doubled (new orbit) |
| Brightness | independent of bass movement | existing check passes |

## 3B.1 regressions reconciled
* Mid "25×" was seed-specific (seed 23: 25.5×; seed 5: 3.2×; seed 61: 1.7×) plus a real 3B.1 bug: Drift/Fly camera moved pitch/roll/z even with Sway = 0 / Directional movement = 0. Fixed (terms gated).
* Treble: the legacy ratio was confounded by bass/mid motion in the treble-dominant fixture.
* fps-dip incidents in 3B.1: 7 mode visits, not 6 (the 3B.1 report undercounted).

## Treble (resolved in the cinematic workstream)
Root cause of the legacy failure: the per-star treble micro-motion used the shader clock `t`, which is frozen when Flow = 0 (as in the harness), so it never moved; and the pixel metric sat near the 8-bit floor. Fix: a treble-driven phase (`uP[44]`, own clock). Discriminating test (`framing --part=ts`, 640x360, stars only, Static camera, other bands off, matched sub-pixel star centroids per 33 ms): treble 0 → 0 px, treble 1 → 0.25 px, treble 3 → 0.28 px, effect disabled (control) → 0.018 px. The legacy check "treble movement increases fine motion" now passes (5.0e-5 → 5.4e-4) with the threshold unchanged. Cost: mean light falls ~10 % at treble 3, because the mandatory presentation low-pass attenuates moving points; larger/faster motion (0.24 cell, up to 10 Hz) dimmed the image 26–45 % and was rejected. A periodic phase wrap occurs about every 25 minutes of sustained loud treble (stars shift by at most 0.07 cell once).
