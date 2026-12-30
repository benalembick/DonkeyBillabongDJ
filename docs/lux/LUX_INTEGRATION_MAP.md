# Cross-module integration map

All services are constructed once in `src/app/createApp.ts`; every proposed panel must use those instances.

```
Audio engine ──> MusicAnalysis / IntelligentLighting ──┐
DJ decks ──> DjLightingIntegration ────────────────────┤
ShowStudio ────────────────────────────────────────────┤──> LightingPerformance (layer "perform")
VDJ Program picture ──> UnifiedControl / ColourSync ───┤           │
Performance Keys ──> ShowBridge ──> command bus ───────┘           v
Sound-to-light (layer "sound") · Desk (layer "desk") · Art-Net in ──> DmxEngine ──> flash guard ──> laser gate ──> output
```

## VDJ colour synchronisation

| Question | Finding |
|---|---|
| Implementation | `src/unified/colourSync.ts`, `regions.ts`, `colour.ts`; hosted by `UnifiedControl` |
| Source | Frames of the VDJ Studio Program picture (layer studio tap), or a built-in test source. Not a capture of other screens |
| Sampling | average, dominant or vibrant per region; modes follow, palette, complement, analogous, triad |
| Mapping | region maps with presets and auto-assign to fixtures or groups; lasers excluded |
| Smoothing / limits | response profiles, attack/release, hold, min change, accurate mode, min/max level, flash budget |
| Fixture translation | RGB(W) from requested colour; colour-wheel fixtures get the nearest documented slot |
| Ownership | writes through `LightingPerformance.automate` on the "perform" layer; skips colour on fixtures it may not own |
| With VDJ Studio closed | the visual engine is retained while sync is on or a stage screen shows the Program |
| Persistence | `dbdj.unified.v1`; sync never restarts enabled |
| Diagnostics | Colour trace (sampled, processed, smoothed, requested, final DMX per channel with layers), direct fixture test, hardware wizard |
| Hardware acceptance | none recorded |
| In Lighting today | nothing |

### The colour mismatch concern

Two software causes were found and fixed earlier (hue drift from perceptual smoothing, and a non-monotonic
saturation boost), per `docs/UNIFIED_SHOW_CONTROL_PROGRESS.md`. Whether the physical pink/cyan tint is gone is **not
confirmed**. The existing trace already separates the stages, so the redesign only needs to surface it:

| Stage | Existing evidence |
|---|---|
| Sampling | trace "sampled" with the test source |
| Palette / processing | trace "processed" and "smoothed" |
| Fixture translation | requested vs per-channel DMX; wheel approximation messages |
| Ownership | layers shown per channel |
| Physical fixture | direct fixture test plus eyes; software cannot tell |

No fix was attempted.

## Performance Keys

- MIDI input, UMX25 profile, Launchpad profile, mappings and persistence all belong to Performance Keys and stay
  there. Lighting must not open MIDI.
- Lighting effects: `ShowBridge` presets dispatch command-bus actions (and VDJ look/palette), optionally
  quantised; `lighting.*` actions; the "Which lights respond" selection.
- Lighting should show: connection state, selection and responding fixtures, show presets with Fire, recent
  events, and a link to Performance Keys.
- Persistence `dbdj.performancekeys.show.v1`. Hardware acceptance outstanding.
- WP19 work on these files is uncommitted; settle it before building this panel.

## Unified Show Control

Combined scenes, bar/phrase rules, automation levels, Event Set stage follow, visual↔lighting direction, layer
bindings, lead/latency, show packs with dependency remapping. All in `src/unified/*`, UI in `UnifiedPanel.tsx`,
and it runs whether or not any UI is open. Lighting gets a view with a few actions; authoring stays in VDJ Studio.

## Decks, Auto DJ, Transition Lab

- Two and four decks; `DjLightingIntegration` computes each deck's contribution (focus, pair, blend source and
  curve). Use `deckStates()`; do not draw a fixed A/B model.
- Auto DJ modes, presets, fallback and stop behaviour; transition progress; saved transition lighting; Transition
  Lab preview; set-show preview; triggers; combined recording.
- Precedence is the seven layers in `src/lighting/integration/ownership.ts`.
- **Gap:** that summary does not name colour sync or unified automation. Their writes are only reflected if the
  Director is active. The ownership inspector needs a truthful extra row (read-only, no change to precedence).

## Other integrations

| Module | Change needed |
|---|---|
| Launchpad | Profiles and pads call `lighting.*` and `pixel.*` actions; keep ids. Strip moves into the framework |
| Mini DJ Console | Global; no change |
| Remote / Distributed Desktop | `desktopHost` exposes lighting and stage tools; UI-only work has no effect. `App.tsx` hides the DJ lighting dashboard on remotes; keep |
| Creative Studio | Separate branch exists; no dependency |
| Projection Mapping | Uses the Program feed; being edited now. No Lighting change; avoid `programFeed.ts` |
| Virtual Stage screens | Retain the Program engine; must survive navigation |
| External displays | Audience output belongs to VDJ Studio; no change |
