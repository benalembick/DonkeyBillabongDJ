# Screen Wall: proposed architecture

Proposal for approval. Nothing here is built.

## Overview

```mermaid
flowchart LR
  subgraph App renderer
    P[Program picture: LayerStudio tap] --> F[ProgramFeed]
    T[Test pattern / image / video] --> S
    F --> S[ScreenWallService: walls, layout, output state]
    S --> R[One WebRTC sender per screen]
    UI[Screen Wall workspace] --> S
  end
  subgraph Electron main
    W[ScreenWallServer: HTTP + WebSocket, screen-only]
  end
  S <-- IPC: signalling, layout, control --> W
  W <--> B1[Browser screen 1]
  W <--> B2[Browser screen 2]
  R -- LAN video --> B1
  R -- LAN video --> B2
```

## Key decisions

1. **A separate, screen-only server** (own port, own cookie, own token store) that reuses `net.ts` and the helpers in `auth.ts`. `RemoteServer` relays DJ commands, pairs with a PIN and caps clients at 16. With a separate server a screen cannot reach a DJ command at all, rather than being refused by a permission check.
2. **Join by QR without a PIN.** The QR carries a random session token. The operator sees every screen, can lock the wall against new joins and remove any screen. The token allows viewing only. On plain HTTP someone already on the network could read it; they would see the visuals and nothing else.
3. **Plain HTTP on the LAN** for the first releases. A self-signed certificate would put a warning on every phone. Cost: no Wake Lock API.
4. **Same full picture to every screen; each screen crops and warps it** (CSS `matrix3d` from the screen's homography). Layout edits are just numbers over the WebSocket, with no renegotiation. Cost: each screen shows only its share of the source pixels. Cropping on the host is a later optimisation.
5. **No external signalling, STUN or TURN.**

## Transport strategy

| Content | Transport | Why |
|---|---|---|
| Live Program | WebRTC per screen, H.264 preferred, VP8 fallback | Measured above; works without a secure context for receiving |
| Images and video files | Download from the wall server, play locally, start on the shared clock | No encoding, full resolution, far better sync |
| Beat, palette, lighting-style effects | Small WebSocket events, drawn on the device | Negligible bandwidth; many screens |
| Shared encode or forwarding server | Not now | Needs WebCodecs (likely HTTPS) or a media server |

Default profile: 720p30, 4 Mbps per screen, up to **8 live-video screens**. Reduce resolution and bitrate as screens join or when audio protection triggers. More screens use mirrored effects.

## Ownership and lifecycle

* Start takes `ProgramFeed.retain(...)`; Stop, app quit or losing the network releases it, closes peers and stops the server.
* The server never starts by itself and is off after a restart.
* Blackout is a latch held by the service, enforced on each screen, and also applied when the screen loses contact (same idea as the audience failsafe). The global blackout wins.
* Under audio protection the wall lowers quality first; audio is never traded for picture.
* Controls are not exposed to Remote Access or Distributed Desktop clients.

## Data contracts (version 1, sketch)

```ts
interface ScreenWall { v: 1; id: string; name: string; canvas: { aspect: number }; slots: DisplaySlot[]; groups: DisplayGroup[];
  source: SourceAssignment; transport: TransportProfile; sync: SyncProfile }
interface DisplaySlot { id: string; number: number; name: string; colour: string; corners: [Pt, Pt, Pt, Pt]; // wall space, 0..1
  rotation: 0 | 90 | 180 | 270; bezel: number; latencyOffsetMs: number; source?: SourceAssignment }
interface DeviceBinding { deviceId: string; slotId: string; boundAt: number }          // deviceId: random, kept by the browser; never an IP
interface DisplayCapabilities { css: [number, number]; pixelRatio: number; orientation: string; codecs: string[];
  webrtc: boolean; fullscreen: boolean; wakeLock: boolean; userAgent: string }
interface DisplayGroup { id: string; name: string; slotIds: string[]; source?: SourceAssignment }
type SourceAssignment = { kind: "program" } | { kind: "test"; pattern: string } | { kind: "media"; assetId: string } | { kind: "effect"; id: string; palette: string };
interface TransportProfile { maxWidth: number; maxFps: number; maxKbps: number; codec: "auto" | "h264" | "vp8" }
interface SyncProfile { playoutBufferMs: number; autoResync: boolean }
interface OutputState { status: "stopped" | "starting" | "live" | "paused" | "blackout" | "suspended"; notice: string | null }
interface ScreenDiagnostics { slotId: string; connected: boolean; rttMs: number | null; clockOffsetMs: number | null; fps: number; droppedFrames: number; width: number; kbps: number }
interface CalibrationSession { id: string; wallId: string; markers: MarkerAssignment[]; photo: { width: number; height: number } | null;
  detections: DisplayGeometry[]; planeReference?: Pt[] }
interface MarkerAssignment { slotId: string; markerId: number; screenCorners: Pt[] }
interface DisplayGeometry { slotId: string; photoCorners: Pt[]; confidence: number; reprojectionPx: number; status: "ok" | "check" | "missing" | "ambiguous" }
```

Saved walls hold slots, not connections. A returning device reclaims its slot by `deviceId`; a replacement is assigned by the operator. Portable export is the wall JSON plus referenced media ids; missing media is reported on import.

## Calibration

| Method | New dependency | Notes |
|---|---|---|
| Manual drag and rotate | none | Always available; SW-02 |
| Tap each screen's four corners on a photo | none | Accurate and simple; recommended first step of SW-03 and the permanent fallback |
| QR markers (`zxing-wasm`) | about 3.6 MB unpacked | Several codes per photo; recommended first automatic method |
| ArUco / ChArUco (OpenCV) | about 14.7 MB unpacked | Better with partial or small markers; only if real photos show QR is not enough |
| `js-aruco2` | 0.4 MB | Small, but the licence file needs review first |
| Lens correction, multi-photo, 3D | | Not in scope |

Mapping: the photo is the reference view (result looks right from where it was taken). Optionally the user marks a rectangle on the wall plane and the layout is rectified to it. Screens that are not in that plane cannot all be right from every angle; the app says so.

A single small marker extrapolates badly to screen corners, so each screen shows a marker filling its short side plus corner dots. Results with low confidence, duplicates or high reprojection error are flagged and never applied without review. Photos are processed locally and discarded unless saved.

## Synchronisation

Clock offset from repeated ping/pong (as in `transport.ts`), per-screen manual offset, a frame counter in the test pattern, and a filmed comparison for physical timing. Each WebRTC peer buffers independently, so **frame-exact sync is not promised for live video**. Expect to be able to see differences between devices; the size is unknown until measured.

## Interface

Location: **Projection Mapping → Screen Wall**, a fourth tab beside Mapping, Live Performance and Projects. No new top-level item. The service is shared, so VDJ Studio and Show Designer can link to it later.

```
[Mapping] [Live Performance] [Screen Wall] [Projects]
+------------------------------------------------------------------------------+
| Wall: Party wall ▼   ● LIVE  3 screens     [Start] [Pause] [Stop] [BLACKOUT] |
+-------------+--------------------------------------------+-------------------+
| Overview    |   layout editor over the live picture      | Screen 2 (blue)   |
| Devices     |    +--------+   +---------+                | ● good  12 ms     |
| Layout      |    |   1    |   |    2    |  +----+        | 1170x2532 portrait|
| Calibration |    |        |   |         |  | 3  |        | [Identify]        |
| Content     |    +--------+   +---------+  +----+        | rotate  bezel     |
| Effects     |  [grid] [align pattern] [snap]             | offset ms         |
| Sync        |                                            | [Replace][Remove] |
| Diagnostics | Source: VDJ Program ▼   Quality: Auto ▼    |                   |
| Saved Walls |                                            |                   |
+-------------+--------------------------------------------+-------------------+
```

```
Add screens                     Screen receiver (browser)
+----------------------+        +------------------+   after tap:
|  [QR]                |        |  Screen Wall     |   full picture only,
|  http://192.168.x:8767|       |  Name: [ iPad  ] |   black on blackout,
|  3 joined  [Lock]    |        |  [Join & go full]|   "Reconnecting…" badge,
|  Not joining? ...    |        |  keep-awake: n/a |   corner tap for menu
+----------------------+        +------------------+
```

Workflow: Start wall → scan QR → screens show number and colour → arrange (drag, or photo) → alignment grid → choose source → go live → Stop.

Troubleshooting panel: same Wi-Fi, guest-network isolation, firewall prompt, VPN, wrong interface.
