# Launchpad MK2 — Manual Hardware Acceptance Checklist (Phase 1)

Automated tests use a simulated MK2 (`tests/helpers/fakeMidi.ts`); this checklist is the physical verification.
Record results (✓ / ✗ + notes) and the firmware shown in Settings.

**Setup:** Launchpad MK2 and DDJ-SB connected, two analysed tracks loaded on decks A and B, a few Sampler slots
loaded (one one-shot, one gate, one loop), Settings → MIDI & Controllers — Launchpad open.

**Development-machine status (2026-12-06):** a real Launchpad MK2 was connected to the build machine. The app
recognised it, received its identity reply (firmware 171), selected Session layout and sent LED frames to it.
Nobody was there to look at the LEDs or press the buttons, so every item below is still **outstanding** — the app
saw the device, but its LEDs and buttons were not checked by a person.

## A. Discovery and identity
- [ ] A1 Plugging the MK2 in while the app runs: status shows *Connected · Active · Identity confirmed* within ~2 s, firmware shown.
- [ ] A2 The pads light for DJ Performance (dim deck colours on hot cue and loop rows; rows 5–8 dark; User 1 lit blue).
- [ ] A3 MIDI round trip (Diagnostics) gives a plausible value (typically a few ms). Value: ____
- [ ] A4 Starting the app with the MK2 already connected gives the same result.

## B. Buttons and coordinates (Hardware Diagnostics)
- [ ] B1 Every one of the 80 buttons registers press and release; coverage reaches 80/80.
- [ ] B2 Monitor coordinates match the physical position (top-left pad = "row 1, col 1", raw `90 51 7F`).
- [ ] B3 Top row reads Up, Down, Left, Right, Session, User 1, User 2, Mixer (raw `B0 68…6F`).
- [ ] B4 Each press steps a pad red → green → blue → white; the virtual pad matches.
- [ ] B5 Side 1–4 tests: full-grid colours, RGB cycle, flashing, pulsing all visible on the hardware.
- [ ] B6 Side 8 clears all LEDs.
- [ ] B7 No deck, sample or recording starts during any of this.
- [ ] B8 Holding a top button for 1 s leaves diagnostics and the previous profile returns.

## C. DJ Performance
- [ ] C1 Empty hot cue pad sets a cue at the playhead; the pad lights in the cue colour; the DDJ-SB pad and screen pad light too.
- [ ] C2 Set cue on a playing deck jumps; on a paused deck hold = preview, release = back.
- [ ] C3 Mixer + pad deletes the cue; the Launchpad, DDJ-SB and screen all clear it. A quick Mixer tap opens the profile selector instead.
- [ ] C4 Setting/deleting a cue with the mouse and on the DDJ-SB updates the Launchpad within a frame.
- [ ] C5 Each loop length (⅛ … 16) starts a loop of that length; the active length is green; pressing it again exits.
- [ ] C6 Side buttons: play/pause, cue, sync, loop exit for A (1–4) and B (5–8); LEDs follow changes made on the DDJ-SB.
- [ ] C7 (Phase 2A) Rows 5–6 jump ±1/4/8/16 beats on the beat (listen with a synced deck); rows 7–8 hold effects on, Mixer + pad latches, last pad turns all off. See section G.
- [ ] C8 ▼ selects bank 2 (decks C/D): dark in 2 DECK mode; working in 4 DECK mode.
- [ ] C9 Rapid finger-drumming on hot cues: every press registers once, nothing sticks.

## D. Sampler Performance
- [ ] D1 User 2 switches profile with no interruption to playing decks.
- [ ] D2 Pads trigger the matching slot (A1 top-left … D16 bottom-right); gate plays only while held; loop toggles.
- [ ] D3 LEDs: empty faint, loaded in row colour, playing green, looping pulsing green, muted dim red.
- [ ] D4 Mixer + pad stops a slot; side 8 stops all.

## E. Profiles, settings and editor
- [ ] E1 Left/Right, Session selector and User 1/2 switch profiles; stale LEDs are cleared on every switch.
- [ ] E2 Lock: hardware and studio-following can't change the profile; banks still change.
- [ ] E3 Follow studio (on): Production Studio → Sampler Performance, DJ decks → DJ Performance. Off by default.
- [ ] E4 Brightness 10–100 % visibly dims static LEDs; RGB feedback off darkens the unit; back on restores it.
- [ ] E5 Beat lighting "Hardware clock": with a playing master deck, flashing/pulsing pads follow the tempo. "Software": blinking follows the master beat.
- [ ] E6 Edit a pad in the mapping editor, Apply, and it works on the hardware immediately; it survives an app restart.
- [ ] E7 Export a profile, Import it — it appears as a new custom profile.
- [ ] E8 Restore default mappings brings back the factory layout.

