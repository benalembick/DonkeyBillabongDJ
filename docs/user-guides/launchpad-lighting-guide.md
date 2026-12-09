# Launchpad Lighting Guide (DJ Lighting from a Launchpad MK2)

Control your DJ Lighting rig from the Launchpad — colours, palettes, groups, levels, scenes and the existing
sound-to-light effects — while the DDJ-SB keeps playing the music. The Launchpad drives the same lighting engine as the
**Lighting** screen, so the screen, the Launchpad and any mapped controller always agree. The same guide is in the app:
**Tools → Help → Lighting with your Launchpad**.

> This is entertainment lighting control, **not** an emergency, exit or safety lighting system.

## L6 pixel display and quick profile access

The Profiles page supports search, categories, favourites, pins, recent profiles, user shortcuts and a quick-access bank. These preferences do not change the active profile automatically; restoration uses the existing profile-selection path.

The **Pixel Display**, **Pixel Artist** and **Pixel Animator** profiles explicitly transfer eligible grid cells to the pixel system. Dedicated display uses the grid for visuals; hybrid editing leaves mapped performance controls authoritative. **Exit** or a profile change restores ordinary controller feedback. Hardware diagnostics and active controls take priority over decorative frames.

Music-reactive Spectrum, VU, Beat and Energy modes reuse the lighting analysis frame and are capped at 20 frames per second. There is no additional FFT and no strobe preset. Side-button blackout conventions remain unchanged and blackout never stops audio recording or playback.

**Virtual Stage Control** selects stage modes and camera presets without arming output. **Audio-Visual Performance** exposes recording/replay actions; physical lighting replay defaults to isolated preview.

## Before you start

1. **Lighting → Fixtures**: patch your fixtures (as before). **Inputs / Outputs**: choose an output per universe.
2. **Lighting → Performance → Fixture groups**: make groups (e.g. Front PARs, Rear PARs, Bars). Each group has a **pad
   number** — group pad 1 is the first group pad on the Launchpad — and keeps it when you add or delete other groups.
   A fixture can be in several groups.
3. **Output arming.** New setups start with the output **disarmed**: nothing is sent to the lights until you arm it
   (Mixer + OUTPUT on the Launchpad, or ARM OUTPUT on the Performance tab). Setups made before this feature keep starting
   armed, exactly as they always did — change it with **Arm at start**.

## Choosing a lighting profile

Session → ▼ ▼ (selector page 3) → Lighting Performance, Colours, Dimmer or Scenes; Lighting Diagnostics is on page 2. Or press
**Use Lighting Performance** in the Lighting screen's Launchpad strip. You can also make the Launchpad switch automatically when you
open the Lighting screen: Settings → MIDI & Controllers — Launchpad → *Follow the active studio* → DJ Lighting (off by default;
the profile lock still wins).

## Lighting Performance

| Row | Pads 1–8 |
|---|---|
| 1 | Red, Orange, Yellow, Green, Cyan, Blue, Purple, White |
| 2 | Warm, Cool, Pastel, Neon, Sunset, Ocean, Fire palettes, your saved palette 1 |
| 3 | Group pads 1–7, ALL (Mixer + pad adds or removes a group) |
| 4 | STATIC (sound-to-light off), SOUND (on/off), beat PULSE, downbeat ACCENT, MOVE (moving heads follow the music), brightness −, brightness + |
| 5 | Timing: NOW, BEAT, BAR, 2 BAR, 4 BAR, 8 BAR · speed −, speed + |
| 6 | Level 0, 15, 30, 45, 60, 75, 90, 100 % |
| 7 | Scenes 1–8 |
| 8 | MANUAL, AUTO, RESTORE, PREVIEW, OUTPUT, FREEZE, FADE, BLACKOUT |

Side buttons: restore, next group bank (Mixer: previous), select all, clear selection, master −, master +, release (Mixer: all),
blackout.

* **Selecting changes nothing.** Pick a group (or fixtures) first; the next colour or level applies to it. The default
  selection is ALL.
