# S02-B0 R5 – four-deck key-lock processing profile

Date: 2026-12-28. Investigation only: **no DSP, scheduling, buffer or engine change was made to the product.** The only code that differs from the product is a two-message diagnostic patch (`klProbe`, `klAt`) compiled into a throw-away build in the scratchpad (`iso_probe`) for experiment 3; it was never part of `src/`, a commit or `dist/`. Scripts: `docs/testing/s02/scripts/kl_profile.ts`, `r1_live.mjs`, `kl_phase_exp.mjs`. Raw data: `docs/testing/s02/b0/` (local only).

## 1. Architecture (from the source, not assumed)
| Concern | Where | Facts |
|---|---|---|
| Per-deck real-time player | `src/audio/deck-processor.ts` (AudioWorklet `dbdj-deck`, one node per deck, up to 4) | 4-point Hermite varispeed player; stems mixed in the same `process()`; no allocation in `process()`; no imports. |
| Key lock | same file, "KEY LOCK (WSOLA)" | Two Hann-windowed grains read the source at original speed; grain length `KL_GRAIN_S = 42 ms` (half-grain `H = 1008` samples at 48 kHz = **21 ms ≈ 7.9 render quanta**). At every half-grain boundary `klAlign()` runs a **normalised cross-correlation search** (±`KL_SEARCH_S` = 9 ms, coarse step 2 then ±1 fine; correlation on every 4th sample, `KL_CORR_STEP = 4`) to pick the best start of the new grain. |
| Anchoring | `klPhase` is reset to 0 when key lock is (re)anchored: key lock switched on, after a seek/scratch (`klActive=false`). | The boundary clock of each deck is therefore set by *when* it was started/anchored. |
| Scheduling/mixing | `WebAudioEngine.ts` builds one worklet per deck, sums to the master graph; Chromium renders in 128-frame quanta (2.667 ms at 48 kHz) on one audio thread. | All decks, VDJ-independent, share that single audio-thread budget. |
| Diagnostics | `AudioContext.playbackStats` (device-level), clock-stall detector. `renderCapacity` is **null** on this Electron build (44.4.5 / Chromium 152), so no per-quantum processing time exists in the running app. | |
| Stems | `stemsRegion` Int16 data posted to each worklet; mixed in `process()` | cost is small (see §3). Separation itself runs in a worker, off the audio thread. |

## 2. Experiment 1 – offline per-quantum cost of the real worklet (3 repetitions each)
Method: the product's own `tests/helpers/workletHarness` loads the real `deck-processor.ts` with a fake worklet scope; each 128-frame quantum is timed (`performance.now`, µs) for 25 s of synthetic music-like material (tones + noise + kick pulses so the correlation does real work; it early-outs on silence). Single-threaded Node, JIT warmed for 2 s. **Absolute times are for this CPU in Node, not the real audio thread; ratios and the shape of the distribution are the finding.** Budget per quantum = 2,667 µs.

| Scenario | mean µs / quantum (3 reps) | p99 µs | worst quantum µs | quanta over budget (of 9,375) |
|---|---|---|---|---|
| 1 deck, key lock off | 4.0 / 3.7 / 3.6 | 7–12 | ≤ 391 | 0 |
| 1 deck, key lock on | 155 / 154 / 146 | 1,235–1,289 | ≈ 4,000 | 1–2 |
| 2 decks, off | 7–8 | 31–34 | ≤ 1,967 | 0 |
| 2 decks, on (started together) | 298 / 302 / 325 | 2,460–2,729 | 5,300–7,450 | 26 / 40 / 145 |
| 4 decks, off | 17–32 | 74–146 | ≤ 7,047 (warm-up outliers) | 1–5 |
| **4 decks, on, started together** | **582 / 599** (3rd rep contaminated by a GC pause) | **4,813 / 4,971** | 9,500 | **1,190 / 1,190 / 1,229** |
| 4 decks, on, neutral tempo (0 %) | 537 / 563 / 563 | 4,485–4,635 | 8,500–11,700 | 1,190 ×3 |
| 4 decks, on, +8 % | 594 / 579 / 597 | 4,887–4,996 | 10,800–13,500 | 1,190 ×3 |
| **4 decks, on, starts 2 quanta apart** | 599 / 592 / 586 | **1,496–1,596** | ≤ 6,700 (one 17 ms JIT/GC outlier) | **6–14** |
| 4 decks, on, starts 3 quanta apart | 601 / 585 / 606 | 1,483–1,608 | ≤ 4,800 | 3–12 |
| 4 decks, stems, key lock off | 137–143 | 336–383 | ≤ 4,009 | 0–1 |
| 4 decks, stems, key lock on (started together) | 822 / 887 (1st rep 2,719, JIT/GC) | 5,268–6,195 | 11,900–21,500 | 1,190–1,521 |

