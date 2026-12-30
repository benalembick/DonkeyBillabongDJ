# DonkeyBillabongDJ – Unified Show Control: Codex implementation prompt

You are implementing **Unified Show Control** in DonkeyBillabongDJ: one coordinated system in which **VDJ Studio (visuals)** and **Lighting Studio (physical DMX lighting)** share colour, energy, beat, scenes, timeline, transitions, automation, the Virtual Stage and the Launchpad MK2, while each keeps its own engine, its own safety and its own blackout.

Work continuously and unattended. There are **no routine approval checkpoints**. Prefer working, integrated, testable functionality and a usable production build over documentation. If a feature is blocked, record why, defer it, and continue with the next. The only thing you must never do without supervised, explicit operator authorisation is **activate physical output** (see §3).

---

## 1. Repository facts (verify, do not assume)

Repo: Electron 44 / Chromium 152 / React 19 / TypeScript, Windows 11 development machine, macOS is also a target. Current version **0.1.80**. Tests: Vitest. Production build: `npm run build` (loads from `dist/`, run with `npm start`).

**Tooling quirks on this machine**
- Run Vitest from PowerShell: `$env:VITE_CONFIG_NATIVE_IGNORE_WARNING="true"; npx vitest run <paths>`. Git Bash cwd casing breaks tests.
- `npx tsc --noEmit` printing nothing means clean.
- Heredocs and Python text mode mangle escapes/line endings on Windows. Write files with the editor tools; check for LF/CRLF flips.
- Two timing/load-sensitive tests (`stem-mix.perf`, `converter`) fail under load and pass alone. Do not "fix" them as part of this work.
- The operator may have the app running. **Never stop or restart it.** Verify in an isolated build (copy the repo without `node_modules`/`dist`/`.git`, junction `node_modules`, `npm run build`, launch with a throwaway `userData` directory and a remote-debugging port, simulated audience display). Never delete a `node_modules` junction recursively.

**Existing architecture you must build on, not replace** (read each before touching it):

| Area | Where | What it already provides |
|---|---|---|
| VDJ visual engine | `src/vdj/engine`, `src/vdj/studio`, `src/vdj/palette`, `src/vdj/safety`, `src/vdj/output` | Renderer, presets, palette engine, visual safety policy, audience output window |
| Creative Studio layers | `src/vdj/layers/*` (`LayerStudio`, `compositor`, `visualClock`, `animation`, `launcher`, `eventVisuals`, `regionalGuard`) | Layer composition, authoritative visual transport clock + `ClockState`, keyframe animation, beat/tempo source (`tempoMode`, `beatSource`), scene store, launcher, Event Set stage follow (`EventVisuals.setFollow`) |
| Visual Show Designer | `src/vdj/show/visualShow.ts`, `showPack.ts`, `src/ui/vdj/ShowDesigner.tsx` | `VisualShow` (tracks of clips + markers), `prepareShow` validation/snapshot, `ShowRunner` (edit/preview/live), `.dbdjshow` packages (media manifest only today) |
| Lighting core | `src/lighting/DmxEngine.ts`, `LightingService.ts`, `io.ts`, `protocol.ts`, `usbPro.ts`, `fixtures.ts`, `flashGuard.ts` | DMX engine, universes, outputs `artnet`/`sacn`/`usb-pro`, Art-Net input, fixture patch, output **arm/disarm**, blackout, rapid-flash guard |
| Lighting performance | `src/lighting/performance/*` | Colours/palettes, 34 effects, fixture parameters, calibrated moving-head control |
| Music intelligence | `src/lighting/intelligence/*` | Shared analysis (bands, energy states, sections), mappings, rule-based Director (Manual/Suggest/Assisted/Automatic) |
| Lighting shows | `src/lighting/show/*` (`ShowStudio`, `model`, `evaluator`, `templates`, `automation`) | Timeline shows, templates, recording |
| DJ↔Lighting integration | `src/lighting/integration/*` (`DjLightingIntegration`, `blend`, `ownership`, `triggers`, `presets`, `latency`, `setLighting`, `CombinedRecorder`) | DJ-aware triggers, layer ownership, **output latency compensation (advance-only, max 250 ms)**, combined recorder |
| Timing | `src/lighting/timing/TimingDiagnostics.ts`, `src/lighting/validation/MusicalEventValidator.ts` | Tick/jitter diagnostics, musical event validation |
| Virtual Stage | `src/lighting/stage/*` | Stage model, floor plan, projection, homography, photo import, stage packages |
| Launchpad MK2 | `src/controllers/launchpad/*` (`profiles`, `visualActions`, `lightingActions`, `showActions`, `integrationActions`, `laserActions`, `Mk2Driver`) | Profiles, DJ/lighting/visual/show actions |
| Portable packages | `electron/package/*`, `.dbdjpack`, `.dbdjshow` | Export/import with integrity checks |
| Laser | `src/laser/*` | Separate laser studio with its own session-only authorisation gate. **Out of scope**; do not add laser coupling |
| Docs | `docs/LIGHTING.md`, `docs/architecture/{dj-lighting-integration,lighting-performance-integration,lighting-show-studio,virtual-stage-designer,launchpad-performance-integration,external-lighting-integration}.md`, `docs/VDJ_*`, `docs/user-guides/event-sets.md` | Behaviour and safety contracts |

