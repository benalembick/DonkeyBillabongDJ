# Visual Media & Layering (VML) – overview

Branch `vml/visual-media-layering`. Layer Composer is the **Layers** tab of VDJ Studio.

## Architecture
- `src/vdj/layers/types.ts` – versioned composition model (v1), validation (untrusted JSON), pure edit ops.
- `compositor.ts` – 2D canvas compositor (blend modes, transforms, crop/fit, text, effects, groups, reactive values).
- `guard.ts` – `CompositeGuard`: the final composite is limited (mean-luminance cap, slew, flash rate/spacing). It only ever dims. Blackout draws black, pauses videos and overrides everything.
- `mediaRuntime.ts` – image cache, ≤4 muted video decoders, paused when hidden/blacked-out, released after idle.
- `compositorHost.ts` – owns the output canvas, guard, fade-through-black transitions; used in the main window preview and in the audience window.
- `LayerStudio.ts` – controller: working composition + undo, scenes, prepare/take, audience publishing (`comp` message over the existing MessagePort, validated and size-capped on receipt).
- `electron/media/mediaStore.ts` – SQLite `visual-media.sqlite` (assets, collections, scenes), `dbdj-media://` protocol (ids only, SVG served with a locking CSP), main-window-only IPC. Originals are referenced, never deleted; optional managed copy.
- Visuals never touch the audio path; videos are muted.

## Limits / known gaps
- The guard measures global luminance of the composite (documented in `guard.ts`).
- Launchpad/Event Set scene launching, detachable console window, console profiles not implemented.
- Validated on isolated builds with a simulated audience display; no physical displays, LED walls or macOS.
