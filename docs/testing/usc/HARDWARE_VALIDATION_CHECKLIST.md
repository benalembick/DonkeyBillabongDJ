# Unified Show Control: supervised physical DMX checklist

**Status of every item below: PENDING. Not performed.** (Also tracked in the app: VDJ Studio > Unified > Hardware acceptance register, seeded from this file. Software never records a physical pass.) Everything built was validated against simulated fixtures,
the Virtual Stage and localhost loopback only (see `docs/UNIFIED_SHOW_CONTROL_PROGRESS.md`). Do these steps yourself,
in order, with the lights in view and the master/power within reach. Stop at the first surprise and press **BLACKOUT ALL**.

Nothing in the app arms output for you, and nothing here should be done unattended.

## Before you start
- [ ] Fixtures powered, aimed away from people, at a safe level. No photosensitive viewers present.
- [ ] Lasers are NOT part of this test. Unified never drives them.
- [ ] Lighting tab: fixtures patched with the correct mode, universe and address.
- [ ] Lighting output is **DISARMED** (the Unified tab shows the DISARMED chip).
- [ ] Interface configured in Lighting settings (Art-Net node IP, sACN universe, or Enttec USB).
- [ ] Unified > **Setup wizard & readiness** shows no red "problem" lines. Fix each one it names.

## A. Static output and fixture mapping (wizard)
- [ ] Arm output yourself in Lighting. Chip turns ARMED.
- [ ] Wizard step "colour order": press **Test pattern** (red, green, blue, white, one after another, slow). Each real fixture shows the right colour. If not, fix the patch/mode and repeat.
- [ ] Wizard "region test": the region test pattern lights ONE region's fixtures at a time. Confirm the physical fixtures lit match the region's name/position (left is left).
- [ ] Test pattern never starts during a blackout, and stops by itself.
- [ ] Lighting blackout kills the light; releasing it restores it.
- [ ] Readiness check "flash guard" and "max output" read as you expect for this venue.

## B. Colour sync (visual → lighting)
- [ ] VDJ Studio > Unified. Play a visual with strongly different left and right colours.
- [ ] Use a **Left/Centre/Right** preset; confirm the fixtures were assigned to the sensible regions.
- [ ] Turn **Automatic colour matching** on. Left fixtures follow the left side, right follow the right.
- [ ] Intensity at 30%: visibly dimmer. Max level caps the brightness.
- [ ] Gentle mode on: no sudden flashes when the visual cuts. Cut the visual rapidly: the flash budget slows the lights, never speeds them.
- [ ] Switch the visual output off (stale feed): lights release to their Lighting state after ~2.5 s and resume when the picture returns.

