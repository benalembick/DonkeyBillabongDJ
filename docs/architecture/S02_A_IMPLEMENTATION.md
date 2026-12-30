# S02-A – Shared console foundation and live deck monitoring: implementation

Status: implemented, uncommitted, awaiting CP1 review. Monitor-only by design.

## 1. What the user gets
VDJ Studio header → **Mini DJ** button (toggle, `aria-pressed`). A "Mini DJ Console" panel appears under the preview/transport row with one card per deck: DECK letter in the deck's colour, a text state badge (EMPTY / LOADING / READY / PAUSED / PLAYING / UNAVAILABLE / ERROR), **ON AIR** and **SYNC** badges, title, artist, BPM, key, elapsed / remaining time, load progress, error or unavailable reason. Buttons: **Deck A/B · Deck C/D · All decks** (only in 4-deck mode; presentation only), **Collapse/Expand**, **Hide**. A "monitor only" tag says no controls exist yet. Preferences (open, collapsed, pair) persist in `dbdj.minidj.v1`. Default: hidden.

## 2. Architecture
```
DJEngine (authoritative, unchanged) ──"state" events──▶ ConsoleStore ──ConsoleView (JSON-safe, rev)──▶ <MiniConsole/> (embedded)
        │  getPosition / getBpm / channelRouting (read-only calls)                └──(future S02-E) same JSON over a MessagePort
        └──────────────────────────── clock(): playheads on demand ──────────────▶ <TimeCell/> only
```
| File | Role |
|---|---|
| `src/ui/minidj/consoleContract.ts` | Transport-independent contract: `ConsoleView`, `ConsoleDeck`, `ConsoleClock`, `Tri` (`yes/no/unknown/na`), `DeckPhase`, `validateConsoleView` (receiving-side check; clamps text, rejects malformed), `trackKeyOf` (FNV hash so a receiver can detect a track change without a path) |
| `src/ui/minidj/consoleView.ts` | Pure builder from `EngineState` + injected read functions; `scrubPaths` removes file paths from engine error text; `viewSignature` for change detection |
| `src/ui/minidj/ConsoleStore.ts` | Embedded adapter. **Subscribes to the engine only while visible and expanded**, hydrates immediately on show, coalesces to ≤ 1 rebuild/100 ms, bumps `rev` only when something visible changed, exposes `clock()` for playheads, counts builds/listeners for tests |
| `src/ui/minidj/consolePrefs.ts` | Versioned, sanitising presentation preferences + `decksFor(pair, deckCount)` |
| `src/ui/minidj/MiniConsole.tsx`, `minidj.css` | Presentational `ConsoleBody`/`DeckCard`, `TimeCell` (250 ms tick, only while mounted), `MiniConsole` (header, pair/collapse/hide) |
| `src/ui/vdj/VdjStudioWorkspace.tsx` | +3 lines: import, preferences hook, toggle button, `<MiniConsole/>` |
Not touched: `DJEngine`, `WebAudioEngine`, `CommandBus`, `createApp`, controllers, remote/distributed protocols, VDJ engine/safety/output.

## 3. State contract notes
* **Authoritative values only.** Title/artist/duration/sync/analysis from `DeckState`; BPM from `engine.getBpm()` (tempo-adjusted, as the DJ Deck shows); key from the track's Camelot/key (the engine re-analyses a loaded file and its values replace tag values – verified live).
* **On air** = playing **and** routed to the master (`audibility()` with `level: 0`). A *paused deck whose effect tail is still sounding* is reported as not on air (needs the post-fader meter; deliberate S02-A limitation, recorded in the D4 gap list). If routing cannot be read the value is `unknown` and the card shows "ON AIR ?".
* **Paused vs ready:** "ready" while at the start/cue point, "paused" once the playhead has moved away; classified at engine state events (a seek on a paused deck may not emit one – documented limitation).
* **Unknown ≠ no:** `Tri` keeps `unknown`/`na` distinct; missing BPM shows "not analysed" (loaded, no analysis) or "—"; empty deck shows "No track loaded".
* **Privacy:** no file path ever enters the view (`trackKey` hash; `scrubPaths` on error/unavailable text; test asserts it).
* **Freshness:** `connection: live | stale | disconnected` and `rev`/`at` exist for the future detached link; embedded is always `live`.

## 4. Update discipline
Low-frequency data (metadata, state, deck mode) → `ConsoleView`/`rev`; playheads → `clock()` read only by `TimeCell`; hidden or collapsed → no engine listener, no timer, no deck DOM. Verified in the real app: 34 engine listeners with the console hidden, 35 visible, back to 34 after 60 hide/show cycles.

## 5. Future MessagePort boundary (S02-E, not implemented)
The detached window will receive `ConsoleView` JSON and pass it through `validateConsoleView`; intents/commands (not present yet) will use a separate validated schema and the existing command paths (D1). No renderer-to-renderer channel exists in S02-A.

## 6. Settings
New key `dbdj.minidj.v1` = `{ v:1, open, collapsed, pair }` – presentation only; restoring it never issues a command (verified: no playback after restart).

## 7. Known limitations
Monitor-only (by scope); no tails in on-air; no meters/waveforms; `STALE`/disconnected states can only appear once a transport exists; Deck pair buttons appear only in 4-deck mode (in 2-deck mode only A/B exist).