## F. Hot-plug and coexistence
- [ ] F1 Unplug the MK2 while a deck plays: audio continues; status shows Disconnected; DDJ-SB still works.
- [ ] F2 Unplug while holding a hot cue preview or gate pad: the preview/gate stops (no stuck sound).
- [ ] F3 Re-plug: same profile and bank, LEDs restored, nothing triggered.
- [ ] F4 Unplug/re-plug the DDJ-SB while the Launchpad is in use: the Launchpad is unaffected.
- [ ] F5 Close the app: the Launchpad's LEDs go dark.
- [ ] F6 Use the MK2 in another program (or switch it to a User layout), return: the app restores Session layout and lights.

## G. Phase 2A — beat jump, slip, rolls, effects, new profiles
Setup: two analysed tracks (reliable grids) on A/B, two more on C/D, 4 DECK mode, FX unit levels around half.

**Status (2026-12-06): all outstanding** — automated simulation only; no one has played the hardware.

- [ ] G1 DJ Performance row 5: each jump pad moves deck A by its beats and stays on the beat (by ear against a synced deck B).
- [ ] G2 Jump while a loop plays: the loop moves and keeps looping. Jump back near the start lands on the first beat; jump forward near the end is ignored.
- [ ] G3 A track with only a tagged BPM (or a grid marked unreliable): jump pads are amber and a warning appears once.
- [ ] G4 Effects rows: each of Echo, Reverb, Filter, Roll, Gate, Flanger, Bitcrusher audibly on while held, off on release; Mixer + pad latches; FX off clears; the FX bar shows the change; after use the FX bar slots are as before.
- [ ] G5 Four Deck Performance: all 32 hot cues set/trigger on the right decks; four loop rows independent; C/D rows dark in 2 DECK mode.
- [ ] G6 Beat Roll Performance: hold a roll → stutters; release → the track continues where it would have been (no audible restart); switching between two held rolls is smooth.
- [ ] G7 Unplug the Launchpad while holding a roll and while holding an effect: both end immediately; audio continues.
- [ ] G8 Unplug the DDJ-SB while holding its roll pad (Auto Loop / roll mode): the roll ends.
- [ ] G9 SLIP on: a loop, a hot cue hold and a vinyl scratch each return to where the track would have been; the side SLIP LED pulses green while slipping; the deck's SLIP button lights.
- [ ] G10 Settings → "SLIP also makes beat jumps temporary": a held jump returns on release.
- [ ] G11 Start an Auto DJ transition: jump/roll/effect pads for A/B dim red and do nothing, with one message; C/D still work.
- [ ] G12 Beat lighting "Software": a flashing/pulsing LED blinks on the beat of the master deck. "Hardware clock": flashing follows the tempo (phase may be offset — expected, see the hardware doc).
- [ ] G13 Deck screen: ◀ n ▶ jumps n beats; clicking n cycles 1 → 32; SLIP button toggles and turns green while slipping.

## H. Phase 2B — stems, swaps, Stem Mixer, stem effects
Setup: four analysed tracks with **separated stems** (Settings → STEMS), 4 DECK mode, A/B and C/D beat-matched (SYNC).

**Status (2026-12-07): all outstanding** — automated simulation and offline worklet measurement only.

- [ ] H1 Stems Performance: each mute pad mutes the right stem on the next beat (pad flashes amber until then); solo several stems; restore.
- [ ] H2 Hold two isolate pads, mute a third stem with the mouse meanwhile, release: the mouse change stays.
- [ ] H3 Press a queued pad again: it stops flashing and nothing changes.
- [ ] H4 A track still separating: pads pulse; an unprepared one is near-black and Mixer + pad starts separation.
- [ ] H5 Stem Swap: vocals from B on the next bar — A's vocals go out and B's come in on the downbeat, no gap, no doubling (listen closely / record the master).
- [ ] H6 Each of the 8 presets sounds as its table row says; Double Drop doesn't clip (master clip guard quiet).
- [ ] H7 Stem Mixer: each column's 8 levels sound evenly stepped; LEDs follow on-screen stem volume changes.
- [ ] H8 Stem FX: echo on vocals only — the drums stay dry; FX bar shows the unit targeted at Vocals; after release the unit is back on the whole deck.
- [ ] H9 Unplug the Launchpad while holding an isolate pad and with an action queued: the hold ends, the queued action never happens, audio continues.
- [ ] H10 Start an Auto DJ transition after queuing a swap on A/B: the swap is refused when its boundary arrives (message).
- [ ] H11 Stem Blend panel: the same swaps from the screen; current vs queued shown; presets save/duplicate/rename/delete and survive a restart.
- [ ] H12 2 DECK mode: C/D stem pads dark and inert.
- [ ] H13 Diagnostics → render load with 4 decks playing stems + key lock stays comfortable on this laptop (benchmark: ≈ 33 % of one core in the worklet).
- [ ] H14 Software beat lighting now lands on the beat (Phase 2A lighting ran late by the output latency — fixed).

