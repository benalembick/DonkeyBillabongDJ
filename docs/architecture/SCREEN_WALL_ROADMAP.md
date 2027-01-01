# Screen Wall: roadmap

| Package | Scope | Depends on | Stop at |
|---|---|---|---|
| SW-00 | This discovery | | **SW-C0 (here)** |
| SW-01 | Screen-only server, QR join, receiver page, identity and reconnect, device list, virtual device simulator | approval | SW-C1 |
| SW-02 | Program / image / video / test sources, WebRTC, manual layout, crop and perspective, bezel, grid, independent content, blackout, ownership, performance check | SW-01 | SW-C2 (MVP) |
| SW-03A | Corner-tap on photo, then QR detection, review and correction | SW-02 | SW-C3 |
| SW-03B | ArUco/ChArUco, plane rectification, distortion | real-photo evidence, dependency approval | SW-C3 |
| SW-04 | Session clock, buffering, offsets, adaptive quality, frame-counter test | SW-02 | SW-C4 |
| SW-05 | Mosaic, Mirror, Independent, Group and effect modes | SW-02, SW-04 | |

The brief received ends partway through SW-05, so later packages are not assessed.

## Recommended MVP (SW-01 + SW-02)

Up to 8 browser screens on one LAN, VDJ Program or a test source, manual arrangement, alignment grid, blackout, saved walls. No photo calibration, no effects mode, no sync guarantees.

## New code (proposed)

`src/screenwall/` (contracts, geometry, service, sender), `src/screenwall/web/` (receiver), `electron/screenwall/` (server, ipc), `src/ui/screenwall/`, `vite.screenwall.config.ts`, a `screenwall` document kind.

## Budgets

| Measure | Target |
|---|---|
| Installer growth, SW-01/02 | under 1 MB, no new runtime dependency (the existing remote web app is 485 KB) |
| Installer growth, SW-03A | under 4 MB; OpenCV option about 15 MB unpacked, needs approval |
| Audio underruns | no increase over the wall-off median across 5 runs of 3 minutes |
| App CPU added, 4 screens at 720p30 H.264 | under 15 points on this laptop |
| Screens receiving | at least 28 fps at 720p30 |
| Network | 4 Mbps per screen by default, about 32 Mbps at 8 |
| Join to picture | under 5 s |
| Blackout | under 250 ms on a healthy link |

Targets are proposals and are not yet demonstrated.

## Risks

1. **Audio underruns.** Encoding adds load to a machine that already drops audio at times.
2. **Sharpness.** A 960 px composite spread over several screens will look soft. Raising it costs GPU time.
3. **Sync** between different devices is visible and only partly correctable.
4. **iPhone and TV browsers**: fullscreen, keep-awake and playback are unverified.
5. **Encoder count** grows with screens; hardware encoders may have session limits beyond the six tested.
6. **Wi-Fi**: guest isolation, firewalls, and contention with Remote Audio.
7. **Flashing light safety** across many screens: apply the existing visual safety policy and limit browser-drawn effects.
8. **No physical devices tested yet.**

## Decisions needed

See the SW-C0 register in `SCREEN_WALL_ACCEPTANCE_REGISTER.md`.
