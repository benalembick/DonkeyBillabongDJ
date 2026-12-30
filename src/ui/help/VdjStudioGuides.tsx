/**
 * VDJ Studio help: getting started, the visualisers, musical response, audience output (external display) and troubleshooting.
 * Facts follow docs/VDJ_STUDIO_USER_GUIDE.md. Honest scope: the audience output has been tested with a simulated second display only;
 * visuals are never connected to lighting or lasers and blackout is a visual control, not a safety device.
 */
import type { ReactNode } from "react";

function Hero({ icon, title, children }: { icon: string; title: string; children: ReactNode }) {
  return (
    <header className="help-hero">
      <div className="help-hero-art" aria-hidden>{icon}</div>
      <div><h2>{title}</h2><p>{children}</p></div>
    </header>
  );
}

export function VdjGettingStartedHelpArticle() {
  return (
    <article className="help-article">
      <Hero icon="◈" title="Getting started with VDJ Studio">Live visuals that move to your music, in the preview and (optionally) on a second screen.</Hero>
      <section>
        <h3>1 · Open it</h3>
        <p>Click the <b>VDJ Studio</b> button in the top navigation (the screen-with-waveform icon). Your music keeps playing. Start a track on the <b>DJ Deck</b> first if you want real music; the <b>Audio source</b> box chooses Master mix, Deck A or Deck B. “Demonstration signal” is simulated and is clearly labelled — it is never your music.</p>
      </section>
      <section>
        <h3>2 · Restore visuals</h3>
        <p>Every session starts <b>blacked out</b>. Press <b>Restore visuals</b> when you are ready. Press <b>B</b> or the red <b>BLACKOUT</b> button at any time: it is immediate, and it stays black through preset, palette and slider changes until you press Restore.</p>
        <div className="help-callout note">Blackout is a visual control. It does not replace any physical safety measure for lighting or lasers; visuals are never connected to them.</div>
      </section>
      <section>
        <h3>3 · Pick a look</h3>
        <p><b>Visuals</b> tab: factory visualisers with thumbnails and variations, and palettes. A lock on a variation means it is restricted under the current safety profile — the reason is shown underneath. <b>Controls</b> holds the sliders for the chosen visual; <b>Library</b> lets you save your own presets, mark favourites and reset to factory defaults.</p>
      </section>
      <section>
        <h3>4 · Quality and safety</h3>
        <p><b>Quality</b> “Auto” steps down to protect your audio; you can also fix a level. <b>Safety profile</b> defaults to Family &amp; Scouts. Brightness and intensity are <i>requests</i>: the profile decides what is applied and both are shown. The flash and brightness protections cannot be switched off.</p>
      </section>
      <section>
        <h3>5 · Watch the numbers</h3>
        <p>The status line shows measured frame rate, frame-time, requested versus effective quality and the profile. The <b>audio monitor</b> shows bass/mid/treble, BPM and beat confidence — “—” means the app has no reliable value; nothing is invented.</p>
      </section>
    </article>
  );
}

export function VdjMusicalResponseHelpArticle() {
  return (
    <article className="help-article">
      <Hero icon="♫" title="Musical response and sensitivity">How loud or quiet music is turned into movement and brightness.</Hero>
      <section>
        <h3>Automatic sensitivity</h3>
        <p>On by default for new work. It learns how loud the bass, mids and treble are — each separately — so quiet acoustic tracks stay lively and loud, compressed tracks do not pin every visual at maximum. Calibration happens while you play; <b>Reset calibration</b> forgets it and starts listening again. Calibration history is never saved with presets.</p>
      </section>
      <section>
        <h3>Response style</h3>
        <p>Ambient (gentle), Balanced (neutral), Dance Floor (tight, beat-led), Bass Heavy, High Energy or Custom. Editing any advanced slider switches to Custom. <b>Movement</b> and <b>brightness</b> are independent, and brightness is still limited by the safety profile.</p>
      </section>
      <section>
        <h3>Quiet music and silence</h3>
        <p>Music played quietly — a low channel fader or a quiet master — is still treated as music and still drives the visuals. Only genuine silence or a background noise floor is shown as <b>Silence</b>, and that is never amplified. The monitor says which of Listening, Calibrating, Calibrated, Adapting, Quiet passage or Silence applies.</p>
        <div className="help-callout note">The analysis listens after the channel fader. If a very low fader leaves almost nothing to hear, raise the fader or use Master mix as the audio source.</div>
      </section>
      <section>
        <h3>Saved presets</h3>
        <p>Presets store their response style and sensitivity. Presets saved before this feature open with Automatic sensitivity off and Balanced, so they look as they always did. Liquid Light, Harmonic Ribbons and Magnetic Universe presets saved before the feedback choice was recorded show “feedback not recorded” with a <b>Turn on feedback</b> button: the app cannot tell whether trails were deliberately on, so it does not guess.</p>
      </section>
    </article>
  );
}

