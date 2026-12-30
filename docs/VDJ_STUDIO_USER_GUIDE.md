# VDJ Studio — Live Visuals (VD1D quick guide)

**Open it:** restart the app, then click the **VDJ Studio** button in the top navigation (the screen-with-waveform icon, last in the row). The deck area collapses to give the preview room, exactly like Lighting; your music keeps playing. Start playback on the **DJ Deck** first if you want real music, then open VDJ Studio.

**Every session starts blacked out.** Press **Restore visuals** (on the preview or in the transport bar) when you are ready. Press **B** or the red **BLACKOUT** button at any time: it is immediate, and it stays black through any preset, variation, palette or slider change until you press Restore.

**Header:** renderer state, **Audio source** (Master mix, Deck A, Deck B, or the Demonstration signal — which is clearly labelled SIMULATED and is never your music), **Quality** (Auto adapts down to protect audio, or fix a level), **Safety profile** (Family & Scouts is the default; Standard, Reduced Motion, Ambient).

**Preview and status:** the preview is the real WebGL renderer. The status line shows preset, variation, palette, audio source, measured fps and p95 frame time, requested vs effective quality and the profile.

**Transport:** Start/Resume, Pause, Freeze (holds the picture, blackout stays instant), Restart, Stop (releases the renderer), Full screen. If the system refuses true full screen, an enlarged preview inside the window is used instead, with an on-screen blackout button.

**Visuals tab:** six factory presets with thumbnails, their variations (a lock means restricted under the current profile — hover or read the reason beneath), and 12 palettes.

**Controls tab:** brightness and global intensity are *requests*; the safety profile decides what is applied, and both are shown. Audio reactivity and Beat response can be **boosted up to 2×** (1.00 is normal) where the safety assessment supports it for that variation and profile (Standard allows the most, Family & Scouts up to 1.5×, Reduced Motion and Ambient none); the hint under the sliders says what applies. Boosting reduces how far the scene-specific sliders can go. Speed and the bass/mid/treble sliders only reduce. Scene-specific sliders are limited to the safe operating envelope; anything limited is explained.

**Library tab:** search, favourites, save the current look as your own preset, load / rename / delete, reset to factory defaults.

**Audio monitor:** bass, mid, treble and RMS meters, BPM, beat indicator and beat confidence, the source, and LIVE / SIMULATED / NO SIGNAL. BPM and beat confidence show "—" when the app has no reliable beat grid for the source; nothing is invented.

**Not in this release:** layers, Launchpad control, media import, remaining presets. Visuals are never connected to lighting or lasers.

**Performance profile (the default when VDJ Studio first opens, with the Unassessed range ticked):** the most aggressive setting VDJ allows. It asks for confirmation, shows a red banner, is the starting profile of each session unless you chose Standard or Custom, and lifts Audio reactivity / Beat response to 4x and Speed to 3x on the variations the assessment supports. The global flash ceiling (under 2.5 flashes per second) still applies and cannot be switched off.

**Boost indicators:** in the Visuals tab a variation marked with a lightning bolt supports boosted response under the current profile. Variations without the bolt (for example Galaxy Spiral, the Tunnel hexagonal/circular looks, Circular Orbit) cannot be boosted: their sliders show 'no boost for this visual'. **Movement amount** scales how far the shapes move with the music.

## Classic Visualizers (CV1)

Three new first-class visuals sit at the top of the Visuals tab under **Classic Visualizers**, each with five looks:

* **Magnetic Universe** – luminous particles orbiting moving magnetic attractors. Looks: Magnetic Ribbons, Orbital Universe, Solar Storm, Electric Fields, Cosmic Web.
* **Liquid Light** – flowing streams of colour. Looks: Liquid Rainbow, Electric Ink, Molten Light, Ocean Currents, Aurora Fluid.
* **Harmonic Ribbons** – silk-like ribbons that follow the spectrum. Looks: Harmonic Flow, Electric Silk, Frequency Weave, Cosmic Ribbons, Aurora Threads.

**Getting more movement:** open Controls → *Musical response* for the visual. *Overall musical responsiveness* (0–4) plus separate **Bass, Mid-range, Treble, Beat and Onset response** (0–6 each) decide how strongly each part of the music moves the picture. Movement never makes the picture flash: brightness only follows the governed beat pulse, scaled by **Brightness response** (0–1). Everything else is under the collapsible *Particles & fields / Streams / Shape / Look* sections.

