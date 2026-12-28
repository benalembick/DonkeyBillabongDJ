# VDJ Studio — Shared Cinematic Camera (CV2B.3B.1)

Status: built, uncommitted (0.1.78). Applies to **Cosmic Drift only**. Other visuals report "no shared camera" and show no camera controls (Magnetic Universe / Electric Organism integration is CV2B.3B.3; automatic framing is CV2B.3B.2).

## Layers (kept separate on purpose)
| Layer | Where | Saved? |
|---|---|---|
| Requested settings (`CameraSettings`: mode, speed, movement, distance, orbit radius/elevation/angle, pan, FOV, tracking, smoothness, path variation, camera seed, restart counter) | the 17 `cam*` params of the preset (`registry.ts`, group "Camera") | yes, with presets |
| Runtime state (path time, smoothed audio, manual-override offsets, tracked target, follower pose, journey legs) | `CameraService` (`src/vdj/camera/cameraService.ts`) held by `PresetRuntime` | never |
| Resolved output (`CameraOutput`: position, yaw/pitch/roll, FOV, travel multiplier, effective label) | return value of `CameraService.step` | never |
| Renderer parameters | Cosmic Drift adapter in `PresetRuntime.feedbackDraw` -> `uCamA` (xy offset, z travel offset), `uCamB` (yaw, pitch, roll, FOV factor), `uCen[8]` (attraction centres) | never |

The service is pure TypeScript: no GPU, DOM, audio engine or readback. A per-frame step costs ~2-3 microseconds (node micro-benchmark).

## Capability contract
`cameraCapabilities(presetId)` returns what a renderer supports (projection, modes, orbit/pan/zoom/FOV/track/musical, `framing: false`). Only Cosmic Drift is registered (`projection: "perspective"`); everything else returns `NO_CAMERA`, so the UI shows no camera group and no status chip. Automatic framing and depth adjustment are never advertised before CV2B.3B.2.

## Cosmic Drift: what "camera" means here
The universe is analytic, stateless depth planes at `z = k * spacing` with a genuine perspective ray per pixel. The camera supplies position (x, y, and a z offset added to the travel coordinate), yaw/pitch/roll and a field-of-view factor. Near layers therefore shift more than far layers when the viewpoint moves (tested: `projectPoint`).
Limits, stated plainly: the planes face the travel axis, so Orbit sweeps an arc of about +-60 degrees (clamps: yaw +-1.05 rad, pitch +-0.8, roll +-0.5, |x| <= 9, |y| <= 6, |z| <= 10), not a full 360 degrees. Attraction centres are now computed on the CPU in double precision (`particleField.ts`) and passed as a uniform; this makes the formation identical across GPUs but means a given formation seed lays out centres slightly differently from CV2B.3A (the old GPU float32 hash was not reproducible across drivers). No identical frames are promised across GPUs.

## Modes
- **Static** - fixed viewpoint from the saved orbit angle / elevation / pan / distance / FOV; the world still drifts slowly (travel 0.25) and the environment animates; not Freeze.
- **Orbit** - the camera moves along an arc around the tracked formation centre (position changes, not an image rotation), looking at it.
- **Drift** - slow multi-sine wander (incommensurate periods, never a short loop), Path variation adds harmonics.
- **Fly Through** - faster travel (0.8 + 1.4 x speed), banking turns (roll follows yaw), wider FOV (1.12).
- **Musical Camera** - smoothed bass pulls the camera back, mid sways yaw/pitch, treble adds only a tiny fine term (tested: no shake), beat/onset add short accents, energy sets travel speed. Uses the existing SharedAnalysis values already in the runtime; no new FFT. "Camera musical influence" scales it (0 = none).
- **Cinematic Journey** - deterministic seeded legs (orbit / drift / fly, 16-30 s each, never the same kind twice in a row) with a longer smoothing hold at each leg change, lightly blended with the musical camera.

## Timing and smoothing
Path time advances by `dt x speed` with dt bounded to 50 ms (a stall never integrates a large step). Audio envelopes and the target follower use exact exponential smoothing; the pose follower adds a velocity limit per axis, so mode changes, reset, override and target changes never teleport (tested: worst per-frame step below the velocity limits; 30/60/144 fps reach the same pose). Beat information is the authoritative beat value already passed to the runtime; with no audio it is zero (free-running paths still move).

## Manual control and override
- Preview: drag = orbit, Shift/middle/right drag = pan, wheel = zoom. Keyboard with the preview focused: arrows orbit, Shift+arrows pan, + / - zoom, 0 = return to automatic. The handlers live on the preview canvas only; B (Blackout), fullscreen, sliders, scrolling and transport are untouched (checked in the real app: B still blacks out with the canvas focused).
- In **Static** these edit the saved settings (so they persist). In automatic modes they add a temporary, bounded runtime override that is never saved; the path keeps running underneath and the status chip reads e.g. "Camera: Orbit - Manual override" with a **Return to automatic** button (smooth, no snap, mode never silently changes).
- **Reset camera** restores every camera setting except the seed to the current variation's own values and ends any override (smooth; the feedback history is not reset).

## Seeds
The camera seed (`camSeed`) controls only camera phases and journey legs. The formation seed (`evoSeed`) controls the particle layout; the evolution clock is separate. New camera seed changes the journey and leaves the formation untouched (checked: formation seed 11 stayed 11 while camera seed 7 -> 734). Restart camera journey (`camRun`) returns path time to zero with the same seed.

## Persistence
17 camera params are saved with presets and variants (`MAX_PARAMS` and `MAX_PARAM_KEYS` raised 48 -> 80 so Cosmic Drift's 41 scene + 17 camera + 7 global = 65 fit; the 48 KB settings cap is unchanged). Old presets simply lack the keys and load with the runtime defaults (Drift, speed 1 ...). Not persisted: manual-override offsets, path time, GPU resources, history buffers, blackout, extended range. Factory ids and the 54 thumbnails are unchanged.

## Protections
Camera output only feeds position/orientation uniforms. Brightness, flash governor, slew limiter, presentation low-pass, area limiter and blackout are untouched and sit after the step shader; the profile motion cap scales camera speed and movement (Reduced Motion / Ambient calm the camera as they calm the particles). Not measured in this checkpoint: a final-output flash/luminance re-assessment with camera motion (see the outstanding register in the acceptance document).
