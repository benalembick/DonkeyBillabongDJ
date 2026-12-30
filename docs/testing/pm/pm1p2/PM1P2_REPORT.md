# PM1-P2 — Creative Mapping and Media Expansion (checkpoint PM-C1-P2)

Date: 2026-12-30. Base: 0.1.87 (`e6f9d72`) plus uncommitted WP19 and PM1-P work. Nothing committed, pushed, tagged or released; no version change. **PM1 is not accepted; the master programme is unchanged.**

## Open it

`release\pm1p2\win-unpacked\Donkey Billabong DJ PM Dev.exe` → **Mapping**. Same separate profile as PM1-P (projects carry over; PM1-P projects load). Update checks are off. The PM1-P build is still in `release\pm1p`.

## Delivered

| Brief | Implemented |
|---|---|
| Media library | The app's existing library (shared with VDJ Studio) as a Media tab: import files/folder or drop them in, thumbnails, drag onto a surface or empty canvas. Images, video, animated GIF. Loop, pause, restart, speed, in/out, fill/fit/stretch, zoom, flip. Surfaces with the same clip and settings share one decoder. |
| Mesh warping | Warp grid 1×1 to 8×8, draggable and multi-selectable points, smooth curves or straight, Arch / Pinch / Dome / Wave, flatten, remove. Triangles and polygons can pin the picture to their corners. Self-crossing outlines are flagged. |
| Input / output | Two labelled modes. Input: choose the region of the picture (rectangle or free four corners), halves, quarter turns. "One picture across all" slices one source over several surfaces. |
| Photo-assisted | A library photo as an editor-only guide: move, size, opacity, surface see-through, draw over it. It is not part of the output. |
| Persistent VDJ | The engine stays running after leaving Mapping (can be turned off or released). Program picture selectable: 480 px/15 fps, 960/30 (default), 1280/30. |
| Editor | Box select, snapping with guide lines, align and even spacing, group/ungroup, resize/rotate several together, copy/paste/duplicate, zoom and pan, shortcuts panel (`?`). |
| Demos | 10: DJ booth, three-panel stage, geometric stage, curved surfaces, window mapping, mixed media, house façade, stacked boxes, pyramid, calibration. |
| Diagnostics | Draw rate and time, canvas and source resolutions, VDJ feed size/rate/health, per-video state and dropped frames, decoder counts, app memory, audio glitches. |

## Test results

| Check | Result |
|---|---|
| Typecheck | Clean |
| Full suite | 305 files, 4199 passed, 4 skipped, 0 failed (includes 23 mapping tests) |
| Real app, scripted | Media import and drop, video and GIF playing, shared then separate decoders, input corners, grid warp, photo trace (photo absent from output), align, group, box select, zoom, VDJ surviving a tab switch at 960×540: passed, no console errors |
| Packaged build | Launches and opens Mapping |
| Audio, one deck, 6 × 60 s alternating decks-only and Mapping with video + GIF + image + VDJ 960/30 | 0 underruns, 0 clock stalls. The test track ended during the last phase, so that one was partly silent |

An earlier interaction run (not the controlled comparison) recorded 2 underruns (20 ms) in 122 s; the moment was not identified. These are smoke checks on one laptop: no key lock, stems, four decks or physical output. **Audio protection is not validated.**

Screenshots: `screenshots/`.

## Known limitations

- Output is simulated; no projector window is opened.
- Warp grids are bilinear or smooth splines, without Bézier handles; a grid replaces four-corner perspective.
- A grid can only be added to a surface's four outer corners: triangles and polygons become quads when gridded.
- Masks are preset shapes; no freehand or image masks.
- Video is limited to 4 and animations to 6 different players; still images are reduced to 2048 px.
- Mapping decodes its own videos. A clip also playing in the VDJ Program is decoded twice.
- The VDJ picture is at most 1280 px wide and never larger than what the engine renders.
- Sharper VDJ feeds cost more GPU copying; the feed drops to 480 px after an audio glitch.
- Videos pause while you are away from Mapping and resume where they were.
- Exported projects refer to media by library ID: they do not carry the files to another profile.
- No relink or removal of media from Mapping (use VDJ Studio).
- CPU and GPU load are not reported.

## Outstanding

Unchanged from PM1-P: physical output window, display safety and recovery, PM1b hardware validation, audio protection under load, the PM-D01 blank-audience defect, performance budgets, and PM2 onwards. The original PM0 report and the master programme beyond section 16 are still not available locally.

## Decisions made without explicit guidance

- Added `dbdj-media:` to the page's `connect-src` (`vite.config.ts`) so GIF frames can be read. It serves only media library items by ID.
- `ProgramFeed.retain()` accepts an optional quality request; other users are unaffected.
- "Keep VDJ running" is on by default.
- Imports are linked to the original files, as VDJ Studio does, not copied.