**Safety locks:** a visual is only removed if the engineering checks recorded a failure for it. Visuals that are merely unassessed or awaiting review stay selectable; the always-on runtime protection (flash governor, brightness cap, blackout) still applies. Details are under Library → *Engineering assessment details*.

## Unassessed range (more movement, opt-in)

For Magnetic Universe, Liquid Light and Harmonic Ribbons, **Controls → "Unassessed range (more movement)"** lets the response/movement sliders and the Audio reactivity,
Beat response, Movement amount and Speed boosts reach their full range. It needs the **Performance** profile, asks for confirmation, shows a red banner while on, and is
never remembered (it switches off when you change profile or restart). These settings were **not safety-assessed**. The flash-rate limit, brightness caps, smoothing and
Blackout (B) still apply, but that is not a guarantee for your audience or venue.

## Infinite Feedback (CV2A)

**Where:** VDJ Studio → Visuals → *Classic Visualizers* → **Infinite Feedback** (five looks with preview images: Infinite Spiral, Liquid Echo, Dream Tunnel, Colour Memory, Recursive Flow).
Needs `npm run build` + restart of the app (the running app loads `dist/`).

**What it is:** every frame is the previous frame rotated, zoomed, warped and re-lit by a procedural pattern, so trails persist and shapes grow, spiral and dissolve. It is real frame feedback, not a stack of effects.

**Try this (Controls tab):**
* **Trail persistence** – short = crisp streaks, long = slow atmospheric memory. **Feedback amount** scales how long the memory lasts.
* **Rotation speed**, **Zoom** (positive = structure flows outward / tunnel feel), **Distortion**, **Movement intensity** – the main motion controls.
* *Musical response* group – Bass impact (expansion and displacement), Mid-range movement (rotation and warp), Treble detail, Beat movement, Onset movement (direction changes) and the independent **Brightness response**. Normal is 1.00 and the sliders go above it (up to 2.55 by default, 3 in the unassessed range) – they are not reduction-only.
* *Movement and distortion*, *Feedback and trails* (diffusion, colour shift), *Appearance* (pattern scale/complexity, symmetry, glow), *Advanced* (which source patterns are used).
* *Evolution* – tick **Evolution enabled** to let rotation, distortion, colour and the pattern mix drift slowly (deterministically from the **seed**; music speeds it up). **Restart evolution** begins again, **New seed** picks another path. Evolution never changes brightness.
* The status line shows the measured feedback buffer size/format, render targets and passes per frame while it is running.

