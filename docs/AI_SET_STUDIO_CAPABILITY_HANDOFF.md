# AI Set Studio capability handoff

Use this summary when briefing another agent. It describes functionality available now in 0.1.59, including the Phase 7B planning foundation.

## Available now

- Analyse the local library in resumable background jobs and derive energy, danceability, brightness, bass, percussiveness, structure and rule-based mood. User values remain separate and take precedence.
- Create sets by duration, energy range, templates, anchors or flexible groups. Edit an Energy Arc Map and ordered slot timeline with locks, notes, undo/redo and autosave.
- Get explainable, confidence-aware recommendations based on neighbours, BPM, key, target energy, genre/mood, structure and duration. Unknown data reduces evidence instead of becoming a false zero.
- Use Next Move steering and hard rules, or preview/apply whole-sequence Auto Fill while preserving anchors and avoiding duplicate audio.
- Import a playlist/saved set into a working copy, inspect its real curve and weak transitions, and preview replacements/resequencing before explicitly updating the source.
- Generate reviewable Auto Cue suggestions and mix regions; nothing reaches a hot-cue pad until accepted.
- Prepare exact pair transitions in Transition Lab: mix points, length, tempo/phrase behaviour, key lock, crossfader, cut-only EQ and Echo Out. Auto DJ validates them and uses its existing safe fallback when necessary.
- Create reusable Blend Groups and journeys with membership constraints, anchors, ordering and bridge suggestions.
- Link one Set Studio project to an Event stage. It receives a versioned immutable candidate snapshot, duration/energy targets and current eligibility. Snapshot changes are compared and require Retain or Refresh.
- Validate and explicitly start a Prepared Stage Set. The running order and prepared transition identities are frozen; queue edits are locked; current restrictions/files are rechecked at load boundaries; manual intervention is supported and visible.
- Generate editable set-lighting preparation through the existing lighting safety path. It never arms output.
- Save/version/duplicate/search sets; create a playlist; use normal Auto DJ for standalone sets; load/queue/audition tracks; export M3U8 or the full DonkeyBillabong set document.
- Plan a complete event in **Event Sets → Event Plan**: ordered timeline, explicit stage offsets, gaps/overlaps, fixed/flexible timing, total-versus-target duration, event-wide energy control points and inherited/override stage objectives.
- Tighten event restrictions per stage with extra artist/genre exclusions and required BPM/key metadata. A stage cannot loosen an event rule.
- Inspect cross-stage allocations from selections, locks and linked Set Studio projects; filter by stage, preparation status, energy or title/artist/genre; identify missing, ineligible, stale and duplicate use; record an explicit reasoned repeat exception.
- Review all stage candidate coverage, prepared duration and Set Studio validation in one dashboard, with direct links back to the stage or project.
- Generate a versioned validated Event Execution Plan draft and explicitly confirm it after resolving blockers and acknowledging warnings. It freezes compact prepared orders, source revisions, schedule, constraints and effective energy. Confirmed history is immutable; later source edits show as stale and require a new version.
- Use the compact planning index for large libraries: worker-backed build/deltas, bounded filters, cancellation, superseded-result rejection and a mirrored local recovery path.
- Start from 20 reference templates, including Family Christmas Disco, Networking Event and Community Event. Templates create planning shape only; they create or approve no tracks.

## Boundaries agents must preserve

- Event activation, snapshot generation, validation and confirmation do not start audio.
- `AutoDJ` is the only automated playback executor. Do not add a parallel queue/deck path.
- Event, Set Studio, Live, lighting and controller stores have separate ownership.
- Recommendations are deterministic planning aids, not guarantees or crowd-response predictions.
- A Prepared Stage Set is immutable, not adaptive. The Phase 7B full-event document is a planning artefact only: it is not connected to Auto DJ and cannot start or advance stages.
- Cross-stage transition preparation, explainable allocation optimisation, automatic event execution, restartable event sessions and adaptive future changes remain later Phase 7 packages.
- Durable performance analytics, new controller modes and automatic physical lighting execution are not currently available.

