# Phase 7B acceptance record

Status: automated acceptance complete; interactive walkthrough blocked by the Windows lock screen

## Isolation and safety

The implementation and verification did not open the user's production library or database. Interactive retry used `DBDJ_SMOKE_TEST=1` and the dedicated disposable profile `.tmp/phase7b-electron-profile`. No controller was connected, no lighting output was armed and the Event Execution Plan service has no playback call path.

## Functional coverage

Focused tests cover:

- schema-1 event migration to schema 2 while preserving historical stage energy as an explicit override;
- planning-only revision changes and preparation-impact stage identification;
- sequential scheduling, explicit gaps/overlaps and fixed/flexible intent;
- interpolated event energy plus inherited and overridden stage objectives;
- immutable confirmed Event Execution Plans, source-staleness detection, version/supersession identity and restart recovery;
- unapproved cross-stage duplicate blocking and explicit repeat exceptions;
- compact planning index build/filter/delta, correct update size and cancellation;
- existing Event Set creation, templates, persistence, snapshots, eligibility, readiness and hand-offs.

The final focused Phase 7B/Event run passed 35 tests. TypeScript passed with no errors. The production Vite and Electron build passed and emitted the dedicated planning-worker bundle.

## Full regression

The full run completed with 2,104 passed, 3 skipped and two files failing only existing real-time CPU thresholds. The failures were:

- key lock: 0.338 ms per 128-frame block against a 0.25 ms threshold (isolated retry 0.355 ms);
- four decks with stems and key lock: 1,841 µs per quantum against 1,600 µs (isolated retry 2,131 µs); the isolated run also measured the two-deck case at 967 µs against 800 µs.

No functional assertion in those files failed, and Phase 7B does not touch the audio/key-lock/stem code. Thresholds were not weakened. All other 157 test files passed in the full run.

## Planning-index baseline

On this development machine, the 100,000-row compact projection measured:

| Operation | Result |
|---|---:|
| Full build | 91.0 ms |
| Bounded energy/genre/availability query | 3.4 ms |
| Update 1,000 and remove 1,000 | 4.8 ms |
| Reported test-process heap | 47 MB |

This passes the Phase 7B development budgets. It is an engine-only synthetic baseline, not a universal hardware guarantee.

## Production smoke

The isolated production smoke passed with zero reported errors. Navigation protection and engine-state preservation passed; all three layouts reported 61 fps; the AudioWorklet ran at 48 kHz; no controllers were connected. The expected invalid Spotify-client-ID rejection occurred as a tested negative case and `badClientIdRejected` was true.

## Interactive retry

Computer control selected the one returned `Donkey Billabong DJ` Electron window from the disposable smoke process. Its captured surface was the Windows lock screen, not the application. Per the computer-control safety rule, no click or key input was attempted through `LockApp.exe`. Therefore no Phase 7B UI workflow is claimed as interactively passed. Re-run after the desktop is unlocked.

## Package boundary

Acceptance stops at Phase 7B. Full-event plans are planning documents only. Cross-stage optimisation, event-run coordination, automatic stage advancement, adaptive amendments, durable performance analytics and new controller/lighting execution are not implemented or claimed.
