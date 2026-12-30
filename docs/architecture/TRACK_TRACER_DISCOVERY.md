# Track Tracer — Phase T0 discovery and technical design

Status: T1, T2a + T2b, T3, T4, T5 and T7 are built (uncommitted); see TRACK-TRACER.md. T6 and T8 await approval. (Originally: discovery only.)
Basis: read of the working tree at Release 0.1.67 (26 files with uncommitted Live FX / Launchpad work were left untouched).

Every statement below was checked against code. Where the specification assumes something that does not exist, it is marked **MISSING**.

---

## 1. Existing capabilities and what Track Tracer can reuse

| Area | What exists (file) | Reuse for Track Tracer |
|---|---|---|
| Production Studio shell | `ProductionStudioWorkspace.tsx`: `WORKSPACE_TABS` (arrangement, sampler, vocal, looper, drums). Tab state is a **local `useState`**. CSS grid mode via classes (`sampler-open`, `drums-open`…). | Add a sixth tab `tracer`. Same pattern as Drum Transcriber (separate workspace component + service). |
| Project model | `production/types.ts`: `.dbdjproject` JSON, **version 3**, `migrateProject()` normalises optional fields (`looper?`, `key?`). Autosave to `localStorage` (400 ms debounce). | Add an optional `tracer?` link block, normalised like `looper`. No version bump needed. |
| Undo/redo | `ProductionStudio.commit()` pushes a **full JSON clone of the project** (80 deep). | Generated arrangements are one `commit()` → undo for free. But anything large in the project makes every edit slower (see §6). |
| Transport/timing | `schedule(position)` builds Web Audio sources from `project.tracks` only; `getPlayClock()` exposes the audio-clock origin; position is advanced from `performance.now()`. `restart()` re-schedules on any edit/loop wrap. | Reference player must anchor to `getPlayClock()` and survive `restart()`. |
| Audio output | `WebAudioEngine.createProductionOutput(tag)`; `StudioBus = "studio" \| "looper"` (`core/engine/types.ts:174`), each with a meter, summed into the master. | Add a third bus tag `"reference"`. See risk R1. |
| Export | `exportMix()` renders an `OfflineAudioContext` from `project.tracks` only, then `saveAudio`. | Reference is excluded **by construction** if it never lives in `tracks[]`. Still needs the specified tests. |
| Beat grid | `preparation/beatGrid.ts` (BPM + `firstBeat`, `downbeatNear`, phrase start marker, `GRID_CONFIDENT = 1.4`), `BeatGridService` (manual edits, auto-fit, audit). Hand-edited grids win. | Source of truth for reference beats/bars. Time signature is **not stored** (4/4 assumed). |
| Track analysis | `analysis/analyzeTrack.ts` + `overview.worker.ts` + `AnalysisService`: 3-band waveform at 150 fps, RMS, BPM, key, energy (1–10), `gainDb`, coarse `sections` (intro/verse/breakdown/build/drop/chorus/outro from RMS), cached per `trackId`, deferred while decks play, crash guard, 20 min / 300 MB cap. | Free first-pass structure + energy curve + band activity for any analysed library track. The section detector is RMS-only: a **suggestion seed, not a result**. |
| Spectral DSP | `production/drums/dsp.ts` (FFT, 25-band spectrogram to 16 kHz), `onsets.ts` (band flux, peak picking), `classifier.ts`, `tempo.ts`, `timing.ts`, `transcribe.worker.ts` with abort + progress + inline fallback. | Reuse FFT/spectrogram/onsets for novelty, band activity, rhythm view. `workerAnalyse()` is the job/cancel/progress template. |
| Drum Transcriber | Isolated-drum mode built; **full-song mode (its Phase 2) not built**. `toArrangement.ts` sends MIDI to a Drums track via `addMidiClip`. | Rhythm view and "drum pattern from reference" reuse it on the **Drums stem**, not the full mix. |
| Stems | `StemService` + `electron/stems/*`: HT-Demucs 4-stem (vocals/drums/bass/instruments), ONNX in a utility process, disk cache keyed by content, `renderData(ref)`; `production-stem://` refs rebuilt by `ProductionStudio.sourceBytes()`. Model is MIT, downloaded on demand, desktop only, **no Intel Mac**. | Stem-assisted activity (spec level 2). Only four categories exist; no kick/clap/hat split from a model. |
| Vocal tools | `vocal/pitchTrack.ts` (YIN), `analysis.ts`. | Optional vocal-presence/pitch-range hint. |
| Persistence | `setstudio/DocStore.ts`: versioned JSON docs in SQLite `setstudio_docs(kind,id,data,updated_at)` with localStorage fallback (`withLocalFallback`). `DOC_KINDS` is a closed list; `electron/main.ts` `dbdj:docs:*` handlers validate kinds. Drum Transcriber uses `drumtx`/`drummap`. The DB's `migrate()` is additive `CREATE IF NOT EXISTS`, **no schema version number**. | Use `DocStore` with new kinds. Each doc carries its own `schema` number (as `DRUM_SCHEMA` does). No new SQL tables needed. |
| Library identity/metadata | `contentTrackId` (content hash), `track_preparation`, `ResolvedTrackIntelligenceService` (canonical vs legacy, provenance), Smart Crates query engine, playlists, collections. `TrackMenu.tsx` is the right-click menu. | Read-only consumers. Reference stores `trackId` + `ref`; never writes to Track Intelligence. |
| Energy | `library/events/journey.ts` is **Event Set stage planning**, not a track energy curve. Track energy = one 1–10 number plus the `rms` array. | Do **not** reuse for the reference curve. Reuse only the drawing idiom, per spec §17. |
| AI | `electron/ai/complete.ts` (Anthropic/OpenAI-compatible, keys in OS keychain, text-only, https or localhost), `library/assistant/*` (jobs, suggestions, consent settings). | Optional coach text. Send only derived text/numbers, never audio. |
| Tests | 171 test files (vitest, serial project for timing). `production.test.ts`, `drum-transcriber*.test.ts`, `production-export.test.ts`, `tests/fakes.ts`. Fixtures are synthetic. | Same style. |