* **Colours** use the same colour conversion as sound-to-light: an RGBW fixture lights its white channel for whites; RGB-only
  fixtures mix whites from red, green and blue. Fixtures with only a colour wheel can't take colours yet.
* **Palettes** spread their colours over the selection in patch order — by universe, then DMX address — fixture 1 gets colour
  1, fixture 2 colour 2, and so on, repeating. Only colours change.
* **Levels**: fixtures with a dimmer channel use it; fixtures without one need a colour first (their colour is dimmed).
* **AUTO** gives the selected fixtures back to the DMX Desk and sound-to-light (Mixer + AUTO: everything). **RESTORE** brings
  back the look from before the last scene.
* **FADE** cycles the crossfade time (cut, 0.5, 1, 2, 4 s); Mixer + FADE cycles the launch timing.
* **Row 4** only contains effects the app already has. Chases, rainbows, sweeps and sparkles are planned (pad 8 is dark).

## Blackout, output, preview — the safety gestures

| Control | Press | Mixer + press |
|---|---|---|
| **BLACKOUT** (row 8 pad 8; side 8 on every lighting profile) | ON, instantly | release |
| **OUTPUT** | disarm (stop sending) | ARM (start sending DMX) |
| **PREVIEW** | preview on/off | go live with the previewed look |

* Blackout darkens all entertainment lighting at once, stays on through profile changes and if the Launchpad is unplugged,
  and keeps the underlying look (release brings it back exactly). Scenes, effects and timed changes can't light anything while
  it is on. It never stops the music or touches the DJ mixer. The screen shows **BLACKOUT ACTIVE**.
* Disarming sends one dark frame and then nothing (or just stops, if your exit behaviour is "hold last look").
* Preview changes only the screen's rig preview. Leaving preview throws the changes away; nothing is applied by accident.
  Effects can't be previewed.

## Sound-to-light and MANUAL

Fixtures under sound-to-light (Virtual Console → Sound Activated Light Control) belong to it while it runs: colour and level pads
skip them and show **violet**. Press **MANUAL** to take them over; press it again to hand them back (their manual looks are
dropped). Other fixtures are never affected.

## Timed changes

