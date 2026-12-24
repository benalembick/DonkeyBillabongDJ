# Desktop Remote — WP3 implementation (live deck/mixer/FX/Auto DJ control)

Status: built, uncommitted. Checkpoint **DR3**: awaiting physical macOS Master / Windows Remote testing.

## What was built
- **Desktop operation registry** (`src/distributed/live/ops.ts`): bus.send, deck.load, beat-jump size, FX slot type, scratch.step, autodj.do/set, workspace.setDeckMode (confirm), library.find, wave.info/chunk, playlists.
- **Command policy** (`rules.ts`): wider than the mobile allowlist (loops, beat jump, slip, FX, stems, pan). Not remotely pressable: jog, browser, workspace, controller, lighting/laser/DMX, mixrec, sampler, looper. Confirm-gated: eject, hot-cue clear, stems.prepare, Auto DJ stop, deck-mode change. Absolute controls are coalesced; held controls are released on disconnect.
- **Master executor** (`host.ts`): topics `engine` (revisioned, change-detected, ~80 ms throttle), `clock` (master-stamped positions/levels ~12 Hz, only while subscribed, 1 s keep-alive), `autodj`, `playlists`. Track paths become opaque ids; artwork/lyrics/links dropped.
- **Remote side** (`client.ts`, `clock.ts`): RemoteEngine/Bus/Audio/Analysis/AutoDJ present the same interfaces the desktop UI already uses, so Deck/Mixer/Waveforms/FX are the real components. `PlayheadClock` extrapolates from master timestamps with clock-offset flight time, 150 ms smoothing, snap above 0.25 s, freeze on a stale link.
- **Waveforms**: DBW1 payload in 24 KiB chunks, hash-verified, LRU cache of 12, rendered locally.
- **Transport**: renderer `IpcAdapter` → preload bridge → main `ServiceRelay` → pinned TLS session. Offline calls fail immediately; nothing is queued or retried.
- **UI**: remote console (`RemoteApp.tsx`) with link bar (RTT, clock offset, tick, jitter, playhead error), Find tracks, Auto DJ panel, notices. Mode change into/out of Remote reloads the window.

## Evidence (labelled)
| Kind | Result |
|---|---|
| Automated, in-process | `tsc` clean; full suite 205 files, 2821 passed, 4 skipped. New: distributed-live (33), distributed-ipc (6) |
| Simulated network | Latency/loss/coalescing/offline behaviour in the fake-link tests |
| Real Electron, **one Windows PC, two instances, loopback/LAN address** | Pair + approve, live; remote boots with no local engine; waveform transferred and drawn; Deck/Mixer render; load from Find tracks; play/pause from remote moves master and playhead advances smoothly; disconnecting the remote left master playing |
| Physical two-computer / macOS | **NOT RUN** |

Defects found and fixed in the real-Electron pass: Deck/Mixer crash on empty state (now a "waiting for master state" guard); render loop from an unstable `RemoteAutoDJ.getState()` (now cached); jitter/tick figures were meaningless while idle (now shown only while playing).

## Known limits (no claim made)
- Remote scratching latency and sample accuracy are **unmeasured**; no jog from a remote.
- Waveform transition-region overlay not drawn on remote; grid editing, stem envelopes, engine-settings save are stubs/notices.
- Library is minimal (`library.find`); full library/projects are WP4. Controllers/Launchpad are WP6.
- Held momentary controls rely on disconnect detection (no watchdog).
- Master's DB and main-process services still start in Remote mode (unused). The ConnectScreen's styling is cramped in the remote window.
- Not tested in Electron: 4-deck layout visuals, revoke, Auto DJ panel, deck-mode switch.

## DR3 physical test checklist (macOS Master + Windows Remote)
1. Master on macOS: set Master mode, note address and PIN. Remote on Windows: find by discovery or enter address; compare fingerprints; pair; approve.
2. Load tracks from Find tracks; confirm waveforms appear and match.
3. Play/pause/cue, tempo, sync, loops, beat jump, hot cues, slip from the Remote; confirm on the Master.
4. Mixer: crossfader, EQ, filters, trim; FX on/off; confirm audibly on the Master.
5. Move the same controls on the Master (and a phone remote / controller if present); confirm the Remote follows.
6. Watch the playhead on the Remote while playing: note jitter and playhead-error figures over Wi-Fi vs Ethernet.
7. Auto DJ start/pause/skip/stop (stop asks to confirm).
8. Toggle 2/4 deck from the Remote (confirm dialog).
9. Pull the network cable/Wi-Fi: Master must keep playing; Remote shows stale/retrying; commands fail, not queue. Reconnect and confirm resync.
10. Revoke the device from the Master; Remote must be refused.
11. Record any perceived latency; do not treat it as measured.
