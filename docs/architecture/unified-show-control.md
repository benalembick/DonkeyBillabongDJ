# Unified Show Control: architecture

Goal: link the VDJ visuals to physical DMX lights without a second lighting engine.

```
Program canvas --(layerStudio.addTap, 64x36)--> UnifiedControl
   -> regions.sampleRegion (average/dominant/vibrant, linear light)
   -> ColourSync (OKLab smoothing, attack/release, saturation/intensity/min/max, palette modes)
   -> LightingPerformance.automate({fixtureIds, colours, fadeMs})   (existing path; never arms)
   -> DmxEngine layers -> master -> blackout -> Art-Net / sACN / USB (only when ARMED)
                                  \-> VirtualStage.renderState() (previews even when disarmed)
```

- `src/unified/colour.ts` pure colour maths. `regions.ts` pure maps/sampling. `colourSync.ts` the loop. `UnifiedControl.ts` state, persistence (`dbdj.unified.v1`), scenes, blackout link.
- UI: VDJ Studio > **Unified** tab (`src/ui/vdj/UnifiedPanel.tsx`).
- Wiring: `createApp.ts` builds `UnifiedControl` with narrow deps adapters.

## Safety rules enforced in code
- Sync `enabled` is never persisted as true; output starts disarmed (the lighting service owns arming).
- Blackout wins: sync holds during blackout and never clears one. Only an *operator* visual blackout is mirrored to lighting; the link restores lighting only if it set the blackout.
- Lasers and fixtures owned by sound-to-light are skipped, with a visible reason.
- No new IPC, no new output path. All persisted data is sanitised and bounded.

## Not built yet
Musical event bus, coordinated transitions with lighting pre-roll, unified timeline, latency compensation, packages with embedded media, Launchpad profile, lighting-to-visual matching, Virtual Stage screen projection.
