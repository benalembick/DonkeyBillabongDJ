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

## Diagnostics and troubleshooting (0.1.63)

Desktop: Settings → Remote Access → Diagnostics. Phone: More → Diagnostics. The export contains no tokens, PINs, file paths or audio. See `docs/remote/REMOTE_DIAGNOSTICS_GUIDE.md`.

- "No reply from the DJ computer": the music keeps playing; commands are not sent while the link is down and the phone reconnects by itself.
- "Resume audio": the browser paused the sound (call, other app, screen lock); tap it.
- **Keep Screen Awake** needs HTTPS, so it does not work over plain HTTP. Use the phone's auto-lock setting instead.
- Interruptions: a held CUE is released when the phone goes away.

## Waveforms on the phone (0.1.66)

Decks show the host's own waveform: a full-track overview (tap or drag to jump) and a scrolling waveform with beat and bar lines, hot cues and loops. Use **−/+**, pinch or double-tap to zoom, **Hide** to collapse it. In landscape two decks stack for visual mixing; on a tablet the four decks show overviews and you can **Expand** any of them. The Auto DJ screen has a waveform monitor with the planned mix points.

- **Seek lock** (on by default) stops a playing deck from being jumped by an accidental touch; unlock it deliberately. A deck Auto DJ is using cannot be seeked from the phone. Dragging the scrolling waveform never seeks.
- If a track is still being analysed, or the data is unavailable, you see the plain progress bar and a message.
- A dashed grid means the host does not trust that track's beat grid.
- **View: Listening** shifts the drawing by the estimated Remote Audio delay so it matches what this phone is playing. It is an estimate, excludes your device's own output delay (Bluetooth/AirPlay), and never changes what the host does.
- The phase line between two decks is only what the host's sync engine reports; it is for watching, not a sync control.

## Browsing your music from the phone (0.1.65)

Library → **Collections** shows your playlists, folders, crates, smart crates, saved searches and blends exactly as they are on the DJ computer. Smart crates and saved searches are worked out from their rules each time you open them (marked *dynamic*); nothing is copied.

- **Open** a collection to see its tracks in the stored order. **Filters → Sort** reorders the view only; the collection itself is not changed.
- **Select** tracks (or **Queue all** on a playlist, crate, smart crate or saved search) → a preview shows the count, total time and what will be skipped (already queued, unavailable) → confirm to add them to the Auto DJ queue. Nothing already queued is replaced. Up to 300 tracks per Queue all.
- A track's sheet offers Load to deck A–D (disabled with a reason if a deck is playing or the track is unavailable), Add to queue, Play next and details.
- Blends, journeys, prepared sets and events are **view only**: you can load or queue their tracks one at a time, but they cannot be started from the phone. Prepared sets and events appear only for devices allowed to see them.
- You cannot create, rename, delete or reorder collections from the phone. "Recently played" cannot be used as a filter because the app does not record play history yet.
- Read Only devices cannot browse the library or collections. Change a device's profile under Trusted devices.

## Performance layout (default)

New devices open the Performance layout on the Decks screen, in portrait or landscape. Each deck has a platter, pitch fader and level meter, with two scrolling waveforms in the middle, play / CUE / SYNC / KEY, eight hot-cue pads and a crossfader. Drag a platter or a waveform to scratch; a deck that is playing needs Seek lock turned off first (tap "Unlock" when it asks), and Auto DJ's decks cannot be scratched. There are no effects, loop or roll pads because the host does not offer them remotely yet.

To go back to the original deck cards open More > Layout and choose Standard (or Single / Dual / Four deck). Your choice is remembered on this device. Performance needs two or more decks on the host.

### Hiding the browser bars (full screen)

A web page cannot hide Safari's address bar and tab bar on an iPhone. For full screen, tap Share, then "Add to Home Screen", and open DBDJ Remote from your Home Screen: it then opens with no browser bars. On iPad, Android and desktop browsers the ⤢ button in the top bar switches to full screen.
