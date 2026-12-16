# DonkeyBillabongDJ Remote — architecture, plan and assessment

Status: **R1, R2 and a basic R4 Auto DJ supervisor built in 0.1.60** (2026-12-16). R0, R3, R4 (rest), R5, R6, R7 are documented below, not built.

## 1. Discovery findings (what already exists)

| Area | Finding | Consequence |
|---|---|---|
| Stack | Electron 44 (main = Node, renderer = React/Vite), TypeScript, SQLite in main. | Server belongs in main; no new runtime. |
| Audio / engine / library / Auto DJ | **All in the renderer**: `DJEngine`, `WebAudioEngine` (AudioWorklets), `LibraryStore`, `AutoDJ`, playlists. Main only does files, DB, DMX, stems. | The renderer is the authority. The server in main is a relay; it cannot own state. |
| Commands | `CommandBus` (`src/core/commands.ts`): action id + 0..1 value + source. UI, keyboard, DDJ-SB and Launchpad all dispatch here. | Remote uses the same bus with a new `"remote"` source. No parallel engine. |
| Safeguards | `lockPlayingDecks`, deck reservations (Auto DJ = A/B), Auto DJ queue guards, Prepared Stage queue lock. | Reused; remote adds checks on top, never around them. |
| Soft takeover | Exists for hardware only (`SoftTakeover`). | Remote shows authoritative values and sends absolute values; last writer wins (see §5). |
| Artwork | `dbdj-art://img/<sha1>` cache in userData. | Served as `/api/art/<40-hex>` only. |
| Track refs | File paths. | Never leave the host; opaque ids (`TrackIdIndex`). |
| Event plans, Set Studio, lighting, Virtual Stage | Rich, renderer-side, with arming / planning-only boundaries. | **Not exposed** in this release. The Phase 7B boundary (no auto-advance, no controller or lighting execution) is untouched. |
| Tests | Vitest, `FakeAudioEngine`. | New tests use the real engine + real server on loopback. |

## 2. Architecture

```
Phone browser ──HTTP/WS──► RemoteServer (Electron main, one LAN interface)
   ▲  state patches            │ auth · permissions · dedupe · rate · size limits
   │                           ▼ IPC (fixed channels)
   └─────────────────── RemoteHost (renderer) ──► CommandBus("remote") ──► DJEngine / AutoDJ / Library
                         publishes snapshot ≤10 Hz + ticks 12 Hz, only while a client is connected
```

* `src/remote/protocol.ts` – versioned protocol (v1), allowlist, parsing, profiles. Shared by every side.
* `src/remote/gate.ts` – per-connection duplicate / stale / out-of-order / rate gate; client parameter coalescer.
* `electron/remote/` – `RemoteServer`, `auth` (PIN, sessions, Host/Origin), `net` (interface discovery), `ipc` (settings, devices, power events).
* `src/remote/RemoteHost.ts`, `snapshot.ts`, `librarySearch.ts`, `trackIds.ts` – renderer glue.
* `src/remote/web/` – the phone app (React, built by `vite.remote.config.ts` to `dist/remote`, bundled in the installer).
* `src/ui/remote/` – Settings panel, top-bar badge, QR (local `qrcode-generator`).
* Dependencies added: `ws` (WebSocket server, MIT), `qrcode-generator` (MIT), `@types/ws`. No CDN, no cloud.

**Performance isolation.** The server runs in the main process, never in the audio worklet. The renderer builds snapshots on a timer only while ≥1 client is connected (zero cost when off). Slow clients: meter ticks are dropped above 64 KB queued, patches fall back to a full snapshot, connections above 1 MB are cut.

**Protocol.** hello/welcome (capabilities), full `state` then `patch` with revision + base (gap → client asks `resync`), `tick` (positions, levels; client interpolates using host time), `cmd`/`ack` with unique ids, `ping`/`pong`, `locked`, `bye`. Playback commands are never queued or replayed across a reconnect: the gate is per connection and the client fails pending commands locally.

**Beat-sensitive commands** (§16) are not exposed yet. When they are, the host engine/scheduler (`ActionScheduler`) must schedule them; late commands follow the staleness policy below (buttons older than 2 s after clock-offset correction are refused).

