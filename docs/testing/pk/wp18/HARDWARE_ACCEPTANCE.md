# Performance Keys – hardware acceptance checklist (WP18C)

Mark each line **Pass / Fail / Notes**. Use the rebuilt app (`npm run build`, then restart). Keep lighting output **unarmed** until the lighting section, and arm it yourself.

## 1. Behringer UMX25
- [ ] Settings → Keyboard map: every key lights as pressed; pitch and mod wheels, slider, all knobs and B1–B6 move on the diagram.
- [ ] Play 10 notes fast: none stick, none are missed; hold a chord and release: it stops cleanly.
- [ ] Velocity: soft vs hard notes sound clearly different (Instruments → Festival Synth).
- [ ] Octave/transpose buttons and sustain (if connected) behave as labelled.

## 2. DDJ-SB (DJ deck control keeps working while Keys play)
- [ ] Load a track on each deck, play, jog, crossfade while playing the keys: decks never glitch or stop.
- [ ] Headphone cue on a deck, and cue (C) on a Keys strip: you hear only what is cued.
- [ ] Smart Play follows the master deck's key; changing master changes the scale.

## 3. Launchpad MK2
- [ ] Settings → Launchpad map matches the real pad layout for each bank (note, drum, sample, session, macro).
- [ ] Pads trigger what the map says; pad lights follow state; Panic clears everything.

## 4. Combined controllers
- [ ] UMX25 + DDJ-SB + Launchpad all connected: play all three at once for 2 minutes, no dropouts, no cross-triggering.
- [ ] Unplug and re-plug the UMX25 while playing: it reconnects without restarting the app.

## 5. Headphone routing and levels
- [ ] Audio output device chosen in Settings → Keys, Keys heard in the master; cue heard in headphones only when C is on.
- [ ] Mixer: fader, mute, solo on Synth, Sampler, Drums, Transitions each do what they say; no clipping on loud chords (limiter meter).

## 6. Audible quality (listen, then note what you hear)
- [ ] Instruments: 5 presets you would use live; any clicks, zipper noise or harsh highs?
- [ ] Remix → Engine **Live**: a sample at ±3 and ±7 semitones and at 0.75× / 1.25× speed: artefacts acceptable? Compare with **Prepared**.
- [ ] Instruments → Modulation: LFO 1 → cutoff **Synced 1/8** with a deck playing: wobble locks to the beat.
- [ ] Recording → comping: record three takes, comp them, audition (crossfades clean?), try lane volume/mute, **Punch in over selection** and listen to the join.

## 7. Lighting (arm output yourself)
- [ ] Visuals → "Which lights respond": every real fixture ticked; **Set selected fixtures to white** if a PAR is dark.
- [ ] Play keys: lights follow velocity; hold option and VDJ-colour option behave as labelled; Panic/blackout is yours to press.

## 8. Latency
- [ ] Settings → Measure real latency (microphone next to a speaker, low volume): record the figure and the verdict: ______ ms round trip, ______ ms one-way estimate.
- [ ] Does playing feel tight enough? (Yes / Slightly late / Too late). If not, follow the on-screen steps and re-measure.

## 9. Windows and panels
- [ ] ↗ pops the step sequencer into its own window; edit in it; drag it to a second monitor (⇄ next monitor); close it and it docks again.
- [ ] Interface scale 80 % and 140 %: nothing cut off on your real screen.

## 10. macOS (if you will use it)
- [ ] Build and run on a Mac: MIDI device appears, audio plays, pop-out window opens.
