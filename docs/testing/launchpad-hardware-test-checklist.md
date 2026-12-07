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
