# LUX-01 Functional discovery report

## Headline findings

1. **Most of the redesign is reorganisation.** 141 of 157 requirements are existing functionality or new views
   over existing services (A 98, B 43). 16 need new engineering (C).
2. **The mockups omit a lot of what exists**: the reactive mapping and Director editors, step sequencer, stage
   capture and import tools, DJ triggers, per-fixture sound setup, calibration workflow, Laser Shape Lab and
   effect editors, and the recorded-performance library. All must be carried over.
3. **The mockups show things the app cannot know or do**: interlock confirmation, laser authorisation, fixture
   online/fault health, kWh, temperature, maintenance, calendar schedules, ILDA output, pixel-to-DMX output,
   Academy auto-validation.
4. **One existing safety message is wrong.** The "Allow lasers" dialog says every laser is held dark in this
   build. It is not (see [safety S2](LUX_SAFETY_OUTPUT.md); corrected at LUX-01A).
5. **VDJ colour sync and Unified Show Control have no presence in Lighting today.** Performance Keys lighting
   controls live only in Performance Keys.
6. **Another session is editing this working tree**, so implementation cannot safely start yet.

## Current Lighting workspaces (12)

| Current tab | Contents | Approved destination |
|---|---|---|
| Virtual Console | Sound-to-light, strobe, movement, per-fixture setup, mappings | Live Performance |
| Performance | Output and safety, rig, groups, colours, scenes, effects, moving heads, parameters, music, mappings, Director | Live Performance (calibration to Fixtures & Patch) |
| Show Studio | Transport, library, templates, import, sequencer, arrangement, launcher, recorder | Show Studio |
| DJ Integration | Integration, ownership, Auto DJ, decks and blend, triggers, rehearsal, recording, latency, external input | DJ Integration (external input to Inputs & Outputs) |
| Virtual Stage | Design to replay modes, capture and import | Virtual Stage |
| Pixel Studio | 8×8 editor, artwork, animations | Pixel Studio |
| **Performance Studio** | Recorded performance review and replay | **Not in the approved ten.** Proposed: DJ Integration > Rehearsal & Recording |
| Academy | 15 self-marked lessons | Academy |
| Laser Studio | Overview, Patterns, Effects, Designer, Perform, Library | Laser Studio |
| DMX Desk | 32-channel pages, sound links | DMX Desk |
| Fixtures | Add/edit, QLC+ import, address map | Fixtures & Patch |
| Inputs / Outputs | Universes, Art-Net, sACN, USB | Fixtures & Patch > Inputs & Outputs |
| (none) | | **Overview** (new view) |

Also part of Lighting but outside the tabs: Launchpad strip and virtual Launchpad, floating stage window,
floating DJ lighting dashboard, top-bar DMX badge and sound-lights button, per-tab help, `lighting.*` command
actions used by controllers and the Launchpad.

## Feature counts

| Scope | Count | Meaning |
|---|---|---|
| A | 98 | Existing, redesign presentation |
| B | 43 | Consolidation: new access point over existing services (includes 8 Overview/lesson-search views not present today) |
| C | 16 | New capability, **not authorised** |

Status: 105 implemented but not fully verified, 16 hardware acceptance outstanding, 7 partial, 4 service without
UI, 4 simulation only, 21 not implemented. Counts are of matrix rows, which group related controls, not of
individual widgets.

## Missing functionality shown in the mockups (Scope C)

| Capability | Mockup | Recommendation |
|---|---|---|
| Power, energy, temperature, maintenance, fixture online/fault health | Overview | Exclude. DMX is one-way and there are no sensors |
| Calendar schedules and automation by time | Overview | Exclude |
| Global lighting PANIC button | All headers | Exclude; Blackout and Reset All already cover it |
| Audio waveform lane and a cue list table | Show Studio | Defer; possible later enhancement |
| External-monitor stage window; reflectivity, laser scatter, shadow controls | Virtual Stage | Defer |
| DMX value history, input monitor, hardware log, Thru/At/Full command line | DMX Desk | Defer |
| Quantity add, patch export, patch remap, large profile library, ping node | Fixtures & Patch | Defer; quantity add is small and worth approving |
| Eraser / bucket / picker tool modes, pixel output to DMX | Pixel Studio | Defer |
| ILDA network laser, interlock and authorisation status | Laser Studio | Exclude |
| Lesson checklists, auto-validation, sandbox preview, XP | Academy | Separate programme. The prompt assumes these exist; they do not |

## Existing functionality missing from the mockups

Console widgets; movement-with-music; per-fixture sound setup; channel-type mapping editor; per-channel sound
links; freeze; max output, rapid-flash and UV limits; preview/go-live; position presets; fixture parameters; effect
presets; per-track lighting metadata; full Director and reactive mapping editors; step sequencer; automation lanes;
DJ triggers; external Art-Net input gate; stage capture, floor plan, model import, textures, mirror, measure, stage
package; Laser Shape Lab, effect editor, designer, library; Performance Studio; Launchpad strip; per-tab help; the
**Projection Mapping** item in the main navigation (absent from every mockup header).

## Where the cross-module controls are today

| Controls | Location |
|---|---|
| VDJ colour sync | VDJ Studio > Unified tab (`src/ui/vdj/UnifiedPanel.tsx`, colour trace in `ColourTracePanel.tsx`) |
| Performance Keys lighting | Performance Keys > Show (`src/ui/PerformanceKeysShow.tsx`, "Which lights respond"); engine `src/performance-keys/show/bridge.ts` |
| Unified Show Control | VDJ Studio > Unified tab (combined scenes, rules, automation, stages, direction, show packs) |

## Recommended navigation amendments

1. Keep the ten approved tabs. Fold Performance Studio into DJ Integration > Rehearsal & Recording (D-01).
2. Live Performance needs a secondary bar: Console, Looks & Effects, Moving Heads, Music Reactive, Mappings,
   Director. The mockup's console page cannot hold the existing editors.
3. Laser Studio: keep the six existing sections and add Diagnostics & Safety, instead of renaming to the seven
   proposed. "Library" would otherwise have no home.
4. Fixtures & Patch: Fixtures, Patch, Groups, Profiles, Calibration, Inputs & Outputs, Diagnostics (as proposed).
5. Show Studio keeps Sequencer and Templates as sub-views.
6. Keep the app's own header. The mockups draw three different headers; only one should exist.

## Lesson and layout corrections

- The lesson count (15) matches the code. The interactive content in the mockup does not exist.
- The window minimum is 1024×640, smaller than the 1280×720 the prompt names (D-09).
- Lighting shares the window with the decks; it opens with the lower pane maximised. The mockups assume full
  height. Layouts must also survive "Show decks".

## Architectural, performance, safety and hardware risks

- **Architecture:** `LightingPerformance.ts` (3,020 lines), `ShowStudio.ts` (3,209), `LightingWorkspace.tsx`
  (1,302) and `StageCaptureWizard.tsx` (2,376) make broad moves error-prone. Ownership display is incomplete.
- **Performance:** richer dashboards add renderer work beside audio. Fixture thumbnails must not create extra 3D
  contexts. Lighting UI is in the main bundle and could be lazy-loaded.
- **Safety:** see [safety assessment](LUX_SAFETY_OUTPUT.md).
- **Hardware gaps:** no recorded physical acceptance for DMX fixtures, Art-Net/sACN/USB, lasers, Launchpad or
  UMX25 lighting paths. The regional colour mismatch fix is software-only; physical retest is outstanding
  (`docs/testing/usc/HARDWARE_VALIDATION_CHECKLIST.md`, section O). macOS is untested.