## 2. Missing functionality (not in the codebase today)

1. **Loudness measurement**: no BS.1770 / LUFS (integrated, short-term, LRA) and no true-peak. Only a perceptual `gainDb` and sample peaks. Needs a new, well-tested module.
2. **Stereo width / correlation**, crest factor, spectral centroid as stored metrics. (Easy, but new.)
3. **Downbeat detection and time-signature estimation.** The app stores a first beat and a user-marked phrase start only. Bar 1 is whatever `firstBeat` says.
4. **Tempo-change detection** (grid is one BPM per track).
5. **Phrase and section detection beyond RMS**: self-similarity matrix, novelty curve, beat-synchronous chroma/MFCC features, repetition grouping. None exist.
6. **Instrument activity / classification.** Only the 4 Demucs stems and the drum onset classifier (isolated drums). No percussion-subtype, pad/lead/arp, riser or FX classifier, and no validated model to adopt. Level 3 of spec §8 is a research item.
7. **Reference audio channel**: no playback path outside `project.tracks`.
8. **Ghost overlay layer** in the arrangement; the arrangement DOM has no overlay slot.
9. **Cross-tab navigation**: "Open in Track Tracer" needs the Production Studio tab to be settable from outside (it is local state, and the area switch lives in `App.tsx`).
10. **Template library, task/checklist model, coach rules, mix-comparison dashboard**: all new.

## 3. Proposed architecture

