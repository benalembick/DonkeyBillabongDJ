# Performance Keys — WP0 Architecture Discovery and Hardware Assessment (PK0)

Status: discovery only. No production code written. App version 0.1.83, branch `main`, HEAD `7204a94`, tag `v0.1.83`.
Working tree: only untracked `docs/testing/**` evidence folders (from other modules). Nothing of Performance Keys is touched.

Evidence levels used below: **[read]** = I read the source; **[skimmed]** = grep/partial read only; **[docs]** = manufacturer documentation, not hardware; **[unverified]** = assumption.

---

## 1. Capability inventory and reuse assessment

| Need | What exists (file) | Verdict |
|---|---|---|
| MIDI access, hot-plug | `ControllerManager` is the single owner of `requestMIDIAccess` (sysex requested, falls back), rescans on `onstatechange`, attaches **one handler per input port** [read] (`src/controllers/ControllerManager.ts`) | **Extend.** Do not open a second MIDIAccess. |
| Per-device isolation | Handler, mapping, held-button table and soft-takeover keys are all keyed by port (`port:<name>|…`). A note 60 from the UMX25 can never reach the DDJ-SB mapping [read] | Isolation already structural. |
| Device drivers | `DeviceDriver` / `DeviceSession` (`src/controllers/devices.ts`): a driver claims a whole port, bypassing `MappingRuntime`. Launchpad MK2 uses it [read] | **Best fit:** a `PerformanceKeysDriver` claims keyboard ports. |
| Declarative mapping | `dbdj.controller-mapping/1` (`mapping/schema.ts`): selectors `note`, `cc`, `cc14`, `pitchbend` only; no aftertouch, channel pressure, program change, note ranges, zones [read] | **Cannot express a keyboard.** Reuse `selectorKey`, `InputEncoding`, `PhysicalControl` vocabulary only. |
| MIDI Learn / monitor | MIDI monitor event (`"monitor"`), mapping editor, `parseMidi` (`midi/message.ts`; aftertouch not split into channel vs poly) [read/skimmed] | Reuse monitor + learn; extend `parseMidi` for pressure kinds. |
| Soft takeover | `controllers/softTakeover.ts` (pickup/relative, crossing detection, reconnect reset) [read] | **Reuse directly** for knobs/slider. |
| Remote USB MIDI | `src/distributed/midi/client.ts` relays a remote desktop's port as a *virtual* port via `attach(..., virtual)` [read] | A UMX25 on another machine would reach PK for free if PK is a driver. |
| **Stray-keyboard hazard** | `createApp.ts:1111`: any message from a port with **no mapping** goes to `production.handleSamplerMidi` and plays the Production Studio Sampler [read] | **Must be handled:** PK must claim the port, or a plugged-in UMX25 will trigger Sampler pads. |
| Audio graph | One `AudioContext` in `WebAudioEngine`; decks are `AudioWorkletNode`s; `createProductionOutput(tag: StudioBus)` gives a gain input summed per tag with its own meter, routed to master. `StudioBus = "studio" \| "looper"` (`core/engine/types.ts:174`) [read] | **Add a `"keys"` bus** (one union member, meter, mixer channel). Matches how Looper was added. |
| Headphone cue | Quad (3/4) cue bus; `createMonitorOutput()` returns a headphones-only input (used for live mic) [read] | Audition-only path exists. Needs 4-channel device (e.g. DDJ-SB); stereo fallback means **no private audition**. |
| Recording | `MasterRecorder` taps post-master, post-clip-guard; cue is structurally excluded [read] | Keys on master bus is recorded automatically; separate stem needs its own tap. |
| Mixer channel registry | `core/mixer/channels.ts` / `registry.ts` with providers (`samplerProvider` etc.) [read] | Add `keysProvider`; also gives Launchpad mixer profiles access. |
| Polyphonic instrument | **None.** Production Studio synth (`ProductionStudio.ts:~1047`) builds one-shot oscillator+filter+gain per scheduled note: no voice pool, stealing, layers, effects, pitch-bend/mod, live note-off [read] | **New development** (WP2). Reuse `midiFrequency`, `SynthSettings`, drum kit synth (`production/drums/kit.ts`). |
| Sampler / Pitch Play | Production Studio Sampler has `chromatic` mode, `startSampleVoice`, `noteVoices`, root detection, slicing (`production/slicing.ts`), 16×banks pads [read/skimmed] | **Reuse for WP5**, but re-home voices onto the keys bus; today it shares the `studio` bus with Production Studio. |
| Scheduling | `core/engine/scheduler.ts`: quantised action scheduler, commit ≈80 ms ahead, audio-clock application ≈½ render quantum (~1.3 ms at 48 kHz) plus playhead-estimate error; JS-timer actions jitter 1–16 ms; cancel/re-anchor on seek, track change, master change [read]. Designed to later serve "Sampler launching, sequencing" | **Reuse** for quantised triggers. Arpeggiator/accompaniment need a small lookahead note sequencer on the AudioContext clock (new). |
| Beat/bar/phrase | `unified/musicalEvents.ts` `BeatTracker`: **counted** bars/phrases (4×4 default), not detected structure [read]. Beat grids have no time signature | Honest labelling required: "counted", not "detected". |
| Key data | `analyzeTrack.detectKey` (chroma estimate) → `key`, `keyConfidence`; `TrackInfo.key/camelot`; `ResolvedTrackIntelligence` merges analysed/manual/imported with conflicts [read/skimmed] | Source data exists. Camelot map in `autodj/transition.ts` (private). |
| Reference deck | `library/live/reference.ts` `resolveReference` (audible-aware auto / manual deck) [read] | **Reuse** for "Follow master/Deck A–D". |
| Effective audible key | **No such service.** `DeckState` has `keylock`, `pitchShift` (semitones), `rate`; nothing combines them with the analysed key [read] | **New, small, pure** `MusicalContext` (WP3). See §4 caveat on rate-without-keylock. |
| DJ FX | `audio/fx.ts`, FX actions on the `CommandBus` (`liveFx*`) [skimmed] | Reuse via actions. |
| Stems | `StemPerformance`, Launchpad `stemActions` with ownership [skimmed] | Reuse; ownership model needs reading in WP5. |
| Lighting / VDJ / Unified | Launchpad has adapters (`lightingActions`, `visualActions`, `unifiedActions`, `showActions` 1333 lines); `CommandBus` is the universal route [skimmed] | Reuse adapter pattern. Command surfaces **not yet read in depth**. |
| Production Studio MIDI | `MidiClip`/`MidiNote`, quantise/humanise, `addMidiClip`, midi-file export in `drums/midiFile.ts`; live MIDI recording flag `midiRecording` exists [skimmed] | Reuse for WP7; piano roll UI existence not confirmed. |
| Persistence | Existing stores + versioned schemas; portable package `.dbdjpack`, show packages [skimmed from status notes] | Reuse conventions. |

