# Unified Show Control: user guide

Unified links your **VDJ visuals** to your **physical DMX lights** and the **Virtual Stage** without a second lighting engine.
Output to real fixtures only happens when **you** arm it in the Lighting tab. Unified never arms, and **blackout always wins**.

**Where:** VDJ Studio > **Unified** tab. Timeline: VDJ Studio > **Show Designer**. 3D result: Lighting > **Virtual Stage**.

> Honest status: everything here is tested in software (simulated lights, simulated audience display). **No physical DMX gear, real lighting network or macOS machine has been tested.** The hardware register (topic 17) starts with every item NOT RUN.

## Quick start
1. Patch your lights in Lighting (output stays DISARMED).
2. Unified > **Screen regions**: pick a preset (e.g. Left / Centre / Right), then tick the fixtures or groups each region drives.
3. Turn on **Automatic colour matching** (topic 3).
4. Open the Virtual Stage to see the result (topic 8).

## 1. The persistent show
The VDJ Program (the picture) keeps running while you visit other tabs **as long as something needs it**: colour matching is on, a Virtual Stage screen is showing it, or you tick **Keep running when I leave** in the VDJ transport row. It is the same engine, not a copy. When nothing needs it and you are not on VDJ (and the audience output is off) it stops and frees its resources. The Unified status shows what is keeping it alive.
Closing the window or restarting the app stops it; a restart never arms output or releases blackout.

## 2. Navigating while it runs
You can go to Lighting, Library, Decks or the Virtual Stage while the show runs. Lights keep following the picture. Returning to VDJ re-attaches the same picture; nothing restarts. If you press **Start Program in background** on a Virtual Stage screen, the picture starts without opening VDJ.

![VDJ running, then the Virtual Stage](img/usc/iha1-05-virtual-stage.png)

## 3. Automatic colour sync and response profiles
Pick Follow, Palette, Complement, Analogous or Triad. Choose a **response profile**: **Ambient** (slow, calm), **Balanced**, **Responsive** (quick) or **Custom** (set automatically when you move a slider by hand). **Minimum change** and **Hold** only ever slow the lights. The flash budget (about 3 reversals per second, tighter if the picture is strobing) and the gentle floor always apply on top of any profile.

## 4. Lighting → visual
Enable **Lighting → visual** so chosen layers follow the lights' colour and level (the picture only dims from its own level). Only one direction runs at a time. Touching a layer yourself releases it from the link.

## 5. Screen regions → fixtures
Regions are rectangles of the picture; each drives chosen fixtures or groups. Drag to move, drag a corner to resize. Use the **region test** to light one region at a time.

## 6. Latency and timing
The timing readout shows **measured** values (sample age, interval, processing) and an **estimated** total. The estimate is not a measurement of your lights. Enter per-protocol output latency (0–250 ms) to compensate; software-estimated values are labelled simulated and cannot be validated (topic 15).

## 7. Colour response and flash safety
The flash guard only slows lights. It does not make content photosensitivity-safe and is not a compliance certification.

## 8. The Virtual Stage
Use **Show Program on Virtual Stage screens** or tick *Show the VDJ Program output* on a screen object. Multiple screens share one texture feed, so more screens do not add more rendering. If frames stop, the screen is shown as stale rather than frozen silently.

## 9. The timeline (Show Designer)
Tracks for Combined, Lighting, Palette, Intensity and Movement. Drag clips, drag ends to trim, **Split**, **Duplicate** (Ctrl+D), **copy/paste** (Ctrl+C / Ctrl+V), **undo/redo** (Ctrl+Z / Ctrl+Y; a whole drag is one step), **lock** a track and reorder with ▲▼. Preview rehearses without touching armed output; Live runs the frozen show. Edits are blocked while it runs.

![Editing in the Show Designer](img/usc/iha5-02-editing.png)

## 10. Event Sets
Unified > **Event Set stages**: choose **off**, **prepare** (default: stages the combined scene in Next) or **take** (fires it). Assign a combined scene per stage under each event. Take is refused during blackout or manual override and falls back to prepare. Skipping, extending, pausing or finishing a stage never arms output and never re-fires a scene.

![An Event Set stage change](img/usc/iha6-01-stage2.png)

