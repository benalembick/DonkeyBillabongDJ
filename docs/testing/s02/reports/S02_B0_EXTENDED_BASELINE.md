# S02-B0 R8 – completed extended performance baseline

Date: 2026-12-28. Adds the scenarios the S02-0 baseline could not run. **Historic results are unchanged** (`S02_EXTENDED_BASELINE.md`, retained: BL-01/02/03/05/06/08/09/12 – single runs, ~45–67 s each). Everything here is **new** and uses a different, stricter method, so the two sets are **not directly comparable** (S02-0 started the four key-locked decks together – see §4; B0 staggers starts).

Common conditions: isolated build `iso_state` (the S02-A tree + B0 view-model changes; no diagnostic code), throwaway profile, generated/test WAVs, simulated audience display (no physical second screen), Windows 11, Electron 44.4.5. **The user's own instance of the app was running throughout** (CPU/underrun figures include that contention). CPU = whole Electron process tree as % of one core. Each phase: 15 s settle + 45 s measurement; scripts `bl_b0.mjs`, `bl12_ab.mjs`. Stems: the isolated profile separated the test WAV once (htdemucs model read from the installed app's models folder via `DBDJ_STEMS_MODEL_PATH`, read-only; 164 s), then all four decks used the cached stems (this is why the working set is ≈ 6.5 GB in `bl_b0` – stems resident).

## 1. New scenarios (`bl_b0.mjs`, two repetitions in sequence)
| Scenario | rep | secs | CPU % | working set MB | underrun events (duration) | clock stalls | VDJ preview fps | audience fps |
|---|---|---|---|---|---|---|---|---|
| BL-04 4 decks + stems (no key lock, no VDJ) | 1 | 49 | 174.1 | 6459 | 9 (82.9 ms) | 1 | – | – |
| KL-09/10 4 decks + stems + key lock (staggered starts, no VDJ) | 1 | 46 | 190.4 | 6478 | 0 (0 ms) | 0 | – | – |
| BL-10 4 decks + stems + VDJ preview + live audience | 1 | 55 | 126.1 | 6624 | 20 (194.4 ms) | 1 | 44.4 | 26.544 |
| BL-12 combined: 4 decks + stems + key lock + VDJ preview + audience + Mini DJ console open | 1 | 52 | 175.5 | 6664 | 1968 (20678.8 ms) | 9 | 41.089 | 23.556 |
| BL-07b audience live, operator NOT on the VDJ tab (closest to 'no main preview'; 4 decks, no stems) | 1 | 57 | 120.1 | 6650 | 8 (78.4 ms) | 0 | 39.644 | 24.744 |
| BL-11 Auto DJ + VDJ preview + audience (2 decks via Auto DJ, no stems) | 1 | 46 | 104.7 | 6561 | 0 (0 ms) | 0 | 60.011 | 30 |
| BL-04 4 decks + stems (no key lock, no VDJ) | 2 | 47 | 91.4 | 6596 | 0 (0 ms) | 0 | 59.989 | 0 |
| KL-09/10 4 decks + stems + key lock (staggered starts, no VDJ) | 2 | 46 | 120.9 | 6590 | 5 (49.5 ms) | 0 | 59.989 | 0 |
| BL-10 4 decks + stems + VDJ preview + live audience | 2 | 47 | 114.4 | 6605 | 18 (171.4 ms) | 1 | 47.8 | 0 |
| BL-12 combined: 4 decks + stems + key lock + VDJ preview + audience + Mini DJ console open | 2 | 48 | 162.2 | 6608 | 1555 (16142.3 ms) | 8 | 42.622 | 0 |
| BL-07b audience live, operator NOT on the VDJ tab (closest to 'no main preview'; 4 decks, no stems) | 2 | 46 | 97.8 | 6604 | 0 (0 ms) | 0 | 59.956 | 0 |
| BL-11 Auto DJ + VDJ preview + audience (2 decks via Auto DJ, no stems) | 2 | 48 | 97 | 6543 | 0 (0 ms) | 0 | 60 | 0 |

**Repetition 2 caveat:** the audience output was **not live in any repetition-2 phase** (audience fps 0; it was live in repetition 1). I did not investigate why (it followed BL-07b, where the operator leaves the VDJ tab). So rep-2 rows for BL-10/BL-12/BL-11 describe the *preview* (or Auto DJ) without a live audience; only rep 1 includes the audience. BL-07b: the operator left the VDJ tab but the audience kept rendering (24.7 fps) in rep 1 – the closest available to "audience without the main preview" (**BL-07 proper is still blocked: no existing control disables the operator preview while VDJ Studio is open**).

