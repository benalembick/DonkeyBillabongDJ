# AI Set Studio

AI Set Studio prepares ordered DJ sets from the local Music Library. It does not analyse audio a second time: it reuses library analysis, beat grids, cues, Track Intelligence and preparation records. Suggestions are explainable planning aids; changes are previewed and playback starts only from an explicit action.

## Available workspaces

- **Set Builder** creates a set from an energy curve, anchor tracks or flexible groups. Set duration, energy range, overlap and the library's real track lengths produce the initial estimate.
- **Energy Arc and timeline** show target versus actual energy over cumulative time. Tracks can be added, replaced, reordered, locked or made flexible, with notes, undo, redo and autosave.
- **Recommendations and Next Move** rank the local library using neighbouring tracks, BPM, harmonic relation, energy, genre, mood, structure and duration. Hard rules can constrain BPM, tempo jumps, keys and harmony. Missing facts lower confidence instead of being invented.
- **Auto Fill Empty Slots** optimises the full sequence while retaining anchors and placed tracks, avoiding duplicate audio and respecting duration. It always shows a proposal first and can be scoped to a playlist, crate, Smart Crate or folder.
- **Improve a Set** opens a playlist or saved set as a working copy, identifies weak transitions, previews replacements or resequencing, and compares before/after. The source playlist changes only after explicit confirmation.
- **Auto Cue** stages hot-cue and mix-region suggestions from cached analysis. Review, rename, move, audition, accept or reject them. Existing user cues are protected and the original pad layout can be restored.
- **Transition Lab** prepares pair-specific mix timing, tempo behaviour, key lock, crossfader automation, cut-only EQ automation and Echo Out. Preview uses the real decks safely, saved transitions are versioned, and Auto DJ falls back when one cannot be honoured.
- **Blend Groups and journeys** define reusable pools by energy, BPM, key, genre, mood and vocal preference, with anchors and membership locks. A journey can create a sectioned set with group-scoped recommendations and fill.
- **Library Intelligence** derives set features from cached analysis and exposes provenance. Approved Track Intelligence wins over labelled legacy values and audio estimates. Legacy Review supports persistent keep/adopt/defer decisions, safe bulk adoption and undo without deleting the legacy record.
- **Lighting Preparation** can generate editable Show Studio material for a prepared set. It never silently replaces saved lighting or arms an output.

## Event-linked projects

**Build Stage in AI Set Studio** creates or reopens the single project linked to an event stage. It receives the planned duration, energy range/target and an immutable versioned candidate snapshot. Recommendations and Auto Fill stay within eligible snapshot candidates.

When event pools, restrictions, files or planning targets change, **Review changes…** separates candidate membership changes from mandatory eligibility changes. It identifies affected selected, locked and must-play tracks and adjacent transitions. **Retain** keeps the existing snapshot; **Refresh** appends a new version and updates planning targets. Neither action resequences tracks, removes prepared work or overwrites transitions.

## Outputs and hand-offs

- Preview privately where four-channel routing is available, or use a safe free-deck fallback.
- Load or audition on decks A/B, queue next, or create a new playlist in set order.
- Standalone sets can use the normal Auto DJ workflow. Event-linked sets use the validated **Start Prepared Stage Set…** workflow.
- Save a versioned copy, export M3U8, or export/import a full `.dbdjset.json` document.

No recommendation guarantees crowd response. Mood is rule-based, vocal evidence needs STEMS, phrase features assume 4/4, and a Prepared Stage Set is a fixed validated order rather than an adaptive queue.