Start by reading those architecture documents and the existing tests under `tests/` for each area. Every new capability must be an **adapter or coordinator that composes these modules**; do not fork them.

---

## 2. Release management comes first (WP0)

Before any new feature work:
1. Inspect `git status`, `git log`, the current branch (expected `creative-studio/show-designer`) and tags (`v0.1.80` exists). Do not discard unrelated changes.
2. The branch contains commits after the `v0.1.80` tag (Creative Studio fixes, resizable VDJ panel, tidy tabs, startup-restore fix). Run the full test suite and `npx tsc --noEmit`, run `npm run build`, then release these as **0.1.81**: bump `package.json` (and lockfile metadata), update `CHANGELOG`/progress register, commit, annotated tag `v0.1.81`, integrate into `main` with a fast-forward if possible.
3. **Do not push, publish, force-push, touch signing credentials or release workflows.** Local commits and tags only.
4. Then create the working branch `unified-show-control/usc-1` from the release. After the release, **stay on 0.1.81** (no further bumps unless the operator asks).
5. Keep large raw evidence (screenshots, JSON, logs) local and uncommitted under `docs/testing/usc/`. Commit small, reviewable, working increments.

---

## 3. Safety, authorisation and hard prohibitions (non-negotiable)

**Physical output.** DMX is transmitted only while the output is **ARMED**. Arming is an explicit, supervised, operator action. Therefore:
- **You must not arm, enable, or transmit to any real DMX interface, Art-Net node, sACN receiver, or fixture**, in development, tests or validation, unless the operator is present and explicitly authorises that specific action in that session. Authorisation is per-session, starts closed, never survives a restart, and is revoked by any interface state change (mirror the existing laser gate pattern and `LightingService` arm/disarm semantics).
- All automated tests use the simulated/loopback sinks, a recording output sink, or localhost sockets bound to a test port. Never broadcast `255.255.255.255` from tests.
- New unified features **never** add a new physical output pathway, never arm by themselves, never clear a blackout, never raise a master/limit, and never bypass `flashGuard`, the maximum-output limit, the visual safety policy, or `regionalGuard`.

**Blackout.** One operator Blackout must black out visuals and lighting together, immediately, from the header, the Launchpad and the keyboard. Blackout **always wins** over every automation (show timeline, Event Set follow, intelligence/Director, colour sync, movement coordination, transitions). Automation may never release a blackout. Restore is an explicit operator action. Visual-only and lighting-only blackouts remain available.

**Safety layers stay independent and are only ever tightened by coupling:** the visual photosensitivity guard, the regional guard, the lighting rapid-flash guard and max-output limit, and the laser gate are separate. Coupling may reduce intensity or rate. It must never increase either side beyond its own limits. If one side is limited, do not "compensate" on the other.

**Other prohibitions:** no weakening of any photosensitivity threshold; do not change `RUNTIME_ASSESSMENT_REVISION`; do not unlock restricted visualisers; do not weaken Electron security, IPC validation, CSP or preload exposure (every new IPC channel validates and bounds its input); no unrelated audio-engine changes (no key-lock DSP, buffer/latency or shader pre-compilation changes); no destructive migrations (persisted data migrates forward, tested, with the old data left readable); do not modify the operator's real library or settings during testing (use throwaway profiles); do not publish externally. Privacy: never include the operator's name, email or project details in any external request.

**Honesty.** Never claim physical hardware, macOS or real-network acceptance that was not performed. Label every result **simulated** or **physical**. This task is *hardware-validation ready*: you build the tooling, procedures and checklists so a supervised validation can be run later; you do not perform or claim it.