Findings from experiment 1 (confirmed on the real worklet code):
1. **Key lock costs about 40× the CPU of plain playback** (mean ≈ 150 µs vs ≈ 4 µs per deck per quantum).
2. **The cost is bursty, not smooth.** The median quantum costs ~20 µs; one quantum in ≈ 7.9 per deck costs ≈ 1.2–1.3 ms (the alignment search). One deck alone peaks at ~48 % of a quantum's budget.
3. **If the boundaries of several decks fall in the same quantum their searches add up in that one quantum**: four coincident decks need ≈ 5 ms inside a 2.67 ms quantum, every grain, i.e. 47 times a second. Mean cost is identical when the boundaries are spread (≈ 590 µs, 22 % of real time) but the worst quantum drops from ≈ 5 ms to ≈ 1.5 ms and over-budget quanta from 1,190 to 3–14.
4. **Tempo does not matter**: neutral (0 %), +4 % and +8 % cost the same. At 0 % tempo "the grains line up exactly" (source comment), yet the search still runs – a clear optimisation target (see §6).

## 3. Experiment 2 – live app, isolated build, counter-based (single pass, 46–57 s per phase)
`r1_live.mjs`; pure tones, one frequency per deck; throwaway profile; the user's own app instance was running concurrently; no audio capture (see the audibility report). `underrun events` = `AudioContext.playbackStats` delta.

| Phase | CPU (% of one core) | working set MB | underrun events (ms) | clock stalls |
|---|---|---|---|---|
| 1 deck, KL off | 112 | 1,195 | 0 | 0 |
| 1 deck, KL on | 160 | 1,204 | 7 (70) | 0 |
| 2 decks, off | 162 | 1,328 | 0 | 0 |
| 2 decks, on | 159 | 1,325 | 0 | 0 |
| 4 decks, off | 167 | 1,500 | 0 | 0 |
| **4 decks, on** | 208 | 1,532 | **533 (5,271)** | 5 |
| 4 decks, on, +tempo | 183 | 1,514 | 0 | 0 |
| **4 decks, on + VDJ preview** | 138 | 1,615 | **589 (5,994)** | 4 |
| **4 decks, on + VDJ preview + live audience** | 150 | 1,768 | **685 (6,966)** | 7 |
| 4 decks, off (VDJ + audience active) | 96 | 1,734 | 0 | 0 |
| 4 decks, on (VDJ + audience active) | 128 | 1,772 | 0 | 0 |
| 4 decks, on, +tempo (VDJ + audience active) | 128 | 1,776 | 0 | 0 |

