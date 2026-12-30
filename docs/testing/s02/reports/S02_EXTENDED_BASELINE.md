# S02 – extended performance baseline

Date: 2026-12-28. Raw data: `docs/testing/s02/extended-baseline/extended-baseline.json` (local, uncommitted). The original S02-0 baseline (`docs/testing/s02/baseline/baseline.json`) is **preserved unchanged**; see "Correction" below.

## Conditions
* Hardware: Intel Core Ultra 7 165U (12 cores / 14 threads), 31 GB RAM, Intel integrated graphics (driver 32.0.101.8991), Windows 11 Pro 10.0.26200.
* Build: isolated production build of the working tree (v0.1.79 + S02-A) in `iso_cv2a`, throw-away user-data folder, `DBDJ_AUDIENCE_SIM=1` (simulated 960×600 audience display on the single physical monitor). **No physical second display, TV or projector. The user's own copy of the app was running at the same time**, which adds noise.
* Audio: one 90 s, 124 BPM test WAV on every deck, default output device, same material in every phase. Console hidden (its default).
* Each phase ran ≈ 45–67 s (the sampling loop adds a few seconds); one run per phase (no repeats here; repeats are in the underrun investigation).

## Metrics (units)
| Metric | Meaning |
|---|---|
| App CPU | all Electron processes (main, renderers, GPU) summed, **% of one core** (e.g. 150 % = 1.5 cores busy); not GPU time |
| Working set | summed process working set, MB |
| Underrun events / ms | Chromium `AudioContext.playbackStats.underrunEvents` / `underrunDuration` delta during the phase: glitches reported by the **audio output service**. *Whether each one is audible was not independently confirmed* (no loopback recording was made) |
| Clock stalls ≥ 30 ms | the app's own detector: audio clock advanced ≥ 30 ms less than wall clock |
| VDJ preview fps / audience fps | mean of the app's own measurements (preview = operator renderer rAF; audience = measured by the audience renderer) |
| Unavailable | GPU utilisation and GPU memory (no safe counter); renderer-only memory; main-thread responsiveness; IPC volume; `renderCapacity` (returned null on this Electron build) – reported as unavailable, not estimated |

## Results
| ID | Scenario | App CPU % | WS MB | Underrun events | Underrun ms | Stalls ≥30 ms | Preview fps | Audience fps |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| BL-01 | Application idle (DJ tab, nothing loaded) | 103.9 | 980 | 0 | 0 | 0 | n/a | n/a |
| BL-02 | Two-deck playback | 126.2 | 1,318 | 1 | 10 | 0 | n/a | n/a |
| BL-03 | Four-deck playback | 183.7 | 1,523 | 0 | 0 | 0 | n/a | n/a |
| BL-05 | Four decks + key lock | 152.0 | 1,425 | **470** | **4,528** | 9 | n/a | n/a |
| BL-06 | VDJ preview only (deck A playing, key lock still on, Cosmic Dust) | 98.3 | 1,520 | **120** | **1,239** | 3 | 36.9 | – |
| BL-08 | VDJ preview + audience output (Standard profile) | 121.7 | 1,669 | 73 | 757 | 2 | 42.6 | 24.0 |
| BL-09 | Four decks (key lock) + VDJ preview + audience | 110.4 | 1,683 | 14 | 136 | 0 | 55.0 | 28.0 |
| BL-12 | Combined: four decks + key lock + VDJ + audience + two look switches | 84.0 | 1,663 | 0 | 0 | 0 | 60.0 | 30.0 |

Not run (with reasons): **BL-04 / BL-10 (stems)** – needs separated stems for a library track; the isolated profile has no stem cache and the user's library/tools must not be used. **BL-07** (audience output without operator preview) – no existing control disables the operator preview while VDJ Studio is open (the closest case is leaving the VDJ tab, covered in the underrun investigation). **BL-11** (Auto DJ + VDJ) – needs library tracks; the user's library must not be touched.
Also not measured: GPU, per-process CPU table, main-thread responsiveness, IPC rate, memory growth over time (each phase ≈ 1 min). The stem DSP micro-benchmark was run separately: 2 decks + key lock 484 µs, 4 decks + key lock 850 µs (limit 1,600), 4 decks no key lock 141 µs per 128-frame quantum (isolated, passes).

## What the data says (and does not)
1. **The idle app uses about one full core** (BL-01) with nothing loaded: UI drawing (deck needles, waveforms, animated UI at 60 fps on integrated graphics) is the largest steady consumer. The S02-A console must be judged against that.
2. **Underruns are intermittent and not monotonic with load.** The heaviest scenario (BL-12) had none; the key-lock scenarios right after enabling key lock (BL-05, BL-06) had the most (470 and 120), then decayed to 73, 14, 0 over the next ≈ 4 minutes with the workload *increasing*. This pattern points to something transient (system activity, the other app instance, device buffer state or key-lock/engine warm-up), **not** to cumulative VDJ load. The cause is not attributed here; see `S02_AUDIO_UNDERRUN_INVESTIGATION.md`.
3. Audience fps was 24–30 at Standard (30 fps target); preview 37–60 fps.

## Correction to the original S02-0 baseline
The original run (`baseline.json`) recorded audience-phase "underrunMs: 0" because the script read a non-existent field name (`underrunMs`; the real field is `underrunDurationMs`). The **event counts in the original table were correct**; the **duration column was wrong (should not be read as 0 ms)**. The file is kept as recorded; this report and `S02_AUDIO_UNDERRUN_INVESTIGATION.md` use the corrected field.
