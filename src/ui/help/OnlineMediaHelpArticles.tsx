/** Help for Online Media Studio (Audio Sources) and karaoke (VDJ Studio). */
import { openHelp } from "./helpNav";

export function OnlineMediaHelpArticle() {
  return <article className="help-article">
    <h1>Online Media Studio</h1>
    <p>Find online audio and video, bring what you are allowed to use into your library, and cut clips and samples from it. Open <b>Audio Sources → Online Media</b>. Desktop app only.</p>
    <h2>Before you start</h2>
    <p>Internet Archive works straight away. YouTube, SoundCloud, Vimeo and Bandcamp need the optional <b>yt-dlp</b> engine: open the <b>Settings</b> tab and choose <b>Install yt-dlp</b>. It is downloaded from its official release and checked before use.</p>
    <p><b>Only download what you have permission to use.</b> Items with an open licence are marked. For anything else you must tick the permission box. Some sites’ terms forbid downloading. Private, paid, sign-in-only and protected items are refused.</p>
    <h2>Import something</h2>
    <ol>
      <li>In <b>Discover</b>, search and choose <b>Inspect</b>. Or paste a link into <b>URL Import</b>. Vimeo and Bandcamp are searched on their own sites.</li>
      <li>Choose <b>Audio</b> (goes to the Music Library) or <b>Video</b> (goes to Visual media) and a format. <b>Original quality</b> avoids re-encoding.</li>
      <li>Optionally name a playlist, then add it to the queue.</li>
      <li>Watch it in <b>Queue</b>. Finished items are imported and analysed, and listed in <b>History</b>.</li>
    </ol>
    <p>Playlist links open in <b>Playlists</b>, where you pick the items. In <b>Spotify → Local</b> and <b>AI Set Studio</b>, <b>Find online</b> on a missing track fills in a search; nothing is downloaded until you add it.</p>
    <h2>Your downloads and clips</h2>
    <p><b>Clip Studio</b> lists everything you have downloaded or exported, with its artwork. Select an item to <b>Preview</b> it, <b>Cut a clip</b>, <b>Show file</b> or <b>Delete</b> it (to the Recycle Bin or Trash). Deleting a file that is used elsewhere makes it show as missing there. Artwork is stored inside new audio downloads, except WAV.</p>
    <h2>Cut a clip or sample</h2>
    <ol>
      <li>Choose <b>Cut a clip</b>, then drag over the waveform to select.</li>
      <li>Set fades, normalise or trim silence as needed.</li>
      <li>For video, pick a <b>preset</b>: same shape, seamless loop, vertical 9:16, square, projection (silent) or a light 720p copy.</li>
      <li>For audio, send it to the Music Library or to <b>Performance Keys samples</b>. A sample can stay in the list, play across the keys (choose the root note) or go on a pad of a kit. Samples are limited to 2 minutes.</li>
    </ol>
    <h2>Record a live stream</h2>
    <p>In <b>Live &amp; Watch</b>, paste a YouTube or Vimeo link that is live now, choose <b>Check stream</b>, confirm permission and record video or audio. <b>Stop and keep</b> saves it. Recording also stops at the time and size limits in Settings. <b>Closing the app discards a recording in progress.</b></p>
    <h2>Watch a channel or playlist</h2>
    <p>Also in <b>Live &amp; Watch</b>: add a YouTube channel or playlist, SoundCloud set or Bandcamp album. New uploads are listed for you to inspect. Nothing is downloaded automatically.</p>
    <h2>During a performance</h2>
    <p>Jobs slow down or wait while decks or Program output are running. Turn on <b>Live Performance mode</b> in Settings to start no new jobs or recordings and block engine installs.</p>
    <h2>If something fails</h2>
    <ul>
      <li><b>Engine not installed:</b> install it in Settings.</li>
      <li><b>403 or a site stopped working:</b> in Settings, install or update the app’s own copy of yt-dlp, then <b>Retry</b>. An older copy already on your computer can be refused.</li>
      <li><b>Interrupted:</b> the app closed during the job. Choose <b>Retry</b>.</li>
      <li>Messages are listed under Settings → Diagnostics.</li>
    </ul>
    <p><button onClick={() => openHelp("karaoke")}>Next: Karaoke with timed lyrics</button></p>
  </article>;
}

export function KaraokeHelpArticle() {
  return <article className="help-article">
    <h1>Karaoke with timed lyrics</h1>
    <p>Lyrics show over your visuals, on the VDJ Studio preview and on the audience screen, with the words highlighted as they are sung.</p>
    <h2>Get lyrics for a track</h2>
    <ul>
      <li>When importing audio in <b>Online Media</b>, tick <b>Get lyrics from subtitles</b>.</li>
      <li>For any track on a deck, open <b>VDJ Studio → Karaoke</b> and choose <b>Load file</b> (.lrc, .srt or .vtt), <b>Type or paste</b>, or <b>Get subtitles</b> from a YouTube link.</li>
    </ul>
    <p>Lyrics are remembered per track. Automatic captions often get words wrong, so check them before a party.</p>
    <h2>Show them</h2>
    <ol>
      <li>Load the track on a deck.</li>
      <li>In the Karaoke tab, tick <b>Show lyrics</b>, then press play.</li>
      <li>If the words run early or late, use <b>−</b> and <b>+</b> (+ shows lines sooner).</li>
    </ol>
    <p><b>Follow</b> chooses the deck; “The playing deck” prefers the master. Position, size, highlight colour and the dark band can be changed while playing. Start the audience output as usual to put them on a TV or projector.</p>
    <h2>Good to know</h2>
    <ul>
      <li>Blackout hides the lyrics too.</li>
      <li>Karaoke is off each time the app starts.</li>
      <li>It does not remove vocals. To quieten the singer, use the deck’s stem controls.</li>
      <li>Lyrics do not appear on Projection Mapping or the Virtual Stage.</li>
    </ul>
    <p><button onClick={() => openHelp("online-media")}>Online Media Studio guide</button></p>
  </article>;
}
