# Laser Studio — Phase LS1A implementation (safety gate, capability model, connectivity)

Status: built 2026-12-20, **uncommitted**. Virtual only. **No hardware was touched, tested or connected.** No physical emission has been performed or is possible from this build.

## 1. What LS1A delivers

| Area | Where | Summary |
|---|---|---|
| Output-path trace | §2 below, `tests/laser-policy.test.ts` | Every route to a patched laser's DMX channels traced and tested through the real `LightingService` / `DmxEngine` |
| Central gate | `src/laser/policy.ts`, `LightingService.tick()` | Fail-closed, per fixture, applied last before transmit; one DMX engine, no second transmitter |
| Capability model | `src/laser/capability.ts` | documented / provisional / verified / illustrative / unsupported; only verified is ever physical-eligible |
| Adapter abstraction | `src/laser/adapters.ts` | `LaserIntent` → `resolveIntent` (pure) → `VirtualAdapter` / `DmxPatternAdapter` (writes only `LAYER_LASER`) |
| Verification workflow | `src/laser/verification.ts`, Laser Studio → Overview | Assessment reference, restrictions, scope, interlock and e-stop confirmations, evidence; imported records never count |
| Connectivity & diagnostics | `LaserStudio.hardware()`, `LaserHardware.tsx` | Stage per fixture; requested vs authorised vs physically confirmed ("unknown"); gate reasons; redacted export |
| Quit / disarm behaviour | `LightingService`, `electron/lighting/*` | Hold-last-look darkens laser channels; main process does the same at quit |

## 2. Output-path trace (confirms LS0)

| # | Path | Reached a laser channel before LS1A? | Now |
|---|---|---|---|
| 1 | DMX Desk (`LAYER_DESK`) | Yes | Held dark by the gate |
| 2 | Virtual Console | Yes (same layer) | Held dark |
| 3 | Sound-to-light, including "Allow lasers" | Yes when opted in | Held dark; the opt-in no longer matters (its confirm text says so) |
| 4 | Performance / Launchpad lighting profiles | Yes (performance layer) | Held dark |
| 5 | Identify | Yes | Held dark |
| 6 | External Art-Net / sACN input | Yes (input layer) | Held dark |
| 7 | Grand master, claims, inversion | Could not exceed layer values, but did not exclude lasers | Cannot produce a value on a laser channel |
| 8 | Legacy `armAtStart` (pre-L1 setups) | Would auto-arm and send | Gate starts closed regardless |
| 9 | Hold-last-look on disarm / exit | Would leave a laser running | Laser channels darkened in the renderer and in the Electron main process at quit |
| 10 | Remote companion | **No** — `src/remote/protocol.ts` `busRule` allows deck/mixer actions only | Unchanged (not reachable) |
| 11 | Show Studio / DJ integration / Intelligent lighting | Drive fixtures through the same layers | Held dark; laser fixtures were already excluded from automatic drivers |

Findings that **differ from LS0**: none contradicted. LS0 had not stated that the `defs` getter lacked a PES definition; LS1A adds `LASER_FIXTURE_DEFS` so the PES laser can be patched without a QLC+ import.

## 3. The gate (`LaserOutputPolicy`)

Applied in `tick()` after `guardFlashing`, only when a laser is patched (zero cost otherwise): `compute → guardFlashing → laser.apply → transmit`.

- **Closed** (always, in this build): laser channels forced to the profile's documented dark values.
- **Open** (test-only, with an injected emission-capable mock): laser channels carry only values written to `LAYER_LASER`; no other layer contributes.
- Opens only if **all** hold: `emissionSupported` (false in production), a profile and no patch conflict, verification eligibility, global output armed, universe configured and interface connected/sending, a session-only operator authorisation (four acknowledgements — assessment, protection, attended, no-audience — plus operator name), no blackout.
- **Revoked** by: disarm, any interface-status change, patch or output-config change, eligibility change, blackout from any source, expiry (30 minutes), explicit revoke. Never persisted, so a restart always starts closed.
- Physical state is always **"unknown"**; the app never claims a fixture is dark or emitting.

## 4. Independent safety assessment

The brief states an independent assessment exists. **Its conditions are not in the repository**, so no emission-related functionality was enabled. The verification record has fields for the assessment reference, assessor, date, restrictions (verbatim), permitted scope, interlock and e-stop confirmation. **Action requested:** provide the assessment conditions (or a summary you are happy to have recorded) before any emission phase is planned.

## 5. Not done in LS1A (by design)

No emission path; no audience-scanning; no channel sweeps, pattern enumeration or raw-channel tools; no unattended tests; no software claim of replacing interlocks or an emergency stop.

## 6. Persistence

Four DocStore kinds (`laserprofile`, `laserpattern`, `laserverify`, `laserpreview`) added to both whitelists (`DocStore.ts`, `electron/library/db.ts`). **No new SQL tables.** Restart the app after updating so the main process whitelist loads.

## 7. Tests

`tests/laser-policy.test.ts` — 28 tests (each layer blocked, master/claim/inversion, open-gate semantics, authorisation refusals, revocation triggers, restart, legacy arm-at-start, hold/shutdown, main-process dark spec, unprofiled and mono profiles, zero cost with no laser, diagnostics redaction). All use the fake bridge; none can emit.
