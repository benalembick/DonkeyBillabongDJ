# VDJ Studio – versioned, sectioned settings (cinematic workstream WP2)

## Problem
Persistence and validation used one flat parameter cap (`MAX_PARAMS` = `MAX_PARAM_KEYS` = 80). Cosmic Drift used 76 of 80 after the camera and framing work, so every new camera, evolution or organic-structure parameter would have forced another cap raise.

## Design
* **Sections.** Each parameter belongs to one persistence section: `visual`, `camera` (UI group "Camera", includes framing), `evolution`, `organic`, `global`. Capacities: 64 / 48 / 48 / 32 / 16 (total 208). `paramSection()`, `splitSections()`, `flattenParams()` in `src/vdj/presets/library.ts`.
* **Runtime stays flat.** Resolved parameters are one map of unique ids because renderers consume them as uniforms. `MAX_PARAMS` (render contract) is now the SUM of the section capacities, not an independent number.
* **Storage schema 2.** Parameter maps are written as `{ "schema": 2, "sections": { "visual": {...}, "camera": {...} } }` by `toStorageForm()` in `src/vdj/settings/settings.ts`. Reading accepts schema 1 (flat) and schema 2; schema-1 documents load unchanged and are rewritten in schema 2 on the next save. Unknown sections and fields are ignored; an unknown future schema yields no parameters (nothing invented) and never throws.
* **Sparse saved presets.** Saved presets omit values equal to the preset default (saved presets are always applied over the preset defaults by `resolveParams`, so this is lossless). The *current look* is stored in full because it is applied over a factory variation.
* **No silent loss (WP2A).** Nothing is ever shed. The 49 152-byte (48 KiB) limit is unchanged but is measured in UTF-8 bytes of the stored document. A save that would exceed it is **refused before anything is changed**: the existing saved presets are kept, the unsaved configuration stays on screen, and the studio shows "Not saved: this would make your saved settings X of 48 KiB (currently Y KiB). Nothing was changed and all existing presets are kept. Delete or replace a saved visual …". A saved visual can be overwritten in place with **Replace** (confirmed). A failed or quota-refused storage write is reported the same way and leaves the previous stored document in place.
* **Frozen baselines.** Saved presets are stored sparsely relative to `PRESET_BASELINES` (`src/vdj/presets/baselines.ts`, a frozen snapshot of the 0.1.78 defaults), not the live defaults, so a later change to a factory default cannot alter an existing saved visual.
* **Unreadable stores are protected.** If the stored document is corrupt, too large or from a newer version, it is never overwritten; the UI offers an explicit "Start fresh (discard unreadable saved settings)" action.
* **Never persisted:** manual camera override, runtime camera velocity, framing correction, particle buffers, feedback history, GPU resources, raw audio analysis, output state, extended range, blackout restoration.

## Measured sizes (`tests/vdj-settings-schema.test.ts`)
| Case | Size |
|---|---|
| Document with 1 saved Cosmic Drift preset, every value set | 1 609 B |
| 48 lightly edited Cosmic Drift presets | 14 875 B (all 48 kept) |
| 48 presets with every Cosmic parameter non-default (worst case) | 80 679 B raw: refused at save time (not shed) |

## Known limitation
A pathological user (every parameter of 48 presets changed) reaches the 48 KiB limit after fewer than 48 saves; the save is then refused with a reason and nothing is lost. The earlier statement that this case measured 49 075 B before shedding was incorrect: that figure was measured after shedding began. Real-Electron verification of the warning is recorded in the progress register.
