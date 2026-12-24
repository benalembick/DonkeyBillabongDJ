# Distributed Desktop DJ – WP6: remote MIDI and hardware controllers

Status: built, uncommitted. Checkpoint **DR6: physical controller acceptance testing is required and has NOT been run.** No physical controller (DDJ-SB, Launchpad MK2) was connected in any test.

## Design: a controlled MIDI relay
A controller plugged into a Desktop Remote is read there with Web MIDI and **relayed as raw MIDI** to the master, where it goes through the *existing* DDJ-SB mapping / Launchpad MK2 driver and profiles, deck layers and soft takeover. Nothing was re-implemented, so every existing mapping, profile and LED behaviour is reused.

- Remote → master: `midi.attach` (opt-in, per port), `midi.in` (batches ≤ 64 msgs, 8 ms), `midi.detach`, `midi.status`. All behind the new capability `midi.control` (operator only). `midi.in` and `midi.attach` are non-idempotent: never retried, never queued while offline.
- Master → remote (LEDs, identity inquiries): per-session `midi.out` topic (new `forCaller` topic view in `HostConnection`), a bounded window of the latest 400 frames; a remote that falls behind redraws (re-attach) instead of replaying a backlog.
- Master setting **Allow Desktop Remotes to connect controllers** (default OFF). Turning it off detaches every relayed controller immediately.
- **MIDI is not audio.** No operation carries or routes audio; a DDJ-SB's sound card on the remote is never the master's output. The Audio tab (WP5) chooses the remote's own monitoring device; nothing selects it automatically.
- **Ownership / conflicts:** one owner per controller type (mapping or driver) — the master's own controller or one remote. A second attach is refused naming the holder. Max 4 controllers per remote. Controllers with no mapping/profile on the master are refused. Hot-plug/unplug on the remote detaches/re-attaches; shared ports resume after a link drop or hot-plug (soft takeover re-armed: faders must be picked up).
- **Safety:** relayed controllers cannot trigger `lighting.output.*`, `laser.*`, `dmx.*`, `safety.*`, `output.*` actions (mapping path), and while any relayed Launchpad is attached the Launchpad "OUTPUT ARM" pad is refused (`LightingPerformance.armGuard`). Laser pads never armed anything (existing rule). The relay adds no route around arming.
- **Resilience:** remote disconnect/unplug/window reload closes its ports on the master, releases buttons still held (no stuck CUE/jog), and never touches playback.
- UI: remote **Controllers** tab (share toggles, status, owner/conflict reasons, round-trip and LED-feedback figures); master controller list shows "(via <remote>)".

## Evidence
| Level | Result |
|---|---|
| Automated / simulated link | `tests/distributed-midi.test.ts` (16 tests): MIDI validation, caps (operator only), disabled-by-default, DDJ-SB PLAY on the remote starts the master deck and LEDs return to the remote output, unplug/replug, link loss (master keeps playing, nothing queued), one-owner conflict naming the holder, observer forbidden, unmapped controller refused, clock/active-sensing filtered, arming/safety actions refused for relayed input (and reachable locally as a control), held button released on close, **real Launchpad driver through the relay** (identity confirmed over the relay, pad starts master deck, LEDs lit, disconnect leaves playback). Full suite: 209 files, 2880 passed, 4 skipped. `tsc` clean. |
| Real Electron, one PC | Master toggle persisted; remote connected live; Controllers tab renders and Web MIDI opens (no controller present on this PC); no errors. |
| **Physical (DDJ-SB / Launchpad MK2 on a remote PC, macOS master)** | **NOT RUN** |

## Latency
The tab reports (a) command round trip per batch (remote send → master ack) and (b) LED feedback delay = master enqueue → remote receive, using the link's clock offset (an **estimate**). Simulated-link numbers are meaningless; real figures need DR6 over Ethernet and Wi-Fi.

## Operations unsuitable for remote performance
- **Jog-wheel scratching:** relative jog ticks cross the network with jitter; fine for nudging/pitch bend, not for precise scratching. (The remote UI's own scratch supervisor is separate.)
- Loading/ejecting decks Auto DJ owns (existing refusal).
- Arming lighting/laser output from a pad (always refused).
- Anything needing sub-10 ms response (rolls/stutters) — depends on the network.

## Limits
- Controllers without a mapping/driver are refused (generic MIDI keyboards for the Sampler are not relayed).
- Launchpad "Virtual Launchpad" on the master and master-side Launchpad settings still reflect the master; the remote has no Launchpad settings UI.
- Controller state synchronisation after reconnect = full redraw + soft takeover; there is no persistent per-remote controller profile.
- Windows MIDI ports are exclusive: the same controller cannot be open in two apps at once.
- Master-side "release" of a remote controller is via the master toggle (all) — no per-controller release button yet.
- The master's own SysEx grant is not used for relayed devices: SysEx follows what the *remote* was granted.

## DR6 physical checklist
1. Windows remote + DDJ-SB, macOS master: share, PLAY/CUE/sync, tempo, crossfader, EQ/filters, browse, hot cues, FX, jog nudge; LED feedback; measure RTT and LED delay (Ethernet, Wi-Fi).
2. Soft takeover after remote reconnect and after a layer change.
3. Launchpad MK2 on the remote: identity confirms over the relay, profiles, LED colours/flashing, hot cues, mixer/stems/FX pages; confirm OUTPUT ARM pad is refused.
4. Unplug the DDJ-SB/Launchpad mid-play; close/sleep the remote; pull the cable: master must keep playing, no stuck CUE/roll/jog.
5. Conflict: DDJ-SB on the master AND remote; two remotes sharing the same controller type.
6. Confirm the DDJ-SB's audio on the remote is NOT used by the master, and choose it deliberately as the remote's monitoring device if wanted.
7. Long run (30 min) for dropped batches and LED resyncs.
