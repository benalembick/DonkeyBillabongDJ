# PES Intelligence Tech PES000-RG / RGY / RGB-MOTOREIGHTM01 — source-derived fixture specification

**Phase LS0 · status: PROVISIONAL · virtual-only · nothing here has been verified on hardware.**
Written 2026-12-20 from the two-page scan `DMX Config - Laser.pdf` (supplied by the user) and two photographs of the user's rig
(`IMG_7682.jpeg`, `IMG_7683.jpeg`). No command has been sent to any laser. This document is a transcription plus an explicit
list of what the manual does **not** say. Where the manual is silent, this document is silent; it never fills gaps.

---

## 1. What the source material is

| Item | Observation |
|---|---|
| Source | Two scanned pages, English (machine-translated style), title "PES000-RG, RGY, RGB-MOTOREIGHTM01 Serials Manuel" (sic), publisher "PES Intelligence Tech". |
| Page footer | Chinese text **四头步进**, visible at the foot of page 2. Reading: "four-head stepping" (four heads, stepper-motor scanning). This is the reader's translation, **not stated in the English text** → unverified. |
| Photographs | A black rack-style unit on the bar with **four apertures** in a row, a front label reading "LASER SHOW SYSTEM" and a CE mark. Model/serial text is not legible at the photo resolution. The photos do not prove the unit is the PES000 model. |
| Missing | No laser class, optical power, wavelengths, beam divergence, interlock, key switch, remote-interlock connector, scan-fail protection, safety label, power rating, DMX connector pinout, start-up behaviour, or regulatory declaration appears in the pages supplied. The photo shows a CE mark only. |

## 2. Transcribed general specification

| Manual text (verbatim spelling) | Interpretation | Status |
|---|---|---|
| "Control signal: international standard DMX-512" | DMX512-A style input | as stated |
| "Control mode: DMX-512 controls the auto mode, volume mode and master+slave mode" | DMX can select auto / sound ("volume") / master-slave behaviour | as stated; semantics unverified |
| "Laser patterns: 25 types" | 25 built-in patterns | as stated; no list, no geometry |
| "Laser color: green and red" | The RG variant is red + green. RGY / RGB variants exist by model name | as stated; which variant the user owns is **unknown** |
| "Scan system: step motor" | Stepper-motor scanners | as stated |
| "Scan degree: ±25 degree" | ±25° mechanical or optical scan angle, per axis? | **ambiguous** (mechanical vs optical, one axis vs both, per head) |

## 3. Address / mode DIP-switch table (page 1)

"Binary code (ON)" column, switches 1–10:

| # | Mode | Switches |
|---|---|---|
| 1 | DMX-512, slave | 1–9 set the address of the lighting; 10 ON |
| 2 | Volume (sound) and master mode | 1–10 OFF |
| 3 | Auto running and master mode | 1 ON, 2–10 OFF |
| 4 | Square testing | 9 ON, others OFF |
| 5 | Dots testing | 8 and 9 ON, others OFF |

The manual does not say whether switches 1–9 are a binary address (1,2,4…256) or something else, nor how DMX start address maps
to channel 1. The app must not assume either; the user sets the physical switches.
Modes 4 and 5 are factory "test" patterns selected by hardware switches only; the app must never try to select them.

## 4. DMX channel tables

Two tables exist. They are titled differently:

* "**RGY、RGB, DMX-512 channel function**" — nine channels (page 1–2). Called **multicolour (9-ch)** in this project.
* "**monochrome DMX-512 Channel function**" — eight channels (page 2). Called **monochrome (8-ch)** in this project.

> **Ambiguity A1 — which table applies to a two-colour RG unit?** The manual's title lists RG, RGY and RGB, but the tables are
> headed "RGY, RGB" (9-ch) and "monochrome" (8-ch). An **RG** unit (red + green, as the spec line states) matches neither heading
> literally. The user's physical unit therefore cannot be assigned to a table from the manual alone.
> The fixture profile must carry **both** modes and the user must select one; neither is assumed.

### 4.1 Multicolour (9-channel) table, verbatim

| Ch | DMX range | Manual text |
|---|---|---|
| CH1 | 0~64 | Laser turn off |
| | 64~127 | Pattern control |
| | 128–191 | Auto running |
| | 192–255 | Volume control |
| CH2 | 0~255 | Pattern select |
| CH3 | 0~127 | Rotary degree select |
| | 128~191 | Clock rotary speed select |
| | 192~255 | Clock vise rotary speed select |
| CH4 | 0~127 | Horizontal change select |
| | 128~255 | Horizontal change speed select |
| CH5 | 0~127 | Vertical change select |
| | 128~255 | Vertical change speed select |
| CH6 | 0~127 | Horizontal position select |
| | 128~255 | Horizontal movement speed select |
| CH7 | 0~127 | Vertical position select |
| | 128~255 | Vertical movement speed select |
| CH8 | 0~63 | Fixed size |
| | 64~127 | Min~max speed select |
| | 128–191 | Min~max speed select |
| | 192–255 | Size zooming speed select |
| CH9 | 0~127 | Color select |
| | 128~255 | Color change select |

