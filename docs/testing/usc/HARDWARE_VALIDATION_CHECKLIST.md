# Unified Show Control: supervised physical DMX checklist

**Status of every item below: PENDING. Not performed.** Everything built was validated against simulated fixtures,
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

## I. Sign-off
Tester: ________  Date: ________  Interface/firmware: ________
Defects found: ________________________________________________