## I. Phase 2C — hardware mixer, pan, meters, scheduler fix
Setup: DDJ-SB and MK2 connected, **4-output routing** (headphones on 3/4) for the PFL items, four analysed tracks,
4 DECK mode, a Live Looper session with two loop tracks, a Sampler pad loaded, Vocal Studio with a mic and headphones.

**Status (2026-12-07): all outstanding** — automated simulation, a throwaway-profile UI check and offline measurement
only. The connected MK2 answered its identity request (firmware 171) and received LED frames; nobody pressed its
buttons or looked at its LEDs.

- [ ] I1 Scheduler fix: queue a vocals mute on the next bar (Stems Performance), then — just before the downbeat — mute the drums by hand (screen or DDJ-SB). The drums go out now, the vocals exactly on the downbeat (record the master and check).
- [ ] I2 Queue a swap, then press its pad again during the last beat before the boundary: nothing changes. Unplug the Launchpad during the last beat of a queued action: nothing changes.
- [ ] I3 Pan: each deck's PAN slider and the Filter & Pan pads move the sound left/right in the master; centre sounds identical to before (A/B against a deck with pan untouched); full left on a mono track is clean (no level jump, no phasing); the headphone cue does not follow the pan.
- [ ] I4 Channel Mixer: each column's pads step the channel fader (−3/−6/−10… dB audibly even); the top pad is never louder than the on-screen fader at 100 %; the Launchpad column follows the DDJ-SB fader within a frame.
- [ ] I5 After a Launchpad volume change, the DDJ-SB fader doesn't jump the level — the screen shows the pickup ghost until the fader reaches it.
- [ ] I6 Side buttons mute/unmute; Mixer + side = PFL (deck heard in the headphones only); Master has no mute; Sampler side stops the pads.
- [ ] I7 Decks C/D columns are dark and inert in 2 DECK mode, live in 4 DECK mode; Vocal is dark without a mic input.
- [ ] I8 EQ Mixer: High/Mid/Low pages (side 1–3); the middle pads are flat (no change heard), top = +6 dB, bottom = full cut; Mixer + bottom pad = kill; columns 5–8 kill/reset/reset-all/CUE.
- [ ] I9 During an Auto DJ transition with Auto EQ: decks A/B EQ pads show violet and are refused; Mixer + pad takes that band over (Auto EQ stops on it); crossfader pads refused; volume/pan/filter on A/B and everything on C/D still work; Auto DJ is never stopped by a mixer pad.
- [ ] I10 FX Mixer: level/parameter faders, slot on/off, next/previous effect, beats, target (stem colour), deck assignment lit in deck colours; FX reset releases a held deck effect and puts its borrowed slot back; during Auto DJ Echo Out the borrowed unit is violet and refused.
- [ ] I11 Performance Mixer: every pad does what its label says for all four decks; Mixer + kill resets that band.
- [ ] I12 Audio Meter Bridge: meters move with the music; amber around −6/−3 dBFS; red only when the on-screen master meter also clips; the peak pad holds ~1.5 s; pressing a meter clears its peak and changes no audio. Try 10/20/30 fps and the three scales in Settings.
- [ ] I13 With all eight meters running, pads still respond instantly (finger-drum the Channel Mixer side buttons) and the DDJ-SB stays responsive; no LED lag builds up over a few minutes.
- [ ] I14 Looper: the Looper column sets its output level and the side button mutes it; ▼ bank 2 loop-track faders, mute and Mixer + side solo.
- [ ] I15 Vocal: with monitoring on, the Vocal column sets the monitor level and its side button switches monitoring OFF; pressing it again does NOT switch monitoring back on.
- [ ] I16 Switching profiles, unplugging and replugging the Launchpad: no mixer value changes, no channel is un-muted.

## J. Phase L1 — Launchpad lighting control
Setup: DDJ-SB and MK2 connected; a **controlled, low-intensity test rig** (one or two RGB/RGBW PARs on a USB DMX interface or an
Art-Net/sACN node on an isolated network), patched in Lighting → Fixtures, **Maximum output ≤ 30 %**, **Disable rapid flashing
on**. Don't use the live venue rig or change its configuration. Get approval before any fixture is powered.

**Status (2026-12-07): all outstanding.** What has been done, kept separate:
- *Automated, simulated:* 71 lighting tests (fake output bridge, simulated Launchpad input) — all passing.
- *Launchpad identity / MIDI:* the connected MK2 answered its identity request (firmware 171) during a throwaway UI check.
- *Human-observed Launchpad buttons / LEDs:* not done.
- *Physical fixture output:* not done — the check used output **None**; nothing was transmitted.

