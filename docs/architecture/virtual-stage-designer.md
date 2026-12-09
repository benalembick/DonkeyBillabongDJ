# Virtual Stage Designer

The Virtual Stage is an offline Three.js/WebGL previs surface embedded in the Lighting workspace. Three.js is loaded only when this tab is opened, so normal deck startup does not initialize a GPU scene. It uses procedural geometry and bundled code; venue editing and preview need no cloud service.

## Interaction and usability

- Camera state is independent of scene rebuilds: selecting, aiming, editing or changing a virtual test no longer reframes the camera. Perspective uses orbit/pan/zoom; top, front, left and right presets pan with either mouse button. The near wall is omitted in side presets so it cannot obscure the rig.
- Pointer-up click thresholds separate selection from camera drags. Empty clicks and camera navigation retain selection. The floating window retains its session position, size and camera; while it is open the embedded duplicate renderer is paused to avoid a second high-cost WebGL context.
- Visual aiming raycasts the room, stage and aimable scene objects. Named object targets are stored by id and follow object movement. Virtual moving-head pan/tilt is an offset around the saved design target and is explicitly owned either by virtual test controls or the logical lighting state.
- Scene management includes fixture multi-selection, grouping, alignment, bulk visibility/beam width, lightweight performer/equipment placeholders, object transform/size/visibility controls, and environment presets for house light, ambient light, haze, beam visibility, background and grid.
- Design, Preview, Rehearsal, Live Monitor and Replay expose their behavior inline. All virtual tests and venue transforms remain outside fixture patching, output arming and physical feedback.

## Data and safety boundary

`VirtualStage` owns versioned venue layouts separately from `LightingConfig`. Layout schema v2 adds fixture type, mount, beam properties and a saved world-space target. Existing v1 layouts are upgraded on load/import. A stage fixture may reference an existing patched fixture, but its position, orientation and target cannot change universe, address, calibration, output arming or physical movement.

Virtual test looks live in an in-memory map. They are consumed only by `renderState()` and never enter `LightingEngine`, the output merger or an output driver. Missing patch references become virtual fixtures during import.

## Scene and interaction

The renderer builds a real 3D room with floor grid, walls, stage platforms, DJ booth, truss lattice, screens, speakers and template scenery. Fixture bodies are category-aware. PAR/wash/spot fixtures produce volumetric cones plus bounded spot illumination; lasers use rays; multibeam fixtures fan multiple independently visible beams. Logical intensity, colour, pan, tilt, strobe, gobo and zoom are read from the existing merged DMX frame where supported.

Camera controls are orbit, pan and zoom with perspective/top/front/side presets. In Design mode, raycast selection attaches a snapped XYZ transform gizmo. Precise position and target coordinates remain editable in the inspector. The stage can also be opened as a movable, resizable overlay window.

The add-fixture wizard enforces the intended workflow: choose a patched or virtual fixture, select mount and placement, choose an aim target, run a virtual beam test, then finish. Test completion is required before the wizard enables Finish.

## Performance

Low/medium/high quality controls device pixel ratio, cone tessellation and the number of real spot lights. Geometry and materials are disposed whenever a venue is rebuilt or the tab unmounts. The animation loop is owned by the renderer and stopped on unmount. Logical state calculation remains independent of WebGL and retains its existing 16/64/128-fixture performance tests.

## Approximation limits

The scene is design previs, not photometric or safety analysis. Beam angle, haze, gobo, colour and movement are approximations. DMX supplies logical values but no confirmed real-world fixture position. Laser and strobe visualization does not establish venue safety, exposure limits or regulatory compliance.
