# Laser Studio — UX concept (Phase LS0)

Textual wireframes only; no UI was built. Styling reuses the Lighting tab chrome (`.lx-tabs`, per-tab colour bar, `TAB_HELP` article) and the AI Set Studio / Production Studio
sub-navigation idiom.

## 1. Information architecture

Ten conceptual workspaces consolidate into **one Lighting tab ("Laser Studio") with six sub-navigation items**:

| Sub-nav | Contains (from the brief) | Phase |
|---|---|---|
| **Overview** | Overview, readiness, fixture compatibility, unresolved verification list | LS1B |
| **Patterns** | Pattern Library + **Fixture Profiles** (a profile *is* its pattern/capability sheet) | LS1B |
| **Effects** | Effect Builder | LS2 |
| **Designer** | Show Designer + **Music Sync** (sync is a panel/transport strip inside the Designer, not a page) + embedded Virtual Preview | LS3–LS5 |
| **Perform** | Live Performance (banks, triggers, recording) + full-size Virtual Preview/rehearsal | LS5–LS6 |
| **Library** | Show Library (shows, templates, snapshots, associations) + **AI Show Designer** as a "Generate draft…" flow launched from Library/Designer | LS3/LS7/LS8 |

Rationale: Music Sync has no standalone content; Virtual Preview is a pane, not a destination; AI is a *action* producing an editable show, not a workspace; Fixture Profiles are rarely visited.

Persistent header (all sub-navs): **status chip** `VIRTUAL` · `PHYSICAL BLOCKED: <reason>` (later `PHYSICAL ARMED`), project name, fixture picker, help `?`.
Permanent footer line in every preview: *"Virtual preview — approximate, not a safety assessment."*

## 2. Wireframes

### 2.1 Overview
```
┌ Laser Studio ── [Overview][Patterns][Effects][Designer][Perform][Library] ─── ● VIRTUAL ONLY ── ? ┐
│ Fixtures                         │ Readiness                                                      │
│ ┌──────────────────────────────┐ │  ✔ Safety gate closed (fail-closed)                           │
│ │ PES MOTOREIGHT (provisional) │ │  ✔ Virtual preview available                                  │
│ │ 8-ch / 9-ch: [choose…]       │ │  ⚠ 21 of 24 profile items unverified      [View list]         │
│ │ Physical: BLOCKED (profile)  │ │  ⚠ Pattern table unknown (25 unnamed)                          │
│ └──────────────────────────────┘ │  — Physical output: not available in this version             │
│ Recent shows        Templates    │ Prepared song shows: 0     Effects: 12     [New show ▾]        │
└──────────────────────────────────────────────────────────────────────────────────────────────────┘
```

### 2.2 Patterns
```
┌ Patterns ─ fixture:[PES ▾] ─ [grid|list] ─ filter ★ tags ─────────────────────────────────────────┐
│ ┌───┐┌───┐┌───┐┌───┐┌───┐   Pattern 07 (unnamed)                                                 │
│ │01 ││02 ││03 ││04 ││05 │   Verification: manual-transcription — shape UNKNOWN                    │
│ └───┘└───┘└───┘└───┘└───┘   Preview: illustrative placeholder ▢ (not the real pattern)             │
│ ┌───┐┌───┐ …                Name [         ] Tags [      ] ★   DMX range: not known                │
│ Supports: rotate ✔ size ✔ flip ? colour ?                                                          │
│ Profile tab: capability sheet with 24 flagged ambiguities (A1…A24)                                 │
└───────────────────────────────────────────────────────────────────────────────────────────────────┘
```

### 2.3 Effects
```
┌ Effects ─ [list] ┬ Effect: "Slow Drift"  base:[Pattern 03] colour:[—unavailable—] ──────────────────┐
│ Pulse    ▸       │ Params:  Size ▁▂▄▆▄▂▁ (curve)  Rotation spin A 0.2  Position drift 0.1            │
│ Vortex   ▸       │ Length [4 beats ▾]  Loop ☑   Simple ◉ Keyframes ○                                  │
│ Heartbeat ▸      │ ⚠ Compatibility: 2 of 3 capabilities supported on PES; colour unsupported          │
│ Colour Journey ⊘ │ [virtual preview ◯ canvas]                                       [Save preset]      │
│ (disabled: no    └────────────────────────────────────────────────────────────────────────────────────┘
│  verified colours)
```

