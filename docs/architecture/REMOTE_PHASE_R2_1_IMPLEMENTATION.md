# Remote Phase R2.1: Stabilisation and Mobile Validation (0.1.63)

Status: built, **uncommitted**. Physical iPhone/iPad acceptance is **outstanding**. R2.2 has not been started.

## 1. Discovery summary
- Starting point: commit `9fbdaae` (R1 + R2 + Auto DJ + R2A + the post-review nav/pairing fixes).
- No new transport and no new audio path were added. R2.1 adds measurement, capability detection, a bounded diagnostics channel, a hardened offer limiter, validation tooling and documents.
- Remote Audio uses engine taps and WebRTC only. A grep of `src/remote` and `electron/remote` finds no `getUserMedia`, `getDisplayMedia`, `desktopCapturer`, `loopback-capture` or `nativeRecorder`. It needs no microphone permission and no Windows loopback capture.

## 2. Requirements coverage
| # | Requirement | Result |
|---|---|---|
| 1 | Baseline regression | Typecheck clean; build OK; full suite 2220/2224 (one perf test timed out under load and passes alone; three skipped). Remote, event schema and Phase 7B planning tests pass. |
| 2 | Safari/WebKit automated testing | Playwright WebKit (iPhone 15 portrait/landscape, iPad gen 11 portrait/landscape, Desktop Safari) plus Chromium (Pixel 8, landscape, Desktop Chrome): 69 passed, 0 failed, 8 notes. **This is not physical Safari.** |
| 3 | Remote audio validation, Host-only wording | Audio regression run on the headless harness (24 of 27 checks pass; see section 5). Output-mode labels now say they describe the host speakers only; phones can always monitor privately. |
| 4 | Capability detection | `src/remote/web/caps.ts`; unsupported controls are hidden or disabled with an explanation. |
| 5 | Diagnostics panel (desktop) | Settings → Remote Access → Diagnostics (control and audio kept separate, whole-app CPU). |
| 6 | Diagnostic export | Phone and desktop; built from named fields; `assertNoSecrets` refuses paths, token words and PIN+digits. |
| 7 | Reconnection / interruption | 27 automated scenarios pass; optional Keep Screen Awake (needs HTTPS, see section 6). |
| 8 | Simultaneous control | Documented rule, automated tests with a **simulated** MIDI source (no hardware claim). |
| 9 | Security review + HTTPS strategy | Section 6. One finding fixed (offer limiter). |
| 10 | Physical device checklist | `docs/remote/PHYSICAL_DEVICE_ACCEPTANCE_TEST.md`, generated from `src/remote/checklist.ts`; also inside the phone's More tab with Pass/Fail/Not tested/N/A. All **Not tested**. |
| 11 | Cross-platform review | `docs/architecture/CROSS_PLATFORM_BUILD_STRATEGY.md`. macOS **not claimed**. |
| 12 | Acceptance gate and report | Done; stops here. |

## 3. Diagnostics design
- Control connection and audio stream are measured and shown separately (a healthy stream can sit beside a flaky control link and the reverse).
- The phone sends `{t:"diag"}` every 5 s; the server accepts one per 1.5 s per client and clamps every field, whitelists capability keys and strips control characters. Rolling windows hold 30 samples.
- Host-side: command-to-ack processing time, reconnect count (connections minus one per device), heartbeat age. State propagation delay is approximate (clock offset from ping/pong).

## 4. Simultaneous control (conflict resolution)
Hardware (MIDI/Launchpad), the desktop UI and every phone dispatch to one `CommandBus` in the renderer. **The last accepted write wins at the host**; every surface then converges to the host state on the next tick. Specifics:
- Faders/knobs: continuous values from several sources converge to the latest; independent controls never block each other.
- Remote loads onto a **playing** deck are refused; two phones loading the same idle deck: one wins, the other sees the result.
- Auto DJ queue edits carry the expected track id; a stale concurrent remove is refused (`stale`).
- A held CUE released from a backgrounded/disconnected phone is released exactly once.
- Tested in `tests/remote-r21.test.ts` with a simulated `midi` source. **Not validated with a physical DDJ-SB/Launchpad.**