---

## 4. Product model (decisions already made)

- **One show document, two engines.** A *Unified Show* references (does not absorb) a visual scene/show and a lighting scene/show and adds the coupling layer. The existing `VisualShow` and lighting `ShowStudio` documents remain valid on their own; unified shows are a new versioned document that embeds or references them. Existing saved data opens unchanged.
- **Single shared clock.** The VDJ `VisualClock` remains authoritative for visual time. The lighting engine's show position and the master deck beat grid are the musical reference. Define one small `UnifiedClock` adapter that exposes (pos, running, rate, beat phase, bpm) derived from the master deck / manual tempo / free-running source, feeds both engines, and carries a per-engine **latency advance** (visual 0 by default; lighting from the existing latency compensation). Advance applies only to content known ahead of time (timeline, quantised triggers, transition progress); live-detected events are never advanced.
- **Colour is the common currency.** A single shared palette model (extend `src/vdj/palette` and `src/lighting/performance/colours.ts` through an adapter; do not break either) with perceptual conversion (OKLab/OKLCH or equivalent) between visual palette colours and DMX fixture colour channels (RGB, RGBW/RGBA/RGBAW+UV, CMY, colour wheel nearest-slot, colour temperature), including fixtures that cannot reproduce a colour (report the nearest achievable and the error).
- **Unified control surface.** A new **Unified** area under Lighting/VDJ navigation (or a clearly labelled panel reachable from both) with: coupling status, automation mode, shared palette, combined scene launcher, combined timeline, mapping/wizard, validation/latency, packages. Reuse the Creative Studio visual language (icon-led collapsible sections, `StudioSection`, scrollable panels, resizable panel).

---

## 5. Work packages (execute in order; each ends with tests + a working UI path + a live check on an isolated build)

For every WP: write the pure engine logic first (deterministic, unit-tested, no DOM), then the service/IPC/UI wiring, then simulated live validation with real screenshots, then update the progress register. Persist state with versioned, sanitised schemas (bounded sizes, tolerant of unknown fields, forward migrations tested).

### WP1 – Shared colour core
*Covers: automatic visual→lighting colour matching; lighting→visual colour matching; shared colour palettes.*
- `SharedPalette` type (named, ≤ 16 colours, roles: primary/secondary/accent/background/highlight) with adapters to/from the VDJ `Palette` and lighting palettes. Palette library persisted; import/export JSON.
- **Visual→lighting:** sample the final Program composite (the audience picture after safety) at a bounded rate (≤ 10 Hz, downsampled ≤ 64×36, reusing the existing sampling pass where possible) and derive dominant/accent colours (k-means or histogram in OKLab, temporally smoothed, hue-stable, hysteresis against flicker). Also a *palette-driven* mode that uses the active visual's declared palette with zero pixel sampling.
- **Lighting→visual:** push the lighting scene's colours into the visual palette/tint/layer colours through a bounded, rate-limited channel that respects visual safety (only dimming/slew limits apply; colour changes are never sudden full-frame flashes).
- Per-fixture-group modes: Off / Follow visual / Lead visual / Shared palette / Complementary / Analogous, with smoothing time, saturation/brightness caps, white-balance and fixture colour-gamut correction. Direction (visual→lighting, lighting→visual, bidirectional with a single leader to prevent feedback loops; assert there is never a feedback oscillation in tests).
- Acceptance: deterministic unit tests for conversion round-trips and gamut clipping; a loop test proving bidirectional mode converges and does not oscillate; sampling cost < 1 ms/frame budget measured; flash guard unaffected.

### WP2 – Screen region → fixture mapping
- `RegionMap`: assign rectangular/polygonal screen regions (and named zones: left/right/top/bottom/centre/foreground/background) to fixtures or fixture groups, with weights. Region colour = smoothed mean/dominant colour of that region of the Program output.
- Editor: drag regions over a preview of the Program output; auto-suggest from fixture positions in the Virtual Stage (WP14); presets (L/R wash, 3-zone, 5×3 grid for pixel bars).
- Works with RGB/RGBW fixtures, pixel/matrix fixtures (`src/lighting/pixel`) and groups; unmapped fixtures untouched. All mapped output goes through the normal lighting layers/ownership (a dedicated `unified` layer, LTP/HTP rules documented), never directly to DMX.
- Acceptance: unit tests (region sampling on synthetic frames), performance budget, no new pixel read-backs beyond the shared sample.