### 4.2 Monochrome (8-channel) table, verbatim

| Ch | DMX range | Manual text |
|---|---|---|
| CH1 | 0~63 | Laser closing |
| | 64~127 | Pattern control mode |
| | 128–191 | Self-propelled model |
| | 192–255 | Audio Mode |
| CH2 | 0~255 | Pattern selection |
| CH3 | 0~127 | Rotation angle selection |
| | 128–191 | Positive rotation speed selection |
| | 192–255 | Counter rotating speed selection |
| CH4 | 0~127 | Horizontal flip position selection |
| | 128~255 | Horizontal flip speed selection |
| CH5 | 0~127 | Vertical flip position selection |
| | 128~255 | Vertical flip speed selection |
| CH6 | 0~127 | Horizontal position selection |
| | 128~255 | Horizontal movement speed selection |
| CH7 | 0~127 | Vertical position selection |
| | 128~255 | Vertical movement speed selection |
| CH8 | 0~63 | Fixed size |
| | 64–127 | Low speed selection |
| | 128–191 | Speed selection from large to small |
| | 192–255 | Size scaling speed selection |

(There is no CH9 and no colour channel in the monochrome table.)

### 4.3 Comparison against the user's preliminary mapping

| Ch | Preliminary mapping (brief §4.1) | Manual supports it? |
|---|---|---|
| CH1 | Operating mode and blackout | Yes: 4 ranges = off / pattern (DMX) / auto / sound. "Off" is the fixture's own off state, **not** a verified safety function |
| CH2 | Pattern selection | Yes, 0–255; boundaries unknown |
| CH3 | Rotation angle and speed | Yes: 0–127 angle, 128–191 one direction, 192–255 the other |
| CH4/CH5 | Horizontal / vertical "transformation or flip" | Mono says "flip"; multicolour says "change". **The words differ**; whether this is a flip, a mirror or a distortion is unverified |
| CH6/CH7 | Position and movement | Yes: lower half position, upper half movement speed |
| CH8 | Size and zoom | Yes, but four ranges with two identical-text ranges in the multicolour table (see A3) |
| CH9 | Colour (where supported) | Yes, multicolour only: 0–127 select, 128–255 change |

## 5. Ambiguities and discrepancies (register)

