# Laser Studio — roadmap (Phase LS0 recommendation)

Complexity scale: **S** ≈ 1–2 sessions · **M** ≈ 3–5 · **L** ≈ 6–10 · **XL** > 10 (agent working sessions, relative). Estimates are rough.
Every phase: virtual-only unless stated; no commit/push/version bump without your approval; physical emission is never a test dependency.

## 1. Recommended changes to the proposed ordering

| Proposed | Recommendation | Reason |
|---|---|---|
| LS1 Foundation | **Split** into LS1A *Safety gate + capability model* and LS1B *PES provisional profile + catalogue + virtual 2D controls* | The existing app can already write DMX to a patched laser; closing that comes first |
| LS3 Timeline, LS4 Music sync | **Pull beat-time sync into LS3**; LS4 becomes *transport robustness, latency calibration tooling, test harness* | Show Studio already measures in beats and follows `deckTiming`; a timeline without sync isn't useful |
| LS5 Virtual Stage | Keep after LS4, but ship a **2D canvas laser preview in LS1B** | Early visual feedback without waiting for 3D |
| LS7 AI | **Move after LS8** | AI needs Tracer stabilised (T6/T8 undecided) and a mature timeline/snapshot flow; manual+integration deliver value sooner |
| LS6 Launchpad | Keep, after LS3 (needs clip/scene concepts), before LS8 | Performance banks need live-trigger model |
| LS9 Hardware readiness | Keep as *planning + gated design only*; **no coding without your explicit approval and external evidence** | Safety |
| LS10 Advanced | Keep, deferred indefinitely | |

**Recommended order:** LS1A → LS1B → LS2 → LS3 → LS4 → LS5 → LS6 → LS8 → LS7 → LS9 (gated) → LS10.

Optional capabilities placement: live performance recording → **LS6**; multi-laser choreography → LS3C/LS5 (group model in LS1); combined laser+conventional shows → LS8 (shares Show Studio ownership);
reusable musical templates → LS3C; external timecode → LS10 (clock interface exists from LS4); remote virtual preview → after R-series stabilises, post-LS8; rehearsal → LS5; portability/compatibility conversion → LS3C (remap, as in L4 `remapShow`); batch show preparation → LS8/LS7.

## 2. Phases

### LS1A — Laser safety gate and capability model  (M)
* **Objective:** make "a laser can never be driven by accident" true in the existing app, and lay the semantic capability types.
* **Scope:** `LaserOutputGate` in the final-frame stage; `LAYER_LASER`; laser row in `ownership.ts`; `Capability<T>`/`Verification` types; sanitisers; status chip component (virtual/blocked); `allowLasers` made inert for laser-profile fixtures; legacy `armAtStart` ignored for lasers; exit "hold" does not hold laser channels.
* **Exclusions:** any adapter, UI workspace, show, profile content, physical path.
* **Dependencies:** your decision D3; uncommitted work resolved (shared files).
* **Architecture changes:** `LightingService` frame path; `DmxEngine` claims; none to audio.
* **Source areas:** `src/lighting/LightingService.ts`, `DmxEngine.ts`, `integration/ownership.ts`, new `src/laser/{capability,safety}`.
* **DB:** none. **UI:** status chip in Lighting header and Fixtures (laser rows show "blocked").
* **Performance:** gate is O(laser channels) per frame; zero when no laser patched.
* **Safety boundary:** fail-closed default; no code opens the gate.
* **Tests:** gate forces zeros from every layer (desk/sound/perform/input/identify/show); legacy config; exit-hold; reconnect; property tests "no sequence of calls opens the gate"; existing lighting suite unchanged.
* **Acceptance:** a patched laser fixture emits only dark values under every source; all pre-existing lighting tests pass; audit of every `setChannel` path.
* **Risks:** behaviour change for existing laser users; touching the heavily used frame path.
* **Decisions:** D1, D3, D4.

