# Remote Access quick start

1. Same Wi-Fi for the DJ computer and the phone.
2. Tools → Settings → **Remote Access** → tick **Enable**.
3. **Pair a new device…** → scan the QR code → type the 6-digit PIN on the phone.
4. Use **Decks / Library / Mixer / Auto DJ / More**.

Lock everything from Settings with **Lock remote control**. Revoke a phone under **Trusted devices**. The connection is plain HTTP on your network (not encrypted): use trusted networks only. Troubleshooting (Windows Firewall, macOS, port in use) is in Help → *Remote: control from a phone*. Architecture and limits: `docs/architecture/REMOTE_COMPANION.md`. Screenshots: `docs/remote/screenshots/`.

## Listening on the phone (Remote Audio Output)

1. Settings → Remote Access → **Remote Audio Output** → tick **Enable remote audio streaming** (off by default).
2. Under **Trusted devices** set the phone's **Audio** permission: *master only* or *all sources*. It is separate from the control profile.
3. On the phone open the **Audio** tab and tap **Start listening** (Safari needs that tap). Choose **Master mix**, **Headphone / CUE mix** or a **Deck**, and a quality (*Low latency*, *Balanced*, *High quality*).

Output mode (Settings, or **OUT** on the DJ Decks page): **Host only** (default), **Remote only** (this computer's speakers are muted while a phone is receiving; they come back if the last listener leaves, unless you choose "stay muted"), **Host + remote**. Changing mode never interrupts playback. The phone's volume and mute are local to that phone. Per-device volume, mute and extra delay are in Settings. Delay figures are estimates that exclude Bluetooth/AirPlay (roughly +100–300 ms). Devices are never sample-synchronised; optional host speaker delay (Host + remote) is off by default.

The audio stream is encrypted (DTLS-SRTP) but its set-up messages use the plain HTTP connection. Details and limits: `docs/architecture/REMOTE_COMPANION.md` §12.