| # | Item | Detail | Consequence for software |
|---|---|---|---|
| A1 | Which table applies to an RG unit | See §4 | Profile carries both modes; mode is a user choice; neither is the default for physical output |
| A2 | CH1 overlap (multicolour) | "0~64" and "64~127" both contain **64**. Mono uses 0~63 / 64~127 | Treat 64 as **unspecified**; the profile marks value 64 on multicolour CH1 as `ambiguous` and the adapter never emits it. Mono and multicolour are not assumed identical |
| A3 | CH8 duplicate ranges | Multicolour 64~127 and 128–191 are both "Min~max speed select"; mono has "Low speed" / "from large to small" | Cannot tell whether these are two different behaviours (e.g. grow vs shrink). Profile: `unknownSemantics` |
| A4 | CH8 "Fixed size" | 0–63 is "fixed size" — it is not stated whether size varies within the range | Size parametrisation unknown; only "fixed (some size)" is modelled |
| A5 | Pattern select boundaries | CH2 0–255 for 25 patterns. 255/25 ≈ 10.2 values each is **an assumption the manual does not make** | No equal-width assumption. Pattern→DMX table is empty until measured |
| A6 | Pattern geometry | No pictures or names for any pattern | Catalogue entries are "Pattern 01…25 (unnamed)"; virtual shapes are illustrative placeholders |
| A7 | Colour select boundaries | CH9 0–127 "Color select" – how many colours, where boundaries fall, is unstated (red, green, red+green, yellow?) | Colour list unknown. "RG" gives red and green; any combination colour is unverified |
| A8 | Rotation direction | "Clock vise" (sic, probably clockwise?) vs "Clock rotary" — the two labels are almost identical; mono says "Positive" / "Counter" | Direction names are not assumed; UI shows "direction A / B" until verified |
| A9 | Rotation angle mapping | 0–127 "Rotary degree select": linear in angle? full 360°? | Unknown; no degrees shown |
| A10 | Response curves | Are speed ranges linear, logarithmic, stepped? Units? | Unknown; effects use normalised 0–1 intents and the adapter holds the (unknown) curve as `null` |
| A11 | Latency | Step-motor settle time, DMX-to-motion delay | Unknown. Latency compensation (§7 of architecture) stays at 0 until calibrated |
| A12 | Signal-loss behaviour | Hold-last, blackout, fall back to auto mode, or run the last pattern? | **Unknown — safety relevant.** Adapter must assume the *worst* (laser keeps scanning/ emitting last state) |
| A13 | Start-up behaviour | Does it emit at power-on before DMX arrives? Is there a warm-up/blanking period? | Unknown — safety relevant |
| A14 | Mode precedence | In "Auto" or "Volume" mode (CH1 ≥128 / ≥192), do CH2–CH9 still act? | Unknown. Adapter only plans to use CH1 "off" and "pattern control" modes; auto/sound are marked `fixtureAutonomous` (the fixture, not the app, decides what to show) |
| A15 | DIP-switch vs DMX mode | The manual has hardware modes (sound/auto/test) and a DMX CH1 with the same names | Interaction unknown. A fixture left in a hardware auto/sound mode may not respond to DMX at all, including DMX off |
| A16 | Master/slave | "master+slave mode" is mentioned; wiring and behaviour are not | Not modelled |
| A17 | Four heads | Footer suggests four heads; the tables describe one set of channels | Unknown whether four heads mirror one pattern set, or whether each head is separately addressable (the tables imply one set of channels for all heads). Modelled as ONE fixture with an unverified `headCount: 4` hint and no per-head control |
| A18 | Laser power and class | Not stated anywhere | Cannot be inferred from the CE mark or the photo. Treated as unknown "potentially hazardous (Class 3B/4-type)" for software gating purposes only; **this is a conservative assumption, not a classification** |
| A19 | Interlock / scan-fail | Not stated | Unknown. Software must never imply any protection exists |
| A20 | Scan ±25° | See §2 | Scan envelope in the virtual preview is illustrative only |
| A21 | Test modes | Square and dots testing selectable only by DIP | Out of scope for software |
| A22 | Translation quality | "Manuel", "vise", "Self-propelled model" | Intended meanings may differ; a native-language manual or supplier confirmation is needed |
| A23 | Channel 4/5 value semantics | "Horizontal change select" 0–127: a position/state of flip? A continuum? | Unknown |
| A24 | DMX start-address mapping | DIP switches 1–9 vs address 1–512 | Unknown whether address = binary value, whether 0 is allowed, etc. |

## 6. Unsupported / not-modelled capabilities

Documented in the manual but intentionally **not** modelled by the first profile: DIP-switch test modes; master/slave; sound mode
("volume") and auto-running as **app-controlled** states (they are fixture-autonomous); per-head control; any laser power/brightness
(the manual has **no intensity/dimmer channel** — the app has no way to reduce power); any strobe/shutter channel (none exists).

**Notable absence:** there is **no intensity channel**. The only DMX way to stop emission is CH1 in the "off" range. A frame of all zeros
puts CH1 in that range (0 is in both "Laser turn off/closing" ranges), which is consistent with how the existing `DmxEngine` blackout
works, but whether the fixture truly stops emitting (and how quickly) is unverified.

## 7. Verification requirements (before anything leaves "virtual-only")

