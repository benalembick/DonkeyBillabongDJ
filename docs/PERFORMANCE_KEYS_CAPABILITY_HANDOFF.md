# Performance Keys: capability handoff (as of PK15, uncommitted extension)

**Reliable now (software level):** MIDI/driver/profiles, Smart Play, beat engine, synth + sampler instruments, drum machine, zones, macros, show bridge (guarded), take recorder, multitrack audio taps (verified end to end in an isolated Electron: WAV written, read back, opened in Production Studio), offline stretch/pitch/formant (measured), stem and region capture (pure paths; no real stem separation run), resource bundles and packages, sessions, pack manager, multisample layers, Launchpad Keys profile (fake host), Show Designer keys clips.

**Not verified:** hardware for WP3+ (UMX25 beyond the WP1/WP2 checklist, Launchpad, DDJ-SB together), any listening judgement, macOS, soak, accessibility, real stem capture in the app, cross-machine package import, pack signing, installer packaging, the Show Designer UI driven by hand.

**Rules to keep:** PK never opens its own MIDI port; never reaches lighting outputs (extend `FORBIDDEN` in `show/bridge.ts` only by adding); nothing starts sound/recording by itself; built-in resources are never packaged or overwritten (`put` refuses factory ids); don't change the DSP without re-running the measured tests in `tests/performance-keys-remix.test.ts`; write each file once while Vite serves it; run Vitest from PowerShell.

**Where things are:** `docs/architecture/PERFORMANCE_KEYS_ARCHITECTURE.md` (module map and extension points), `PERFORMANCE_KEYS_CHECKPOINT_REPORTS.md` (per package evidence), `PERFORMANCE_KEYS_UMX25_HARDWARE_RECORD.md` (what was physically tried), `docs/PERFORMANCE_KEYS_ACCEPTANCE_REGISTER.md` (open acceptance).

**Tests:** `tests/performance-keys*.test.ts`, `tests/launchpad-keys.test.ts`, `tests/perf/performance-keys-*.perf.test.ts` (serial project). Isolated real-app checks: build main with esbuild into a scratch folder, junction `node_modules`, run Electron against a scratch user-data dir and a Vite server on another port; never use the app's own `dist/`, `dist-electron/` or profile. The main-process mix recorder changes only take effect after a normal build and restart.

**Open items:** see the register. First: hardware pass on a real keyboard and Launchpad, then a listening pass on stretch/pitch/formant, then decide on pack signing and Unified show packages carrying PK resources.
