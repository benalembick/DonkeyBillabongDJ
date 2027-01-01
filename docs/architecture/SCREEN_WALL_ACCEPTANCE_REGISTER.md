# Screen Wall: acceptance register

Status: PASS (with evidence), PENDING, NOT STARTED.

## SW-C0 discovery

| Item | Status | Evidence |
|---|---|---|
| Baseline, reuse inventory, research, options, transport, calibration, UI, data model | PASS | `SCREEN_WALL_DISCOVERY.md`, `SCREEN_WALL_ARCHITECTURE.md` |
| Encoder behaviour with several peers | PASS (loopback, one run) | Discovery §5 |
| Audio / GPU baseline with a wall running | PENDING (SW-02) | |
| Physical devices | PENDING | |

## Decisions (approved 2026-12-31: the recommendations)

| # | Decision | Recommendation |
|---|---|---|
| SW-D1 | Native, JYJT, or hybrid | Native |
| SW-D2 | Location | Projection Mapping tab, shared service |
| SW-D3 | QR join without PIN, plain HTTP, viewing only | Yes |
| SW-D4 | Separate screen-only server and port | Yes |
| SW-D5 | MVP limit | 8 live-video screens, 720p30 |
| SW-D6 | Calibration dependency | None until SW-03; then corner-tap plus `zxing-wasm`; OpenCV only on evidence |
| SW-D7 | Proceed to SW-01 | Approved |

## Later checkpoints

| Checkpoint | Criterion | Status |
|---|---|---|
| SW-C1 | Laptop and several tabs show distinct identification screens; phone/tablet instructions | PASS in software (`SCREEN_WALL_SW01.md`); physical phones and tablets PENDING |
| SW-C2 | Three independently placed clients show different regions of one moving source on a real LAN; wall-off vs wall-on audio comparison | NOT STARTED |
| SW-C3 | Generated and real photos: success, partial failure, manual recovery | NOT STARTED |
| SW-C4 | Moving sync pattern on several clients with recorded measurements | NOT STARTED |