### LS1B — PES provisional profile, pattern catalogue, virtual controls  (M)
* **Objective:** a profile, a (mostly empty) catalogue and a virtual laser you can poke.
* **Scope:** `LaserFixtureProfile` doc kind; PES provisional profile from the spec (both modes, ambiguities as data); generated `FixtureDef`; catalogue UI showing 25 unnamed slots with *unknown* geometry, user naming/tags/favourites; **VirtualAdapter** + 2D canvas preview with illustrative shapes; manual virtual controls (pattern, rotation, size, position, colour where known).
* **Exclusions:** timelines, effects, Virtual Stage 3D, physical adapter wiring.
* **Dependencies:** LS1A, D2, D5, DocStore edit.
* **Architecture:** `src/laser/{model,adapters/virtual,resolve,render2d}`; DocStore kinds.
* **DB:** `laserprofile` kind (schema 1). **UI:** Lighting → Laser Studio tab with **Overview, Patterns, Fixtures** only; Help article.
* **Performance:** lazy-loaded; canvas ≤30 fps; zero cost when closed.
* **Safety:** `outputEligibility:"virtual-only"` hard-coded; import forces provisional.
* **Tests:** profile parsing of every transcribed range; value-64 ambiguity; unsupported-capability reports; catalogue persistence; import/export round-trip; virtual preview determinism (snapshot of resolved state); no `PesDmxAdapter` reachable.
* **Acceptance:** all A-items shown as unverified in UI; nothing writes to DMX.
* **Complexity:** M. **Risks:** over-implying fidelity of virtual shapes. **Decisions:** D2, D5, D6.

### LS2 — Effect Builder  (M)
* **Objective:** reusable effects from supported capabilities.
* **Scope:** `LaserEffect`/`LaserAnimation` (curves, keyframes via existing `automation.ts` maths), loop/duration/beat-length timing, compatibility validation, presets; built-in conceptual effects (Pulse, Vortex, Heartbeat, Slow Drift, Colour Journey, Pattern Chase, Darkness…) defined **only from capabilities** (so e.g. Colour Journey is unavailable until colour table known — shown disabled with reason).
* **Exclusions:** timeline placement, live triggers.
* **Dependencies:** LS1B. **Architecture:** pure effect evaluator `f(effect, t)`. **DB:** `laserlib` kind. **UI:** Effects tab; progressive disclosure (simple ↔ keyframes).
* **Performance:** evaluation O(keyframes in window). **Safety:** rate limiter in resolver; no flashing effect default (pattern-change min dwell).
* **Tests:** interpolation, loop wrap, seeded randomness, unsupported-capability behaviour, preset round trip. **Acceptance:** effect output identical on repeated evaluation at same t.
* **Complexity:** M. **Risks:** effects that make little visual sense with unknown pattern shapes. **Decisions:** D7.

### LS3 — Show Timeline Designer  (L; three packages)
* **LS3A (M) Model + persistence:** `LaserShowProject`, lanes, clips, markers, groups, undo/redo, autosave/recovery, library list, versioning (save-as-version).
* **LS3B (L) Editor:** timeline UI generalising `ShowArrangementEditor`/`editorMath` (drag/trim/snap beat-bar-phrase, copy/paste, loop region, zoom/scroll), waveform + beat grid + structure markers from `TrackAnalysisView` (library analysis), scene level → parameter lane → keyframe progressive levels, blackout regions, inspector, embedded 2D preview.
* **LS3C (M) Sync + templates:** beat-time track shows following `deckTiming`, standalone free-run, quantised start, show templates, remap/portability between fixture configs, import/export `.dbdjlaser`.
* **Exclusions:** AI, Launchpad, 3D, physical. **Dependencies:** LS2, `deckTiming` (exists), DocStore. **Architecture:** pure `evaluate(show, beat)`; `LaserClockSource`.
* **DB:** `lasershow`, `laserlib`. **UI:** Show Designer tab, Library tab. **Performance:** sorted clip index + binary search; incremental forward pointer; canvas playhead; no per-tick React state.
* **Safety:** clips can only reference verified-for-virtual capabilities; blackout region = dark intent. **Tests:** deterministic seek, undo/redo, autosave recovery, large-show perf, snapping maths, import fuzzing (sanitiser), missing-asset states.
* **Acceptance:** 10 000-clip show opens ≤300 ms; same beat ⇒ same state; seeking never leaves stale state.
* **Risks:** editor complexity; scope creep; reusing `ShowArrangementEditor` may require extracting a generic component — a refactor of working code (avoid; copy-and-adapt first, unify later). **Decisions:** D8, D9.