- [ ] J1 Launchpad detected; Session → ▼ ▼ shows the four Lighting profiles on page 3 (Lighting Diagnostics on page 2); User 1/User 2 still go to DJ / Sampler.
- [ ] J2 With the output DISARMED (dim OUTPUT pad, "OUTPUT DISARMED" chip): colour, level and scene pads change the screen only; a DMX monitor / the fixture shows nothing.
- [ ] J3 Mixer + OUTPUT arms (green); plain OUTPUT press disarms (fixture goes dark with exit behaviour "DMX output → 0"). A plain press never arms.
- [ ] J4 Colour pads: each colour on the fixture roughly matches its pad (note differences — the pad is an approximation); whites light an RGBW fixture's white channel.
- [ ] J5 Group pads select only (no light change); Mixer + pad adds a group; ALL selects everything.
- [ ] J6 Level row and Lighting Dimmer faders: 0 % dark … 100 %; the master column's top = Maximum output; group dark (side buttons) and back keeps the level.
- [ ] J7 Scenes: Mixer + empty pad captures; press launches; an empty pad press does nothing; full vs partial behave as described; RESTORE returns the previous look.
- [ ] J8 Existing effects (row 4): sound-to-light, beat pulse, accent, movement toggle and show on the Lighting screen; strobe isn't on any factory pad.
- [ ] J9 BLACKOUT: press = dark instantly (chip BLACKOUT ACTIVE); a plain second press does not release; Mixer + BLACKOUT releases and the look returns. Music, decks and mixer unaffected throughout.
- [ ] J10 Blackout stays on when switching profiles, when unplugging and replugging the Launchpad, and when a timed scene fires.
- [ ] J11 PREVIEW: changes don't reach the fixture; leaving preview changes nothing; Mixer + PREVIEW goes live.
- [ ] J12 MANUAL: with sound-to-light running on the fixture, colour pads show violet and are refused; MANUAL on → they work; MANUAL off → sound-to-light takes over again.
- [ ] J13 Timed changes (BAR): a colour change lands on the next bar of the master deck (record video + audio; note the offset); pressing again before the bar cancels.
- [ ] J14 Diagnostics: pad colours match the fixture states; Mixer + pad identifies only when armed (low, steady, no movement); ID OFF ends it.
- [ ] J15 DDJ-SB plays and mixes normally while the Launchpad runs lighting; no lighting change from any DDJ-SB control; no deck/mixer change from any lighting pad.
- [ ] J16 Unplug the Launchpad mid-show: lights hold their look (or stay blacked out); replugging never arms the output or changes the look.
- [ ] J17 Output failure: unplug the USB DMX interface or stop the node — the OUTPUT pad flashes red / Diagnostics pads turn red; reconnecting doesn't arm or brighten anything by itself.
- [ ] J18 A custom lighting mapping (Mapping editor) and a lighting action mapped to the DDJ-SB via MIDI Learn both work and survive a restart.
- [ ] J19 Restart the app with a scene active: nothing lights at start unless *Arm at start* is on; no previous look comes back by itself.

## K. Phase L2 — advanced lighting performance
Setup: as §J (controlled low-intensity test rig, isolated network or USB interface, **Maximum output ≤ 30 %**, **Disable
rapid flashing on**, approval before any fixture is powered). For moving-head items: one head on a stable mount, its beam
pointing at a wall with **nobody in the path**, calibrated with narrow limits first. Don't use the live venue rig.

**Status (2026-12-08): all outstanding.** Done so far, kept separate:
- *Automated, simulated:* 37 L2 tests + 4 L2 benchmarks (fake output bridge, simulated Launchpad input) — all passing.
- *Human-observed Launchpad buttons / LEDs:* not done.
- *Physical fixture output and movement:* not done — nothing has been transmitted to a fixture.