With a timing other than NOW, colours, palettes and scenes wait for the next beat / bar / 2 / 4 / 8 bars of the **master deck**.
The pad flashes amber; press it again to cancel. Without a master deck or beat grid the change is refused rather than played
early (tick **no grid → now** to allow it). Lights follow a few milliseconds behind the beat (timer, network or USB, and the
fixture's own processing).

## Lighting Colours

Rows 1–4: 32 colours (Red, Orange, Amber, Yellow, Lime, Green, Mint, Cyan, Turquoise, Sky blue, Blue, Indigo, Violet,
Purple, Magenta, Pink, Warm white, Neutral white, Cool white, White, Rose, Coral, Gold, Chartreuse, Emerald, Teal, Azure,
Lavender, Deep red, Deep blue, UV purple (an RGB approximation — UV channels aren't driven), Off). Rows 5–6: Fire, Ocean, Neon, Sunset,
Ice, Tropical, Underground, Festival, Warm Ambient, Cool Ambient, Monochrome, Warm, Cool, Pastel, your palettes 1–2. Row 7: groups +
ALL. Row 8: FADE, warm white, cool white, AUTO, RESTORE, PREVIEW, MANUAL, BLACKOUT. Side 1–6: your saved colours 1–6.
Save, rename, edit, duplicate and delete colours and palettes on the Performance tab.

## Lighting Dimmer

Eight faders: groups 1–7 and the **grand master** (▼: groups 8–14, then single fixtures). Bottom = 0 %, top = 100 % (the master's
top is your **maximum output**). Mixer + pad = small step. **Amber** = the group's fixtures are at different levels. Side 1–7 hold
a group dark (lit red; its levels are kept); a fixture is dark if any of its groups is dark. The master scales everything — it never
changes the stored levels.

## Lighting Scenes

64 scene pads (▼: 65–128). Press = launch (at the timing). Empty pads do nothing on their own — **hold Mixer and press an empty pad**
to capture the current look into it. Mixer + saved scene = preview it. Bright = active; amber flashing = queued; dim red = it
refers to fixtures that are no longer patched (the rest still works). Scenes are **full** (fixtures not in the scene go back to the
desk / sound) or **partial** (only what they store changes). Rename, re-capture, change category / kind / fade, duplicate, delete,
export and import on the Performance tab.

## Lighting Diagnostics

One pad per fixture in patch order. Green = its output is sending; amber = no fixture definition; red = address conflict or output
error; violet = laser (never driven); grey = no output configured; white = selected. Press = select (no change to the lights).
**Mixer + pad = identify**: a low, steady light on that fixture for 15 s — only with the output armed, never flashing or moving.
The app can't confirm a fixture responded (DMX has no feedback) — look at the rig.

## Safety settings (Performance → Output & Safety)

* **Maximum output** — nothing (scenes, sound-to-light, desk, Launchpad) can exceed it.
* **Disable rapid flashing** — no strobe of any kind. Strobe is never on a factory pad. **On for new setups** since
  Phase L4; setups from before keep their choice and see a one-time notice at the top of the Lighting screen.
* **Arm at start** — off recommended.
* The Launchpad never moves moving heads, never drives lasers and never sends reset or lamp commands.

## Phase L2 — effects, moving heads and fixture parameters

**Lighting → Performance** now has four sections: *Looks* (groups, colours, scenes — as before), *Effects*, *Moving heads* and
*Fixture parameters*. The same things are on six new Launchpad profiles (Session → ▼ ▼ ▼ for page 4):

| Profile | What it does |
|---|---|
| **Lighting Effects** | Rows 1–3: colour, brightness and combined effects (row 3 ends with sound-to-light and beat pulse). Press = on / off; **Mixer + press = only while held**. Rows 4–6: speed, intensity, spread of the *focused* effect. Row 7 groups; row 8 stop (Mixer: stop all), focus ◀ ▶, reverse, ½ / × 2 speed, timing, OUTPUT. Side 8 = blackout. |
| **Lighting FX Mixer** | Faders for the focused effect: speed, intensity, spread, phase, min, max, fade-in, fade-out (▼ page 2: movement size, centre, smoothing). |
| **Lighting Mixer** | Faders for brightness, red, green, blue, white, amber, UV, colour temperature (▼ zoom, focus, iris, frost, movement speed, pan, tilt). |
| **Fixture Parameters** | Colour-wheel slots, gobos, gobo rotation, prism and prism rotation — the options in each fixture's own definition. |
| **Moving Head Position** | An 8 × 8 pan / tilt pad surface. Mixer + pad = fine. Side: centre, park, hold. |
| **Moving Head Patterns** | Circle, ellipse, figure 8, sweeps, rectangle, diamond, fan, mirror, follow, random; size / speed / spread rows; position presets 1–8 (Mixer + empty pad stores). |

**Lighting Performance row 4** now runs real effects (static, pulse, chase, colour fade, rainbow, sweep, bounce, sparkle) —
the sound-to-light toggles moved to Lighting Effects row 3. If you had edited that row, your pads are kept. **Lighting
Colours** has a second bank (▼): colour-wheel slots, amber, UV and colour-temperature levels, and saved palettes 3–10.

How effects behave:

* Effects run on the selected fixtures, in time with the master deck (free-running at the last tempo when nothing plays).
  Turning one on follows the launch timing (a queued effect flashes amber).
* A newer effect replaces older ones doing the same thing (colour / brightness / movement) on the same fixtures. Setting a
  colour, level or position by hand takes those fixtures out of the effect.
* Brightness effects never go above the fixture's level — the level pad sets the peak.
* Held effects stop the moment you let go (or unplug the Launchpad, or change profile) and the fixtures go back to exactly what
  they were showing underneath — nothing old is brought back.
* No effect strobes. With *Disable rapid flashing* on, effects are slowed and every light channel's speed of change is limited.
* Blackout and the maximum output still win over everything.

**Moving heads — calibrate first.** A head does nothing from the Launchpad, effects, scenes or presets until you set its
limits in *Moving heads* and press **Enable movement** (check the beam's path first). Limits are a share of the fixture's
full pan / tilt range; positions and patterns always stay inside them, travel no faster than the speed limit, and never
enter a restricted area (amber = held at an edge). Movement also needs the output armed. The app can't see where a head
really points — the dots show the target.

**Fixture parameters** come only from the fixture's definition. A generic fixture without documented wheel or gobo ranges
shows no wheel / gobo controls — import the manufacturer's QLC+ definition to get them. A colour on a wheel-only fixture
picks the nearest documented slot (reported as approximate when it isn't close).

**Presets:** store the focused effect (with its settings) on an effect-preset pad, and the selected heads' position on a
position pad (Mixer + empty pad on the Launchpad, or the buttons in the UI). Importing presets never starts an effect or moves
a head. Scenes now also store parameters, positions and running effects.

**Fixture pads** (Diagnostics, Lighting Dimmer fixture banks, MIDI actions) now keep their number when you add or remove
fixtures — existing setups keep the numbering they had.

## Phase L3 — music-reactive lighting and the Lighting Director

**Lighting → Performance** has three more sections:
* **Music reactive** — what the app hears.
* **Reactive mappings** — music → light.
* **Director** — automatic looks.

The same controls are on six new Launchpad profiles. Nothing reacts or automates when the app starts: the mappings
are off and the Director is in Manual until you switch them on. Nothing here ever arms the output.

### What the app listens to

*Music reactive → Listen to* picks the audio source. The default is the **master output** (what the audience hears).
You can also pick:
* one deck;
* the tempo-master deck;
* the **dominant** (loudest audible) deck;
* all audible decks;
* the Sampler / Production bus — one bus for both;
* the Looper;
* an external input (the microphone).

Headphone cue audio is never used. In "What the audience hears" mode, a deck that is faded out, muted or on the other
side of the crossfader counts as silent.

The screen shows:
* 8 frequency bands, from sub-bass to air;
* the stems — from the existing stem separation, and only once they're prepared;
* tempo, bar, beat and phrase;
* the musical section;
* the energy level.

Each comes with **where it came from** and **how sure the app is**:
* A phrase is *marked* if you set a phrase anchor on the beat grid, otherwise *estimated* (4/4 assumed).
* A section is *confirmed* (you), *analysed* (track analysis) or unknown.

### Reactive mappings

A mapping connects a sound to a light parameter on some fixtures. For example: bass → brightness on the front PARs,
vocals → hue on the bars.

**Building one in the editor.** The editor shows the signal path left to right:
1. **Source:** a band, a stem, level, energy, onsets, brightness, or the beat or downbeat.
2. **Shape:** sensitivity, threshold, input range, curve, invert.
3. **Response:** attack, release, smoothing, and an optional hold per beat or bar.
4. **Output:** range and intensity, with a live curve preview.
5. **Target:** the parameter and fixtures, plus priority and fallback.

**How mappings behave:**
* Several mappings can run at once. When two drive the same thing on the same fixture, the higher priority wins.
  Mappings never add up to something brighter.
* Brightness mappings never exceed the fixture's level.
* **The reactive master** scales every mapping. The lighting master stays the final limit.
* **Preview only (test)** lets you try a mapping in the preview without touching the fixtures.
* **Presets** (sub-bass pulse, bass colour intensity, high sparkle, drums / bass / vocals / instruments …) add their
  mappings to the selected fixtures. You can save your own, and import or export them.

**When a stem mapping can't use its stem** (not prepared yet, still preparing, or the track can't be separated), it
uses its **fallback** and shows FALLBACK. The fallback is nothing, hold, minimum, or a frequency band — clearly
labelled, never passed off as the stem. A muted stem doesn't drive anything.

### The Lighting Director

The Director picks looks from **your** palettes, effects and scenes to suit the music. It uses transparent rules, not
a trained AI model, and shows its reasons under **NOW** and in the decision log.

| Mode | What happens |
|---|---|
| **Manual** | Nothing (the start-up mode) |
| **Suggest** | It proposes a look: ACCEPT applies it, REJECT or NEXT give another. Nothing changes until you accept. |
| **Assisted** | It changes only what you allow. Default: colours and effects, not brightness, scenes or movement. |
| **Automatic** | It runs the look within its permissions. Default: everything except movement, which you enable deliberately and which only works on calibrated heads with the output armed. |

**Styles.** There are 14 styles (Ambient, Warm Up, Club, Festival, Underground, Drum and Bass, House, Techno,
UK Garage, Hip Hop, Reggaeton, Rock, Chillout, Custom). They are starting points, not rules. Duplicate one to edit it.
Styles can be imported and exported.

**Energy target** makes the looks calmer or hotter than the measured energy.

**HOLD** freezes the current look; **RELEASE** hands everything back.

**Section looks.** Assign a scene, effect preset or palette to intro, verse, chorus, build, drop, breakdown and so on
(Musical Structure profile, or the table under Director). In Assisted or Automatic, with "Follow section looks" on,
they come in at the next beat, bar or phrase as you choose.

**Builds, drops and breakdowns.**
* With known sections, the app can anticipate them up to 8 bars ahead.
* Without sections, it can only infer them from the audio: a drop is recognised **after** it happens, never predicted.
* Detection is a set of rules and can miss or mistake events, so set the confidence and cooldown under *Event
  detection* to taste.

### Taking over by hand

Any manual change while reactive lighting or the Director is active (a colour, a level, a parameter, an effect, a
position) becomes an **override** on those fixtures. The rig preview shows OVR. Mappings and the Director leave that
parameter alone until you press **OVERRIDE** (release the selection; Mixer = release all) or *Release all*.

Badges on the rig preview show who is acting on each fixture: **RX** reactive, **DIR** Director, **OVR** you.

### When the music stops

*Music reactive → When the music stops* chooses what happens:
* keep running at the last tempo (the default);
* hold;
* fade to an ambient scene;
* dim to a low level;
* free-run;
* fade the mappings out;
* blackout — only if you choose it.

The stopped behaviour starts after a grace time (default 2 s). A short gap, loading a track or an audio problem
doesn't count. Long silence while a deck plays counts only if you tick it.

### This track's lighting

While a track plays you can save its own style, palette, energy adjustment and movement, and whether the Director may
automate it. These are saved with the track's preparation data, together with any sections you confirm.

### The six profiles (Session → ▼ ▼ ▼, page 4)

| Profile | What it does |
|---|---|
| **Spectrum Reactive** | Row 1: the 8 bands (press = choose; **Mixer + press = add / toggle** that band → parameter on the selection). Row 2: groups. Row 3: parameter. Row 4: sensitivity. Row 5: response. Row 6: palettes. Row 7: audio source. Row 8: REACT, ADD, HOLD, MANUAL, PREVIEW, FREEZE, RESTORE, BLACKOUT. |
| **Stem Reactive** | Rows 1–4: drums / bass / vocals / instruments → groups 1–7 + All (press = on / off; Mixer + press = only while held). Pad colours show stem readiness: dim = not prepared, amber flashing = preparing, red = muted. Row 5: parameter. Row 6: sensitivity and response. Row 7: source. Row 8: REACT, PREP stems, mapping ◀ ▶, on / off, OVERRIDE, PREVIEW, OUTPUT. |
| **Musical Structure** | Row 1: sections (pulsing = now). Rows 2–4: scene / effect preset / palette for the selected section. Row 5: change on now / beat / bar / phrase, CLEAR, APPLY, ◀ ▶. Row 6: intensity. Row 7: structure from deck, CONFIRM, HOLD, RELEASE. Row 8: Director mode, PREVIEW, FREEZE, OVERRIDE, OUTPUT. |
| **Intelligent Lighting** | Rows 1–2: styles 1–16. Row 3: energy target. Row 4: palette. Row 5: effect family, ACCEPT (flashing = a suggestion waits), REJECT, NEXT. Row 6: movement. Row 7: permissions, HOLD, RELEASE, REACT. Row 8: Manual / Suggest / Assisted / Automatic, PREVIEW, FREEZE, MANUAL, OVERRIDE. |
| **Reactive Mixer** | Faders for the focused mapping. Page 1: sensitivity, intensity, attack, release, smoothing, threshold, movement, reactive master. ▼ Page 2: output / input range, priority, … Mixer + pad = fine step. |
| **Reactive Performance** | The most-used controls on one page: source + stems, effects, colours, groups, sections + APPLY, energy target, scenes 1–8, Director mode, HOLD, REACT, PREVIEW, OUTPUT. |

**Side button 8 is blackout on every page of every L3 profile.** Mixer + side 8 releases it. Switching profile
releases any mapping you were holding.

### Rapid flashing

With **Disable rapid flashing** on (Output & Safety), the final output is limited to about 2½ flashes a second. The
limit applies per channel and across the whole rig, so alternating colours and many fixtures pulsing together are
calmed too. Brightness and colour mappings also respond more slowly.

This is a rate limit, not a certified photosensitivity safeguard. Since Phase L4 it's **on for new setups**. An
existing setup that still allows flashing shows a one-time notice: **Disable rapid flashing** switches it on, and
**Keep flashing allowed** leaves it as it was. The choice stays yours. We recommend keeping it on whenever there's an
audience.

## Phase L4 — the Lighting Show Studio

**Lighting → Show Studio** is where you build and run lighting shows. The bar at the top is the **lighting show
transport**:
* show, play / pause, stop, restart and section ◀ ▶;
* the position and the LIVE / PREVIEW target;
* GO LIVE, show intensity, and undo / redo.

It **never starts, stops or seeks a DJ deck**. Below the bar are five panels: **Library**, **Sequencer**,
**Arrangement**, **Clip Launcher** and **Recorder**. Each section folds away with its ▾ button.

Nothing in the Show Studio arms the output. A show you create, import or load doesn't play until you press play.

### Start from a template

**Library → Templates** has nine starting points:
* Ambient warm-up
* Club
* Drum and Bass
* House
* Festival-style
* Vocal
* Simple stage wash
* Music-reactive
* Eight-track blank

A template knows nothing about your rig. Its tracks have **roles** ("Front wash", "Rear wash", "Accent fixtures"…) and
no fixtures, so it drives nothing at first. After **Create show**, press **Remap** and pick one of your fixture groups
for each role. Step patterns in the show are spread over that role's fixtures in patch order; change lanes in the
Sequencer if you want them elsewhere.

The remap reports what your fixtures can't do. For example, movement mapped to static PARs is shown as
**incompatible**, and those clips simply leave the PARs alone.

The templates are deliberately gentle: 80 % intensity, slow effects and soft fades, with **no strobe and no laser**.

### Step patterns (Sequencer · Lighting Step Sequencer / Pattern Performance profiles)

* **Shape.** A pattern has up to 8 lanes, each with its own fixtures and colour, and 4–64 steps at 1/16 … 1/1. It
  runs forward, reverse, ping-pong or random.
* **Steps.** Each step has on / off, intensity, probability and length.
* **Launching.** Launch patterns live at the next beat / bar, layer them, or hold them while a pad is down. Chains play
  patterns one after another.
* **Lanes without fixtures.** A lane with no fixtures (⚠) drives nothing.

### Arranged shows (Arrangement · Lighting Automation profile)

* **What a show contains.** A show is a timeline of tracks: colour, brightness, scene, effect, pattern, movement,
  parameter, reactive and Director clips, plus automation lanes (dimmer ramps, colour changes, effect speed…).
* **Markers and sections.** Markers and sections come from the track's analysed or confirmed sections, or are added
  by you. Click a marker to rehearse that section in the preview; click a clip to hear just that clip.
* **Timing.** A show runs:
  * on its own tempo;
  * with the master deck's beat when a deck is playing;
  * following a library track's playhead when it's associated with that track (Library → Track → Link…, with the track loaded on a deck).
* **Track buttons.** M / S / ● are mute, solo and record-arm.
* **Ownership.** Lists which tracks are driving each fixture right now.

### Clip launcher (Clip Launcher · Lighting Clip Launcher profile)

* **The grid.** Columns are the show's tracks and rows are clip rows; ▶ launches a whole row.
* **Pad states.** Amber flashing means queued (press again to cancel) and green means playing. A launched clip takes
  over its track from the arrangement until it stops.
* **Slot settings.** Each slot has its own launch timing, loop or one-shot mode, and an optional follow action.
* **Missing resources.** A clip whose scene or preset was deleted isn't launched, and the app says why.

### Recording a performance (Recorder · Lighting Live Recorder profile)

The recorder keeps **what you did as lighting actions**: colours and looks, scenes, effects, FX moves, reactive and
Director changes, and markers. It never keeps DMX values, and never arming, blackout or safety changes.

* **Live capture** creates a new show in *Recorded performances*.
* **Overdub** adds new tracks to the loaded show.
* **Replace** overwrites only the loop region on armed tracks, and needs a second press.
* **Automation** records one parameter onto armed tracks.
* **Capture last minute** keeps what you just did, even if you weren't recording.

After STOP, **Save** (choose original timing or the nearest beat / bar / step; the original is always kept) or
**Discard** (press twice). DJ audio recording is separate.

### Rehearse, then go live

Rehearsing never changes what the fixtures show:
* **Rehearse in preview** (transport) plays the show only in the lighting preview.
* **Rehearse in preview** (Clip Launcher) launches clips into the preview.
* Previewing a clip, a pattern or a section is always isolated.

Press **GO LIVE** when you're ready: that's the only step that moves the show to the live output. With **Rehearsal**
ticked, the recorder keeps what you do in the preview.

### Sharing shows (Library → Export / Import)

**Export** writes a versioned `.dbdj-show.json`: the shows and the patterns they use, and optionally copies of their
scenes and effect presets. It never includes your fixture addresses.

**Import** first shows what's in the file, and changes nothing until you press **Import**:
* the shows, and any conflicts with yours;
* the fixture groups the shows need, with a suggestion for each;
* any missing scenes or presets, where you can pick a replacement or keep the clip flagged.

Your existing shows, scenes and presets are never overwritten. Imported shows don't play, the output isn't armed, and
fixture patch addresses are never changed.

### Show Studio on the Launchpad

There are six profiles under *Lighting sequencing & shows*:
* **Lighting Step Sequencer:** 8 lanes × 8 steps, with pages, edit modes and lengths.
* **Lighting Pattern Performance:** launch patterns and chains, and set the live intensity.
* **Lighting Automation:** keyframes across eight time positions of the focused lane.
* **Lighting Clip Launcher:** the clip grid with row launches and banks.
* **Lighting Live Recorder:** ARM, REC, OVERDUB, REPLACE, AUTOMATION, STOP, RECENT, MARKER, SAVE, DISCARD and
  quantise.
* **Lighting Show Performance:** shows 1–16, play, sections, loop, intensity and preview.

**Side button 8 is BLACKOUT on every one of them**, and only Mixer + side 8 releases it. *Settings → MIDI &
Controllers → Launchpad → Show profiles* filters the profile list by category and lighting sub-category. The Virtual
Launchpad shows each pad's label.

## Phase L5 — hybrid DJ + lighting profiles

Six profiles on selector page 6 (category **Hybrid DJ + lighting**) put DJ and lighting controls on one grid:

* **DJ + Lighting Performance.**
  * Rows 1–4: hot cues, loops and effects for two decks.
  * Rows 5–8: lighting colours, effects, scenes, and Director / manual controls.
  * Side: play / sync, the group bank, BANK (decks C/D), HOLD look and BLACKOUT.
* **Auto DJ + Lighting.**
  * Auto DJ HOLD, RESUME and MIX NOW. **Mixer + HOLD stops Auto DJ**; a plain press never does.
  * Transition STATUS, NOW / NEXT track lighting readiness, and transition style / length / Auto EQ.
  * The Auto DJ lighting mode, transition presets, styles, section looks, scenes and Director modes.
  * Side: transition LIGHTING hold / resume / release / finish (never the audio), REHEARSE, MANUAL, OVERRIDE and BLACKOUT.
* **Stems + Lighting.** Stem mute, solo, source and swap presets, stem-reactive lighting for groups 1–2, effects, groups, scenes, REACTIVE and Director mode. Bank 2 covers decks C/D.
* **Transition + Lighting.**
  * Auto DJ transport and settings, and lighting transition presets.
  * Lighting-only transition controls and stem transition options.
  * Lighting mode, REHEARSE, scenes and manual controls.
* **Set Lighting Performance.**
  * Shows 1–16, including generated set shows. Selecting one only loads it.
  * NOW / NEXT track lighting, show transport, sections, prepared looks, styles, show intensity, overrides and groups.
* **Hybrid Creative Performance.** Four quadrants:
  * DJ hot cues and loops;
  * Sampler A1–A16;
  * the Live Looper — only LOOPER MUTE exists; the other pads stay dark;
  * lighting.

  Copy the profile in Launchpad → Edit to change the zones.

**LED meanings:**
* Transition STATUS: amber flashing = queued, pulsing green = running, amber = held, red = cancelled / manual takeover.
* NOW / NEXT LX: green = ready, amber = partial, red = missing / unsupported, dark = nothing prepared.

**Side button 8 is BLACKOUT on every hybrid profile** (Mixer + side 8 releases it). It affects lighting only; the decks keep playing and their pads keep working. Nothing on these profiles arms output.

## Using other controllers

Every lighting control is also a catalogue action (groups **Lighting performance**; for L3 **Lighting reactive**,
**Lighting Director** and **Lighting structure**; for L4 **Lighting shows**, **Lighting patterns**, **Lighting clips**
and **Lighting recorder**), so the DDJ-SB, MIDI Learn and keyboard shortcuts
can use them — see [CONTROLLER-MAPPINGS.md](../CONTROLLER-MAPPINGS.md). The DDJ-SB's own factory mapping is unchanged.

## Troubleshooting

| Problem | Try |
|---|---|
| Nothing lights | OUTPUT disarmed (dim pad / "OUTPUT DISARMED" chip) → Mixer + OUTPUT. Blackout on? Universe output set? |
| A colour pad does nothing | No selection, colour-wheel-only fixtures, or sound-to-light owns them (violet → MANUAL) |
| Level pads do nothing on an LED bar | It has no dimmer channel — set a colour first |
| A timed scene never happened | No master deck / beat grid, the scene was deleted, or the Launchpad was unplugged |
| Strobe pad refused | Disable rapid flashing is on |
| Identify refused | Arm the output; release blackout |
| Mappings don't react | REACT off, reactive master at 0, the source is silent (faded out / other side of the crossfader in "audience hears" mode), or the fixtures are overridden (OVR → OVERRIDE release) |
| A stem mapping shows FALLBACK | Stems not prepared for the playing deck → PREP (Stem Reactive) or *Prepare stems* |
| The Director does nothing | Manual mode, HOLD on, the track opted out of automation, or the permissions don't allow it (a brightness effect also needs brightness) |
| A template show does nothing | Its roles aren't mapped yet → Library → Remap |
| A show / clip shows ⚠ missing | A scene, preset, pattern or mapping it uses was deleted or not imported → pick a replacement, or re-import with scenes / presets |
| The show plays but the lights don't change | The transport says PREVIEW → GO LIVE. Or the tracks' fixtures are overridden (OVR), or their capability is incompatible (Remap shows it) |
| A clip pad flashes amber and never plays | It waits for its launch timing on the master deck's beat; press again to cancel |
| Phrase changes land in the wrong place | Mark the phrase anchor on the beat grid (otherwise the phrase grid is estimated) or change the phrase length |
