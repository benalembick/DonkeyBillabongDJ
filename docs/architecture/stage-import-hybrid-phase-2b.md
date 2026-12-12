# Virtual Stage Phase 2B: advanced import and hybrid reconstruction

Builds on [stage-capture-setup-wizard.md](stage-capture-setup-wizard.md) (Phase 2A/2A.1). Same `VirtualStage`,
`VenueLayout`, React editor, Three.js renderer and storage. Every source below produces ordinary stage objects,
so editing, aiming, undo, rigs and lighting previews work the same on all of them.

## Safety boundary

Importers, calibration, reconstruction, rigs, mirroring and previews do not call the DMX engine, output merger,
patch mutation, arming or movement APIs. New fixtures are virtual (`fixtureId: null`). Package import never
changes the patch: a link to an entry that does not exist here is kept as `unresolvedPatch` and shown as invalid.
A unit test runs the hybrid workflow against a lighting object that throws on anything but reading the config.

## Modules

| Module (`src/lighting/stage/`) | Responsibility |
|---|---|
| `modelImport.ts` | Format detection, validation, complexity statistics, bundling, mesh decimation |
| `modelLoader.ts` | three.js loaders, orientation/units/scale, reference-counted cache and disposal |
| `floorPlan.ts` | Plan calibration, snapping, extrusion, regeneration diff |
| `homography.ts` | Four-corner validation and perspective rectification |
| `photoTextures.ts` | LRU texture cache for crops and rectified surfaces |
| `multiPhoto.ts` | Pinhole projection, camera solve from point pairs, two-ray triangulation, link suggestions |
| `tools.ts` | Snapping, mirroring, fixture status, measurements |
| `stagePackage.ts` | Package build, validation and asset remapping |
| `assets.ts` | Content-addressed IndexedDB asset store (extended from Phase 2A) |
| `suggestions.ts` | Types only: the Phase 2C analyser contract |

UI: `src/ui/lighting/stage/` (model, floor plan, multi-photo, surface texture, tools).

## Data model

`VenueLayout.version` stays 2. Every addition is optional, so Phase 2A scenes load unchanged.

- `VenueLayout`: `references[]`, `activeReferenceId`, `floorPlan` (own `schemaVersion: 1`), `measurements[]`,
  `snap`, `shell` (hide default walls/stage block), `units`, `statusBadges`.
- `StageObject`: new types `model`, `door`, `window`, `column`, `zone`, `ceiling`; `provenance`
  (`manual`, `photo`, `floor-plan`, `template`, `rig`, `model`), `model` (`StageModelRef`), `outline`, `proxy`,
  `dimensionSource`, `planElementId`, `generatedSignature`, `rigInstance`.
- `StageFixture`: `unassigned`, `unresolvedPatch`, `rigInstance`.
- `StageSurfaceMaterial`: `quad` (four image corners), `face`.
- `StageView`: adds `reference`.
- Separate local store `dbdj.virtual-stage.library.v1` for the equipment library.

Regeneration compares each plan object with the signature it was generated with. Edited objects and objects the
user deleted are left alone unless the user chooses to replace manual changes.

## Assets and storage

Originals and models are stored once by SHA-256 in IndexedDB `dbdj-stage-assets`. A multi-file model is one
store-only zip with a fixed timestamp, so identical selections deduplicate. Scene JSON in localStorage holds ids,
hashes and bounded JPEG previews. Removing a scene or object does not delete shared blobs; there is no garbage
collection yet. A full localStorage is reported in the editor (`VirtualStage.storageError`).

## Supported import formats

| Format | Notes |
|---|---|
| GLB, glTF | Preferred. Draco, Meshopt and KTX2 are rejected: their WASM decoders are blocked by the app's CSP |
| OBJ + MTL | Textures selected alongside |
| STL, PLY | Geometry; Gaussian splat PLY is rejected |
| JPEG, PNG, WebP | Photographs and floor plans. PDF is not supported (it would need a new dependency) |

Limits: 512 MB and 8 million triangles; warnings above 100 MB, 750,000 triangles, 4096 px or 64 textures.

Imports read only the files the user selected. References with a URL scheme, absolute path or `..` are rejected,
and the loader's URL modifier resolves anything else to an empty `data:` URL, so a model cannot cause a network
or filesystem request. `vite.config.ts` adds `blob:` and `data:` to `connect-src` because the glTF loader
fetches its own in-memory textures that way.

## Stage package (`.dbdjstage`, version 1)

A zip with exactly `manifest.json`, `scene.json` (layout, used rigs, patch fixture names) and
`assets/<sha256>`. Import rejects any other entry name, more than 2 GB unpacked, a wrong format or a newer
version, and verifies each asset's hash before storing it. Missing and corrupted assets are listed. The package
contains no library, patch, settings or other application data.

## Dependencies and licences

No new dependencies. Loaders come from `three` (MIT); zip is the `fflate` (MIT) copy bundled with three.

## Performance

Nothing runs on the audio thread. Model textures and geometry are shared between viewports and released five
seconds after the last user. Photo textures are an LRU of 64. Model parsing and validation run on the renderer
thread: a very large file stalls the UI while it parses, and cancel takes effect between stages, not inside a
parse. Move parsing to a worker if real scans make this noticeable.

## Limitations

- No object detection, depth estimation, structure from motion or reconstruction.
- Photo-traced geometry maps image position linearly into the room (Phase 2A behaviour); only surface textures
  are perspective-corrected. Floor outlines can generate platforms wider than expected.
- Doors and windows do not cut wall openings. Decimation reduces triangles only.
- Imported models cannot be replaced in place; extra reference photos have no rotate/crop controls.
- Mirror ghost preview draws fixtures; mirrored objects are listed in text.
- Preview images are embedded in layouts, roughly 250–500 KB per photo stage in localStorage, so the browser
  quota caps the number of photo-heavy stages. Moving previews into IndexedDB would remove the cap.
- Models lit or aimed on do not claim photometric accuracy; unlit or non-responding surfaces need proxies.

## Phase 2C preparation

`suggestions.ts` defines `StageAnalyser` and `StageSuggestion` over the existing annotation, camera and object
types. Recommended order, each behind explicit accept/reject:

1. Interactive segmentation to propose outlines (local ONNX in a worker). Smallest step, immediate value.
2. Equipment detection producing the same annotations, then link suggestions through `suggestAssociations`.
3. Monocular depth to initialise object depth; keep `dimensionSource: "estimated"`.
4. Multi-view depth only after camera solving proves reliable on real photos.
5. Hosted inference last: per-use consent, no patch or settings data, local paths stripped.

A local runtime needs WASM or WebGPU, which means revisiting the CSP for a narrowly scoped worker, and model
weights need a licence review before bundling.

## Verification

Unit tests: `tests/stagePhase2b.test.ts`, `tests/stageCapture.test.ts`. Visual smoke screenshots:
`docs/evidence/stage-2b-*.png`. The two photo screenshots use CC0 images from Wikimedia Commons
("Paramount Theatre Seating View (empty)" and "The Hammersmith Apollo Britain's Got Talent ITV Studios");
the multi-photo test uses drawn images with known cameras, so it verifies the maths, not behaviour on real
photographs. The venue and scan models are generated, not real phone scans.
