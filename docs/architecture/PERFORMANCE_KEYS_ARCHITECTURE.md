# Performance Keys: architecture (WP0–WP14)

Status: implemented; hardware, listening and release acceptance are **not** complete. See `PERFORMANCE_KEYS_CHECKPOINT_REPORTS.md` for what was verified per work package and `docs/PERFORMANCE_KEYS_ACCEPTANCE_REGISTER.md` for what is open.

## Principles
* One owner per thing. `ControllerManager` owns Web MIDI; Performance Keys (PK) is a `DeviceDriver`. PK never opens a second MIDI connection and never takes the DDJ-SB or Launchpad.
* Reuse, don't duplicate. PK uses the app's `AudioContext` and studio bus, `CommandBus`, `MusicalContext` (deck/beat/key), the stem cache, the `.dbdjpack` package service, Show Designer, the Production Studio port and the Launchpad registry. The one new DSP is offline WSOLA time-stretch (`sampler/stretch.ts`); formants reuse TD-PSOLA and the YIN tracker from Vocal Studio.
* Nothing starts sound, records, arms, or changes lighting by itself. PK can never reach lighting outputs: the show bridge and the mapping editor refuse `lighting.output.*`, `lighting.blackout*`, `lighting.reset`, `lighting.desk.clear`, `lighting.show.golive`.

## Module map (`src/performance-keys/`)
| Area | Files | Role |
|---|---|---|
| Input | `PerformanceKeys.ts`, `driver.ts`, `profile.ts`, `ownership.ts`, `conflicts.ts` | devices, profiles, learn, note ownership, panic |
| Music | `music/{context,smartplay,theory}.ts` | follow deck/key, Smart Play modes, theory |
| Sound | `audio/{PerformanceSound,presets,synth,mixer,fx,library,allocator}.ts` | synth + sampler instruments → `PerformanceMixer` → "keys" studio bus → master; taps for recording |
| Beat | `rhythm/{engine,patterns}.ts` | arp, patterns, accompaniment, drum machine, quantised start |
| Sampler | `sampler/*` | sample library, kits, Pitch Play, slicer, multisample layers, capture (stems/regions), time-stretch, prepared variants (Worker) |
| FX | `fx/{macros,zones}.ts` | macros, split profiles |
| Show | `show/bridge.ts` | presets and musical mappings to lighting/VDJ actions |
| Record | `record/{recorder,audioRecorder,tapCapture,production,midifile}.ts` | take recorder, multitrack audio taps, hand-off to Production Studio, publish from Studio |
| Packs | `packs/{bundle,adapters,sessions,manager}.ts`, `targets.ts` | resource bundles, sessions, pack manager, shared target list |
| Live setups | `livepresets.ts` | the older single-snapshot presets (sessions extend them) |

UI: `src/ui/PerformanceKeys*.tsx`, `PublishToKeys.tsx`, `TargetPicker.tsx`. Launchpad: `src/controllers/launchpad/{keysActions,keysAdapter}.ts` and `keysPerformanceProfile` in `profiles.ts`. Wiring: `src/app/createApp.ts` (search "WP12/WP13").

## Data flow highlights
* **Audio**: voices → instrument buses → `PerformanceMixer` (fader, tone, limiter) → studio bus "keys" → master (also in the existing DJ master recording). Recording taps (`KEYS_TAPS`) are extra worklet instances, idle until started, each writing one WAV via the main-process mix recorder (`electron/recording/mixRecorder.ts`, keyed by sender and recording id, max 12 concurrent taps).
* **Remix**: Pitch Play / slicer note → `resolveHit` → if the set is "independent", a prepared variant (stretch + pitch shift, optional PSOLA formant) at rate 1; if not ready, classic resampling for that note and the variant is queued. Variants are built in a Worker (inline fallback), cached by content in a bounded LRU.
* **Resources** (`packs/bundle.ts`): every shareable thing is a `PkResource {kind, id, name, data, requires}`; adapters expose the libraries to one `PkRegistry`. The same bundle model backs portable packages (`PackageData.pk`), session export and installable packs.
* **Packs** (`packs/manager.ts`): metadata in localStorage, the original bundle in IndexedDB (user data), resources installed into the normal libraries and tracked by content hash.
* **Sessions** (`packs/sessions.ts`): state + needs; recall = release transient → apply (existing services) → report missing parts.

## Extension points
* New shareable resource: add a `ResKind`, an `Adapter` in `adapters.ts`, a `put` on the library, and its `requires`.
* New Launchpad page: add actions to `keysActions.ts`, extend the port (`PkPadControl`), the adapter, and a bank in `keysPerformanceProfile`.
* New Show Designer keys clip: extend `PK_KINDS`/`LX_KINDS`, `LxEvent.op`, `ShowLxDeps.pk`, `LxPicker`.
* New mapping source: `MAP_SOURCES` in `show/bridge.ts` + a `feed()` call.

## Known design limits
* Remix variants are offline (not real-time): a note whose variant isn't ready plays classic. Formant preservation is single-voice only.
* Samples inside packages are base64 WAV in JSON (fine for sets, wasteful for big libraries).
* Unified show packages do not embed PK resources.
* Pack integrity is not verified (no signing).
