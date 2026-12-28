# S02-B0 STATE – authoritative deck-state accuracy (paused / on-air)

Date: 2026-12-28. Scope: view-model only (`src/ui/minidj`): no engine, audio, transport or output behaviour was changed. Files: `consoleContract.ts`, `consoleView.ts`, `ConsoleStore.ts`, `MiniConsole.tsx`, `tests/minidj-console.test.ts` (**uncommitted, awaiting approval**).

## What the engine really knows (inspected, not assumed)
`DeckState` exposes `status` (empty/loading/ready/error), `playing`, `previewing` (CUE or a hot cue held), `cuePoint`, `duration`, `scratching`, `jogTouched`, plus a pushed `ended` event that sets `playing=false`. There is **no** `paused`, `stopped`, `seeking` or `ended` flag, and **seeking while stopped emits no state event**. So:

| Phase | Source | Quality |
|---|---|---|
| empty / loading / error / unavailable | `status`, `track`, `unavailableReason` | authoritative |
| playing | `playing && !previewing` | authoritative |
| **cueing** (new) | `playing && previewing` | authoritative (was shown as "playing") |
| ready vs paused | playhead ≤ 0.25 s or on the cue point = ready, otherwise paused | **inferred** (the engine has no pause flag) |
| **ended** (new) | stopped with playhead within 0.1 s of the duration | inferred from position (the engine has no flag), but unambiguous |
| seeking | – | **not reported**: the engine has no seeking state (architectural gap; smallest fix would be an engine `seeking` flag or a position-change event – needs approval because it touches the engine) |

Honest limitation kept: a deck paused within 0.25 s of the start, or on its cue point, reads READY, not PAUSED – indistinguishable from never-played with the information the engine publishes.

## On-air (audibility)
`audibility()` (existing, pure) distinguishes **on-air** (playing + routed), **off-air** (playing but fader/crossfader/mute/master keeps it off the master), **tail** (stopped but the post-fader channel peak exceeds −50 dBFS, i.e. an effect tail is still sounding) and **stopped**. S02-A passed level 0, so tails were never reported. Now:
* the console view carries `air` ∈ on-air | tail | off-air | stopped | unknown | na (`onAir` stays Tri: yes for on-air and tail);
* the channel level comes from the **existing** `audio.getLevels().channels[i]` (analyser already running for the meters; no new node, no new analysis) and is read **only** for a stopped deck that is routed to the master;
* a tail changes no engine state, so while any loaded deck is stopped and the console is visible the store re-reads at 2 Hz (`RECHECK_MS = 500`); nothing runs while hidden or collapsed. This also fixes a real defect found live: **seeking a stopped deck produced no event, so READY/PAUSED could go stale** (observed in the first live run, fixed, re-verified);
* UI: `TAIL` badge (not `ON AIR`), aria-label "effect tail audible"; `unknown` is never shown as "off".
Still not claimed: a deck "completely inaudible"; a tail below −50 dBFS is not shown; the indicator is routing + post-fader peak, not a loudness measurement; master compressor/limiter gain and sends are not part of it.

## Evidence
**Unit/integration (jsdom-free, fake timers):** 34 tests in `tests/minidj-console.test.ts` (7 new for state: cueing, ended/paused/ready incl. cue point and zero duration, five air states, level read only when needed and failure-tolerant, 2 Hz re-check and stop, seek picked up without an engine event, validator).
**Live (isolated build, throwaway profile, generated WAV, simulated nothing):** `state_live.mjs`, 14 cases, **0 failures**, screenshots in `docs/testing/s02/b0/state/screenshots/`:

| # | Case | Console showed |
|---|---|---|
| 01 | empty deck | EMPTY |
| 02 | loaded, title/artist empty | READY (title "Untitled"/"Unknown artist") |
| 03 | loaded, never played | READY |
| 04 | playing | PLAYING + ON AIR |
| 05 | playing, channel fader closed | PLAYING, no ON AIR |
| 06 | playing, crossfader moved away | PLAYING, no ON AIR |
| 07 | paused mid-track | PAUSED |
| 08 | stopped 0.1 s from start | READY (documented limitation) |
| 09 | stopped, seeked to 30 s | PAUSED |
| 10a | CUE pressed away from cue (sets cue, stays stopped) | READY |
| 10b | CUE held at cue point | CUEING |
| 11 | CUE released | READY |
| 12 | played to the end | ENDED |
| 13 | reloaded after the end | READY |

Not exercised live: **tail** (needs an audible FX tail on a stopped deck; unit-tested only), **transition/Auto DJ** state, **mute** (no mute control targeted; covered by "routed away" cases), **seeking** (no engine state), a missing-file load on a visible deck (the error text is path-scrubbed in unit tests; the live attempt targeted deck C, not visible in 2-deck mode).

## Approval needed
None for what was done (view-model only, existing telemetry). Proposed for later (engine change, needs approval): an engine `seeking` flag / position event; an explicit `paused` flag. S02-B's Play/Pause must not rely on the inferred paused/ready distinction – it should use `playing` only.
