# Distributed Desktop DJ — WP1 implementation (checkpoint DR1)

Status: built 2026-12-24, **uncommitted**. Follows the approved DR0 report (`DESKTOP_REMOTE_DR0_DISCOVERY.md`), option C (tiered hybrid). Nothing here touches the network yet: there is no socket, no TLS, no discovery and no UI for choosing a mode (WP2). All tests are **automated tests over an in-process simulated link**; there is no physical or cross-platform result.

## What was built (`src/distributed/`)

| File | Purpose |
|---|---|
| `contracts.ts` | Versioned wire contracts: protocol 2 (the mobile protocol 1 is untouched), roles and capability sets, error codes (`DistError`, with `outcomeUnknown`), negotiation DTOs, job-status type, client/host envelopes with strict parsers (64 KiB frame cap), revisioned `StatePatch` helpers. Forbidden capability/operation prefixes (laser arm/output/safety, DMX, output, ipc, fs, shell). |
| `registry.ts` | `OperationRegistry`: the only way anything is callable. Each definition has a validator, a static or per-input capability, idempotency, confirmation and ordering policy. Defining a forbidden namespace/capability, an unbound op or a non-idempotent query throws. |
| `service.ts` | `AppService` interface, `Executor` (validate → authorise → run → attribute), and `LocalAdapter`. Local results are JSON-cloned so they are exactly what a remote caller would receive. |
| `host.ts` | `HostRouter`/`HostConnection` (master side): version negotiation, frame bounds, strike-out, token-bucket rate limit, duplicate-id refusal, monotonic sequence check, ordered command execution, confirm enforcement, attribution, revisioned snapshot/patch subscriptions with backpressure (one fresh snapshot instead of a backlog), release of held controls on disconnect. |
| `remoteAdapter.ts` | `RemoteAdapter` (client side): handshake, heartbeat, RTT and clock-offset estimate (minimum-RTT sample), per-control coalescing, request timeouts. **No retries, no offline queue.** After a drop it is `resyncing` until every subscription has a fresh snapshot; subscriptions are flagged `stale` meanwhile; a revision gap triggers `resync` rather than a guess. |
| `loopback.ts` | Simulated transport: latency, jitter, loss, blackhole, severing, bounded buffer. |
| `slice.ts` | First registered operations: `bus.send` (reuses the mobile `busRule` allowlist, so no new control surface), `playlists.list`, `playlists.rename` (optimistic revision check); topics `live` and `playlists`. |
| `mode.ts` | `OperatingMode` and `MODE_POLICY`: a Desktop Remote owns no playback engine, library database or physical output and accepts no clients; guarded `canSwitchMode`. |

Injection: `createApp()` now builds `app.service` (a `LocalAdapter` over the slice) and `src/ui/context.ts` adds `useAppService()` and `useTopic()`. No existing component was changed to use it yet; standalone behaviour is unchanged.

## Tests

`tests/distributed-adapters.test.ts` (36 tests):
* One behavioural suite run against **both** the local and the remote adapter (queries, commands, validation codes, stale revisions, bus routing, snapshot+patch subscriptions, live topic, attribution).
* Remote-only: roles (observer cannot press, ops not advertised), confirmation, protocol incompatibility, duplicate id and out-of-order sequence refusal, frame/strike/rate limits, held-control release on disconnect with master playback untouched, coalescing, offline behaviour (no queue, no replay, stale flag, resync before controls return), backpressure, timeouts reported as outcome-unknown and not retried, heartbeat death, RTT/clock-offset estimate, simulated latency, scripted-master gap/resync and incompatible-master handling.
* Safety: forbidden capabilities and namespaces cannot be registered or granted; unbound operations are refused at start-up; mode policy.

Results: the new file passes (36/36); `tsc` clean. Full suite: all pre-existing tests pass except timing-budget tests that fail only under CPU contention (the user's own Electron app was running, ~1,000 CPU-seconds): in isolation `vocal-pitch`, `tracer-analysis`, `keylock` pass and only the 100,000-track events perf budget still misses (52 s vs 12 s). None of these import anything changed here. Baseline before the work: 198 files / 2706 passed.

## Deliberate limits and open items

1. **Real engine/mixer/Auto DJ state is not mirrored yet.** The `live` topic is a minimal deck/mixer summary over an `EngineLike` interface; the full `RemoteEngine` read model that the existing desktop UI can bind to is WP3.
2. **Replica-mode stores (the DR0 R-3 risk) are only proven for one store (playlists) through query+command+topic.** The change-feed granularity is the whole topic with a shallow patch; large collections will need paged/keyed deltas (WP4).
3. Per-entity revisions are derived from content (playlist `updatedAt|name|count`), not stored. Fine for the spike; shared projects need real revisions in their stores.
4. Commands run in order, one at a time per connection. A slow handler delays later commands from the same client; WP3 will add per-class lanes if measurement shows it matters.
5. Frames are ≤ 64 KiB; bulk channels (library pages, waveforms, uploads, preview media) are not built.
6. The client-mode application factory (a `createApp` that skips the engine, audio and database when `MODE_POLICY.remote`) is **not** written: only the policy and the injection point exist. It is the first task of WP2/WP3 because it needs the mode selector.
7. Jobs: only the `JobStatus` contract exists.
8. `Role` capability sets are provisional; WP8 finalises them. `lighting` is view-only on purpose.
9. Mobile protocol v1, `RemoteHost` and `RemoteServer` are untouched.

## For the DR1 review
Questions: (a) is the per-connection ordered execution acceptable for the live tier? (b) JSON shallow patches vs keyed deltas for large stores. (c) Keep protocol 2 text-JSON, or plan a binary/compressed channel for tick data? (d) Approve starting WP2 (modes, TLS with pinned certificate, discovery, pairing reuse, device panel), noting the macOS standalone baseline (DR0 §7 item 3) is still needed before DR2/DR3.
