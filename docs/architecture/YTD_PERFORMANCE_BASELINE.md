# YTD performance and size baseline (2026-12-31)

## Conditions

Intel Core Ultra 7 165U (12 cores, 14 threads), 31 GB RAM, Windows 11. The existing `dist/` build of the working tree (0.1.89 plus uncommitted work), unpackaged, throwaway profile, default audio device. Very quiet synthetic sine tones. No VDJ output, no analysis, no controller. Power state was not recorded. Script: `scripts/ytd-baseline.mjs`.

Run: `node scripts/ytd-baseline.mjs <repo with dist and node_modules> <empty work folder>`.

## Audio

Start to app ready: 3.3 s. Idle: 0 underruns, about 5% CPU, 881 MB.

| Scenario (30 s each, three repeats) | Underrun events | CPU, app processes | Peak memory |
|---|---|---|---|
| 2 decks | 0, 0, 0 | 6% | 1.24–1.69 GB |
| 2 decks, key lock | 0, 0, 0 | 7% | 1.26–1.58 GB |
| 4 decks | 0, 0, 0 | 7% | 1.55–1.68 GB |
| 4 decks, key lock | 0, 0, 0 | 9% | 1.63–1.68 GB |
| 2 decks, key lock, external x264 1080p encode | 0, 0, 0 | 13% | 1.64–1.66 GB |
| 4 decks, key lock, external x264 1080p encode | 0, 0, **611 (6.5 s, 3 clock stalls)** | 17% | 1.66–1.70 GB |

An earlier 45 s run of 2 decks with key lock and **no** external load recorded 166 underruns (1.66 s, 3 stalls).

So dropouts occurred twice, once with and once without outside load. The cause is unknown and they cannot be attributed to the encoder. This is the existing baseline, before any YTD code. It should be investigated separately; a single clean or dirty run proves little.

Limits: CPU and memory cover Electron processes only (working sets are summed, so shared memory counts more than once). Not measured: audio callback time (`renderCapacity` returned nothing), disk activity, video frame rate, UI latency, soak.

## Size

| Item | Measured |
|---|---|
| Windows installer, released v0.1.89 | 157.8 MiB |
| macOS dmg, released v0.1.89 | 280.2 MiB |
| Unpacked Windows app, local build dated 2026-12-20 (older than 0.1.89) | 650 MiB |
| of which `app.asar` | 139 MiB |
| of which unpacked FFmpeg | 78 MiB |

Estimate, not measured: core growth under 1 MB without an OpenPGP library, well inside the 25 MB budget. Optional yt-dlp 22.6 MiB (Windows) or 36.2 MiB (macOS), doubled while one previous version is kept. Media and staging storage depend on use.

## Still to do (C1/C2)

Measure with real music, during inspection, download, conversion and analysis, with VDJ Program output; cancel and resume cases; a 15-minute soak; unpacked size of a current packaged build.
