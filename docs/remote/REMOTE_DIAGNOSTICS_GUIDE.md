# Remote diagnostics guide

Where: desktop **Settings → Remote Access → Diagnostics**, and on the phone **More → Diagnostics**.

Control and audio are measured separately.
- **Control**: round-trip time (ping), jitter, heartbeat age, command-to-acknowledge time on the host, reconnect count. Fair at rtt ≥ 80 ms or jitter ≥ 40 ms; poor at rtt ≥ 250 ms, jitter ≥ 120 ms or no heartbeat for 5 s.
- **Audio**: bitrate, packet loss, concealed audio, jitter buffer, stalls, estimated delay. Fair at loss ≥ 1 %, concealed ≥ 2 % or buffer ≥ 200 ms; poor at loss ≥ 5 %, concealed ≥ 8 % or buffering/error.
- State propagation delay is approximate.

What to try: audio poor but control good → pick **High quality** preset or move closer to the router; control poor → check Wi-Fi band and other traffic; "Resume audio" button → the browser paused sound (call, other app, lock); Keep Screen Awake unavailable → needs HTTPS (see R2.1 doc).

**Export** (phone or desktop, JSON): browser, capability flags, health numbers, counters. It never includes tokens, PINs, file paths or audio; the export is checked and refused if anything resembling those is present.
