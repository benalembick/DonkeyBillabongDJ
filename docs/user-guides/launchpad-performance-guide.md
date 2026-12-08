# Launchpad Performance Guide (Novation Launchpad MK2)

The Launchpad MK2 works **alongside** your DDJ-SB (or on its own): hot cues and loops for two decks,
all 64 Sampler slots, an on-screen Virtual Launchpad, editable profiles and a hardware test mode.
Both controllers change the same decks, so the lights on each one always match the screen.

## Getting started

1. Plug the Launchpad MK2 in with USB. No driver and no restart needed — the app picks it up within a second.
2. The app asks the Launchpad who it is. Once it answers, the pads light up and **Settings → MIDI & Controllers —
   Launchpad** shows *Connected · Active · Identity confirmed* with the firmware version.
3. You start on the **DJ Performance** profile (change the start-up profile in Settings).
4. Open **Tools (top right) → Launchpad** for the Virtual Launchpad, the mapping editor, profiles, the input monitor
   and Hardware Diagnostics.

Unplugging the Launchpad never stops the music. Plug it back in and it returns to the same profile and lights.
Nothing plays or records just because it was connected.

## Top row (all profiles)

| Button | Does |
|---|---|
| ▲ Up | Previous bank (page) |
| ▼ Down | Next bank |
| ◀ Left | Previous profile |
| ▶ Right | Next profile |
| Session | Profile selector: every profile lights one row of the grid — press a row to switch, Session again to close |
| User 1 | DJ Performance |
| User 2 | Sampler Performance |
| Mixer | **Hold = modifier** (secondary actions, e.g. delete a hot cue). **Tap = profile selector** |

All of these can be changed in the mapping editor; the modifier button can be changed (or switched off) in Settings.

## DJ Performance profile

Bank 1 drives decks A and B. Bank 2 (press ▼) drives decks C and D — those pads only work in **4 DECK** mode.

| Row | Function | Pads 1–8 |
|---|---|---|
| 1 | Deck A hot cues | Hot cues 1–8 |
| 2 | Deck B hot cues | Hot cues 1–8 |
| 3 | Deck A loops | ⅛, ¼, ½, 1, 2, 4, 8, 16 beats |
| 4 | Deck B loops | ⅛, ¼, ½, 1, 2, 4, 8, 16 beats |
| 5 | Deck A beat jump | −16, −8, −4, −1, +1, +4, +8, +16 beats |
| 6 | Deck B beat jump | −16, −8, −4, −1, +1, +4, +8, +16 beats |
| 7 | Deck A effects | Echo, Reverb, Filter, Roll, Gate, Flanger, Bitcrusher, FX off |
| 8 | Deck B effects | Echo, Reverb, Filter, Roll, Gate, Flanger, Bitcrusher, FX off |

| Side button | Does |
|---|---|
| 1 / 5 | Deck A / B play-pause |
| 2 / 6 | Deck A / B cue (CDJ style: hold on the cue point to preview) |
| 3 / 7 | Deck A / B sync |
| 4 / 8 | Deck A / B loop exit (only leaves a playing loop; never re-enters one) |

**Hot cues** behave exactly like the on-screen pads and the DDJ-SB: an empty pad sets a cue at the playhead, a lit
pad jumps to it (on a paused deck, hold to preview and release to return). **Hold Mixer + pad** deletes that cue.
Cue colours match the on-screen pads. Whether a deck shows the app's suggested cues or the track's embedded ones
is the deck's own setting (Settings → Controllers / Jog) — the Launchpad follows it.

**Loops:** press a length to start (or change to) that loop on the beat grid; the active length lights green.
Press the green pad again to leave the loop. Without a beat grid yet, loops assume 120 BPM (same as everywhere else).

**Beat jumps** move the track a whole number of beats on its beat grid, so it stays on the beat — paused or playing,
and a synced deck stays in sync. With a loop playing, the loop moves too. They never jump past the end of the track;
jumping back past the start lands on the first beat. **Amber** jump pads mean the beat grid is only estimated or
looks unreliable: jumps still work but may land off the beat — fix the grid in the deck's Beat grid editor (click the
BPM). Without any BPM the pads stay dark.

