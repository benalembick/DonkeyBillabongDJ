# PM1b: physical display validation procedure

Status 2026-12-30: **waiting for a display.** Nothing below has been run on physical hardware. The tool passed a simulated self-check only.

## Connect

1. Connect the projector (or a second monitor) to the laptop's own HDMI port. A USB-C to HDMI adapter is acceptable if it is not a DisplayLink device; do not use a DisplayLink dock for this baseline.
2. Press **Win+P** and choose **Extend**.
3. Settings, System, Display: check two displays are shown, keep the laptop panel as **Main display**, and note the second display's resolution, refresh rate, scale and orientation.
4. Plug in mains power. Turn the speakers up to a comfortable level for the listening tests.
5. Say which display model and connection you used, and that physical output testing may begin. Nothing is shown on it before that.

## Run order

Commands run from the repository root. `E` = `node_modules/electron/dist/electron.exe`, `H` = `docs/testing/pm/pm1a/harness`.

| Step | Command | Who | Time |
|---|---|---|---|
| 1 Inventory (opens nothing) | `E H displays <out> <tmp>` | Claude | 1 min |
| 2 Visual and lifecycle checks | `E H physical <out> <tmp>`: press Start, work through the result table | **You** | 15 min |
| 3 Benchmarks 720p/1080p/native, 30 and 60 | `PM_DISPLAY=<id> E H physbench <out> <tmp> 10 <clip.mp4>` | Claude | 6 min |
| 4 Audio, ordinary load: DJ only and one 1080p output, 1 and 2 decks, key lock off/on | `PM_PHYS=ordinary PM_DISPLAY=<id> PM_LEVEL=0.2 node audio_matrix.mjs <out> <tmp> 2 30` | Claude runs, **you listen** | 12 min |
| 5 Audio, elevated load (saturating shader on the display) | same with `PM_PHYS=elevated` | Claude runs, **you listen** | 6 min |
| 6 Soak, one 1080p60 mapped video output | `PM_DISPLAY=<id> E H physsoak <out> <tmp> 30 <clip.mp4>` | Claude | 31 min |

Rules:
* Close other copies of Donkey Billabong DJ before steps 3 to 6, or say that one must stay open; it will be recorded as contention.
* Step 5 stops itself if a 30 s run loses more than 3 s of audio. Say "stop" at any time.
* While listening, note the clock time of any click, gap or stutter. Each run records its start time, so heard dropouts are reported separately from diagnostic underruns.
* The audio tests use a synthetic tone on two decks, the same as PM1a, so results compare.

## Limits

* One physical display gives no dual-output hardware result. A projector plus a simulated window is not dual-projector acceptance.
* The audio runs use the isolated PM1a build of the app, not your installed or running copy.
