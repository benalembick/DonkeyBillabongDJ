# Phase 6.5C Performance Record

Measured 2026-12-15 on a Dell Latitude 7650, Intel Core Ultra 7 165U, 31.1 GB RAM, Node 24.15. Results are engineering measurements, not universal guarantees.

| Workload | 1k | 10k | 50k | 100k |
|---|---:|---:|---:|---:|
| Snapshot comparison | 1.1 ms | 4.3 ms | 31.3 ms | 72.4 ms |
| Resolved intelligence cold | 10.34 ms | 44.28 ms | 140.11 ms | 408.50 ms |
| Resolved intelligence cached | 0.41 ms | 2.12 ms | 11.02 ms | 27.73 ms |
| Live recommendation worst action | 7 ms | 47 ms | 689 ms | 744 ms |
| Compact mirror prototype build | 1.6 ms | 9.0 ms | 30.7 ms | 52.9 ms |
| Compact mirror prototype initial clone | 0.1 ms | 0.5 ms | 3.1 ms | 7.7 ms |

Prepared validation of 180 tracks measured 1.15 ms. Isolated event evaluation passed its thresholds; cached reads were about 0.04–0.13 ms, while first/wide recomputation remained the expensive path. The full serial performance project is sensitive to machine contention and must not be used to hide regressions by relaxing thresholds.

The compact mirrored-index experiment shows that worker transfer can be cheap when data is intentionally slim and updated incrementally. It is not productionised in this phase: current common-library actions through 10k remain responsive, while a persistent worker would add lifecycle, recovery, duplication and correctness risk. Wide 50k/100k live/event queries remain a focused future optimisation target. Existing workload chunking, caching and playback-aware deferral stay in place.