## 11. Portable packages
Show Designer > **Export with media…** writes a `.dbdjshowpack` (a zip) holding the show, picture scenes with media, combined scenes, palettes, region maps, lighting scenes, effect presets and your musical rules, with checksums. **Import with media…** adds everything as NEW items; nothing is overwritten and media already in your library is reused. Lighting scene and effect references inside combined scenes and timeline clips are re-pointed to the imported copies.

## 12. The import review
After an import, the **Import summary** lists what was imported, remapped and resolved, anything unresolved (cleared, never guessed), conflicts, and actions needed. **Rules arrive disabled**; review and enable them yourself. Fixtures the new rig lacks are listed so you can re-assign them. Arming, sync and automation are never imported.

## 13. Physical DMX test wizard
Unified > **Physical DMX test wizard**: nine stages from inventory to sign-off. You run each stage deliberately with a person at the lights. It never arms output, never starts during blackout, and leaves restoring to you.

## 14. Fixture identification and diagnostics
**Diagnostics** flags overlapping addresses, missing outputs and unsupported channels. **Identify** lights one fixture a fixed amber at low level for 15 seconds, then stops itself. It refuses lasers, fixtures in use, non-colour fixtures and blackout, and never arms.

## 15. Latency calibration
Methods: software (simulated; cannot be validated), manual, observed, external. Imported records need review before they can be applied. Applied values are bounded 0–250 ms. The calibration pattern shows a new colour every 3 seconds.

## 16. Launchpad MK2 diagnostics
Enter diagnostics from the Launchpad tab. While in diagnostics, pressing pads runs **no** show actions; leaving restores the previous profile. Use it to check pad mapping and LED colours before a show.

## 17. The hardware acceptance register
Unified > **Hardware acceptance register** is seeded from `docs/testing/usc/HARDWARE_VALIDATION_CHECKLIST.md`. Statuses: NOT RUN, SIMULATED PASS/FAIL, PHYSICAL PASS/FAIL, BLOCKED, NOT APPLICABLE, RETEST REQUIRED. A physical status can only be recorded by an operator with their name. Export as JSON, CSV or a report; IP addresses are masked.

## 18. Blackout and restore
**BLACKOUT ALL** darkens visuals and lights and always wins, including over timelines, stage changes and rules. **Restore** brings back only what the link blacked out and never arms anything.

## 19. Failure recovery
- Picture stops (VDJ crashed or closed with nothing retaining it): lights release after about 2.5 s to their Lighting-tab state.
- Sending fails three times: sync stops and releases.
- Beat clock lost: musical rules go idle.
- Start-up is always DISARMED with sync, rules, automation and lighting→visual OFF.

## Musical rules and Intelligent automation
Rules fire scenes on counted bars/phrases or detected section changes and start OFF. Intelligent automation ranks scenes against energy and section: **Suggest**, **Assisted** or **Automatic**, never faster than once per beat, with a **Hold** button.

## Launchpad Unified Show profile
Take/prepare, palettes, intensity, presets, direction, automation, hold and blackout pads (two banks).

## Colour trace and colour tests (when a light shows the wrong colour)
Unified > **Colour trace & colour tests** (never arms output; blackout always wins).
1. **Test source** replaces the picture with exact colours (Left red / Centre green / Right blue, or a whole-picture primary or secondary). There is no visualiser content or text to contaminate it. Region mapping, smoothing and the fixture writes are the normal pipeline. Colour matching is switched on while it runs and put back when you press Stop.
2. **Direct fixture test** lights ONE fixture with a steady exact colour (red, green, blue, cyan, magenta, yellow, white, black) straight to the lighting layer, bypassing the picture entirely. It stops after 60 s. It refuses lasers, fixtures under sound-to-light, and blackout.
3. **Pipeline trace** shows, for a chosen fixture, the colour sampled from its region, after saturation/intensity, after smoothing and as requested of the lights, then a table of that fixture's final DMX value on every channel (after merge, master and blackout) with the layers holding each channel (* = claims it).
How to read it: if the direct test looks wrong but the DMX table is right, the fixture, its profile, mode or address is wrong. If the direct test is right but colour matching is wrong, turn on **Accurate colour following** (follows the picture faithfully: no saturation boost or palette, each colour channel fades on its own so a channel whose target is 0 never rises). The creative modes (Complement, Analogous, Triad, Palette, Vibrant) are unchanged.
Software command accuracy, the colour you observe and a calibrated measurement are three different things; a photograph is only an observation.
