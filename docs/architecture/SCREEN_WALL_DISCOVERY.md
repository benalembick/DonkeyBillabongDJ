# Screen Wall: SW-00 discovery

Date: 2026-12-31. Discovery only. No production code was written.

Labels: **Confirmed** (read in the repository, fetched from the source, or measured), **Inferred**, **Unverified**.

## 1. Repository baseline (confirmed)

| Item | Value |
|---|---|
| Version / branch | 0.1.90, `main` at `528b56e`, clean before these documents |
| Recent tags | v0.1.90, v0.1.89, v0.1.88, v0.1.84, v0.1.83 |
| Release | v0.1.90 built by CI for Windows and macOS and published |
| Other worktrees | `DonkeyBillabongDJ-ytd` (merged, redundant), `DonkeyBillabongDJ-lux` (branch `lux/redesign`); neither touched |
| Stack | Electron 44, React, Vite, TypeScript; `ws`, `qrcode-generator`, `bonjour-service` (all MIT) already shipped |
| Commands | `npm run dev`, `npm start`, `npm run build`, `npm test`, `npm run typecheck`, `npm run dist:win` / `dist:mac` |
| Platforms | Windows (NSIS), macOS (universal dmg) |
| Release sizes | Windows installer 157.9 MB, macOS dmg 280.3 MB |
| Unpacked size | 650 MB, from a local build dated 2026-12-20 (older than 0.1.90) |

Related open acceptance gaps: Projection Mapping on a physical projector; phone tests for Remote Access; audio underruns (TD-026, TD-030, TD-035); Online Media Studio on macOS.

## 2. Existing code and reuse

| Area | Files | Use for Screen Wall | Verdict |
|---|---|---|---|
| Final Program picture | `LayerStudio.addTap`, `src/unified/programFeed.ts` | The video source. `retain({maxW, maxFps})` copies frames only while held, after visual safety. Virtual Stage and Mapping already use it | **Reuse** |
| Keeping Program alive | `VdjStudio.retain/release`, `src/mapping/programKeeper.ts` | Output ownership when the user leaves VDJ Studio | **Reuse** |
| Projection Mapping geometry | `src/mapping/model.ts` (`homography`, `project2d`, `isConvex`) | Per-screen perspective mapping. Missing: inverse and many-point fit | **Extend** |
| Mapping editor | `src/ui/mapping/Stage.tsx` | Drag and corner editing patterns | Pattern only (bound to the mapping store) |
| Test patterns | `src/vdj/output/testPatterns.ts`, Mapping generators | Alignment grid, identification | **Reuse** |
| LAN server | `electron/remote/RemoteServer.ts`, `net.ts`, `auth.ts` | Address choice, Host/Origin checks, rate limiting, hashed tokens, heartbeat, slow-client handling | **Reuse helpers**, separate server (see Architecture) |
| Browser app build | `vite.remote.config.ts` (`dist/remote`, 485 KB) | Same pattern for a tiny receiver | **Pattern** |
| Wake lock and fullscreen | `src/remote/web/caps.ts`, `Fullscreen.tsx` | Receiver controls and capability reporting | **Reuse** |
| WebRTC | `src/remote/RemoteAudioHost.ts`, `web/listener.ts` | LAN-only peers (`iceServers: []`) with signalling over the WebSocket, already working for audio. `main.ts` already disables mDNS address hiding | **Pattern** (audio-specific code) |
| Clock offset | `src/vdj/engine/transport.ts` (heartbeat offset/RTT) | Shared session clock | **Extend** |
| Display window managers | `electron/audienceOutput.ts`, `src/mapping/projector.ts` | Local monitors could join a wall later | Later |
| Beat and palette | `src/unified/musicalEvents.ts`, `colourSync.ts` | Lightweight effects without video | **Reuse** |
| Visual safety | `src/vdj/safety` | Flash limits for browser-drawn effects | **Reuse** |
| Saved documents | `src/setstudio/DocStore.ts`, `electron/library/db.ts` | Saved walls (new doc kind) | **Extend** |
| Show packages | `src/unified/showPackage*.ts` | Portable saved walls. `.dbdjpack` is library-centred and a poor fit | Later |
| Diagnostics | `src/remote/diag.ts`, `app.getAppMetrics`, `getGPUFeatureStatus` | Wall diagnostics | **Reuse** |
| Distributed Desktop | `electron/distributed/*` | Pinned TLS between app installs; it refuses browser origins | **Not reusable** for browsers |
| Show Designer, Virtual Stage, Lighting | | Later integration points only. Screen Wall never drives DMX or lasers | Later |

Lifecycle: the wall service must live at app level (`createApp`), not inside a React view. Mapping Studio is only mounted while visible or projecting.

