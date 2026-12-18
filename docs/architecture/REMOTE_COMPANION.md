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
| Windows 11 | Chromium (mobile emulation: iPhone/iPad/desktop sizes) | **Automated, passed** (control, 0.1.60) |
| Windows 11 | Chromium phone, strict autoplay policy, audio streaming (R2A) | **Automated, 38/38 passed** (§12.6) |
| Windows 11 | physical iPhone / iPad Safari, Android Chrome, Edge, Firefox, Mac Safari | **Not tested** |
| macOS (ARM / Intel) | any | **Not tested** (no Mac environment) |
| Sleep/wake, IP change, router change | – | Implemented (5 s poll + resume hook), **not exercised** |
| DDJ-SB hardware → phone | – | Simulated MIDI only |

## 10. Decisions taken without explicit guidance

Cookie sessions (vs bearer tokens); `ws` library; renderer-hosted search; Auto DJ stop needs confirmation but eject/clear confirm is enforced server-side; deck C/D appear only when the desktop is in 4-DECK mode; hot cue "clear" and "eject" are the only confirm-gated deck actions; default profile for new devices is Full DJ (choose another before pairing); mDNS and HTTPS deferred.

## 11. Pre-existing issues found (not caused by this work)

`tsc` reported an unused `Stage` import in `src/library/events/EventOptimisationService.ts` (removed in 0.1.62), and `tests/phase7b-planning.test.ts` expected event `schemaVersion` 2 but events are schema 3 (test corrected in 0.1.61).

## 12. R2A — Remote Audio Output (0.1.62)

Goal: let an authorised phone, tablet or browser **hear** the mix (or the headphone/CUE mix, or one deck) from the one DJ engine, with Host only / Remote only / Host + remote output modes, without touching the real-time audio path.

### 12.1 Approach selected: WebRTC + Opus, sourced from taps inside the engine

| Option | Verdict |
|---|---|
| **WebRTC, Opus, sender in the renderer (chosen)** | Opus encode, packetisation, jitter buffer (NetEq: loss concealment, clock-drift time-scaling), congestion feedback and DTLS-SRTP are built into Chromium/Safari/Firefox and run on WebRTC's own threads, never the audio render thread. Stereo, low latency, works on iOS Safari. No new dependency. LAN needs no STUN/TURN. |
| WebSocket + raw PCM | ~1.4 Mbit/s per listener, TCP head-of-line blocking, no loss concealment or drift correction. Rejected. |
| WebSocket + Opus via WebCodecs | iOS Safari `AudioDecoder` support is too recent/uncertain; would need our own jitter buffer and drift handling. Rejected for compatibility. |
| HLS / Icecast-style HTTP | Seconds of latency. Rejected. |
| OS loopback capture | Explicitly ruled out: Windows-only here (`loopback-capture`), captures the room mix only (no CUE/deck), and cannot be muted independently of the stream. |
| WebRTC from the main process (native) | New native dependency per platform and no access to the engine's `AudioContext`. Rejected. |
| WASM Opus in an AudioWorklet + WebSocket | Puts encoder cost on the render budget and re-implements what WebRTC provides. Rejected. |

### 12.2 Audio taps (single authoritative engine)

`WebAudioEngine.getRemoteTap(source)` returns a node in the engine's own `AudioContext`; the remote layer connects a private chain to it and disconnects it when the listener leaves. Nothing is connected (zero cost) until a device listens.

* **master** — `guardOut`: after master gain and the clip guard, i.e. exactly what the speakers get (so EQ, effects, stems, crossfader, fader behaviour are all in it; the master recorder reads the same point).
* **cue** — a lazily built sum of the cue bus (PFL sends) and the master by the host's cue/master knob, **without** the host headphone level. Independent of the host's physical headphone routing, which is untouched. Works in stereo routing too (the cue bus exists even when no 4-channel device is present).
* **deck 1–4** — each deck's `post` node (after EQ/filter/FX, before pan and the channel fader), so a deck can be monitored regardless of its fader.

Per listener: `tap → gain (volume/mute) → delay (optional per-device offset, ≤1 s) → MediaStreamAudioDestinationNode → RTCPeerConnection`. Source switches re-connect the tap with a 40 ms fade and need no renegotiation. If the engine rebuilds its graph (output device change) the chains are re-created and `RTCRtpSender.replaceTrack` re-points the existing streams.

**Host speaker path.** `guardOut → hostGate → [hostDelay] → speakers`. Remote only sets the gate to 0; the streams, master recorder, meters, sound-to-light analysis and the headphone cue read the mix *before* the gate or on separate paths, so muting the room never mutes the stream. The delay node exists in the path only while a host delay > 0 is active (Host + remote with a live listener); at 0 the path is identical to before.

### 12.3 Signalling and permissions

