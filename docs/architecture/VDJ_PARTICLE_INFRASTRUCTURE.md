# VDJ particle infrastructure (CV2B.3A)

Two particle approaches exist and both are stateless and recoverable:

1. **Seeded vertex-buffer particles (Magnetic Universe, `points` programs).** One seed buffer (<= 160 000 vertices) built deterministically; positions are analytic functions of seed, time and audio in the vertex shader; only the draw range changes with density and quality.
2. **Analytic shader-evaluated particles (Cosmic Drift, `cosmic` source in the feedback chain).** No buffers at all: per pixel, world-fixed depth planes are intersected with the view ray and each plane's cell yields at most one star. See `VDJ_COSMIC_DRIFT.md`.

Capability map against the CV2B.3A section 8 list (where analytic, stated as such):

| Capability | Cosmic Drift |
|---|---|
| 3D position | analytic: plane `k`, cell id and jitter (hashed from seed) |
| Velocity / acceleration | not integrated; motion is the analytic derivative of the warp fields (no persistent velocities) |
| Size | per-star hashed radius x `pSize`, perspective-correct, foreground capped, distant stars dimmed |
| Lifetime | not applicable (world repeats every 256 planes) |
| Distribution | `distribution` blends even and noise-clustered density |
| Attraction / repulsion | bounded displacement fields around 1-4 centres (fractions capped at 0.6) |
| Drag | not implemented (no velocities); not exposed |
| Turbulence | two-component flow field scaled by `turb` and mid-range |
| Orbital movement | bounded oscillating swirl about each centre + slow rotation of the view; phase integrated on the CPU |
| Flow-field interaction | flow-field warp before the lookup |
| Formation displacement | beat pulse of the fields, onset nudge, bass expansion |
| Seeded initialisation | `evoSeed` + 37 x `evoRun` (mod 1000) feeds every hash and the centre placement |
| Quality-dependent density | depth-layer count x quality factor (0.4..1), nebula layers 3 -> 2 below 0.6 |

Not built because the intended result did not need it: a velocity-integrating GPU simulation (ping-pong state textures). It remains an option for a later checkpoint only if a measured creative need appears.
