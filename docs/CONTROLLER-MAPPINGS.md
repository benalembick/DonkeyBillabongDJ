# Controller Mappings

## Pipeline

```
Mixxx *.midi.xml ──► MixxxImporter ──┐
Built-in TS profile ─────────────────┼──► ControllerMapping (dbdj.controller-mapping/1, JSON)
Mapping editor (Phase 4) / JSON file ┘                │
                                                      ▼
Web MIDI message ──► MappingRuntime ──► CommandBus (deck1.play …) ──► DJ Engine
                          ▲                                              │
                          └────────── LED feedback (getFeedback) ◄───────┘
```

## Normalised format (`src/controllers/mapping/schema.ts`)

```jsonc
{
  "schema": "dbdj.controller-mapping/1",
  "id": "pioneer-ddj-sb",
  "name": "Pioneer DDJ-SB",
  "match": { "portNamePatterns": ["DDJ[- ]?SB(?![0-9])"] },     // regex vs MIDI port name
  "provenance": { "source": "...", "license": "...", "authors": [...] },
  "controls": [ { "id": "deckA.play", "label": "Play/Pause A", "kind": "button", "section": "deckA", "short": "PLAY A" } ],
  "inputs": [
    { "control": "deckA.play", "midi": { "type": "note", "channel": 1, "note": 11 }, "action": "deck1.play" },
    { "control": "deckA.tempo", "midi": { "type": "cc14", "channel": 1, "msb": 0, "lsb": 32 }, "action": "deck1.tempo", "encoding": "absolute" },
    { "control": "deckA.jog", "midi": { "type": "cc", "channel": 1, "cc": 33 }, "action": "deck1.jog.ring", "encoding": "relative-offset64" },
    { "control": "deckA.filter", "midi": { "type": "cc14", "channel": 7, "msb": 23, "lsb": 55 }, "action": "mixer.channel1.gain", "modifier": "shift" }
  ],
  "outputs": [ { "feedback": "deck1.playing", "midi": { "type": "note", "channel": 1, "number": 11 }, "on": 127, "off": 0 } ],
  "hints": { "jogTicksPerRevolution": 720 }
}
```

- MIDI channels are **1-based**.
- `encoding`:
  - `button` (default for notes);
  - `absolute` (default for CC, CC14 and pitchbend; scaled to 0..1);
  - `relative-offset64` (value − 64, used by Pioneer jogs);
  - `relative-twos-complement` (browse encoders);
  - `relative-signed-bit`.
- Optional per-binding fields: `invert`, and `scale` for relative encodings.
- `modifier`: bindings carrying a modifier win while it is held; otherwise only modifier-less bindings apply. The mapping itself defines the modifier via an input bound to `modifier.shift`.
- 14-bit values are dispatched when the LSB arrives. Pioneer always sends the MSB first.

## Pioneer DDJ-SB

Source: `src/controllers/profiles/pioneer-ddj-sb.ts`. Export it as JSON from Settings → "Export mapping".

**Provenance:** the MIDI numbers, LED scheme and layers come from Mixxx's `Pioneer-DDJ-SB.midi.xml` and `Pioneer-DDJ-SB-scripts.js`. Their authors are Joan Ardiaca Jové, building on wingcom and Hilton Rudham, and the script header declares the **MIT licence**. We don't copy or run Mixxx code. The behaviour (jog, cue, shift) is implemented independently in our engine, and the mapping is our own data file with attribution.