## Sources of truth

- User Help: `src/ui/help/AiSetStudioHelpArticle.tsx`, `EventSetsHelpArticle.tsx`, `AutoDjHelpArticle.tsx`, `LiveBrowserHelpArticle.tsx`.
- Architecture: `docs/architecture/AI_SET_STUDIO.md`, `PHASE_6_5_ARCHITECTURE_DISCOVERY.md`, `PREPARED_SET_VALIDATION.md`.
- Phase 7: `docs/architecture/PHASE_7_DISCOVERY.md`, `PHASE_7_ARCHITECTURE.md`, `PHASE_7B_IMPLEMENTATION.md` and `docs/roadmaps/phase-7-event-aware-performance.md`.

## Remote Access companion (0.1.60–0.1.65)

Scope note: this file is the project's agent handoff; the sections above are AI Set Studio. Remote Access is a separate, shipped capability.

Available now:
- Opt-in, local-network phone/tablet/browser companion served by the desktop app (`electron/remote/*`, `src/remote/*`, built to `dist/remote`). Pairing by QR + PIN or host approval, revocable hashed sessions, permission profiles (Full DJ, DJ Assistant, Auto DJ Supervisor, Read Only), lock, master protection.
- Decks, mixer, hot cues, library search/load, Auto DJ monitor and queue management, all through `CommandBus` with source `"remote"`.
- **Remote Audio Output (R2A):** per-device-permissioned live Opus/WebRTC stream of the engine's master mix, headphone/CUE mix or one deck. Output modes Host only / Remote only / Host + remote, host-speaker fallback, optional host speaker delay (off by default), per-device volume/mute/delay, three quality presets.

- **R2.1 (0.1.63, uncommitted):** diagnostics (`src/remote/diag.ts`), capability detection (`src/remote/web/caps.ts`), physical checklist (`src/remote/checklist.ts`), audio-offer rate limit, Playwright validation (`scripts/remote-e2e`). **R2.2 (0.1.64, uncommitted):** client-only redesign (`src/remote/web/layout.ts`, `prefs.ts`, `NowPlaying.tsx`, `Waveform.tsx`, `LibraryParts.tsx`, `Workspace.tsx`); R2.3 not started; wait for approval.

- **R2.3 (0.1.65, uncommitted):** read-only collection browsing (`src/remote/organise.ts`, namespaced ids, no copies), shared-engine smart crates, temporary sorting, bulk `queue.addMany` (≤50 per request, confirm above 10, queue ≤300, partial-success detail), revision-aware sync (`meta.collRev`), new caps `collections.browse` and `events.view`. Remote cannot edit collections or start blends, prepared sets or events.

Boundaries agents must preserve:
- The renderer (`RemoteHost`, `RemoteAudioHost`) is the only authority; the main-process server only authenticates, permission-checks and relays. No generic command/IPC/file access is exposed; commands pass `busRule` and `commandCap`.
- Audio streaming is taken from engine taps (`WebAudioEngine.getRemoteTap`) inside the one engine, never OS loopback, never files. Streaming and listener failures must never reach the render path. `setHostOutput` gates/delays only the host speaker path; the master recorder, meters, cue and streams read before it.
- Listening permission (`DeviceRecord.audio`: off | master | all) is independent of control permission. Only the host can pick Remote only; remote-only never restarts at launch; the speakers must return if the last listener leaves unless the host chose "stay muted".
- Lock stops commands, not music and not listening. Auto DJ start/stop, Phase 7B stage advancement and full-event playback are not available through Remote. Lighting is never armed from Remote.
- Plain HTTP is not secure transport and must not be described as such. macOS support is not claimed until built and tested on a Mac.
- Not done: waveforms, loops, effects, stems (R3), collections/Set Studio/Event Manager (R4 rest), lighting/Virtual Stage (R5), guest requests (R6), hardening/HTTPS/mDNS (R7). Real iPhone/iPad Safari, Android and Mac browsers, Bluetooth/AirPlay and congested-network audio are untested. See `docs/architecture/REMOTE_COMPANION.md`.