## 5. Validation results
- Typecheck clean. Vitest: 2220 passed, 1 failed (`tests/perf/events.perf.test.ts`, passes in isolation, load-related). Earlier runs hit other load-related timeouts and a rare worker crash (0xC0000409) that never reproduced in isolation.
- `npm run test:remote-browsers`: 69 pass / 0 fail / 8 notes. `npm run test:remote-resilience`: 27 / 0 / 1 note.
- `npm run test:remote-audio` (headless port of the R2A checks): the functional checks pass (default off, permissions, one-tap Live, level ratio 1.00, fader, deck/CUE sources, two listeners, Remote only gate and fallbacks, delay, Auto DJ skip without a gap, cleanup). The **latency and underrun checks are not stable on this machine**: the same script run against the previous commit `9fbdaae` (built in a throwaway worktree, since removed) was equally unstable (one run clean, one with underruns 1→9 and no latency samples). The machine was busy (the user's own running app plus background agents). Measured medians varied between runs: Low 53–70 ms (one run 1240 ms), Balanced 70–207 ms, High 150–509 ms; R2A's quiet-machine baseline was 62.5 / 70.2 / 150.6 ms. **No R2.1 regression was demonstrated, but a clean latency number was not obtained on a loaded machine; repeat on a quiet machine.**
- Not testable automatically: Safari address bar, safe-area insets, home-screen mode, backgrounding/lock, Bluetooth/AirPlay, real phone Wi-Fi, WebKit WebRTC (Playwright's Windows WebKit has none; the page shows "This browser cannot receive live audio").

## 6. Security review
| Surface | Finding | Action |
|---|---|---|
| Pairing | 2-minute expiry, 5 attempts, auth rate limit 10/min/IP | unchanged |
| Sessions | hashed, re-verified every 3 s, revocable | unchanged |
| Request checks | Host/Origin checks, 4 KB cap, 16 clients, 4 listeners | unchanged |
| Audio signalling | a client could spam listen offers | **Fixed**: token bucket (burst 4, 1 per 3 s), tested |
| New diag message | new untrusted input | bounded (rate, size, clamped, whitelisted), tested with hostile values |
| Diagnostic export | could leak secrets | built from named fields + `assertNoSecrets` |
| Transport | signalling and control are plain HTTP/WS; audio is DTLS-SRTP encrypted | **Not secure transport; must not be described as secure.** |

HTTPS strategy (not auto-included): browsers on iOS distrust self-signed certificates and Wake Lock needs a secure context. Options: (a) per-install local CA with a profile the user installs on each phone, (b) a user-supplied certificate for a LAN name, (c) a tunnel. All add set-up cost and trust risk, so this is deferred to a hardening phase and must be a deliberate decision. Until then Keep Screen Awake cannot work and the UI says why.

## 7. Decisions and limitations
- Diagnostics are opt-in to view; nothing leaves the LAN.
- Finding for R2.2: on a small phone at scroll top the lower part of the Mixer fader sits behind the fixed nav until you scroll; some touch targets are under 36 px.
- Interface-change reconnection (Wi-Fi to cellular) could not be exercised (one interface).
- Outstanding: every physical-device check (`docs/remote/PHYSICAL_DEVICE_ACCEPTANCE_TEST.md`).

## 8. Visual evidence
`docs/remote/screenshots/r21-webkit-iphone-15.png`, `r21-webkit-iphone-15-landscape.png`, `r21-webkit-ipad-gen-11-.png`, `r21-webkit-ipad-gen-11-landscape.png`, `r21-webkit-desktop-safari.png`, `r21-chromium-pixel-8.png` (automated engines, not physical devices).

## 9. Next-phase readiness
R2.2 may begin only on approval. Carry-forward: the fader-under-nav finding, touch targets, a quiet-machine latency re-measurement, and physical results.
