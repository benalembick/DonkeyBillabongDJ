# Laser Studio LS1C — implementation (stabilisation and hardware integration)

Date: 2026-12-20. Uncommitted on top of the local 0.1.70 commit (`cfcd986`, tag `v0.1.70`, not pushed).

## 1. Scope delivered

| Area | Delivered |
|---|---|
| Release baseline | 0.1.70 validated in real Electron (isolated profile) and committed locally; a **persistence defect** (document ids rejected by the main-process store) was found by that acceptance and fixed; `tests/laser-persistence.test.ts` exercises real SQLite |
| Hardware workspace | Overview → Hardware: diagnostics rows (output owner, physical-state confidence, assessment reference, profile revision), the four-track readiness panel and checklist, project decisions, **Inputs / Outputs…** and **Fixtures…** shortcuts (the existing Lighting screens — one DMX engine) |
| Verification record | Serial, firmware, head count, controllable colours, assessment status/date/measures, acceptance status |
| Pattern catalogue | "Verified catalogue entry" form: save as observation, or mark verified (needs mapping evidence + date); geometry category, variants, reference photo (file name only), notes, optional approximate virtual stand-in (validated `virtual/<slug>`); preview accuracy forced to "approximate" when a stand-in is used |
| Diagnostics | Existing redacted export retained |
| Tests | `tests/laser-ls1c.test.ts`; additions to `tests/laser-studio.test.ts` |

## 2. What is explicitly not done

* No real DMX interface, fixture or emission test — none was available. Hardware acceptance is **pending**; see `LASER_STUDIO_HARDWARE_READINESS.md` and `LASER_STUDIO_LS1C_ACCEPTANCE.md`.
* No new connection or reconnection code: the existing `LightingService` / DMX bridge handles interfaces; LS1C only reports their state. Universe, address and overlap validation reuse the existing patch validation.
* The PES profile is **not** promoted: every capability remains documented or provisional until evidence is recorded.
* The unrelated Art-Net status-message fix remains an uncommitted working-tree change, outside this phase.

## 3. Safety properties retained

One DMX engine; `LaserOutputPolicy` fail-closed (`emissionSupported` false in production); laser channels forced to documented dark values; only `LAYER_LASER` can open the gate (test-only); authorisation session-only and revoked on disarm, interface change, config change, blackout, expiry; physical state always unknown; connecting an interface never enables emission.