### LS4 — Music synchronisation robustness  (M)
* **Objective:** correct behaviour on every transport edge case + calibration tooling.
* **Scope:** scrub/reverse/jitter detection (virtual vs physical-path hold), loop/hot-cue/beat-jump/slip handling, tempo-change warnings, clock loss policy, audio-interruption recovery, multi-deck selection rules, latency offset UI (virtual calibration display only), deterministic transport test harness (simulated clocks).
* **Exclusions:** variable BPM maps (app-wide gap), external timecode.
* **Dependencies:** LS3C. **DB:** show settings only. **UI:** Sync panel. **Perf:** none added. **Safety:** clock loss ⇒ dark.
* **Tests:** simulated-clock suites for each event in architecture §7.3; four-deck scenarios; no-deck-control test (as in L4). **Acceptance:** every §7.3 row has a test.
* **Complexity:** M. **Risks:** subtle slip/scratch behaviour; hardware jitter unmeasured. **Decisions:** D10.

### LS5 — Virtual Stage integration  (M–L)
* **Scope:** `LaserBeamRenderer` in `StageViewport3D`, scan envelope, projection on surfaces, haze visibility, multiple lasers, combined conventional+laser preview, floating preview, split timeline/stage, virtual rehearsal mode, preview accuracy banner.
* **Exclusions:** safety assessment claims; physical.
* **Dependencies:** LS3; Virtual Stage 2A/2B committed. **Arch:** `LaserRenderState` channel into stage. **DB:** stage fixture gets optional `laserProfileId` (additive; layout schema bump v3, migration). **UI:** preview panes. **Perf:** ≤30 fps, one GL context, pause hidden. **Tests:** render-state mapping, disposal, throttling, layout migration. **Acceptance:** 3 lasers + 16 conventional fixtures ≤ budget on the dev machine.
* **Risks:** WebGL cost; layout migration. **Decisions:** D11.

### LS6 — Launchpad performance & live recording  (M–L)
* **Scope:** `laser` profile category (pages: patterns, effects, colours, timing/quantise, sections, shows, groups, record, transport, preview, blackout); RGB feedback (active/queued/unsupported = dim/violet); live banks with momentary/latched triggers; layering where profile allows; override/return-to-timeline; performance recording → editable timeline (reuse L4 `recording.ts` approach); floating display; hardware reconnect.
* **Hard rule:** no pad action arms output; profile switch/reconnect never changes gate state; actions are *requests* to the virtual path unless gate open.
* **Tests:** profile registry, conflict with DJ/Live FX/lighting profiles, reconnect, gate invariants. **DB:** recordings in `laserlib`. **Risks:** pad budget; collisions in profile ids. **Decisions:** D12.

### LS8 — DJ and Event integration  (L)
* **Scope:** track↔show association (content-based ids, edit/remix labels, multiple shows per track), readiness/stale-analysis detection, Auto DJ transition handoff via `DjLightingIntegration`, crossfader-aware selection, Event stage `laserShowRef` + immutable `LaserShowSnapshot` + Retain/Refresh comparison, event-wide visual theme, generic virtual fallback, blackout sections, execution-plan reference (additive).
* **Exclusions:** physical, AI. **Dependencies:** LS4, LS5(optional), Event plan committed. **DB:** `lasersnapshot`, additive fields. **Perf:** none on audio. **Safety:** snapshot immutability; prepared show never auto-arms. **Tests:** snapshot stale comparison, handoff, ownership matrix, event plan round trip. **Risks:** Event plan churn. **Decisions:** D13.

### LS7 — AI Show Designer  (L)
* **Scope:** deterministic, explainable draft generator from `TrackAnalysisView` (structure, energy, band/transient activity), style presets (festival, club, cinematic, ambient, theatre, family disco, Christmas, instrumental), section regeneration, locked user sections, review/accept (as Auto Cue), optional text AI via existing consent/key framework sending only derived numbers.
* **Hard rules:** output = editable draft show with `origin:"ai"`; AI never touches gate/arm/output; capability-checked; no flashing effects.
* **Dependencies:** LS3, LS8, Tracer stabilised (T6/T8 decision). **Perf:** worker, cancellable, `deferWhile` decks. **Tests:** determinism (seeded), locked-section preservation, explanation presence, capability filtering, no-gate-access test. **Risks:** poor aesthetics with few verified patterns; Tracer drift. **Decisions:** D14.

