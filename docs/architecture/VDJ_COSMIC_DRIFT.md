# VDJ Cosmic Drift (CV2B.3A)

Cosmic Drift is the sixth Classic Visualizer (`factory.cosmic-drift`, program `cosmic`). It gives the sensation of travelling through a continuously evolving three-dimensional universe. Five factory variations: Nebula, Deep Space, Cosmic Dust, Stellar Nursery, Interstellar Drift.

## Architecture decision: analytic particles inside the feedback chain

Options considered (CV2B.3A section 7): instanced geometry (the Magnetic Universe approach), GPU simulation textures with ping-pong state, hybrid, and procedural / analytic evaluation in a shader. Chosen: **procedural, analytic, stateless evaluation inside the existing feedback step shader** (`COSMIC_STEP_FRAG` = `STEP_HEAD` + `SRC_COSMIC` + `STEP_TAIL`).

Reasons, from the repository and measurements rather than preference:

* It reuses the existing feedback chain unchanged, so genuine trails, glow, the 16x9 area limiter, the presentation low-pass, blackout, resource release and context-loss recovery are inherited and are not a second implementation. No second particle engine, no new render target types (still 9 targets with glow, 7 passes).
* No simulation buffers exist, so there is nothing to leak, restore after a context loss, or step by a large accumulated time (travel and orbit phases are scalars integrated on the CPU with a clamped `dt`).
* Cost is bounded by construction: at most 12 depth planes and 3 nebula layers per pixel; the layer count and nebula layer count fall with quality.
* A stateful (velocity-integrating) simulation was **not** needed to get the intended look, so it was not built. Consequently there are no particle collisions, persistent velocities or true N-body gravity; this is documented in the preset's `limitations` and in the UI description. "Gravitational" fields are bounded sampling warps.

## How a frame is evaluated

For each pixel a view ray is built (perspective, `FOV` 1.25, yaw / pitch / slow roll from the default camera). World-fixed planes sit at `z = k * spacing`, nearest first. For plane `k` at depth `d = k*spacing - travel` the ray meets the plane at `camXY + rayXY * d` (genuine perspective: near planes shift more than far planes when the viewpoint moves, which is the parallax). On each plane:

1. **Bass expansion** scales the hit position about the view axis by `1/(1 + expand*0.45*bass*(0.5+0.9*near))`, strongest in the foreground.
2. **Flow field** (mid-range) offsets by a two-component noise field (coordinated streams).
3. **Attraction centres** (1-4, orbiting in world xy): displacement fraction toward / away from each centre is capped (attraction <= 0.6, repulsion <= 0.6, hence no folding or invalid positions), plus a bounded swirl rotation `<= 0.9 rad * orbit` that oscillates with the orbital phase. Beats scale the field strength (`1 + 0.5*clamp(beat,0,2)`).
4. **Onsets** nudge the plane along a seeded direction (near planes most); **treble** adds a smooth positional shimmer of 0.35 cell * treble (movement, not brightness).
5. A star is looked up in the cell (hash of cell, plane index mod 256 and seed): presence from density x cluster noise, position jitter, radius. Apparent size follows perspective automatically (the cell is in plane units); foreground radius is capped (`d*0.03/FOV`) and distant stars are dimmed by `R0²/footprint²` instead of flickering (sub-pixel stability).

Procedural nebulae are three layers of domain-warped fbm (4 octaves), each cycling through scale and fade as the camera travels (so you fly into them), with parallax from the camera offset, bass expanding the clouds, mid-range deforming the warp and treble adding a fine octave. Luminous cluster cores sit at the attraction centres. Nebula and stars are combined as premultiplied emission and injected into the history with a weight proportional to the emission, so dark space keeps trails and the frame never floods.

The world repeats every 256 planes (`mod(k,256)`) and the shader wraps travel by `256*spacing`, so the travel phase can wrap with no visible pop.

## Musical mapping (separate from brightness)

| Feature | Effect |
|---|---|
| Bass (`bassMove`) | spatial expansion (`expand`), cloud scale, cluster core size |
| Mid-range (`midMove`) | flow-field turbulence, nebula flow deformation, orbital phase speed |
| Treble (`trebleMove`) | positional shimmer, fine nebula detail octave |
| Beat (`beatMove`) | attraction / repulsion field pulse |
| Onset (`onsetMove`) | directional nudge + small camera yaw accent |
| Musical energy | travel speed (`flow` x (0.3 + 1.4 x energy)) |
| Brightness response (`lumResp`) | only the already governed beat x alpha path in `STEP_TAIL` |

## Controls (41 scene parameters + 7 global = 48)

Musical response (7), Particles and formations (11: density, size, cloud size, cloud depth, depth layers, distribution, formation complexity = attraction centres, attraction, repulsion, orbital movement, field radius), Nebula and atmosphere (5), Movement (4: speed, spatial expansion, directional movement, camera sway), Appearance (trail strength / persistence / diffusion, colour progression, glow, glow radius, bloom threshold), Evolution (enabled, speed, amount, musical influence, formation seed, restart). **New seed** and **Restart evolution** are the existing evolution buttons: the seed changes star hashes and centre placement, so a new seed gives a different formation, not a colour change. Seeds are stable across quality changes (quality only changes the layer count). Different GPUs and music will not give identical frames.

`pDens` (not `density`) is the particle-density id because `density` is a legacy envelope id and would have been silently capped. `expand`, `sway`, `cloudMove`, `dirMove` are enrolled in the combined movement envelope (`CV2_CLASSIC_IDS`); this changes the dependency fingerprint of Infinite Feedback and Electric Organism, which are unassessed anyway.

## Camera (until CV2B.3B)

A slow, bounded default drift: lateral position (parallax), yaw <= 0.22 rad, pitch <= 0.12 rad, slow roll. It is real perspective over world-fixed planes, but it is not the shared camera service; the six camera modes, manual camera controls and automatic framing are CV2B.3B and are not exposed.

## Protection

Unchanged: the shared `STEP_TAIL` per-pixel slew limit on the creative history, then presentation low-pass, area limiter, composite with the single safety-capped `uBright`. Cosmic Drift adds no way around them. Note the known gaps carried from CV2B.1 (mean-luminance and saturated-red coverage, area-limiter test discrimination) apply unchanged.

## Verification

Unit: `tests/vdj-cosmic.test.ts` (9 tests). Chromium: `--suite feedback` section F (lifecycle + measured responsiveness) and `--part=t` (thumbnail generation for every variation of every preset). See `docs/testing/VDJ_CV2_ACCEPTANCE.md` (CV2B.3A).