- [ ] K1 Session → ▼ ▼ ▼ shows Lighting Effects, FX Mixer, Mixer, Fixture Parameters, Moving Head Position, Moving Head Patterns; opening each changes nothing on the rig.
- [ ] K2 A saved, edited Lighting Performance profile: row 4 now shows the new effects except pads you had changed; Lighting Colours has bank 2.
- [ ] K3 Effects: pulse / chase / rainbow on two PARs — smooth, no flashing; speed follows the master deck (change tempo: the effect follows); a seek doesn't make it jump.
- [ ] K4 Press latches; Mixer + press runs only while held; releasing returns exactly the look underneath; unplugging the Launchpad while holding stops it.
- [ ] K5 A manual colour while rainbow runs: those fixtures take the colour and leave the effect; the others keep running.
- [ ] K6 Disable rapid flashing on: a fast effect is visibly slowed; no strobe anywhere. Blackout during an effect: dark instantly; release brings the effect back.
- [ ] K7 FX Mixer faders change the focused effect live without a jump; focus ◀ ▶ moves between effects.
- [ ] K8 Lighting Mixer: white / amber / UV / CT faders move only fixtures that have them; UV never exceeds the UV limit; other fixtures stay unchanged.
- [ ] K9 Fixture Parameters with an imported definition: wheel slot pads show the slot colours; pressing a slot changes the wheel directly (no sweep through other colours); gobo / prism pads match the fixture.
- [ ] K10 Moving head, uncalibrated: no pad, effect, scene or preset moves it.
- [ ] K11 Calibrate with narrow limits and Enable movement: the position surface's corners reach exactly the limits and never beyond; travel is smooth and not faster than the speed limit; a restricted area is never entered.
- [ ] K12 With the output disarmed, movement pads are refused; arming doesn't make a head move by itself; reconnecting the Launchpad or switching profiles doesn't move it.
- [ ] K13 Patterns (circle, sweep, figure 8) stay within the limits; changing size / speed mid-pattern doesn't jump.
- [ ] K14 Position presets: store, recall at a bar boundary, import (nothing moves on import).
- [ ] K15 Scene with parameters / positions / effects: recall restores them; a scene fade starts from what the fixtures currently show (no dip to black); wheel / gobo change at the start of the fade.
- [ ] K16 Fixture pads keep their numbers after adding / removing a fixture.
- [ ] K17 A lighting.fx / lighting.fixtureN / lighting.param action learned on the DDJ-SB via MIDI Learn works; DDJ-SB factory mapping unaffected.
- [ ] K18 4-deck key-lock perf check with the app closed (`npm run test:perf`): record whether the earlier 1.8–2× variability reproduces. *(2026-12-08: run on the development machine with the app closed — three passing runs, 722–747 µs, no reproduction; see the architecture doc §L3.14. Still worth one run on the performance machine.)*

## L. Phase L3 — intelligent music-reactive lighting

**Setup:** same as §J/§K.
* Use a controlled low-intensity test rig: two or three PARs and one LED bar on an isolated network or USB
  interface.
* Set **Maximum output ≤ 30 %** and turn **Disable rapid flashing on**.
* Get approval before any fixture is powered. Don't use the live venue rig.
* Moving-head items (L15): use one calibrated head with narrow limits, its beam on a wall, and **nobody in the
  path**.
* Use two decks with prepared stems (one track with analysed sections, one without), and the DDJ-SB connected
  alongside the Launchpad.

**Status (2026-12-08): all outstanding.** Done so far:
- *Automated, simulated:* 73 L3 tests plus 6 L3 benchmarks, all passing. They use fake audio ports, a fake output
  bridge and simulated Launchpad input.
- *Simulated output, on screen:* a throwaway-profile app run (outputs "None", never armed). The three new
  Lighting → Performance sections and all six profiles rendered, with no errors.
- *MIDI communication:* the six profiles were selected on a connected Launchpad MK2 in that run. Nobody checked the
  pads or LEDs.
- *Human-observed Launchpad buttons / LEDs:* not done.
- *Physical fixture output:* not done. Nothing has been transmitted to a fixture.