Each item must be independently evidenced (supplier datasheet, measurement by a competent person, or a laser safety officer's report)
and recorded in a `LaserCommissioningRecord`. The software must not "discover" these by sending commands.

1. Identify the exact model/variant (RG/RGY/RGB) and the applicable table (A1).
2. Laser classification and accessible emission (power per head, wavelengths, divergence) from a compliant product label / test report.
3. Interlock, key switch, emergency stop, scan-fail protection, and what happens on power-up.
4. Behaviour on DMX loss and on DMX-off (A12, A13, A15).
5. Pattern table: boundaries, names, geometry for all 25 patterns (A5, A6).
6. Colour table (A7), rotation directions (A8), flip/change semantics (A4, A23), size semantics (A3, A4).
7. Response curves and latency (A10, A11).
8. Per-head versus shared control (A17).
9. A written venue/installation assessment (see §9).

## 8. Provisional fixture profile proposal (virtual-only)

Not code; the proposed JSON shape for LS1. Every range is carried **as transcribed** with `verification: "manual-transcription"`.

```jsonc
{
  "schema": 1,
  "id": "pes/motoreightm01",
  "manufacturer": "PES Intelligence Tech",
  "model": "PES000-RG/RGY/RGB-MOTOREIGHTM01 (provisional)",
  "category": "laser",
  "profileStatus": "provisional",          // provisional | verified | accepted
  "outputEligibility": "virtual-only",     // fail-closed default; can only change via a commissioning record
  "source": { "doc": "DMX Config - Laser.pdf", "pages": 2, "transcribedOn": "2026-12-20" },
  "unverified": ["A1","A2","A3","A4","A5","A6","A7","A8","A9","A10","A11","A12","A13","A14","A15","A17","A18","A19","A20","A23","A24"],
  "modes": [
    { "name": "Monochrome 8-ch", "channels": 8, "channelMap": [ /* §4.2, one entry per range */ ] },
    { "name": "Multicolour 9-ch", "channels": 9, "channelMap": [ /* §4.1; value 64 on CH1 flagged ambiguous */ ] }
  ],
  "capabilities": {
    "patternCount": 25,
    "patternBoundaries": null,              // unknown → pattern table empty
    "colours": null,                        // unknown
    "rotation": { "angle": "ch3:0-127", "speed": "ch3:128-255", "directionsVerified": false },
    "flip": { "semanticsVerified": false },
    "position": { "h": "ch6", "v": "ch7", "scanDegrees": 25, "scanDegreesVerified": false },
    "size": { "semanticsVerified": false },
    "intensity": null,                       // none exists
    "strobe": null,                          // none exists
    "headCount": 4                           // hint only (unverified)
  },
  "safety": { "classification": null, "interlock": null, "scanFailProtection": null, "dmxLossBehaviour": null, "startupBehaviour": null }
}
```

A generated `FixtureDef` (category `laser`, `laser: true`, channel type `laser`) is derived from this profile so the existing Fixtures
tab can patch it. The derived definition keeps the existing "never driven automatically" rules in force.

## 9. Independent physical-safety prerequisites (summary; full list in LASER_STUDIO_ARCHITECTURE §13)

Software cannot create safety. Before any physical output can even be *considered* the following must exist outside the app:

* Verified manufacturer documentation (class, power, interlock, fail-safe behaviour) — currently absent.
* Assessment by a competent person (e.g. a laser safety officer) of the **actual venue and installation**: beam termination, reflective
  surfaces, windows, eye-level exposure, audience separation, haze interaction, hazard distances.
* Compliance with the applicable regulations and notification/approval regimes **in the user's jurisdiction** (e.g. IEC 60825-1 classification;
  national/state radiation or product-safety regulators; in some jurisdictions display lasers need notification or an operator licence;
  entertainment/audience laser use is often restricted). The photos show Australian-style mains plugs, but jurisdiction is a user decision and
  must be confirmed. This document gives no legal advice.
* A physical emergency stop / interlock independent of this software and of the DMX path.
* A written operating procedure, a trained operator and a means of stopping emission that does not depend on the computer.

The photographs show the unit sitting on a bar top in a domestic room with windows, a nearby fog machine and seating areas. That context is
exactly what the venue assessment would have to address; it is noted here as a fact about the setup, not as a judgement.

## Update — LS1 implementation notes (2026-12-20)

- Two provisional profiles were built from §4: `pes/motoreightm01-multi-9ch` (default) and `pes/motoreightm01-mono-8ch`. Ranges are verbatim; multicolour CH1 splits as 0–63 off, **64 ambiguous (never emitted)**, 65–127 DMX control, 128–191 auto, 192–255 sound.
- **RGB** is selected as the provisional variant (decision D5). The "RGY, RGB" 9-channel heading matches, but only as a heading; new ambiguity **A25**: the specification line says "green and red" while RGB is selected.
- The footer 四头步进 suggests four heads; this is unverified and not assumed. No per-head control is modelled.
- 25 pattern slots are named only "Pattern 01–25"; no boundaries or geometry are documented.
- LS0's Desk finding is confirmed: a patched laser could be driven from the Desk. It is now held dark by the gate.
- No fixture or interface was tested.

## Update — LS1C (2026-12-20)

- Still no fixture or DMX interface was available; **nothing above is verified**. All 25 pattern slots remain "Pattern 01–25" with unknown geometry and DMX boundaries; the colour variant remains provisional RGB; head count remains unknown (the 四头步进 footer is not assumed).
- The verification record now has fields for serial, firmware, head count, controllable colours, assessment status/date/required measures and acceptance status. The catalogue has a "verified entry" form that refuses `verified` without mapping evidence and a date. Neither promotes anything automatically.
- The independent assessment is a **user-confirmed project decision**; its conditions are not recorded in the repository.