## 3. Security decisions

* Disabled by default; "start on launch" is a separate opt-in. One interface bound (never `0.0.0.0`); public/CGNAT/link-local addresses are never advertised.
* Pairing: one-time challenge in the QR + 6-digit PIN typed by the person (2 min, 5 attempts, single use) **or** host approval. QR carries no reusable credential.
* Sessions: 256-bit random token, stored only as SHA-256, HttpOnly + SameSite=Strict cookie, expiry configurable, revoked immediately (live sockets are cut at once and re-verified every 3 s).
* Host header must be an IP this machine owns (or loopback) on the right port → DNS rebinding refused (421). Origin must equal Host → cross-origin / cross-site WebSocket refused (403).
* Rate limits (pairing 10/min/IP, general 600/10 s, commands 120/s per connection), 4 KB message cap.
* Command allowlist (`busRule`) – no generic action execution, IPC bridge, shell or filesystem access; static files resolve inside the web root only; artwork only by 40-hex id; no source maps served.
* Permissions are enforced in main **and** re-checked in the renderer; a custom capability list can only narrow a profile.
* **HTTP is not encrypted.** Local HTTPS needs a certificate the phone trusts (a self-signed one is rejected by Safari for WebSockets/service workers unless a profile is installed; a public CA cannot issue for a private IP). Deferred; documented in the UI and Help. Safari secure-context features (service worker, some APIs) are therefore unavailable; the app needs none.

## 4. Library / large-library design

Search runs in the renderer over the existing in-memory library with a cached lower-case haystack; 30-per-page, ≤50, cancellable (HTTP abort → `cancel` IPC → scan stops). Measured: 100,000 tracks, filtered query, see §7.

## 5. Multi-surface arbitration (current rules)

Deterministic **last-writer-wins at the host** for continuous controls, same as DDJ-SB vs UI today. Older absolute values are dropped by sequence. A phone ignores echoes for a control while its finger is on it (and 350 ms after). Hardware changes appear on the phone through the same state patches. Auto DJ keeps ownership of A/B while it runs; remote loads there are refused. Soft takeover for remote sliders is not implemented (sliders start from the real value, so there is no jump on first touch).

## 6. Phase plan

| Phase | Scope | Status |
|---|---|---|
| R0 | Cross-platform foundation (below) | Assessed; build/test on macOS **not done** |
| R1 | Server, pairing, auth, sync, settings, status | **Built 0.1.60** (no mDNS, no HTTPS) |
| R2 | Decks, hot cues, mixer, library, load | **Built 0.1.60** |
| R4-lite | Auto DJ monitor + queue management | **Built 0.1.60** |
| R3 | Waveforms (compact data + local render), loops, beat jump, effects, stems, layouts | Not built. Needs: waveform data endpoint from `preparation.loadWaveform`; scheduler-based quantised commands. |
| R4 | Collections (crates/smart crates/blends), Set Studio, Event Manager (read-only) | Not built. Event Manager must stay read-only. |
| R5 | Lighting + Virtual Stage monitoring | Not built. Must never arm output; reuse `LightingPerformance` ownership. |
| R6 | Guest request page, more profiles | Not built. Needs separate guest origin/credential and moderation queue. |
| R7 | Hardening: HTTPS decision, soak tests, 5+ clients, physical-device matrix, mDNS | Not built |

## 7. Acceptance and measurements (0.1.60)

Automated (Vitest, `tests/remote-*.test.ts`, 40 tests): protocol/allowlist, gate, pairing/sessions, Host/Origin, interface discovery, 20 end-to-end tests through a real HTTP+WS server, real `DJEngine`/`AutoDJ`, fake audio device (auth, rebinding, cross-origin, traversal, oversize, flood, replay, revocation, lock, permissions, hardware→remote sync, remote→desktop, held-cue release, Auto DJ), and library search on 100,000 synthetic tracks (filtered page well under the 250 ms budget on the dev laptop).
Real-app run (scratch profile, real Electron, real Wi-Fi address `192.168.x.x:8765`, phone-size Chromium with emulated touch, **not** Safari): 30/30 scripted checks (pair, wrong PIN, library, load, play, hot cue, tempo, mixer, simulated DDJ-SB → phone, Auto DJ start/queue edit, host disconnect/auto-reconnect, lock, five form factors without horizontal overflow). Round trip on the same machine ≈ 1 ms; **real Wi-Fi latency was not measured**. Screenshots: `docs/remote/screenshots/`.

