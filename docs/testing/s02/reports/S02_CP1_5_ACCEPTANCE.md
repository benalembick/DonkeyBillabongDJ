# S02-CP1.5 – acceptance closure for the criteria left partial at CP1

Date: 2026-12-29. Tree: v0.1.79 + S02-A commit `8bfc65a` (local, not pushed) + **uncommitted** S02-B0 view-model changes (`src/ui/minidj`, tests, docs). Nothing pushed, tagged, version-bumped or released.
Legend: **Passed** · **Passed (limitations)** · **Partial** · **Not tested**. Every row says whether evidence is *simulated*, *automated* or *physical*. No physical DDJ-SB, Launchpad, phone, second display or macOS machine was used; nothing here claims physical acceptance.

| ID | Status at CP1 | Status now | Evidence and limits |
|---|---|---|---|
| AC08 Playback / loading / error states | Partial | **Passed (limitations)** | Live (isolated build, 14 cases, `S02_B0_DECK_STATE_VALIDATION.md`, screenshots in `b0/state/screenshots/`): EMPTY, READY, PLAYING, PAUSED, CUEING, ENDED, and ERROR with scrubbed text. **Limits:** LOADING and UNAVAILABLE are unit/SSR-tested only (no live screenshot); the engine has no seeking/paused flag, so a deck paused within 0.25 s of the start or on its cue point reads READY (documented, TD-038). |
| AC09 Unknown metadata honest | Partial | **Passed (limitations)** | Live screenshot of a loaded track with empty title/artist ("Untitled"/"Unknown artist"), empty card, failed-load card ("not analysed"/"—"); unit tests for missing BPM/key and unknown on-air. **Limit:** a live "loaded but no BPM" card cannot be produced because the engine always analyses real files. |
| AC10 On-air accurate | Partial | **Partial** | Live: playing + fader up = ON AIR; fader closed = not on air; crossfader away = not on air. Tail state (`TAIL` badge) is **unit-tested only**, not driven live (needs an audible FX tail on a stopped deck). Master limiter gain/sends are not part of the indicator. |
| AC22 Hardware and remote mechanisms | Partial | **Partial (simulated pass; physical not tested)** | 18/18 bus-level checks pass for sources midi / remote / keyboard / ui (play/pause per source and deck, channel fader to 0 and back, crossfader away/centre) with the console open; the existing controller/launchpad/remote/distributed test files pass. These are **simulated** inputs on the command bus, **not** a DDJ-SB, Launchpad or phone. Physical validation stays outstanding. |
| AC25 No audio regression attributable to S02-A | Partial | **Passed (limitations)** | Controlled run (`b0/ac25/ac25.json`): four key-locked decks with spread grain phases + VDJ preview + simulated audience **live in every phase**, 3 rounds × (console closed / open 4 decks / collapsed), 40 s each: **0 underrun events and 0 clock stalls in all 9 phases**. Extra A/B (`bl12_ab`): console open 0/0/0 events vs console closed 1694/0/0. An earlier run (`ac25_run1_audience_failsafe`) also had 0 events in 9 phases but the audience fell into failsafe from phase 3, so it is not used as evidence. **Limits:** underruns in this app are dominated by key-lock burst load and an unexplained second regime (TD-035) that occur with the console closed; absence of an effect over 3 rounds does not exclude a small one; audibility not confirmed (loopback unavailable, TD-036). |
| AC28 Extended baseline | Partial | **Partial** | Now run: BL-04, BL-10, BL-11, BL-12 plus KL-09/10 (`S02_B0_EXTENDED_BASELINE.md`). **BL-07 proper** (two-hour/long soak with stems) blocked – only a short variant ran. GPU, main-thread and IPC metrics still unavailable (no `renderCapacity` in this Chromium build). |

Everything else in `S02_CP1_ACCEPTANCE.md` is unchanged. The new B0 view-model changes are covered by 34 unit tests (7 added); they are uncommitted and not in the live `dist/`.

## Not claimed
* Audio audibility of any underrun (no usable loopback on this host).
* Physical hardware or phone acceptance; macOS behaviour; notarisation status.
* Any claim that the console is "free" of cost: the console-open vs closed comparison shows no measurable effect, not zero effect.