| Area | MIDI layout (channel is 1-based) |
|---|---|
| Deck A / B buttons | Notes on ch 1 / 2: PLAY 0x0B, CUE 0x0C, SYNC 0x58, KEY LOCK 0x1A, VINYL 0x17, SHIFT 0x3F, HP CUE 0x54. Shifted variants: 0x47, 0x48, 0x5C, 0x60 (tempo range), 0x4E, 0x68 |
| Tempo, EQ, fader | 14-bit CC on ch 1 / 2: tempo 0x00/0x20, HI 0x07/0x27, MID 0x0B/0x2B, LOW 0x0F/0x2F, fader 0x13/0x33 |
| Jog | CC on ch 1 / 2, relative, centre 0x40: ring 0x21, platter 0x22/0x23, SHIFT ring 0x26, SHIFT platter 0x1F. Touch notes 0x36 / 0x35 / 0x67 |
| Global (ch 7) | Crossfader CC14 0x1F/0x3F; HP mix 0x05/0x25; FILTER A/B 0x17/0x37 and 0x18/0x38 (SHIFT gives gain, since there is no trim knob); browse CC 0x40 (two's complement), SHIFT browse 0x64; push 0x41 / 0x42; LOAD A/B notes 0x46 / 0x47 |
| Pads (ch 8 = A, ch 9 = B) | Mode chosen in hardware. HOT CUE 0x00–0x03 (5–8: 0x40–0x43), SHIFT adds 0x08 (clear). AUTO LOOP 0x10–0x13 / 0x18–0x1A, rolls 0x50–0x5B. MANUAL LOOP 0x20–0x23, 0x28 / 0x29 / 0x2B, kills and mute 0x60–0x63. SAMPLER mode drives **STEMS**: 0x30–0x33 = vocals / drums / bass / instruments mute, SHIFT (0x38–0x3B) = solo, LEDs lit while the stem is audible; 0x70–0x7B (sampler load/eject) not implemented |
| FX (ch 5 / 6) | Buttons 0x47–0x49 (SHIFT 0x63–0x65), knob CC14 0x06/0x26, SHIFT knob 0x00/0x20 |
| LEDs | Send the same note back: 0x7F on, 0x00 off. Pad LEDs are on ch 8 / 9 at the pad's note |

**Needs hardware confirmation** (tracked in the test matrix):

- whether deck B's SHIFT is `0x91 0x3F`;
- which of the 0x35 and 0x36 touch notes fires;
- jog ticks per revolution;
- tempo slider direction;
- whether the controller's 4 output channels are visible to Chromium.

## Four decks: deck layers and soft takeover

The DDJ-SB has two channels and no dedicated deck 3/4 buttons. In **4 DECK** mode each side switches between two decks:

| Side | Decks |
|---|---|
| Left | A ↔ C |
| Right | B ↔ D |

Each side switches with SHIFT + KEY LOCK (printed **TEMPO RANGE**, note `0x60` on channel 1/2). This is the same message Mixxx's 4-deck DDJ-SB mapping uses (`deckToggleButton`). LED `0x60` lights while the side is on deck C/D. In 2 DECK mode the button stays TEMPO RANGE.

- **Mappings describe hardware.** The left side's controls stay bound to `deck1.*` / `mixer.channel1.*`, the right side's to `deck2.*` / `mixer.channel2.*`. `src/controllers/layers.ts` rewrites them to the selected deck at run time, and rewrites LED feedback keys the same way.
- **Globals are never routed:** crossfader, headphone mix, browse, the two FX units and the sampler.
- **Pad banks are separate MIDI notes,** so layers and banks are independent.
- **`fourDeckAction`:** an optional `InputBinding` field giving the action used in 4 DECK mode, when Settings → "SHIFT + KEY LOCK switches deck layers" is on.
- **Layer actions:** `controller.layer.left.toggle`, `controller.layer.left.deck1`, `controller.layer.left.deck3` and the right-side equivalents. Map them from any controller, bind them to keys (defaults Ctrl+Shift+1 / Ctrl+Shift+2), or use the on-screen selectors in the four-deck bar.
- **Held buttons:** a release goes to the deck its press went to.
- **Soft takeover** (`src/controllers/softTakeover.ts`) applies to every absolute control: faders, knobs, the tempo slider, the crossfader and FX knobs.
  - **When a control waits:** after a layer switch, after the value changed elsewhere (mouse, Auto DJ, Transition Lab…) and after a reconnect.
  - **When it takes over:** within the pickup tolerance, or when it moves across the value.
  - **Modes:** Pickup (default), Relative scaling, Off (Settings → Four decks).
  - **On screen:** ghost needles and markers show where the hardware is.
- The MIDI monitor shows the routed action when a layer changed it.

## Mixxx import (compatibility layer)

Use Settings → Controllers → "Import Mixxx mapping (.xml)". The importer:

1. parses `<controls>` and `<outputs>` (with fast-xml-parser);
2. translates exact `(group, key)` pairs through `mixxxControlMap.ts`. This covers `[ChannelN]`, `[Master]`, `[Playlist]`, `[Library]`, `[SamplerN]`, `[EffectRack1_EffectUnitN]`, `[QuickEffectRack1_[ChannelN]]` super1 and `[EqualizerRack1_[ChannelN]_Effect1]` parameter1–3;
3. handles `<script-binding/>` controls by inferring from the function name (e.g. `jogRingTick` → `jog.ring`, `hotCueButtons` → `hotcue.N` numbered by MIDI order, `…MSB`/`…LSB` pairs → `cc14`). Each is marked `confidence: "heuristic"`;
4. applies `<fourteen-bit-msb/lsb>`, `<selectknob/>`, `<spread64/>`, `<invert/>` and `<button/>`;
5. reports every control it could not translate, and warns about script-only LED feedback.

Scripts are never executed. The DDJ-SB result is 183/220 controls translated, all matching the built-in mapping. Imported mappings take priority for matching ports and can be downloaded as dbdj JSON.

## Adding a controller

1. Plug it in and open **MIDI monitor**. Unmapped devices still appear there.
2. Either import its Mixxx mapping, or copy `pioneer-ddj-sb.ts` into a new profile and register it in `createApp.ts` (`mappings: [...]`).
3. Add a `match.portNamePatterns` regex from the port name shown in Diagnostics.
4. Run `npm test`. The integrity tests apply to all built-in profiles once they're added to `tests/mapping.test.ts`.
5. Use the **Controller test** tab to verify every control, then copy the report.

## Debugging MIDI

- **MIDI monitor**: device, type, channel, control number (dec/hex), value, and the command triggered, e.g. `CC 34 → deck1.jog.platter`.
- **Live controller events**: friendly lines such as `PLAY A`, `JOG A +4`, `TEMPO A +1.7%`, `EQ HIGH A 64`, `PAD A1 · Hot cue 1 A`. Messages with no binding show as **UNMAPPED** with their raw bytes.
- **Diagnostics**: MIDI availability, messages per second, device list, mapping in use, and whether an output (LED) port was found.
- In devtools, `window.dbdj` exposes the service graph, e.g. `dbdj.bus.send("deck1.play")`.

## Device drivers (Launchpad MK2)

Controllers that need more than a declarative mapping — identity handshake, SysEx, RGB LEDs, their own profiles —
plug into `ControllerManager` as a `DeviceDriver` (`src/controllers/devices.ts`). A port that matches a driver is
handed to the driver's session instead of a `MappingRuntime`; discovery, hot-plug and the MIDI monitor stay shared,
and a mapping forced onto a port by the user still wins. The first driver is the Novation Launchpad MK2
(`src/controllers/launchpad/`): see [docs/architecture/launchpad-performance-integration.md](architecture/launchpad-performance-integration.md)
and [docs/hardware/launchpad-mk2.md](hardware/launchpad-mk2.md). Launchpad pad actions dispatch the same catalogue
actions as this mapping format (`deck1.hotcue.3`, `deck2.beatloop.4`, `sampler.pad12.play`…), so both controllers
always agree. MIDI access is requested with SysEx (falls back to no SysEx if refused; mappings never need it).

## Performance actions (Phase 2A) — available to every mapping

New catalogue actions, usable from any mapping, keyboard shortcut or future MIDI Learn (the built-in DDJ-SB mapping is
unchanged — nothing was rebound automatically):

| Action | Behaviour |
|---|---|
| `deckN.beatjump.forward.<1,2,4,8,16,32>` / `deckN.beatjump.back.<…>` | Beat jump on the grid (button; the release matters only with SLIP + "slip beat jumps") |
| `deckN.beatjump.forward` / `.back`, `deckN.beatjump.size.halve` / `.double` | Jump by the deck's jump size (default 4) and change it |
| `deckN.slip` | SLIP mode on/off (was catalogued but unimplemented) |
| `deckN.quantize` | QUANTIZE on/off (rolls and auto loops start on the grid; default on) |
| `deckN.performance.exit` | End roll, slip (returning) and loop |
| `deckN.beatloop.roll.<size>` (existing) | Beat roll — now with stacked sizes and a shared slip shadow |
| `deckN.fx.<echo,delay,reverb,flanger,phaser,filter,bitcrusher,distortion,gate,roll>` | Effect on this deck while held (FX units, borrowed slot restored) |
| `deckN.fx.<type>.toggle`, `deckN.fx.off` | Latch an effect on/off; all effects on the deck off |

New LED feedback keys: `deckN.slip`, `deckN.slipping`, `deckN.quantize`, `deckN.roll`, `deckN.fx.<type>`,
`deckN.grid.reliable`, `deckN.performance.blocked`.

Disconnect safety: when a mapped controller's port disappears, ControllerManager now sends the release of every
button still held on it (rolls, hot cue previews, CUE, jog touch), so nothing momentary sticks.

## Stem actions (Phase 2B) — available to every mapping

| Action | Behaviour |
|---|---|
| `deckN.stem.<s>.mute` / `.unmute` / `.solo` (toggle, several allowed) / `.unsolo` / `.restore` / `.gain.reset` | Quantised by the deck setting (Stem Blend panel; default next beat) |
| `deckN.stem.<s>.hold` | Momentary isolation while held (always immediate; released if the controller disconnects) |
| `deckN.stem.<s>.fx.<echo,delay,reverb>` (hold) / `.toggle` | Send effect on that stem only |
| `deckN.stems.restore` / `.prepare` / `.cancel` | All stems back · start separation now · cancel queued stem actions |
| `stems.swap.<ab,cd>.<s>.<a,b,both,none>` | Which deck of the pair supplies the stem (quantised by the pair setting; both decks change together) |
| `stems.blend.<ab,cd>.<preset>` | Built-in blend presets (custom presets: Launchpad pads and the Stem Blend panel) |
| `stems.swap.<ab,cd>.cancel` | Cancel queued swaps for the pair |

`<s>` = vocals, drums, bass, instruments. The existing `deckN.stem.<s>.toggle` / `.isolate` / `.volume` (used by the
DDJ-SB STEMS pad mode) are unchanged and immediate. Feedback keys: `deckN.stem.<s>` (audible), `deckN.stem.<s>.solo`,
`deckN.stem.<s>.fx.<type>`.

## Mixer actions (Phase 2C) — available to every mapping

| Action | Behaviour |
|---|---|
| `mixer.channelN.pan` (absolute) | Stereo balance, 0 = full left, 0.5 = centre (±2 % detent), 1 = full right. Soft takeover applies |
| `mixer.channelN.pan.reset` / `.pan.left` / `.pan.right` | Centre · step to the next virtual-fader position (sixths either side of centre) |
| `mixer.channelN.eq.reset` / `.eq.high.reset` / `.eq.mid.reset` / `.eq.low.reset` | Flat (and kill off); takes the band over from Auto EQ like any manual EQ input |
| `mixer.channelN.filter.reset` | Filter open |
| `mixer.channelN.volume.up` / `.volume.down` | Channel fader one step on the 8-step scale (−∞ … −3, 0 dB); never above 100 % |
| `mixer.crossfader.center` | Crossfader to the middle |
| `fx.unitN.reset` | Releases performance/stem effects on the unit (borrowed slots restored), then all slots off, level and parameters to default |
| `mixer.sampler.volume` (absolute) | Sampler pad volume, max 100 % from controllers |
| `mixer.looper.volume` (absolute) / `mixer.looper.mute` | Live Looper output level / mute |
| `mixer.vocal.monitor.level` (absolute) / `mixer.vocal.monitor.off` | Vocal Studio monitor level / monitoring OFF (never switches it on) |

The DDJ-SB mapping is unchanged. The Launchpad mixer profiles reach the same state through the shared mixer
registry (`src/core/mixer/`): deck controls dispatch exactly these catalogue actions.

## Lighting performance actions (Phase L1) — available to every mapping

| Action | Behaviour |
|---|---|
| `lighting.blackout.on` / `.off` | Blackout on (stays on) / release. `lighting.blackout` (toggle) is unchanged |
| `lighting.output.arm` / `.disarm` | Start / stop transmitting DMX (disarm: one dark frame with exit behaviour "DMX output → 0") |
| `lighting.freeze` | Hold the current look on/off (blackout and the master still apply) |
| `lighting.master.up` / `.down` | Grand master ±5 % (never above the maximum output) |
| `lighting.manual` · `lighting.release` · `lighting.release.all` | Manual override on/off · give the selection / everything back to the desk and sound-to-light |
| `lighting.preview` · `lighting.preview.apply` | Preview on/off (changes never reach the fixtures) · make the previewed look live |
| `lighting.select.all` · `lighting.select.clear` · `lighting.group.bank.next` / `.prev` | Selection and group banks |
| `lighting.groupN.select` / `.toggle` / `.mute` / `.dimmer` (absolute) | Group **pad** N (1–64 since Phase L2, the pad number set per group — not list order) |
| `lighting.dimmer` (absolute) · `.up` / `.down` | Level of the selection |
| `lighting.rgb.red` / `.green` / `.blue` (absolute) | One colour component of the selection |
| `lighting.colour.<id>` | 32 built-in colours (red, orange, amber, … deep-blue, uv-purple, off) |
| `lighting.palette.<id>` | 14 built-in palettes (warm, cool, pastel, neon, sunset, ocean, fire, ice, tropical, underground, festival, warm-ambient, cool-ambient, monochrome) |
| `lighting.sceneN` (1–128 since Phase L2) · `lighting.scene.next` / `.prev` / `.restore` | Launch scene pad N (at the launch timing) · step · restore the previous look |
| `lighting.fixtureN.select` · `lighting.fixtureN.dimmer` (absolute) | *(Phase L2)* Fixture **pad slot** N (1–128; stable when fixtures are added / removed) |
| `lighting.param.<id>` (absolute) | *(L2)* white, amber, uv, colorTemp, pan, tilt, movementSpeed, zoom, focus, iris, frost of the selection — only fixtures whose definition documents it; pan / tilt only on calibrated heads |
| `lighting.fx.<effect>` · `lighting.fx.stop` / `.stop.all` / `.direction` | *(L2)* Toggle an effect on the selection (34 effects, e.g. `pulse`, `chase`, `rainbow`, `circle`) · stop · reverse the focused effect |
| `lighting.fx.set.<setting>` (absolute) | *(L2)* Focused effect's speed, intensity, spread, phase, min, max, fadeIn, fadeOut, size |
| `lighting.fxpresetN` · `lighting.positionN` (1–64) | *(L2)* Effect preset pad N (toggle) · moving-head position preset N (recall) |
| `lighting.move.centre` / `.park` / `.stop` | *(L2)* Calibrated heads to centre / park · stop movement effects and hold |

### Phase L3 — music-reactive lighting and the Lighting Director

These actions drive the shared `IntelligentLighting` controller, the same one used by the six L3 Launchpad profiles and
by Lighting → Performance.

| Action | Behaviour |
|---|---|
| `lighting.reactive.toggle` / `.enable` / `.disable` | Reactive mappings on / off. Nothing reacts at start-up. |
| `lighting.reactive.add` | Add the selected band → parameter as a mapping on the selection |
| `lighting.reactive.mapping.next` / `.prev` / `.toggle` | Focus a mapping · switch the focused mapping on / off |
| `lighting.reactive.source.<id>` | Audio source: `master`, `deck0`–`deck3`, `masterDeck`, `dominant`, `combined`, `studio` (Sampler + Production bus), `looper`, `mic`. Headphone cue audio is never a source. |
| `lighting.reactive.band.<id>` | Select a band: `sub`, `bass`, `lowMid`, `mid`, `upperMid`, `presence`, `high`, `air` |
| `lighting.reactive.stem.<id>` | `vocals` / `drums` / `bass` / `instruments` → all fixtures, on / off. Uses existing stems only. |
| `lighting.reactive.set.<key>` (absolute) | The focused mapping's sensitivity, intensity, attack, release, smoothing, threshold, output / input range and priority, plus the Director's movement and the reactive master |
| `lighting.reactive.presetN` (1–16) | Add mapping preset N (built-ins first, then yours) to the selection |
| `lighting.reactive.stems.prepare` | Prepare stems for the master deck, using the existing STEMS service |
| `lighting.director.mode.<mode>` | `manual`, `suggest`, `assisted`, `automatic`. Never arms output, leaves preview or clears blackout. |
| `lighting.director.styleN` (1–16) | Choose Director style N (built-ins, then yours) |
| `lighting.director.accept` / `.reject` / `.next` | Act on the current suggestion (Suggest mode) |
| `lighting.director.hold` / `.release` | Hold the current look · release all automation |
| `lighting.director.energy` (absolute) | Energy target, from calm through "as measured" to hot |
| `lighting.structure.section.<label>` · `lighting.structure.apply.<label>` | Select a musical section · apply its look now |
| `lighting.structure.confirm` | Correct the section at the playhead to the selected one (saved with the track) |
| `lighting.show.play` / `.stop` / `.restart` | *(Phase L4)* Lighting show transport: play / pause · stop (its looks are released) · restart. Never starts, stops or seeks a DJ deck |
| `lighting.show.section.next` / `.prev` · `lighting.show.loop` | Jump section (queued to the bar) · loop the current section on / off |
| `lighting.show.preview` · `lighting.show.golive` | Hear the show in the isolated preview ↔ live · the explicit go-live step |
| `lighting.showN` (1–16) | Load show N (library order, templates excluded) — stopped, on its current target |
| `lighting.patternN` (1–16) · `lighting.pattern.stop.all` · `lighting.pattern.intensity` (absolute) | Launch / stop pattern pad N (its launch timing) · stop all · live intensity of patterns and clips |
| `lighting.sequencer.page.next` / `.prev` / `.play` / `.undo` / `.redo` | Step sequencer page · launch / stop the focused pattern · Show Studio undo / redo |
| `lighting.clip.rowN` (1–8) · `.stop.all` · `.rows.up` / `.down` · `.tracks.left` / `.right` · `.rehearse` | Clip launcher: launch a row (in the current bank) · stop all · bank · rehearse in preview ↔ live |
| `lighting.automation.page.next` / `.prev` / `.clear` | Lighting automation: page the focused lane · clear it (press twice) |
| `lighting.recording.arm` / `.capture` / `.overdub` / `.replace` / `.automation` / `.stop` / `.recent` / `.marker` / `.save` / `.discard` | Lighting performance recorder (semantic actions only; never DMX, arming, blackout or safety changes). Replace and discard need a second press. Separate from DJ `recording.toggle` |
| `lighting.override.release` / `.release.all` / `.hold` | Hand the selection, or everything, back to automation · hold the selection manually |

**Phase L5 (Launchpad pad actions only, not catalogue actions).** These are used by the six hybrid profiles: DJ + Lighting Performance, Auto DJ + Lighting, Stems + Lighting, Transition + Lighting, Set Lighting Performance and Hybrid Creative Performance. They sit in the *Hybrid DJ + lighting* category, on selector page 6.

| Pad action | What it does |
| --- | --- |
| `autodj.transport` | Auto DJ HOLD (pause automatic transitions; the decks keep playing) · RESUME · MIX NOW |
| `autodj.stop` | Stop Auto DJ. **Modifier-only** (Mixer + pad); never a plain press |
| `autodj.setting` | Transition style, length, Auto EQ, prepared transitions (the Auto DJ panel's settings) |
| `djlight.control` | DJ lighting on / off · triggers · rehearsal · transition lifecycle status · transition **lighting** hold / resume / release / finish (never the audio) |
| `djlight.mode` / `.preset` / `.focus` | Auto DJ lighting mode · lighting transition preset · deck lighting focus |
| `setlight.track` | Readiness LED of the playing / next Auto DJ track's lighting. Press loads its show stopped; Mixer + press loads it into the preview. It never starts a deck or a set |

Side button 8 is lighting BLACKOUT on every hybrid profile. It affects lighting only: deck, stem and sampler pads keep working. The DDJ-SB factory mapping is unchanged.

**Phase L6 profiles:** Pixel Display, Pixel Artist, Pixel Animator, Virtual Stage Control and Audio-Visual Performance. They dispatch shared `pixel.*`, `stage.*`, `mixrec.*` and `performance.*` commands; they do not create another MIDI connection. Pixel Display is an explicit decorative takeover, Pixel Artist uses hybrid ownership, and exit/stop restores ordinary feedback. Side button 8 remains lighting blackout where applicable and never stops recording or decks.

All of them act on the selection of the shared `LightingPerformance` controller (default: all fixtures), skip fixtures owned by
sound-to-light unless manual override is on, and can't light anything during blackout or while the output is disarmed. The
DDJ-SB factory mapping is unchanged; map these with MIDI Learn if you want them on the DDJ-SB.
