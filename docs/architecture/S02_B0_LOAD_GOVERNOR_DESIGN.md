# S02-B0 R4 – Mini DJ Console load governor: design and feasibility

Status: **design only. Nothing is implemented.** Written 2026-12-28 during S02-B0. All thresholds below are placeholders to be set from measurement and approval; none is a production setting.

## 1. Purpose and non-goals
Protect uninterrupted audio by reducing the *presentation* work of the console (waveform and meter refresh, playhead animation, later the VDJ preview) when the machine is under sustained pressure, and restore it gradually afterwards.

It must **not** touch authoritative behaviour: transport, mixer and blackout commands are never delayed, queued or dropped; the on-air/blackout/output status is never hidden; audio algorithms, buffer sizes, photosensitivity thresholds, restricted looks and laser authorisation are out of scope. The governor changes *how often the console draws*, nothing else.

## 2. What already exists (do not duplicate)
| Mechanism | Where | Relevance |
|---|---|---|
| VDJ quality ladder with hysteresis (`QualityController`, `AudienceQualityController`) | `src/vdj/engine/quality.ts` | Adapts **VDJ** resolution/effects from frame time + audio health. The governor must read its state, not compete with it. |
| `AudioHealthProbe` | `quality.ts` | Turns cumulative underrun/clock-stall counters into deltas and re-baselines when the AudioContext is rebuilt. Reusable as the governor's audio signal. |
| Hold-black after 5 consecutive degraded-audio windows | `HOLD_BLACK_AFTER_WINDOWS` | VDJ-only protective action. The console never needs an equivalent. |
| Engine "state" coalescing | `ConsoleStore` (≤ 1 rebuild / 100 ms) | Already bounds structural updates. |
| Visibility gating | `ConsoleStore.setVisible`, hidden/collapsed ⇒ no subscription | Already suspends all work when not visible. |
| `MeterBank` sampling (≤ 1 read per ms per channel) | `core/mixer/meters.ts` | Meters are pulled, so their cost is set by whoever polls. The governor sets the poll rate. |

## 3. Telemetry assessment (measured in S02-A/S02-B0)
| Signal | Available | Reliability for adaptation |
|---|---|---|
| `playbackStats.underrunEvents/Duration` (Chromium) | yes, cumulative | **Real device-level starvation by definition**, but intermittent and bursty (3 identical runs: 21 / 0 / 87 events). Good as a *sustained-rate* signal over seconds; unusable as a single-sample trigger. Resets with the AudioContext (probe re-baselines). |
| Clock-stall detector (`clockStalls`, `clockStallMs`, 30 ms) | yes | Main-thread/timer starvation proxy. Fires rarely; very specific. |
| `renderCapacity` | **null on this Electron build** | Unavailable. |
| GPU utilisation / memory | **unavailable** from the renderer | Unavailable. Do not estimate. |
| Renderer frame time (rAF interval, VDJ `frameMs`) | yes | Reliable for UI jank; already used by the VDJ ladder. |
| Process CPU (`app.getAppMetrics()` in main) | possible, not exposed to the renderer today | Whole-app CPU % of one core is noisy (this machine idles at ~100 %); only a *trend* is meaningful. Needs a new read-only main→renderer value: separate approval. |
| Window/page visibility, minimised | yes | Exact; already gates work. |
| Memory pressure | working set only (main) | Slow signal; not suitable for a fast governor. |
| VDJ quality state / blackout | yes | Exact; read-only input. |

Conclusion: the dependable inputs are **(a) underrun-event *rate* over a window, (b) clock stalls, (c) renderer frame-time p95, (d) visibility, (e) the VDJ ladder's current level.** CPU/GPU are not dependable today.

## 4. Proposed levels (conceptual)
| Level | Console behaviour |
|---|---|
| **Normal** | Configured presentation: waveform up to ~30 fps where sustainable, meters at configured rate, time cell 4 Hz. |
| **Reduced** | Waveform playhead and meters at ≤ 10–15 fps; time cell 2 Hz; static waveform layer unchanged. |
| **Audio Priority** | Waveform playhead/meters ≤ 4 fps or numeric only; any preview paused (shows a "paused for audio" frame, not stale video); animations off. Transport/mixer controls remain fully live. |
| **Recovery** | Step back one level at a time after a quiet dwell; never jump from Audio Priority to Normal. |

The exact frame rates are placeholders. They become real only after the S02-B waveform/meter cost is measured.

