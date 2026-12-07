# Novation Launchpad MK2 — Protocol Reference (as used by Donkey Billabong DJ)

Source: **Launchpad MK2 Programmer's Reference Manual v1.03** (Focusrite, FFFA001298-03), from
downloads.novationmusic.com → Launchpad MK2. Page numbers refer to that manual. Implementation:
`src/controllers/launchpad/mk2.ts` (pure encode/decode) and `src/controllers/launchpad/Mk2Driver.ts`.

> Only the **MK2** (2015–2016 model, 64 RGB pads, round top/side buttons) is supported. The Launchpad (original),
> S, Mini, Pro, X and MK3 models use different SysEx headers, layouts and colour commands — they are recognised by
> port name and reported as unsupported; nothing model-specific is sent to them.

## Hardware

* 8 × 8 RGB pads (not velocity sensitive: press = note-on velocity 127, release = note-on velocity 0, p.5).
* 8 round buttons on top: **Up, Down, Left, Right, Session, User 1, User 2, Mixer** (CC 104–111, p.7–8).
* 8 round scene buttons down the right-hand side (notes, like the pads).
* USB MIDI in/out, class compliant. No aftertouch.
* LEDs: 128-colour palette, flashing, pulsing, and full RGB (6 bits per channel) via SysEx.
* **No brightness command** — the app scales RGB values in software.

## Session layout (layout 00h) — the only layout the app uses

```
  104 105 106 107 108 109 110 111          ← top row: CC, channel 1 (any channel in User layouts)
 ┌───────────────────────────────┐
 │ 81  82  83  84  85  86  87  88 │ 89      ← side buttons: notes 89, 79 … 19
 │ 71  72  73  74  75  76  77  78 │ 79
 │ 61  …                      68 │ 69
 │ 51                          58 │ 59
 │ 41                          48 │ 49
 │ 31                          38 │ 39
 │ 21                          28 │ 29
 │ 11  12  13  14  15  16  17  18 │ 19
 └───────────────────────────────┘
```

note = 10 × (row from the bottom) + column; bottom-left 11, top-right 88 (p.6–7, figures 3–4). The app's own
coordinates count rows from the **top** (row 1 = notes 81–88), so `note = (8 − row) × 10 + col + 1` (0-based).
Session layout uses **MIDI channel 1** (p.8). User 1/User 2 use the bootloader-selected channel (6–8 / 14–16, p.4).

## Messages used

| Purpose | Bytes | Manual |
|---|---|---|
| SysEx header | `F0 00 20 29 02 18 …` | p.15 |
| Device Inquiry (all IDs) | `F0 7E 7F 06 01 F7` | p.10, p.16 |
| Inquiry reply | `F0 7E <id> 06 02 00 20 29 69 00 00 00 <fw ×4 digits> F7` (product byte 69h–78h with the bootloader device ID) | p.10, p.4 |
| Select layout | `F0 00 20 29 02 18 22 <layout> F7` — 00 Session, 01 User 1, 02 User 2, 03 reserved, 04 Volume, 05 Pan | p.6 |
| All LEDs one palette colour | `F0 00 20 29 02 18 0E <colour> F7` (0 = all off) | p.11 |
| RGB LEDs | `F0 00 20 29 02 18 0B (<LED> <R> <G> <B>)×≤80 F7`, values 0–63 | p.12, p.15 |
| Static palette colour | note-on ch1 `90 <note> <colour>` / top row `B0 <cc> <colour>` | p.5, p.8 |
| Flash | ch2 `91 <note> <colour>` — alternates with the current ch1 colour; stop with a ch1 message | p.9 |
| Pulse | ch3 `92 <note> <colour>`; stop with a ch1 message | p.10 |
| MIDI clock | `F8`, 24 per beat, 40–240 BPM (default 120) — sets the flash/pulse rate | p.12 |

LED indices for SysEx are the Session-layout note numbers, top row 104–111, regardless of the current layout (p.11).

### How the app drives the LEDs

* Static colours → **RGB SysEx**, all changed LEDs batched into one message (≤ 80 per message), with brightness scaling.
* Flashing → ch1 off, then ch2 palette colour (flashes colour/off). Pulsing → ch3 palette colour.
  The palette colour is the nearest entry to the wanted RGB (table sampled from the manual's figure 2,
  `palette.ts`) — flashing/pulsing LEDs can only use palette colours, so they may differ slightly from static ones.
* Leaving flash/pulse → a ch1 message first, then the new colour.
* Without SysEx (permission refused) and with "trust the port name" on, static colours fall back to palette notes.
* Only changed LEDs are sent; frames at most every 20 ms (the LED engine itself produces ≤ 30 frames/s).

### Identity and layout

1. Port name matches `/launchpad\s*mk\s*2/i` → the MK2 driver takes the port.
2. Device Inquiry sent; the unit is driven only after a reply with Novation ID `00 20 29` and product `69h–78h`.
   No reply within 1.5 s → "identity not confirmed", the unit stays idle (Settings can trust the port name).
3. Select Session layout, all LEDs off, then the current profile's LEDs.
4. Notes arriving on any channel other than 1 mean a User layout is active → Session layout is selected again
   (rate-limited to once per second) and the LEDs are re-sent.

The manual does not say that pressing Session/User 1/User 2/Mixer changes the layout on its own; they send CC
108–111 to the host. The layout guard above covers it either way.

## Known hardware limitations

* Not velocity sensitive — the Sampler gets velocity 127 for every pad.
* No brightness command — brightness is software RGB scaling; palette (flash/pulse) colours follow it approximately.
* Flash/pulse timing comes from the unit (120 BPM default) or from MIDI clock; MIDI clock sets tempo, not phase.
  Phase 2A investigation: the manual (p.12) describes MIDI clock only as a tempo source and documents no MIDI
  Start (FAh), Stop or Song Position handling, so the start of the unit's flash/pulse cycle can't be aligned to a
  beat or downbeat from the host. The app sends its clock pulses beat-aligned (every 24th pulse on a heard beat,
  timestamped ahead, re-derived after seeks/jumps) — that keeps the tempo exact and the offset constant, but the
  offset itself is the unit's. For beat/downbeat-exact blinking use **Software** beat lighting (the app schedules
  LED changes on the master beat grid). Not tested by eye on hardware yet (checklist G12).
* With several MK2 units the Windows port names are numbered ("2- Launchpad MK2"); one unit drives the profile
  engine (Settings → Launchpad → Device), the others stay dark.
* The bootloader (hold Session + User 1 + User 2 + Mixer while plugging in) can change the device ID; the app
  accepts any MK2 device ID.
* The MK2's own fader layouts (04h volume, 05h pan) are **not** used: they change the grid layout and would invalidate
  pad mappings. Phase 2C mixer faders are ordinary pads in Session layout (`src/core/mixer/virtualFader.ts`).
* Pad meters (Phase 2C) refresh at 10–30 fps; only LEDs that changed are sent, batched ≤ 80 per RGB SysEx (0Bh).
  Measured in simulation with all eight meters moving: ≈ 184 bytes/s (11.5 messages/s); nothing while levels are
  steady. Not yet observed on the unit (checklist I12–I13).
