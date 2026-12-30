# Mockup assessment

Verdicts: **E** existing, **B** consolidate, **C** new (not authorised), **I** illustrative only,
**X** inaccurate or unsupported, **!** safety or usability concern. All names, counts, addresses and readings in the
mockups are illustrative.

Common to all: the headers differ from each other and from the app (missing Projection Mapping; redrawn logo;
extra PANIC, C). Blackout / Reset All / Output Armed in a fixed header position is good (B), but "Output Armed" as a
green button reads as both status and toggle (!). Arming must stay a deliberate, labelled action.

## 01 Overview
| Element | Verdict |
|---|---|
| Left sidebar repeating Zones, Fixtures, Scenes, Schedules, Console, Energy, Settings | X: duplicates the top tabs. Drop |
| Status, active scene, fixtures, universes cards | B. "286/312 online", "92% online" X: no fixture feedback exists |
| Current load kW / Next schedule | C |
| Zones & Rig Groups with toggles | B over fixture groups (mute). "LED video wall", "House" are not fixture groups I |
| Fixtures & Hardware Health donut | X. Replace with patch summary by fixture type |
| Schedules & Automation | C. Replace with active show, rules and ownership (B) |
| Energy chart, alerts ("high temperature", "maintenance due") | C / X |
| Activity log, "User BA logged in" | B from the event log; there are no user accounts X |

## 02 Live Performance
| Element | Verdict |
|---|---|
| Fixture list with ownership and override release | E |
| Virtual Launchpad mini grid | E (grid must be 8×8 with real feedback) |
| Director mode, sensitivity, beat flash, downbeat accent, BPM | E |
| "5-band FFT" with three bars | X: console meters are bass, mid, high, beat |
| Three fixed source→target mapping rows | E but reduced; the real editor is far richer |
| Preset pads with "MIDI Note" | E for scenes/effects; names I; pad mapping is Launchpad, label what is actually mapped |
| Fade time, crossfade, intensity override checkboxes | E (fade time); others I |
| Fixture output cards with previews | E data (computed output), new presentation. Previews must be drawn from channel values, not images |
| VDJ colour sync strip | B; "Sunset Neon" I |
| Mini stage and beat timeline | B; second 3D renderer is a performance risk (!) |
| "Current Master: Auto-DJ 65% / Manual 35%" | X: ownership is precedence, not a percentage mix |
| Fog 40%, Blinders | X unless a fixture profile provides them |
| "Beat bat matching Deck A (Billie Jean)" | I |

## 03 Virtual Stage
| Element | Verdict |
|---|---|
| Design / Rehearsal / Live Monitor | E, but Preview and Replay also exist and must stay |
| Object tree, tools, views, photo match | E |
| Truss "arch", CAD grid, floor axes | E/I |
| Ambient, haze | E. Reflectivity, laser scatter, shadow maps C |
| Detach to external monitor | C (today: in-app floating window) |
| Status line "Art-Net sending" | ! must come from real output state |
| "17 patched" and clip launcher names | I |

## 04 DMX Desk
| Element | Verdict |
|---|---|
| Channel strips with labels | E |
| Raw / Fixture-grouped / Active views | Raw E; others B |
| Submaster panel | B using group levels |
| "Full On (Safety Checked)" | E as "Full On": intensity only, lasers excluded. "Safety Checked" X |
| Zero All, Invert Selected, Flash, Thru/At/Full keypad | Desk reset E; rest C |
| Value history, packet log, latency readout | C, except latency diagnostics (E) |
| "Art-Net 100% OK, 0 drops", "sACN transmitting" | X: no acknowledgement exists |
| "Arbitration priority 4", "Auto-DJ Transition Engine" owner | B for owner; priority numbers X |

## 05 Show Studio
| Element | Verdict |
|---|---|
| Library, validation, package import/export | E; package is versioned JSON, not ".dmxshow" X |
| Clip launcher, multitrack timeline, automation, recorder, overdub | E |
| Audio waveform lane with song sections | C |
| Cue list table | C (partial: clips and markers) |
| "REHEARSAL" and "LIVE MODE" side by side | ! use one explicit Preview / Live state |
| Missing: step sequencer, templates, rig remap | add |

## 06 DJ Integration
| Element | Verdict |
|---|---|
| Ownership hierarchy (7 priorities incl. Keys and "Default Ambience") | X. Real order: safety, manual, DJ triggers, Auto DJ/Transition Lab, show, Director/reactive, desk/sound-to-light |
| Deck A–D cards, contribution, equal-power curve | E (contribution model); key/energy where available |
| "Arbitration 0 conflicts", "Reset arbitration" | X/C |
| VDJ colour follow with screen thumbnail and sample points | B; source is the VDJ Program picture and regions, **not** a screen capture of another application |
| Keys triggers ("low keys → bass strobe", etc.) | X as defaults; show the user's real show presets and selection. UMX25 + Launchpad status E |
| AV rehearsal with two waveforms | Rehearsal/recording E; waveform display C |
| "Calibrate latency (4.2ms)", "Test audio-visual sync" | Latency and test pulse E; automatic calibration X |

## 07 Fixtures & Patch
| Element | Verdict |
|---|---|
| Wizard, address map, table, groups | E/B |
| Address map numbering | X: numbers in the image are garbled; show 1–512 in order |
| Quantity, Export Patch, Remap, ".ssl2", "4,200+ profiles" | C / X |
| "Active" status dot per fixture | ! relabel "Patched"; software cannot see the fixture |
| Pan/tilt limits in degrees, fine offsets | X: calibration is in percent with invert, speed, orientation and park |
| sACN, Art-Net, USB config | E. "Node responding (4.2ms)", Ping | C |

## 08 Laser Studio
| Element | Verdict |
|---|---|
| Fixture list, pattern selectors, preview, pads | E in different form |
| "ILDA Network Laser 30kpps" | X: no such output |
| "Physical Interlock CONFIRMED / ENGAGED", "AUTHORIZED", "confirmed by software protocol" | ! **Must not be built.** Nothing senses an interlock |
| "Audience safety zone mask", "Ceiling scan zone (authorised)" | ! a drawing cannot constrain a DMX preset laser. Omit or label "illustration only" |
| Live H/V, rotation, frequency, blanking dials on a vector preview | X for preset-based DMX lasers; show only profile channels |
| Armed-ready header state | ! drive from the real gate |
| Missing: Shape Lab, effect editor, designer, library | add |

## 09 Pixel Studio
| Element | Verdict |
|---|---|
| Library with thumbnails, editor, palette, transforms | E |
| Cells labelled R1/C3 | I; omit |
| Frame strip with delay | B (service exists; no UI) |
| 8-band/VU/Beat/Energy, 20 FPS cap | E; "no strobe preset" E |
| Bass/Mid/High modulation checkboxes | X |
| Launchpad "USB Port 2, MIDI channel 10", mirror toggle | X details; ownership E |
| Output to DMX Universe 1, channels 1–192, armed controls | C / ! Pixel Studio drives only the Launchpad. Do not show routing |

## 10 Academy
| Element | Verdict |
|---|---|
| Category filter, lesson list, progress | E |
| Lesson search | B |
| Checklist, validation, sandbox preview, Start/Reset/Verify, XP, durations, difficulty | C |
| "Output disarmed from physical rig" sandbox label | ! only valid once a real sandbox exists. Lessons today drive nothing |
