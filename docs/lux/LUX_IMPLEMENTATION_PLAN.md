# Implementation plan (proposed, not authorised)

## Before LUX-02

1. Commit or park the Performance Keys WP19 and Projection Mapping work; create a LUX branch or worktree from that
   commit.
2. Approve the S2 wording fix (can ship on its own).
3. Record the runtime performance baseline and screenshots of the current tabs.

## Sequence and relative complexity

S < M < L < XL. Relative size and risk, not time.

| Package | Content | Size | Main risk |
|---|---|---|---|
| LUX-02 | Shell, ten tabs, shared header/panels, id aliases, existing components re-mounted unchanged, lazy loading | L | Losing access to a control |
| LUX-03 | Overview (read-only aggregation, navigate-only quick starts) | M | Inventing status |
| LUX-C1 | Review | | |
| LUX-11 | Fixtures & Patch, incl. calibration move | M | Stable ids, address validation |
| LUX-04 | Live Performance | **XL** | Density; two consoles merging |
| LUX-05 | Virtual Stage | M | Renderer performance |
| LUX-C2 | Review | | |
| LUX-06 | Show Studio | L | Editor regressions |
| LUX-07 | DJ Integration with VDJ, Keys, Unified panels and Performance Studio | **XL** | Two UIs over one state; ownership truthfulness |
| LUX-C3 | Review | | |
| LUX-10 | DMX Desk | M | Output correctness |
| LUX-08 | Pixel Studio | S | Launchpad ownership |
| LUX-09 | Laser Studio | L | Safety wording; keeping the editors |
| LUX-C4/C5 | Reviews | | |
| LUX-12 | Academy restyle + search | S (XL if the interactive sandbox is approved) | |
| LUX-13 | Regression, soak, documentation | L | Hardware availability |

**Change from the prompt's order:** LUX-11 moves before LUX-04. Calibration and group editing leave Live
Performance for Fixtures & Patch, so their destination should exist first. LUX-10 then moves ahead of LUX-08/09.
The checkpoint C5 content splits accordingly. Keep the original order if you prefer the review grouping.

## Method per workspace

1. Re-mount existing components under the new tab (no behaviour change), run tests.
2. Restyle and regroup.
3. Tick every matrix row for that workspace; run the isolated app at 1280×720 and 1920×1080; screenshot.
4. Stop at the checkpoint.

A workspace is not done while any of its A/B rows has no reachable control.
