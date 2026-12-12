# Stage Capture & Setup Wizard architecture

## Scope and principles

Phase 2A extends the existing local-first `VirtualStage`, React editor and Three.js renderer. It does not replace the renderer, create a second scene model, write to `LightingConfig`, arm output, or require a network service. A captured stage becomes a normal `VenueLayout`; generated objects and fixtures use the existing editor, transforms, aiming, render state and persistence.

The feature distinguishes three products explicitly:

- **Quick Photo Stage**: a photographic backdrop plus minimal proxy geometry and editable fixtures. Camera movement beyond Photo Match can reveal the approximation.
- **Guided Photo-to-3D**: user-calibrated annotations converted to editable proxy geometry with per-surface photo crops.
- **Future reconstructed/scan stage**: imported or inferred geometry that still coexists with the editable stage model.

Phase 2A never claims photometric accuracy or that one reference length resolves camera depth, field of view and every world dimension.

## Phase 2A.1 implementation

### Data flow

`StageCaptureWizard` stores a resumable local draft, then passes a `StageCaptureData` value to `VirtualStage.createCaptured()`. Quick Setup is a four-action path (photo, stage area, lights/rig, finish); Guided Setup exposes calibration, surface tracing, texture controls and review. Switching from Quick to Guided retains the current draft. Image-space points are normalized to `[0,1]`, independent of viewport size, zoom and pan. One or more two-point references establish scale along their image spans; room/stage dimensions remain separately editable.

`capture.ts` is the renderer-independent domain layer:

1. Validate calibration and calculate normalized scale.
2. Map image positions into the bounded venue coordinate system.
3. Convert supported annotation categories to existing `StageObject` types.
4. Retain `sourceAnnotationId` and a per-object `StageSurfaceMaterial` crop.
5. Record ambiguous/default-derived results as unresolved issues.
6. Produce virtual-only distributed fixtures and reusable rig instances.

The wizard has Photo, Split and 3D views. Split view uses a deferred, low-quality renderer and provisional objects/fixtures so tracing and rig placement are visible immediately. The normal embedded renderer is unmounted while the wizard owns that preview, avoiding duplicate WebGL work. The renderer loads a source preview only when its stage is visible; generated surfaces can use neutral material, the source photo, or per-surface crop/material settings. Three.js owns and disposes textures with the existing scene lifecycle.

### Persistence and migration

`VenueLayout.version` remains version 2 for backwards compatibility. Optional capture data has its own `schemaVersion: 1`, so old layouts load unchanged and future capture migrations can be independent. Stored capture data includes method, setup type, source photo, non-destructive transforms, normalized annotations, reference measurements, dimensions, Photo Match calibration, unresolved issues, texture crop metadata and generation time.

Saved rigs use a separate `dbdj.virtual-stage.rigs.v1` local store. Relative transforms and mounting relationships are retained. Patched fixture IDs are deliberately cleared when a rig is saved/inserted; importing a rig can never create or modify the live DMX patch. Venue import likewise retains the existing missing-patch fallback.

Original images are stored in the `dbdj-stage-assets` IndexedDB database, keyed by a SHA-256 content hash. Re-importing the same image reuses the existing asset. Scene metadata stores the asset ID/hash plus a bounded JPEG preview (maximum 1600 px) used by the renderer and venue export. Legacy scene data URLs migrate lazily into the asset store. Storage failure is caught and surfaced; stage editing and neutral materials remain available if an original asset is missing.

The preview makes ordinary venue exports self-contained, but the lossless original remains local to the IndexedDB profile. A future project bundle/export manifest is still required to move originals between machines without recompression.

### Camera and calibration

Photo Match is a named `StageView` with independent position, target and field of view. The calibrated/default camera is persisted in `capture.photoMatch` and copied into the normal camera inventory. Adjustments from the normal Photo Match viewport write position, target, field of view and camera height back to capture metadata; Reset restores the saved original calibration. The regular Perspective camera is not overwritten.

Perspective estimates in Phase 2A are deliberately labelled approximate. A two-point reference provides scale along the selected span, not a complete camera solution. Geometry uses editable defaults where depth is absent. Unsupported/ambiguous annotations remain listed for review.

### Fixture placement, distribution and safety

Photo fixture markers start unassigned. The user may link one to an existing patch entry or leave it as a virtual generic moving head. Generation deduplicates physical associations. Distribution previews a bounded line and supports quantity, fixture type, alternating type, equal spacing, end offset, height, group and target; every result remains independently editable.

No capture code calls the DMX engine, output merger, fixture patch mutation, arming or movement APIs. Tests assert that generated/distributed/rig fixtures have no physical association by default. Existing intentional live-monitor ownership remains unchanged.

### Performance

