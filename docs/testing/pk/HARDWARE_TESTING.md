# Performance Keys: hardware testing instructions (0.1.87)

Everything the software can check has been checked. What follows needs **you, your equipment and your ears**. It takes about 40 minutes. Do it in the app: **Performance Keys → Settings → Hardware acceptance** (the same list as `docs/testing/pk/wp18/HARDWARE_ACCEPTANCE.md`, now interactive).

## Before you start
1. Rebuild and restart the app (`npm run build`, then `npm start`) so the new main process is loaded; the pop-out windows and recording need it.
2. Connect what you have: UMX25, DDJ-SB, Launchpad MK2 (USB), headphones on the DDJ-SB, any DMX fixtures (leave the lighting **output unarmed**).
3. Put a microphone next to a speaker for the latency test (low volume), or a cable from the output to a line input.
4. Open Hardware acceptance and press **Run diagnostics**. Green ✔ means the app can see that thing; it does not mean the test has passed.

## How to use the page
- Open a section. Each test says **Do** (what to try) and **Expect** (what should happen), with the app's own readings beside it.
- Press **Pass** or **Fail**, add a **Note** if anything is odd, or **Skip** a test for equipment you do not have. Results are kept on this computer.
- **Test pop-out window now** checks the pop-out machinery in one click. **Copy report** / **Save report…** give a text report to send back.

## The order that finds problems fastest
1. **UMX25** (5 min): keys, wheels, slider, knobs, B1–B6, octave buttons, sustain.
2. **MIDI mapping** (3 min): learn one knob; check the MIDI monitor.
3. **Latency** (5 min): press **Measure real latency** (Settings → Audio diagnostics and latency). Note the verdict and follow its steps if it says *noticeable* or *high*. Then answer "does it feel tight?".
4. **Headphone routing** (5 min): cue (C) on one Keys strip with the DDJ-SB headphone cue on.
5. **DDJ-SB** (5 min): play decks and keys together; Smart Play follows the master deck.
6. **Launchpad** (5 min): compare the on-screen map with the real pads, bank by bank; press every kind of pad; Panic.
7. **All together** (3 min): two minutes of playing everything; unplug and re-plug the UMX25.
8. **Instrument quality, time-stretch, recording** (10 min): listen. Try the Live and Prepared engines on the same loop; comp three takes and punch in.
9. **Lights** (5 min, optional): arm the output yourself in Lighting. The app never does.
10. **Windows and monitors** (5 min): pop a panel out; with a second monitor use **⇄**, close and reopen it, then unplug the monitor and reopen: the window must return to the main screen.

## What to send back
The saved report plus any Fail notes. A Fail with "what I did, what happened, what I expected" is enough to fix.

## What the app will never do during these tests
Arm lighting output, black out, reset or clear a desk, go live, touch your music library, or change a deck.

## Still unverified after WP19 (needs you)
UMX25 feel, DDJ-SB and Launchpad behaviour, combined controllers, headphone cue, measured latency, audible quality (synth, stretch, LFO sync, comp, punch-in), real fixtures, a second monitor, macOS.