## 8. R0 — cross-platform assessment (code-level; nothing built or run on macOS)

| Component | Finding | Class |
|---|---|---|
| Electron main, renderer, Vite | Pure JS; `mac` target already in `package.json` (universal DMG, hardened runtime, entitlements, mic string). | Compatible |
| Remote server, protocol, phone app | Node `http`/`ws`, `os.networkInterfaces`, Web APIs; no OS APIs, path handling via `path`. Interface-name heuristics cover `en0`, `utun`, `bridge`, `vEthernet`. | Compatible (untested on macOS) |
| Audio engine | Web Audio / AudioWorklets in Chromium → Core Audio on macOS. Quad (headphone cue) routing depends on the device. | Compatible; verify |
| MIDI (DDJ-SB, Launchpad) | Web MIDI → Core MIDI. Pioneer ships no macOS driver requirement for class-compliant mode but DDJ-SB audio/jog behaviour needs checking. | Compatible; **hardware test required** |
| Stems (`onnxruntime-node`) | Package carries darwin binaries; Apple-Silicon ARM64 present; CoreML/GPU acceleration not configured. | Config change; verify speed |
| ffmpeg-static | Per-arch binary; `x64ArchFiles` already handled in universal build. | Compatible |
| `loopback-capture` | Windows only (excluded from mac files). Used for system-audio capture. | **Windows-only feature**; needs alternative (Core Audio tap / BlackHole) |
| DMX / Art-Net / sACN / USB DMX | UDP and Web Serial: portable; FTDI drivers differ. | Compatible; hardware test |
| Packaging | electron-builder mac target exists; no signing / notarisation credentials in repo. | Needs Apple Developer ID |
| CI | Not assessed beyond `npm run dist:mac` existing. A macOS runner workflow is needed. | Not done |
| Firewall / permissions | macOS Application Firewall prompts on first listen; Local Network privacy applies to apps that *connect*, mostly not to listening. | Documented in Help |

**Verdict:** no known blocker for running the desktop app on macOS except `loopback-capture` (feature loss) and code signing. **macOS compatibility is not claimed**: it has not been built or run on a Mac. Minimum OS versions will be set from Electron 44's supported list after the first Mac build.
Recommended order: (1) CI job on `macos-14` for typecheck + tests; (2) unsigned arm64 build and smoke run; (3) DDJ-SB/Launchpad/audio-device pass; (4) signing + notarisation; (5) universal DMG.

## 9. Test matrix status

| Host | Client | Status |
|---|---|---|
| Windows 11 | Chromium (mobile emulation: iPhone/iPad/desktop sizes) | **Automated, passed** |
| Windows 11 | physical iPhone / iPad Safari, Android Chrome, Edge, Firefox, Mac Safari | **Not tested** |
| macOS (ARM / Intel) | any | **Not tested** (no Mac environment) |
| Sleep/wake, IP change, router change | – | Implemented (5 s poll + resume hook), **not exercised** |
| DDJ-SB hardware → phone | – | Simulated MIDI only |

## 10. Decisions taken without explicit guidance

Cookie sessions (vs bearer tokens); `ws` library; renderer-hosted search; Auto DJ stop needs confirmation but eject/clear confirm is enforced server-side; deck C/D appear only when the desktop is in 4-DECK mode; hot cue "clear" and "eject" are the only confirm-gated deck actions; default profile for new devices is Full DJ (choose another before pairing); mDNS and HTTPS deferred.

## 11. Pre-existing issues found (not caused by this work)

`tsc` reports an unused `Stage` import in `src/library/events/EventOptimisationService.ts`, and `tests/phase7b-planning.test.ts` expects event `schemaVersion` 2 but gets 3 — both in uncommitted Phase 7 work.
