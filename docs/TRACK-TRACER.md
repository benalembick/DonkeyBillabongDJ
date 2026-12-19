# Track Tracer (Production Studio)

Reference-track mapping for learning arrangement. Choose a dance track from your library, map its sections on a bar grid,
loop parts of it, and A/B it against your own production. Design and the full roadmap:
[architecture/TRACK_TRACER_DISCOVERY.md](architecture/TRACK_TRACER_DISCOVERY.md). **Phases T1 (manual tracing), T2a + T2b
(automatic structure suggestions), T3 (musical layers, rhythm & groove) and T4 (arrangement builder, ghost overlay, templates), T5 (guided workflow, production coach) and T7 (reference set, composite templates, genre library, milestones) are built; T6 (mix comparison) and T8 are not.** Sections are the ones you draw, plus optional suggestions you
can confirm, reject or ignore.

## Step by step

1. **Choose a reference.** Production Studio → Track Tracer. Pick a local track on the left (search, playlists, crates, favourites,
   recents), double-click it, drag one onto the timeline, or right-click a library track → *Open in Track Tracer*.
2. **Check the beat grid.** Everything counts bars on it. If the BPM is half or double, use ÷2 / ×2 in the inspector; if bar 1 is in
   the wrong place, play to the first kick and press *⇥ DOWNBEAT HERE*. Re-analyse after changing the grid.
3. **Listen.** Space or ▶. *REF* sets the level (−8 dB default); *A/B ⇄* flips between reference and production; *SYNC* plays
   them together. The reference is never exported or recorded.
4. **Map the structure.** Structure → *◎ ANALYSE*. Suggestions are dashed: click one, *LOOP SECTION* to hear it, drag its edges,
   rename / retype it, then *✓ CONFIRM* or *✕ REJECT* (*CONFIRM ALL* for the rest). Drag across the strip to draw your own.
   Ctrl+Z undoes.
5. **See what enters and leaves.** *Musical Layers*: bar-by-bar activity of low end, kick hits, mids and hats (plus stems when
   available) and a table of what enters or leaves at each section.
6. **Read the groove.** *Rhythm & Groove*: choose a section, *◎ READ GROOVE*, compare kick / clap / hats, swing and
   repetition; *LOOP THESE BARS*.
7. **Build your arrangement.** *Arrangement Builder*: choose the reference (or a template), adapt the length, preview, then *＋ CREATE ARRANGEMENT*
   (markers, empty tracks and clips, a checklist — one undo step). The Arrangement tab shows the reference as a ghost behind your tracks.
8. **Use it for your own track.** *Match project tempo* / *Create production from reference* (both ask first), then build your own
   arrangement against the map with your own sounds. A reference teaches how arrangements work; don't copy it.

## Using it (Phase T1)

1. **Production Studio → Track Tracer**, or right-click a local track in the library → **Open in Track Tracer**.
2. Pick the reference: search, or browse All / Favourite references / a playlist / a crate / a Smart Crate on the left, then
   **USE** (or double-click, or drag a library track onto the timeline). **Recent** shows the last references.
3. **Overview** shows the track's library details, the beat grid in use and any alignment notes.
4. **Structure**:
   - Drag across the section strip to create a section (default type Custom). Click a section to edit it in the inspector:
     name, type, start/end bar, colour, notes. Drag a section's edges to move boundaries; touching sections move together.
   - **Snap**: Off / Beat / Bar / 4 / 8 / 16 / 32 bars. Hold **Shift** while dragging for free placement.
   - **Split at playhead**, **Merge next**, **Delete**. **Ctrl+Z / Ctrl+Shift+Z** undo and redo map edits.
   - **⏮/⏭ SECTION** and **◀/▶ 8 BARS** jump; **LOOP SECTION** and **2/4/8/16** loop a section or a number of bars.
5. **Grid** (inspector): BPM, beats per bar, ÷2 / ×2, **⇥ DOWNBEAT HERE**, **RESET** to the library's grid. A grid you set
   here belongs to this reference only; the library's grid is never changed.
