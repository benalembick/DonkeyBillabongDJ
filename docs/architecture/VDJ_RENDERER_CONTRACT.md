# VDJ Studio — Renderer Contract (V1.2C/D)

Status: implemented in `src/vdj/contracts/render.ts` and `src/vdj/engine/transport.ts`. Version 1. Nothing here is wired to a production external display (not authorised in V1.2/V1.3).

## 1. Principle
A renderer receives the **entire** state for each frame and nothing else. It never reads app state, files, devices or the network and never interprets code. This is what lets V2 run the same renderer in a separate sandboxed process that cannot affect audio.

## 2. RenderState (v1)
| Field | Meaning |
|---|---|
| `version` | Wire version (1). Any other value is rejected; there is no best-effort parsing. |
| `session` | One engine/renderer session. A different session invalidates everything. |
| `rev` | Bumps when scene, params, palette, quality, safety or profile change (a renderer may rebuild). |
| `seq` | Bumps on every state message; the receiver drops `seq <= last`. |
| `t` | Sender monotonic ms (never wall clock). |
| `sceneId`, `seed`, `animT` | Scene, deterministic seed, and the shared animation clock (seconds). |
| `audio` | A `VisualAudioFrame` or `null`. Stale audio (>500 ms) is sent as `null`; a scene idles rather than inventing data. |
| `params` | ≤16 finite numbers keyed by `[A-Za-z0-9._:-]{1,64}`. |
| `palette`, `quality` | Hue/saturation/lightness; level, size, fps, detail (ranges checked). |
| `safety` | The **already-resolved** capped values and limits (see VDJ_VISUAL_SAFETY_POLICY.md) and the policy version. |
| `blackout` | True ⇒ the renderer draws nothing but black. |

Bounds: ≤ 8192 bytes per state, ≤ 2048 bytes per audio frame, ≤ 2048 bytes per command. Oversize, non-finite, wrong-typed or unknown-version input is rejected with a reason (`validateRenderState` never throws).

## 3. Channels
**State channel — lossy, latest-wins, credit-controlled.** At most `MAX_IN_FLIGHT = 2` unacknowledged states. While the window is full only the newest pending state is kept; older pending states are *replaced*, never queued. Lost acks cannot deadlock (a newer ack frees older credit, and a 2 s timeout frees stuck credit).

**Control channel — reliable, ordered, acknowledged.** Commands (`blackout`, `restore`, `setScene`, `setQuality`, `shutdown`) carry a per-sender increasing id and the session. The sender retransmits every 250 ms until acked (budget 20 tries → resolves `null`, which the caller must treat as failure). The receiver is idempotent by id (duplicates are re-acked, not re-applied), rejects other sessions and unknown commands. Control is not queued behind state.

**Heartbeat / watchdog.** The sender sends a heartbeat every 500 ms. If the receiver sees no state, command or heartbeat for `failsafeMs` (1500 ms default) it calls `onFailsafe` once. Resumed traffic does **not** clear the failsafe; only an explicit operator restore does (BlackoutState).

**Clock sync.** Heartbeats are echoed with receiver timestamps (NTP-style). The sender keeps the lowest-RTT of the last 8 samples for the offset (receiver clock − sender clock). It is informational in V1 (used to timestamp, not to schedule beats).

## 4. Measured (real Chromium `MessageChannel`, Electron 44, shared machine)
- Normal pacing: 131 states offered over 4 s, all delivered, latency p50 0.2–0.3 ms, p95 0.4 ms (one run with a deliberately slow receiver: p95 41 ms, i.e. the receiver's own stall).
- Burst: 1100 states offered in 1.5 s against a receiver that blocks 40 ms every fifth state — 137 sent, **963 replaced**, never more than 2 in flight, newest state delivered (seq 1231 of 1231).
- 20 acknowledged commands under load: ack p50 ≈ 0 ms, max 0.8 ms.
- This does **not** measure cross-process (V2) behaviour or a remote machine; that is deferred.

## 5. Compatibility
Adding optional fields is a minor change; changing a field's meaning or removing one is a new `version`. Receivers must ignore unknown fields.

---

## VD1C addition: optional `look` (no version bump)
`RenderState.look?: { variation, variant (0..15), palette { id, stops 2–8, background }, timing: free|beat|bar, reactivityId, mappings[≤8] }`.
Validated in `validateRenderState` (palette via `validatePalette`, mappings via `validateMappings`). Receivers that do not know `look` ignore it,
so `RENDER_CONTRACT_VERSION` is unchanged. With a preset active, `sceneId` carries the factory preset id and `params` its clamped parameters.
The worst-case state for all six presets with a look stays under `MAX_RENDER_STATE_BYTES` (tested). The engine→renderer draw description
(`Draw.program`: id, kind quad|points, count, seed, uniforms) is internal to the local renderer and is not part of the transport.
