# WP8 — Multi-client collaboration and resilience

**Status: built, uncommitted. Checkpoint DR8.**

## Already in place from earlier work packages (reviewed, not rebuilt)

| Concern | Where | Behaviour |
|---|---|---|
| Heartbeat / dead-link detection | `RemoteAdapter` ping/pong; `ClientSession` uses 4 s | silent for 3 intervals = dead, controls disabled |
| Reconnect and resync | `RemoteAdapter`, `ClientSession` backoff | "resyncing" until every subscribed topic has a fresh snapshot; stale data is flagged, never trusted |
| Backpressure | `HostConnection` (`send` returns false → patches paused → fresh snapshot on `drain`) | slow clients cannot grow memory |
| Resource limits | frame 64 KiB, burst/rate limit, 32 subs, 512 dedupe ids, 5 strikes, `maxClients` 8, per-session upload caps | |
| Non-idempotent commands | never retried, never queued while offline | |
| Revision tracking / conflicts | playlists (`baseRev`), Virtual Stage venues, show documents | stale writes refused, conflict copy kept, no silent merge |
| Independent workspaces | remote storage prefix `dbdj.remote.*`; layout, camera, tabs local | |
| Held controls on disconnect | `onDisconnect` releases | |

## New in WP8

- **Presence** (`presence` topic, capability `view`, so every role): connected computers by name, role, join time, last-action time and action count. No addresses, ports, tokens or certificates.
- **Attribution / activity list:** the master's command audit, filtered (high-rate and plumbing operations such as `midi.in`, `audio.signal`, chunk transfers are left out), bounded to 40 entries, with bursts of the same action by the same computer folded into one line (`×20`). Refused commands are shown as refused.
- **Remote UI:** a "N connected" badge in the header opens a popover with the connected computers and recent actions.
- Observational only: `CollabHub` has no way to change any control, so it adds no new route to output.
- Hooks: `HostRouter` option `onSession` (fires after hello and on close), `Executor` audit chained to the hub, `createDesktopExecutor` returns `collab`.

## Behaviour with two computers touching the same control

Unchanged and deliberate: **the master applies commands in arrival order, per connection in sequence; the last write wins** for continuous controls, and the shared state is broadcast back to every computer, so all screens converge on the master's value. The activity list makes "who moved it" visible. Locking controls per client was not added (it would make a live set harder to rescue); say if you want it.

## Verification

- `tests/distributed-collab.test.ts` (7): presence on join/leave, no secrets in presence, attribution and folding, refused commands, quiet-op filtering, bounded list, one client vanishing releases only its own held controls, 40-round random join/work/drop churn leaves nothing behind (presence 0, connections 0, every hold released), view-only role sees presence.
- Automated, in-process link only. **No physical two-computer, Wi-Fi-loss or sleep/wake test was run.**
