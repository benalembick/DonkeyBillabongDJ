# Safety and output assessment

Read-only assessment. No safety logic was changed. Nothing was armed or emitted.

## Output path

Layers → `DmxEngine.compute` (merge, grand master, blackout) → flash guard → laser gate → Art-Net / sACN (main
process) or USB.

| Control | Behaviour |
|---|---|
| Arming | New setups start disarmed; setups older than the L1 phase keep transmitting at start. `armAtStart` option |
| Blackout | All channels zero; layers kept; also revokes laser authorisations |
| Reset All | Clears every automated and manual source; never arms, never clears blackout |
| Max output, UV max | Cap the grand master and UV |
| No rapid flashing | Blocks strobe, slows effects, guards final output; on by default for new setups; not certified protection |
| Moving heads | Need calibration and an armed output; enable has a confirm; automation never arms |
| Manual overrides | Held until released; automation does not overwrite |
| Desk Full On | Intensity channels only; excludes lasers, unknown, position and effect channels |
| Exit / disconnect | Blackout (default) or hold last look; laser channels are darkened even when holding |
| Preview / rehearsal | Computed only, not transmitted |
| Academy | Lessons are text with a manual tick; they drive no fixtures |
| Art-Net and sACN | No acknowledgement; "Sending" is not proof of anything physical |

## Concerns

### S1. Laser gate is in operator-managed mode
`createApp.ts` builds `LaserOutputPolicy({ emissionSupported: true, operatorManaged: true })`. Per the owner
decision of 2026-12-20 recorded in `laser/policy.ts`, physical safety is provided outside the software: once output
is armed and the universe has an output, the gate passes whatever the layers have written to a patched laser, with no
verification record, authorisation or interlock check.

| Source | Can it drive a patched laser once armed? |
|---|---|
| Laser Studio (test, effects, shows, Perform) | Yes |
| DMX Desk faders | Yes (Full On skips lasers) |
| Sound-to-light and its channel links | Only with "Allow lasers" switched on |
| Incoming Art-Net | Yes, when external input is enabled |
| Performance controls, scenes, effects, Launchpad lighting pads | No: the fixture registry excludes lasers |
| VDJ colour sync, Unified hardware test | No: lasers are skipped |

Desk, input and exclusion behaviour are covered by `tests/laser-live.test.ts`. (An earlier version of this page said
scenes and shows could drive lasers; that was wrong.)

The redesign keeps this as it is. The consequence for the UI: it must not show "interlock confirmed", "authorised",
safety zones or anything similar. It should say plainly that the software does not sense or enforce physical laser
safety. The LUX prompt's wording about an independently validated safety architecture does not describe anything the
software itself does.

### S2. Incorrect safety text (fixed on `lux/redesign`)
The "Allow lasers" confirmation, the Laser Studio hardware panel and the Laser help articles said laser channels were
held dark or that the build could not emit. In operator-managed mode that is false. Under D-02 the wording now follows
the gate's mode; no output logic changed. The fix is **not in `main` or the installed/running app** until it is merged
or cherry-picked.

### S3. Arm control placement
The mockups put "Output Armed" in the header of every workspace. Keep disarm one click; make arming an explicit,
labelled action, never triggered by navigation or quick-start.

### S4. Status that implies verification
Fixture "online/active", "node responding", "100% OK", "safety checked": replace with patched, sending, connected
(only where the interface confirmed), unknown.

### S5. Ownership display is incomplete
Colour sync and unified automation are not named in the ownership summary (see integration map).

### S6. Pixel Studio and Academy mockups show armed output controls
Neither drives DMX. Adding output controls there would imply a path that does not exist.

## Verification strategy

Automated: existing blackout, override, L5 safety, flashing, laser policy and isolation suites, plus new UI tests
that every workspace renders the shared state chips and that navigation never calls `arm`. Manual: simulated output
only. Physical DMX acceptance needs your approval per session. Physical laser testing is outside this programme.