### WP3 – Coordinated intensity and movement
*Covers: coordinated visual and lighting intensity; coordinated moving-head movement.*
- **Intensity:** a Unified Master and per-side trim; coupling curves (linear/ease/duck), "follow visual brightness" and "visual follows lighting" modes, ducking (e.g. lighting dips on visual flash cue), all clamped by each side's own limits and guards. Rate-limited; flash guard applies after coupling.
- **Movement:** drive moving-head pan/tilt targets from visual motion (centroid/optical energy of a region or a Creative Studio layer's transform/animation), from beat/phrase patterns, or from the stage (Virtual Stage targets). Reuse the calibrated movement system: **nothing moves until a head's calibration is enabled**; honour pan/tilt limits, speed limits, and the "do not move while blackout" rule. Smooth with jerk/acceleration limits to protect hardware.
- Acceptance: unit tests for coupling curves and limits; movement never exceeds configured limits or speed; uncalibrated heads never move.

### WP4 – Shared beat, musical triggers, energy and mood
*Covers: shared beat and musical triggers; shared musical energy and mood response.*
- One **Musical Event Bus** fed by the existing master-deck timing and `lighting/intelligence` analysis, consumed by both engines: beat, bar, phrase, downbeat, build, drop, breakdown, section change, energy state (five states with hysteresis), mood (extend the Director's classification into a small bounded mood vocabulary), silence, deck change.
- Visual side: expose events as animation triggers (the existing `beat` and stage/cue triggers; complete the **beat-trigger events** deferred earlier: per-beat/bar/phrase firing with quantisation and latency advance only for known-ahead events).
- Lighting side: expose as DJ-integration triggers/mappings (reuse `integration/triggers`, `MusicalEventValidator`).
- Event provenance (source, confidence, whether inferred-after-the-fact) is preserved and shown; detected events are never advanced.
- A mood→look table (Unified Style) that selects coordinated visual+lighting behaviour per energy state/mood, editable, with 14-style compatibility (reuse Director styles).
- Acceptance: event bus unit tests, deterministic replay of a recorded event stream, measured end-to-end jitter in simulation.

### WP5 – Combined scenes and transitions
*Covers: combined visual and lighting scenes; coordinated scene transitions.*
- `UnifiedScene` = { visual scene ref (+ optional layer overrides), lighting scene/look ref, shared palette ref, coupling settings, mood tags, thumbnail }. Create from the current live state ("Capture combined scene"), edit, duplicate, tag, favourite, import/export. Missing referenced items are reported (never crash) and the scene still loads what it can.
- **Coordinated transition:** one take = visual transition (existing kinds) + lighting transition (crossfade/fade-through-black/cut/colour sweep/movement pre-position) with independent but linked durations, shared easing, and an optional lighting **pre-roll** equal to the measured latency (known-ahead only). Next→Take model for both; Preview (Next only, nothing goes to the audience or to hardware).
- Under blackout: takes are held, never released (match the Show Designer behaviour).
- Acceptance: unit tests for transition timing and held-under-blackout; live check that both sides land together within the measured latency.

### WP6 – Combined Show Designer timeline
- Extend the Show Designer (visual) into a **Unified Show Designer**: additional lighting tracks (scene/look, colour, intensity, effect, movement, trigger clips) alongside the visual tracks and the existing markers (including hold-until-Go markers). Reuse `lighting/show` evaluator and `vdj/show` runner; do not duplicate their logic: the Unified runner drives both from one transport.
- Validation (extend `prepareShow`): gaps, missing scenes/fixtures, unreachable fixtures, flash-rate risk, movement limit violations, clips beyond duration, per-side issues grouped, and a combined summary. Preview/Live/Edit modes identical in semantics to today; Live never arms hardware by itself.
- Recording: capture live operator actions into the timeline using the existing `CombinedRecorder`.
- Complete the deferred items: clip **drag-resize**, per-clip transition override, snap-to-beat/bar grid, zoom, undo/redo.
- Acceptance: unit tests for runner determinism across both tracks, seek/pause behaviour, hold markers, blackout.

### WP7 – Presets, templates, Event Set automation
*Covers: combined show presets and templates; Event Set automation.*
- Combined **show templates** (Scouts Disco, Christmas, Birthday, Wedding, Corporate, DJ Club, Photo Slideshow, Community, plus a Concert/Festival and a Quiet/Ambient set): each ships with placeholder visual scenes, lighting looks, palette, coupling defaults and mood mapping; scenes/fixtures are user-assigned and validated.
- **Event Set automation:** each Event Set stage may reference a UnifiedScene/Unified Show; follow modes (off / prepare / take) as today; stage clock drives both engines; manual override always wins and returns to automation explicitly; never under blackout; stage changes are logged; plans are never modified by the visual/lighting side.
- Acceptance: tests for stage follow, override, blackout, and malformed plans.

### WP8 – Virtual Stage combined preview
- Extend the Virtual Stage so fixtures render their live (or previewed) colour/intensity/position **and** the visual output appears as a screen/projection surface in the stage model (use existing `projection`/`homography` and stage assets). Previews are read-only simulations of what *would* be sent; they never require armed output.
- Use the stage to suggest region→fixture mapping (WP2) and moving-head targets (WP3). Provide a scrubbable preview of the Unified timeline.
- Acceptance: rendering tests on a synthetic stage; no physical-output coupling.

### WP9 – Unified Launchpad MK2 performance profile
- New profile in `src/controllers/launchpad/profiles.ts` (+ `unifiedActions.ts`) giving: combined scene pads (Next/Take), palette pads, energy/mood pads, coupling mode pads, hold/flash pads that respect both guards, transition select, tempo source, a **single shared blackout pad** and restore, automation/manual override pads, page switching to existing DJ/lighting/visual profiles. Colours/feedback reflect real state (armed? preview? held? overridden?). Must degrade safely when no Launchpad is present. Reuse existing driver and surface registry; no new MIDI/Ports security surface.
- Acceptance: unit tests of mapping and state feedback with the fake driver; update `docs/testing/launchpad-hardware-test-checklist.md` with a Unified section (do not claim physical results).

### WP10 – Automation modes and manual overrides; intelligent automatic selection
*Covers: manual overrides and automation modes; intelligent automatic visual and lighting selection.*
- Four modes (reuse Director vocabulary): **Manual / Suggest / Assisted / Automatic** for the unified layer, selectable independently for colour sync, intensity, movement, scene selection. Default **Manual** at every start; nothing automatic runs at start-up.
- Per-parameter override: touching a control pins that parameter until released (visible chips, "Return to automation", "Release all").
- **Intelligent selection:** rule-based (not a trained model; show reasons and confidences) choice of UnifiedScene/palette/transition from energy state, mood, section, time-since-last-change, tags, recent history (anti-repetition), operator favourites and Event Set stage. Suggest = propose with one-tap accept; Assisted = auto-prepare to Next, operator takes; Automatic = takes at phrase boundaries with a minimum dwell time and never under blackout or override. Full decision log.
- Acceptance: deterministic tests with scripted music/energy streams; override precedence tests; never-take-under-blackout test.

### WP11 – Fixture mapping & configuration wizard
- Guided wizard (reuse `stage-capture-setup-wizard` patterns): choose interface/protocol, universes, patch fixtures from definitions (and QLC+ import), group them, place them on the Virtual Stage, assign regions and roles (wash/spot/beam/pixel/strobe/haze), calibrate moving-head limits, pick the colour model per fixture, test each fixture individually **in simulation by default**. A "send a test to a real fixture" step exists only behind the supervised authorisation flow of §3 with an on-screen explanation and a hard time/level limit.
- Produces a validated, saved *Unified Rig* configuration; detects conflicts (overlapping DMX addresses, universe overflow, missing definitions, uncalibrated moving heads) and explains how to fix them.
- Acceptance: wizard state-machine tests; conflict detection tests.

### WP12 – Physical DMX integration & validation; Art-Net and sACN compatibility
*Covers: physical DMX output integration and validation; Art-Net and sACN compatibility validation.*
- Build a **Validation Suite** (pure functions + UI) that can be run against the simulated sink now and a real interface later:
  - Frame-rate and jitter measurement per universe (reuse `TimingDiagnostics`), dropped/late frames, sequence numbers, universe/port-address mapping, priority (sACN), synchronisation packets where supported, unicast vs broadcast/multicast behaviour, 0-based vs 1-based universe numbering, and DMX512 timing constraints for USB-DMX adapters.
  - Packet conformance checks against the Art-Net (ArtDmx, ArtPoll/ArtPollReply, ArtSync) and sACN/E1.31 (root/framing/DMP layers, CID, source name, priority, sequence, stream termination) specifications, using captured/generated packets; include golden-packet unit tests.
  - A loopback receiver (localhost only) that decodes what the app sends and asserts correctness; a self-test mode that exercises the protocol encoder without any network I/O.
  - Compatibility report (per protocol/interface: pass/warn/fail with explanations) exportable as JSON/Markdown.
- **Hardware validation readiness:** produce `docs/testing/usc/HARDWARE_VALIDATION_CHECKLIST.md`: step-by-step supervised procedure (which interface/node/fixtures, prerequisites, expected results, abort criteria, how to record results, how to blackout/disarm at any time). Every step requires an operator present. Mark all results *pending – not performed* in the register. Do **not** execute it.
- Acceptance: golden-packet tests pass; loopback test passes; nothing transmits on a non-loopback interface in CI/tests.

### WP13 – Latency measurement and compensation
- Extend `lighting/integration/latency.ts`: a guided **visual-to-lighting latency measurement** workflow: an on-screen flash/marker test pattern (photosensitivity-safe: one slow low-contrast pulse, bounded rate, never during blackout, operator-initiated, with an explicit warning) paired with a lighting pulse; the operator measures the offset externally (phone slow-motion camera or light sensor) and enters it, **or** enters taps/clicks to align; also measure what the app can measure itself (frame→packet scheduling delay, output tick jitter) and report it separately from the externally measured path latency.
- Store per protocol/universe/fixture group, and per visual output (the audience display has its own latency). Compensation is **advance-only for known-ahead content**, capped (existing 250 ms), and never delays DJ audio. Show spread between universes, residual error, and a confidence note. Re-run/verify tool.
- Acceptance: unit tests for compensation maths and caps; simulated sync-accuracy measurement (operator vs visual vs lighting timestamps) with p50/p95/max reported.

### WP14 – Safety, authorisation and blackout coordination (cross-cutting; implement alongside WP1–WP13)
- A single **UnifiedSafety** coordinator that owns: combined blackout (+ independent visual/lighting blackout), restore, authorisation state display (visual output state, lighting armed state, laser untouched), maximum combined output limit, and a **combined flash/rate budget** that lowers coupled changes if either side is near its limit.
- A visible banner/state chip row: ARMED/DISARMED, PREVIEW, BLACKOUT, OVERRIDE, AUTOMATION MODE, SIMULATED.
- Tests: blackout wins over each automation source (colour sync, intensity coupling, movement, show runner, Event Set follow, Director, transitions in flight, Launchpad holds); restore only by operator; no code path arms hardware; flash guard still bounds output when coupling is aggressive; fail-closed on malformed input.

### WP15 – Portable show packages with embedded media
- Extend `.dbdjshow` (version bump with forward-compatible reader, old packages still import) to a **complete portable Unified Show package**: unified show, referenced visual scenes, lighting looks/shows/scenes, shared palettes, coupling settings, Unified Rig (fixture profile references and patch, with no hardware identifiers required), Virtual Stage references, and **embedded media files** (images/videos/SVG/mask assets) with SHA-256 per file and a package manifest.
- Streaming write/read for large packages (no full-file memory load; support > 4 GB via the existing `.dbdjpack` machinery or a documented chunked container); resumable-safe, cancellable, atomic (write to temp then rename). Size/count caps and zip-slip/path-traversal protection; media re-imported through the existing media-library checks (type sniffing, size limits) and **re-id'd with remapping**; import is non-destructive (always creates new items) and reports missing/conflicting items; integrity failure aborts cleanly.
- Never embeds secrets, credentials, real library paths or user identity; strips absolute paths.
- Acceptance: round-trip tests (export→import equality modulo ids), tamper detection, traversal tests, large-media test, interrupted-write test, cross-platform path test (Windows ↔ macOS path normalisation).

### WP16 – Performance and regression
- Benchmarks (simulated): CPU, memory, frame rate with unified features on vs off; sampling cost; colour-sync latency; event-bus jitter; timeline runner tick cost; package export/import times. Compare against the 0.1.81 baseline in an isolated baseline build, same procedure for both (2 decks playing, fixed phases). Report underruns (must be 0), clock stalls (must be 0), preview/audience fps, working-set drift over a ≥ 6 minute soak.
- Regression suite: all existing tests pass (except the two known load-sensitive ones, which must pass alone); new tests for every WP; golden-packet and loopback tests; a smoke script that walks every new UI surface on an isolated build and captures real screenshots to `docs/testing/usc/`.
- Do not regress the existing Lighting L1–L5, Laser, Virtual Stage, Event Sets, Creative Studio, Launchpad or DJ playback tests.

### WP17 – Production build and handover
- `npm run build` clean; `npx tsc --noEmit` clean; produce an isolated build and report its exact path; rebuild the repo `dist/` and `dist-electron/` at 0.1.81 from the final code (do not restart the operator's app).
- Update: `docs/` (architecture doc `docs/architecture/unified-show-control.md`, user guide `docs/user-guides/unified-show-control.md`, progress register `docs/UNIFIED_SHOW_CONTROL_PROGRESS.md`, technical-debt register entries), in-app Learn/help text for new controls, and the Launchpad checklist.
- Update the auto-memory/status notes if the environment provides them.

---

## 6. UX requirements

- Everything reachable from the existing navigation; no orphan panels. Follow the Creative Studio conventions: icon-led collapsible sections, jump chips, scrollable panels, resizable side panels with a visible drag bar and double-click home position, real labels and tooltips, no jargon without a hint.
- Always-visible header controls: combined **BLACKOUT**, automation mode chip, output state chip (SIMULATED/PREVIEW/ARMED), Mini DJ.
- Every automatic behaviour is explainable ("why did this change?") and interruptible.
- Empty states explain what to do next; destructive actions confirm; errors are specific and recoverable.
- Accessibility: keyboard operable, focus visible, colour is never the only signal.

## 7. Engineering standards

- TypeScript strict, no `any` leaks across module boundaries; pure logic separated from I/O; small modules; deterministic where possible (injected clocks/RNG).
- Every persisted schema: versioned, sanitised, size-bounded; unknown fields tolerated; corrupted data falls back safely and never crashes startup; no startup change for existing users (new features default off/Manual/disarmed).
- IPC: typed, validated, bounded, rate-limited where continuous; no new renderer privileges.
- No new runtime dependency without a written justification in the progress register; prefer none.
- Performance: no per-frame allocations in hot paths you add; sampling shares the existing pass; timers are cleaned up; no leaks across show start/stop (soak-tested).
- Tests are meaningful (behaviour, not snapshots of implementation), include failure/edge cases, and run in the normal Vitest suite.

## 8. Live validation protocol (simulated)

For each WP that has UI or runtime behaviour: launch an isolated build with a throwaway profile, simulated audience display and simulated DMX sink; drive the UI through the real controls (DOM events/CDP); assert state and measure timing; capture real screenshots. Verify blackout holds against every new automation path. Record sync accuracy (operator vs audience vs lighting-sink timestamps; median/p95/max). Label everything **simulated**.

## 9. Source control rules

Branch `unified-show-control/usc-1` from the 0.1.81 release. Small commits with clear messages ending with the project's standard co-author trailer. Never push, publish or force-push. Never modify signing credentials or release workflows. Never discard unrelated changes. Keep raw evidence uncommitted. If something conflicts with an existing safety contract, the safety contract wins: defer the feature and record it.

## 10. Final report (end of the session)

Provide: release status (version, commit, tag, integration, build, pushed or not); per-WP status (Complete / Partial / Blocked / Not started) with the reason for anything not complete; user-visible functionality with real screenshots; architecture summary (new modules and how they compose existing ones); testing and performance (test counts, underruns, clock stalls, CPU/memory, fps, sync accuracy, golden-packet and loopback results, soak); safety (blackout/authorisation evidence, what was proven and the limits of each guard); source control and deployment (branch, commits, `dist/` status, exact isolated build path, uncommitted files, how to run); decisions, deferred items, known defects, technical debt, next steps; the **hardware validation status (clearly: not performed, procedure ready)**; and a short practical user guide covering: choosing a rig, running the wizard, picking a shared palette, mapping screen regions to fixtures, building a combined scene, building a unified show on the timeline, setting automation mode and overrides, using the Launchpad profile, measuring latency, running the validation suite in simulation, exporting a portable package, and what the operator must do (supervised) to arm real output.

**Priority if time runs short (do these first, in order):** WP0 release → WP14 safety/blackout skeleton → WP1 colour core → WP4 musical event bus → WP5 combined scenes/transitions → WP6 timeline → WP12 validation suite → WP13 latency → WP15 packages → WP2, WP3, WP7–WP11 → WP16/WP17 (always finish the build, regression run and report).