### LS9 — Hardware readiness & commissioning  (planning-only L; any code XL)
* **Scope:** *commissioning record* UI (documents, verification items, evidence), profile promotion rules, `LaserOutputSession`, audit log, operator checklist, **design** of the physical path. **No physical output code until you explicitly approve after external evidence exists.**
* **Prerequisites (external):** manufacturer documentation; competent-person venue assessment; regulatory compliance; independent e-stop/interlock; procedure.
* **Tests:** all fail-closed transitions (crash, restart, reconnect, profile change, clock loss, ownership conflict, stale snapshot), mock adapter only. **Decisions:** D1, D15.

### LS10 — Advanced laser support  (XL, deferred)
ILDA/network/vector frame adapters, custom graphics, different capability families, timecode. Separate discovery before any work.

## 3. Cross-phase test strategy (summary)
Virtual fixtures + mock adapter + simulated clocks everywhere; shared `tests/fakes.ts` bridge; serial perf group; categories: capability validation, range parsing, unverified handling, catalogue persistence,
effect evaluation, interpolation, timeline editing/undo, deterministic seek, beat sync, variable tempo (warn), deck transitions, looping, ownership, unsupported handling, virtual rendering, recovery, import/export fuzz,
background jobs, audio perf regression, Launchpad behaviour, existing-lighting regression, safety-state transition table, fail-closed (every unexpected input ⇒ dark). **No test may emit.**

## 4. Decision register

"Before LS1" = needed to start LS1A/LS1B. Recommended defaults are what I'll assume if you say "go with defaults".

| ID | Decision | Recommended default | Alternatives | Trade-offs / impact | When |
|---|---|---|---|---|---|
| **D1** | Is physical output ever in scope? | Plan LS9 as design-only; revisit after external evidence | Never; or plan it now | Never = simplest/safest; defaults keep the option open without code | Before LS1 (confirm) |
| **D2** | Where does the laser code live? | New `src/laser/` + `src/ui/laser/`; Lighting → **Laser Studio** tab | Inside Show Studio; separate top-level area | Separate module avoids growing the 2 925-line `ShowStudio.ts`; tab keeps one Lighting home | Before LS1 |
| **D3** | Behaviour change for any *existing* laser patched on the Desk | Gate blocks all laser channels (zeros) regardless of source; clear message | Warn only; allow desk with a laser-specific confirm | Blocks accidental output but changes today's behaviour for you if you currently drive the laser from the Desk (you said Laser Studio is the intended path) | **Before LS1** |
| **D4** | Commit/resolve current uncommitted work before LS1? | Yes (you commit Tracer etc.); LS1 branches from clean main | Start on top of the dirty tree | Dirty tree risks conflicts in 9 shared files | **Before LS1** |
| **D5** | Which PES table/variant is yours? | Carry both; ask you to read the label/DIP switches and confirm RG/RGY/RGB, head count | Assume 8-ch mono | Wrong assumption mislabels channels (virtual only) | Before LS1B |
| **D6** | Pattern catalogue naming | "Pattern 01–25 (unnamed)", user-nameable | Invent names | Inventing violates the no-invention rule | Before LS1B |
| D7 | Effect vocabulary | Only capability-supported effects; others shown disabled with reason | Hide them | Disabled-with-reason is more honest/teachable | Before LS2 |
| D8 | Show time base | Beats for track shows (4/4), optional seconds for standalone | Seconds everywhere | Beats keep alignment under pitch changes | Before LS3 |
| D9 | Timeline component | Copy-and-adapt `ShowArrangementEditor`; unify later | Refactor shared component now | Avoids regressing the working lighting editor | Before LS3B |
| D10 | Scrub/reverse | Physical path dark during scrub; virtual continues | Follow position | Mechanical scanners can't follow jitter | Before LS4 |
| D11 | Virtual Stage layout schema bump | Additive v3 + migration | Separate laser stage store | Keeps one venue model | Before LS5 |
| D12 | Launchpad pads | New `laser` category, 2–3 profiles | Hybrid with lighting | Less collision risk | Before LS6 |
| D13 | Event integration depth | Reference + immutable snapshot only | Auto execution | Execution remains manual | Before LS8 |
| D14 | AI scope | Deterministic drafts first, text AI optional | LLM-first | Explainable and offline | Before LS7 |
| D15 | Remote access | No laser control or arm ever; view-only status/preview later | Full control | Safety | Before LS8 |
| D16 | Variable tempo | Out of scope; warn | Implement tempo maps app-wide | Large cross-cutting change | Deferred |
| D17 | Native-language manual / supplier contact | Recommended | Skip | Resolves A1–A24 faster | Anytime |

