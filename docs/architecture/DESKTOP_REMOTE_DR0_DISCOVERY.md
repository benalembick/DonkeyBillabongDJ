# Distributed Desktop DJ (Master / Desktop Remote) — WP0 discovery report

Status: **DR0 checkpoint. Discovery only. No application code changed, nothing committed.**
Date: 2026-12-24. Repository version: **0.1.70** (HEAD `cfcd986`, branch `main`).

How to read the evidence labels: **[read]** = I opened the code/doc; **[counted]** = a command output; **[inferred]** = reasoned from the above, not verified; **[unverified]** = needs a check before anyone relies on it.

---

## 1. Baseline

| Item | Finding |
|---|---|
| Version | 0.1.70; recent commits are releases 0.1.66–0.1.70 (the old "R3A uncommitted" notes are now stale: those releases are committed). |
| Working tree | **73 uncommitted entries** [counted]: 35 modified + new files. All Laser Studio LS1C/LS2/LS3A work, Launchpad laser actions, lighting stage, docs. **Untouched by this report** except one new file (this one). |
| Collision risk | The uncommitted set modifies `src/app/createApp.ts`, `electron/lighting/dmxNet.ts`, `src/lighting/stage/*`, `src/setstudio/DocStore.ts`, Help. WP1 will also edit `createApp.ts` heavily. See risk R-1. |
| Type check | `tsc --noEmit` clean (14 s). |
| Tests | `vitest run`: **198 files, 2706 passed, 3 skipped, 0 failed**, 150 s (PowerShell, per the Git Bash casing note). This is the regression baseline, on Windows only, **with the uncommitted laser work included**. |
| macOS | Never built or run on a Mac [read: `CROSS_PLATFORM_BUILD_STRATEGY.md` says so explicitly]. CI builds a universal DMG (`release.yml`) but no test has executed on macOS. |
| Mobile remote physical acceptance | `docs/remote/PHYSICAL_DEVICE_ACCEPTANCE_TEST.md` is a checklist whose rows are "Not tested" [read, first 30 lines only]. Per your instruction I assume **no physical cross-platform validation exists**. Automated Playwright (WebKit/Chromium) runs exist in `scripts/remote-e2e`, which are not physical tests. |

## 2. Current architecture (what matters for this feature)

### 2.1 The renderer is the authority, not the main process
[read: `REMOTE_COMPANION.md`, `createApp.ts` `App` interface]

* `createApp()` builds one `App` object in the **renderer** with ~60 services: `engine` (DJEngine), `audio` (WebAudioEngine + AudioWorklets), `library`, `playlists`, `collections`, `trackIntelligence`, `autoDJ`, `setStudio`, `events`, `lighting`, `showStudio`, `virtualStage`, `laserStudio`, `production`, `controllers`, `launchpad`, `stems`, `streaming`, `mixRecorder`, `packages` and so on.
* **All 130 UI files that call `useApp()`** [counted] take that object from React context. Components read engine state via `useEngineState()` / `useLibraryState()` and write via `bus.send(action, value, source)` (`CommandBus`, `src/core/commands.ts`).
* Electron **main** owns: SQLite (`electron/library/db.ts`, built-in `node:sqlite`, so no native SQLite module), file IO, tag writing, ffmpeg, stems worker, ONNX, DMX/Art-Net/sACN output, updater, and the remote HTTP/WS server.
* Consequence: main is a *relay and persistence layer*; **live state lives in the master's renderer**. A "master service layer in main" does not exist and must not be assumed.

