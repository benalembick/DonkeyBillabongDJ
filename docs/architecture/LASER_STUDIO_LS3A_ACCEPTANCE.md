# Laser Studio LS3A — acceptance record (Show Designer)

Date: 2026-12-20. Uncommitted. Virtual only. Real Electron, isolated user-data directory, loopback only, never armed.

## Automated

| Check | Result |
|---|---|
| `tests/laser-show.test.ts` | 35 passed (rehearsal clock, stage driver, thumbnail scheduler, show model, timeline maths, evaluator, overlaps, compatibility, library, templates, track association) |
| Full suite | 193 files, 2650 passed, 3 skipped, 0 failed (before the Help articles were added; final rerun below) |
| `npm run typecheck` | Clean |

## 17-step workflow in real Electron — result

| # | Step | Result |
|---|---|---|
| 1 | Open Laser Studio → Designer | Pass |
| 2 | Create a blank show | Pass |
| 3 | Create a show from a template | Pass (7 clips drawn) |
| 4 | Associate a test song | Pass — a 30 s synthetic click-track WAV was added to the **isolated** library; it decoded, was identified by content hash and the show stored `trackId` (the library had no analysed grid, so the tempo source was "none" and the manual-BPM fallback applies) |
| 5 | Waveform | Pass — canvas drawn from the real decoded audio |
| 6 | Add markers | Pass (in-app dialog) |
| 7 | Add clips (from the library at the playhead) | Pass |
| 8 | Drag clips (real mouse, between positions) | Pass — one undo step |
| 9 | Resize clips | Pass |
| 10 | Blackout region | Pass |
| 11 | Preview (play against the rehearsal clock) | Pass |
| 12 | Seek (click the ruler) | Pass |
| 13 | Virtual Stage preview | Pass |
| 14 | Save and restart | Pass — shows, effects and keyframes persisted; app restarted disarmed |
| 15 | Reopen from Library | Pass |
| 16 | Compatibility report (five axes) | Pass |
| 17 | Keyboard shortcuts (Ctrl+Z, Ctrl+Y, Delete) and export box | Pass |

63 checks passed in total across LS2 and LS3A (50 before restart, 7 after, 6 real-audio checks: decode, hash, waveform, association, playback on the reference channel, decks idle). No console errors. Screenshots: scratchpad `shots/10…16`.

## Performance (pure computation)

| Measure | Value |
|---|---|
| `evaluateShow`, 300 clips | 179 µs / frame (≈1.1 % of a core at 60 fps) |
| `evaluateShow`, 1,500 clips | 505 µs / frame (≈3.0 % of a core at 60 fps) |
| Overlap scan, 1,500 clips | 0.7 ms |
| Load + migrate, 300 / 1,500 clips | 5.3 / 26.8 ms (287 KiB / 1.4 MiB JSON) |

Rendered timeline cost with thousands of clips and the four-deck regression with a show playing were **not measured**.

## Defects found and fixed during acceptance

See the LS2 record (prompt dialogs, clipboard). Also fixed: the effect preview hook did not re-render every frame when following the rehearsal clock.

## Outstanding

Track Tracer markers against real Tracer documents (the synthetic track had no Tracer document); a different-recording mismatch warning in the real UI (unit-tested only); a library-analysed beat grid; physical acceptance (none — virtual only); LS3B and later not started.