## 5. Recommended next phase
**LS1A**, after you (a) answer D1–D4 and D5, (b) commit or park the current Track Tracer work.

## Update — revised order after LS1 (2026-12-20)

LS0 discovery ✔ · **LS1A** safety gate, capability model, connectivity & verification workflow ✔ (built, uncommitted) · **LS1B** Laser Studio tab, PES provisional profiles, pattern library, virtual preview ✔ (built, uncommitted) ·
LS2 Effect Builder · LS3 Show Designer + music sync · LS4 advanced deck sync · LS5 Virtual Stage (full) · LS6 Performance / Launchpad · LS7 DJ & Event integration · LS8 AI + Track Tracer · LS9 advanced physical readiness · LS10 advanced hardware.

**Decisions (user, 2026-12-20):** D1 — physical connectivity is in scope, but connecting an interface never enables emission, unverified capabilities stay restricted, and physical output needs explicit operator authorisation and the independent safety assessment's conditions (not yet in the repo); no audience scanning. D3 — central fail-closed per-fixture gate (built). D5 — initial variant RGB, provisional; no assumption about heads. LS9 is now *advanced physical readiness* and still requires explicit approval and the assessment conditions before any emission code.
Hardware connectivity and diagnostics were pulled forward into LS1A (read-only/diagnostic; no emission).

## Update — LS1C, LS2 and LS3A built (2026-12-20)

| Phase | Scope | Status |
|---|---|---|
| LS0 | Discovery | Done |
| LS1A | Safety gate, capability model, connectivity | Done (released in 0.1.70) |
| LS1B | PES provisional profile, pattern library, virtual preview | Done (released in 0.1.70) |
| LS1C | Stabilisation, hardware readiness workflow, verification record, verified-catalogue form | Built, uncommitted. **Real interface/fixture acceptance pending (no hardware)** |
| LS2A | Effect Builder and Effect Library | Built, uncommitted |
| LS2B | Animation layers, generators, keyframes, curves, musical timing | Built, uncommitted |
| LS2C | Music preview (rehearsal), animated thumbnails, Virtual Stage effect preview | Built, uncommitted |
| LS3A | Show Designer: timeline, clips, markers, blackouts, track association, show library, templates, compatibility report | Built, uncommitted |
| LS3B | Multi-fixture groups, advanced lane targets (all / group / fixture), chase and mirror | Built 2026-12-20 (first slice), uncommitted; per-fixture pattern/colour mapping not done |
| LS3C | Reusable musical templates, show packaging | Not started |
| LS4 | Advanced DJ transport and deck sync, latency offset, tempo changes | Built 2026-12-20 (first slice), uncommitted; real-deck/hardware pass outstanding; no measured latency calibration |
| LS5 | Advanced Virtual Stage (shape rendering, beam volumes, rehearsal) | Built 2026-12-20 (first slice), uncommitted; 3D drawing not yet seen in a real window; no GL performance measurement; no layout schema bump or haze/projection-on-surface work |
| LS6 | Live performance and Launchpad | Built 2026-12-20 (first slice), uncommitted: 16 slots hold/latch, blackout, stop, beat/bar quantise, record → editable show, Perform tab, Launchpad "Laser Performance" profile; no layering, no floating display, no real Launchpad test |
| LS7 | DJ, Auto DJ and Event integration | Not started |
| LS8 | AI Show Designer | Not started |
| LS9 | Advanced physical show execution | Gated: needs verified hardware, the assessment's conditions and explicit approval |
| LS10 | Professional laser systems (ILDA etc.) | Deferred |

See `LASER_STUDIO_LS1C_ACCEPTANCE.md`, `LASER_STUDIO_LS2_ACCEPTANCE.md` and `LASER_STUDIO_LS3A_ACCEPTANCE.md`.