### 2.2 The seam that already exists
* `src/platform/index.ts` defines `Platform` / `DesktopBridge` (≈ 30 typed bridge groups: `db`, `stems`, `lighting`, `ai`, `acquire`, `streaming`, `packages`, `mixRecording`, `remote`…). Only **11 src files** touch `window.dbdjDesktop` directly [counted]; everything else goes through `Platform`. This is the natural place for a *persistence* adapter.
* It is **not** sufficient as the service abstraction: stores (`LibraryStore`, `CollectionStore`, `SetStore`…) hold their own in-memory state and logic and load once at startup. Swapping their persistence for a remote one would give two stateful authorities that never learn of each other's writes.
* `electron/preload.ts` exposes a fixed list of named channels (157 `ipcRenderer` references) and main registers **131 `ipcMain.handle/on`** across 9 files [counted] (`main.ts` 52, `acquire` 21, `remote` 14, `stems` 13, `streaming` 8, `mixRecorder` 8, `package` 6, `updater` 5, `lighting` 4). None is generic; good. None may be forwarded over the network wholesale.

### 2.3 Existing mobile Remote Access (reuse inventory)
[read: `electron/remote/{RemoteServer,auth,net,ipc}.ts`, `src/remote/*`, `docs/architecture/REMOTE_COMPANION.md`]

| Capability | Where | Reusable for desktop remote? |
|---|---|---|
| HTTP + `ws` WebSocket server, LAN-only bind, private-address filtering, rotating interface choice, sleep/wake and network-change refresh | `RemoteServer.ts`, `net.ts`, `ipc.ts` | **Yes** as the transport host; needs TLS and a second channel class |
| Pairing: single-use challenge + 6-digit PIN (2 min), 5 attempts, host-approval requests, rate limiter, 256-bit session tokens stored as SHA-256, revocable, 30-day expiry, per-device caps and audio permission, Host/Origin validation | `auth.ts` (unit-tested, Electron-free) | **Yes**, almost unchanged. Add a *device kind* (`mobile`/`desktop`) and role profiles |
| Capability model (11 caps) and 4 profiles | `protocol.ts` | **Extend** (needs ~25+ caps; roles in WP8) |
| Whitelisted command vocabulary (`busRule`, no generic exec), confirm-gated actions, momentary press/release release-on-disconnect | `protocol.ts` | **Yes**: this is exactly the "explicitly registered and validated operations" pattern the brief wants |
| State sync: `state` (full) / `patch` (base rev) / `tick` (playheads, levels), `resync`, `hello`/`ping` with `now`/`serverTime` | `protocol.ts`, `RemoteHost.ts`, `snapshot.ts` | **Partly.** Revisioned full+patch is reusable; the *payload* is a compact phone view (`RemoteState`), not enough to drive the desktop UI (see §4) |
| Opaque track ids | `trackIds.ts` | **Yes**: already solves the "no filesystem paths" requirement for deck/library |
| Remote library search, collections browse, organise | `librarySearch.ts`, `organise.ts`, `collStore.ts` | Reuse the host half; paging exists |
| Waveform transfer + caching + scheduling | `waveform.ts`, `waveStore.ts`, `playhead.ts` | **Yes**, strongest reuse for WP3 |
| Audio: host WebRTC/Opus (`RemoteAudioHost`), sources master/cue/deckN, per-device permission, bitrate adaptation, latency estimate, host-delay alignment | `RemoteAudioHost.ts`, `audio.ts`, `web/listener.ts` | **Yes**; a desktop client's renderer can be the listener. Preview and local device select are new |
| Diagnostics | `diag.ts`, `RemoteDiagnostics.tsx` | **Extend** |
| Persistence | `userData/remote/devices.json`, `settings.json` (mode 0600) | Extend |

Hard limits in the current design that the new work must go around:

1. **`MAX_MESSAGE_BYTES = 4096`** for any WS message/HTTP body [read]. Fine for control; unusable for library pages, project documents, waveform or uploads. Needs separate bounded bulk endpoints.
2. **Plain HTTP/WS, no TLS** [read: "HTTP is not encrypted… HTTPS deferred"]. The brief requires encrypted transport and host identity verification. Safari could not trust a self-signed cert; a desktop Electron client **can** pin a host certificate fingerprint, so this is tractable here (but still new work; mobile can stay HTTP until separately decided, or migrate, see §5).
3. **No mDNS** in the repo or `package.json` dependencies [counted]. Only dependency for the server is `ws`.
4. **Device credentials are hash-only on the host**. A desktop client must store its raw token → needs Electron `safeStorage` (DPAPI on Windows, Keychain on macOS) [unverified on macOS].
5. Capabilities and `RemoteState` assume ≤4 decks, one phone-shaped view.

### 2.4 Platform-dependent surfaces
* **MIDI**: Web MIDI in the renderer (`ControllerManager`), permission allow-listed in `main.ts`. A controller plugged into a remote desktop is naturally read by *that* machine's renderer. Launchpad LED feedback and soft takeover are renderer logic reading engine state, so they need a **mirrored engine state** on the remote [inferred].
* **Audio**: Web Audio in the renderer; output device selection is local per machine. Track audio is read in the renderer via `readAudioFile(path)` → ArrayBuffer and decoded there [read in preload]. Stems run in a main-side worker (ONNX).
* **Native**: `onnxruntime-node`, `ffmpeg-static` (universal-arch handling configured), optional Windows-only `loopback-capture`. No native SQLite. No native mDNS today.
* **Lighting/laser output**: DMX in main (`dmxNet.ts`, serial); laser/lighting arming is a local on-screen approval with interlocks (memory: "never arm real outputs"; modules documented in `LASER_STUDIO_*`, L1–L5 docs).

## 3. Functional parity matrix

Classes: **R-Live** = live mirrored state + validated commands; **R-Data** = master-authoritative data, remote reads/edits via commands with revision checks; **R-Local** = runs fully locally on the remote with synced scene data; **Host-only** = remains on the master (remote may show status); **Local-only** = per-machine, not synced; **Excluded** = must not be remote in this programme.
"Brief WP" says where the brief already scopes it; **"?"** = not mentioned in the brief, my proposed class needs your decision.