6. **Listening**: **REFERENCE / BOTH / PRODUCTION** and **A/B ⇄** choose what you hear; the badge always says which.
   **REF** sets the reference level (default −8 dB); **M** mutes it. **SYNC** (default on) starts and loops the
   reference with the arrangement, lined up by **Offset** (inspector, with ±10 ms and ±1/16 nudges). With SYNC off the
   reference plays on its own transport. **Space** plays/pauses; the arrangement shortcuts stand down in this tab.
7. **MATCH PROJECT TEMPO** and **CREATE PRODUCTION FROM REFERENCE** (Overview, or the library menu) always ask first.
8. **LIBRARY**, **INSPECTOR** and **⤢ FULL** hide panels; layout, zoom and snap are remembered on this device.

## Automatic structure analysis (Phase T2a + T2b)

**Structure → ◎ ANALYSE** measures the reference on its beat grid and suggests sections. It needs a beat grid (the library's,
or one you set in the inspector); without one it asks you to set BPM and downbeat first. It runs locally in a background
worker (`src/tracer/analysis/analysis.worker.ts`), shows progress, can be cancelled, and slows itself down (sleeps between
small chunks) while a deck is playing. A 2-minute track takes a few seconds.

What it computes (all per beat/bar, from a downsampled mono mix):

- **T2a:** RMS energy, low (< 200 Hz) / mid / high (> 2.5 kHz) band levels, spectral centroid and low/mid/high transient
  flux → *CURVES* lanes under the waveform; a **phrase grid** (4/8/16/32 bars with an offset, or "unclear") drawn as dashed lines.
- **T2b:** bar-by-bar **self-similarity** (*SIMILARITY* map), a **novelty curve** (Foote checkerboard at 2/4/8 bars plus a
  level-step term), boundary picking snapped to phrase lines, min-length merging, **repetition groups** (A, B, C…: sections
  that sound alike, e.g. two drops) and rule-based **type labels** (intro, build-up, drop, breakdown, outro…) with a
  plain-language *reason* list and a heuristic confidence.

Suggestions are ordinary sections with `origin: "detected"`, `review: "suggested"` (dashed, pale), and a provenance string
(`dbdj-structure v1`). **Manual corrections always win:**

- A re-analysis never touches sections you drew, or any suggestion you confirmed or rejected. Only suggestions you have not
  reviewed are replaced. New suggestions are trimmed to fit around your sections; ones your sections mostly cover are listed
  in the report with a **+ add** button (adding one deliberately replaces the overlap; undo restores it).
- *CONFIRM ALL / REJECT ALL / CLEAR* act on unreviewed suggestions only. The whole analysis is one undo step.
- The analysis is cached in the reference's document with the grid it was computed on. Change the grid and the chip turns
  to **GRID CHANGED** (the curves hide, because their bars no longer line up) until you re-analyse.

**Honesty about accuracy.** This is a hand-written heuristic, tuned and tested only on *synthetic* tracks with known sections
(`tests/tracer-fixtures.ts`): boundaries land within one bar, drops/breakdowns/builds are labelled and repeated drops grouped.
There is **no measured accuracy on real music**; treat every suggestion as a guess to check by ear. Known weak spots: a wrong
library grid (half/double BPM, wrong downbeat) produces wrong bars; tracks with tempo changes, long ambient intros, or no
kick/bass distinction between sections label poorly; the type labels target club/EDM arrangement, not other genres.

*Not done:* the original plan to seed sections from the library's own section detector was dropped in favour of this
analysis (the library data is untouched). Chroma/harmony, instrument-level lanes and downbeat detection are not included.

## Musical layers and rhythm (Phase T3)

**Musical Layers** (needs the structure analysis). Per-bar *activity*, not instrument recognition:

- Always: **Low end** (< 200 Hz), **Kick-region hits** (low-frequency transients), **Mids** (200 Hz–2.5 kHz), **Highs / hats**
  (transients above 2.5 kHz). These come straight from the T2 curves, so they cost nothing extra.
