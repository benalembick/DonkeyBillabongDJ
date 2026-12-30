# VDJ Studio — Factory Preset Architecture (V1.4)

## Layers
```
VisualEngine (engine.ts)           owns selection, safety resolution, blackout, quality, scheduling
  └─ PresetRuntime (presets/runtime.ts)   per-preset state: envelopes, spectrum smoothing, peak hold, timing, mappings,
  │                                        governed beat drive, animation phase, palette crossfade, quality-dependent counts
  └─ Draw.program (scenes.ts)             { id, kind: quad|points, count, seed, uniforms }  — the engine→renderer description
ThreeRenderer (ThreeRenderer.ts)  one lazily-compiled ShaderMaterial per program id; galaxy = seeded additive Points
presets/shaders.ts                GLSL: bars, circular, tunnel, plasma, geometric (full-screen quad) + galaxy (vertex-computed points)
presets/registry.ts               the six PresetDefs and 24 Variations — the ONLY production library
presets/library.ts                user variants, reset, bounded seeded randomise, timing fallback (pure functions)
palette/palette.ts                palettes, sRGB/linear handling, crossfade (see VDJ_PALETTE_ENGINE.md)
settings/settings.ts              one validated document `dbdj.vdj.settings.v1` (no database tables)
```
Everything a renderer needs travels in the versioned `RenderState` (params, optional `look`), so a future audience/external renderer
can draw the same state. `look` was added as an optional field **without** bumping the contract version (receivers ignore unknown fields).

## A preset is data
`PresetDef`: id, name, description, category, version, `owner: "factory"`, attribution, thumbnail, `program`, parameter schema, defaults,
default palette/reactivity, supported inputs/timing modes/targets, render-cost class, supported quality levels, motion class, safety
assessment reference, resource counts, lifecycle notes, `pack()` (named params → the 8 shader slots), variations, limitations.
Executable user input never reaches a shader: user variants store only numbers/ids that are clamped against the schema.

## Lifecycle
* **init** — the program compiles on first use (a shader compile error is reported via `onShaderError` and fails the renderer safe → black).
* **update** — `PresetRuntime.frame(state, dt)` each frame; deterministic; dt ≤ 0.1 s.
* **dispose** — programs/geometries released with the renderer (30 create/render/dispose cycles verified in real Chromium, 0 failures).

## Library separation
The five engineering scenes (`eng.*`) are not in the registry, cannot be selected as presets (`usePreset("eng.solid")` is refused) and are
never listed in the production library. They remain available to the harness and diagnostics only.

## User variants (V1.4D)
A saved preset = `{ id "user.N", name ≤ 40, parent, basedOn, variant 0..15, params (clamped overrides), paletteId, reactivityId,
mappings|null, timing }`, at most 48, stored in the VDJ settings document. Factory presets are never modified. A variant contains no safety
setting, so it cannot raise a limit. Operations: save as new, rename, duplicate, delete, restore parent defaults; resets for a parameter,
palette, reactivity or everything. Randomise is seeded (same seed ⇒ same look), changes appearance only, honours locks, never moves
cost-raising parameters upward on Low quality and has no access to the safety profile.

## Settings document
Version 1 retained. New optional `visuals` section: selected preset/variation/palette/params/variant/reactivity/timing, ≤ 16 custom
palettes, ≤ 48 saved presets, ≤ 64 favourites. The size limit rose from 8 KiB to 48 KiB to hold the maximum counts; an over-limit document
is stored without user creations rather than being rejected. No output state, blackout state or safety limit is stored; startup is always blacked out.

## Rendering cost classes (measured; see the VD1C report)
Spectrum Bars low · Circular Spectrum low-medium · Neon Tunnel low-medium · Reactive Plasma medium-high (octave count follows quality) ·
Geometric Pulse low-medium · Particle Galaxy medium (particles follow quality, ≤ 20,000).
