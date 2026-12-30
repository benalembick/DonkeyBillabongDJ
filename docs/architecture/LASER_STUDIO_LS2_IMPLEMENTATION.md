# Laser Studio LS2 — implementation (Effect Builder, animation, music preview)

Date: 2026-12-20. Uncommitted. Virtual only. Models: `LASER_STUDIO_EFFECT_MODEL.md`.

## LS2A — Effect Builder and library

* `src/ui/laser/LaserEffects.tsx` (lazy chunk): toolbar (new, duplicate / edit a copy, save as, undo, redo, import, export, compatibility chip, thumbnail mode, panel toggles), left browser (search, category/source/compatibility filters, sort, favourites, grid/list, animated thumbnails), centre preview, right inspector, bottom animation editor. Panels collapse; the side panels are resizable.
* Inspector: name, description, category, tags, base pattern (virtual and fixture slots), timing mode/length/loop and musical length presets, preview BPM, static values (illustrative ones marked ✦), per-parameter compatibility list, layer list.
* `EffectLibrary` (see the model doc): 28 presets, user effects, favourites, recents, undo/redo, import/export.
* Dialogs use the app's `usePrompt` (Electron has no `window.prompt`); exports appear in a selectable text box and try the clipboard without throwing — both defects were found by the real-Electron acceptance.

## LS2B — animation

* Layers with ten generators, five combination modes, loop modes and counts, start offset and duration; discrete parameters never interpolate.
* Animation editor (SVG): per-layer curves via `sampleLayer`, ruler in the effect's unit, playhead and scrubbing, zoom, snap, visibility per layer; keyframes: add at playhead, double-click to add, drag (one undo step), multi-select with Shift, copy, paste, duplicate, delete, interpolation, exact numeric `t` and value.
* Evaluator is pure and deterministic (`evaluateEffect`); tested including seek-equals-playback.

## LS2C — music preview

* `LaserRehearsal` plays on the speakers-only reference output (never a deck) with a **Simulated clock** option; grid order library → Track Tracer (read-only saved docs) → manual BPM (labelled "not beat-exact"). `RehearsalBar` (shared with the Designer) shows position, tempo source, bar and beat.
* "Follow rehearsal music" drives the effect preview from that one clock.
* Animated thumbnails: one shared `ThumbnailScheduler`; modes static / hover (default) / visible (≤ 8 animating); hidden tab, off-screen and inactive items never animate; preference in `localStorage` (`dbdj.laser.thumbs`).
* Virtual Stage: `StagePreviewDriver` reuses `VirtualStage.setTestLook` (colour, aim, zoom, intensity; 0 on blackout), ~15 Hz, cleared on stop and on unmount. The pattern *shape* is shown in the on-screen preview only; the stage shows a virtual beam.

## Persistence and architecture

DocStore kind `lasereffect` (whitelisted in `DocStore.ts` and `electron/library/db.ts`); no SQL tables; no second DMX engine, clock, audio engine, analysis engine, renderer or persistence layer. Nothing in LS2 is in the 40 Hz tick path.

## Known limitations

Constant tempo and 4/4 only; "pattern animation" is illustrative; a fixture slot draws nothing without an operator-chosen stand-in; no per-key tangent/bezier handles (named interpolations only); the curve editor plots discrete layers as index lines; Track Tracer section markers are shown read-only.