### Limits of the Program picture (confirmed in code)
1. With layers active, the composite is rendered at **960 px wide**. That is the sharpness ceiling today.
2. When the audience output is live, preview quality may be reduced, which also affects this picture.
3. Audience blackout and karaoke lyrics are applied only in the audience window. **Screen Wall needs its own blackout**, and lyrics would need adding.

## 3. External research

### Confirmed
* `jyjt.video`: the fetched page shows only "Join a group" and "Create a group". No API, licence, repository, self-hosting or privacy statement was found.
* A Hacker News comment by the submitter of the site says: "Create a group then take a picture and stream visuals".
* Original MIT project: AGPL-3.0-or-later, "Copyright (C) 2011 MIT Center for Future Civic Media". Node.js, Python 2, ARToolkitPlus, GraphicsMagick. Its public hosting is shut down.
* MDN: Screen Wake Lock and `getUserMedia` need a secure context. A plain `http://192.168.x.x` page is not one.
* caniuse marks Safari on iOS element fullscreen as only "partial".
* OpenCV is Apache-2.0; ArUco and ChArUco are in its main `objdetect` module.
* npm: `zxing-wasm` 3.1.9, MIT, 3.6 MB unpacked, reads several codes per image (library documentation). `@techstark/opencv-js` 5.0.0, Apache-2.0, 14.7 MB. `js-aruco2` 2.0.0, npm says MIT, 0.4 MB, but its LICENSE.txt also contains LGPL v3 text for a bundled component.
* `jsQR` returns one code per image, so it does not suit wall calibration.

### Unverified
* Whether `jyjt.video` descends from the MIT code, how it calibrates, and what it sends to its servers.
* Whether a captured DonkeyBillabong window can be shared into it usefully.
* iPhone behaviour for fullscreen, keep-awake while video plays, and playback of a WebRTC stream over plain HTTP.
* Smart TV browser support for any of this.
* WebCodecs on plain HTTP (believed to need a secure context; not fetched).

## 4. Integration options

| | A: use JYJT by screen capture | B: native Screen Wall | C: hybrid |
|---|---|---|---|
| Effort | None in code | Moderate | B plus upkeep |
| Offline / LAN | No (third-party site) | Yes | Partly |
| Privacy | Pictures and photos go to a third party, terms unknown | Stays on the LAN | Mixed |
| Integration (blackout, safety, beat) | None | Full | Full only for native |
| Maintainability | No supported interface | Ours | No interface to build against |

**Recommendation: B.** A remains something you can try by hand; nothing should be built against it. Revisit C only if a documented API appears.

## 5. Measurements (SW-00.4, SW-00.8)

Throwaway Electron 44.4.5 script, isolated profile, generated 1280x720 30 fps canvas, one `captureStream` added to N peer connections over loopback, 6 Mbps cap, 10 s windows. Laptop: Intel Core Ultra 7 165U, Intel integrated graphics, 31 GB. Your library was not touched. One run per case. The library and app were not running under it.

| Codec | Screens | Encoders | Encode ms/frame | Total Mbps | CPU* | Received fps |
|---|---|---|---|---|---|---|
| none | 0 | 0 | - | 0 | 0.9 | - |
| VP8 | 1 | 1 | 5.2 | 6 | 4.7 | 30 |
| VP8 | 3 | 3 | 6.8-7.0 | 18 | 14 | 30 |
| VP8 | 6 | 6 | 12-16 | 35 | 39 | 29.5 |
| H.264 | 1 | 1 | 5.1 | 6 | 2.4 | 30 |
| H.264 | 3 | 3 | 6.4-6.6 | 18 | 4.6 | 30 |
| H.264 | 6 | 6 | 7.9-8.7 | 36 | 10 | 29 |

\* Sum of Electron's per-process CPU figures, sender and all receivers in one app. Compare rows; do not read as absolute load.

Findings:
* **Confirmed:** one captured stream to N peers is **encoded N times**, and bandwidth grows linearly.
* **Inferred:** H.264 used a hardware encoder (much lower CPU). Electron did not report the encoder name.
* GPU feature status reports video encode and decode enabled.

Not measured: audio underruns with a wall running, GPU utilisation, the real VDJ renderer as source, Wi-Fi, separate receiving devices, macOS. These belong to SW-02 acceptance.

Existing audio baseline: underruns happen intermittently today, mostly after heavy changes and with four key-locked decks (`docs/testing/s02/reports/S02_AUDIO_UNDERRUN_INVESTIGATION.md`, `YTD_PERFORMANCE_BASELINE.md`). Any Screen Wall result must be compared with the wall off, over repeated runs.
