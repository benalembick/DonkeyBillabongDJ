export function RemoteHelpArticle() {
  return <article className="help-article">
    <h1>Remote: control your decks from a phone</h1>
    <p><b>Remote</b> turns a phone, tablet or another computer on your network into an extra control surface. This computer still plays all the audio. The phone sends commands and shows what the app is doing, so the music keeps going if the phone locks, drops off Wi-Fi or is switched off.</p>
    <h2>Getting started</h2>
    <ol>
      <li>Connect the DJ computer and the phone to the <b>same Wi-Fi</b> (or the computer by Ethernet to the same router). No internet is needed.</li>
      <li>Open <b>Tools → Settings → Remote Access</b> and tick <b>Enable Remote Access</b>. It is off by default.</li>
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
    <p>Not yet in Remote: waveforms, loops, effects, stems, Event Manager, lighting and Virtual Stage, guest song requests, and local hostnames (<i>name.local</i>). Connections are not encrypted (see above). The macOS build of the desktop app has not been tested by us; the remote itself is OS-independent.</p>
  </article>;
}
