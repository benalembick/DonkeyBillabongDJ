# VDJ Creative Studio & Show Designer — status (branch `creative-studio/show-designer`, version 0.1.80, not pushed)

| WP | Status | Notes |
|---|---|---|
| 0 Release 0.1.80 | Complete | commit 07c798b, tag v0.1.80, main fast-forwarded, not pushed |
| 1 Visual clock / sync | Complete (simulated display) | operator-authoritative `vt` clock, follower slew/hard-set, typed transition msg. Measured: clock diff median 0.0 ms / p95 0.1 ms / max 0.1 ms; slideshow same slide 30/30; video median 0.4 ms p95 6 ms max 16 ms; reconnect resync 0 ms |
| 2 Canvas editing | Complete | drag/resize/rotate/marquee/group/align/undo-coalescing; live-validated |
| 3 Chroma / masks / video scrub | Complete (thumb-scrub deferred) | CPU reference + WebGL; 4-decoder limit kept |
| 4 Shapes / text / SVG / titles | Complete | |
| 5 Keyframe animation | Complete | `#` in anchor keys was silently rejected — fixed, regression test |
| 6 Easing / presets | Complete | logo-glow preset not built |
| 7 Show Designer | Complete (v1) | timeline, markers (hold), edit/preview/live, frozen snapshot, validation, 8 templates, persistence; no clip resize-by-drag, no per-clip transition override |
| 8 Beat sync | Complete | master/first-playing deck, manual, free; phase-continuous tempo change; no "beat" trigger events |
| 9 Event stage clock | Complete | off/prepare/take follow of LiveService stage; never under blackout; override wins |
| 10 Import / packages | Partial | OS drop + bulk relink + `.dbdjshow` (SHA-256, re-id, non-destructive). Media files are NOT embedded; real OS drag gesture not automatable (IPC path tested) |
| 11 Navigation | Complete (light) | Creative Studio / Show Designer / Perform / Media / Output tabs; Mini DJ + Blackout always in header |
| 12 Safety | Complete (documented limits) | second spatial scale, fail-closed non-finite; animation loops capped ~3 Hz; blackout verified over animation/transition/show/tempo changes |
| 13 Perf / regression | Done | see report |

Hardware (DDJ, Launchpad, lighting, lasers) and macOS: not tested. Nothing arms physical outputs.
