# Laser Studio — proposed architecture (Phase LS0)

**Proposal only. Nothing here is implemented.** Facts about the current app are from the repository at 0.1.68; see
[DISCOVERY](LASER_STUDIO_DISCOVERY.md) for the evidence. Hardware facts are from the [PES specification](PES_LASER_FIXTURE_SPECIFICATION.md).

## 1. Principles

1. **Semantic, not raw.** Shows store *intent* (pattern, rotation, colour, size, position, timing, group, blackout); adapters turn supported
   intent into device values. Raw DMX is never the stored form.
2. **No second anything.** No second DMX engine, clock, scheduler, analysis engine or output path. Laser output reaches hardware only through
   the existing `DmxEngine` → `LightingService` → bridge chain, via one new layer and one new gate.
3. **Fail closed.** Physical laser output is off unless every gate in §13 is satisfied *this session*; any doubt resolves to dark.
4. **Virtual first.** Everything works against a virtual adapter. The physical adapter exists as a type from LS1 but is *unreachable* until LS9.
5. **Honest capability.** Unsupported or unverified capability is reported, never silently approximated.

## 2. System context

```
 ┌─────────────────────────── DonkeyBillabongDJ (Electron renderer + main) ────────────────────────────┐
 │                                                                                                    │
 │  DJEngine / ActionScheduler / deckTiming ──read-only──┐          Library · AnalysisService ───┐    │
 │  AutoDJ · EventPlan · Launchpad · Remote(view only)   │          (grid, sections, energy)     │    │
 │                                                       ▼                                        ▼    │
 │   ┌────────────── Laser Studio (new, src/laser/) ────────────────────────────────────────────────┐ │
 │   │ Authoring ─► LaserShow docs ─► Timeline evaluator (pure) ─► Intent resolver ─► Adapters        │ │
 │   │   UI            (DocStore)      f(show, beat)             (capability check)   ├ Virtual ──► Virtual Stage / canvas
 │   │                                                                                 └ PES DMX ──┐ │ │
 │   │ Ownership & arbitration  ·  LaserOutputGate (fail-closed)  ·  Audit log                     │ │ │
 │   └──────────────────────────────────────────────────────────────────────────────────────────────┘ │
 │                                              │ claimed channels (LAYER_LASER) ◄──────────────────────┘
 │                                              ▼
 │   DmxEngine (layers, claims, blackout) ─► LightingService (arm, 40 Hz, **laser gate**, flash guard) ─► bridge ─► Art-Net/sACN/USB-PRO ─► fixture
 └──────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

## 3. Layers (brief §6) and where each lives

| # | Layer | Module (proposed) | Notes |
|---|---|---|---|
| 1 | Show authoring/editing | `src/ui/laser/*`, `src/laser/LaserStudio.ts` | Service holds docs + undo + transport; UI mounts lazily |
| 2 | Music analysis & sync | `src/laser/sync/*` | Adapters over `deckTiming` and a `TrackAnalysisView`; no analysis done here |
| 3 | Scene & effect defs | `src/laser/model/*` | Plain data, sanitisers, stable ids |
| 4 | Fixture-independent capability model | `src/laser/capability/*` | §5 |
| 5 | Timeline evaluation | `src/laser/eval/*` | **Pure**, reuses `show/automation.ts` and `editorMath.ts` patterns |
| 6 | Compatibility resolution | `src/laser/resolve/*` | Intent × fixture profile → resolved state + diagnostics |
| 7 | Virtual rendering | `src/laser/render/*` + Virtual Stage hook | §10 |
| 8 | Output ownership & safety | `src/laser/safety/*`, edits in `LightingService`, `ownership.ts` | §8, §13 |
| 9 | Hardware adapters | `src/laser/adapters/{virtual,pesDmx}.ts` | §6 |

## 4. Data flow (one tick)

```
 tick (40 Hz, existing lighting tick)
   clock = LaserClockSource.read()            // deckTiming / transport / free-run → {beat, tempo, playing, valid, source}
   if !clock.valid  → state = HOLD_SAFE (see §7.4)
   frame = evaluate(show, clock.beat)         // pure: per target group → LaserIntent (semantic)
   frame = overlay(live triggers, overrides)  // by ownership rules §8
   for each laser fixture:
      resolved = resolve(frame[fixture], profile)    // unsupported → diagnostics, parameter omitted
      resolved = limit(resolved, profile.limits)     // rate/slew limits, unknown curve = no extrapolation
      virtualAdapter.render(resolved)                // always
      if gate.open(fixture): pesAdapter.toDmx(resolved) → DmxEngine LAYER_LASER (claims)
      else:                  DMX channels for this fixture forced to the profile's "off/dark" values
```

## 5. Fixture capability model

### 5.1 Profile vs definition
`LaserFixtureProfile` (new doc kind `laserprofile`) describes **capabilities and verification**; it generates a `FixtureDef`
(`category:"laser"`, `laser:true`, channel type `laser`) so existing patching and Fixtures UI continue to work. The profile is the source of truth for laser
behaviour; the `FixtureDef` is a derived view. Do not extend `ChannelType`; carry laser roles in the profile.

### 5.2 Capabilities (all optional, each with a `Verification` record)

```ts
type Verification = "unknown" | "manual-transcription" | "measured" | "accepted";   // never auto-promoted
interface Capability<T> { value: T | null; verification: Verification; note?: string; evidence?: string /* commissioning record id */ }

