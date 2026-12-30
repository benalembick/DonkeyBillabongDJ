# Laser Studio — hardware readiness (LS1C)

Source: `src/laser/readiness.ts`, `src/laser/verification.ts`, `src/ui/laser/LaserHardware.tsx`. This document describes what the software can and cannot establish. **No physical hardware was available in the development environment; no physical acceptance has occurred.**

## 1. Project decisions (recorded, user-confirmed)

| Decision | Status | Note |
|---|---|---|
| Independent safety assessments are complete | **User-confirmed** project decision (2026-12-20) | The assessment's *conditions* are not in the repository and have not been supplied. They are not invented here, and their absence is **not** treated as "no restrictions". |
| Physical hardware integration is in scope now | Decided | Not deferred to LS9 |
| Colour variant | Provisional (RGB) | Manual wording ambiguous |

## 2. Eight states that are never merged

1. Interface connectivity (a DMX path is configured / reachable)
2. Fixture configuration (patched, universe/address valid, no overlap)
3. Capability verification (recorded evidence per capability)
4. Assessment and operational prerequisites
5. Operator authorisation (session-only)
6. Requested output
7. Transmitted output
8. Independently confirmed physical state (always **unknown** — the app cannot see the fixture)

## 3. Readiness tracks (`hardwareReadiness`)

Four tracks, each with items and blockers: **Software** (gate present, fail-closed), **Interface** (an output is configured and open), **Fixture** (patch valid; profile/verification record present; head count, colours, serial and firmware recorded or marked unknown), **Operation** (assessment reference and required measures recorded; interlock and emergency stop confirmed by the operator; acceptance status). A track is "ready" only when it has no blockers. **No track, and not all four together, enables emission.** In the production build `emissionSupported` is false and the gate never opens.

## 4. Verification record additions (LS1C)

`hardware.serial`, `hardware.firmware`, `hardware.headCount` (null = unknown, 0–16), `hardware.controllableColours`; `assessment.status` (`not-recorded`｜`user-confirmed`｜`documented`), `assessment.confirmedOn`, `assessment.requiredMeasures`; `acceptance { status: not-started｜blocked｜in-progress｜accepted, date, note }`. Older records migrate with safe defaults. A verified *pattern* requires mapping evidence and a verification date; otherwise it is refused.

## 5. What was checked and what was not

| Check | Result |
|---|---|
| Interface discovery on the development PC (read-only PnP query) | Only "USB Composite Device"; **no DMX or serial interface present** |
| Loopback Art-Net (127.0.0.1) with the test script as analyser | **Done** — laser channels dark on the wire while the desk wrote 200 |
| Real DMX interface connect / reconnect | **Not possible — no interface** |
| Fixture verification, pattern/DMX mapping, head count, colour control | **Pending — no fixture** |
| Physical emission acceptance | **Pending; blocked** (and no emission path exists) |

## 6. Operator checklist for the supervised bring-up (for a future approved phase)

1. Confirm in writing the assessment's conditions and required measures; record the reference.
2. Confirm a physical interlock and an emergency stop that do **not** depend on this software.
3. Beam path blocked / terminated; no audience access; trained operator present; never unattended.
4. Connect the interface; confirm it appears in Inputs / Outputs; confirm the diagnostics show the gate closed.
5. Patch the fixture; check universe and address against the fixture display; no overlaps.
6. Record serial, firmware, head count (or "unknown").
7. With the beam blocked, observe each documented DMX range one channel at a time **by an approved procedure** — this build offers none; record observations only.
8. Update capability evidence; mark acceptance `in-progress`, then `accepted` only when the operator has physically verified.
9. Software authorisation and blackout are conveniences, never protective systems.

Not allowed in any phase without separate approval: audience scanning, automated emission sweeps, unrestricted raw-channel experiments, unattended emission tests.
