# Decisions and outstanding questions

**Status, 2026-12-30: the owner approved all nine checkpoint items and D-01 to D-10, with the clarifications below.**

## Checkpoint approvals

| # | Item | Approved |
|---|---|---|
| 1 | Inventory and traceability matrix | Accept as the preservation contract |
| 2 | Navigation | The ten tabs, with the amendments in the discovery report |
| 3 | Preservation plan | Re-mount first, restyle second; no row left without a control |
| 4 | A/B boundary | As in the matrix |
| 5 | Scope C | Defer all 16 to [the backlog](LUX_BACKLOG.md); none permanently excluded |
| 6 | Integration | Views over existing services; authoring stays in VDJ Studio and Performance Keys |
| 7 | Performance thresholds | As in the performance report, after measuring the runtime baseline |
| 8 | Safety and hardware | Simulation only; no arming by tests; physical sessions approved individually |
| 9 | Sequence | As in the plan (Fixtures & Patch before Live Performance) |

## Decisions

| Id | Question | Approved |
|---|---|---|
| D-01 | Where does Performance Studio go? | DJ Integration > Rehearsal & Recording |
| D-02 | Fix the wrong "Allow lasers" safety text now? | Yes, as a separate small change |
| D-03 | How much VDJ region editing inside Lighting? | Summary and fixture assignment; geometry in VDJ Studio |
| D-04 | May the ownership report gain rows for colour sync and unified automation, and a channel inspector? | Yes, read-only; precedence unchanged |
| D-05 | Any Scope C item to approve? | None for this programme; all deferred to the backlog |
| D-06 | Arm button in the shared header? | Yes: disarm in one click, arm as an explicit labelled action |
| D-07 | Retire the "Add widget" container (one widget type)? | Yes, keeping saved config readable |
| D-08 | Add the mockups' header PANIC? | No |
| D-09 | Minimum supported size: 1280×720 layout while the window allows 1024×640? | Design for 1280×720; stay usable with collapsed panels at 1024×640; do not raise the minimum |
| D-10 | How to handle the concurrent sessions? | Finish and commit PK and PM, then LUX in its own worktree |

## Owner clarifications (2026-12-30)

| Topic | Decision |
|---|---|
| Contracts | The ten mockups are the visual design contract; the traceability matrix is the functionality preservation contract. Both must be met throughout |
| Scope C | Defer all 16 into a documented backlog |
| Integration | Lighting gives meaningful monitoring and operational controls for VDJ Colour Sync, Performance Keys and Unified Show Control through existing shared services, without duplicating their authoring engines |
| Screens with no mockup | Extend the mockups' visual language to remaining screens, editors, dialogs and responsive layouts. Nothing is removed for being absent from a mockup |
| Laser | Keep the operator-managed architecture, with misleading safety messages corrected. Never imply verified hardware interlocks. Physical testing needs separate approval |
| Hardware | The existing lighting rig, Launchpad MK2 and Behringer UMX25 will be available for acceptance |
| Colour accuracy | Retesting on physical fixtures stays an outstanding acceptance requirement |
| macOS | A Mac is available for later cross-platform testing |

## D-10 state

Performance Keys WP19 and Projection Mapping were released as 0.1.88 (`057b8a6`) on 2026-12-30, and `lux/redesign`
was rebased onto it. At the same time the owner asked to skip the rest of the performance run and start building.

## Gaps in the supplied material

All ten mockups were received. There is no mockup for: Performance Studio, narrow or collapsed layouts, empty,
disconnected or error states, the Live Performance editors, the step sequencer, stage capture dialogs, Laser
sections other than Overview, and the secondary tabs of DJ Integration and Fixtures & Patch.