- Image decoding honours orientation through `createImageBitmap(..., { imageOrientation: "from-image" })`.
- Originals live outside scene JSON; previews are resized and compressed before being embedded in metadata.
- React holds annotation metadata; normalized SVG overlays avoid large image copies while drawing.
- Geometry generation is linear in annotation count and does not run on the audio thread.
- The 3D preview is lazy, deferred and low quality during capture.
- The existing quality, renderer disposal and single embedded/floating viewport policies remain in effect.

Hashing and preview creation are asynchronous, but currently run on the renderer thread. Worker-based rectification and hashing are follow-ups for exceptionally large originals.

## Phase 2B — imports and multi-reference tools

Add an asset pipeline and worker-backed import adapters. Prefer Three.js `GLTFLoader` for GLB/glTF after checking Electron packaging and decoder requirements. Evaluate OBJ only as a compatibility path because it lacks a standard material/scene representation. Imported mobile photogrammetry/LiDAR meshes need unit/orientation calibration, floor selection, decimation, texture-size budgets and a transform root aligned with the editable scene.

Add floor-plan import, scale calibration, wall tracing and automatic extrusion. Multiple reference photos should share camera records and alignment control points. Texture improvements should use planar homography/rectification per surface, visibility selection by camera, atlas generation and mesh UV validation. Imported meshes stay visual context; fixtures, targets and editable proxy surfaces remain first-class `VenueLayout` entities.

Dependencies to evaluate: Three.js example loaders, Draco/Meshopt decoders, worker packaging, a project asset manifest, portable relative paths and GPU/texture budgets. No import format should become functional in the UI until it is tested in packaged Electron builds.

## Phase 2C — optional AI assistance

AI remains optional and suggestions are always reviewable:

- **Depth**: evaluate Depth Anything V2-class ONNX models. Monocular output is relative depth until anchored by user measurements; it must not be labelled metric without calibration.
- **Segmentation**: evaluate SAM 2 or a lighter local alternative for editable masks of floors, walls, curtains, booths, screens, speakers and trusses.
- **Detection**: use an appropriately licensed detector for broad equipment classes. Never infer manufacturer, exact model, personality, universe/address or patch identity from appearance alone.
- **Suggestion fusion**: propose boundaries, depth ordering, proxy dimensions, camera parameters, fixture markers and mounting relationships, each with confidence/source metadata and accept/reject/edit controls.

Local inference is preferred. Document model licences, download size, VRAM/RAM, CPU fallback, expected latency and privacy. Keep the manual wizard fully functional when models are absent or fail. Any cloud option requires explicit per-use consent and a clear data-retention disclosure.

## Phase 2D — digital venue reconstruction

Evaluate multi-view Structure from Motion and multi-view stereo, point-cloud import, Gaussian splatting, neural rendering and phone scanning. SfM/MVS produces camera poses and mesh/point geometry but requires multiple overlapping views and can be slow. Gaussian splats/neural representations provide visual fidelity but are not directly editable, do not naturally receive stage lighting and need renderer/platform evaluation.

Use a hybrid representation: a photorealistic scan/splat supplies visual context; simplified editable collision/lighting surfaces support fixture mounts, ray intersections, targets and simulated illumination. Preserve coordinate calibration and a shared transform between representations. A scan never replaces the object/fixture scene graph.

## Validation evidence

Domain tests cover polygon validity and editing, stable image hashes, texture metadata round-trips, generated objects, fixture safety, rig placement and Photo Match persistence. The isolated Electron smoke journey uploads a generated venue photo, traces the stage, places two lights, verifies the live split preview, finishes, and reopens the saved stage. Captures are in `docs/evidence/stage-capture-2a1-wizard.png` and `docs/evidence/stage-capture-2a1-complete.png`.

## Known Phase 2A.1 limitations

- The normalized bounding box of each surface supplies its default photo crop; the UI exposes source/neutral mode, X/Y offset, scale, rotation, opacity, brightness, tint and reset. Polygon masking and true perspective-correct homography/rectification remain follow-ups.
- Depth/perspective is approximate without additional user dimensions.
- Source-photo people, shadows and installed lighting are not removed.
- Exported previews are portable; lossless originals are local and require a future asset-bundle export for cross-machine portability.
- Arbitrary polygons support multi-click creation and editable vertices, including insertion/removal and self-intersection rejection. Edge/angle snapping is not implemented.
- Wizard calibration fields persist in the draft and finished venue. Free orbit inside the provisional wizard preview is not itself a calibration control; persistent camera adjustment is provided in the finished Photo Match view.
- Rig insertion supports coordinates and rotation with non-blocking bounds warnings, but a dedicated mirrored-placement gesture is not yet exposed.
- Fixture association is explicit in the properties panel; the 3D marker rendering does not yet use separate colours for patched, virtual and unresolved states.
- No GLB/glTF or AI reconstruction is presented as implemented.
