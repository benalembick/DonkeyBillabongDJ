# PM1-P3 – Live Creative Performance (checkpoint PM-C1-P3)

Date: 2026-12-30. Uncommitted. Simulated projector output only; no display, projector or other hardware was opened.
PM1 is **not** accepted and PM1-P4 has not been started. No version change, tag or push for this work.

## Try it
`release/pm1p3/win-unpacked/Donkey Billabong DJ PM Dev.exe` (separate profile, never self-updates).
Mapping → Demos → **Club booth live**, load and play a track, then **Live**. Keys 1–9 launch scenes (Shift = now), B blackout, F freeze.

## What was built
- **Effect library:** 22 effects in 8 categories with animated thumbnails, favourites, palettes and adjustable values. Six are the VDJ
  Studio's own factory shaders with their default parameters; the rest are new. Outline effects follow each surface's real edge.
- **Music response:** per surface or group: bass, mid, treble, energy, beat, bar or phrase driving brightness, visibility, zoom or colour
  shift; global sensitivity, smoothing and intensity. It uses the existing shared analysis (no second analyser).
- **Scenes:** content only, over the same calibrated geometry; whole installation or chosen surfaces; name, duplicate, update, delete,
  previews; cut, cross-fade, through-black and wipe; immediate or next beat, bar or phrase.
- **Live view:** scene launcher, effect clips with a target selector, transition controls, master intensity, blackout, freeze, deck beat
  display and meters. Geometry cannot be moved from it.
- **Automatic visuals:** five themes; effects or your own scenes every 4–32 bars (never under 8 s); quiet when nothing plays; any manual
  action holds it off (default 16 bars); Undo returns to the look from before it was switched on.
- **Creative:** custom polygon masks, five blend modes, brightness/contrast/saturation/hue/gamma per surface.
- **Portable packages:** Export writes project plus media in one file (200 MB limit, photo guide excluded); Import adds the media to the
  library, recognising files already there.
- **Six new demonstrations** (16 in total).

## Test results
| Check | Result |
|---|---|
| Type check | clean |
| Full suite | 4216 passed, 4 skipped, 1 failed: a distributed-networking timing test (untouched area), 10/10 in three reruns |
| Real app, all 22 effects | compile and draw; no warnings or errors |
| Real app | queued launch fired on the bar; blackout black; freeze held and released; auto changed content; manual pick held it |
| Package round trip | export with one video, import into an empty profile: media added, surface resolved, 2 scenes kept |
| Packaged build | launches, opens Mapping and Live, no errors |

Two changes came after the scripted runs: automatic mode now switches off when another project is opened (unit tested), and the Live
view gained a "Start VDJ Program" button (not clicked in a scripted run).

## Audio and rendering
30 s per video case, 60 s per audio case, one deck, this PC only.

| Videos | Drawing | Dropped frames | Audio underruns |
|---|---|---|---|
| 4 × 360p | 30 fps, 1.2 ms | 0 | 0 |
| 8 × 360p | 30 fps, 1.8 ms | 0 | 0 |
| 4 × 1080p | 30 fps, 2.0 ms | 0 | 0 |
| 5 × 1080p requested | 4 decode, 5th refused | 4 on one clip | 0 |

Decks-only against Live with automatic visuals, alternating: **0 underruns and 0 stalls in all six minutes**. One of the three Live minutes
(round 2) does not count: the test script had stopped the deck. Frame time is CPU submission time; the app cannot read GPU load.

**Video limit:** four videos of any size, or up to eight while their combined size stays within two 1080p frames.

**Package size:** unpacked build 579,317,148 bytes against 579,255,712 for PM1-P2 (+61 KB).

## Media protocol review (WP0)
`vite.config.ts` added `dbdj-media:` to `connect-src` so the page can read bytes of imported media (needed for GIFs, now also packaging).
The handler serves only ids it looks up in the database (no paths from the page), rejects unknown hosts and is attached to the app and
audience sessions. Residual: any script already running in the app page, including allowed third-party script, could read an imported file
if it also obtained its id. Accepted; no code change.

New in this work: `dbdj:media:importData` accepts a file name and bytes (never a path), strips directories, limits size and runs the normal
extension and content checks before keeping a managed copy.

## Bézier mesh handles (investigation only)
The warp grid already draws smooth curves through its points (Catmull-Rom). True Bézier handles need four extra vectors per point, about
five times the draggable items on an 8×8 grid, plus changes to tessellation, hit testing, undo and file format. Suggested later step:
per-point "tension/corner" first, handles only if a real surface cannot be matched.

## Known limitations and outstanding
- **Flashing has not been assessed.** Effects here, including the reused VDJ shaders, do **not** pass through the VDJ Studio's flash
  governor. Reactions are smoothed and capped at ±50%, but assess before showing to an audience.
- "Phrase" is counted (16 beats from the grid or phrase anchor), not detected song structure.
- VDJ particle, galaxy, ribbon, feedback and similar presets are not library effects; use the VDJ Program source.
- Scene launches and automatic changes edit the open project and are not individual undo steps.
- Projects (with scene previews) live in browser storage, which is limited; export for safekeeping.
- Mapping draws and listens only while its tab is open.
- Audio protection (drop to 15 fps after a glitch) is unchanged and still not validated; physical output stays disabled.
- Not tested: real music of varied styles, long sessions, four decks, other PCs, macOS.
- Your judgement is needed on the look of the effects, demos and automatic mode.