| Module | Today (locus) | Local-hardware / local-FS dependency | Proposed class | Brief WP | Notes |
|---|---|---|---|---|---|
| Decks 1–4: transport, cue, hot cues, loops, beat jump, slip, tempo/pitch, keylock, sync | renderer `DJEngine` | Web Audio | R-Live | 3 | Mobile already covers a subset (play/cue/sync/keylock/tempo/seek/hot cues/eject). **Loops, beat jump, slip not in the remote vocabulary**; need engine-action audit |
| Mixer, crossfader, EQ, filter, headphone mix | renderer `MixerRegistry` | audio device | R-Live | 3 | Mobile covers channel gain/EQ/filter/crossfader/master |
| FX bar, sampler | renderer | none | R-Live | 3 | Not in mobile vocabulary |
| Stems (live performance) | renderer `StemPerformance` + main worker | ONNX in main | R-Live (controls); separation job = Host-only job | 3 | Remote triggers jobs, master computes |
| Auto DJ | renderer `AutoDJ` | none | R-Live | 3 | Mobile supervisor exists; extend to full config |
| VU/meters, master/cue status | renderer | none | R-Live (tick stream) | 3 | `tick` already carries levels |
| Waveforms/overview | renderer `preparation` + DB | none | R-Live + local render | 3 | Reuse R3A |
| Beat grid editor | renderer `BeatGridService` | none | R-Data | 3 | Edits are shared master data |
| Library browse/search/sort/filter | renderer `LibraryStore` + SQLite | file paths | R-Data | 4 | Paged queries; opaque ids; never ship DB |
| Metadata/tag editing, bulk edit, ratings, tags | renderer + main tag writer | **writes audio files on master** | R-Data (master performs write) | 4 | Needs confirm + revision check; file corruption risk if concurrent |
| Track Intelligence/provenance | `trackIntelligence` | none | R-Data | 4 | |
| Analysis status/queue | `AnalysisService` | CPU on master | Host-only job, R-Data status | 4 | |
| Crates, folders, playlists, saved searches, Smart Crates | `CollectionStore`, `PlaylistStore`, `library/query` | none | R-Data | 4 | Mobile is read-only here today |
| Blend Groups, Journeys | `BlendGroupService` | none | R-Data | 4 | |
| AI Set Studio, Auto Cue, Transition Lab, prepared transitions | `setStudio`, `autoCue`, `transitionLab`, `DocStore` | AI key in main | R-Data; AI calls stay on master | 4 | **API keys never leave the master** |
| Event Sets, Event Execution Plans, Prepared Stage Sets, planning index, optimisation | `events`, `eventPlans`, `planningIndex` | worker | R-Data | 4 | Immutable plans/snapshots/provenance must be preserved; read-only for lesser roles (`events.view` already gated) |
| Live Performance Browser | `live` | none | R-Live | ? | Advisory only |
| Track Tracer | `tracer` | file reads | R-Data | 4 | |
| Background tasks | assorted | CPU | R-Data (status/cancel) | 4 | Needs unified job model; **does not exist today** [inferred] |
| Remote file upload/import | none | master FS | new | 4 | Controlled import, dedupe, approved destination |
| Remote audio monitoring | WebRTC host | local device select | R-Live (existing) | 5 | |
| Remote preview | `HeadphonePreview` (master 4-ch routing) | master audio | **new, client-local playback of fetched media** | 5 | Master preview would touch master audio; propose authenticated ranged fetch decoded on the remote |
| DDJ-SB / MIDI controllers | `ControllerManager` | **USB MIDI on the machine it's plugged into** | R-Live (remote renderer maps MIDI → remote bus) | 6 | MIDI ≠ audio; DDJ-SB audio stays with whoever owns the physical card |
| Launchpad MK2 + profiles + LED | `LaunchpadPerformance` | USB MIDI | R-Live | 6 | LED needs mirrored state; some profiles drive lighting/laser (laser actions in uncommitted work) and must stay safety-gated |
| Lighting Studio, effects, sequencer, music-sync | `lighting`, `showStudio`, `intelligentLighting` | DMX output in main | R-Data for design; **output Host-only** | 7 | Safety interlocks unchanged |
| Virtual Stage, fixtures/venue, templates | `virtualStage` (three.js) | none | R-Local render + synced scene data | 7 | Camera/layout local |
| Pixel Studio, Lighting Academy | `pixelStudio`, `lightingAcademy` | none | R-Data / Local-only | ? | |
| Laser Studio editing/preview | `laserStudio`, `laserEffects`, `laserShows` | physical output | design/preview R-Data; **arming, safety, output Excluded** | 7 | Explicit: no remote arming |
| DJ↔lighting automation (L5) | `djLighting` | DMX | Host-only; status visible | 7 | |
| Mix recorder / master recording | `mixRecorder` (renderer→main chunks) | disk on master | Host-only; start/stop maybe R-Live | ? | |
| Mashups / Live Mashup / Practice | `liveMashup`, `practice` | none | R-Live? | ? | Not in brief |
| Production Studio, Vocal Studio, Live Looper, Drum Transcriber | `production`, `vocal`, `looper`, `drums` | **microphone, audio devices, disk** | **Excluded** from v1 (per-machine or master-only) | ? | Recording/monitoring is hardware-local; propose explicit exclusion |
| Streaming (Spotify/Audius), Spotify Local | `streaming`, `spotify*` | credentials in main; Spotify session is device-bound | Host-only; browse metadata maybe | ? | Credentials never leave master |
| Acquire (download/convert/capture) | `acquire` (main) | master FS, loopback capture | Host-only | ? | |
| Portable packages | `packages` | FS dialogs, >4 GB untested | Host-only (+ remote-triggered?) | ? | |
| Learn / Teach Me / Coach / Training | local sandbox services | none | Local-only | ? | Isolated sandbox by design |
| Settings: audio device, controller, MIDI, engine | per-machine | **yes** | Split: *host settings* (remote-editable, role-gated) vs *client settings* (local) | 2 | Currently one unscoped Settings page |
| Help/About/Updates/Keyboard shortcuts/Workspace layout | local | none | Local-only | 2/8 | Updates must be per-machine; version compatibility surfaced |