export function VdjAudienceOutputHelpArticle() {
  return (
    <article className="help-article">
      <Hero icon="▭" title="Audience output: show visuals on a TV or projector">Full-screen visuals on a second display while you keep working on the main screen.</Hero>
      <div className="help-callout warn"><b>Tested so far:</b> with a simulated second display on one monitor. Check it on your own TV or projector before a show.</div>
      <section>
        <h3>1 · Connect the display</h3>
        <p>Connect it and set Windows or macOS to <b>Extend</b> the desktop (not Duplicate).</p>
      </section>
      <section>
        <h3>2 · Choose the display</h3>
        <p>VDJ Studio → <b>Output</b> tab (or the quick bar). Press <b>Refresh</b>, then <b>Identify</b>: a large number shows on each screen for about 3 seconds. Pick the display in the list. The app reports the name, resolution, scale and refresh rate the system gives it; it cannot tell a TV from a projector.</p>
      </section>
      <section>
        <h3>3 · Set it up</h3>
        <p><b>Window mode:</b> Fullscreen or Windowed (windowed is handy for a first check). <b>Fit</b> shows the whole picture with black bars, <b>Fill</b> covers the screen and crops edges, <b>Stretch</b> distorts to fit. <b>Aspect</b> sets the picture shape. <b>Test patterns</b> (identify, grid, bars, gradient, frame) help line things up.</p>
        <p><b>Audience quality:</b> Low 1280×720 @30, Standard 1920×1080 @30, Enhanced 1920×1080 @60, or Automatic. These are targets, not promises: the panel shows requested and effective size and the frame rate actually achieved. While output is live the <i>preview</i> is lowered first, and audio always has priority.</p>
      </section>
      <section>
        <h3>4 · Start</h3>
        <p>Press <b>Start</b>. The status badge changes to “Audience output active”. Nothing ever starts by itself — not at launch, not after a restart or a problem.</p>
      </section>
      <section>
        <h3>Blackout and Restore</h3>
        <p><b>Audience blackout</b> blanks only the audience screen; your preview stays. It stays black through visualiser changes, preset loads, quality changes, reconnection and recovery until you press <b>Restore audience</b>. The global blackout and the final-output protections always win, and test patterns are hidden under any blackout.</p>
      </section>
      <section>
        <h3>If something goes wrong</h3>
        <ul>
          <li><b>Display unplugged:</b> output stops and says “Display unavailable”. Nothing moves to your main screen. Reconnect, press Start/Resume, then Restore — it returns black first.</li>
          <li><b>Window closed or renderer crashed:</b> it reopens once, black; press Restore. If you closed it yourself, press Start.</li>
          <li><b>Leaving VDJ Studio</b> while output is live keeps the audience running; <b>Stop</b> ends it.</li>
          <li><b>Audio:</b> output changes never interrupt DJ playback. If the picture stutters, choose Automatic or Low.</li>
        </ul>
        <p>Your display, mode, fit, aspect and quality choices are remembered; the output itself is not.</p>
      </section>
    </article>
  );
}
