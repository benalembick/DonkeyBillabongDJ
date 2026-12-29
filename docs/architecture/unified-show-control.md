# Unified Show Control: architecture

Goal: link the VDJ visuals to physical DMX lights without a second lighting engine, and never add a path that can transmit by itself.

```
Program canvas --(layerStudio.addTap)--> UnifiedControl
   |-> regions.sampleRegion -> ColourSync (OKLab smoothing, flash budget, stale watchdog)
   |        -> LightingPerformance.automate({fixtureIds, colours, dimmer, fadeMs})   existing path; never arms; no strobe
   |        -> DmxEngine layers -> master -> blackout -> Art-Net / sACN / USB (ONLY when armed by the user)
   |                                   \-> VirtualStage.renderState() (previews while disarmed)
   |-> ProgramFeed (15 fps, <=480 px, copies only while retained) -> Virtual Stage screen textures
Lighting state --(resolvedLook)--> LightingFollow -> a few visual layer colour/opacity writes (exclusive with ColourSync)
Visual clock --> BeatTracker (beat/bar/counted phrase) + detected music events --> rules / automation --> take / prepare
Show Designer timeline (visualShow.ts) --lx events--> showHost.applyLx --> same lighting APIs (rehearsal never drives armed output)
Launchpad MK2 "unified-show-control" profile --> UnifiedPadControl --> UnifiedControl
```

## Modules (`src/unified/`)
| File | Role |
|---|---|
| `colour.ts`, `regions.ts` | pure colour maths; region maps and sampling |
| `colourSync.ts` | visual→lighting loop; flash budget (only slows), stale-feed release (2.5 s), 3-strike transport failure stop, driven-id tracking |
| `lightingToVisual.ts` | lighting→visual follow: per-layer manual override detection, relink, restore; opacity only dims from the layer's own base |
| `UnifiedControl.ts` | document (`dbdj.unified.v1`), scenes, palettes, maps, coordinated take (`leadMs` ≤ 250), blackout link, rules, automation, readiness, latency, test pattern, package export/merge |
| `musicalEvents.ts` | `BeatTracker`, configurable grid (counted bars/phrases, not detected structure), rule matching, `ActionLimiter` (gap = max(250 ms, min(2 s, one beat)); ≤ 6 per 10 s) |
| `automation.ts` | scene ranking and explanations (suggest / assisted / automatic) |
| `readiness.ts` | pure setup checks and wizard colours |
| `programFeed.ts` | shared throttled Program picture |
| `showHost.ts` | applies timeline lighting events (movement only on calibrated heads, lasers excluded) |
| `showPackage.ts`, `showPackageApply.ts`, `showPackageIO.ts` | portable package: pure container rules, id remap/plan, renderer glue |

Main process: `electron/media/showPack.ts` (IPC, dialogs only; smoke-test seam `DBDJ_USC_PACK_PATH` under `DBDJ_SMOKE_TEST`) and `electron/media/showPackCore.ts` (testable core; dependencies injected). Channels: `dbdj:showpack:export|import`, guarded by `fromMain`; the renderer never supplies a path.

## Safety rules enforced in code
- Nothing here arms output. Sync, follow, rules, automation and the test pattern are never persisted as ON; a package can never carry them on.
- Blackout wins over every automation. Only an *operator* visual blackout is mirrored to lighting; the link restores lighting only if it set the blackout. A lighting blackout darkens the visuals.
- Lasers and fixtures owned by sound-to-light are skipped. No strobe in any automation plan. Flash budget only slows.
- Coupling only tightens safety; `RUNTIME_ASSESSMENT_REVISION`, photosensitivity thresholds and restricted visualisers are untouched.
- All persisted and imported data is sanitised and bounded; all new IPC is validated.

## Portable package format (`.dbdjshowpack`, a zip)
`manifest.json` (format, version, `dataSha256`, media list with sha256/size/kind), `data.json` (show text, Unified document, lighting scenes, effect presets, fixture summary), `media/<20-hex id>.<ext>`.
Import: reject the whole archive on any entry name outside the allow-list (`media/<20 hex>.<ext>` only; no `..`, drive letters, nested paths); verify the data checksum; extract each media file into a private temp folder, verify its sha256, run the normal import checks (extension + magic bytes) via `importPaths` (dedupes by content, assigns NEW ids), delete the temp folder; remap picture-scene media ids; give every imported item a new id; never touch existing items.

## Persistent Program (0.1.82)
One authoritative frame source: the `VdjStudio` engine. Consumers (preview canvas, audience output, `programFeed` for Virtual Stage textures, `LayerStudio` taps for colour sync) read from it; none creates a second engine.
- **Retainers:** `retain(id)` / `release(id)`. Built-in ids: `unified-sync` (colour sync enabled), `virtual-stage` (`programFeed` has users), `operator` ("Keep running when I leave").
- **Detach with retainers:** the same engine and renderer stay alive on the detached canvas (`background = true`). `attach()` of a new canvas detaches the renderer and re-attaches without restarting the engine.
- **Release:** the last retainer going while not viewing and with no audience output live tears the engine down.
- **State:** `StudioState.background`, `StudioState.retainedBy`.
- **Frames:** `programFeed` copies frames only while it has users, throttled; stale frames are flagged to consumers.
- **Safety ownership:** output stays gated by DISARMED/ARMED, master and blackout in the lighting engine. Unified only writes the Unified owner layer; stale-Program release (about 2.5 s) returns fixtures to their Lighting state. A restart never arms or releases blackout.

## Known limits
- A renderer failure while retained releases the lights after the stale timeout; the engine is not auto-restarted.
- Lighting scenes and effect presets are imported into free pads with new ids; combined scenes and timeline clips are re-pointed through the id map. Unresolved references are cleared and reported, never guessed.
- Musical rules travel in packages but are always imported disabled.
- Everything is validated against simulation. No physical DMX hardware, real lighting network, physical audience display or macOS machine was exercised.