### Operations unsafe or unreliable remotely (proposed deny/guard list)
* Laser/DMX arming, safety override, e-stop *clear* (view-only status; e-stop *trigger* may be allowed later, to be decided).
* Eject/clear on audible deck, master level, mass delete, library removal, tag writes to files (confirm + role).
* Sample-accurate scratching or jog: network jitter makes it unsuitable; mobile already uses a bounded `scratch` message. No claim without measurement.
* Settings that re-initialise audio devices or the engine mid-performance.
* AI provider keys, streaming credentials, filesystem browsing, arbitrary path open/save dialogs.
* Anything calling Electron dialogs (`openAudioFiles`, `openFolder`, `saveTextFile`…): these must become explicit client-side file pick + upload or master-side approved locations.

## 4. Proposed architecture

### 4.1 The decision the whole programme turns on
The UI cannot "just use a remote adapter" at the IPC level, because the stateful logic is in the renderer, not behind IPC. Options considered:

| Option | Idea | Verdict |
|---|---|---|
| **A. Proxy every service** | Implement the ~60-member `App` as remote proxies | Maximal fidelity, but each service's API is rich and synchronous-feeling; enormous and brittle |
| **B. Stream pixels/UI** | VNC-style | Violates "local rendering", latency, no |
| **C. Tiered hybrid (recommended)** | A `RemoteApp` that builds a real `App` shell in *client mode*: (1) **live tier**: `RemoteEngine`/`RemoteMixer`/`RemoteAutoDJ` expose the same read interface (`getState()`, `on("state")`) as the real ones, fed by revisioned snapshots+patches+tick, and a `RemoteCommandBus` that sends validated commands; (2) **data tier**: the existing store classes run in a *replica* mode, hydrated by paged master queries and kept current by a change feed, with every mutation routed to the master as a typed command carrying the base revision; (3) **local tier**: Virtual Stage, layout, shortcuts stay local | Reuses UI and store code; the new risk is concentrated in replica mode |

Recommendation: **C**, with a time-boxed spike inside WP1 (before DR1) that takes one live module (deck + mixer) and one data module (playlists) end to end, so DR1 reviews a working vertical slice, not a diagram.

### 4.2 Layers
1. **Contracts** (`src/distributed/contracts`): pure TS, versioned, no Electron/DOM. Envelope `{v, kind: cmd|query|resp|snap|patch|sub|err|cap, id, rev…}`; per-operation registry entry = `{id, schema validator, required capabilities, role min, idempotent?, confirm?, throttle class}`. Reuses the pattern in `busRule`.
2. **Host (master)**: extend `RemoteServer` with a *desktop client class* and an operation router. Handlers execute in the master renderer via the existing `to/from-renderer` bridge (state lives there) or in main where the data lives (SQLite reads, uploads).
3. **Client (Desktop Remote)**: new `DesktopRemoteClient` in the remote machine's **main** process (owns TLS, credentials, reconnect, pinning) exposed to its renderer through a *new narrow preload group*, never a generic bridge. The remote renderer does **not** construct `WebAudioEngine` for programme output, and does not open SQLite (satisfies the "no independent playback engine / no DB" rule).
4. **Mode switch**: `OperatingMode = standalone | master | remote` stored per machine; change requires app restart-style controlled workflow with a "playback active" guard.
5. **Transport**: TLS (self-signed per-install cert, SHA-256 fingerprint shown at pairing and pinned by trusted hosts), WS for control/state, HTTPS for bulk (library pages, waveforms, uploads, preview media), WebRTC for audio (existing). Rate limits and bounded message classes per channel.
6. **Discovery**: mDNS/Bonjour `_dbdj._tcp` advertising session name, device, OS, app version, protocol range, fingerprint prefix; manual IP:port fallback. Library choice open (R-5).
7. **Time**: reuse `hello.now`/`ping`/`serverTime` offset estimation; remote playheads extrapolated from `{position, rate, serverTime}`, as R3A already does.
8. **Ordering/concurrency**: per-session monotonic `seq`; master `rev` for state; data entities carry `rev`; high-rate controls coalesced last-write-wins per control id; **non-idempotent commands never auto-retried** (client surfaces failure); no offline queue (WP8 rule).
9. **Roles**: `operator | library | lighting | observer` mapped to capability sets; capability list extended; laser safety caps simply absent from every role.

