export function RemoteHelpArticle() {
  return <article className="help-article">
    <h1>Remote: control your decks from a phone</h1>
    <p><b>Remote</b> turns a phone, tablet or another computer on your network into an extra control surface. This computer still plays all the audio. The phone sends commands and shows what the app is doing, so the music keeps going if the phone locks, drops off Wi-Fi or is switched off.</p>
    <h2>Getting started</h2>
    <ol>
      <li>Connect the DJ computer and the phone to the <b>same Wi-Fi</b> (or the computer by Ethernet to the same router). No internet is needed.</li>
      <li>Open <b>Settings → Remote & network → Mobile remote</b> and tick <b>Enable Mobile remote (Remote Access)</b>. It is off by default.</li>
      <li>Press <b>Pair a new device…</b>. A QR code and a 6-digit PIN appear.</li>
      <li>Scan the QR code with the phone camera and open the link (Safari on iPhone / iPad, Chrome on Android). Type the PIN. The PIN works once and expires in two minutes.</li>
      <li>Done. Use the bottom bar: <b>Decks</b>, <b>Library</b>, <b>Mixer</b>, <b>Auto DJ</b>, <b>More</b>.</li>
    </ol>
    <p>No camera? Type the address shown in Settings into the phone's browser. No PIN handy? Choose “Ask the host to approve” on the phone and press <b>Allow</b> on the computer.</p>
    <h2>What you can do</h2>
    <ul>
      <li><b>Decks</b>: play/pause, CUE (hold), SYNC, tempo, key lock, seek, eight hot cue pads (tap to jump; an empty pad sets a cue), eject with a confirmation. Phones show one deck with quick switching; tablets and computers show two or four.</li>
      <li><b>Mixer</b>: channel fader, gain, EQ, filter, crossfader and its A/THRU/B assignment, master, headphone cue and meters. Headphone cue plays in the DJ's headphones, never on the phone.</li>
      <li><b>Library</b>: search by title, artist, album or genre; filter by BPM, key, year, energy or playlist; load to a deck or add to the Auto DJ queue. The library is searched on the computer a page at a time, so large libraries stay quick.</li>
      <li><b>Auto DJ</b>: see the current and upcoming tracks and the transition, start from a playlist, pause, resume, skip, stop, and remove or reorder queued tracks.</li>
    </ul>
    <h2>Screen layouts</h2>
    <p>The page adapts to the device. <b>Phone upright</b>: one deck with quick A–D switching and a bottom bar. <b>Phone sideways</b>: two compact decks, a small mixer beside them and navigation on the left. <b>iPad / desktop</b>: two decks (four on a wide desktop) with collapsible <b>Library</b>, <b>Mixer</b> and <b>Auto DJ</b> panels. On every screen except Decks a <b>now-playing bar</b> shows what is on air, and while you listen a status line offers a quick mute. On a phone the Mixer has <b>Faders</b> and <b>EQ &amp; filter</b> views. Look and feel options are under <b>More → Display</b> and only affect this device.</p>
    <h2>Browsing collections from the phone</h2>
    <p>Decks on the phone show waveforms from this computer's own analysis: an overview (tap or drag to jump) and a scrolling view with beat lines, cues and loops. A playing deck is protected by <b>Seek lock</b>, and decks Auto DJ is using cannot be seeked remotely. <b>View: Listening</b> is an estimate of what the phone's own audio is playing.</p>
    <p>On the phone, <b>Library → Collections</b> shows your playlists, folders, crates, smart crates, saved searches and blends as they are on this computer. Smart crates and saved searches are worked out from their rules when opened and nothing is copied. You can search, filter, sort the view (the collection itself never changes), load a track onto a deck that is not playing, and add one or many tracks to the Auto DJ queue after a preview. Blends, journeys, prepared sets and events are view only, and phones cannot create, edit or delete collections. Read Only devices cannot browse. “Recently played” is not available because play history is not recorded yet.</p>
    <h2>Diagnostics and troubleshooting</h2>
    <p>Open <b>Settings → Remote & network → Network & diagnostics</b> on the computer, or <b>More → Diagnostics</b> on the phone, to see control and audio health separately and to export a report (no tokens, PINs, file paths or audio). If the phone says “No reply from the DJ computer”, the music keeps playing and the phone reconnects by itself. If audio stops, tap <b>Resume audio</b>. <b>Keep Screen Awake</b> needs HTTPS and does not work on the plain HTTP connection; use the phone's auto-lock setting instead.</p>
    <h2>Listening on the phone (Remote audio)</h2>
    <p>The phone can also <b>play the music</b>: the app sends the live mix to the phone as a compressed stream (Opus over WebRTC). It is the engine's own output, so every fader, EQ, effect and stem change is heard. Nothing is sent until you turn it on, and no music files leave the computer.</p>
    <ol>
      <li><b>Settings → Remote & network → Remote audio</b>: tick <b>Enable remote audio streaming</b>.</li>
      <li>Under <b>Trusted devices</b>, set each phone's <b>Audio</b> to <i>master only</i> or <i>all sources</i>. This is separate from its control permission: a Read Only phone can be allowed to listen, and a Full DJ phone cannot listen until you allow it.</li>
      <li>On the phone open the <b>Audio</b> tab and tap <b>Start listening</b> (Safari needs that tap before it will play sound). Pick the source: <b>Master mix</b>, <b>Headphone / CUE mix</b>, or a single deck. “Master only” devices see just the master mix.</li>
    </ol>
    <p><b>Output mode</b> (host setting, also on the DJ Decks page as <b>OUT</b>): <b>Host only</b> (default: this computer's speakers play; phones that listen are extra monitors), <b>Remote only</b> (this computer's speakers are muted while a phone is receiving the sound), <b>Host + remote</b> (both). Changing the mode never stops a track, resets a deck or restarts Auto DJ. The mode returns to Host only each time the app starts.</p>
    <ul>
      <li><b>Remote only never leaves the room silent by accident.</b> If the last listener leaves, the speakers come back on (or stay muted if you chose that). The phone cannot mute the room: only you can pick the mode.</li>
      <li><b>Headphone monitoring.</b> Choose the CUE mix on a phone and press the 🎧 CUE button on a deck: you hear the cued deck on the phone while the room hears the master. The host's own headphone routing is untouched.</li>
      <li><b>Volume.</b> The phone's volume and mute only change that phone. You can also set a volume, mute or an extra delay per device in Settings.</li>
      <li><b>Quality.</b> <i>Low latency</i>, <i>Balanced</i> or <i>High quality</i>. Lower delay means a more fragile stream on a busy Wi-Fi.</li>
      <li><b>Delay and sync.</b> The delay shown is an estimate for the network and buffering only. Bluetooth headphones and AirPlay add roughly 100–300 ms more, and separate devices are never sample-synchronised. In Host + remote you may add a <b>host speaker delay</b> (off by default) or a per-device delay to line things up by ear. The host delay also delays what the room hears after you press a button, so leave it at 0 unless you need it.</li>
      <li><b>Where the sound goes.</b> Wherever the phone sends it: its speaker, wired or Bluetooth headphones. On iPhone/iPad choose Bluetooth or AirPlay in Control Centre; desktop browsers show an output picker.</li>
      <li><b>Locking remote control</b> does not stop listening (listening is not control). Disconnecting or revoking a device ends its stream; the music keeps playing.</li>
    </ul>
    <div className="help-callout warn"><b>Security.</b> The audio itself is encrypted (DTLS-SRTP), but the set-up messages that start it travel over the same plain HTTP connection as everything else, so an attacker on your network who can alter traffic could interfere with set-up. Use it on a network you trust.</div>
    <h2>Safety rules</h2>
    <ul>
      <li>The app never loads over a playing deck from the phone, and never loads onto decks A/B while Auto DJ is running (use C/D).</li>
      <li><b>Lock remote control</b> in Settings stops every phone command at once. Phones can still watch. You can also protect the master volume.</li>
      <li>If a phone disconnects while holding CUE, the app releases it. Nothing is replayed when it reconnects; the phone re-reads the real state first.</li>
      <li>Every paired device can be given a permission profile (Full DJ, DJ Assistant, Auto DJ Supervisor, Read Only) and revoked at any time. The server enforces them.</li>
    </ul>
    <h2>Security: please read</h2>
    <div className="help-callout warn"><b>This is plain HTTP, not an encrypted connection.</b> The PIN, pairing and session cookie protect against other devices controlling your decks, but anyone who can capture traffic on your Wi-Fi could read what the phone and computer exchange. Use a network you trust, never a public or guest network, and do not port-forward this app to the internet.</div>
    <p>Only the one network interface you choose is opened. Requests whose address does not match this computer are refused (DNS-rebinding protection), cross-site requests are refused, and the web app never receives file paths.</p>
    <h2>Add to Home Screen</h2>
    <p>iPhone / iPad: tap Share, then <b>Add to Home Screen</b>. It opens full screen like an app. Because the connection is plain HTTP it is a shortcut: it needs the DJ computer to be on, and it does not work offline.</p>
    <h2>Troubleshooting</h2>
    <ul>
      <li><b>The phone cannot connect.</b> Check both are on the same Wi-Fi (not a guest network, and not “client isolation” on the router). Check the address in Settings is the Wi-Fi one, not a virtual adapter; pick it in <b>Network connection</b>.</li>
      <li><b>Windows Firewall.</b> When Windows asks, allow Donkey Billabong DJ on <b>Private</b> networks. If you missed the prompt: Windows Security → Firewall → Allow an app → Donkey Billabong DJ → tick Private. Do not turn the firewall off, and do not allow Public networks. If the network is marked Public, change it to Private in Settings → Network.</li>
      <li><b>macOS.</b> Allow incoming connections when asked (System Settings → Network → Firewall → Options). Local-network permission may be requested for the app.</li>
      <li><b>Port in use.</b> Settings offers the next free port.</li>
      <li><b>Address changed.</b> After sleep or a router change the app re-binds automatically; rescan the QR code if the phone cannot find it.</li>
      <li><b>Controls greyed out.</b> The phone is reconnecting, the host locked remote control, or this device's profile is read-only.</li>
    </ul>
    <h2>Known limits (this release)</h2>
    <p>Remote audio has been tested here with a Chromium phone on Windows; real iPhone/iPad Safari, Android and Mac browsers, Bluetooth/AirPlay delay and congested Wi-Fi have not been tested. If the stream cannot connect, check that Windows Firewall allows the app on Private networks for UDP too. Not yet in Remote: waveforms, loops, effects, stems, Event Manager, lighting and Virtual Stage, guest song requests, and local hostnames (<i>name.local</i>). Connections are not encrypted (see above). The macOS build of the desktop app has not been tested by us; the remote itself is OS-independent.</p>
  </article>;
}
