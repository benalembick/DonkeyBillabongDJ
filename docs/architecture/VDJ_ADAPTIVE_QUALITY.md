# VDJ Studio — Adaptive Quality and Audio-Health Policy (V1.2E)

`src/vdj/engine/quality.ts`. **Audio always outranks visuals**: any deterioration in audio health drops visual quality at once; visual load is never traded for audio quality, and the controller has no path that touches audio.

## Levels
| Level | Size | Target fps | Detail |
|---|---|---|---|
| minimal | 640×360 | 20 | 0.25 |
| low | 854×480 | 30 | 0.5 |
| standard | 1280×720 | 30 | 0.75 |
| high | 1920×1080 | 60 | 1.0 |

`maxLevel` (from GPU classification or the operator) is a hard ceiling that adaptation can never exceed.

## Degradation ladder
reduce particle detail → disable optional effects → lower render scale → lower frame rate → lower quality level → pause visuals and hold black. The last rung only stops *drawing*; audio is untouched. (V1 implements the level steps and the hold; finer rungs are named in `DEGRADATION_LADDER` for later scenes.)

## Controller rules
- Evaluated once per window (1 s) with fps achieved and p95 frame time.
- **Frame-rate trouble**: 3 consecutive bad windows → one step down. **Audio trouble** (see below): immediate step down, no counting.
- **Recovery**: one step up only after 10 consecutive good windows **and** 30 s since the last drop or audio event; never above `maxLevel`; recovery progress resets on any audio trouble.
- Operator `setLevel` is honoured up to `maxLevel`; `adaptive: false` never changes anything.

## AudioHealthProbe — semantics confirmed from `WebAudioEngine.getPerformance()`
| Signal | Source | Units | Scope / reset | Quality |
|---|---|---|---|---|
| `playbackStats.underrunEvents` | Chromium `AudioContext.playbackStats` | count | per AudioContext; **resets when the context is rebuilt** | direct (Electron 44 exposes it) |
| `underrunDurationMs` | same | ms (converted from s) | same | direct |
| `clockStalls`, `clockStallMs` | audio clock vs wall clock sampled each second, lag > 30 ms | count, ms | engine lifetime | proxy (an estimate that the renderer starved) |
| `renderCapacity` | Chromium | — | **not exposed in this runtime** (always `null`) | unavailable |
The probe reports **deltas**, never totals. A counter that goes backwards is a new epoch (rebuild): the probe re-baselines and reports `epochChanged` instead of negative numbers. When direct counters are absent it falls back to the stall proxy and says `basis: "proxy"`. macOS counters are untested.

## Tests
`tests/vdj-engine.test.ts` covers probe deltas/epochs/proxy, hysteresis, cooldown, audio-immediate drops, the `maxLevel` ceiling, and the hold-black floor. A 30-minute real-audio soak is in VDJ_VISUAL_ENGINE_BENCHMARKS.md.
