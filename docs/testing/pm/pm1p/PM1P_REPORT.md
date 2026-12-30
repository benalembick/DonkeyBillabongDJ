# PM1-P — Interactive Projection Mapping Prototype

Date: 2026-12-30. Base: 0.1.87 (`e6f9d72`) plus the uncommitted WP19 work. Nothing committed, pushed, tagged or released; no version change.

**This does not accept PM1.** All master-programme phases and requirements stand unchanged.

## Open it

`release\pm1p\win-unpacked\Donkey Billabong DJ PM Dev.exe`, then **Mapping** in the top navigation.

- Separate profile (`%APPDATA%\Donkey Billabong DJ PM Dev`), so the installed app's library and settings are untouched. Its library starts empty.
- Update checks and self-update are switched off in this build (patched only in the isolated build copy).
- It detects controllers like the normal app; close the other copy first if you plug hardware in.

## Implemented

| Area | What works |
|---|---|
| Navigation | Full-window "Mapping" module; the decks keep running behind it |
| Surfaces | Rectangle, triangle, quad, click-to-draw polygon; select, multi-select, move, resize, rotate, duplicate, delete (up to 48) |
| Warping | Draggable corners with perspective-correct mapping on four-point convex shapes; add/remove polygon points; snapping; arrow-key nudge; reset warp |
| Masking | Ellipse, diamond, rounded, star; soft edge; invert; black cut-out surfaces; per-surface crop and flip |
| Surface list | Front-to-back order, show/hide, lock, rename |
| Pictures | Solid, gradient, calibration grid, checkerboard, colour bars, sweep, rings, plasma, beat pulse (master tempo), name card, VDJ Program |
| Output (simulated) | Output monitor, large projector view, blackout, freeze, brightness, four frame sizes, 30/15 fps, outlines on/off |
| Projects | Save, save copy, open, delete, import/export JSON, autosaved draft, undo/redo (opening a demo is undoable) |
| Demos | DJ booth front, three-panel stage, stacked cubes, pyramid, house facade, calibration |
| Audio protection | Canvas capped at 1280×720 and 30 fps, drawn only while the module is open; drops to 15 fps for a minute after an audio glitch |

## Test results

| Check | Result |
|---|---|
| Typecheck | Clean |
| New unit tests (`tests/projection-mapping.test.ts`) | 11 / 11 |
| Full suite | 4186 passed, 4 skipped, 1 failed (`distributed-manager`, untouched area; 10 / 10 when run alone) |
| Real app, scripted mouse and keys | Move, resize, rotate, warp, polygon draw, undo/redo, delete, save, reload, blackout, freeze, tab switching: all passed, no console errors |
| Packaged build | Launches, creates its own profile, Mapping opens and draws |
| Audio, one deck playing, 6 × 40 s (decks only / mapping / mapping + VDJ, twice) | 0 underruns, 0 clock stalls |

The audio result is a short smoke check on one laptop: one deck, no key lock, no physical output, no stems. It is not the PM1 audio-protection validation. PM1a findings (underruns with key lock under GPU saturation) still apply. Underruns were seen once while the VDJ engine was starting in an earlier run, and once in a run with no track playing.

Screenshots: `screenshots/`.

## Known limitations

- Output is simulated. No display or projector window is ever opened.
- VDJ Program arrives as the existing 480 px, 15 fps feed: visibly soft on large surfaces.
- After leaving the module, a VDJ Program started from here stops; press **Start VDJ Program** again.
- Warping is four-corner perspective only (no mesh/Bézier). Concave quads, triangles and polygons show the picture across their bounding box, without perspective.
- Masks are preset shapes; no freehand mask painting or image masks.
- No video or image files as sources. No surface groups, alignment tools, canvas zoom or pan.
- Projects live in the app profile; export to move them between profiles.
- One output only; blackout/freeze are not mapped to keys or controllers.
- With all 12 navigation items, labels are smaller between 1500 and 1799 px wide (icons only below 1500, as before).

## Outstanding

- **Review:** your feedback on the workflow and layout.
- **PM1:** physical output window, display safety and recovery, PM1b hardware validation (paused), full audio protection under load, the PM-D01 blank-audience defect, performance budgets, higher-resolution Program routing.
- **PM2 onwards:** as in the master programme (mesh warping, multi-projector, blending, venue profiles, effects, show packs, MIDI/remote control and the rest).
- **Documents still missing locally:** the original PM0 report and the master programme beyond section 16.

## Decisions made without explicit guidance

- Projects stored in the app profile (localStorage), as other modules do.
- Blackout and freeze act on the simulated output; the editing view stays live.
- "Start VDJ Program" lifts the new engine's start-up blackout only when no audience output is live.
- The navigation label is "Mapping" (tooltip "Projection Mapping").
- PM-REQ numbers are not claimed as delivered by this prototype.
