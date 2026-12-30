# Performance Keys: user guide

**Status (0.1.87):** every feature below is built and covered by software tests, and most have been driven in the real app, but **none has been accepted on your hardware or by ear yet**. Use **Settings → Hardware acceptance** to do that (see `docs/testing/pk/HARDWARE_TESTING.md`).

## Quick start (five minutes)
1. **Connect and open.** Plug the UMX25 in by USB, open **Performance Keys**. The device chip at the top right shows it. No keyboard? Click the on-screen keyboard at the bottom. Nothing sounds, records or changes lights until you press a key.
2. **Make a sound.** Press a key. Pick a different sound in **Instruments** (list on the left), or the **Instrument** panel on Live. Volume is the **Keys master** fader on the right.
3. **Keep it in key.** Start a track on a deck, leave **Key source** on *Follow Master*, open **Smart Play**: choose Easy Play or Scale Lock. The keys marked on the keyboard are the notes that fit.
4. **Add rhythm.** **Rhythm**: start the drum machine or an arpeggio; they follow the deck's tempo.
5. **Save it.** **Sessions** → *Save current setup*. Recall it with one press, on the next beat or bar. **Beginner Easy Play** is a ready-made starting point.
6. **Something wrong?** Press **Panic** (red, top right): it lets go of every note and restores the macros. Then open **Settings → Hardware acceptance** and press **Run diagnostics**.

The **Quick start** strip at the top of Live shows the same steps with live ticks. Hide it with *Got it, hide*; bring it back in Settings → Workspace.

## The ten workspaces
**Live** (play now) · **Smart Play** (key, chords, play modes) · **Instruments** (sound, modulation, tempo-synced LFOs) · **Rhythm** (drums, patterns, arpeggio) · **Remix** (sampler, pitch and time-stretch) · **Recording** (MIDI takes, audio, comping, punch-in) · **Visuals** (lights, VDJ, Virtual Stage) · **Sessions** · **Packs** · **Settings** (devices, maps, profiles, diagnostics, Hardware acceptance).

Any panel can open in its own window (**↗**), float inside the window (**⧉**) or dock (**⤓**); **⇄** sends a window to the next monitor. Interface scale is in Settings → Workspace (80–140 %).

## Playing
* **Smart Play** makes every key fit the track (Easy Play, Scale Lock, One-Finger Chords…). Set what to follow (a deck, the master, or your own key).
* **Beat engine** plays arpeggios, patterns or a backing style in time with the track. Drums have their own on/off.
* **Sampler**: drum kits, Pitch Play (one sample across the keys) and the Slicer. Capture a sample from a deck, including individual or combined **stems** (needs the stems to be prepared first).
* **Keyboard profiles** split the keyboard (for example bass low, lead high, DJ effects on a few keys).
* **Macros**: one slider (or the mod wheel) moves several things together and puts them back when you let go.

## Remix (WP10)
Choose "Independent pitch and tempo" on a sample set to change pitch without changing speed (and the other way round), optionally following the deck's tempo. Variants are prepared in the background; a key whose variant isn't ready yet plays the plain version for that note. "Keep voice natural" preserves vocal character for a single voice. Slicing can turn a loop into a kit.

## Multisample (WP14)
In a sound set you made, add **layers**: each has its own sample, root note, key range and velocity range (soft and hard hits can be different samples).

## Recording (WP11)
* **Performance recording** keeps the MIDI of what you played.
* **Record audio with a take** records one or several sources (full Keys output, dry instrument, effects, sampler, drums…), each as its own WAV, all lined up with the take. The normal DJ master recording already includes the Keys.
* **Open in Production Studio** (per take): a new project or after what's there, with editable MIDI, the audio tracks lined up, and markers.
* In Production Studio, **Publish to Performance Keys** sends a clip as a chord progression, melody, drum pattern, arpeggio, accompaniment or audio loop.

## Sessions (WP13)
A **session** brings back a whole setup in one press: playing mode, beat engine, instrument, sound set, keyboard profile, macros, mix and visual mappings. Recall it now, on the next beat or on the next bar. Recalling lets go of held notes and running patterns first. Built-in examples: Festival Keys, Vocal Remix, Disco Keys, Ambient Breakdown, Drum Performance, Beginner Easy Play. If something a session needs is missing it tells you and leaves that part alone.

## Pictures and lights (WP12)
* **Show control** (off until you switch it on) and **mappings**: choose an event (velocity, pitch, mod wheel, drum hit, chord change…), what it drives, a value range, a curve, smoothing, how it settles after you stop, and (for hits) whether to wait for the beat or bar. Lighting outputs can never be armed, blacked out or cleared from here.
* **Virtual Stage**: open the stage window to watch the rig react while you play. It's a preview only.
* **Show Designer** can place Keys clips on the timeline (session, pattern, macro, instrument). Rehearsing a show never touches the keys.

## Sharing and packs (WP12, WP14)
* **Share and import**: tick what you made, and save a package (with everything each item needs, once). Open one to see what is new, already there or in conflict before anything changes.
* **Performance Packs**: install from a package that was saved "as a pack". You'll see the author, licence and source, and must accept the licence. Switch a pack off and on, update it, or remove it. Anything you changed is kept. Packs are stored in your own data, not in the app.
* The author and licence are what the pack's maker wrote. **They are not verified.**

## Launchpad (WP13)
Choose the **Performance Keys** profile for a Launchpad MK2: seven pages (Smart Chords, Scale Performance, Drum Pads, Samples, Arp & Patterns, Instruments & Sessions, Macros). The bottom-left pad and the last side button are **Panic**.

## If something is wrong
**Panic** (on the screen, the keyboard profile and every Launchpad page) lets go of every note and restores every macro. Recording shows its state and refuses to start with a clear reason if an audio source isn't available.
