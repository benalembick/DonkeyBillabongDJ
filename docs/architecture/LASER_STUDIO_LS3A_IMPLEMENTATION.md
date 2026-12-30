# Laser Studio LS3A — implementation (Show Designer)

Date: 2026-12-20. Uncommitted. Virtual only. Model: `LASER_STUDIO_TIMELINE_MODEL.md`.

## Delivered

* `src/ui/laser/LaserDesigner.tsx` (lazy chunk): toolbar (open, new, from template, save as, undo, redo, compatibility chip, zoom, snap, Virtual Stage preview, panel toggles), rehearsal bar, left browser (Effects with drag-and-drop and "+", Patterns, Templates), timeline, preview strip, inspector, collapsible five-axis compatibility report.
* Timeline: waveform canvas (from `rehearsal.waveform()`), time and bar rulers with beat lines, marker row (user markers vs analysed/confirmed Track Tracer sections), lanes, clips (move incl. between lanes, resize, select, Shift-select), blackout row, loop region, playhead, click-to-seek on the ruler. Keyboard: Space, Delete/Backspace, Ctrl+C/V/D/A/Z/Y, Esc.
* Inspector: clip (label, effect snapshot/library revision with an explicit **Update from library**, start, length, lane, loop override, mute, per-parameter overrides with clear) or show (name, description, category, tempo, song association, lanes, blackouts, markers).
* Track association by content hash; mismatch warning; "track not in library" and "same title, not assumed identical" states; detach; copy track sections as markers.
* Show library (Library section): search, track filter, favourites, problems-only, sort, open, rename, duplicate, export, import, delete; problem flags (missing track, missing effect, stale profile).
* Eight templates; import/export bundles (`dbdj-laser-shows`).
* Edits save automatically; a drag/resize is one undo step (draft during the gesture, `replace` on release).

## Architecture

Pure evaluator (`evaluateShow`) on the effect evaluator; one playback clock (the rehearsal); DocStore kind `lasershow`; no new engine, clock, renderer or table. The Virtual Stage is driven by the same `StagePreviewDriver`.

## Known limitations

* Constant tempo, 4/4; no live deck sync (LS4), no multi-fixture groups (LS3B/C), no Launchpad performance (LS6), no lighting/laser combined shows (LS8).
* A show is persisted as one document: a 1,500-clip show is ≈ 1.4 MiB of JSON per save (measured), so very large shows will save more slowly than the compute cost suggests. The rendered SVG with thousands of clips was not profiled.
* Clipboard: the in-app clip buffer is the fallback when the system clipboard is denied.
* The timeline does not virtualise lanes or clips.