```
src/tracer/                         (new; no Production Studio code is moved)
  types.ts            schemas + versions (ReferenceAnalysis, Section, Lane, Region, Template, Task…)
  TrackTracer.ts      service: open reference, state, undo (own history), persistence via DocStores
  reference/
    ReferencePlayer.ts  own buffer source(s) on the "reference" bus; anchored to ProductionStudio.getPlayClock()
    alignment.ts        reference time <-> project time (offset, bar anchor, confidence warnings)
  analysis/
    features.ts         beat-synchronous features (bands, flux, chroma-lite), RMS, centroid, width
    loudness.ts         BS.1770 K-weighting, integrated/short-term, LRA, true peak
    structure.ts        novelty + self-similarity + boundary snapping to bars/phrases
    activity.ts         basic band/rhythm activity; stem-assisted activity
    analysis.worker.ts  job runner, abort, progress; inline fallback (same shape as workerAnalyse)
  coach/rules.ts        deterministic rules (pure functions over analysis + project)
  templates/            generic genre templates + generator (pure; output = a plan applied via ONE commit())
  compare/              mix-comparison metrics + loudness-matched A/B gain
src/ui/tracer/         TrackTracerWorkspace.tsx + one file per view (Overview … Templates)
```

Design rules:

- **Reference never enters `project.tracks`.** It is its own object owned by `TrackTracer`, so `schedule()`, `exportMix()`, the mixer strips, solo logic and `.dbdjproject` tracks cannot pick it up.
- **Analysis docs are separate from the project.** `ProductionProject.tracer` holds only a small link (`referenceTrackId`, alignment offset, display prefs, task checklist ids). Sections, lanes, regions and curves live in `DocStore` docs (`tracerref`, `tracertemplate`, …). This keeps undo clones small.
- **Reference stays on the library's `trackId`.** Library entries and Track Intelligence are only read.
- **Manual wins.** Every section/region has `origin: "detected" | "user"` and `review: "suggested" | "confirmed" | "rejected"`. Reanalysis writes a new `ReferenceAnalysisRevision`; edited items are reconciled (kept, or shown as a diff) rather than overwritten.
- **Generated arrangements** are a pure plan (markers, tracks, empty MIDI clips, notes) applied with a single `commit()`; plan content contains no audio refs by construction (checked by a test).
- **Heavy work** runs in a worker (and the stem utility process). Nothing runs in an audio callback. Background jobs consult the existing `deferWhile` hook so live decks have priority.

### Data entities → storage

| Spec entity | Storage |
|---|---|
| ReferenceTrackLink, ProductionReferenceAssignment, ProductionTask | small block in `ProductionProject.tracer` (travels with `.dbdjproject`) |
| ReferenceAnalysis (+ Revision), ReferenceSection, ReferenceInstrumentLane, ReferenceActivityRegion, ReferenceRhythmPattern | one `tracerref` DocStore doc per (trackId, analysis version), sections/lanes/regions nested |
| ReferenceTemplate | `tracertemplate` docs (import/export as JSON; no audio) |
| ProductionCoachSuggestion, MixComparisonSnapshot | `tracerproject` docs keyed by project id (session-scoped suggestions are not persisted) |

Cache identity = `trackId` (content hash) + `algorithmVersion` + `modelVersion`. A changed hash invalidates automatically; missing files open the saved analysis read-only and the project keeps working.

## 4. Proposed UI layout

Sixth sub-tab **Track Tracer** (icon + label) in the existing `ps-workspaces` bar. Inside, a view switcher for the eight views. Persistent layout in `localStorage` (as `dbdj.ui.psSnap` does today).

```
┌ transport (shared, unchanged) ───────────────────────────────────────────────┐
│ [Overview][Structure][Layers][Rhythm][Builder][Mix][Coach][Templates]  ◧ ◨ ⤢ │
├──────────────┬───────────────────────────────────────────────────────────────┤
│ REFERENCE    │ section strip (colour regions, bar ruler, snap)               │
│ picker/recent│ reference waveform (+ optional stem waveforms)                │
│ meta + status│ lane timeline: drums · bass · melodic · vocal · FX            │
│ A/B + gain   │ ghost-aligned production minimap                              │
├──────────────┴───────────────────────────────────────────────────────────────┤
│ context panel: Coach / tasks / inspector (collapsible, resizable)             │
└───────────────────────────────────────────────────────────────────────────────┘
```

