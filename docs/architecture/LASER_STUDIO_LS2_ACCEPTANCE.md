# Laser Studio LS2 — acceptance record (Effect Builder, animation, music preview)

Date: 2026-12-20. Uncommitted. Virtual only. Real Electron, isolated user-data directory (the live library was never opened), loopback only, never armed.

## Automated

| Check | Result |
|---|---|
| `tests/laser-effects.test.ts` | 28 passed (determinism, seek = playback, generators, layers, discrete never interpolate, presets, library, undo, import/export, compatibility) |
| `tests/laser-show.test.ts` (rehearsal, driver, thumbnails) | 35 passed together with LS3A |
| `tests/perf/laser-ls2.perf.test.ts` | 4 passed — numbers below |
| Full suite | 193 files, 2650 passed, 3 skipped, 0 failed (run once before Help articles were added; rerun at the end, see LS3A record) |

## Real Electron (CDP, built `dist/`) — all passed

Effects opens (no placeholder) · 28 presets listed · animated thumbnail canvases · preset opens read-only · *Edit a copy* · *New effect* · rename in inspector · layer added · generator → keyframes · keyframe added at playhead · **double-click on the curve adds a key** · undo removes the edit, redo restores · base-pattern change draws a path · **Simulated clock plays and the rehearsal clock advances** · "REHEARSAL · not a deck" label · follow-music toggle · Virtual Stage preview refuses without a laser fixture, then runs with a patched stage laser (test look enabled), then clears · thumbnail preference stored · compatibility chip and "not safety, authorisation or physical acceptance" note · export box with selectable text · in-app *Save as* dialog creates a copy · restart persistence of effects and keyframes. No console errors.

## Defects found by the acceptance and fixed

1. `window.prompt()` does not exist in Electron — *Save as*, import, markers and rename were dead. Replaced with the app's `usePrompt`.
2. Export called `navigator.clipboard.writeText`, which Electron denied, producing an unhandled rejection. Replaced with a selectable text box and a try/catch copy.

## Performance (pure computation, quiet machine — not UI paint)

| Measure | Value |
|---|---|
| `evaluateEffect`, a preset | 2.7 µs |
| `evaluateEffect`, one layer with 500 keyframes | 2.5 µs |
| curve sample | 0.75 µs |
| Library of 100 / 500 user effects (+28 presets): create + edit | 0.06 / 0.07 ms each |
| Query + compatibility over the library | 0.2 / 0.6 ms |
| DMX tick with one patched laser (gate closed) | unchanged in kind — no LS2 code is in the tick path (78 µs under load in this run; LS1 measured ≈ 0.3 µs gate overhead on a quiet machine) |

**Not measured:** SVG/canvas rendering cost of the editor, animated-thumbnail frame cost in the real UI, GPU use of the Virtual Stage during preview, and the four-deck regression under real audio — the existing four-deck tests pass, but no new four-deck run with Laser Studio open was made, so no claim is made about it.

## Not done / limitations

Constant tempo and 4/4 only; real-audio rehearsal was exercised in Electron with a synthetic WAV in an isolated library (decode, hash, waveform, playback on the reference channel; decks idle) — Track Tracer grid sources were not exercised (that track had no analysis); no per-key bezier handles; Track Tracer integration is read-only and was not exercised against real Tracer documents in Electron.
