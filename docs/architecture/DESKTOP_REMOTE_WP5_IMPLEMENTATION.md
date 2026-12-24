# Distributed Desktop DJ – WP5: remote audio monitoring and preview

Status: built, uncommitted. Checkpoint **DR5: physical audio and latency testing is required and has NOT been run.**

## What was built
- **Monitoring** (Audio tab on a Desktop Remote): Off / Master output / Headphone cue / Master + cue. The master still generates and outputs all programme audio; a remote receives a *copy* via the existing WebRTC/Opus tap (`src/remote/RemoteAudioHost.ts`), signalled through registered ops (`audio.signal`, `audio.status`) over the existing distributed link.
- Gated by a new master setting **Allow Desktop Remotes to listen** (default OFF; Settings → Distributed DJ), independent of the phone audio setting, plus a new capability `audio.monitor` (operator: master + cue; observer: master only; library/lighting: none). Decks are never offered to desktops.
- Local controls: output device (`setSinkId`), volume, local mute, buffer preset (Low delay / Balanced / Safe) or custom jitter-buffer target 0–500 ms. Persisted locally.
- Health: status, RTT, jitter buffer, loss %, concealed %, current/average kbps, bytes, underruns, dropouts, estimated delay. Reconnection with backoff (700 ms ×2ⁿ, ≤ 8 s, 6 tries); no retry on forbidden/disabled; resumes when the link returns; stream lost if the master no longer lists it.
- Guards: cue only offered when the master's routing is quad; "same computer" warning to avoid duplicate programme/feedback; failures only close that stream; remote disconnect closes its streams on the master (verified).
- **Preview** (`preview.info`, `preview.chunk`): downloads a local library file in 36 KiB chunks (≤ 64 MiB, revision-checked, no paths in frames), decodes and plays it on the remote only. Shown in an amber "PREVIEW · THIS COMPUTER ONLY" bar. It never touches master decks, mixer or output.
- Electron switch `disable-features=WebRtcHideLocalIpsWithMdns` (app-wide) so ICE candidates carry LAN IPs.

## Evidence
| Level | Result |
|---|---|
| Automated | `tests/distributed-audio.test.ts` (18 tests): registry validation, caps by role, host gating, cue only on quad, desktop disconnect cleanup, no phone-channel leakage, preview chunk reassembly, stale/oversize/non-local/unknown refusals, monitor mode logic with a fake peer, preview with a fake context. Full suite: 208 files, 2864 passed, 4 skipped; `tsc` clean. |
| Simulated network | Loopback link (existing harness); fake RTCPeerConnection. |
| Real Electron, ONE Windows PC (master + remote on loopback) | Master stream LIVE, ~128 kbps received while a master deck played (0.15 MB in ~6 s), 0% loss, RTT 1 ms; cue refused (stereo device) with reason; same-computer warning shown; master toggling monitoring off turned the remote's mode off with reason and closed the master's listener; remote disconnect closed the master's listener and master playback position kept advancing; preview downloaded, decoded and played (PREVIEW bar) while master deck 0 kept playing and deck 2 stayed empty. |
| **Physical (two computers, macOS master, Ethernet/Wi-Fi, headphones)** | **NOT RUN** |

## Limits / honest notes
- Delay shown is an **estimate** (RTT + jitter buffer + packet time), not acoustic. No Ethernet vs Wi-Fi measurements exist.
- Cue output untested with a real quad device.
- "Underruns" counts receiver concealment/stall events; the loopback run showed 2–4 over ~10 s on startup with 0 packet loss, so the figure should be judged over a long run in DR5, not on startup.
- Master + cue starts two streams whose levels add in the local output.
- Preview: local files only, fully downloaded before playing, ≤ 64 MiB; volume/device follow the monitor settings.
- Monitor status polled every 3 s. The mDNS switch is app-wide.
- No deck taps for desktops.

## DR5 physical checklist
1. macOS master + Windows remote, wired: listen to master, headphones on remote; note delay estimate, underruns over 30 min.
2. Repeat on Wi-Fi; compare loss/jitter/underruns; try Safe buffer.
3. Acoustic latency: clap/click track, record both outputs, measure offset.
4. Cue output with a quad/second-device master; cue + master together.
5. Switch remote output device mid-stream; mute/volume; unplug network and replug (stream should resume).
6. Remote quits/sleeps while master plays: master must not glitch.
7. Preview a large track (near 64 MiB) over Wi-Fi.
8. Confirm master speakers + remote speakers are not both audible to the tester (feedback).