- With a complete STEMS render in the library: **Drums, Bass, Vocals, Instruments** levels per bar (*◎ ADD STEM LAYERS*). The stem
  cache is only read. "Instruments" is the original minus the three stems. Levels are cached in the reference's document, tied
  to the grid (remeasure after a grid change).
- A layer counts as *present* in a bar when it is above 30 % of the way from its own quiet to its own loud level. The table shows,
  per section, the share of bars it is present in and what **enters / leaves** against the previous section.

**Rhythm & Groove.** Reads up to 16 bars (a section, or from the playhead) from the full mix or the drums stem and folds them
onto 16th-note steps: three rows (low ≈ kick, mid ≈ snare/clap, high ≈ hats), an average bar, every bar, a **swing** estimate
(lateness of off-beat hats as a fraction of a 16th) and **repetition** (how closely bars match the average bar). Not stored.
Hats bleed into the mid row on a full mix; the drums stem is cleaner.

*Not included:* real instrument classification (pads, arps, risers, claps vs snares), which needs a validated model — see the
discovery doc. Rows are frequency regions, and the UI says so. Tests use synthetic tracks only (`tests/tracer-layers.test.ts`).

## Arrangement builder, ghost overlay and templates (Phase T4)

**Arrangement Builder** turns a reference's structure — or a saved template — into an editable production framework. It uses only
section types, lengths in bars, which instrument *roles* are active, an energy level and generic teaching notes. It never copies
reference audio, vocals, melodies or basslines.

1. **Source.** *This reference* (the sections you drew or confirmed; tick *include unreviewed suggestions* to use the analysis'
   suggestions too — rejected sections are never used), or one of the templates below.
2. **Adapt it** (optional): length preset (*As the reference*, *Radio edit* ≈ 3:00, *Extended DJ mix* ≈ 6:30, *Short-form edit* ≈ 1:30),
   target minutes, tempo, number of drops (whole break → build → drop blocks are added or removed), and the bar length of the intro,
   breakdown, build-up, drop and outro. Lengths you type win over the preset; the rest is scaled to reach the target in 4-bar steps.
3. **What to create** — A *Structure only* (markers), B *+ instrument lanes* (empty tracks for the roles used), C *Guided template*
   (+ empty MIDI clips where each role plays, notes and a task checklist), D *+ starter groove* (C, plus an **original generic** drum
   pattern — kick, clap, hats, an accelerating snare build — in the Drums clips; bass, chords and lead stay empty).
4. **Preview**, then **＋ CREATE ARRANGEMENT**. It is **one undo step** in the Arrangement (Undo removes every marker, track, clip
   and note it added). Nothing existing is deleted or overwritten: existing clips and tracks are untouched, a same-named track is
   only reused if it is empty where the new clips go (otherwise a new "Bass 2" is added), your own markers stay unless you tick
   *Replace the project's existing markers*, and an existing plan (with ticked tasks) is kept unless you tick *Replace…*. The project
   tempo is only changed if you tick it; otherwise the bars are placed at the project's tempo.

Section markers appear on the Arrangement timeline. The plan (notes and a checklist per section) is shown in the builder with
progress; ticking a task is not an undo step. Roles are *suggestions from activity* (frequency regions and stems, T3) — not
recognised instruments — and fall back to generic defaults per section type when there is no current analysis.

**Ghost arrangement.** While a reference is open, the Arrangement tab shows it behind your tracks: hatched section bands, small
coloured role dots, the energy curve and phrase lines, in the reference's colours so it can't be mistaken for your clips. It is
only drawing — no audio, no clip, never exported or recorded, and it ignores the mouse. Settings (Arrangement Builder → Ghost
arrangement): show / hide, **Combined / Reference only / My arrangement only**, opacity, role dots, energy, phrase lines, and
**Lock alignment** (stops the reference being nudged by accident). The reference is aligned with the offset in the inspector.

**Reference vs your arrangement.** Compares each reference section's length with your section (your Arrangement markers, matched by
order, or by name when the counts differ) and lists layers the reference has that you do not, and extra ones in yours. Your layers
are guessed from track names and types (a track called "Sub Bass" counts as bass), so treat it as a prompt to look.