- The Arrangement tab keeps its full area. The ghost layer is an **opt-in overlay inside `.ps-timeline`** (opacity, lock, lane filter, reference-only/production-only/both).
- Space/keyboard: Track Tracer follows the Drum Transcriber precedent (arrangement shortcuts stand down while it is open) except transport, to be decided in T1.
- Library right-click: **Open in Track Tracer** / **Create Production from Reference** added to `TrackMenu.tsx`.

## 5. Dependency assessment

| Need | Option | Verdict |
|---|---|---|
| FFT, onsets, spectrogram | existing `drums/dsp.ts` | reuse |
| Novelty / self-similarity / chroma-lite | hand-written on top of the above (no native dep) | **recommended** for T2 |
| Loudness | hand-written BS.1770 K-weighting + gating; validate against published EBU test vectors | new module, no dependency |
| Stems | existing HT-Demucs | reuse |
| Extra stems (kick/hat split, guitar, piano) | none available | **not offered**; spec §9 says only where the model supports it |
| Instrument classification (spec level 3) | would need a validated ONNX model; none identified and none licence-checked | **defer; research task**, off by default; UI shows "unavailable" |
| Madmom-style downbeat net | would add an ONNX model + licence review | optional, defer; T2 uses beat-grid + phrase heuristics + manual correction |
| New native deps | none required | none planned |
| AI | existing optional provider layer | text-only, consented |

## 6. Performance considerations

- **Undo cost**: `commit()` clones the whole project as JSON. Keep analysis data out of the project (above) or every note edit would copy it.
- **Memory**: decoded reference ≈ 23 MB per stereo minute at 48 kHz (existing analysis comment). A 10-minute extended mix ≈ 230 MB plus the separate analysis copy and stems (Int16, ≈ 4 stems). Plan: stream/decimate for display, free decoded buffers after analysis, honour the existing 20 min / 300 MB batch cap.
- **Waveform**: reuse the cached 150 fps bands for display; do not redecode just to draw.
- **Timeline DOM**: arrangement lanes are plain DOM. A reference with a few hundred section/region elements is fine; render lanes as canvas if regions exceed ~2000.
- **Sync drift**: arrangement position is advanced from `performance.now()`, not the audio clock. The reference player must schedule on the audio clock via `getPlayClock()` and re-anchor on every `restart()` (loop wrap, edits) to avoid audible drift.
- **Real-time priority**: reuse `AnalysisService.deferWhile` semantics so analysis pauses while decks play.
- **Platform**: pure TS and the existing ONNX stem path, so Windows/macOS parity is inherited (Intel Mac stem limitation included).

## 7. Risks

| # | Risk | Detail / mitigation |
|---|---|---|
| R1 | **Reference leaks into recordings.** The mix recorder taps the master after the clip guard; any bus feeding master is captured. A "reference" bus that sums into master would be recorded by the master/mix recorder and combined audio-visual recorder. | Route the reference bus to the output **after** the recorder tap (or via its own gain to destination), then test. This touches `WebAudioEngine.ts`. **Decision D1.** |
| R2 | **Uncommitted edits in `WebAudioEngine.ts` and `core/engine/types.ts`** (Live FX) are exactly the files a new bus needs. | Do not start T1's audio change until you commit/accept that work, or I apply the edit as a minimal separate hunk. **Decision D2.** |
| R3 | Structure/instrument detection accuracy is unvalidated and genre dependent. | Everything is a suggestion with confidence + provenance; no accuracy claims; build a small set of synthetic and licence-clean fixtures; offer a manual-first workflow (T1) before automation. |
| R4 | Downbeat/bar 1 is unreliable (pickups, intros, variable tempo). | Reuse grid confidence; surface warnings; manual alignment; never auto-change project BPM. |
| R5 | Loudness code correctness. | Test against EBU Tech 3341/3342 vectors (synthetic reproductions). |
| R6 | Copyright. | Generators emit only generic rhythm templates and empty clips; no melody/bass/vocal transcription; export-exclusion tests incl. sends/offline render; wording avoids legal claims. |
| R7 | `DOC_KINDS` is validated by the running Electron main process. | New kinds need `electron/main.ts` / `db.ts` allowance; `withLocalFallback` already covers a stale main process. Plan for an app restart after update. |
| R8 | Project undo shares one history. | Track Tracer keeps its own history for analysis edits; only arrangement generation touches project history. |
| R9 | Remote companion / Launchpad follow Production Studio. | Check `launchpad.setActiveStudio("production")` and remote actions are unaffected (new bus only). |
| R10 | Legacy: 36 modified/untracked files exist now, including Live FX and Launchpad help. | Track Tracer work will be isolated in `src/tracer`, `src/ui/tracer` and small hooks. No reformatting of existing files. |

