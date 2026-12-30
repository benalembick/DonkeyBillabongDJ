# Future enhancement backlog (Scope C)

Owner decision, 2026-12-30: all 16 Scope C capabilities are **deferred**, not permanently excluded. None is part
of LUX-02 to LUX-13. Until one is scheduled it must not appear in the UI as a working, simulated or "verified" feature.

| Id | Capability | Would live in | What it needs / why deferred |
|---|---|---|---|
| LUX-SS-12 | Audio waveform reference lane in show timeline | Show Studio | New rendering + audio data plumbing |
| LUX-SS-13 | Cue list table (bar/fade/preview/remap/rename/delete per cue) | Show Studio | Clips/markers exist; a dedicated cue list does not |
| LUX-ST-13 | Detach stage to external monitor (OS window) | Virtual Stage | New window plumbing |
| LUX-ST-15 | Reflectivity, laser scatter, shadow-map controls | Virtual Stage | Renderer work |
| LUX-PX-10 | Pencil/eraser/fill-bucket/colour-picker tool modes | Pixel Studio | Only paint-one, fill-all, clear exist |
| LUX-PX-11 | Route pixels to DMX LED matrix universe | Pixel Studio | No DMX output path from PixelStudio |
| LUX-LZ-11 | ILDA / network vector laser output | Laser Studio | no such hardware path |
| LUX-LZ-12 | Interlock / E-stop sensing and 'authorised' status in operator-managed mode | Laser Studio | software cannot sense them; never display as confirmed |
| LUX-DM-10 | Value history graph, input monitor, hardware event log | DMX Desk | New sampling/logging |
| LUX-DM-11 | Command line (Thru/At/Full/Enter), flash/invert selected | DMX Desk | New command grammar |
| LUX-FX-06 | Quantity add, patch export, fixture remap tool, 4,200+ profile library | Fixtures & Patch | New (show remap exists; patch remap does not) |
| LUX-IO-03 | Send test pattern / ping node buttons | Fixtures & Patch > Inputs & Outputs | Region test pattern exists (Unified); no ping |
| LUX-AC-03 | Step checklist, automatic validation, sandbox preview, reset sandbox, XP | Academy | Does not exist: lessons are text + manual tick |
| LUX-OV-07 | Calendar schedules / cue-list scheduling | Overview | No scheduler exists |
| LUX-OV-08 | Power/energy, temperature, maintenance, online/offline fixture health | Overview | DMX is one-way; no sensors |
| LUX-HD-01 | Global lighting PANIC button in header | Header | Mockups show it; only Keys/Looper panics exist. Use Blackout + Reset All |

Items that would report a physical state (fixture health, power, temperature, interlock or emergency-stop sensing)
also need hardware that can report it. DMX output is one-way, so software alone cannot deliver them.