## 2. Answers to the specific discovery questions

1. **Independent polyphonic instrument channel?** Yes for routing (new `"keys"` StudioBus), no for the voices. Instrument engine is new work.
2. **Reusable sampler/instrument engine?** Sampler yes (Pitch Play/chops/drums); synth no.
3. **Beat scheduling accuracy?** Plausibly within the 5 ms target for audio-clock-committed events (theory ≈1.3 ms + estimate error); JS-timer paths are not. **Not measured yet**, so no claim. A scheduling benchmark is a WP2 task.
4. **Effective audible key reliable?** Only where analysed key is present and confident; the combination logic doesn't exist. Rate change without key lock shifts pitch continuously (cents); I have **not** confirmed how the engine applies `rate` vs `pitchShift` when `keylock` is off — must be read/tested at the start of WP3.
5. **MIDI infrastructure for multiple controller types?** Yes (driver + mapping already co-exist: Launchpad driver + DDJ-SB mapping).
6. **Production Studio reusable for MIDI recording/instruments?** Data model and editing yes; the synth is not live-playable.
7. **Coexistence with Unified/VDJ/Virtual Stage/distributed work?** PK emits through `CommandBus` and listens to the clock; no shared files except the three small edits in §6. Uncommitted work present is evidence-only.
8. **Show timelines / musical rules reuse?** `MusicalEvent` bus and rules can *consume* PK events; PK should publish note/chord events to it (WP8).
9. **Prerequisites before live instrument work?** (a) the `"keys"` bus + mixer provider; (b) claim of unmapped ports so the Sampler isn't triggered; (c) a scheduling benchmark. All small; no larger refactor needed.
10. **Fast integration wins** (deliverable in WP1–2 mostly via existing code): MIDI Learn/monitor, soft takeover, held-note release on disconnect (`detach` already releases held mapping buttons), Sampler-on-keys, DJ FX/stem/lighting actions on knobs and buttons via `CommandBus`.

## 3. UMX25 hardware assessment

**No UMX25 messages were observed.** The app was not started (your running instance is left alone) and no device-level capture exists. Everything below is **[docs]**.

