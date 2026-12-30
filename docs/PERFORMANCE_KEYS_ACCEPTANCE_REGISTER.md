# Performance Keys: consolidated acceptance register

Four separate questions per item: **Implemented** (code exists) · **Automated** (software tests pass) · **Physical** (real device/OS/in-app run) · **Audible** (you listened and accepted). Nothing here is release-accepted. "n/a" = the question doesn't apply. Evidence detail: `docs/architecture/PERFORMANCE_KEYS_CHECKPOINT_REPORTS.md`.

| WP | Item | Implemented | Automated | Physical / in-app | Audible |
|---|---|---|---|---|---|
| 1 | UMX25 input, profiles, learn, takeover, panic | yes | yes | **UMX25 checklist done** (see hardware record) | n/a |
| 2 | Synth, presets, performance mixer | yes | yes | sound heard on the UMX25 session | partly (your "heard sound") |
| 3 | Smart Play, One-Finger Chords | yes | yes | on-screen keyboard only | no |
| 4 | Beat engine, arp, accompaniment | yes | yes (scheduling measured) | on-screen only | no |
| 5 | Sampler, drum kit | yes | yes | in-app, on-screen | no |
| 6 | Macros, zones | yes | yes | not run | no |
| 7 | Take recorder | yes | yes | in-app take recorded | n/a |
| 8 | Show bridge | yes | yes | not run with fixtures | n/a |
| 9 | Integration | yes | yes | in-app panels | no |
| 10 | Independent pitch/tempo, formant, stem capture | yes | yes (measured pitch/duration) | in-app: 49 variants built in the Worker in ~3.6 s, a note played a variant | **no** |
| 10 | Stem capture from a real separated track | yes | pure paths only | **not run** | no |
| 11 | Keys audio taps, multitrack WAV, read-back | yes | yes | **in-app (isolated Electron, new main process): two taps recorded, valid 48 kHz 16-bit WAVs, read back, opened in Production Studio** | no |
| 11 | Publish from Production Studio | yes | yes | not run | no |
| 12 | Resource bundles, `.dbdjpack` carriage | yes | yes | in-app macro pack round trip; **no second machine** | n/a |
| 12 | Show Designer keys clips | yes | yes | **not driven in the UI** | n/a |
| 12 | Mapping editor, Virtual Stage link | yes | yes (engine) | panel renders, stage window draws; **no fixtures** | n/a |
| 13 | Sessions | yes | yes | in-app recall/save/restore | no |
| 13 | Launchpad MK2 Keys profile | yes | yes (fake host) | profile loads in-app; **no Launchpad** | n/a |
| 13 | DDJ-SB + UMX25 + Launchpad together | n/a | no | **not run** | n/a |
| 14 | Pack manager | yes | yes | in-app install/off/on/remove; **no real third-party pack, no restart round trip of the pack store** | n/a |
| 14 | Multisample layers | yes | yes (choice, rate) | editor renders | **no** |
| 16–18 | Per-source mixer, modulation + tempo-synced LFOs, comping with lane volume/punch-in, OS-window pop-outs | yes | yes | in the throwaway app (pop-out window, punch-in recording, take comping); **no second monitor** | **no** |
| 18 | Live streaming stretch engine | yes | yes (worklet in OfflineAudioContext) | worklet loads and plays in the app | **no** |
| 19 | Hardware Acceptance workspace, diagnostics, pop-out test, monitor recovery | yes | yes | in the throwaway app; **UMX25 seen as connected, nothing else tried** | n/a |
| 19 | Quick start, accessibility fixes | yes | partly | in the throwaway app | n/a |

## Open before any release
1. UMX25 + Launchpad hardware pass for WP3–WP14 (note feel, pad feedback, Panic).
2. Listening pass: stretch (drums, vocals, pads), pitch shift ±12, formant on a real vocal, multisample layer joins, stem-captured loops.
3. Real stem capture from a prepared track; a cross-machine package/pack import (Windows→macOS).
4. Audio output latency: the browser reports about 50 ms against a 20 ms goal (output path of this machine). A real loopback measurement has not been made; do it in Settings → Hardware acceptance. Not met until measured otherwise.
5. macOS, soak, accessibility, beginner usability.
6. Decide: pack signing, Unified show packages carrying Keys resources, macro toggle mode.
7. A normal build and restart is required for the main-process changes (mix recorder, `read` IPC) to reach your app.
8. Work down Settings → Hardware acceptance (`docs/testing/pk/HARDWARE_TESTING.md`) with your equipment; nothing is accepted until you mark it.