- [ ] L1 **Profiles.** Session → ▼ shows Spectrum Reactive, Stem Reactive, Musical Structure, Intelligent Lighting, Reactive Mixer and Reactive Performance. Opening each changes nothing on the rig: the Director stays Manual, the mappings stay off and the output stays disarmed.
- [ ] L2 **Spectrum-reactive.** On Spectrum Reactive, choose bass → brightness on group 1 and press Mixer + bass, then REACT. The PARs follow the kick smoothly (no flicker on hi-hats). Sensitivity and response pads visibly change the reaction. REACT off returns exactly the previous look.
- [ ] L3 **Stem-reactive.** Drums → group 1, vocals → group 2 (hue). Each group follows its own stem. Before the stems are ready, the pads show dim / amber flashing and the mapping uses its labelled fallback.
- [ ] L4 **Muted stems.** Mute the drum stem on the DDJ-SB / Stem Mixer: the drum mapping stops reacting (the pad turns red). Unmute: it resumes. Solo vocals: only the vocal mapping reacts.
- [ ] L5 **Crossfader awareness.** Source = Deck A. Crossfade fully to Deck B: Deck A's mappings fall quiet. With source = Dominant, the lights follow whichever deck is audible; there's no rapid switching during a blend.
- [ ] L6 **Beat and phrase sync.** The Music reactive screen shows the correct BPM, bar and beat. On a track with a marked phrase anchor it says "marked phrase"; otherwise it says "estimated phrase grid". Director changes set to "phrase" happen on phrase boundaries.
- [ ] L7 **Energy.** The energy state rises and falls with the music without flickering between two states during a steady passage. The energy target pads (calm … hot) shift the Director's looks.
- [ ] L8 **Musical structure.** On a track with analysed sections, the section pad pulses at the playhead and the dashboard shows "analysed" with a confidence. CONFIRM a section, then reload the track: the confirmed section is still there. Assign scene 1 to "drop" and, in Automatic, the drop brings scene 1 in.
- [ ] L9 **Events.** On a track without sections, an obvious breakdown → drop is reported as "detected after it happened" with a confidence. Record how often events are missed or false (no reliability is claimed).
- [ ] L10 **Director modes.** In Manual nothing changes. In Suggest a suggestion appears (ACCEPT flashes): ACCEPT applies it, REJECT and NEXT offer others. In Assisted, colours change but brightness doesn't. In Automatic, looks follow the music within the permissions. No mode change arms output, leaves preview or clears blackout.
- [ ] L11 **Manual overrides.** In Automatic, pick a colour by hand on group 1: group 1 keeps it (OVR badge) while the others carry on. OVERRIDE release hands it back. A held override is released when you let go of the pad.
- [ ] L12 **Reactive Mixer.** The faders change the focused mapping live without jumps. The reactive master scales all mappings and leaves the lighting grand master alone. RESET, DUPLICATE and SAVE preset work.
- [ ] L13 **Profile switching.** Hold a stem pad (Mixer + pad) and switch profile: the held mapping stops. Unplug the Launchpad while holding: it stops too.
- [ ] L14 **Silence handling.** Pause both decks: the default keeps running at the last tempo. Try each stopped behaviour; "blackout" goes dark only after the grace time and is released when playback resumes. A short gap or loading a track doesn't trigger it.
- [ ] L15 **Movement restrictions.** Movement-size mappings only scale patterns already running on calibrated, enabled heads, and stay within the limits and speed. Uncalibrated heads never move. The Director's movement permission is off by default.
- [ ] L16 **Blackout.** Side button 8 blacks out on every L3 profile, in every Director mode and while mappings react. Mixer + side 8 releases it. Nothing else releases it.
- [ ] L17 **Preview isolation.** In preview, the Director and preview-only mappings change only the preview. The fixtures keep the live look.
- [ ] L18 **Output disarming.** With the output disarmed, nothing reaches the fixtures in any mode. Arming doesn't start anything that wasn't already running.
- [ ] L19 **Rapid-flashing guard.** With Disable rapid flashing on, a fast hi-hat → brightness mapping on all fixtures is visibly calmed. Alternating colours between two PARs at a fast tempo are calmed too. Record your subjective impression only; this is not a photosensitivity test.
- [ ] L20 **DDJ-SB alongside.** Mixing, EQ, stems and the crossfader on the DDJ-SB all work during reactive lighting, and the lights respond to them. DDJ-SB factory mappings are unchanged. A `lighting.reactive.*` / `lighting.director.*` action learned via MIDI Learn works.
- [ ] L21 **Load.** Two decks plus reactive lighting and the Director over ~30 min: no audio dropouts (the Diagnostics underrun counter is unchanged) and the lighting stays smooth.

## M. Phase L4 — Lighting Show Studio (sequencer, shows, clips, recorder, library)

Start with the output **disarmed** and only arm it yourself once the fixtures are safe to light. Nothing in L4 arms output. Architecture: [docs/architecture/lighting-show-studio.md](../architecture/lighting-show-studio.md).