- Manual (several scanned revisions of the UMX25 user manual, e.g. [manualsdir copy](https://www.manualsdir.com/manuals/56694/behringer-umx25.html?page=8)): mod wheel defaults to **CC 1**, volume/data fader to **CC 7**; ASSIGN mode lets you remap controls; changes autosave into User Memory; "factory reset" leaves User Memory intact unless a key combination is used.
- **Discrepancy to resolve:** your brief lists **8 rotaries and 8 assignable buttons**. The manual excerpts I found describe wheels, fader and octave buttons and do not mention eight knobs or buttons. This may be a different model/revision (a different Behringer unit?) or my sources are incomplete. **I cannot confirm the brief's hardware matrix.** First action once you approve: capture the real device in the MIDI monitor.
- Octave buttons: I could not verify whether they emit MIDI or transpose internally. Treat as **internal until observed**; software octave controls are mandatory either way.
- Port name, channel, whether pitch bend is 14-bit, whether the sustain input exists: unknown.

Hardware matrix status: every row = *unverified*. Hardware capture script is a WP1 deliverable; if the device matches the brief, the default mapping in §15 of the brief stands, else it is adapted.

## 4. Proposed architecture

```
 Web MIDI (ControllerManager, existing, single owner)
   ├─ port DDJ-SB      → MappingRuntime            (unchanged)
   ├─ port Launchpad   → LaunchpadDriver           (unchanged)
   └─ port keyboard(s) → PerformanceKeysDriver ─────────────┐   NEW
        match: user-chosen / learned port, name patterns     │
                                                             ▼
 KeyboardProfile (zones, banks, CC map) ─→ InputRouter (per-device, per-zone)
                                                             │ NoteEvent{source,owner}
 MusicalContext ──────────────────────────────→ Assist pipeline (scale lock → chord → rhythm)
  (deck ref, effective key, bpm, confidence)                 │
                                                             ▼
 QuantiseQueue (reuses scheduler.ts for beat/bar) + LookaheadSequencer (arp/accomp, AudioContext clock)
                                                             ▼
 NoteOwnership table ─→ InstrumentEngine (voice pool, layers, ADSR, filter, FX)  ─→ "keys" StudioBus ─→ master
                         SamplerVoices (reused, re-homed)                              │ meter, limiter, cue, mute
 Actions out (CommandBus): FX, stems, lighting, VDJ, show, recording
```

Principles:
- **Everything PK-specific lives under `src/performance-keys/`** (new), plus an `electron/` file only if needed. The shared files touched are listed in §6.
- **Failure isolation:** PK code runs inside try/catch at the driver boundary (as `ControllerManager.onMessage` already does); instrument voices are plain Web Audio nodes on a dedicated sub-graph, so a PK fault can at worst mute the keys bus. An AudioWorklet synth is *deferred*: a first version with native nodes plus a voice pool and hard polyphony cap is lower risk; a worklet is a measured optimisation if CPU demands it.
- **No blocking in MIDI handler:** handler only enqueues; presets/samples load asynchronously.
- **Note ownership:** every sounding voice carries `{deviceId, zoneId, layerId, origin: 'player'|'generated'}`; release is by owner, never solely by note-off (panic, disconnect, profile change, focus loss).

### Proposed data model (versioned, `dbdj.pk-*/1`)
`pk-profile` { id, name, schemaVersion, factory?, favourite, zones[{range, instrumentPresetId, assist, quantise, octave, transpose, velocityCurve, route, effects}], banks[], ccMap[], buttonMap[], deviceOverrides{portPattern→…}} · `pk-device-profile` { match patterns, channel, keyCount, controls[] with observed flag } · `pk-instrument-preset` { layers[], voice cap, env, filter, fx } · `pk-pattern` / `pk-progression` / `pk-macro` · `pk-recording` (raw + resolved events, musical context timeline). Atomic writes through existing persistence helpers; each with migrator + validator + corrupt-file quarantine.

### MusicalContext (WP3)
Pure function over deck snapshots: `{ referenceDeck, tempo, analysedKey, manualKey, keyConfidence, pitchOffsetSemitones, effectiveKey, camelot, gridConfidence, quality: 'verified'|'manual'|'low'|'unknown' }`. Never emits a key when unknown (brief §7.4). Uses `resolveReference` for deck selection.

### Audio routing
`createProductionOutput("keys")` → per-bus input → PK sub-mixer (layer gains, pan, filter) → soft limiter → bus meter → master. Cue = optional send into the existing cue bus or `createMonitorOutput` (audition). Crossfader does not affect it (studio buses already bypass deck faders — to be confirmed by test). Recording: rides on master; separate stem tap in WP7.

## 5. Proposed UI (wireframes)

Live panel (collapsible, in DJ workspace):
```
┌ PERFORMANCE KEYS ── UMX25 ● connected ── Profile: Beginner Live ▾ ──── [PANIC] ┐
│ Follow: [Master ▾]  Key: A minor (8A) ●high   Chord: Am → F   BPM 124  ◉ synced   │
│ Instrument: Festival Synth ▾    Assist: Easy Play ▾   Quantise: ¼ ▾   Oct: 0  ◀ ▶ │
│  ┌─ keyboard ──────────────────────────────────────────────────────────────┐     │
│  │ [bass ][bass ][ chords ][ chords ][ melody ...]   ■ queued  ▲ held       │     │
│  └─────────────────────────────────────────────────────────────────────────┘     │
│ Vol ▮▮▮▮▯  Cue [🎧]  Mute [ ]   Rec ○        Knobs: Cutoff 62% (pickup ▸)  …       │
└──────────────────────────────────────────────────────────────────────────────────┘
```
Module tabs (progressive disclosure, beginner default = Live only): Live · Instruments · Smart Play · Chords · Remix · Sampler/Drums · FX · Profiles · Recording · MIDI/Diagnostics · Show · Settings. Detachable display reuses the existing controller-display window mechanism. States are conveyed by shape/label as well as colour.

## 6. Existing files PK will need to touch (all small)
`core/engine/types.ts` (StudioBus + `"keys"`), `audio/WebAudioEngine.ts` (bus/meter, limiter hook), `core/mixer/channels.ts` (provider), `app/createApp.ts` (driver registration; claim unmapped ports), `controllers/midi/message.ts` (pressure types), nav/UI shell, `about/features.ts`, docs. Nothing else.

## 7. Implementation sequence (confirms brief; two adjustments)
WP1 MIDI foundation → WP2 instrument + mixer → WP3 Smart Play/chords → WP4 beat/accompaniment → WP5 remix/sampler → WP6 FX/macros/zones → WP7 recording/Studio → WP8 show control → WP9 stabilise.
Adjustments I recommend: (1) put the **scheduling benchmark** in WP2 so WP4 isn't built on an assumption; (2) **MusicalContext's pure core can be built in WP1/WP2 alongside** the virtual keyboard so Smart Play is demonstrable without hardware (cheap, testable).

## 8. Risks
1. UMX25 may not match the brief (8 knobs/8 buttons) — blocks §15 mapping; mitigate by capture first.
2. 4-channel audio interface needed for private audition; stereo-only users get no headphone-only monitoring.
3. Effective-key math with key-lock off (continuous pitch) — a "near-key" state is needed.
4. Native-node synth CPU at high polyphony with layers; mitigated by voice caps and measured worklet fallback.
5. Quantised-event accuracy depends on playhead estimate quality (known problem on macOS, see `audibleTime.ts`); macOS unverified.
6. Web MIDI quirks on Windows: shared port names, sysex permission; two identical keyboards share a name.
7. Scope: the brief is very large; WP1–4 alone cover the stated primary goal.
8. Existing Sampler bus sharing with Production Studio.

## 9. Test strategy
- Vitest pure-logic suites (scale/chord/key math, ownership, queue cancel, schema migration, conflict detection) with deterministic fixtures; run on PowerShell per project memory; timing tests in the serial project.
- Simulated MIDI through `controllers.simulate` (existing, used by the Electron smoke scripts) — labelled "simulated", never "hardware".
- Scheduling benchmark script (offline AudioContext + live Electron/CDP) measuring jitter against context time.
- Hardware checklist document: capture log of actual bytes per control, hot-plug, restart, 3-device simultaneous.
- Regression: DDJ-SB/Launchpad suites unchanged; PK adds none that weaken them.

## 10. Baseline
Full regression baseline: see §12 (filled when the run completes).

## 11. Outstanding decisions (need you)
1. **Hardware:** is the connected device definitely a UMX25 with 8 knobs and 8 buttons? May I do a read-only capture (run a throwaway Electron instance, not your running app)?
2. **Synth approach:** native Web Audio nodes with voice pool first (recommended), or AudioWorklet from the start?
3. **Module placement:** new top-level "Keys" workspace + collapsible live panel (recommended), or a tab inside the existing Production Studio?
4. **Bundled sound content:** procedural-only (no licensing exposure; recommended) vs. bundled samples.
5. **Versioning:** next would be 0.1.84 unless you want a minor bump; no commit/tag proposed.
6. **Build order tweak** in §7.

## 12. Regression baseline
Full `npx vitest run` on unmodified HEAD (PowerShell, 2026-12-29, 302 s, while the user's app may be running):
269 of 272 files passed; 3705 of 3721 tests passed, 4 skipped, **2 failed**, plus 1 worker crash
(`tests/remote-r21.test.ts`, exit code 3221226505). The output was truncated to its tail, so the names of the two failing
tests were not captured. These are **pre-existing** (no PK code exists) and are recorded so PK is not blamed for them.
Per project notes, a running app causes unrelated timeouts; a re-run of the two files with the app closed is still needed.