Signalling reuses the authenticated WebSocket (`{t:"audio", a:{op:…}}`): the phone sends an Opus-only, stereo, bitrate-capped offer (≤3000 characters, exactly one audio m-section; video/data-channel offers are rejected); the host answers with host candidates only, rewritten to the one LAN address the server is bound to (Chromium hides local IPs behind `.local` names a phone may not resolve; other interfaces such as VPN/virtual switches are never advertised). The main process only authenticates, rate-limits (30 audio messages / 10 s per connection), permission-checks and relays; the renderer re-checks and owns the peer connections.

* Streaming is **disabled by default** (`audio.enabled`), as is every device's `audio` permission (`off | master | all`). The permission is independent of the control profile: a Read Only device can listen, a Full DJ device cannot until allowed. `master` limits a device to the master mix; cue and decks need `all`.
* Guests/unpaired clients never reach the audio path (no session → no WebSocket). A permission change, revoke, disconnect or turning streaming off closes the listener immediately and ends its stream; the music keeps playing. Lock stops commands only (listening is not control).
* Only the host can choose Remote only; the mode returns to Host only every launch. Remote only mutes the speakers only while at least one listener is actually receiving; if the last one leaves, the speakers return (default) or stay muted (host's choice).
* At most 4 simultaneous listeners.
* Media is DTLS-SRTP encrypted. The DTLS fingerprint travels in the SDP over the **plain-HTTP** WebSocket, so an active attacker on the LAN who can alter that traffic could interpose; HTTPS/WSS for the whole remote app remains deferred (R7). Do not describe the feature as secure transport. Audio is only offered on the one selected LAN interface (private addresses only).

### 12.4 Quality, latency, resilience

| Preset | Opus (stereo) | Packet time | Receive jitter-buffer floor (Chromium) | Intent |
|---|---|---|---|---|
| Low latency | 96 kbps (floor 48) | 10 ms | browser default | monitoring |
| Balanced | 128 kbps (floor 64) | 20 ms | 40 ms | default |
| High quality | 192 kbps (floor 96) | 20 ms | 120 ms | listening |

* **Adaptive bitrate:** a small controller samples loss and RTT every 2 s from the host's own `getStats`; two bad samples step the encoder ceiling down by 25 % (never below the floor), five clean ones step it back up. WebRTC's own congestion feedback and FEC remain active. **Not exercised under real congestion** (see 12.6): the controller is unit-tested on synthetic samples.
* **Jitter buffering / drift / loss:** NetEq on the phone (adaptive buffer, loss concealment, time-scaling for clock drift between the AudioContext-paced sender and the phone's output clock). Buffering is bounded by the browser's WebRTC stack (jitter buffer on the phone, pacer and encoder queues on the host) and by the engine's fixed-size delay lines (≤1 s per listener, none unless set); this app adds no queue of its own.
* **Reconnection:** if the stream or the control socket drops, the phone re-negotiates by itself with backoff; the host drops a listener after 8 s without a connection.
* **Synchronisation between devices:** *not synchronised*. Each device has its own network path, jitter buffer and output hardware (Bluetooth/AirPlay typically add ~100–300 ms and are invisible to the browser). The UI offers manual alignment only: optional host speaker delay (0–500 ms, off by default, Host + remote only) and a per-device delay (0–1000 ms). The host delay also delays what the room hears after a button press, which is why it defaults to off and applies only to the speaker path (not controllers, headphones, recordings or streams).
* **Estimated delay shown in the UI** = pipeline constant (22 ms) + packet time + RTT/2 + measured receive buffer + per-device offset. It excludes the device's output hardware.

### 12.5 Measured end-to-end latency (this machine, real Wi-Fi address, Chromium "phone")

Method: a click-train probe track (8 ms 1 kHz bursts every 2 s) plays on deck A; an analyser on the host's master tap and an analyser on the phone's received stream timestamp each onset with the shared system clock (±~6 ms polling resolution). Latency = phone onset − host onset, over many clicks per preset. This is mix → capture → Opus → RTP → jitter buffer → decode, **excluding the phone's output device** and with host and phone on the same computer (loopback through the LAN address), so a real Wi-Fi hop will add its own delay and jitter.

| Preset | Clicks measured | Median | Min – max | Estimate shown in the UI |
|---|---|---|---|---|
| Low latency | 13 | **62.5 ms** | 61.9 – 63.1 ms | 67 ms |
| Balanced | 13 | **70.2 ms** | 69.6 – 71.1 ms | 77 ms |
| High quality | 13 | **150.6 ms** | 150.0 – 151.6 ms | 156 ms |

The UI estimate runs 4–7 ms above the measurement (deliberately conservative). The loopback round trip was 1 ms and the receive buffer 35 ms (Low/Balanced) and 114 ms (High). These are same-machine numbers, **not** real Wi-Fi or phone-hardware figures.

### 12.6 Verification status

Automated (`tests/remote-audio.test.ts`, 30 tests): modes and mute/delay resolution, fallback, permissions (including Read Only + audio, master-only vs all), source gating, rate limit, SDP validation/shaping, candidate rewriting, bitrate adaptation, latency estimate, and the renderer host driven by a fake peer connection and fake engine taps (listener lifecycle, caps, failure isolation, rebuild).

Real app (Electron, throwaway profile, synthetic probe audio, Chromium phone with an iPhone UA and a **strict autoplay policy** at the machine's Wi-Fi address; `38 of 38 scripted checks passed`): Start-listening gesture, live stream level equal to the host tap (ratio ≈ 1.00), channel-fader change reflected, Remote only mutes the speaker gate while the stream and deck continue (position keeps advancing), local volume/mute leave the host master untouched, per-device mute, CUE mix silent until PFL then carries the cued deck while the master stays silent, deck sources, two simultaneous listeners (separate paired devices), listener drop and control-socket drop both recover automatically, Remote only fallback (speakers return / stay muted), Host + remote delay applied only in that mode, Auto DJ skip-triggered transition without a stream dropout, engine health (no new audio-clock stalls and 0 underruns over about 6 minutes with up to two listeners; the platform exposes no render-capacity figure here, so CPU cost was not measured).

**Not tested / not claimed:**
* Real iPhone/iPad Safari, Android Chrome, Windows/macOS Edge/Firefox/Safari: only emulated Chromium. Safari's gesture requirement is handled in code (element unlock in the tap handler) and exercised under Chromium's strict autoplay policy, **not on Safari**. iOS ignores `HTMLMediaElement.volume`, so the phone uses a WebAudio gain node there — this path is **untested on a physical iPhone**; a "use device buttons" fallback exists (`volumeMode`).
* Bluetooth, AirPlay and wired outputs, and their added delay; output-device pickers beyond what Chromium exposes.
* Real network congestion or loss (WebRTC cannot be shaped through the harness), real Wi-Fi latency, Wi-Fi power-save, multiple phones on one access point.
* Windows Firewall inbound UDP for WebRTC on a clean machine (the app's Private-network rule is expected to cover it; unverified). Corporate/guest "client isolation" networks block it.
* macOS host (nothing built or run on a Mac; the design uses only Web Audio/WebRTC, with no `loopback-capture` dependency).
* Perceptual quality (no listening tests with real music) and multi-minute drift on real hardware.

### 12.7 Limitations and decisions

* Listening is allowed in every mode when streaming is enabled and the device is permitted: "Host only" means *the host speakers are on*, so a phone can still act as a wireless CUE monitor (§2 of the brief); turn streaming off for a controller-only setup.
* Plain HTTP signalling (12.3). UDP is required between phone and host; there is no TCP/TURN fallback.
* The delay figures are estimates; devices are not sample-synchronised.
* Persisted per device: the listening permission. Volume, mute, offset and source are per session.
* A phone cannot switch the host's output mode (deliberate: a phone must not be able to silence the room).

## 13. R2.1 — Stabilisation and mobile validation (0.1.63)

See `REMOTE_PHASE_R2_1_IMPLEMENTATION.md`, `CROSS_PLATFORM_BUILD_STRATEGY.md` and `docs/remote/REMOTE_DIAGNOSTICS_GUIDE.md`. Adds diagnostics, capability detection, an audio-offer rate limit and validation tooling; no new transport. Plain HTTP remains not secure; physical device acceptance is outstanding; macOS is not claimed.

## 14. R2.2 — Mobile interface redesign (0.1.64)

See `REMOTE_PHASE_R2_2_IMPLEMENTATION.md`. Client-only: layouts (`layout.ts`), presentation preferences (`prefs.ts`), now-playing and audio strip, phone mixer views, waveform and library building blocks. No protocol, permission or engine changes.

## 15. R2.3 — Remote music organisation (0.1.65)

See `REMOTE_PHASE_R2_3_IMPLEMENTATION.md`. Host: `src/remote/organise.ts` (one read model over the existing stores), `librarySearch.ts` (collection order, temporary sort, advanced filters via the shared query engine), `RemoteHost.ts` (`collection`/`track`/`collections` queries, `queue.addMany`, revision counter `meta.collRev`). Server: `/api/collections`, `/api/collections/:id`, `/api/track/:id`, with `collections.browse` / `events.view` enforced in the main process. Phone: `Library.tsx`, `Collections.tsx`, `TrackBrowser.tsx`, `collStore.ts`. Ids are namespaced (`pl:`, `c:`, `bg:`, `bj:`, `set:`, `ev:`, `st:`) and never file paths.

## 16. R3A — Live waveforms and visual mixing (0.1.66)

See `REMOTE_PHASE_R3A_IMPLEMENTATION.md`. Host: `src/remote/waveform.ts` (DBW1 payload from existing analysis), `RemoteHost` waveform query + seek safeguards + phase ticks, `RemoteServer` `/api/waveform/:id` (gzip, revision cache). Phone: `playhead.ts` timing model, `waveStore.ts` cache, `waveDraw.ts`/`waveSched.ts` Canvas 2D, `Waveform.tsx` layouts and Auto DJ monitor.