**Effects** use the app's FX units (the same effects as the FX bar and the DDJ-SB). **Hold** a pad: the effect is on
while you hold it. **Hold Mixer + pad** latches it on; press again (with Mixer) to switch it off. The last pad (**FX
off**, white) switches every effect on that deck off. If the effect isn't in one of the unit's three slots, the app
borrows a slot and puts the original effect back afterwards — your FX bar setup isn't changed. Effect amount and
parameters stay on the FX bar / DDJ-SB FX knob; if the FX unit's level is at zero you won't hear it.

## Four Deck Performance profile

All four decks at once, no banks (decks C/D need **4 DECK** mode — otherwise their rows are dark and do nothing):

| Row | Function |
|---|---|
| 1 / 2 | Deck A hot cues 1–8 / Deck A loops ⅛ … 16 |
| 3 / 4 | Deck B hot cues / Deck B loops |
| 5 / 6 | Deck C hot cues / Deck C loops |
| 7 / 8 | Deck D hot cues / Deck D loops |

Side buttons: A play, A sync, B play, B sync, C play, C sync, D play, D sync. With Mixer held: play → CUE, sync →
SLIP on/off, loop pad → beat roll of that length (hold), hot cue → delete.

## Beat Roll Performance profile

| Row | Function |
|---|---|
| 1 / 2 | Deck A beat rolls ⅛ … 16 / Deck A beat jumps −16 … +16 |
| 3 / 4 | Deck B rolls / jumps |
| 5 / 6 | Deck C rolls / jumps |
| 7 / 8 | Deck D rolls / jumps |

Side buttons: A SLIP, A EXIT, B SLIP, B EXIT, C SLIP, C EXIT, D SLIP, D EXIT.

* **Beat roll:** hold a pad — that length loops (stuttering) while the track carries on underneath; let go and it plays
  on from where it would have been. Hold another length while holding the first to switch; let go of the newest and the
  previous one comes back. The active pad lights green. Mixer + roll pad starts a normal loop of that length instead.
* **SLIP** (lit = on, pulsing green = slipping right now): loops, hot cue jumps and scratches become temporary — when
  they end, the track continues from where it would have been. Settings → Controllers / Jog → *SLIP also makes beat
  jumps temporary* adds beat jumps (return on release). Clicking the waveform, CUE, jog searching or loading a track
  ends a slip without returning.
