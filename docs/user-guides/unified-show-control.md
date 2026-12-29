# Unified Show Control: user guide

Unified links your **VDJ visuals** to your **physical DMX lights** (and the Virtual Stage) without a second lighting engine.
Output to real fixtures only happens when **you** arm it in the Lighting tab. Unified never arms, and **blackout always wins**.

**Where:** VDJ Studio > **Unified** tab. Timeline: VDJ Studio > **Show Designer**. 3D result: Lighting > **Virtual Stage**.

## Quick start
1. Patch your lights in Lighting (output stays DISARMED).
2. Unified > **Screen regions**: pick a preset (e.g. Left / Centre / Right). Drag a region to move it, drag its corner to resize it, tick the fixtures or groups it drives.
3. Turn on **Automatic colour matching**. Pick Follow, Palette, Complement, Analogous or Triad; tune response, attack/release, intensity, saturation, min/max. **Gentle** limits fast changes. A flash budget (max ~3 light reversals per second, tightening further if the picture is strobing) only ever *slows* the lights.
4. **Combined preview** shows the lights as the Virtual Stage sees them.

## Combined scenes
**Capture** saves the visual scene, lighting scene, region map, sync settings, an optional movement preset, an energy level (0-1) and tags. **Take** recalls it now; **Prepare** stages it; **Take prepared** fires it. A coordinated take launches the lights slightly *before* the picture by your entered output latency (max 250 ms) so both land together.

## Safety
**BLACKOUT ALL** darkens visuals and lights; **Restore** brings back only what the link blacked out. If the picture stops (VDJ closed) the lights release after about 2.5 s. If sending fails three times, sync stops and releases. Start-up is always: DISARMED, sync / rules / automation / lighting→visual OFF.

## Direction: lighting ↔ visual
Enable **Lighting → visual** to have chosen layers follow the lights' colour and level (the picture only dims from its own level). Only one direction runs at a time. Touching a layer yourself releases it from the link. **Use palette for both** pushes one shared palette to the picture and the lights.

## Musical rules and Intelligent automation
- **Musical rules** fire scenes on counted bars/phrases (you set beats per bar 2-12 and bars per phrase 1-16; these are *counted*, not detected) or on detected section changes. Rules start OFF.
- **Intelligent automation** ranks your scenes against the music's energy, trend and section. **Suggest** explains only; **Assisted** asks you; **Automatic** acts at the bar/phrase/section boundary. It never acts faster than once per beat (min 250 ms, at most 6 per 10 s), avoids repeats, pauses after your manual action, and has a **Hold** button.

## Setup wizard & physical readiness
Unified > **Setup wizard & readiness** checks patch, address overlaps, outputs, colour order, region mapping, flash guard, max output, latency and blackout. **Test pattern** shows red/green/blue/white slowly; the **region test** lights one region at a time. Both never arm output (they reach real fixtures only if you have armed it) and never run during blackout. The **Latency report** shows where delay comes from and lets you enter per-protocol output latency (0-250 ms) for compensation. Then follow `docs/testing/usc/HARDWARE_VALIDATION_CHECKLIST.md`.

## Show Designer
Add **Combined / Lighting / Palette / Intensity / Movement** tracks beside your visual scenes. Drag clips; drag a clip's ends to trim; choose a **Snap** (off, beat, bar); **Split** a clip; give each clip its own transition. Preview rehearses without touching armed output. Live runs the frozen show; a seek chases the last combined scene.

## Virtual Stage screens
In Unified > Combined preview press **Show Program on Virtual Stage screens** (or tick *Show the VDJ Program output* on any screen object in the Virtual Stage inspector; fit, aspect, crop and brightness are adjustable). The picture is rendered only while VDJ Studio is open; the inspector tells you when it has paused.

## Launchpad MK2
Select the **Unified Show Control** profile (two banks) for take/prepare, palettes, intensity, presets, direction, automation, hold and blackout pads.

## Portable show packages
Show Designer > **Export with media…** writes a `.dbdjshowpack` (a zip) holding the show, picture scenes **with their media files**, combined scenes, palettes, region maps, lighting scenes and effect presets, plus a checksum for everything. **Import with media…** adds everything as NEW items (nothing is overwritten); media already in your library is reused; rules, automation, sync and arming are never imported. Fixtures the new rig lacks are listed so you can re-assign them.
