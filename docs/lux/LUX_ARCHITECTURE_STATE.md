# Architecture and state ownership

## Authoritative owners (reuse, never duplicate)

| Concern | Owner |
|---|---|
| DMX state and merge | `lighting/DmxEngine.ts` |
| Outputs, arming, patch, sound-to-light, persistence | `lighting/LightingService.ts` |
| Groups, scenes, effects, overrides, calibration, safety limits | `lighting/performance/LightingPerformance.ts` |
| Audio analysis, Director, reactive mappings | `lighting/intelligence/*` |
| Timeline, sequencer, recorder, packages | `lighting/show/ShowStudio.ts` |
| DJ contribution, triggers, ownership report, latency | `lighting/integration/*` |
| Venues and stage | `lighting/stage/VirtualStage.ts` |
| Pixel art and display owner | `lighting/pixel/PixelStudio.ts` |
| Lasers | `laser/LaserStudio.ts`, `laser/policy.ts` |
| Colour sync, combined scenes and rules | `unified/UnifiedControl.ts` |
| Keys show presets | `performance-keys/show/bridge.ts` |

No new state store is needed. The Overview is a read-only aggregation.

## Merge model

Layers are highest-takes-precedence, except claimed channels which are latest-priority; then grand master (intensity
channels), blackout, flash guard, laser gate. A consequence for the DMX Desk: a fader has no visible effect on a
channel another layer has claimed, so the inspector must say who holds it.

## Current UI structure and reuse

| Need | Existing | Proposal |
|---|---|---|
| Navigation | local state + `dbdj.ui.lightingTab`, `dbdj:lighting-tab` event | keep, add id aliases |
| Collapsible section | `Collapsible` in `ShowStudioTab.tsx` | promote to `ui/lighting/shared/` |
| Detach / float / pop-out panels | `ui/pk/popout.tsx` (docked, floating, OS window) | reuse, do not write another. It has uncommitted edits |
| Master strip, state chips | `MasterStrip`, `LightingStateChips` | promote to a shared header |
| Ownership | `OwnershipPanel` + `ownershipSummary` | reuse |
| Stage view | `StageViewport3D` (lazy) | one instance; mini view should be 2D or the same canvas |
| Resizable panels | laser and launchpad panels have their own show/hide | one small shared splitter; layout keys only |
| Re-render control | `useDmxVersion` (~30 Hz), `useAnimationFrame` meters | keep; dashboard cards at ≤10 Hz |
| Large grids | desk pages 32 channels; 512-cell map | keep paging; no virtualisation needed |
| Styles | one `styles.css`, 3,217 lines, being edited by others | new `ui/lighting/lux.css` |

## Layout

- Electron minimum is 1024×640 (`electron/main.ts`).
- The three-column mockups need about 1280 px. Below that, side panels should collapse to drawers.
- Lighting sits under the decks in the lower pane; design for both maximised and restored.
- Persist only layout (panel sizes, collapsed, last tab). Never persist armed state as layout; `armAtStart` stays
  an explicit setting.
- Keyboard and MIDI: keep command ids; keep Show Studio shortcuts (Ctrl+Z/Y/C/V/D, S, Delete) scoped to the
  timeline so new global keys do not collide.

## Proposed approach

Strangler-style moves: first build the shell and re-mount existing components unchanged under the new tabs, then
restyle one workspace at a time. Do not split the large service files as part of LUX.
