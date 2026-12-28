# VDJ Studio – cinematic workstream traceability (WP0–WP9)

Version 0.1.78, uncommitted. **The CAM-001…CAM-037 identifiers from the authorising prompt were not available in the working context when this table was written**, so rows are keyed by work package and capability, not by those identifiers. Mapping to CAM-nnn is an open item and must be done from the prompt text, not guessed.
Status words follow the register: *Verified* = an automated or real-Electron check ran and passed; *Verified (dev harness)* = Chromium harness only; *Partial*; *Not verified*.

| Capability | Implementation | Verification | Status |
|---|---|---|---|
| Shared camera, six modes, manual override, return to automatic | `src/vdj/camera/cameraService.ts`, `ui/vdj/VdjStudioWorkspace.tsx` | `tests/vdj-camera*.test.ts`; real Electron `wp3a-phase1.json` | Verified |
| Cosmic Drift perspective camera | `runtime.ts` Cosmic path, `feedbackShaders.ts` | unit + harness + Electron | Verified |
| Magnetic Universe camera (perspective, 3D formation) | `magneticCamera`, `MAGNETIC_VERT` | `framing --part=mc`; Electron 5 variations x 6 modes | Verified |
| Electric Organism camera (pseudo-3D, explicitly not volumetric) | `organismCamera`, `orgCam`, capability note in UI | `framing --part=mc`; Electron; note shown in UI | Verified |
| Automatic framing (styles, margin, preserve, limits, offsets, reset) | `framing.ts` | `tests/vdj-framing.test.ts`; harness; Electron toggle/reset | Verified (default on only for Cosmic) |
| Organic bounds vs rendered structure | `organicBounds.ts` | `framing --part=ob`: estimate covers rendered 99 % radius in 52/53 non-camera cases | Verified (dev harness), shortfall disclosed |
| Treble responsiveness | own treble clock `uP[44]` | `framing --part=ts` (matched-star displacement) | Verified (dev harness) |
| Sectioned versioned settings, migration | `library.ts`, `settings.ts` | `tests/vdj-settings-schema.test.ts`, `tests/vdj-storage.test.ts`; Electron legacy migration | Verified |
| No silent loss of saved presets (refusal, Replace, baselines, unreadable-store protection) | `VdjStudio.ts`, `baselines.ts` | storage tests; Electron near-limit refusal and Replace | Verified |
| Formations, morph, Next, Hold, auto-change | `formations.ts` | `tests/vdj-formations.test.ts`; `framing --part=wv`; Electron `wp9-phase1.json` | Verified (unit, dev harness, real Electron) |
| Shockwaves (position + hue only, never luminance) | `ShockwaveBank`, shader ring | unit tests; `--part=wv` | Verified (dev harness) |
| Colour evolution follows music / hold colours | `HueController`, `uCen[11]` | unit tests; `--part=wv` | Verified (dev harness) |
| Independent branch growth (Organism) | `orgH`, `asym`, `stagger` | `framing --part=br` (determinism, seed dependence, asym 0 = symmetric) | Verified (dev harness) |
| Context-loss recovery stays black until deliberate Restore | engine + renderer | `framing --part=cl` for 4 visuals | Verified (dev harness) |
| Frame pacing baselines | harness `bench` | corrected runs of 6 visuals at 1080p, contended; Cosmic Drift High = 45 fps | Partial (single 10 s samples) |
| Assessment (Cosmic Drift, quick, 320x180) | harness `assess` | 499 configs, 0 failures, review set see register | Partial: not a recorded final assessment |
| 30-minute continuous playback | harness `soak --cine=1` | 0 audio underruns, no resource growth; Cosmic/Organism 53-56 fps with oscillating quality | Partial: audio verified, smoothness not |
| Mandatory flash/luminance protections not bypassable by camera/framing/formation/shockwave | unchanged downstream protections | shockwave changes position/hue only; assessment 0 failures | Verified (dev harness) |
