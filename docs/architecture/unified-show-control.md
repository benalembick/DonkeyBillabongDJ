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

## Known limits
- The Program texture only updates while the VDJ Studio preview is running (the engine does not exist while the workspace is closed, by design); the Virtual Stage inspector says when it is paused.
- Imported combined scenes keep a lighting-scene reference by id; lighting scenes are imported into free pads, so a scene may need its lighting scene re-picked.
- Musical rules are not packaged (they point at scene ids) and start OFF anyway.
- Everything is validated against simulation; no physical hardware, macOS or real network was exercised.