## 2. Attribution runs for the combined workload (`bl12_ab.mjs`, 3 rounds, rotating)
A = 4 decks + stems + key lock (starts 650 ms apart) + VDJ preview + **live** audience, console **closed**; B = same, console **open** (all decks); C = same decks, no VDJ at all (audience stopped, operator on another tab), console closed.
| Phase | round | secs | CPU % | working set MB | underrun events (duration) | stalls | VDJ fps | audience fps |
|---|---|---|---|---|---|---|---|---|
| r1 A | 1 | 62 | 169.7 | 1949 | 1694 (17827.9 ms) | 7 | 55.822 | 29.889 |
| r1 B | 1 | 56 | 113.7 | 1979 | 0 (0 ms) | 0 | 45.2 | 28.678 |
| r1 C | 1 | 46 | 73.2 | 1779 | 0 (0 ms) | 0 | 60.011 | – |
| r2 A | 2 | 46 | 85.2 | 1952 | 0 (0 ms) | 0 | 60.011 | 30.167 |
| r2 B | 2 | 46 | 93.2 | 1995 | 0 (0 ms) | 0 | 60.044 | 30.167 |
| r2 C | 2 | 47 | 81 | 1764 | 0 (0 ms) | 0 | 60.044 | – |
| r3 A | 3 | 48 | 136.7 | 1958 | 0 (0 ms) | 0 | 58.322 | 30.056 |
| r3 B | 3 | 54 | 129.5 | 1969 | 0 (0 ms) | 0 | 40.133 | 28.144 |
| r3 C | 3 | 47 | 103.1 | 1788 | 0 (0 ms) | 0 | 38.5 | – |

Summary of the 3 × 3: **A (console closed): 1694 / 0 / 0 events; B (console open): 0 / 0 / 0; C (no VDJ): 0 / 0 / 0.** The single bad phase was the first one after start-up with the console *closed*. The console is therefore not the cause of the BL-12 underruns, and these runs do not show any effect of the console; the large counts in `bl_b0` BL-12 (1,968 and 1,555 events) are the same intermittent regime, not a console effect.

## 3. Reading the numbers
* **Underruns are bimodal, not graded**: a phase is either clean (0–20 events) or in the failing regime (hundreds to ~2,000 events ≈ 5–20 s of missed 10 ms buffers in 45–60 s). Of the 13 key-locked four-deck phases in this baseline (staggered *natural* starts) 3 were in the failing regime (BL-12 ×2, A r1); in the earlier key-lock pass 3 of 6 were – not explained by grain-boundary proximity: a 14-trial randomised-start probe (key-lock profile, Exp. 4) found failures that proximity did not predict; the cause of the natural-start failing regime is **unexplained** in `S02_B0_KEY_LOCK_PROFILE.md` (forced four-way coincidence of the key-lock grain clocks is a proven cause; natural failures are not explained by it).
* Stems alone (BL-04) and stems with VDJ (BL-10) produced 0–20 events (≤ 0.2 s): low-level noise, similar to the S02-0 baseline's BL-06/08 values.
* Auto DJ with VDJ (BL-11): 0 events in both repetitions, one transition (forced skip) inside each window.
* Variability is the main finding: identical configurations differ by three orders of magnitude between runs. **Medians over 2–3 runs are not meaningful for the failing regime; report ranges.**

## 4. Status of every baseline scenario
| ID | Scenario | Status |
|---|---|---|
| BL-01, 02, 03, 05, 06, 08, 09, 12 (S02-0) | idle … combined | historic single runs retained; BL-05/06/08/09 re-explained by the grain-phase finding (S02-0 started four key-locked decks together, the worst alignment) |
| BL-04 | 4 decks + stems | **done** (2 reps): 9 / 0 events |
| KL-09/10 | 4 decks + stems (+ key lock) | **done** (2 reps): 0 / 5 events (stems + key lock, staggered) |
| BL-07 | audience without the operator preview | **blocked** (no control); closest equivalent BL-07b done (rep 1 valid: 8 events; rep 2 audience not live) |
| BL-10 | 4 decks + stems + VDJ | **done**: 20 events (rep 1, audience live) / 18 (rep 2, preview only) |
| BL-11 | Auto DJ + VDJ | **done** (2 reps): 0 / 0; Auto DJ drove two decks and one forced transition per window (3 tone tracks) |
| BL-12 | combined live workload | **done, clarified**: defined as 4 decks + stems + key lock + VDJ preview + live audience + console open; 1,968 / 1,555 events in `bl_b0`; attribution runs show it is the intermittent regime (§2) |

## 5. Metrics unavailable / not measured (no estimates made)
GPU utilisation and GPU memory (not exposed to the renderer or to the harness), `renderCapacity` / audio processing time (null on this Electron build), per-process CPU split, main-thread responsiveness other than the existing > 30 ms clock-stall counter, IPC activity, VDJ output fps beyond the app's own `fps`/`measured` values. No physical second display, no real audience TV, no macOS.

## 6. Limitations
Single machine; another instance of the app running; single measurement windows of 45–62 s; test material is synthetic tones and one 90 s test WAV (not a real library); stems cached from one track used on all four decks; audience is a simulated display.
