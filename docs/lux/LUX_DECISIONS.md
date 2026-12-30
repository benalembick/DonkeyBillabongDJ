# Decisions and outstanding questions

## Checkpoint approvals

| # | Item | Recommendation |
|---|---|---|
| 1 | Inventory and traceability matrix | Accept as the preservation contract |
| 2 | Navigation | The ten tabs, with the amendments in the discovery report |
| 3 | Preservation plan | Re-mount first, restyle second; no row left without a control |
| 4 | A/B boundary | As in the matrix |
| 5 | Scope C | Exclude or defer all 16 |
| 6 | Integration | Views over existing services; authoring stays in VDJ Studio and Performance Keys |
| 7 | Performance thresholds | As in the performance report, after measuring the runtime baseline |
| 8 | Safety and hardware | Simulation only; no arming by tests; physical sessions approved individually |
| 9 | Sequence | As in the plan (Fixtures & Patch before Live Performance) |

## Decisions

| Id | Question | Recommendation |
|---|---|---|
| D-01 | Where does Performance Studio go? | DJ Integration > Rehearsal & Recording |
| D-02 | Fix the wrong "Allow lasers" safety text now? | Yes, as a separate small change |
| D-03 | How much VDJ region editing inside Lighting? | Summary and fixture assignment; geometry in VDJ Studio |
| D-04 | May the ownership report gain rows for colour sync and unified automation, and a channel inspector? | Yes, read-only; precedence unchanged |
| D-05 | Any Scope C item to approve? | None for this programme. Candidates later: quantity add, lesson sandbox, waveform lane |
| D-06 | Arm button in the shared header? | Yes: disarm in one click, arm as an explicit labelled action |
| D-07 | Retire the "Add widget" container (one widget type)? | Yes, keeping saved config readable |
| D-08 | Add the mockups' header PANIC? | No |
| D-09 | Minimum supported size: 1280×720 layout while the window allows 1024×640? | Design for 1280×720; stay usable with collapsed panels at 1024×640; do not raise the minimum |
| D-10 | How to handle the concurrent sessions? | Finish and commit PK and PM, then LUX in its own worktree |

## Open questions

- Is operator-managed laser mode still your intended production setting? (S1)
- Which DMX hardware will be available for physical acceptance?
- Has the colour mismatch been retested on the physical fixtures since the accurate-colour fix?
- Is a macOS machine available for layout checks?

## Gaps in the supplied material

All ten mockups were received. There is no mockup for: Performance Studio, narrow or collapsed layouts, empty,
disconnected or error states, the Live Performance editors, the step sequencer, stage capture dialogs, Laser
sections other than Overview, and the secondary tabs of DJ Integration and Fixtures & Patch.