**Safety behaviour:** Blackout (B) clears everything, the feedback history is discarded and a restore starts from an empty frame. Two per-pixel limiters sit on the displayed picture: a flash-rate limiter (no pixel completes more brightness cycles per second than the active profile's flash limit) and a luminance-slew limiter, so very fast, high-contrast motion is deliberately softened and can look slightly stickier; stricter profiles soften more. Infinite Feedback has **not** had its flash-rate/area assessment recorded; it is selectable with a short note. The *Unassessed range* option (Performance profile only, session-only) opens the full movement range and the 4×/4×/4×/3× boosts for it as for the other Classic Visualizers.

## Electric Organism (Classic Visualizers)
A living structure of luminous branching filaments. Try **Electric Life** first, then **Neural Network** (thin filaments and ring links), **Living Plasma**, **Deep Sea Organism** (long tendrils, extra depth layer) and **Cosmic Roots**. Controls → *Branching*: branch count (arms), complexity (levels), length ratio, angle, tendril thickness, network links. *Growth and shape*: growth amount/speed, curvature, twist, breathing, size, depth layer. Music: bass expands it, mid-range makes it writhe faster and bend more, treble thins the filaments, beats pulse the growth, onsets nudge the branch angle; brightness response is separate. Trails, glow, evolution and save-as-preset work as in Infinite Feedback.

## Cosmic Drift (Classic Visualizers)
Travel through a continuously evolving three-dimensional universe: layered star clouds with real perspective and parallax, procedural nebulae, attraction / repulsion fields and orbital swirls, with genuine trails and optional glow. Try **Nebula** (large luminous clouds), **Deep Space** (sparse, slow, strong parallax), **Cosmic Dust** (fine flowing streams), **Stellar Nursery** (clusters that attract and repel) and **Interstellar Drift** (continuous forward flight).

**Try this (Controls tab):**
* *Musical response* – **Bass impact** expands space (in testing it spread the particles about a third further apart at the top of the range), **Mid-range** stirs the flow and the orbits, **Treble** adds fine shimmer, **Beat** pulses the attraction fields, **Onset** nudges the direction. **Brightness response** is separate from all of them.
* *Particles and formations* – **Particle density**, **Cloud size**, **Depth layers**, **Distribution** (even to clustered), **Formation complexity** (number of attraction centres), **Attraction**, **Repulsion**, **Orbital movement**, **Field radius**.
* *Nebula and atmosphere* – **Nebula density**, **Cloud movement**, **Atmospheric detail**, **Colour distribution**, **Turbulence**.
* *Movement* – **Movement speed (travel)** (musical energy speeds it up), **Spatial expansion**, **Directional movement**, **Camera sway (parallax)**.
* *Evolution* – **Formation seed**, **New seed** and **Restart evolution** give a different arrangement of stars and attraction centres.
* The camera is a slow automatic drift for now; selectable camera modes and manual camera control arrive in the next checkpoint.
* Every variation shows a thumbnail under *Variations*; **Save preset** stores your adjusted version under *Library → My saved visuals*.

## Camera (Cosmic Drift, CV2B.3B.1)
Cosmic Drift now has a real camera. Controls tab -> **Camera**: choose a mode (Static, Orbit, Drift, Fly Through, Musical Camera, Cinematic Journey), then Camera speed, Camera movement amount, Camera distance and Camera musical influence. **Advanced camera** holds orbit radius/elevation/angle, pan, field of view, target tracking and its responsiveness, transition smoothness, path variation and the camera seed (**New camera seed**, **Restart camera journey**).
On the preview: drag to orbit, Shift-drag to pan, scroll to zoom (with the preview focused: arrow keys, Shift+arrows, + and -, 0 to return to automatic). In automatic modes this is a temporary override ("Camera: Orbit - Manual override"); **Return to automatic** eases back. In Static mode your viewpoint is saved with the preset. **Reset camera** restores the variation's own camera values. Other visuals have no camera yet. See `docs/architecture/VDJ_CINEMATIC_CAMERA.md`.

## Camera on Magnetic Universe and Electric Organism (cinematic workstream)
Magnetic Universe has a genuine perspective camera on its 3D formation (orbit up to about 90 degrees either way, pan, zoom, Fly Through). Electric Organism has a **layered pseudo-3D camera, not a volumetric one**: the organism is a flat branching structure, so the camera pans, rolls, zooms and tilts the plane with perspective, and the optional Depth layer moves with parallax. You cannot orbit around it. The Controls tab says so under the camera mode. The other nine visuals have no camera controls yet.
Automatic framing is on by default only for Cosmic Drift; it is off by default for Magnetic Universe and Electric Organism because it changes their composition (it zooms out to keep everything in view).

## Formations, shockwaves and colour (Cosmic Drift, Evolution group)
All off by default; nothing changes until you use them.
* **Formation shape** picks a layout of the four attraction centres (Seeded, Ring, Line, Triangle, Twin clusters, Spiral arm, Cross). Changes morph smoothly over **Formation morph time**. **Next formation** morphs to the next one; **Hold this formation** freezes it (Next is ignored while held). **Change formation with the music** moves on every N detected beats. "Showing:" tells you which formation is on screen.
* **Shockwaves on strong beats** sends one ring at a time out from the formation centre; matter is pushed outward and tinted. It never makes the picture brighter or flashier. Reduced Motion and Ambient profiles turn it off.
* **Colour evolution** can follow the music's energy; **Hold colours** freezes the current colours and resumes from them.

## Branch independence (Electric Organism)
**Branch independence** makes each branch bend and grow differently (up to about 70 % bend and 40 % length variation); **Independent growth timing** makes branches grow on their own schedules (at full growth they are all complete). At 0 the structure is perfectly symmetric. The evolution seed decides the pattern, so the same seed always gives the same structure. Factory variations use modest values; Neural Network stays geometric.

## Saved settings (48 KiB)
Saved visuals share 48 KiB. When a save would exceed it, nothing is changed: you get "Not saved: ..." with the sizes, your existing visuals are kept, and your current settings stay on screen. Delete a saved visual or press **Replace** on one to overwrite it. The line "Saved settings use X of 48 KiB" shows usage. If saved settings cannot be read, they are never overwritten; "Start fresh" discards them only when you choose it.

## Cosmic Drift formations (Formation evolution)
Pick a formation tile (Seeded, Ring, Line, Triangle, Twin clusters, Spiral arm, Cross); the particles gather along its outline and morph smoothly when you change it. **Manual** changes only when you choose; **Musical** changes every N detected beats; **Continuous** changes every N seconds and needs no beat detection. The status line shows what is showing, what comes next and the morph progress. **Hold this formation** stops automatic changes and disables **Next formation**. **Formation strength** sets how strongly matter gathers on the outline. Shockwaves and colour evolution have their own groups; each group has its own Reset button.

## Magnetic Universe and Electric Organism formations (Formation evolution)

Both visuals now have the same three groups as Cosmic Drift, with the same controls: **Formation evolution**, **Musical accents** and **Colour evolution**, each with its own Reset.

**Magnetic Universe formations (7):** Seeded field, Magnetic arcs (dipole field lines between two poles with a bright bar), Orbital rings (seven concentric tilted rings), Cosmic web, Magnetic vortex, Interacting fields (two dipoles), Magnetic ribbons. Changing formation morphs: each particle travels to its place in the new structure (a bulge travels through the swarm), it is not a crossfade.

**Electric Organism formations (7):** Seeded organism, Radial life, Neural network, Root system, Tendril forest, Living spiral, Interconnected colonies. Branches retract and regrow while the structure changes. Use **Restart evolution** / **New seed** to restart the organic growth; the organic seed, formation, colour and camera seeds are independent.

**Modes.** Manual (you choose), Continuous (every N seconds, needs no beat grid), Musical (every N detected beats; falls back to a timer after 8 s without beats). **Hold this formation** stops automatic changes and Next; unlocking resumes. Hold is not a freeze: the music still moves the picture.

**Accents** (one at a time, bounded; they move position and colour, never brightness): Magnetic – radial shockwave, travelling disturbance, orbital expansion, temporary repulsion, ribbon displacement, directional wave. Organism – growth pulse, branch surge, breathing wave, neural pulse, tendril wave, organic bloom. Controls: enable, trigger (Beat / Onset / Energy peak), type, strength, speed, attack, decay, duration, cooldown, influence.

**Colour evolution modes:** Palette (static), Musical, Slow, Continuous, Beat accent, Seeded journey, with speed, amount, musical influence, **Lock current colours** (holds exactly what is on screen) and a colour seed.

**Cosmic Drift – Triangle copies (1–3).** With the Triangle formation, shows up to three triangles at different scales and rotations.

### Demonstration configurations
Library tab → **Demonstration configurations (6)** → Apply. They do not overwrite your presets or use saved-preset storage: Cosmic Drift – Geometric Journey; Cosmic Drift – Deep Space Journey; Magnetic Universe – Magnetic Symphony; Magnetic Universe – Orbital Storm; Electric Organism – Living Network; Electric Organism – Organic Evolution.

## Neural nodes, star trails, magnetic fields and orbits
- **Electric Organism → Neural nodes and energy / Organic structure:** glowing node bulbs, energy pulses travelling along branches, core flow, thickness variation and tip taper. Node density shows an "effective" value when quality reduces it.
- **Cosmic Drift → Space travel and star trails:** radial star streaks driven by camera movement and music, plus bounded warp pulses. Streaks shorten while a formation outline is showing. Turn **Star trails** off for clean stars.
- **Magnetic Universe → Magnetic fields and orbits:** field-line density, 1–14 orbital rings, music-responsive complexity, energy along field lines and 2–4 interacting centres. Controls that do not apply to the current formation are greyed out with a reason.
- Each group has a Reset button. Applying a demonstration never overwrites saved presets and never clears blackout.

## Liquid Light, Harmonic Ribbons and frame feedback
- **Frame feedback (trails)** — Liquid Light, Harmonic Ribbons and Magnetic Universe have a *Feedback and trails* group: turn **Frame feedback** on, then set Trail persistence (how long trails last), Trail decay (higher clears them faster), Feedback distortion, rotation and zoom. Liquid Light and Harmonic Ribbons start with it on; Magnetic Universe starts with it off. Keep persistence and distortion moderate to avoid smearing. Blackout, Restart and changing variation clear the trails.
- **Liquid Light → Fluid dynamics:** Viscosity (thin to thick), Flow direction and Direction drift, Musical ripples (beats and treble), Musical waves (bass) and Colour separation (clearly different colours, no muddy mixing).
- **Harmonic Ribbons → Ribbon structure / Depth and energy:** Independent ribbon movement, Musical deformation, three-dimensional shading, Depth layering and parallax, and Travelling energy pulses (speed and width).
- **Demonstrations:** Library → Classic visualiser demonstrations: *Living Colour Flow* (Liquid Light) and *Silk Depth* (Harmonic Ribbons). Applying one never overwrites saved presets or clears blackout.

## Musical Response (automatic sensitivity)
Every visualiser has a **Musical Response** group on the Controls tab.
- **Automatic sensitivity** (default for new work) learns how loud each part of the music is — bass, mids and treble separately — and keeps the visuals lively on quiet tracks and calm on loud ones. It re-learns within a few seconds after a track or source change, and does not amplify silence or background noise. It only changes the visuals; it never changes the audio. Turn it off to use **Manual sensitivity** instead.
- **Response style:** Ambient (gentle), Balanced (neutral), Dance Floor (tight, beat-led), Bass Heavy, High Energy, Custom. Editing any advanced slider switches to Custom. A style can only shape or reduce the response a visual was tested with; it never adds gain.
- **Advanced:** overall, bass, mid, treble, beat, onset, energy, movement, brightness, response speed, smoothing and curve. Movement and brightness are independent (brightness remains limited by the safety governor, so its effect is small by design). **Save as my custom style / Apply my custom style** keep one personal style across visuals.
- **Reset calibration** forgets what was learned and starts listening again; **Reset response settings** returns to Automatic + Balanced.
- The **audio monitor** shows raw and calibrated bass/mid/treble, energy, an estimated dynamic range, the effective sensitivity and status (Listening, Calibrating, Calibrated, Adapting, Quiet Passage, Silence, Manual). Dynamic range is an estimate over the last ~25 s.
- **Saved presets** store their response style and sensitivity. Presets saved before this feature open with Automatic sensitivity off and Balanced, so they look exactly as before; Liquid Light / Harmonic Ribbons presets saved earlier keep Frame feedback off unless you turn it on. Learned calibration is never saved.

## Audience Output (external display) — S01
Show the visuals full-screen on a second monitor, TV or projector while you keep working on the main screen. Output is **never started automatically**: not at launch, not after a restart, not after a display or renderer problem.

### Connect and start
1. Connect the TV/projector/monitor and set Windows or macOS to **Extend** these displays (not Duplicate).
2. Open VDJ Studio → **Output** tab (or use the quick bar above the status line).
3. Press **Refresh**, then **Identify** — a large number appears on every screen for about 3 seconds. Pick that display in the list (or in the quick bar's *Audience display* box). The app cannot tell a TV from a projector; it shows the name, resolution, scale and refresh rate the system reports.
4. Choose **Window mode** (Fullscreen or Windowed — windowed is handy for a first check), **Fit / Fill / Stretch**, **Aspect** and **Audience quality**.
5. Optionally show a **test pattern** (identify, grid, bars, gradient, frame) to check the picture on the screen.
6. Press **Start**. The status badge shows *Audience output active*. Your DJ audio is not affected.

### What the audience sees
Only the picture — no controls, diagnostics, text overlays or cursor, and no extra audio. Visualiser, variation, palette, camera, formation, accents, response style and sensitivity follow what you do in the preview.

### Quality
Low 1280×720 @30, Standard 1920×1080 @30, Enhanced 1920×1080 @60, Automatic (starts at Standard; steps down from measured frame times and audio health and steps up only after sustained headroom). These are **targets**, not guarantees: the panel shows requested and effective resolution and the frame rate actually achieved. While the output is live the preview is reduced first (Preview quality setting) so the audience picture keeps priority; audio always has highest priority.

### Blackout and Restore
**Audience blackout** blanks only the audience screen; the preview stays. It stays blacked out through visualiser changes, preset loads, quality changes, reconnection and renderer recovery — only **Restore audience** clears it. The global blackout and the mandatory final-output protections always win, and test patterns are hidden under any blackout.

### If something goes wrong
* **Display unplugged:** output stops, the status says *Display unavailable*, and nothing is moved to your main screen. Reconnect the display, then press **Start/Resume** — the picture comes back **black** until you press **Restore audience**.
* **Audience window closed or its renderer crashed:** the app reopens it once, black; press Restore. If you closed the window yourself, press Start to open it again.
* **Closing the VDJ workspace** while output is live keeps the audience running; **Stop** ends it.
* Your chosen display, mode, fit, aspect and quality are remembered; output itself is not.

### Good to know
* A newly chosen visual appears on the audience screen about 1.5 seconds after it appears in your preview (this avoids a stall when both windows prepare a heavy visual at once).
* Looks with a lock are restricted by the engineering checks and cannot be selected; in this release that includes every Magnetic Universe look (see the technical debt register, TD-028).
* Quiet music: sustained music down to roughly −68 dBFS is treated as music; below that (about 30 dB under normal level) it counts as Silence.

### Not yet verified
Tested with a simulated second display on one monitor; physical TV/projector and macOS multi-display behaviour still need hands-on checks.