## 5. Adaptation rules (proposed, to be tuned from data)
* **Signal window:** evaluate every 2 s over a rolling ~10 s window; ignore the first ~5 s after any of: AudioContext rebuild, deck-mode change, VDJ start/stop, window show (these are known burst triggers – S02-B0 found underruns cluster right after look switches, profile changes, audience start and four-deck key-lock start).
* **Escalate** one level when *either* underrun rate over the window exceeds a threshold *or* clock stalls occur in ≥ N of the last M windows *or* renderer p95 frame time stays above a bound for ≥ K windows. A single sample never escalates.
* **De-escalate** one level after the signals have been clean for a dwell time that is **longer than the escalation window** (suggest ≥ 3×), and only if the VDJ ladder is not currently degrading.
* **Minimum dwell** per level (e.g. 15 s) and a **maximum change rate** (e.g. 1 step / 10 s) to prevent oscillation.
* **Ordering with the VDJ ladder:** the console governor reacts *after* the VDJ ladder has had its window (the VDJ preview is by far the dominant GPU/CPU consumer); it must not trigger the VDJ ladder and must not be triggered by the console's own cost (feedback loop guard: the governor ignores windows in which it changed level).
* **User override:** a "Performance: Auto / Always full / Always light" setting in the console menu, and a visible badge when not at Normal ("Light mode – audio priority"), with a tooltip naming the trigger. Diagnostics panel line: level, last change, trigger, signal values.
* **Never auto-clears** anything safety-related; it has no write path to blackout, assessments or outputs (enforced by interface: the governor receives a read-only `PressureSnapshot` and returns only a `PresentationLevel`).

## 6. Architecture
```
PressureMonitor (read-only inputs: AudioHealthProbe, clock stalls, rAF p95, visibility, VDJ quality)
   -> LoadGovernor (pure state machine: level, dwell, hysteresis; unit-testable with fake clock)
      -> PresentationLevel  ->  console renderers (waveform/meter/time/preview) choose their own cadence
```
* One module in `src/ui/minidj/`, no engine access, no commands, ≤ 1 timer (2 s), none while the console is hidden/collapsed.
* The `ConsoleStore` view is unchanged; only renderers' refresh cadence changes. Commands bypass it entirely.
* Detached-window (S02-E) variant: the same state machine runs in the console window; the main renderer publishes the pressure snapshot (or the console computes its own frame-time p95 and receives the audio counters over the existing MessagePort).

## 7. Expected benefit (honest)
* **Measured so far:** the S02-A console (monitoring only) showed **no measurable underrun difference** from the console being closed vs open (all inside run-to-run noise). The console is not currently a significant load, so a governor would *not* fix the existing intermittent underruns.
* **Future benefit:** S02-B adds ~4 waveform canvases + meters at up to 30 fps; S02-C a live VDJ preview copy. Those are the first console features that could add measurable load. The governor is insurance for them.
* **What it cannot fix:** underruns caused by the audio thread itself (key-lock burst cost – see the key-lock profile) are not presentation-related.

## 8. Risks
* Under-reaction: signals are bursty, so a conservative window may react late. Over-reaction: a transient start-up burst could degrade the console for no reason (mitigated by the settle window).
* Feedback with the VDJ ladder if both react to the same signal (mitigated by ordering + self-change guard).
* Complexity/test surface for a feature whose benefit is unproven until S02-B exists.
* CPU/GPU signals would need a new main→renderer read-only metric (extra IPC surface).

## 9. Testing strategy
Pure state-machine unit tests with a fake clock: single-sample immunity, window logic, dwell, step-wise recovery, oscillation guard, settle windows, self-change guard, override modes. Integration: renderers receive a level and change cadence (fake timers); command latency test proving transport/mixer commands are unaffected at every level; hidden console ⇒ no timer. Live: the `wp32`-style 4-deck key-lock + VDJ + audience run with and without forced "Audio Priority" to quantify the benefit.

## 10. Recommendation
**Do not implement before S02-C.** Instead: (1) design the S02-B waveform/meter renderers so cadence is a parameter (single `refreshHz` input per renderer, defaulting to a constant) – this costs almost nothing and makes the governor a drop-in later; (2) measure S02-B cost with the console visible vs hidden (S02-B performance validation); (3) revisit the governor at CP2 with real numbers. Implement it before S02-C only if the S02-B measurement shows a visible console adds measurable underruns or frame-time pressure, or before any live VDJ preview is added.
