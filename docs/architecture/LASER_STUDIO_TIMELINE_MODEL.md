# Laser Studio — timeline and show model (LS3A)

Source: `src/laser/show/{model,timeline,evaluator,compat,templates,ShowLibrary}.ts`, `src/laser/rehearsal.ts`. Persistence: DocStore kind `lasershow`. Virtual only.

## 1. ShowDoc (schema 1)

`{ id, revision, name, description, category, tags, favourite, track, tempo, lanes, clips, markers, blackouts, loop, snap, profileRef, source, timestamps }`.
Limits: 16 lanes, 2000 clips, 500 markers, 200 blackout regions. `migrateShow` sanitises every field; `migrateClip` is also used when pasting or importing.

* **track** — `{ ref, trackId, title, artist, durationSec, bpm, firstBeat, gridSource, analysisVersion }`. **Identity is `trackId`, the audio content hash, never the title.** A show opened without its track (missing, renamed, re-encoded) keeps working and reports the problem; a same-titled library track is explicitly *not* assumed to be the same audio.
* **tempo** — `{ bpm, firstBeat, source }`: a copy taken from the track's grid, or a manual value. Constant tempo, 4/4 only.
* **lanes** — `{ id, name, target, muted }`. `target` is `"all"` until multi-fixture groups exist (LS3C).
* **clips** — `{ id, laneId, effectId, effectRevision, snapshot, unit(time｜beats), start, duration, overrides, loop, muted, label }`.
* **markers** — user markers; analysed Track Tracer sections are shown separately and tagged `analysed-tracer` (unconfirmed) or `confirmed-tracer`.
* **blackouts** — regions that force blackout. **loop** — region mirrored onto the rehearsal clock.

## 2. Effect references and snapshots

A clip carries an **immutable snapshot** of the effect at the revision it was added. Editing or deleting the library effect never changes a saved show. `updateClipFromLibrary` refreshes one clip's snapshot only when the operator asks. Per-clip overrides replace the effect's *static* values (not layers); a clip may override the loop mode.

## 3. Clip arithmetic

Beat-unit clips are stored in beats from the show's first beat, so changing tempo keeps them musical; time-unit clips stay in seconds. Snap modes: off, beat, bar, time. Operations (all pure): `makeClip`, `withClip`, `removeClips`, `moveClip`, `resizeClip` (minimum 1/16 beat), `duplicateClips`, `copyClips`/`pasteClips` (JSON clipboard, re-sanitised), `findOverlaps`.

## 4. Evaluation (`evaluateShow(show, seconds)`)

Pure and deterministic, built on `evaluateEffect`:

1. Blackout regions force blackout (`blackoutBy: "region"`).
2. Per lane, the **latest-starting** active clip wins; earlier overlapping clips are `covered`. Ties: later array order.
3. Lanes with the same target are exclusive: the **later lane wins**. Effects are never merged.
4. A clip whose effect evaluates `blackout` forces blackout (`blackoutBy: "clip"`).
5. Result: `primary`, `active[]`, `conflicts[]`, `warnings[]`, `beat`, `bar`.

Seeking equals continuous playback. Muted lanes and clips are skipped.

## 5. Rehearsal playback (`LaserRehearsal`)

Plays a library track on the **speakers-only reference output** (`audio.createReferenceOutput()`, the channel Track Tracer uses). It has its own transport and never loads, syncs, steers or reads a DJ deck. Grid order: library beat grid → Track Tracer saved grid (read-only) → manual BPM (flagged "not beat-exact"). `Simulated clock` supplies a tempo-only clock with no audio and no identity. Position and loop are authoritative in one place; the timeline, the effect preview and the Virtual Stage driver all read it.

## 6. Compatibility report (`showCompatibility`)

Five separate axes, each reporting its worst level: **creative** (parameters used vs the profile's verified capabilities), **references** (missing effects, missing track, stale profile), **timing** (tempo source, assumptions), **overlaps** and **operation** (outstanding hardware-readiness blockers, reported and never resolved here). `creativeLevel` is `empty`, `virtual-only`, `provisional`, `verified` or `incompatible`. Keeping compatibility, assessment, authorisation and hardware acceptance apart is deliberate: no single green value may imply the others.

## 7. Library and templates

`ShowLibrary`: create, create from template, duplicate, save as, update (revision bump, no-op edits ignored), replace (one undo step for a drag), favourite, remove, undo/redo (100), views (search, track filter, favourites, problems, sort), import/export (`dbdj-laser-shows`; the track path is reduced to a file name; imports get fresh ids and are re-sanitised).
Eight original templates: Simple four-section show, Intro build and finale, Dance track, Cinematic track, Ambient performance, Family disco, Instrumental performance, Christmas performance (generic, no copyrighted material).