**Templates.** *SAVE TEMPLATE* keeps the (adapted) structure: name, genre, BPM range, time signature, section types and lengths,
instrument roles, energy, notes, tags, version and — only if you tick it — which track it was learned from. Create, duplicate,
rename, favourite (★), archive / restore, delete, search, filter, **export / import** (`.dbdjtemplate.json`; an import always gets a
new id so it can't overwrite one of yours). Five original, generic starters ship built in (House, Tech House, Techno, Drum & Bass,
Dance Pop) — they are editable examples, not rules; duplicate one to change it. The full genre library, composite templates from
several references and roles are Phase T7. Templates are stored in the app's database (`tracertemplate` documents) — **restart the
app after updating** so the running main process accepts the new kind (until then they are kept in local storage and merged).

*Tests:* `tests/tracer-arrangement.test.ts` (plan, adapt, generation modes, apply safety, compare, templates),
`tests/tracer-service.test.ts` (one-edit creation, preview, locks, template CRUD), `tests/tracer-export-exclusion.test.ts`
(undo restores exactly; generated projects hold no audio). Validated on synthetic structures only.

## Production coach and guided workflow (Phase T5)

**Production Coach** tab, four parts. Everything is advice and none of it edits your music; progress counts only what you tick.

- **Guided workflow** — the seven steps from the brief: choose and understand the reference; map the arrangement; build the core
  skeleton (kick, bass, clap and hats, hook, ear candy); build the main drop; build the full arrangement; mix and compare; finish.
  Each item is ticked by you; where the app can see the same thing in your project it shows a green *detected* badge, which never
  counts as progress. Each step can be marked done, skipped, revisited, reopened or reset, and every item has a *GO →* shortcut to the
  tab where you do it. Beginners also see a short explanation under each item.
- **Coach** — rule-based checks that compare your production with the reference's confirmed structure, each showing the evidence it
  is based on: empty sections, layers the reference has that you don't, a breakdown that keeps the drums or bass the reference
  removes, a build-up with no riser, no build-up section at all, two identical drops, the drop not adding layers, tempo, section
  length and phrase length (4/8/16 bars), and a missing project key. Suggestions about the section your playhead is in come first.
  *Dismiss* hides one, *Add as task* puts it on that section's checklist, *Go to* moves the playhead. Terms (phrase, build-up, riser,
  sidechain, headroom…) have plain-language explanations. **Levels:** Beginner (plain wording, the most useful hints), Intermediate
  (adds length, phrase and energy checks), Advanced (every check, concise wording). Coaching looks at *content*: empty placeholder
  clips from the Arrangement Builder don't count as a section being written.
- **Progress** — steps, tasks you ticked, sections (with a separate *detected: has audio or notes* column), instruments, mix-review
  items and an outstanding list. You can add your own task to any section. It reflects your ticks, not the quality of the music.
- **Notes & milestones** — personal observations (optionally tied to a section) and milestones: a snapshot of tempo, section lengths,
  layers, and track / clip / note counts (no audio) that you can compare with the project now.

**Optional AI explanation.** Off unless a provider is selected and approved in Settings → Library Assistant. Nothing is sent until you
press *PREVIEW*, read the exact text, and press *SEND*. The text contains section names, lengths, layer names and the coach's own
check titles — never audio, file names, track titles, artists or clip contents. (Section names are whatever you typed, so avoid putting
a track title in one.) The reply is shown for review and cannot change your project.

