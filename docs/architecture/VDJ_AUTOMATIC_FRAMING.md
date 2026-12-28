# VDJ Studio – Automatic framing (CV2B.3B.2)

Status: implemented for **Cosmic Drift only**; the controller (`src/vdj/camera/framing.ts`) is visual-independent and reusable (3B.3 will connect Magnetic Universe / Electric Organism — not started).

## What it does
Keeps the formation inside the frame with a margin, without fighting the musical expansion. It never moves the world: it only changes the **camera field-of-view factor** (the real zoom in Cosmic Drift; moving the camera along z merely scrolls the infinite particle planes) and a small **depth-adjust** value that widens the near-field fade.

## Algorithm
1. Formation extent: max distance of the CPU attraction centres from the camera axis plus a cluster radius (y weighted 0.7), in double precision.
2. A **slow expansion envelope** (attack τ 1.6 s / resp, release 3.2 s / resp) of the bass expansion `ex`; compensation `comp = 1 + (ex-1)·(1 - preserve·0.9)`. *Preserve musical expansion* = how much of the bass expansion is deliberately left visible (instantaneous pulses always remain).
3. Required zoom from extent, aspect ratio and margin; target clamped to [closest, widest] after the camera-mode gain.
4. Hysteresis: start zooming out at 0.08 over, start zooming in at 0.12 under after a hold of 1.4 s / resp, stop inside 0.025.
5. `drive()` limits velocity (0.34·resp per s) and acceleration (1.6× that); manual override freezes the target (velocity decays, nothing resets); turning framing off eases back to the manual zoom.
6. All inputs are sanitised (non-finite → neutral).

## Controls (all persisted with presets)
Basic: Automatic framing, Framing style (Tight / Balanced / Wide / Custom – editing any style field switches to Custom), margin, responsiveness, preserve musical expansion, Reset framing. Advanced: depth adjustment, closest/widest framing, target offset X/Y. *Reset camera* and *Reset framing* are independent. Status label: Off / Stable / Adjusting / Manual override / Limited by camera distance (held ≥ 0.8 s, no flicker).

| Style | margin | responsiveness | preserve | closest | widest |
|---|---|---|---|---|---|
| Tight | 0.06 | 1.2 | 0.85 | 0.75 | 1.6 |
| Balanced (default) | 0.15 | 1.0 | 0.70 | 0.85 | 1.9 |
| Wide | 0.28 | 0.9 | 0.55 | 1.0 | 2.3 |

## Per-mode behaviour
Static keeps the manual viewpoint; Orbit keeps its orbit; Drift gentle; Fly Through gain 0.35 (foreground crossings allowed); Musical Camera independent; Journey smooth.

## Measured effect (640×360, bass-dominant fixture, fresh rig per condition, stars only, Expand 1.8)
Visible particles, unframed → framed: Nebula Static bass 1: 24.6 → 33.2, bass 3: 17.5 → 29.7; Cosmic Dust Static bass 1: 346 → 438, bass 3: 245 → 323; Drift Dust bass 3: 336 → 378. Zoom at bass 0 ≈ 1.0 (composition unchanged), bass 1 ≈ 1.19, bass 3 ≈ 1.44. Time-averaged spacing growth at bass 3 (Dust): +16 % unframed vs +6 % framed – framing absorbs part of the expansion; raise *Preserve* to see more.

## Limits (honest)
Foreground stretching is mostly temporal (feedback + the mandatory presentation low-pass of streaming particles); depth adjustment did not measurably change star eccentricity (noisy, small samples) – recorded as a remaining limitation. Framing cannot bypass FlashGovernor, brightness caps or final-output protection (it only changes a projection scale).

## Settings capacity
Cosmic Drift uses 76 of 80 parameter keys (41 scene + `orbInc` + 27 camera/framing + 7 global); headroom 4. The 48 KB settings cap is unchanged. Recommendation: move to a versioned per-section schema before adding more parameters.