(An earlier 2-deck smoke run of the same harness produced 203 and 71 events; this pass's 2-deck phases produced 0.) Identical configurations gave opposite results (4 decks key-locked: 533 / 589 / 685 events in three phases, **0 / 0 / 0** in the next three with VDJ and audience still running), so the presence of VDJ/audience does **not** decide the outcome, and the outcome is not a property of "four key-locked decks" alone. Something that varies run to run does. Experiments 3 and 4 examine it.

## 4. Experiment 3 – controlled causal test (isolated diagnostic build)
Four key-locked tone decks, 30 s measurements, 12 trials in rotation. A debug message let the harness read each worklet's grain phase (`klProbe`) and set it (`klAt`) so the four grain boundaries could be forced **together (C)** or **spread evenly across the grain (S)**; **U** = untouched natural start; **N** = key lock off (control).

| Trial | N | U | C | S |
|---|---|---|---|---|
| 1st rotation | 0 | 0 | **1,003 events (9.8 s)** | 0 |
| 2nd rotation | 0 | 0 | **633 (6.3 s)** | 0 |
| 3rd rotation | 0 | 0 | **579 (5.8 s)** | 0 |

Probed boundary spread (smallest arc containing all four boundaries): U 3.9–4.8 quanta, S 5.9 quanta (when forced), C 0 (confirmed by probe).
* **Forcing the four boundaries into the same quantum produced underruns in 3 of 3 trials; every other condition (9 trials) produced none.** This matches the offline prediction (4 × 1.3 ms in one quantum) and the observed rate: ≈ 600–1,000 events in 30 s against a theoretical 1,400 grain boundaries, each event ≈ 10 ms.
* **Caveat – contrary runs:** an earlier 3-trial smoke run of the same script (U, C, S, 12 s each) gave U = 627 and S = 557 events and C = 0. It happened while the machine was otherwise unloaded as far as I can tell, but I cannot explain it; it shows **a second, unidentified failure regime exists** (system-level: it came with 6 clock stalls and 230–257 % CPU). So coincident boundaries are **sufficient** to cause underruns in this setup, but I have **not** shown they are **necessary**.
* Sample size is small (3 per condition) on one machine with another app instance running.

## 4b. Experiment 4 – randomised natural starts (isolated diagnostic build, 14 trials, no VDJ)
To test whether *natural* failures are explained by grain-boundary proximity, 14 trials started the four key-locked tone decks with random 0–24 ms gaps between starts and probed the boundaries 6 s later (smallest gap between any two boundaries, and the maximum number of boundaries sharing one 128-frame bin).

| Result | Trials |
|---|---|
| Failing regime (790 / 747 / 928 events in 30 s, 5–7 clock stalls) | 3 of 14 (trials 1, 4, 9) |
| Clean (0–1 events) | 11 of 14 |

**The proximity metric did not predict which trials failed:** failing trials had smallest gaps of 0.75, 0.13 and 0.63 quanta; clean trials had 0.13 (four of them, one with three boundaries in a bin), 0.63, 0.75 (four) … 1.5. Two or even three nearly coincident decks were clean in this unloaded setup; only all four forced together failed (Exp. 3). Failing trials showed **lower** CPU (190–220 %) than clean ones (235–265 %) and **5–7 main-thread stalls of > 30 ms (≈ 2 s in total)**, i.e. the *whole process* was starved, not only the audio thread.

**Conclusion (corrected):** coincident grain boundaries are a *demonstrated sufficient cause* of key-lock underruns; they are **not** shown to explain the failures that occur with natural starts (≈ 20–40 % of four-deck key-lock runs in this environment, in several separate experiments). That second regime is **unexplained**. Candidate causes, none tested: OS scheduling / power throttling of a background Electron process, competition from the other app instance that was running, GC or other main-thread work stalling the audio service, or a Chromium audio-service state that persists once a deadline is missed. A cheap next experiment (not run): repeat the 14 trials with the process priority raised and the window in the foreground, and with the other app instance closed.

## 5. What this means for live use (hypotheses marked)
* Exact coincidence is plausible whenever several decks' key lock is **anchored in the same quantum**: key lock switched on for several playing decks by one action (macro, Launchpad page, remote), several decks started together by a script or a sync-start, or any code path that calls the same engine function in one tick. A human starting decks seconds apart makes four-way coincidence unlikely (≈ (1/7.9)³ ≈ 0.2 % for four random phases). **Hypothesis, not measured in a real performance.** The harness itself (S02-0 baselines, the CP1 console comparison) started all four decks within milliseconds, which explains why those runs were so often in the failing regime – and the console comparison's "noise" (23 / 1 / 58 events).
* When it does happen, the symptom is a repeating 47 Hz series of ~10 ms drop-outs – very likely audible as a buzz (not confirmed by capture; see the audibility report).
* The existing stem-mix perf test (`tests/perf/stem-mix.perf.test.ts`) starts all decks together (the worst phase alignment) but reports the **mean** µs per quantum over 5 s (850 µs against a 1,600 µs limit); the mean hides the burst (peak ≈ 5 ms). It is a *throughput* check, not a *deadline* check, and its load sensitivity comes from Node wall-clock timing sharing a CPU with other test workers. It does **not** predict runtime underruns (it passes while the live coincident case fails). The threshold was not changed and the failure behaviour not suppressed.

## 6. Hotspots and optimisation opportunities (none implemented)
| # | Opportunity | Evidence | Complexity | Risk |
|---|---|---|---|---|
| 1 | **Decorrelate the decks' grain clocks** (e.g. offset each deck's initial `klPhase` by deckIndex × H/4 or a random offset when it anchors) | Exp. 1 (p99 4.9 → 1.5 ms) + Exp. 3 (C fails, S clean) | Low (a few lines at the anchor point) | Low: changes only *when* grains are cut, not how; needs the key-lock regression tests and a listening check; per-deck windows must still sum to unity (they do for any phase). |
| 2 | Skip the alignment search when the effective ratio is 1 (neutral tempo, no pitch shift): grains already line up | Exp. 1: neutral costs the same as +8 % | Low | Low-medium: must be bit-exact with today's neutral output; hysteresis around 1.0. |
| 3 | Spread each search over several quanta (decide the next grain's start during the previous half-grain; evaluate 1/8 of the candidates per quantum) | Peak ÷ ~8 at equal mean | Medium | Medium: latency of the decision, state machine, glitch risk on tempo changes. |
| 4 | Make the search itself cheaper: pre-mixed mono buffer (avoid `left+right`, rounding and bounds checks per read, `mono()` is called ≈ 55,000 times per alignment), coarser-to-finer hierarchy, or FFT correlation | Profile: all cost is in `klAlign`/`klScore`/`mono` | Medium | Medium: audio-quality regression; memory for the mono buffer. |
| 5 | Add a **peak/p99-per-quantum** perf test next to the mean-based one (do not change the existing thresholds) | §5 | Low | None |
| 6 | Expose a per-quantum worklet timing counter (diagnostic builds only) because `renderCapacity` is unavailable | §1 | Low | Must stay out of the production worklet |

Estimated gain: #1 alone removes the coincident failure mode at zero CPU cost; #2 removes ~all key-lock cost at neutral tempo (decks that are beat-synced to the master sit near 0 % only when their tracks share a tempo, so how common this is in practice is not measured); #3/#4 reduce cost at any tempo.

## 7. Proposed remediation work packages (need approval; not started)
* **KL-A (recommended first):** grain-phase decorrelation (#1) + regression tests + a listening/loopback check. Small, evidence-backed.
* **KL-B:** neutral-tempo shortcut (#2), only if bit-exact; plus a p99-per-quantum perf test (#5).
* **KL-C:** incremental/cheaper alignment (#3/#4) if more headroom is wanted (e.g. for 4 decks + stems at 8 % tempo).
* **KL-D (diagnostic):** developer-only worklet timing counter (#6).

## 8. Items not done / unavailable
* Stems with key lock *live* (KL-09/10) and the VDJ combinations with controlled phases are in the extended-baseline report; `renderCapacity`, GPU load and per-process audio-thread CPU are unavailable.
* Single machine, another app instance running, key lock tested with pure tones and synthetic music (not a real library).