- [ ] M1 **Step sequencer.** On Lighting Step Sequencer, make an 8-step pattern on two lanes mapped to two groups, then launch it at "next bar" with a deck playing. Steps land on the beat, and probability and gate changes show on the next loop. Stopping cancels a queued launch.
- [ ] M2 **Pattern performance and chains.** Launch / layer / hold patterns on Lighting Pattern Performance. Chain two patterns (2 repeats each): it advances on the bar. Live intensity scales them without touching the grand master.
- [ ] M3 **Arranged show, standalone.** Create a show from the Club template and remap its roles to your groups (Show Studio → Library → Remap). Template patterns now drive the role's fixtures. Play it with no deck playing (own tempo), then with a deck playing (follows the master deck). The DJ decks are never started, stopped or moved by the lighting transport.
- [ ] M4 **Track show.** Associate a show with a library track and load that track. The show follows the playhead, including after a seek on the deck and in slip mode if chosen. Pausing the deck holds the show.
- [ ] M5 **Automation.** On Lighting Automation, draw a dimmer ramp across 8 columns of a track lane and play: the level follows it smoothly. Pan / tilt keyframes keep calibrated heads inside their envelope; uncalibrated heads never move.
- [ ] M6 **Clip launcher.** On Lighting Clip Launcher, launch clips at bar timing: the amber flash is followed by a green pulse on the bar. A second clip on the same track replaces the first. Row launch, stop track and stop all work, and follow actions advance. A clip whose scene was deleted is refused with a reason (it isn't silently skipped).
- [ ] M7 **Live recorder.** On Lighting Live Recorder, REC (live capture), play colours / scenes / an effect for 8 bars, then STOP and SAVE. The new "Recorded performances" show replays them at the recorded times. Arming output, blackout and safety changes made during the take are **not** in it. Repeat with quantise "bar" and re-quantise afterwards: the original take is kept.
- [ ] M8 **Overdub / replace / automation recording.** Overdub adds new tracks. Replace asks for a second press and only clears the loop region on armed tracks. Automation recording writes the chosen parameter on armed tracks.
- [ ] M9 **Show performance.** On Lighting Show Performance, select shows 1–16, jump sections (queued to the bar; press again to cancel), loop the current section, restart, and change show intensity. Side button 8 blacks out on every L4 profile, and only Mixer + side 8 releases it.
- [ ] M10 **Rehearsal and go-live.** In the Show Studio, preview a clip, a pattern and a section, and rehearse clip launching in preview. The fixtures keep the live look the whole time. GO LIVE switches to the live output only when pressed. Rehearsal recording captures only the preview actions.
- [ ] M11 **Export / import across rigs.** Export a show (with scenes / presets) and import it on another computer or a different patch. Map groups and replace one missing scene. Imported shows don't play, output isn't armed, existing shows / scenes aren't overwritten, and the fixture patch addresses are unchanged.
- [ ] M12 **Capability report.** Remap a movement track to a group of static PARs: it's reported as incompatible, and nothing on the PARs moves or flickers.
- [ ] M13 **Ownership.** While a show runs, take a colour manually on one group (OVR): the show leaves that group's colour alone until you release it. Show Studio → Arrangement → Ownership lists the tracks driving each fixture.
- [ ] M14 **Rapid-flashing default.** On a fresh setup, "Disable rapid flashing" is on. On an existing setup that allowed flashing, the notice appears once, and both choices behave as labelled. Fast patterns / effects are visibly calmed while it's on. Record your subjective impression only; this is not a photosensitivity test.
- [ ] M15 **Catalogue actions.** MIDI-learn `lighting.show.play`, `lighting.clip.row1` and `lighting.recording.capture` on a spare control. They work, and the DDJ-SB factory mapping is unchanged.
- [ ] M16 **Load.** Two decks plus a 16-track show, launched clips and a running recording over ~30 min: no audio dropouts (the Diagnostics underrun counter is unchanged) and the lighting stays smooth.

## N. Phase L5 — Integrated DJ & lighting automation

**Setup.** Use an **isolated, low-intensity test rig**: two RGB PARs, a dimmer and, if available, one calibrated moving head on a bench, pointed away from people. Start with the output **disarmed**. Only arm it yourself when the fixtures are safe to light. Physical fixtures must not be activated without the owner's explicit approval. Nothing in L5 arms output.

Architecture: [docs/architecture/dj-lighting-integration.md](../architecture/dj-lighting-integration.md).

**Evidence type.** Mark each result as one of:
- (A) automated test (already passing in the suite);
- (S) simulated output (visualiser / preview);
- (M) MIDI communication (Launchpad LEDs and buttons);
- (D) measured driver timing (DJ Integration → Lighting latency calibration);
- (H) human-observed physical hardware.

Only (H) results prove physical behaviour.

- [ ] N1 **Hybrid profiles (M).** Step through all six profiles on selector page 6 (Hybrid DJ + lighting): DJ + Lighting Performance, Auto DJ + Lighting, Stems + Lighting, Transition + Lighting, Set Lighting Performance and Hybrid Creative Performance.
  - LEDs update incrementally with no flicker.
  - Unavailable pads stay dark, including Hybrid Creative's looper zone except LOOPER MUTE.
  - Bank 2 of DJ + Lighting and Stems + Lighting drives decks C/D in 4 DECK mode.
  - Your custom profiles and all older factory profiles are unchanged.
- [ ] N2 **DDJ-SB simultaneous operation (M/H).** With the DDJ-SB and the Launchpad both connected:
  - Mix on the DDJ-SB while triggering lighting and hot cues from DJ + Lighting. Both controllers drive the same decks; the DDJ-SB factory mapping is unchanged.
  - Unplug and replug the Launchpad: no lighting activates and output stays as it was.
- [ ] N3 **Auto DJ lighting (S, then H).** DJ Integration on, mode Track shows and then Hybrid, with a playlist in Auto DJ.
  - The lifecycle chip goes queued (amber flashing on the Launchpad STATUS pad) → running (pulsing green) → completed.
  - The incoming track's show takes over.
  - Auto DJ HOLD shows "held", and resuming continues the blend from where it stopped.
  - Mixer + HOLD (two-handed) stops Auto DJ. A plain press never stops it.
  - Stopping Auto DJ never blacks out.
- [ ] N4 **Lighting-only transition controls (S/H).** During a transition, press L HOLD, L RELEASE, L FINISH and then L RESUME on Transition + Lighting. The lighting reacts each time; the **audio** crossfade carries on unaffected.
- [ ] N5 **Cross-deck blending (H).** Focus "loudest" and then "all playing decks". Ride the channel faders of two decks with different track shows:
  - Colours blend smoothly.
  - Gobo / wheel slots and scenes switch once, not repeatedly.
  - A moving head is handed over (out, then in), never mixed between two positions.
  - Brightness never falls below about a third.
- [ ] N6 **Transition Lab lighting (S).** Give a Lab candidate lighting lanes and preview it. The rig view's PREVIEW shows the lighting while the live output stays unchanged. Save the transition: Auto DJ uses its lighting when it plays that pair.
- [ ] N7 **Set lighting playback (S/H).**
  - Generate lighting for an AI Set Studio set (energy mode) and play the set with Auto DJ in Set show mode. Each track's set show follows the deck that is actually playing it, including after a seek, loop or beat jump.
  - A skipped track never shows another track's lighting.
  - Regenerating asks before replacing, and the old shows are kept.
- [ ] N8 **Hot cue lighting triggers (S/H).** Create "Hot cue → scene" (enable it, quantise 1 beat).
  - Jumping to an existing cue fires it on the next beat. Setting a *new* cue does not fire it.
  - Hammering the pad fires at most once per cooldown. The output never strobes faster than the rapid-flashing setting allows.
- [ ] N9 **Loop / roll lighting triggers (S/H).** "Loop → colour look" lasts while the loop is on and is released when it ends. Beat rolls with "Roll eases effects" soften effects for the roll's duration only.
- [ ] N10 **Stem performance lighting (S/H).**
  - Muting vocals fires a stem-mute trigger. A completed stem swap fires once; a cancelled or rejected swap never fires.
  - Stem-reactive pads on Stems + Lighting drive groups 1–2.
- [ ] N11 **Combined recording (S).**
  - Record a 5-minute performance (DJ Integration → Combined recording) with hot cues, loops, an Auto DJ transition and some lighting changes, pausing once.
  - The timeline lists the DJ events in order, with the pause shown as a gap. The lighting take appears in Recorded performances.
  - Replay runs **only in the preview**. Arming, blackout and safety changes made during the take are not replayed.
  - Audio isn't recorded: the app has no mix recorder, and the session says so.
- [ ] N12 **Timing calibration (D, then H).**
  - With output disarmed, run the test pulse and read the diagnostics: jitter, missed frames and scheduler delay. Note the numbers.
  - Then, with approval and the output armed on the test rig, film the fixture and a speaker at ≥ 120 fps. Enter the measured delay for your protocol and re-check that the pulse lands on the downbeat.
  - Record the measured offset here. The app does not estimate it.
- [ ] N13 **Manual override (H).** While Auto DJ lighting and a set show run, take a colour manually on one group. That group keeps your colour through the next transition until you release it. The ownership list (DJ Integration, dashboard) shows "Manual overrides" on top.
- [ ] N14 **Blackout (H).** During a transition with triggers firing, press side 8 on any hybrid profile: everything goes dark and the decks keep playing. Only Mixer + side 8 releases it. Transition Lab and set playback never clear it.
- [ ] N15 **Preview isolation (S/H).** Rehearsal mode, Lab previews and replays change the rig view's PREVIEW only; the fixtures keep the live look.
- [ ] N16 **Output disarming (H).** Disarm during a transition: the fixtures stop receiving updates (according to the exit behaviour), and nothing re-arms automatically, including Auto DJ, triggers, recording and reconnection.
- [ ] N17 **Movement restrictions (H).** Uncalibrated heads never move under any L5 feature. Calibrated heads stay inside their envelope and speed limit during movement handovers.
- [ ] N18 **Rapid-flashing restrictions (H).** With "Disable rapid flashing" on, rapid triggers, effect accents and the test pulse never exceed its limit. Record a subjective impression only: this is not a photosensitivity test.
- [ ] N19 **Dashboard (S).** With integration on, the DJ workspace strip shows the arming state, blackout, top owner and transition progress. Collapsing or hiding it restores the full deck and waveform space.
- [ ] N20 **Load (D/H).** Over about 30 minutes, run two decks plus Auto DJ lighting with set shows, triggers and a combined recording. There should be no audio dropouts (the Diagnostics underrun counter is unchanged), and lighting jitter and missed frames should stay as in N12.
