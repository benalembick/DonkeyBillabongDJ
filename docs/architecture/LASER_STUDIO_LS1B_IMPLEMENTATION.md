# Laser Studio — Phase LS1B implementation (profiles, catalogue, virtual preview)

Status: built 2026-12-20, **uncommitted**. Virtual only; no hardware touched.

## 1. Deliverables

| Item | Where |
|---|---|
| Laser Studio tab (lazy-loaded) in Lighting | `src/ui/laser/LaserStudioTab.tsx`, `LightingWorkspace.tsx` |
| Sections: Overview, Patterns (functional); Effects (LS2), Designer (LS3), Perform (LS6) labelled future workspaces; Library | `LaserStudioTab.tsx` |
| Two PES provisional profiles — multicolour 9-channel (default, RGB selected provisionally) and mono 8-channel | `src/laser/pes.ts` |
| Pattern Library: 25 unnamed fixture slots ("Pattern 01–25", geometry unknown) + 14 illustrative virtual patterns | `src/laser/patterns.ts` |
| Metadata editor: name, category, tags, notes, favourites, recents, search/filter/sort, observation recorder, undo/redo | `LaserPatterns.tsx`, `LaserStudio.ts` |
| Virtual preview: rotation, flips, position, size, colour, animated rotation, thumbnail capture, accuracy banner, save | `preview.ts`, `LaserPatterns.tsx` |
| Virtual Stage integration | "Preview on Virtual Stage" sets the stage laser's existing in-memory test look (colour, full intensity); "Clear" removes it. Reuses the existing Three.js renderer; nothing is added to the renderer and nothing is transmitted |
| Persistence | DocStore only (see LS1A §6) |
| Export / import bundle | Imports downgrade capabilities to provisional; imported verification never counts; local metadata wins |
| Help | "Getting Started with Laser Studio" (Help → Lighting) |

## 2. Honesty rules applied

- No pattern shape is drawn for fixture slots (geometry unknown). Virtual patterns are labelled illustrative.
- Controls the profile does not support are disabled with the reason.
- Blue is offered for the RGB variant but flagged unverified (A25).
- Value 64 on multicolour CH1 is ambiguous and never emitted; four-head operation (footer 四头步进) is not assumed.
- Missing profiles/patterns and changed profile revisions are reported on saved previews, never silently repaired.

## 3. Measured performance (simulated; developer workstation with the user's app also running)

From `tests/perf/laser.perf.test.ts`:

| Measure | Result |
|---|---|
| `tick()` with 32 PARs, no laser patched | 158.5 µs |
| `tick()` with 1 patched laser (gate closed) | 173.8 µs → **15.4 µs** gate overhead (≈0.06 % of one core at 40 Hz) |
| Filter/sort of 39 catalogue patterns | 1.91 ms |
| Virtual path generation + transform | 377 µs |
| SVG thumbnail | 694 µs |

Laser Studio closed: the tab is a lazy chunk (`LaserStudioTab-*.js`), so it costs nothing until opened; with no laser patched the gate branch is a single boolean check. These are single-run timings, not physical response times, and the machine was not idle; the catalogue filter number in particular is higher than expected and could be cached in a later phase.

## 4. Tests

`tests/laser-studio.test.ts` — 30 tests (PES transcription, capability/adapter behaviour, verification eligibility, catalogue, preview maths, persistence, versioning, undo, import/export, missing references, hardware overview, no DMX side effects). UI components are covered by typecheck and the production build only; there is no automated UI test, and the UI has not been exercised in a running Electron window.
