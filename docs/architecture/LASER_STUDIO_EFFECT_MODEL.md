# Laser Studio — effect model (LS2)

Source: `src/laser/effects/{model,evaluator,compat,render,presets,EffectLibrary}.ts`. Persistence: DocStore kind `lasereffect` (no SQL tables). Virtual only.

## 1. Document

`EffectDoc` (schema 1, `migrateEffect` sanitises and bounds every field):

| Field | Meaning |
|---|---|
| `id`, `revision` | Stable id (`fx-…`; built-ins are `preset-…`); revision bumps on every saved edit |
| `name`, `description`, `category`, `tags`, `favourite` | Library metadata (bounded) |
| `basePattern` | `virtual/<id>`, a fixture slot id, or `null` (colour/transform-only look) |
| `base` | Static values per parameter |
| `layers[]` | Animation layers (§3), at most 16 |
| `timing` | `{ mode: time｜beats｜bars｜phrases, duration, loop: loop｜once｜pingpong }` |
| `previewBpm` | Tempo used when no track timing exists |
| `source` | `user`, `preset` (with `presetId`), `import` or `template` |
| `profileRef` | Fixture-profile revision the author checked against (stale-profile detection) |

## 2. Parameters

`pattern`, `colour`, `rotation` (−3600…3600°), `flipH`, `flipV`, `posH`, `posV` (−1…1), `size` (0.15…1.4), `zoom` (0…1), `patternAnim` (0…1, **illustrative** draw-on, not a fixture capability), `blackout`.
Kinds: *continuous* (interpolates), *discrete* (pattern, colour) and *bool* (flips, blackout). **Discrete and bool parameters never interpolate** and always use `replace`. Each parameter names the fixture capability that would have to be *verified* for physical compatibility (`capability`); `patternAnim` has none and is always virtual-only.

No parameter assumes heads, three independent colours, equal DMX pattern ranges or a brightness channel.

## 3. Layers and generators

A layer targets one parameter: `{ id, name, param, enabled, order, generator, startOffset, duration|null, loop, loopCount, combine }`.
Generators: `constant`, `linear`, `ramp`, `sine`, `triangle`, `sawtooth`, `square`, `pulse`, `steps` (discrete lists), `keyframes` (≤256 keys, each `{ t∈[0,1], v, interp }`).
Interpolation: `hold`, `linear`, `easeIn`, `easeOut`, `easeInOut`, `smooth`. Discrete keyframes always hold.
Combination: `replace`, `add`, `multiply`, `max`, `min`; layers apply in `order` (ties: array order); the result is clamped to the parameter range.
Looping: `loop`, `once` (hold the end value), `pingpong`; `loopCount` 0 = unlimited.

## 4. Timing

Units: seconds, beats (1), bars (4 beats), phrases (32 beats). **Constant tempo, 4/4 only.** `evaluateEffect(effect, { seconds, beat?, bpm? })` converts to the effect's unit using the supplied beat (when a timeline has a grid) or `bpm`/`previewBpm` (returns a warning when the tempo is assumed).

## 5. Evaluation

`evaluateEffect` is pure and deterministic: no clock, no randomness, no state. Seeking to *t* returns exactly what continuous playback returned at *t* (tested against shuffled-order seeks). `sampleLayer(layer, duration, x)` exposes one layer's value for the curve editor. Output: `{ params, pattern, activeLayers, warnings, local, phase, beat }`.

## 6. Compatibility (`effectCompatibility`)

Levels: `virtual-only`, `provisional`, `verified`, `incompatible`, plus `missingPattern`, `staleProfile`, `unsupported[]`, `requiresReview`. A level is derived from each used parameter's capability status in the *selected profile*; nothing is inferred beyond recorded evidence. **Compatibility is capability knowledge only** — it is not safety, authorisation or physical acceptance, and it never enables output.

## 7. Library (`EffectLibrary`)

28 built-in presets (Geometric, Rhythmic, Movement, Colour, Performance) are read-only; "Edit a copy" duplicates one into the user's library. User effects: create, update (revision bump), duplicate, rename, delete, favourite, recents, undo/redo (100 steps), search/filter/sort, import/export (`dbdj-laser-effects`). Imports receive fresh ids, `source: import` and no `profileRef`; every document is re-sanitised.

## 8. Preview and rendering

`drawState` turns an evaluated state into paths (virtual patterns only; a fixture slot draws nothing unless the operator chose an approximate virtual stand-in). `StagePreviewDriver` maps a state to the existing Virtual Stage test look (colour, pan/tilt from position, zoom, intensity 0 on blackout). It cannot reach the DMX engine.