## 8. Quick wins vs. new capability

**Deliverable quickly from existing code (T1):** tab + library picker/context menu; reference playback on its own bus; waveform from cached bands; beat/bar ruler from the library grid; manual section markers with snap; loop section / N bars; manual-offset alignment; basic A/B with manual gain; project link + persistence; export-exclusion tests.

**Mostly reuse plus modest new DSP (T2–T3):** RMS/energy curve and band activity (cached data), coarse sections (existing detector as seed), stem-assisted activity (existing stems), rhythm view (drum transcriber on the Drums stem), generic MIDI groove generator.

**Genuinely new signal processing (T2/T6):** self-similarity/novelty structure, repetition grouping, K-weighted loudness, true peak, stereo width, short-term loudness matching.

**Research / model-dependent (not promised):** instrument-level classification (kick vs clap vs hat in a full mix, pads/arps/risers), validated downbeat tracking, tempo-change detection.

## 9. Refined phased plan

The spec's T0–T8 order stands, with these adjustments:

- **T1** stays first and is entirely manual + existing data, including the export-exclusion test suite and the recorder-leak test (R1), so the safety property is proven before analysis adds complexity.
- **T2** is split: **T2a** energy/band curves + phrase grid + seeded sections (existing data, small DSP), **T2b** novelty/self-similarity structure. Ship T2a first.
- **T3** drops "enhanced instrument classification" to a clearly labelled *experimental, off by default* item with no commitment; levels 1 and 2 (frequency/rhythm, stems) are in scope.
- **T6** loudness module is built and validated **before** the A/B matching UI so matched comparison is trustworthy; basic manual gain A/B already exists from T1.
- **T4** generated content is limited to markers, tracks, empty clips, notes/tasks and generic grooves (as specified).
- **T5** coach is rule-based; AI explanations optional and consented.
- **T7–T8** as specified (documentation, in-app Help, Learn lesson, checklist, changelog/About).

Per-phase acceptance maps to the spec's 20 test criteria; items 1–4, 11–13, 17–18 are testable in T1.

## 10. Decisions requested

- **D1 – Recorder routing.** Should the reference be audible in the master mix recorder / audio-visual recorder? Recommendation: **never recorded**; route after the recorder tap.
- **D2 – Sequencing with uncommitted work.** Commit or park the Live FX / Launchpad changes before T1 touches `WebAudioEngine.ts` and `core/engine/types.ts`, or accept a minimal separate hunk.
- **D3 – Storage.** Use `DocStore` kinds + a small `tracer` block in the project, rather than new SQLite tables. Recommended.
- **D4 – Time signature.** Support 4/4 only in T1–T3 (project and grid assume it); estimate/override later.
- **D5 – Reference gain default.** −8 dB as specified, applied on the reference bus only.
- **D6 – Instrument classification.** Confirm we do not ship a model-based classifier until one is validated and licence-checked.
- **D7 – Tab label/placement.** "Track Tracer" as the sixth tab after Drum Transcriber (the spec's list omits the existing Drum Transcriber tab).
- **D8 – Keyboard.** Whether Space controls the shared transport inside Track Tracer (recommended) or the Drum Transcriber's stand-down model.
