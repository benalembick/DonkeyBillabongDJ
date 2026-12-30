# VDJ Audience Output (S01) — architecture

Operator renderer stays **authoritative** (audio analysis, calibration, engine, UI). A separate sandboxed audience window renders the same `RenderState` independently using the existing `ThreeRenderer` and per-preset `PresetRuntime`. No second audio engine or analysis exists.

## Process model
* Main process (`electron/audienceOutput.ts`, registered narrowly from `electron/main.ts`): display enumeration (`screen`), window lifecycle, identify windows, secure IPC (`dbdj:audience:*`, checked against the operator WebContents, arguments validated), display add/remove/metrics events (debounced), and hand-off of a `MessageChannelMain`: port1 → operator, port2 → audience. Per-frame data goes renderer-to-renderer; main does **not** relay frames.
* Audience window: frameless, sandboxed, in-memory partition, all permission requests denied, navigation and `window.open` denied, no devtools in production, `showInactive()` (no focus steal). `electron/audiencePreload.ts` only forwards the port and exposes `dbdjAudience {version:1}`.
* Preload (`electron/preload.ts`): forwards the operator port and exposes `dbdjDesktop.audience` (displays/open/close/setMode/identify/onEvent; a `sim` hook only when `DBDJ_AUDIENCE_SIM=1`).
* Build: `scripts/build-electron.mjs` builds the audience preload; `vite.config.ts` adds the `audience.html` entry.

## Transport (reused from VD0, `src/vdj/engine/transport.ts`)
Versioned, size-bounded `RenderState` (≤12 KiB); latest-state-wins with a 2-message in-flight credit window and acks (no queue); reliable acknowledged commands (blackout/restore/setOutput/testPattern/shutdown) with retransmit; heartbeat with RTT; receiver failsafe watchdog (1.5 s) → black. Stale, malformed, out-of-session and out-of-order messages are rejected and counted. The operator re-stamps `session` to the link session (`aud-N-ts`) — the engine's own session id differs.

## Safety
Audience starts black. `BlackoutState`: audience blackout is latched and only an explicit newer operator Restore clears it; failsafe/context-loss/recovery blackouts are not cleared by reconnection or traffic. Operator global blackout (`state.blackout`) always forces black. Test patterns (static, peak ≤0.7) are never drawn under any blackout. Output is never started without an explicit Start; display loss never relocates content.

## Quality
Profiles in `src/vdj/output/displays.ts`; Automatic via `autoQuality.ts` (audio-health → immediate step down + hold; sustained slow windows → down with growing cooldown; sustained headroom → up). Preview is capped while live (`previewCap`). Render size = profile pixel budget at the chosen aspect, capped to the display's physical pixels; Fit/Fill/Stretch only affects placement.

## Headless operator engine
`VisualEngine.detachRenderer()/attachRenderer()` lets the engine keep feeding the audience when the VDJ workspace is closed.

## Known divergences
Operator and audience runtimes keep independent clocks (phase/evolution/feedback history): parameters, palette, camera mode, seeds and audio drive match; exact motion phase does not (TD-022).

## Future reuse (not implemented)
The state link carries scene/session identity so layers, dual decks, media, Virtual Stage, lighting and LED-wall outputs could subscribe later.

Tests: `tests/vdj-output.test.ts`, `tests/vdj-quiet-music.test.ts`, `tests/vdj-legacy-presets.test.ts`.