*Not in the coach yet:* rules that need measured loudness or frequency balance of your own mix (e.g. "your low end is stronger than
the reference at matched loudness") — those need the mix comparison (Phase T6).

## Reference set, composite structure and genre library (Phase T7)

**Reference Set** tab: add the open reference, open another and add that (up to 8). Per reference: **role** — *Arrangement* (the
structure the Builder uses by default), *Energy* (reshapes how energy rises and falls across that structure), *Groove* (the rhythm to
study — OPEN it, then Rhythm & Groove), *Mix* (reserved for the mix comparison), *Other*. One reference per role.

- **Compare** — BPM, length, number of drops and average intro / build-up / breakdown / drop / outro lengths per reference; an
  arrangement-side-by-side view (stretched to equal width by default so structures compare by proportion, or real bar lengths); and
  an energy-progression overlay of each reference's analysed loudness. It works from each reference's saved map, so a reference whose
  audio has moved is still compared; one whose map is gone is shown as unavailable.
- **Composite structure** — the section order of the most typical reference (smallest difference from the others), each section's
  length the median across the references (rounded to 2/4 bars), energy the average, and layers present in at least half. Use it in
  the Arrangement Builder (*Composite of my set*) or save it as a template. Structure only; it never uses audio or musical material
  and records no track names.

**Templates** tab: the library moved here from the Builder — search, genre filter, favourites, archive, duplicate, rename, delete,
select several and **export as one bundle**, import a single template or a bundle (every import gets new ids; unusable entries are
skipped and counted). All fifteen genres from the brief ship as original, generic, read-only examples (House, Deep House, Tech House,
Progressive House, Melodic House, Slap House, UK Garage, Bass House, Trance, Techno, Drum & Bass, Breakbeat, Disco House, Dance Pop,
Festival EDM): ballpark tempos and common block lengths, editable once duplicated — examples, not rules.

**Milestone comparison** (above) covers "compare earlier production versions".

Where it is stored: guide, notes, milestones and the reference set are in the production project (`project.guide`,
`project.references`; text, ticks and numbers only), so they save and reopen with it. Undo / Redo of the arrangement keep them. Open
or older projects without them work unchanged.

*Tests:* `tests/tracer-coach.test.ts`, `tests/tracer-export-exclusion.test.ts` (Undo keeps learning state; no audio in it).

## What is stored

- **Production project (`.dbdjproject`)**: only a small link (`project.tracer`: reference id, path, title, offset). No audio.
- **Document store** (kind `tracerref`, SQLite `setstudio_docs`, localStorage fallback): one map per reference *audio file*
  (content hash): grid override, sections (with provenance), the cached analysis (curves ≈ a few hundred KB at most), cached stem levels, offset. Reopening the same file in any project restores your map.
- **This device**: reference level, SYNC, listen mode, recent and favourite references, layout.
- Library entries and Track Intelligence are only read.

## The reference is never exported or recorded

The reference is not a track or clip. It plays on `WebAudioEngine.createReferenceOutput()`, which joins the *host speaker
gate* after the master-recorder tap and the remote-audio taps, bypassing the master bus, the studio buses and the
arrangement scheduler. The offline mix export only renders `project.tracks`. A/B uses a monitor-only gain on the live
arrangement bus. Tests: `tests/tracer-export-exclusion.test.ts` (real `ProductionStudio` export with a reference open and
playing state, link-only project data, engine routing assertions).

## Known limitations (T1)

- Mix comparison, the coach and the genre template library are later phases (greyed tabs show their phase). Structure
  analysis is heuristic (see above). The starter groove is a stock pattern, not a transcription of the reference.
- 4/4 is assumed by default; tempo changes are not detected (a warning is shown). Bar 1 is the grid's first beat.
- Synced start is aligned to the production's play clock; a few milliseconds of start error are possible. Use the offset
  nudges to line up by ear. A/B is level-for-level: no loudness matching yet (Phase T6).
- The reference is heard on the host speakers only (not headphone cue, not remote audio).
- Optional metronome, A/B auto-alternation and per-stem listening are not in T1.
- Missing reference file: the saved map opens without audio and the project stays usable.

## Manual acceptance (not yet done on hardware)

1. Real Electron: open a reference from a playlist and a Smart Crate; confirm playback, loop section, A/B, SYNC with an
   arrangement clip, and offset nudging by ear.
2. Record the master with the mix recorder while the reference plays: the recording must not contain it.
3. Export the arrangement while a reference is open: the file contains only the arrangement.
4. Rename/move the reference file, reopen the project: map shown, no crash.
5. Reopen the app: reference list, layout, recent and favourites restored; a reference linked in a saved project reopens.
