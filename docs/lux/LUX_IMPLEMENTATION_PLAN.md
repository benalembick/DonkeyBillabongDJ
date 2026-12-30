# Implementation plan (approved; LUX-02 started 2026-12-30)

## Before LUX-02

| Item | State at LUX-01A |
|---|---|
| Discovery documentation committed | Done |
| Screenshots of the current UI ([screenshots/current](screenshots/current)) | Done |
| Runtime performance baseline | Partial, no soak (owner chose to skip the rest): [performance baseline](LUX_PERFORMANCE_BASELINE.md) |
| Laser safety wording (D-02) | Done on `lux/redesign`, not yet in `main` |
| Performance Keys WP19 and Projection Mapping committed (D-10) | Done: released as 0.1.88; LUX branch rebased onto it |

## Design rules that apply to every package

- The ten mockups are the visual contract; the traceability matrix is the preservation contract. A package fails if
  either is unmet.
- Screens and states with no mockup (editors, dialogs, empty, disconnected, error, narrow layouts) use the same
  visual language. Nothing is dropped for lack of a mockup.
- **Height is the tightest constraint.** At 1280×720 the current Lighting body is 505 px tall: app header, tabs and
  Launchpad strip use about 215 px. LUX-02 must compact this chrome before any panel layout is judged. Tab labels
  already truncate at 1920, and Fixtures overflows horizontally at 1280.
- DJ Integration panels for VDJ Colour Sync, Performance Keys and Unified Show Control must show live state and offer
  operational controls (enable/disable, select, take or release, recover) through the existing services. Authoring
  stays in VDJ Studio and Performance Keys.
- No screen may claim a sensed physical state.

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