### 4.3 What stays unchanged
Standalone path (a `LocalAppFactory` is today's `createApp`), the mobile protocol v1 (kept alive; desktop clients use a new protocol major negotiated in `hello`), the immutability and eligibility logic in events/prepared sets (the master still executes it; remote only submits commands).

## 5. Risks

| ID | Risk | Severity | Mitigation / decision needed |
|---|---|---|---|
| R-1 | 73 uncommitted files incl. `createApp.ts`; WP1 will refactor `createApp.ts` | High | Please commit/shelve the laser work (your call) or have me work on a new branch from a clean base; I will not commit it |
| R-2 | **macOS master has never been run**; DR3 depends on it | High | Add a *pre-DR2 macOS baseline*: install CI DMG on the Mac, run standalone + existing mobile remote, record results. Without it, DR3 failures can't be attributed |
| R-3 | Replica-mode stores (option C) may be harder than estimated; stores assume sole ownership of state | High | Vertical-slice spike in WP1; per-store audit of load/mutate/notify paths |
| R-4 | `createApp.ts` is a 1,394-line construction root; 60 services; client mode must not instantiate audio/DB-bound ones | Medium-High | Introduce an explicit service-factory per mode |
| R-5 | mDNS: no dependency present; macOS Local Network permission (15+) and Windows Firewall can silently block multicast/inbound | Medium | Pick a maintained pure-JS lib [unverified: I have not checked npm for the current maintained option or its mac behaviour]; manual entry always available; document firewall steps |
| R-6 | TLS: self-signed cert generation needs a library or Node's crypto only [unverified: Node core has no X.509 generator; likely a small dependency]; pinning must survive IP changes | Medium | Identity = keypair fingerprint, not IP; decision at DR1 |
| R-7 | Secure credential storage (`safeStorage`) availability/behaviour on unsigned macOS builds | Medium | [unverified] test on the Mac; fall back to blocking pairing persistence, not plaintext |
| R-8 | Controller latency over LAN (jog, scratch) | Medium | Measure in DR6; mark unsuitable ops; no latency claims before |
| R-9 | Metadata/tag writes concurrent with master playback of the same file | Medium | Master serialises writes; confirm; existing playback-aware processing doc applies |
| R-10 | Security surface grows from phone-grade to full-data (library, projects, uploads) | High | Whitelisted operations only, role caps, size/rate limits, upload validation, fuzz tests on the router; independent review at DR2 |
| R-11 | Per-machine settings page conflates host and client settings | Medium | Split before exposing Settings remotely |
| R-12 | Test baseline excludes any distributed behaviour; timing tests are flaky when the user's own app is running (known) | Low-Med | Use throwaway profiles/ports (existing e2e pattern), loopback two-process harness |
| R-13 | Scope not covered by the brief (§3 "?" rows) | Medium | Decisions below |
| R-14 | Existing mobile clients across a protocol bump | Medium | Keep v1 frozen; desktop uses v2 on a separate path; migration doc + tests |

## 6. Recommended implementation sequence

0. **Pre-work (before WP1):** decide R-1; macOS standalone baseline (R-2); decide §7 questions.
1. **WP1** — contracts + operation registry + `LocalAdapter` + `RemoteAdapter` + client-mode service factory; spike one live + one data slice; adapter-equivalence tests (same suite run against both adapters over an in-process loopback). → DR1
2. **WP2** — operating mode, TLS + pinning, discovery, pairing reuse, device panel. Two-process loopback tests on Windows; then Mac↔PC connect smoke. → DR2
3. **WP3** — live tier (decks/mixer/FX/stems/Auto DJ/waveforms/clock). → DR3 (first physical)
4. **WP5 before WP4?** Suggest swapping: audio monitoring (mostly existing) is smaller and de-risks the physical test, while WP4 (library/projects) is the largest. Your order is acceptable; flagging only.
5. **WP4** → DR4, **WP5** → DR5, **WP6** → DR6, **WP7** → DR7, **WP8** → DR8, **WP9** → DR9.

Honest size note: this is a multi-release programme (the mobile remote took ~10 releases to reach R3A). WP1+WP2 alone are large.

## 7. Decisions requested at DR0

1. **Architecture:** approve option C (tiered hybrid) with the WP1 vertical-slice spike?
2. **Working tree:** will you commit/shelve the laser work, or should I branch from the current state and never touch those files outside the unavoidable `createApp.ts` edits?
3. **macOS baseline:** can you run the standalone app on the Mac and report back before DR2/DR3?
4. **Unscoped modules** (§3 "?" rows): accept my proposals (Production/Vocal/Looper/Drums Excluded; streaming/acquire/packages/mixrec Host-only; Learn Local-only)?
5. **Mobile TLS:** keep mobile on HTTP for now (desktop gets TLS), or plan HTTPS for mobile separately?
6. **Version:** repo is 0.1.70. Recommendation: interim test builds as **0.1.7x** pre-releases (the pending laser work likely takes 0.1.71), and ship the finished feature as **0.2.0** (new protocol major, new operating modes). No commit/tag/push until you approve.

## 8. Physical test requirements (to be run by a person; nothing here is claimed as passed)

| # | Scenario | Needs |
|---|---|---|
| P1 | macOS standalone baseline + existing mobile remote | Mac, phone |
| P2 | macOS master ↔ Windows remote: discover, pair, PIN, approve, revoke, reconnect | both, same LAN |
| P3 | Windows master ↔ macOS remote; Win↔Win; Mac↔Mac | second machine of each kind |
| P4 | Wired Ethernet vs Wi-Fi: command RTT, state propagation, playhead drift, bandwidth | cabled + Wi-Fi |
| P5 | Audio monitoring master/cue, underruns, device change, feedback avoidance | headphones, speakers |
| P6 | DDJ-SB and Launchpad MK2 on the remote PC (and on master): latency, hot-plug, takeover, LED | the hardware |
| P7 | Firewall off/on, mac Local Network prompt, IP change, sleep/wake both sides, host restart | both |
| P8 | Desktop remote + phone + second desktop simultaneously; long session soak; large library | 3+ clients, large library copy (never the only copy) |
| P9 | Laser/lighting safety regression: confirm no remote route to arming | **no real outputs armed without your approval** |

Automated tests (unit, adapter-equivalence, loopback two-process, simulated-latency/loss) will be labelled separately from physical tests in every report.

## 9. What I did not verify
* I did not read every `App` service or every IPC handler's body; the matrix classes for the "?" and Host-only rows are inferred from the `App` interface comments and preload surface.
* I did not run the Electron app, nor check npm for mDNS/X.509 libraries.
* I read only the head of the mobile physical-acceptance checklist and `REMOTE_COMPANION.md`, not every phase document.
* The loop/beat-jump/slip remote coverage is deduced from `busRule` (which lists none), not from an engine action audit.
