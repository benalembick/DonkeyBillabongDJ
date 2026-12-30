# VDJ Classic Visualizer Engine (CV1)

Three original visuals (no Apple, projectM or MilkDrop code or assets), implemented as ordinary VDJ presets in the new category
**Classic Visualizers**. They share the existing pipeline: `VisualEngine → PresetRuntime.frame() → Draw.program → ThreeRenderer.drawProgram`.

| Preset | Program kind | Geometry | Shader source |
|---|---|---|---|
| Magnetic Universe | `points` (id `magnetic`) | ≤ 20 000 particles × 8 trail samples, one vertex each | `presets/classicShaders.ts` `MAGNETIC_VERT/FRAG` |
| Harmonic Ribbons | `ribbons` | 24 ribbons × 96 segments, fixed indexed mesh, draw range limits the count | `RIBBON_VERT/FRAG` |
| Liquid Light | `quad` (id `liquid`) | full-screen quad | `LIQUID_FRAG` |

## Design choices

* **Stateless.** Particle, trail and ribbon positions are analytic functions of seed, time and audio, evaluated in the vertex shader.
  Trails are earlier samples of the same path. There is no simulation or feedback buffer, so blackout, quality changes and context
  recovery have nothing to clear or rebuild; the geometry is deterministic from the seed (rebuilt on init only).
* **Independent musical mapping** (per visual, all amplifying): bass → expansion / field strength / large deformation; mid → turbulence and
  direction; treble → fine detail and sparkle; beat → controlled expansion; onset → direction change and outward push; energy → complexity.
* **Luminance is separate from movement.** Movement uses the smoothed band values (`uAud`). The only audio path to brightness is the
  governed beat `uAud2.x` scaled by *Brightness response* (0–1) and applied to a ≤ 30 % modulation, on top of the safety profile's brightness
  cap (`uBright`). The FlashGovernor / profile limits are unchanged.
* **Honest limits.** Liquid Light "smear" iterates the flow warp (1–6 passes) to give long streaks; real frame-feedback trails are a later
  checkpoint (CV2). Magnetic Universe attraction/repulsion shape orbits analytically rather than integrating forces between particles.
* **Parameters.** ids are distinct from the legacy dynamic-envelope ids (`spin`, `twistAmt`, `sway`, `distort`, `flow`, …), so response
  gains are not shrunk by the legacy 70 % envelope. `ParamSpec.group` drives the collapsible Basic / Musical response / Advanced sections.
* **Uniforms.** these programs use `uP[24]` (legacy programs keep `uP[8]`); `ThreeRenderer.uniformsFor(nP)` selects the size.

## Resources and lifecycle

One program and one geometry each, created lazily on first use and released in `teardownGl`. Magnetic Universe uses a 160 000-vertex
position + seed buffer (≈ 3.5 MB); Harmonic Ribbons an index buffer of 13 824 indices. Quality level scales the particle count
(`MAGNETIC_MAX_PARTICLES × density × detail`) and the fragment octave count.

## Fingerprints and assessment

The assessment fingerprint includes the new shaders, parameters, palettes and algorithm revision. The new visuals are assessed by the
existing harness (`npm run test:vdj-chromium -- assess --only=magnetic,liquid,ribbons`) and merged with the legacy rows by
`node scripts/vdj-chromium/genstatus.mjs <legacy.json> <classic.json>`.
