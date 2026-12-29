# Unified Show Control: supervised physical DMX checklist

**Status of every item below: PENDING. Not performed.** Everything built so far was
validated against simulated fixtures, the Virtual Stage and localhost loopback only.
Do these steps yourself, in order, with the lights in view and the master/power
within reach. Stop at the first surprise and hit **BLACKOUT ALL**.

## Before you start
- [ ] Fixtures powered, aimed away from people, at a safe level. No photosensitive viewers present.
- [ ] Lasers are NOT part of this test. Colour sync never drives them.
- [ ] Lighting tab: fixtures patched with the correct mode, universe and address.
- [ ] Lighting output is **DISARMED** (the Unified tab shows the DISARMED chip).
- [ ] Interface configured in Lighting settings (Art-Net node IP, sACN universe, or Enttec USB).

## A. Static output (no Unified yet)
- [ ] Arm output yourself in Lighting. Chip turns ARMED.
- [ ] Set one fixture to red in Lighting; confirm the real fixture is red.
- [ ] Repeat with green and blue; confirm channel order is correct (fix the patch if not).
- [ ] Lighting blackout kills the light; releasing it restores it.

## B. Colour sync
- [ ] VDJ Studio > Unified. Play a visual with strongly different left and right colours.
- [ ] Press the **Left/Centre/Right** preset. Check the fixtures were assigned to the sensible regions.
- [ ] Turn **Automatic colour matching** on. Left fixtures follow the left side, right follow the right.
- [ ] Intensity at 30%: lights are visibly dimmer. Max level caps the brightness.
- [ ] Gentle mode on: no sudden flashes when the visual cuts.
- [ ] Measure the lag between a visual change and the lights. Note it: ______ ms (simulated: ~400-500 ms).
- [ ] Turn sync off: the fixtures go back to what Lighting had set.

## C. Safety
- [ ] **BLACKOUT ALL**: visuals and lights go dark together. Sync stays held (does not fight it).
- [ ] **Restore**: both come back.
- [ ] Lighting blackout (from Lighting) also darkens the visuals.
- [ ] Leave VDJ Studio while blacked out by the engine not running: lights are NOT blacked out.
- [ ] Disarm while sync is on: output stops; re-arming needs a deliberate action from you.
- [ ] Restart the app: output starts DISARMED and sync starts OFF.
- [ ] Unplug the Art-Net node / network cable mid-show: app stays up and recovers when it returns.

## D. Combined scenes
- [ ] Capture a combined scene, change things, recall it: visual + lighting return.
- [ ] Prepare then Take transitions behave as expected.

## E. Sign-off
Tester: ________  Date: ________  Interface/firmware: ________
Defects found: ________________________________________________