### 2.4 Designer (primary workspace)
```
┌ ⏮ ▶ ⏹ │ Beat 33.2 │ 124.0 BPM (master deck A) ◉ Sync │ Snap [Bar ▾] │ Loop ◻ │ Level [Scene|Param|Keyframe] │ ● VIRTUAL ┐
│ Track: “Title — Artist”  Show v3 (draft) · analysis: library ✔ grid ✔ conf 0.92 · stale: no             [Preview ▣ ⇱]  │
├─ Browser ─┬──────────────── timeline ──────────────────────────────────────────────────────────┬─ Inspector (collapsible) ┤
│ Scenes    │ waveform ▁▂▅▇▆▃▂▅▇█▆▃…                                                              │ Clip: Pulse @ bar 17     │
│ Effects   │ structure | Intro | Verse | Build | DROP | Break | …                                 │ Effect [Pulse ▾]         │
│ Templates │ bars   |1  |5  |9  |13 |17 |21 |25 …  beat grid ticks                                 │ Length [8 beats]         │
│           │ Laser 1  ▭Slow Drift▭▭▭▭▭ ▭Pulse▭ ░░░blackout░░ ▭Vortex▭▭▭▭                          │ Colour  —                │
│           │ Group B  ▭Pattern Chase▭▭▭▭▭▭                                                         │ ⚠ Unsupported: colour    │
│           │ ↳ Size lane  ╱╲╱╲ keyframes (Keyframe level only)                                     │ [Preview pane ▣ here]    │
└───────────┴────────────────────────────────────────────────────────────────────────────────────┴──────────────────────────┘
```
Embedded preview toggles: docked under the inspector, split-screen with the timeline, or floating window (reuse Virtual Stage floating window).

### 2.5 Perform
```
┌ Banks: [Patterns][Effects][Colours][Timing][Sections][Shows][Groups] │ Quantise [Bar ▾] │ Rec ○ │ ■ DARK ┐
│ ┌──┬──┬──┬──┬──┬──┬──┬──┐   Active: Pulse (latched)   Queued: Vortex @ next bar                     │
│ │▣ │▢ │▢ │▢ │▢ │▢ │▢ │▢ │   Override: none   Return to timeline: 30 s                              │
│ …  8×8 pad grid mirrors Launchpad (violet = unsupported on this fixture, dim = unavailable)          │
│ Preview ▣ (large)                                       Output: VIRTUAL — physical blocked          │
└──────────────────────────────────────────────────────────────────────────────────────────────────────┘
```
`■ DARK` (software blackout) is always visible; its label never says "emergency stop".

### 2.6 Library
```
┌ Library ─ [Track shows][Standalone][Performances][Event shows][Templates] ─ search ─ [Generate draft… (AI, LS7)] ┐
│ Title                        Fixture   Version  Readiness          Snapshot      Status                          │
│ Song A (this edit)           PES prov.  v3       ⚠ stale analysis   —             Draft                           │
│ Song B                       PES prov.  v1       ✔ virtual-ready    snap-2 (immut) Approved (virtual)             │
│ Missing: “Song C” track not found · Compatibility report · Duplicate · Export · Version history ▸              │
└────────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

## 3. User journeys

1. **First look (no hardware use):** Overview → read readiness → Patterns → try virtual controls → Effects → save a preset.
2. **Make a song show quickly (Scene level):** Library → New track show → choose track → structure shown → drop scenes onto sections → preview → save.
3. **Choreograph (Param/Keyframe level):** open clip → inspector → lanes → keyframes → loop region → split preview.
4. **Perform virtually:** Perform → bank → quantised triggers → record → "Convert to timeline" → Designer.
5. **Prepare for an event:** Library → associate shows with tracks → readiness list → Event stage → snapshot (immutable) → stale warning handling.
6. **Generate a draft (LS7):** Library → Generate → style/sections → review diff with reasons → accept sections → lock → edit.
7. **Physical output (LS9 only, future):** not a journey in this version; the UI shows "Physical output not available".

## 4. Progressive disclosure
* Default Designer level = **Scene** (drag scene blocks; effect parameters collapsed).
* **Param** level reveals lanes; **Keyframe** level reveals curves.
* Advanced: per-parameter rate limits, latency offset, seeds are in an "Advanced" disclosure.
* Anything the fixture can't do is shown disabled **with the reason** (educational), never silently absent.

## 5. Screen real estate
Compact transport strip (single row); inspector and browser collapsible; preview docks/floats/splits; waveform and structure share one band; lanes collapse to one row per fixture group;
timeline uses canvas for the playhead and ruler; wireframe minimum 1366×768 usable with both side panels collapsed.

## 6. Reusable components (existing)
`lx-tabs` chrome and `TAB_HELP`; `ShowArrangementEditor.tsx` gestures and `editorMath.ts`; `StageViewport3D` + floating window; Launchpad floating display; Set Studio review/accept pattern;
Event snapshot comparison UI; status chips (Lighting dashboard); `Waveforms.tsx`/waveform painter; undo/redo bar; help-article components.

## 7. Wording rules
Never: "safe", "certified", "compliant", "emergency stop" for software controls. Always: "Virtual", "Illustrative", "Unverified", "Physical output: blocked/not available".