* **EXIT** (red when there's something to exit): ends a roll, a slip (returning) and any loop on that deck.

Unplugging the Launchpad mid-roll or mid-effect ends it — nothing gets stuck.

## Stem profiles (live remixing)

Stems are the separated vocals, drums, bass and instruments of a track (Settings → STEMS). Stem pads only work once a
deck's stems are separated (or at least separated around the playhead): until then they are near-black and do
nothing — **hold Mixer and press any stem pad** of that deck to start separating it now (the pads pulse while it runs).

**Quantise.** Mutes, solos, restores and swaps can wait for the next beat or bar: a queued pad **flashes amber**; press
it again to cancel. Stem Swap pads use the pair's swap quantise (set with the Q pads, default next bar); Stems
Performance pads use the deck setting (default next beat) — change either per pad in the mapping editor, or in the
Stem Blend panel. Without a beat grid a quantised action is refused rather than played early (tick "no grid → now" in
the Stem Blend panel to allow it). Queued actions survive a profile switch; unplugging the Launchpad cancels them.

### Stems Performance

| Rows | Pads 1–4 | Pads 5–8 |
|---|---|---|
| 1 / 3 / 5 / 7 (decks A / B / C / D) | mute vocals, drums, bass, instruments | solo (several allowed) |
| 2 / 4 / 6 / 8 | **hold** to hear only that stem (hold several for several) | restore that stem (unmute, unsolo, full level) |

Side buttons: A restore all, A cancel queued, B restore all, B cancel queued, … D. Letting go of a hold brings the mix
back exactly as it is now — if you muted something meanwhile, it stays muted.

### Stem Swap Performance

Rows 1–4 are decks A/B, rows 5–8 decks C/D. Pads 1–4 (vocals, drums, bass, instruments): **row 1 = from the first deck,
row 2 = from the second deck, row 3 = from both (−3 dB each), row 4 = from neither**. The lit pad in each column is
what you hear now. Both decks switch in the same instant on the boundary — no gap and no doubled stem.

| Row (pads 5–8) | A/B (rows 1–4) and C/D (rows 5–8) |
|---|---|
| 1 / 5 | Vocal Swap, Drum Swap, Bass Swap, Acapella Blend |
| 2 / 6 | Instrumental Blend, Double Drop, Clean Stem Transition, Restore All Stems |
| 3 / 7 | Prepare deck 1, Prepare deck 2, quantise Immediate, quantise Next beat |
| 4 / 8 | quantise Next bar, 2 bars, 4 bars, Cancel queued |

Side buttons: STEMS on/off and SYNC for each deck. Swaps never move the crossfader, faders, play or sync — make sure
both decks are audible and beat-matched (you'll get a message if they aren't).

| Preset | Vocals | Drums | Bass | Instruments |
|---|---|---|---|---|
| Acapella Blend | deck 1 | deck 2 | deck 2 | deck 2 |
| Bass Swap | deck 1 | deck 1 | deck 2 | deck 1 |
| Drum Swap | deck 1 | deck 2 | deck 1 | deck 1 |
| Vocal Swap | deck 2 | deck 1 | deck 1 | deck 1 |
| Instrumental Blend | — | deck 1 | deck 1 | both |
| Double Drop | both | both | both | both |
| Clean Stem Transition | — | deck 2 | deck 2 | deck 1 |
| Restore All Stems | everything back on both decks | | | |

(deck 1 / deck 2 = A/B or C/D; "both" plays each at −3 dB.)

### Stem Mixer

Eight faders: vocals, drums, bass, instruments of the first deck, then of the second (▼ for decks C/D). Press a pad to
set the level — top = full (0 dB), then −3, −6, −10, −15, −21, −30 dB, bottom = silent. It never goes above full. Mixer
+ pad mutes the stem; a side button puts its column back to full (Mixer + side: all stems of that deck restored).
Levels changed on screen or another controller show on the pads.

### Stem FX Performance

Per deck two rows: echo on vocals / drums / bass / instruments, reverb on each; delay on each, then hold-to-isolate.
Hold a pad for the effect; Mixer + pad latches. Only that stem goes into the effect. One stem per FX unit at a time
(FX1 serves A and C, FX2 B and D) — a new stem effect on the same unit takes over. **Filter, gate, roll, flanger and
bitcrusher can't be put on a single stem yet** (they work on whole decks: DJ Performance rows 7–8). Side: FX off and
restore stems per deck.

## Stem Blend panel (on screen)

Click **STEM BLEND** in the FX / Sampler strip above the decks. Pick A ⇄ B or C ⇄ D, then for each stem which deck plays
it (●  = now, … = queued — click again to cancel). Apply a preset, save what you hear as a new preset ("Save current"),
duplicate, rename or delete your presets, set the pair's quantise, prepare a deck's stems and cancel what is queued.
It uses the same actions as the Launchpad, so both always agree.

## Mixer profiles (Phase 2C)

Six profiles turn the Launchpad into a mixer. They change the same mixer as the screen and the DDJ-SB: move a
DDJ-SB fader and the Launchpad column follows; press a pad and the DDJ-SB control waits for pickup instead of
jumping. They are on **page 2** of the profile selector (Session, then ▼).

**Virtual faders.** A column of eight pads is a fader. For volumes the top pad is full level (100 %, never louder)
and the bottom pad is silence: 0, −3, −6, −10, −15, −21, −30 dB, silent. For pan, EQ and filter the **two middle
pads are exactly centre / flat / open** — three pads go each way. **Mixer + pad** moves a small step towards that
pad instead (1 dB for volumes). The brightest pad is where the control sits; a dim red bottom pad marks silence;
white middle pads mean exactly neutral. Tools → Launchpad → **Mixer** shows the exact values.

| Profile | What it does |
|---|---|
| **Channel Mixer** | Volume faders for Deck A, B, C, D, Sampler (pad volume), Live Looper, Vocal (monitor level), Master. Side button = that column's channel: mute (press again to un-mute), Mixer + side = CUE (decks, headphones), Sampler side = stop all pads. The Master can't be muted from here. ▼ = the eight loop tracks (side mute, Mixer + side solo) |
| **EQ Mixer** | Side 1–3 choose High / Mid / Low. Columns 1–4 = that band on decks A–D (top +6 dB, middle flat, bottom full cut; Mixer + bottom pad = kill; hold a middle pad = all bands flat). Columns 5–8 = decks A–D: kill, reset this band, reset all bands, CUE |
| **Filter & Pan** | Side 1 Filter page: up = high-pass, down = low-pass, middle = open. Side 2 Pan page: up = right, down = left, middle = centre. Columns 5–8: reset, step up, step down for decks A–D |
| **FX Mixer** | Page 1: FX1 level and slot 1–3 parameters (columns 1–4), FX2 the same (5–8). Page 2: slots on/off, next/previous effect, target (whole deck or one stem — lit in the stem colour), beat length, reset, and which decks feed each unit (lit in the deck colour). Each unit is shared by every deck assigned to it |
| **Performance Mixer** | Two columns per deck (A, B, C, D): high kill · play, mid kill · sync, low kill · CUE, EQ reset · mute, filter ▼ · ▲, pan ◀ · ▶, volume − · +, echo on · effects off. Mixer + a kill resets that band; Mixer + filter/pan pad = back to neutral |
| **Audio Meter Bridge** | Level meters for the same eight channels: green, amber from −6 dBFS, the top pad red **only when the signal reaches full scale** (it stays red 2 s). The brighter pad is the recent peak. Pressing a meter clears its peak — it never changes the sound. Side 8 clears all |

**Pan.** Each channel strip on screen has a thin PAN slider above CUE (double-click = centre). Pan is a stereo
balance: in the centre nothing changes; turning it only turns the other side down — never louder, never mono. The
headphone cue isn't panned.

**What isn't there.** The DJ decks have no channel solo (CUE does that job); the Sampler, Looper and Vocal have no
EQ, filter or pan; the filter has no resonance control; effects come from the two shared FX units, not one per
channel. The Sampler meter shows the whole studio output (Sampler pads, Production Studio playback and previews
share it). Vocal can only switch monitoring **off** from a controller — switch it on in Vocal Studio, which checks
for headphones. Without 4-output routing, CUE and the Headphones controls are unavailable.

**Auto DJ.** While Auto DJ is mixing, the crossfader, the EQ bands Auto EQ is shaping on decks A/B and the FX unit
its Echo Out is using show **violet** and are refused. Hold **Mixer** to take an EQ band over (Auto EQ then leaves
that band alone for this transition). Everything else — volume, pan, filter, mute, all of decks C/D, the studio
channels — keeps working, and no pad stops Auto DJ.

## Lighting profiles

Lighting Performance, Lighting Colours, Lighting Dimmer, Lighting Scenes and Lighting Diagnostics control the DJ Lighting rig
(selector page 3; Lighting Diagnostics on page 2). See the [Launchpad Lighting Guide](launchpad-lighting-guide.md).

## Sampler Performance profile

All 64 Sampler slots (Production Studio → Sampler, banks A–D) at once, two rows per Sampler bank:

| Row | Slots | Suggested use |
|---|---|---|
| 1 | A1–A8 | Drum hits |
| 2 | A9–A16 | Bass sounds |
| 3 | B1–B8 | Vocal chops |
| 4 | B9–B16 | Sound effects |
| 5 | C1–C8 | Drum loops |
| 6 | C9–C16 | Melodic loops |
| 7 | D1–D8 | Risers and drops |
| 8 | D9–D16 | Custom samples |

The categories are only suggestions (row colours and captions) — put anything in any slot. Pads play each slot with
its own Sampler settings: one-shot, gate (plays while held), toggle, loop, choke groups, mute/solo, pad volume and
pattern recording all work as on screen. **Hold Mixer + pad** stops that slot; **side button 8** stops everything.
Load samples in Production Studio → Sampler.

Not available yet in the Sampler itself, so not on the Launchpad either: quantised (queued) launching and
retrigger-vs-restart options — see the roadmap.

## RGB colour conventions

| Colour | Means |
|---|---|
| Deck colour (A blue, B orange, C green, D purple), dim | Available deck control (e.g. empty hot cue, loop length) |
| Hot cue colour (same as on screen) | Hot cue set |
| Green | Playing / active (playing deck, active loop length, held beat roll, playing sample) |
| Green, pulsing | Looping sample; deck slipping |
| Effect colour (Echo cyan, Reverb indigo, Filter yellow, Roll green, Gate orange, Flanger violet, Bitcrusher red) | Bright = effect on, dim = available |
| Amber, dim (beat jump pads) | Beat grid estimated / unreliable — jumps may land off the beat |
| Dim red (jump/roll/effect pads) | Auto DJ is mid-transition on decks A/B — wait or stop Auto DJ |
| Stem colour (vocals pink, drums yellow, bass blue, instruments green): bright / dim | Stem playing / muted |
| White (stem pads) | Soloed, or held in isolation |
| Amber, flashing | Queued — waits for the beat/bar; press again to cancel |
| Stem colour, pulsing | Stems being separated |
| Near-black | Stems not prepared yet (Mixer + pad prepares) |
| Amber | Cue lamp; queued (flashing) |
| Red | Warning / stop / delete; dim red = muted Sampler slot |
| Dim white / grey | Navigation, empty Sampler slot |
| Channel colour column (mixer) | Virtual fader: brightest pad = the value; dim red bottom pad = silence; white middle pads = exactly neutral |
| Dim red fader | Channel muted |
| Violet | Controlled by Auto DJ right now (Mixer + pad takes an EQ band over) |
| Green → amber → red column | Level meter (red top pad only at full scale) |
| Off | Unassigned, reserved, or not available right now (no track loaded, deck hidden in 2 DECK mode) |

The Virtual Launchpad shows unavailable pads with diagonal stripes; hover any pad for what it does and why it is unavailable.

## Settings (Settings → MIDI & Controllers — Launchpad)

| Setting | |
|---|---|
| Connection status | Model, port, identity, firmware, MIDI in/out, SysEx, LED feedback, MIDI round trip |
| Device | Which unit drives the profiles when several MK2s are connected |
| Active / default profile | Current profile; profile used at start-up |
| Lock the current profile | Blocks profile changes from the Launchpad, the Virtual Launchpad and studio following (banks still change) |
| Follow the active studio | **Off by default.** When on: DJ decks → DJ Performance, Production Studio → Sampler Performance (choose which) |
| RGB LED feedback | Turn the hardware lights on/off |
| Brightness | 10–100 % (software scaling — the MK2 has no brightness command) |
| Beat-synchronised lighting | Off (hardware's own 120 BPM) · Hardware MIDI clock at the master tempo · Software blinking on the master beat |
| Modifier button | Default Mixer; any top or side button, or none |
| Long-press time | For mappings with a long-press action |
| Meter refresh / scale / release | Pad meters: 10–30 fps (default 20), −60 / −48 / −36 dBFS bottom, 6–60 dB/s fall-back |
| Trust the port name | Only if the identity can't be confirmed (e.g. SysEx blocked) |
| LED diagnostic test · Restore default mappings · Export / Import profile · MIDI input monitor | |

## Virtual Launchpad and mapping editor (Tools → Launchpad)

* **Play** mode: click/touch and hold pads, or Tab to a pad and hold Space. It uses the same mappings as the
  hardware and works with no Launchpad connected. *Modifier latch* applies the modifier to your next click.
* **Edit** mode: click any pad or button to see its identifier, action, target deck/slot, parameters, trigger
  behaviour, modifier action, long-press action and LED colour. Change them and press **Apply** (checked before
  saving — e.g. deleting a hot cue is only allowed as a modifier action). **Copy / Paste** move an assignment,
  **Remove** clears it, **Default** restores that button's factory assignment.
* Edits to a factory profile are kept as your version of it (*Factory (edited)*); **Restore defaults** brings back
  the original. **Duplicate** saves a copy as a custom profile you can rename, export and delete.
* *Application action* maps any button action from the app's action catalogue (e.g. key lock, headphone cue,
  stem mute) to a pad.
* **Compact** shrinks the Virtual Launchpad.

## Hardware Diagnostics

Tools → Launchpad → Diagnostics → *Start diagnostics* (or *LED diagnostic test* in Settings). While it runs nothing
plays — decks, samples and recording are never triggered.

* Press any pad/button: it lights white while held, and each press steps its LED red → green → blue → white.
  The coverage counter shows how many of the 80 buttons have been pressed and released.
* Side buttons 1–4 (or the on-screen buttons): full-grid colour test, RGB colour cycle, flashing test, pulsing test.
  Side 8: clear all LEDs.
* *Measure MIDI round trip* times an identity request and reply.
* The input monitor shows each message (raw MIDI, coordinates, press/release) and connect/disconnect events.
* **Leave**: *Exit diagnostics*, or hold any top button for one second — the previous profile comes back.

## Troubleshooting

| Problem | Try |
|---|---|
| "No Launchpad MK2 detected" | Check the USB cable/port; another app may hold the MIDI port exclusively on older Windows MIDI stacks — close it. |
| "Identity not confirmed — idle" | The Launchpad didn't answer the identity request. Re-plug it. If MIDI SysEx is blocked, enable *Trust the port name*. |
| Lights wrong after using it in another program | Re-plug it, or open Diagnostics → Clear all LEDs; the app also restores Session layout automatically. |
| "looks like a different Launchpad model" | Only the MK2 is supported in this version. |
| Beat jump / roll pads are dark | The deck has no BPM yet (wait for analysis) or no track. |
| Beat jump / roll / effect pads are dim red | Auto DJ is mixing decks A/B; they work again when the transition ends (or stop Auto DJ). |
| An effect pad lights but I hear nothing | Turn up that FX unit's level on the FX bar (or the DDJ-SB FX knob). |
| Stem pads do nothing | Stems not separated yet (Mixer + pad prepares), or "no beat grid" for a quantised action — see the message, or use Immediate. |
| A queued stem action never happened | It was cancelled: the track changed, Auto DJ took the deck, or the Launchpad was unplugged. |
| A pad still says "Reserved" | An edited or custom profile from before Phase 2A — *Restore defaults* on it gives the new layout. |
| Deck C/D pads do nothing | Bank 2 needs 4 DECK mode. |
| A Sampler pad does nothing | The slot is empty, muted, or outside the solo set — hover it on the Virtual Launchpad. |
| Profile won't change | *Lock the current profile* is on. |
| A mixer column is dark | That channel isn't available now (deck C/D in 2 DECK mode, no mic input for Vocal, no loop track) or has no such control. |
| A mixer pad shows violet and does nothing | Auto DJ is driving it; hold Mixer to take an EQ band over, or wait for the transition. |
| The DDJ-SB fader doesn't change the level after a Launchpad change | Soft takeover: move it to the level shown (ghost marker on screen) to pick it up. |
| CUE / Headphones pads do nothing | Headphone cue needs 4-output routing (Settings → Audio). |
| DDJ-SB stopped responding | The Launchpad doesn't take the DDJ-SB's port; check its own status in Settings → Controllers. |
