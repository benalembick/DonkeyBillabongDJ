# Data compatibility assessment

**The A and B scope needs no schema change.** New data is layout preferences only, in new `dbdj.ui.*` keys.

| Data | Where | Format |
|---|---|---|
| Patch, universes, I/O, sound settings, groups, scenes, safety, custom fixture definitions, shows (via lighting config) | `dbdj.lighting.v1` or the desktop bridge | `version: 1` |
| Venues, rigs, stage library, listen | `dbdj.virtual-stage*.v1` | versioned keys |
| Capture and floor plan drafts | `dbdj.virtual-stage.capture-draft.v1`, `floorplan-draft.v1` | |
| Pixel artwork and animations | `dbdj.pixel-studio.v1` | `version: 1` |
| Academy progress | `dbdj.lighting-academy.v1` | `version: 1`, keyed by lesson id |
| Laser documents (effects, shows, previews, patterns) | `dbdj.laser.docs.*` | |
| Laser performance | `dbdj.laser.perf` | |
| Unified scenes, rules, maps, palettes | `dbdj.unified.v1` | |
| Keys show presets | `dbdj.performancekeys.show.v1` | |
| Launchpad | `dbdj.launchpad.v1` | |
| Layout | `dbdj.ui.lightingTab`, `lightingSection`, `lightingLaunchpad`, `showStudioPanel`, `djLightingDashboard` | strings |
| Exports | lighting show JSON, scene/preset JSON, stage package, unified show pack, laser bundles, QLC+ import | |

## Rules

- Lesson ids and fixture, group, scene and show ids do not change.
- Scene and group "slot" numbers drive Launchpad pads; keep them.
- `dbdj.ui.lightingTab` values are mapped: console, performance → live; review → dj; fixtures, io → patch.
  Unknown values fall back to Overview.
- Console widgets (`console.widgets`) stay readable even if the widget container is retired (D-07).

## Rollback

Write layout preferences to new keys and leave the old ones untouched, so 0.1.87 still opens correctly. With no
schema change, rollback is installing the previous build. Before the first implementation run against real data,
export a backup of the `dbdj.*` keys.

If any Scope C item is approved later and needs a new field, it must be optional, versioned, ignored by older
builds, and covered by a load-old-data test.
