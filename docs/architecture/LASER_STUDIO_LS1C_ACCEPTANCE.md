# Laser Studio LS1C — acceptance record

Date: 2026-12-20. LS1C work is uncommitted, untagged and unpushed, on top of the local 0.1.70 commit.

## Result in one line

**Software acceptance: passed. Physical hardware acceptance: NOT performed — pending.** No DMX interface and no fixture were available.

## What was and was not tested

| Item | Status | Evidence |
|---|---|---|
| Typecheck, focused tests (`laser-ls1c`, `laser-studio`, `laser-policy`) | Pass | 68 tests at the time; full suite later (see LS3A record) |
| Real-Electron UI acceptance of the 0.1.70 baseline (isolated profile) | Pass (~32 checks) | Found and fixed a persistence defect (document ids rejected by the main-process store) |
| Gate proof **on the wire**, loopback Art-Net (127.0.0.1), test script as analyser | Pass | With the Desk writing 200 on every channel and the output armed to loopback, laser channels 100–108 were 0 in ArtDMX packets while conventional channels carried 200 |
| Restart: disarmed, gate closed, data persisted | Pass | after the fix |
| **Real DMX interface discovery** | **Not possible** | Read-only PnP query found only "USB Composite Device" |
| **Real interface connect / reconnect / disconnect** | **Not tested** | no interface |
| **Fixture verification, pattern→DMX mapping, head count, colour control** | **Pending** | no fixture |
| **Physical emission acceptance** | **Pending; blocked** | no emission path exists in this build, and no fixture |
| Independent assessment | **User-confirmed** project decision | The assessment's **conditions are not recorded in the repository**; they were not invented and their absence is not treated as "no restrictions" |

Mock results were not substituted for hardware acceptance. Automated tests use simulated fixtures and mock adapters and never emit.

## Operator-led checklist (to run later, under the assessment's conditions)

See `LASER_STUDIO_HARDWARE_READINESS.md` §6. Nothing in that list was performed. Not permitted without separate approval: audience scanning, automated emission sweeps, unrestricted raw-channel experiments, unattended emission tests.

## Blockers recorded

1. No DMX interface or fixture available to the development environment.
2. The assessment's conditions and required measures have not been supplied.
3. The production build intentionally has no enabled emission path (`emissionSupported` is false).
