# VDJ Studio — Renderer Failure and Recovery Acceptance (V1.2G)

Failure injections run against the engine (unit tests with a fake renderer, `tests/vdj-engine.test.ts`) and against **real Chromium/Electron 44 WebGL** (scratch harness, isolated userData, not the user's app).

| # | Failure | Expected | Result |
|---|---|---|---|
| 1 | WebGL context lost (`WEBGL_lose_context.loseContext()`) on a running engine | Engine → `recovering`, output black at once, ticks do not draw | **Pass (real)**: state `recovering`, blackout true within ~160 ms (harness sampling granularity) |
| 2 | Context restored | Rebuild every GPU object, return to running, **stay black** | **Pass (real)**: `running`, blackout true, centre pixel `[0,0,0]` |
| 3 | Operator restore after recovery | Output returns | **Pass (real)**: pixel back to `[41,102,163]` (same as before loss) |
| 4 | Restore attempted while recovering / failed | Refused | Pass (unit) |
| 5 | Re-init failure after restore | `failed`, black, restore refused | Pass (unit) |
| 6 | Initial `init()` throws | `failed`, black | Pass (unit) |
| 7 | Three consecutive render exceptions | `failed`, black | Pass (unit) |
| 8 | Loss after dispose | Ignored | Pass (unit) |
| 9 | Create/dispose ×40 real WebGL engines (Chromium caps live contexts at 16) | No failures, contexts released | **Pass (real)**: 40/40, 0 failures. Heap delta not measurable (the harness reported 0 because `performance.memory` was unavailable) |
| 10 | Control loss (no traffic > 1.5 s) | Failsafe black; traffic returning does **not** restore | Pass (unit) |
| 11 | Dropped command packets | Retransmit, apply once | Pass (unit): 2 drops → ack after retransmits, applied once |
| 12 | Dead peer | Command resolves `null` after retry budget | Pass (unit) |
| 13 | Other-session / garbage / oversize / old-version messages | Rejected, counted | Pass (unit) |

Finding from the real run, fixed: after recovery the engine returned to `ready`, not `running`, so the operator restore showed nothing. It now resumes `running` (drawing black) after recovery. The fake-renderer test passed before this fix because it asserted state `ready`; the real renderer exposed the omission.

Not tested: GPU process crash (killing the GPU process), driver reset on other vendors, a second window/display, sleep/wake, display unplug (no production external window exists yet), renderer process crash in a separate audience process (V2).