interface LaserCapabilities {
  emission:   { offState: Capability<DmxSpec>; modes: Capability<("dmx"|"auto"|"sound")[]> };   // "fixtureAutonomous" modes flagged
  patterns:   { count: Capability<number>; table: Capability<PatternEntry[]> };                   // table = DMX range per pattern; empty if unknown
  colour:     { palette: Capability<ColourEntry[]>; cycle: Capability<DmxSpec> };
  rotation:   { angle: Capability<Param>; speed: Capability<{ dirA: Param; dirB: Param }> };
  flip:       { h: Capability<Param>; v: Capability<Param> };
  position:   { h: Capability<Param>; v: Capability<Param>; scanDegrees: Capability<number> };
  size:       { fixed: Capability<Param>; zoom: Capability<Param> };
  intensity:  Capability<Param>;      // PES: value null (no channel exists)
  strobe:     Capability<Param>;      // PES: null
  headCount:  Capability<number>;
  latencyMs:  Capability<number>;     // PES: unknown → compensation 0
  limits:     { maxChangeHz: Record<ParamId, number> };   // conservative adapter-side rate limits, profile-declared
  safety:     { classification: Capability<string>; interlock: Capability<boolean>; scanFail: Capability<boolean>; dmxLoss: Capability<string>; startup: Capability<string> };
}
```
Rules: `value === null` ⇒ capability absent ⇒ intents using it are *unsupported* (reported, not approximated). A capability is usable for **physical**
output only if its `verification` is `measured|accepted`; usable for **virtual** output at any level (virtual rendering labels the source).

### 5.3 Semantic intent

```ts
interface LaserIntent {            // per fixture group, per instant — everything optional
  emit?: boolean;                  // false = dark (blackout region); undefined = inherit
  pattern?: PatternRef;            // fixture pattern id (stable), not a DMX value
  colour?: ColourRef;              // palette entry or "cycle"
  rotation?: { mode: "angle"|"spin"; value: number /*0..1*/; direction?: "A"|"B" };
  flip?: { h?: number|"auto"; v?: number|"auto" };
  position?: { h?: number; v?: number; mode?: "hold"|"drift"; speed?: number };
  size?: { value?: number; mode?: "fixed"|"zoom"; speed?: number };
  source: { owner: OwnerLayer; showId?: string; clipId?: string };   // provenance for explainability & arbitration
}
```
All numbers are normalised 0..1 and *meaningless in physical units until calibrated* (A9/A10).

### 5.4 Resolver output
`ResolvedLaserState { values: Record<ParamId, number|ref>, unsupported: {param, reason}[], approximated: false, accuracy: "illustrative"|"measured" }`.
There is **no** `approximated:true` path: an unsupported parameter is omitted and reported.

### 5.5 TrackAnalysisView (shared, versioned, read-only)

```ts
interface TrackAnalysisView {
  schema: 1; trackKey: string /* contentTrackId */; durationS: number;
  grid?: { bpm: number; firstBeat: number; beatsPerBar: 4; confidence: number; manual: boolean; version: string };
  sections?: { start: number; end: number; kind: string; confidence: number|null; origin: "user"|"detected"; review?: "suggested"|"confirmed"|"rejected" }[];
  energy?: { perBeat?: number[]; track1to10?: number };
  bands?: { low: number[]; mid: number[]; high: number[]; perBeat: true };
  transients?: { low: number[]; mid: number[]; high: number[] };
  provenance: { source: "library-analysis" | "lighting-intelligence" | "track-tracer"; algorithm: string; version: number; analysedAt: number; stale: boolean };
}
```
Providers: (a) library `AnalysisService` + `BeatGridService` (exists now), (b) lighting `MusicAnalysis` for *live* band activity (exists now), (c) Track Tracer adapter (later).
Missing fields = `undefined`, never zero. Laser Studio never triggers analysis itself; it can *ask* the existing service and show "analysis not available".
Not available anywhere today: downbeats beyond `firstBeat`, tempo map, vocal/instrumental activity (needs stems), silence detection (derivable from RMS later).

## 6. Output adapter architecture

```ts
interface LaserOutputAdapter {
  readonly kind: "virtual" | "dmx-pattern" | "dmx-advanced" | "ilda" | "network" | "vector";   // extension points
  readonly physical: boolean;
  supports(cap: LaserCapabilities): CompatibilityReport;
  apply(resolved: ResolvedLaserState, ctx: { beat: number; tickMs: number }): void;
  dark(): void;                         // must be idempotent and synchronous
}
```
* **VirtualAdapter** (LS1): feeds `LaserRenderState` to the 2D canvas and, in LS5, Virtual Stage. `physical:false` always.
* **PesDmxAdapter** (type exists from LS1, *registered but gated*): maps intents through the profile's channel table to `LAYER_LASER` claims in
  `DmxEngine`. It emits only values from ranges the profile marks usable for physical output, **never the ambiguous value 64** on multicolour CH1, never CH1 ≥128
  (autonomous modes) unless explicitly enabled by a later decision, never DIP-test modes.
* Extension: `ilda`/`network`/`vector` adapters would add a different *capability set* (frames, points) and a different intent family
  (`LaserFrameIntent`); the semantic layer is hardware-independent but **not** assumed identical across hardware categories. Not designed further in LS0.

## 7. Timing and synchronisation

### 7.1 Authoritative clock
There is no laser clock. `LaserClockSource` is a read-only adapter over what already exists:

| Show kind | Clock | Notes |
|---|---|---|
| Track show | `deckTiming(deck).beat` of the deck playing the associated track (audible playhead; slip option = underlying timeline) | Beat 0 = grid first downbeat; scales with playback rate, so tempo changes keep alignment |
| Standalone/performance | Master deck beat clock, else own free-run at the show's tempo advanced by the lighting tick | Free-run never claims to be synced |
| Live triggers | `ActionScheduler` quantised keys (`laser:clip:<show>:<row>`), conflict groups | Same mechanism as L4 clips |
| Absolute time | Allowed only as a *derived* view for the editor (seconds = beats × beatLength) | Stored times are beats for track shows; seconds optional for fixed-duration standalone shows |
| External timecode | Future adapter implementing `LaserClockSource` | Not designed |

### 7.2 Deterministic state at a position
`evaluate(show, beat) → LaserIntent[]` is a **pure function**: no stored "current clip", no accumulated state; random elements use a seeded RNG keyed by (show id, clip id, beat bucket).
This gives identical results for seek, replay, rehearsal and tests. Stateful concerns (rate limiting, slew) live *after* evaluation in the adapter's limiter and are reset on discontinuity.

### 7.3 Event handling

| Event | Behaviour |
|---|---|
| Start/stop | Evaluate at current beat; on stop → hold-safe policy (§7.4), not "hold last pattern" |
| Seek (fwd/back), hot cue, beat jump, loop wrap | Position discontinuity ⇒ evaluate at new beat, **reset limiter** and apply a *settle* (pattern changes obey min-dwell) so the fixture isn't whipped around |
| Track replacement | Association lookup by track identity; no match ⇒ no show, dark |
| Tempo change (pitch rate) | Beat-based times scale automatically; adapter rate limits are in wall-clock Hz (so faster tempo ≠ faster mechanical moves) |
| Slip | Audible timeline by default; configurable |
| Scratch / reverse | Beat can run backwards or jitter: when |dBeat/dt| exceeds a threshold or direction flips, enter *scrub mode*: evaluate for the UI/virtual only, physical path held dark/safe |
| Crossfader / multiple decks | Handled by ownership (§8): selection rule decides which deck's show owns the fixture; handoff has an explicit dark gap or cross-state per setting |
| Audio engine interruption / app suspend | Clock `valid=false` ⇒ hold-safe; on recovery, re-evaluate, never "catch up" through skipped clips |
| Variable BPM | **Not supported by the app's grid (constant tempo)**; a track with a tempo-change flag warns. Out of laser scope |

### 7.4 Loss of timing source
Policy per show, default **go dark**: `onClockLoss = "dark" | "hold-virtual" ` ("hold last" is *not offered* for physical output). Debounced (one missed tick tolerated).

### 7.5 Latency compensation
Profile `latencyMs` unknown for PES ⇒ 0. The existing lighting latency module (`integration/latency.ts`, advance-only, ≤250 ms, known-ahead content only) is reused:
laser compensation is a *per-fixture extra advance* applied only to deck-followed shows, set by user measurement, never invented. Pattern changes on step-motor
hardware may need more settling time than any advance can fix.

### 7.6 Realistic accuracy (expectations, not guarantees)
* Software evaluation at 40 Hz ⇒ ≤25 ms quantisation (existing L4 figure; hardware jitter not measured).
* DMX: ≤44 Hz refresh, ~23 ms/frame; Art-Net/sACN adds network jitter; USB-PRO adds driver latency (see `TimingDiagnostics`: nominal tick ≠ end-to-end delay).
* Audio output latency and the audio→DMX offset are separate and user-calibrated.
* Step-motor scanners: unknown settle time; typically tens to hundreds of ms for large moves (general knowledge — **not from the manual**).
* Therefore: **beat/bar-level sync is realistic; frame-accurate hits (≤20 ms) are not promised.** Pattern *changes* should be placed on beats with the fixture's measured lead.

## 8. Ownership and arbitration

Laser fixtures are **excluded from all existing owners** (already true for performance, sound, Director, show layers). Add to `OwnerLayer` in
`integration/ownership.ts` a laser-specific stack **per laser fixture**, highest first:

1. **Safety / LaserOutputGate** (gate closed, blackout, emergency dark) — always wins; also shared with global blackout.
2. **Live operator override** (momentary/latched), expires per setting; release returns to timeline.
3. **Performance recording playback / live triggers** (quantised; layered only on parameters the profile says are layerable).
4. **Prepared song show** (deck-followed) — chosen by the *selection rule*.
5. **Performance timeline / standalone show.**
6. **Virtual rehearsal** (never reaches the physical adapter; always on the virtual path only).

Selection rule (configurable, default "Master deck"): `manual deck | master deck | Auto DJ active deck | crossfader-aware (louder deck within hysteresis)`.
Explicit **fixture ownership**: each fixture has exactly one `LaserSession` owner; any request from a second module is refused with a reason, not blended
(patterns and positions are non-additive; HTP is invalid). DMX conflict prevention: `LAYER_LASER` **claims** every channel of every laser fixture; no other layer may write them
(the existing desk/sound/perform layers are forced to 0 on laser channels in the gate stage). Override expiry: default 30 s then return to timeline, never to "last value".
Connection loss (bridge status ≠ OK) ⇒ gate closes. Shared blackout: global blackout and laser dark are one state for physical output.

## 9. Persistence

| Data | Store | Why |
|---|---|---|
| Fixture patch (which laser is where) | `lighting.json` (existing) | Existing Fixtures UI owns it |
| `LaserFixtureProfile`, `LaserPatternCatalogue`, `LaserCommissioningRecord` | `DocStore` kinds `laserprofile`, `lasercomm` | Versioned JSON; each doc has its own `schema`; no new SQL |
| `LaserShowProject` (timeline, lanes, clips, effects, presets, groups, scenes) | kind `lasershow` | Keeps `lighting.json` small; own limits |
| `LaserShowSnapshot` (immutable prepared show) | kind `lasersnapshot` (+ copied into Event execution plan reference) | Same pattern as `EventStageSnapshot` |
| Track↔show associations | inside `lasershow` (`trackKey` = content-based `contentTrackId`, plus optional `edit` label) + index doc `laserlib` | Library DB never modified |
| Effect presets, templates, recordings | kind `laserlib` (one doc per item type) | |
| Autosave/crash recovery | DocStore with localStorage fallback (existing) + `recovery` slot per open show | Matches Tracer/Set Studio precedent |
| Undo/redo | In-memory, immutable-object history of N=100 (L4 pattern, not the Production Studio full-JSON clone) | |
| Export/import | `.dbdjlaser` JSON (+ `.dbdjpack` inclusion later), format string + schema, sanitised on import (L4 `sanitiseShow` pattern) | Imported profiles arrive as `provisional/virtual-only` **always** |
Schema migrations: per-doc `schema` + migrate-on-load function (no global DB version exists). Referential integrity: stable ids, checked by a `validate()`; missing profile/pattern/track = readable "missing asset" state, never a crash.
**Important**: `DOC_KINDS` is a closed list and `electron/main.ts` validates it; adding kinds touches files that currently have uncommitted edits.

Entity consolidation (brief §13): 20 conceptual entities collapse into **6 stored doc kinds**: `laserprofile` (FixtureProfile+PatternCatalogue), `lasercomm` (CommissioningRecord + audit),
`lasershow` (ShowProject, Timeline, Lanes, Clips, Scenes, Groups, Animations, Keyframes, TrackAssociation), `laserlib` (Effect, EffectPreset, ShowTemplate, PerformanceRecording),
`lasersnapshot` (ShowSnapshot, ValidationResult), and runtime-only `LaserOutputSession`. Animations/keyframes are *inside* shows/effects, not tables.

## 10. Virtual Stage integration

* Uses existing venue geometry, surfaces (raycast hits), haze, floating window and photo/model backdrops.
* A `LaserRenderState` (resolved semantic state, **not** the DMX frame) drives a `LaserBeamRenderer` in `StageViewport3D`: scan-envelope cone (from `scanDegrees` or a labelled default),
  rays from the fixture, and a pattern sprite projected where the central ray meets a surface. Why not read DMX: the existing fixture render reads the merged frame, but a DMX frame can't tell
  a renderer the *shape* of pattern 14.
* Pattern shapes: **illustrative placeholders** (circle, line, star, etc.) labelled "illustrative — not this fixture's actual pattern" until a pattern has measured/verified geometry.
* Mandatory banner on every laser preview: *"Virtual preview. Approximate. Not a safety assessment."* Never use words such as "safe", "compliant", "cleared".
* Throttle to ≤30 fps, pause when hidden/floating-window-covered/Laser Studio closed; one WebGL context (existing rule).
* Virtual rehearsal uses `LaserSession.mode="virtual"`, which is structurally unable to reach `PesDmxAdapter` (the adapter isn't wired into virtual sessions).

## 11. Track Tracer integration
See §5.5. Laser Studio may *read* Tracer results through the adapter; it never writes them, never starts Tracer analysis implicitly and never depends on Tracer's schema (Tracer `schema=1` is
internal and still changing). A stale/low-confidence flag from the provider is surfaced. Manual show creation requires none of it.

## 12. Performance budgets (proposed, to be validated in LS1–LS4 perf tests)

| Item | Budget | Measured by |
|---|---|---|
| Timeline evaluation, 4 fixtures, 2 000 keyframes, 500 clips | p95 ≤ 0.25 ms/tick, p99 ≤ 1 ms | serial perf test (pattern of `lighting.perf.test.ts`) |
| Seek-evaluate (cold) | ≤ 2 ms | perf test |
| Added work on the lighting tick when no laser show is playing | ≈ 0 (one boolean) | perf test + counters |
| Laser Studio closed | 0 timers/listeners/renderer; no modules loaded (lazy `import()`), like Three.js | unit test for teardown |
| Preview | ≤ 30 fps; 0 fps when hidden; GPU context count ≤ 1 | manual + counters |
| React | Timeline/inspector read from a store via selectors; playhead drawn with canvas/`requestAnimationFrame`, not React state at 40 Hz | review + render counters |
| Memory | ≤ 20 MB per open show; undo history shares object references | memory probe in perf test |
| Audio | No new audio-thread work; zero added underruns in the existing four-deck perf scenarios; laser evaluation runs only on the existing 40 Hz tick | existing mixer/stem perf tests unchanged |
| Large shows | 10 000 clips: open ≤ 300 ms (indexed by beat via sorted arrays + binary search; incremental pointer for forward playback) | perf test |
| Background | AI generation in a worker with cancel/progress/`deferWhile` while decks play | test |
| Output | At most one DMX write per fixture per tick, only when changed (existing `version` check) | test |

## 13. Safety architecture

### 13.1 Boundaries
* **LS1–LS8 are virtual-only by construction.** `PesDmxAdapter` is not instantiated; `LaserOutputGate` has no code path that opens it. LS9 is where a path may be *designed*, and only after the user approves.
* Software blackout/dark is **not** a replacement for an emergency stop, interlock or any independent protective system, and the UI must not say it is.
* No audience scanning feature. A virtual scan envelope or projection model never implies a safe exposure.

### 13.2 LaserOutputGate (fail-closed) — requirements for the physical path (designed now, not built)
Physical output for a fixture requires **all** of:
1. Profile `outputEligibility = "physical-eligible"` — only settable by an accepted `LaserCommissioningRecord` (manufacturer class/power/interlock/fail-safe documented; venue assessment reference).
2. Every capability the show uses has `verification ∈ {measured, accepted}`.
3. Global lighting output armed **and** a separate **laser arm** (session-only, never persisted, never restored at start, reconnect, profile change, show load or Launchpad profile switch; requires an explicit on-screen operator action, **not** reachable from remote, Launchpad, AI, Auto DJ or a show).
4. Show validated and approved against the snapshot being played (no unresolved diagnostics; no unsupported intents).
5. Output ownership valid (single owner); timing source valid; bridge connected; no invalid state.
6. Operator acknowledgement that independent physical protections exist (a checklist the *operator* attests to; the app cannot verify it).
Any failure ⇒ gate closes ⇒ laser DMX channels forced to the profile's off/dark state for **every** source, including Desk/VC/sound, with a visible reason. Closing is immediate and unconditional; opening needs a fresh operator action.
Also: app exit/crash ⇒ nothing persisted can reopen the gate; exit behaviour "hold last look" does not apply to laser channels (they are zeroed); a restart starts closed.

### 13.3 What this changes in today's app (LS1A, small, needs sign-off)
* Final-frame stage in `LightingService` forces laser-fixture channels to zero unless the gate is open (affects anyone who currently drives a patched laser from the Desk — see decision D3).
* The sound-to-light `allowLasers` switch becomes inert for fixtures with a laser profile (laser shows own them).
* Legacy `armAtStart` does not apply to laser fixtures.

### 13.4 Unknowns that block physical output (carried from the PES spec)
Laser class/power; interlock/scan-fail; DMX-loss and start-up behaviour (A12, A13); autonomous-mode precedence (A14, A15); pattern/colour tables; latency. None can be established by software.

### 13.5 Audit and status
`LaserAuditLog` (append-only per session, in `lasercomm`): gate open/close with reason, operator, show snapshot id, profile id/version. Status chip everywhere:
`VIRTUAL` (default, green-neutral) / `PHYSICAL BLOCKED: <reason>` / `PHYSICAL ARMED` (only after LS9, red, persistent). The chip appears in the Lighting header, Laser Studio, Virtual Stage, floating windows, Launchpad feedback and the Remote status.

### 13.6 Independent prerequisites before LS9 can begin
Verified manufacturer documentation; competent-person (laser safety officer) venue assessment; jurisdictional regulatory compliance and any required notification/licensing; physical e-stop/interlock independent of the PC; written operating procedure; trained operator. See PES spec §9. Not legal or safety advice.

## 14. Extension points
`LaserOutputAdapter.kind`; `Capability<T>` registry (new capability types added without changing stored shows — unknown capability ids are preserved on round-trip); `TrackAnalysisView` providers; `LaserClockSource`
implementations (timecode); intent families (`LaserIntent` vs future `LaserFrameIntent`); show template packs; Launchpad `laser` profile category; `DocStore` kinds; clip types (`scene|effect|blackout|parameter-lane`); export `format` versioning.

## Update — as built in LS1A / LS1B (2026-12-20)

- Module layout: `src/laser/` (capability, profile, pes, policy, verification, adapters, patterns, preview, `LaserStudio` service) and `src/ui/laser/`. Details: `LASER_STUDIO_LS1A_IMPLEMENTATION.md`, `LASER_STUDIO_LS1B_IMPLEMENTATION.md`.
- **One DMX path.** The gate (`LaserOutputPolicy`) sits in `LightingService.tick()` after `guardFlashing` and before transmit; there is no second transmitter. A reserved layer id `LAYER_LASER` is the only layer an open gate reads for laser channels.
- **Fail-closed.** In the production build `emissionSupported` is false, so the gate never opens; authorisation is session-only and revoked by disarm, interface change, config change, blackout, expiry.
- **Requested / authorised / confirmed** are reported separately; physical state is always "unknown".
- Persistence uses four DocStore kinds; no new SQL tables.
- Updated phase order: see `LASER_STUDIO_ROADMAP.md`.

## Update — LS1C / LS2 / LS3A (2026-12-20)

- **Layers added.** `src/laser/effects/*` (effect model, pure evaluator, compatibility, renderer, presets, `EffectLibrary`), `src/laser/show/*` (show model, timeline arithmetic, pure show evaluator, compatibility, templates, `ShowLibrary`), `src/laser/rehearsal.ts` (rehearsal clock), `src/laser/stagePreview.ts` (Virtual Stage driver), `src/laser/thumbnails.ts` (shared thumbnail scheduler), `src/laser/readiness.ts` (hardware readiness tracks). UI: `LaserEffects.tsx`, `LaserDesigner.tsx`, `LaserShared.tsx` (lazy chunks).
- **Still one DMX engine and one gate.** Nothing in effects, shows or rehearsal touches the 40 Hz tick or `LAYER_LASER`; they are virtual evaluators feeding the on-screen preview and the existing Virtual Stage test look.
- **One clock for music.** Rehearsal uses `audio.createReferenceOutput()` (the Track Tracer channel), never a deck. Timeline, effect preview and Virtual Stage driver all read its position.
- **Persistence:** DocStore kinds `lasereffect` and `lasershow` (six laser kinds total); both whitelisted in `src/setstudio/DocStore.ts` and `electron/library/db.ts`; no SQL tables.
- Details: `LASER_STUDIO_EFFECT_MODEL.md`, `LASER_STUDIO_TIMELINE_MODEL.md`, `LASER_STUDIO_HARDWARE_READINESS.md`.
