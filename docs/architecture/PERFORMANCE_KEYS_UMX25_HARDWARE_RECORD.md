# Behringer UMX25 — observed hardware record (PK1)

Captured 2026-12-29 on Windows 11 with a real keyboard, through Web MIDI in the Electron renderer (a second, throwaway app instance; the user's normal app was running at the same time and both received/opened the port). Person-operated; recorded messages read back programmatically. Single unit, single OS: **not** macOS, not a second unit, not hot-plug/restart/Assign-mode tests.

| Item | Observed |
|---|---|
| Windows device / port name | "UMX 25" (USB VID 1397). Input and output ports both present. Matched by the profile pattern `UMX\s?25`. |
| Channel | 1 for everything seen |
| Keys | 25: lowest = note 48 (C3), highest = note 72 (C5) at the keyboard's default octave. Velocity ranged ≈25–109 in the samples. Releases are real Note Off (0x80) with release velocity. |
| Pitch bend | 14-bit, centre 8192, 0–16383, returns to centre |
| Mod wheel | CC 1, 0–127 |
| Slider | CC 7, 0–127 |
| Knobs R1–R8 (left→right) | CC 91, 93, 74, 71, 73, 75, 72, 10; each 0–127 |
| Buttons B1–B6 | CC 97, 96, 66, 67, 64, 65. **Latching**: values alternate 0/127 on successive presses; no separate release. (B5's very first press in one pass produced no message — unexplained.) |
| Buttons B7, B8 | CC 7 = 0 and CC 10 = 64 on every press (same CC numbers as the slider and knob R8: indistinguishable, left unassigned) |
| Octave buttons | Send no MIDI. They transpose the keyboard's note numbers in whole octaves (observed note numbers 36/48/72/84), so the app cannot know the hardware octave. |
| Not tested | Assign / User Memory modes, sustain input jack, channel change, aftertouch (none seen), USB unplug/replug, app restart persistence, macOS |

Verified in the app after the profile update: R1 moved the filter-cutoff parameter; B1 and B5 produced the Smart Play / DJ FX action events on every press; the mod wheel drove the modulation parameter; a held key produced note on/off. Software processing: 305 messages, p95 0.10 ms, 0 errors.