## C. Latency measurement and bounded compensation (§F in the app: "Latency")
- [ ] Unified > Setup wizard > **Latency report** lists sample + smoothing + engine + output ms and the lead (cap 250 ms).
- [ ] Film the screen and the lights together (phone, 60 fps+). Count frames between the visual change and the light change: ______ ms.
- [ ] Enter that figure (minus the app's own sampling) as the output latency for your protocol (0-250 ms).
- [ ] Take a combined scene (coordinated TAKE): the lights and picture now change together within about one frame. Record residual error: ______ ms.
- [ ] Simulated reference: with 90 ms entered, lighting launches 90-100 ms before the picture (measured live in the isolated app).

## D. Safety (always check)
- [ ] **BLACKOUT ALL**: visuals and lights go dark together. Sync holds (does not fight it).
- [ ] **Restore**: only what the link blacked out comes back; a lighting blackout YOU set stays.
- [ ] Lighting blackout (from Lighting) also darkens the visuals.
- [ ] Leave VDJ Studio while blacked out: lights are NOT blacked out by closing the engine.
- [ ] Disarm while sync is on: output stops; re-arming needs a deliberate action from you.
- [ ] Restart the app: output starts DISARMED; sync, rules, automation and lighting→visual all start OFF.
- [ ] Unplug the Art-Net node / network cable mid-show: app stays up; after 3 failed sends sync stops and releases; recovers when you re-enable.

## E. Combined scenes, rules and automation
- [ ] Capture a combined scene, change things, recall it: visual + lighting (+ movement preset) return.
- [ ] Prepare then Take behave as expected. Coordinated take lands together (see C).
- [ ] Musical rules: add a "every 4 bars" rule, turn **Musical rules active** on with music playing: scenes fire on the bar, never faster than once per beat (min 250 ms, max 6 per 10 s).
- [ ] Intelligent automation: **Suggest** only explains; **Assisted** waits for your OK; **Automatic** acts on the chosen boundary. A manual action pauses it for the configured seconds. **Hold** stops it.
- [ ] Automation never arms output and never overrides a blackout.

## F. Lighting → visual and Virtual Stage
- [ ] Direction: enable "Lighting → visual". Choose layers. The picture follows the lights' colour/dimmer; sync (visual → lighting) switches itself off (one direction at a time).
- [ ] Touch a layer yourself: its link releases (manual override), and relink works.
- [ ] Lighting > Virtual Stage > a screen set to **Show the VDJ Program output**: with VDJ Studio open the real picture appears on the stage screen; with it closed the inspector says the picture has paused.

## G. Launchpad MK2 "Unified Show Control" profile (if you own one)
- [ ] Select the profile (two banks). Take/Prepare/Take-prepared/Clear pads, palette, level, preset, direction, automation, hold, rules, blackout pads respond.
- [ ] Blackout pad wins over everything. The `armed` pad is an indicator only: it cannot arm.

## H. Portable show packages
- [ ] Show Designer > **Export with media…**: choose a path; file `.dbdjshowpack` is created.
- [ ] On a second computer/profile with none of the media: **Import with media…**. Pictures return; scenes/palettes/maps appear as NEW items; rules/automation/sync are OFF; output DISARMED.
- [ ] Fixtures missing on the new rig are listed in the import message.
- [ ] The **Import summary** (Show Designer) lists what was re-pointed automatically and what needs your review. Imported combined scenes launch their imported lighting scene without re-picking it; imported musical rules arrive OFF.

## J. Fixture identification and diagnostics (Unified > Physical DMX test wizard, stage 2 and 5)
- [ ] Output armed by you. For each fixture press **Identify**: exactly that one fixture lights a static, low-intensity amber; the others do not change.
- [ ] Answer **This one lit** / **Another lit** / **Nothing lit** truthfully. A wrong or missing fixture is fixed in the patch, then re-identified.
- [ ] **Stop** releases the fixture immediately; it also stops by itself after about 15 s.
- [ ] Identify refuses while blacked out, and does not light a fixture another source owns.
- [ ] The diagnostics table lists the same universe/address you set on the fixture's own display. It says "physical: unconfirmed": DMX gives no feedback, so only your eyes confirm.

## K. Visual synchronisation and latency calibration (wizard stage 6)
- [ ] Whole-screen colour: a slow solid colour on the visual makes all mapped fixtures match it smoothly (no flashing).
- [ ] Left and right regions: left fixtures follow the left half, right follow the right.
- [ ] Response profile **Ambient**, **Balanced**, **Responsive**: each visibly differs in speed; none flashes. Hold and "ignore small changes" behave as labelled.
- [ ] Calibration pattern (slow colour steps): compare the audience display, the Virtual Stage and the real fixtures. Record display ms: ______ transport ms: ______ fixture response ms: ______ (method: observed / manual / external).
- [ ] Save the calibration record, validate it with your name, apply it (0-250 ms). A coordinated TAKE now lands within about one frame.
- [ ] An imported calibration file is NOT applied until you validate it.

## L. Launchpad MK2 diagnostics (if you own one)
- [ ] Launchpad > Hardware Diagnostics: every pad, top and side button lights its square in the grid when pressed.
- [ ] LED tests (grid, colours, brightness) look right on the unit, none flashes rapidly, and leaving diagnostics restores your profile and its LEDs.
- [ ] While in diagnostics, pressing Unified pads runs NO show action (no scene takes, no blackout).
- [ ] Unified Show profile: scene take/prepare, palette, level, hold/resume, banks, blackout and pad feedback behave as in section G.
- [ ] Unplug and replug the Launchpad: it reconnects, shows its profile again, and nothing re-arms.

## M. Persistent Program and workspace navigation
- [ ] Start a visual and colour sync. Leave VDJ Studio for Lighting, the Library and the decks: the fixtures keep following the picture.
- [ ] Lighting > Virtual Stage with a Program screen: the real running visual appears, not a frozen frame; the inspector says "live".
- [ ] Return to VDJ Studio: the visual has not restarted (same animation/video position).
- [ ] Untick "Keep running when I leave", turn colour sync off, leave VDJ Studio: the engine stops (no background CPU).
- [ ] Blackout while on another workspace: the lights and picture go dark, and navigating does not undo it.

## N. Event Sets
- [ ] A stage with a combined scene attached: starting the stage prepares it (default) or takes it only if you chose automatic.
- [ ] Extending, skipping, pausing and resuming a stage keep the show and event clocks consistent.
- [ ] Blackout during an automatic stage change wins; nothing re-arms or un-blackouts by itself.

## O. Regional RGB colour accuracy (Unified > Colour trace & colour tests)
Four fixtures, Left / Centre / Right map (one Left, two Centre, one Right). Distinguish three things for every line: the **software command** (the Pipeline trace and DMX table), the **observed physical colour** (what you see) and a **calibrated measurement** (a meter or calibrated camera; photographs alone are not a measurement).

> **Recorded observation, 2026-12-29 (operator photographs, not a measurement): FAIL / unresolved.** Colour matching on, Performance profile, intensity 1.00, saturation 1.00, hold 0 ms, Gentle on. Source Left red / Centre green / Right blue with animated visualiser content above and below. Left fixture looked pink/magenta, both Centre fixtures cyan/turquoise, Right blue. Software command accuracy for pure primaries is exact in steady state (see the colour accuracy tests); the cause of the physical tint is not yet established. Hypotheses to test: a fixture colour-channel or profile mismatch (white/UV/extra channels), another layer writing the same fixture, or the creative smoothing passing through in-between colours.

- [ ] Open the Pipeline trace for a Left fixture, start the test source "Left red · Centre green · Right blue": sampled, processed, smoothed and requested are all exactly #ff0000 / #00ff00 / #0000ff, and the DMX table shows red 255, green 0, blue 0 (and no white/amber/UV value) for the Left fixture.
- [ ] Direct fixture test (bypasses colour extraction) on **each of the four fixtures**: Red, Green, Blue, Cyan, Magenta, Yellow, White, Black. Note what you see for each; Red must show no green or blue tint, Green no red or blue tint, Blue no red or green tint.
- [ ] If the direct test is wrong but the DMX table is right: the fixture or its profile / mode / address is wrong (check the DMX channel order and mode on the fixture's display), not the colour pipeline.
- [ ] If the direct test is right but the colour-sync result is wrong: switch on **Accurate colour following** and repeat; note whether the tint goes away.
- [ ] Transitions: blue → red and blue → green on the test source. No retained blue (creative mode may show in-between colours; accurate mode must not).
- [ ] Zero-valued channels stay zero in the DMX table for pure red, green and blue; white / amber / UV channels stay 0.
- [ ] Master dimmer, shutter and strobe channels read as expected in the DMX table (full, open, no strobe).
- [ ] Blackout clears every colour channel in the DMX table (all final values 0).
- [ ] Left / Centre / Right mapping: both Centre fixtures show the same colour; Left and Right respond independently.
- [ ] Repeat with the real Program picture (no test source), full-frame colours with no visualiser behind the test image.
- [ ] Record fixture-specific calibration (if the fixture's red is genuinely orange, that is the fixture, not a fault).

## Z. Sign-off
- [ ] Acceptance register exported (JSON and report) and attached with the sign-off below.
Tester: ________  Date: ________  Interface/firmware: ________
Defects found: ________________________________________________
