# S02-B0 R7 – TD-032 memory-drift investigation

Date: 2026-12-29. Isolated build of the working tree (no diagnostic code), throwaway profile, four generated-tone decks (no stems), VDJ preview + simulated audience (view **live** in every sample; recorded per sample), user's own app running throughout. Windows only. Raw data (local): `docs/testing/s02/b0/memory_runs.json` (idle, warm-up, MEM-02/03, MEM-04..06) and `memory_runs_part2.json` (MEM-07..10). Scripts: `docs/testing/s02/scripts/mem_b0.mjs`, `mem_b0b.mjs`.

The first script run crashed at MEM-07 (my `output.stop()` call never resolved in the harness); MEM-07..10 were re-run in a second session with a timeout around the call (so MEM-07..10 follow a fresh 90 s warm-up, not MEM-04..06). Not a product finding; the cause of the unresolved promise was not investigated.

## Method
Per process type (browser / renderer / GPU / utility) working set and private memory every 15 s (process tree of the launched app only), `Runtime.getHeapUsage`, `Memory.getDOMCounters` (nodes, JS event listeners). After each phase a **forced GC** (`HeapProfiler.collectGarbage`) and a re-sample; forced-GC numbers are reported separately and never mixed with the natural series.

## Results
| Phase | Working set (total) | Natural JS heap | After forced GC: JS heap / DOM nodes / listeners |
|---|---|---|---|
| MEM-01 idle, 5 min (no decks, VDJ closed) | 1,034 → 1,004 MB (band 1,002–1,034), −1.8 MB/min | 13.5 → 13.0 MB | 12.2 MB / 1,983 / 506 |
| Warm-up 4 decks + VDJ + audience, 2 min | 1,677 → 1,695 MB | 25 MB | 18.9 MB / 2,731 / 699 |
| MEM-02 console hidden, 10 min | band 1,592–1,721 MB; 1st-half mean 1,684, 2nd-half 1,686; post-GC 1,605 | 21 → 38 MB (sawtooth) | 18.8 MB / 2,731 / 697 |
| MEM-03 console visible (4 decks), 10 min | band 1,629–1,732 MB; 1st-half 1,708, 2nd-half 1,723; post-GC 1,620 | 19 → 32 MB | 19.1 MB / 2,886 / 707 |
| MEM-04 console open/close ×150 | 1,689 → 1,709 MB | 31.7 → 43.8 MB | 19.1 MB / 2,731 / 697 |
| MEM-05 collapse/expand ×150 | 1,687 → 1,712 MB | 43 → 27 MB | 19.1 MB / 2,731 / 697 |
| MEM-06 VDJ look changes ×40 | 1,796 MB (renderer 931) | 32.9 MB | 29.4 MB / 2,739 / **1,026** |
| MEM-07 audience stop/start ×4 (part 2) | 1,642 MB | 26.8 MB | 19.9 MB / 2,723 / 695 |
| MEM-08 track reload ×25 (part 2) | 1,696 MB | 32.4 MB | 19.1 MB / 2,712 / 695 |
| MEM-09 quality profile ×20 (part 2) | 1,643 MB | 43.5 MB | 19.1 MB / 2,716 / **763** |
| MEM-10 tail 4 min after churn (part 2) | band 1,566–1,714; post-GC 1,603 | 19 → 49 MB | 19.2 MB / 2,723 / 697 |

MEM-04..09 produced a single before/after sample each (the churn action outlasts the sampling window), so slopes printed in the raw JSON for those phases are meaningless and are **not** used.

## Findings
1. **No unbounded growth was observed.** Across about an hour the total working set oscillates in a 1,590–1,730 MB band with the workload on; the post-GC floor is stable at ≈1,600–1,620 MB from the first warm-up to the end of the churn (1,591 → 1,605 → 1,620 → 1,603). The "≈100 MB over 10 minutes" in TD-032 matches the **ramp-up and the GC sawtooth** (renderer 750 MB after GC vs up to 860 MB natural), not a leak.
2. **DOM node and listener counters inflate between collections and return to the same baseline after GC** (2,723–2,731 nodes, ≈697 listeners in all but two phases). Before GC they reach 10,000 nodes / 4,400 listeners with the console hidden, so these raw counters must not be read as leaks.
3. **Two phases left listeners above baseline after a forced GC:** 1,026 after 40 VDJ look changes and 763 after 20 quality changes. Both returned to 697 in the later tail phases, so they look like objects that are collected a little later, not a permanent leak; **not proven** (one forced GC only).
4. **Idle app:** flat (−1.8 MB/min). The idle ~1 core CPU part of TD-032 was *not* investigated in this work package.
5. **Console effect:** visible console ≈ +15 MB (post-GC 1,620 vs 1,605) and ≈ +35 MB on the natural mean (1,723 vs 1,686) over hidden; 150 open/close and 150 collapse/expand cycles left the post-GC state identical to baseline (nodes, listeners, JS heap). No console-attributable leak found.
6. **Per-process split (end of steady phases):** browser ≈ 223 MB, utility ≈ 226 MB (both flat to ±1 MB), GPU ≈ 390–400 MB (flat, slightly negative slope), renderer 760–870 MB: all variation is in the renderer.
7. The audience view was `live` in every sample of every phase; the earlier harness "failsafe" artefact did not recur with the anti-throttling flags.

## Limits
Windows only; generated tone decks, **no stems** (stems add ≈ 5 GB resident, S02_B0_EXTENDED_BASELINE); one hour, not a multi-hour soak (BL-07 proper is still outstanding); a single repetition; native/GPU private memory beyond the per-process totals not broken down; the user's other running app shares the machine.

## Recommendation
TD-032 memory part: downgrade from "growth unattributed" to **"bounded, GC-sawtooth + ramp"**; no remediation proposed. Keep a multi-hour soak (with stems) as a later validation item before the S02-B waveform work ships. Residual listeners after VDJ look/quality changes: re-check in the soak. No code changed for this item.
