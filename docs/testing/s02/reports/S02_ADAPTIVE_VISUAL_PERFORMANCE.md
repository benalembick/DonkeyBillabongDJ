# S02 – Adaptive visual performance ("Audio Priority Mode") – feasibility investigation

Status: investigation only. **Nothing is implemented.** Date 2026-12-28. Facts below are read from the repository unless marked *measured* (see `S02_EXTENDED_BASELINE.md`).

## 1. What already exists (so a future mode should extend it, not duplicate it)

| Mechanism | Where | What it does today |
|---|---|---|
| VDJ quality levels | `src/vdj/engine/quality.ts` `QUALITY_LEVELS` | minimal 640×360@20 (detail 0.25), low 854×480@30, standard 1280×720@30, high 1920×1080@60 |
| Degradation ladder | same, `DEGRADATION_LADDER` | reduce particle detail → disable optional effects → lower render scale → lower frame rate → lower quality level → (last) hold black, "never a stop of audio" |
| Audio-health telemetry | `AudioHealthProbe` → `AudioHealthSample` | Chromium `playbackStats.underrunEvents/underrunDurationMs`, the app's 30 ms clock-stall detector, render load |
| Hysteresis / backoff | `DEFAULT_QUALITY_CONFIG` | drop after 3 degraded windows, raise after 10 good windows and ≥ 30 s cool-down, min dwell 8 s, grace 4 s, back-off up to 15 min, forgiveness after 5 min; the black hold needs 5 sustained degraded windows (`HOLD_BLACK_AFTER_WINDOWS`, 0.1.79) |
| Audience quality | `src/vdj/output/autoQuality.ts` `AudienceQualityController` | Automatic profile (Low/Standard/Enhanced), down after 3, up after 25, hold 30 s after audio degradation, dwell 10 s |
| Preview cap while audience live | `OutputController.previewCap()` | preview limited to "low" (or the chosen preview quality) so the audience picture is reduced last |
| Reporting | `StudioState.qualityEffective`, "last change: …" text, audience "reduced" reason | quality reductions are already shown to the user |

So most of the *visual* half of an audio-priority mode **already exists** and is safety-neutral (it never changes flash/luminance behaviour). What does **not** exist:

1. **Governance of the operator UI's own rendering.** The DJ tab and (from S02-A) the console draw from React/rAF with no load limiter. *Measured:* the isolated app idles at ≈104 % of one core with nothing loaded on the DJ tab (baseline BL-01), i.e. UI drawing is a major, ungoverned consumer.
2. **Governance of future console work** (waveforms at up to 30 fps, preview at 10–15 fps, 12 Hz state ticks).
3. **A single "pressure" signal** that all of these share; today each controller consumes the audio-health windows separately.

## 2. Proposed architecture (future work package, not S02-A)
A small `LoadGovernor` (pure class, injected clock, unit-testable) that consumes the **existing** `AudioHealthProbe` windows – no new telemetry – and publishes a level `0…3` with the same hysteresis constants as `QualityController`. Consumers read the level:

| Level | Console waveform | Console preview | Console state ticks | Other UI |
|---|---|---|---|---|
| 0 normal | ≤ 30 fps | 10–15 fps embedded / 5–10 detached | 12 Hz | unchanged |
| 1 | 15 fps | 5 fps | 8 Hz | unchanged |
| 2 | 8 fps | off (static frame) | 4 Hz | optional: DJ-tab waveform redraw capped (needs separate approval; it changes existing UI behaviour) |
| 3 | off (text only) | off | 2 Hz | – |

Triggers: level up (worse) after the same 3 degraded windows; recovery one step at a time after 10 good windows and a 30 s cool-down; never faster than the min dwell. Hidden/minimised/collapsed surfaces are suspended regardless of level (already true for the S02-A console).
Reporting: a single line in the console and in Diagnostics – "Display work reduced to level N because the audio engine reported underruns" – plus the existing VDJ "last change" text.
User control: Off / Automatic (default) / Always reduced, persisted in the console preferences.

## 3. Safety implications
* The governor changes **only the speed and size of monitoring surfaces**. It does not touch VDJ look, palette, parameters, flash limiter, luminance slew, assessment status or blackout. Any change to the *audience picture* quality remains in the existing ladder, which is already inside the safety architecture.
* It must never clear a blackout, never switch looks and never lower thresholds. A transition from "reduced" back to "normal" re-enables only frame rate/size, not content.
* Reducing frame rate of the *preview* has no photosensitivity consequence for the audience; for the operator's own screen it can only reduce flicker. Rapid oscillation between levels would be visible as stepping, hence the dwell and cool-down above.

## 4. Telemetry available (and not)
Available: underrun events/duration (Chromium `playbackStats`), app clock stalls (≥ 30 ms), frame p95 and fps for VDJ preview and audience, process CPU/memory through `app.getAppMetrics()` (main) – the baseline script uses OS counters. **Not available:** GPU utilisation or GPU memory (no safe counter; rAF rate is not GPU time); `renderCapacity` returned null on this machine's Electron build (the baseline reports it as unavailable); per-process audio thread timing.

## 5. Expected benefit and risk
Benefit: bounded UI work when audio is at risk; fewer unexplained underruns when four decks, stems and VDJ run together. *Unproven:* the underrun investigation (`S02_AUDIO_UNDERRUN_INVESTIGATION.md`) decides whether UI/render contention is actually the cause; if it is not (e.g. audio-thread or device-buffer limits), this mode would not help. Risks: added complexity; a governor that reacts to its own effects; extra state to test.

## 6. Recommended work package
"S02-B0 Load governor" as a prerequisite to S02-B waveforms (so waveform drawing is born governed), limited to the console surfaces; any change to the existing DJ-tab drawing is a separate decision.
