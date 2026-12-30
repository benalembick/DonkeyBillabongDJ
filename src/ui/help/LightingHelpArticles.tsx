/**
 * Lighting help: a walkthrough of every Lighting tab — what it is for, how to set it up, how to use it.
 * Facts follow docs/LIGHTING.md and the architecture notes under docs/architecture/. Nothing here arms output.
 */
import type { ReactNode } from "react";
import { openHelp } from "./helpNav";

function Hero({ icon, title, children }: { icon: string; title: string; children: ReactNode }) {
  return (
    <header className="help-hero">
      <div className="help-hero-art" aria-hidden>
        {icon}
      </div>
      <div>
        <h2>{title}</h2>
        <p>{children}</p>
      </div>
    </header>
  );
}

function Link({ to, children }: { to: string; children: ReactNode }) {
  return (
    <button className="help-link" onClick={() => openHelp(to)}>
      {children}
    </button>
  );
}

const Safe = () => (
  <div className="help-callout warn">
    <b>Safety first.</b> DMX is only sent while the output is <b>ARMED</b>. New setups start disarmed, and every preview, rehearsal, replay and lesson in this guide stays
    on screen. <b>Disable rapid flashing</b> is on for new setups; it limits flash rates but is not a certified photosensitivity safeguard.
  </div>
);

/* ---------------------------------------------------------------- 1. Start here */

export function LightingStartHelpArticle() {
  return (
    <article className="help-article">
      <Hero icon="☀" title="Lighting: start here">
        Drive DMX lighting straight from the DJ app — no separate lighting software. This page is the map: how to get from an empty rig to lights that follow your mix, and
        which tab does what.
      </Hero>

      <section>
        <h3>Set up in six steps</h3>
        <ol className="help-steps">
          <li>
            Open <b>Lighting</b> in the main navigation. It replaces the library area, so the decks stay visible; <b>Show decks</b> brings the full decks back.
          </li>
          <li>
            <b>Fixtures &amp; Patch:</b> patch each light — pick a fixture and mode, give it a name, universe and start address. Overlaps are refused. (<Link to="lighting-fixtures-io">Fixtures, outputs and the DMX desk</Link>)
          </li>
          <li>
            <b>Fixtures &amp; Patch → Inputs &amp; Outputs:</b> choose how each universe leaves the computer — Art-Net, sACN, or a USB DMX interface.
          </li>
          <li>
            <b>Test safely:</b> on the <b>DMX Desk</b> raise a fader and watch the live output bar; use the <b>Virtual Stage</b> to see the rig without hardware.
          </li>
          <li>
            <b>Arm the output</b> with <b>Arm output</b> at the top of the Lighting screen when you are ready for real lights. Nothing is transmitted before this.
          </li>
          <li>
            Pick how the lights are controlled: <b>Live Performance</b> (sound-to-light console, looks and effects), <b>Show Studio</b> or <b>DJ Integration</b>.
          </li>
        </ol>
      </section>

      <Safe />

      <section>
        <h3>What each tab is for</h3>
        <table className="help-table">
          <tbody>
            <tr>
              <td>Overview</td>
              <td>
                What is patched, what is armed, what is running and what needs attention. It only reports and navigates.
              </td>
            </tr>
            <tr>
              <td>Live Performance → Console</td>
              <td>
                Sound Activated Light Control: bass / mid / high drive colour, the beat flashes, moving heads follow the music. (<Link to="lighting-console">guide</Link>)
              </td>
            </tr>
            <tr>
              <td>Live Performance → Looks, Heads &amp; Mappings</td>
              <td>
                Hands-on playing: groups, colours, scenes, 34 effects, moving heads, fixture parameters, music-reactive mappings and the Lighting Director. (<Link to="lighting-performance">guide</Link>)
              </td>
            </tr>
            <tr>
              <td>Show Studio</td>
              <td>
                Build, record and launch lighting shows: step patterns, arranged tracks, a clip launcher and a live recorder. (<Link to="lighting-show-studio">guide</Link>)
              </td>
            </tr>
            <tr>
              <td>DJ Integration</td>
              <td>
                Make lighting follow Auto DJ, the decks, hot cues, loops and AI Set Studio, and record DJ + lighting together. (<Link to="lighting-dj-integration">guide</Link>)
              </td>
            </tr>
            <tr>
              <td>Virtual Stage</td>
              <td>
                A 3D previs of your venue and rig. (<Link to="virtual-stage">guide</Link>)
              </td>
            </tr>
            <tr>
              <td>Pixel Studio, Academy</td>
              <td>
                Launchpad pixel art and practice lessons. Replay of recorded performances is under DJ Integration → Rehearsal &amp; Recording. (<Link to="lighting-creative">guide</Link>)
              </td>
            </tr>
            <tr>
              <td>DMX Desk, Fixtures &amp; Patch</td>
              <td>
                The patch and the wiring. (<Link to="lighting-fixtures-io">guide</Link>)
              </td>
            </tr>
          </tbody>
        </table>
      </section>

      <section>
        <h3>Always-visible controls</h3>
        <ul className="help-list">
          <li>
            <b>MASTER</b> fader scales light-output channels only (never pan, tilt or strobe channels).
          </li>
          <li>
            <b>BLACKOUT</b> zeroes the output without disturbing anything underneath; releasing it brings the look back.
          </li>
          <li>
            State chips show <b>BLACKOUT ACTIVE, PREVIEW, FROZEN, MANUAL</b> and <b>OUTPUT ARMED / DISARMED</b>.
          </li>
          <li>
            The compact <b>Launchpad strip</b> above the tabs shows the connected profile and has a <b>Virtual Launchpad</b> button if you have no hardware. (<Link to="launchpad-lighting">Lighting with your Launchpad</Link>)
          </li>
        </ul>
      </section>

      <section>
        <h3>Who is in charge of the lights?</h3>
        <p>
          Many sources can change the lights at once, so the engine merges them: brightness-type channels take the <b>highest</b> value, while position, colour-choice and
          performance channels are <b>claimed</b> by whichever source has priority, so two sources never average a position. Blackout beats everything, then your manual
          overrides, then DJ triggers, transitions, shows, the Director and reactive mappings, and finally the desk.
        </p>
      </section>
    </article>
  );
}

/* ---------------------------------------------------------------- 2. Fixtures / IO / Desk */

export function LightingFixturesHelpArticle() {
  return (
    <article className="help-article">
      <Hero icon="⌗" title="Fixtures, outputs and the DMX desk">
        Tell the app which lights you own and how to reach them. Do this once; every other lighting tab builds on it.
      </Hero>

      <section>
        <h3>Patch a fixture</h3>
        <ol className="help-steps">
          <li>
            Open <b>Lighting → Fixtures & Patch</b>.
          </li>
          <li>
            Choose a fixture from the library (RGB PAR in 3 or 5 channels, RGBW, RGBWAUV, Moving Head in 8 or 11 channels, LED Bar, Strobe, Dimmer, Generic single channel)
            and its <b>mode</b>.
          </li>
          <li>
            Set a <b>name</b>, <b>universe</b> and <b>start address</b>. The next free address is suggested and the occupied range is shown (start 21 with 5 channels → 21–25).
          </li>
          <li>
            Add it. If it overlaps another fixture the clash is named and refused — unless you press <b>Overlap anyway</b>.
          </li>
          <li>
            Check the <b>address map</b>: all 512 channels of a universe, coloured per fixture, with overlaps hatched red.
          </li>
        </ol>
        <p>
          Fixture definitions describe each channel by <i>function</i> (red, dimmer, pan…), so the master, sound-to-light and FULL ON work from the function, not the channel number.
        </p>
      </section>

      <section>
        <h3>Import from QLC+</h3>
        <p>
          <b>Fixtures → Import from QLC+</b> accepts several files at once:
        </p>
        <ul className="help-list">
          <li>
            <b>Fixture list (.qxfl) or workspace (.qxw)</b> recreates your patch — names, universes and start addresses — and carries Invert / Linear channel modifiers.
          </li>
          <li>
            <b>Fixture definitions (.qxf)</b> give each channel its real function and shows value ranges on the desk. Import them before, with or after the list.
          </li>
          <li>
            Your own QLC+ definitions live in <code>%USERPROFILE%\QLC+\Fixtures</code> on Windows; QLC+'s bundled ones are in its install folder under <code>Fixtures</code>.
          </li>
        </ul>
        <div className="help-callout note">
          A fixture with no definition is patched with <b>unknown</b> channels (CH 1…n, "NEEDS DEFINITION"). The desk can set them, but sound-to-light, FULL ON and the master
          never touch them. <b>Lasers</b> are never driven by sound-to-light unless you switch on <b>Allow lasers</b> and confirm, and are always excluded from FULL ON.
        </div>
      </section>

      <section>
        <h3>Choose an output (Inputs / Outputs)</h3>
        <table className="help-table">
          <tbody>
            <tr>
              <td>Art-Net</td>
              <td>UDP to a node IP or broadcast. Shows <b>Connected</b> when a node answers ArtPoll (every 3 s); otherwise <b>Sending</b>, because many nodes never answer.</td>
            </tr>
            <tr>
              <td>sACN / E1.31</td>
              <td>Multicast or unicast with per-universe priority. Shows <b>Sending</b> — sACN has no acknowledgement.</td>
            </tr>
            <tr>
              <td>USB DMX (Enttec Pro)</td>
              <td>Enttec DMX USB Pro / Mk2, DMXking ultraDMX Pro and compatibles. <b>Connected</b> when the interface answers.</td>
            </tr>
            <tr>
              <td>USB DMX (Open DMX)</td>
              <td>Bare FTDI "USB to DMX" cables. The app generates the signal, so it shows <b>Sending</b> and cannot confirm a connection.</td>
            </tr>
            <tr>
              <td>None</td>
              <td>Disabled.</td>
            </tr>
          </tbody>
        </table>
        <ul className="help-list">
          <li>
            <b>Connect</b> on USB tries the Pro protocol first and falls back to Open DMX automatically.
          </li>
          <li>
            <b>Input:</b> an Art-Net port-address can feed a universe's input layer. It is off behind an explicit external-input gate (allowed universes, groups, timeout and what
            happens on signal loss). It can never arm output or clear blackout.
          </li>
          <li>
            <b>Exit behaviour:</b> <b>DMX output → 0</b> (default) zeroes the lights on quit; <b>Hold last look</b> leaves them.
          </li>
          <li>Art-Net and sACN need the desktop app; a browser cannot send UDP.</li>
        </ul>
      </section>

      <section>
        <h3>Test on the DMX Desk</h3>
        <ul className="help-list">
          <li>32 channel faders per page, labelled with number, fixture and function (e.g. <code>001 Front PAR Left RED</code>).</li>
          <li>The bar behind each fader shows the <b>actual output</b> after merge, master and blackout — you see sound-to-light changing values live.</li>
          <li>Click channel numbers (Ctrl/Shift-click for several) to group them; moving one fader then moves the group.</li>
          <li>
            <b>FULL ON</b> lights output channels only (never pan, tilt or strobe). <b>ZERO DESK</b> clears the desk layer. Pick a fixture on the left to see just its channels, or click a channel to see what is controlling it.
          </li>
          <li>
            The <b>♪</b> button on a channel links it to part of the music — e.g. a gobo following the highs, or a pattern channel stepping on every beat.
          </li>
        </ul>
      </section>
      <Safe />
    </article>
  );
}

/* ---------------------------------------------------------------- 3. Virtual Console */

export function LightingConsoleHelpArticle() {
  return (
    <article className="help-article">
      <Hero icon="♪" title="Virtual Console: sound-activated lights">
        The quickest route to a lit room: choose a sound source and your fixtures react to bass, mids, highs and the beat. Nothing switches itself on at start-up.
      </Hero>

      <section>
        <h3>Get it working</h3>
        <ol className="help-steps">
          <li>
            Open <b>Lighting → Live Performance → Console</b> and find the <b>Sound Activated Light Control</b> widget.
          </li>
          <li>
            Choose a <b>source</b>: <b>Master</b> (the DJ mix), <b>Deck A / Deck B</b> (taken before the channel fader, so a faded-out deck can still drive lights) or the <b>Microphone</b>.
          </li>
          <li>
            Tick the fixtures under <b>Sound drives these fixtures</b> (Select all / Clear / Use left selection).
          </li>
          <li>
            Switch <b>Enable</b> on and play something. The live <b>BASS / MID / HIGH / BEAT</b> meters show what it hears, with the BPM and where the beats come from.
          </li>
          <li>Tune <b>Sensitivity</b>, <b>Sound brightness</b> (separate from the Master at the top), <b>Speed</b> and the Bass / Mid / High response.</li>
        </ol>
      </section>

      <section>
        <h3>How it reacts</h3>
        <ul className="help-list">
          <li>
            Default mapping: Bass → Red, Mid → Green, High → Blue (plus a little white); overall level → dimmer; each beat flashes, and <b>Downbeat Accent</b> makes the first beat of the bar stronger.
          </li>
          <li>
            Beats come from the deck's <b>beat grid</b> when there is one (exact tempo). With no grid — the microphone, say — kick detection finds them.
          </li>
          <li>Strobe and effect channels are never driven by sound; position only by Movement.</li>
        </ul>
      </section>

      <section>
        <h3>Moving heads follow the music</h3>
        <p>
          Enable <b>Movement</b> for controlled fixtures that have pan/tilt: Circle, Figure 8, Pan sweep, Tilt nod or Beat jumps, one cycle every 1 beat up to 4 bars, locked to
          the beat. Shape it with Size, centre, <b>Spread</b> and <b>Mirror pairs</b>; <b>Follow energy</b> makes moves grow on drops and shrink in breakdowns. Switching Movement
          off returns the heads to the desk position.
        </p>
      </section>

      <section>
        <h3>Per-fixture looks and strobe</h3>
        <ul className="help-list">
          <li>
            <b>Per fixture:</b> override what a fixture follows (Bass, Mids, Highs, Overall, Beat, Downbeat), give it a fixed colour or a level of 0–100 %.
          </li>
          <li>
            <b>Manual STROBE:</b> hold to strobe, or <b>Latch</b> to toggle. <b>Strobe on drops</b> fires for 1, 2 or 4 bars when an analysed drop begins. Rates are capped at 12 flashes a second.
          </li>
        </ul>
        <div className="help-callout warn">
          Strobing can trigger photosensitive seizures. A warning appears beside the controls; use the flash limiter and warn your audience.
        </div>
      </section>
    </article>
  );
}

/* ---------------------------------------------------------------- 4. Performance */

export function LightingPerformanceHelpArticle() {
  return (
    <article className="help-article">
      <Hero icon="▦" title="Performance: play the lights live">
        Groups, colours, scenes, effects, moving heads and fixture parameters — plus music-reactive mappings and the Lighting Director. Every control is also a Launchpad pad,
        keyboard shortcut or MIDI-learnable action.
      </Hero>

      <section>
        <h3>Output &amp; Safety — do this first</h3>
        <ul className="help-list">
          <li>
            <b>ARM</b> starts DMX transmission; <b>Disarm</b> stops it. New setups start disarmed (<b>Arm at start</b> changes that for later sessions).
          </li>
          <li>
            <b>Preview</b> lets you try looks on screen without touching the fixtures; going live is a deliberate action.
          </li>
          <li>
            <b>Freeze</b> holds the current merged look. A <b>maximum output</b> limit and <b>Disable rapid flashing</b> sit here too.
          </li>
        </ul>
      </section>

      <section>
        <h3>Groups and colours</h3>
        <ol className="help-steps">
          <li>
            In <b>FIXTURE GROUPS</b> make a group (e.g. Front PARs, Bars). Groups become pads on the Launchpad.
          </li>
          <li>
            Select a group (or leave it on All) and choose a colour or palette in <b>COLOURS &amp; PALETTES</b>.
          </li>
          <li>Set a level and, if you like, a launch timing — Now, or quantised to the beat or bar.</li>
        </ol>
      </section>

      <section>
        <h3>Scenes</h3>
        <p>
          <b>SCENES</b> store the performance state — colours, levels, effects — as one-press looks. Capture the current look into a slot, filter and recall them, and play them
          from pads 1–8 on the Launchpad.
        </p>
      </section>

      <section>
        <h3>Effects</h3>
        <ul className="help-list">
          <li>34 effects run on the selected fixtures on the master deck's beat — latched, or held while you press.</li>
          <li>
            <b>RUNNING</b> lists what is active, with <b>Stop on selection</b>. <b>SETTINGS</b> sets speed, size, direction (Reverse) and more for the focused effect.
          </li>
          <li>
            <b>EFFECT PRESETS</b> save a configured effect so you can recall it later.
          </li>
        </ul>
      </section>

      <section>
        <h3>Moving heads and fixture parameters</h3>
        <ul className="help-list">
          <li>
            <b>MOVING HEADS — CALIBRATION:</b> nothing moves until a head's calibration is enabled. Calibrate once, then use <b>POSITION</b> (patterns and live moves) and <b>POSITION PRESETS</b>.
          </li>
          <li>
            <b>FIXTURE PARAMETERS</b> exposes what the definition offers: colour-wheel slots, gobos, prism, zoom, focus, iris, frost, white / amber / UV and colour temperature.
          </li>
          <li>Maintenance channels (reset, lamp) are never sent.</li>
        </ul>
      </section>

      <section>
        <h3>Music reactive, mappings and the Director</h3>
        <ol className="help-steps">
          <li>
            <b>MUSIC ANALYSIS</b> chooses what the lights listen to: the master, a deck, the dominant deck, the Sampler / Production bus, the Looper or the microphone. Headphone cue
            audio is never used. It reads 8 frequency bands, stems that are audible, timing, phrases and a five-state energy level; every value shows its source and confidence.
          </li>
          <li>
            <b>REACTIVE MAPPINGS</b> connect a sound to a light parameter on chosen fixtures. Start from <b>MAPPING PRESETS</b>, set priorities and fallbacks, and test in preview-only mode.
          </li>
          <li>
            <b>LIGHTING DIRECTOR</b> picks looks for you from your own palettes, effects and scenes using one of 14 editable styles. Modes: <b>Manual</b>, <b>Suggest</b>, <b>Assisted</b>, <b>Automatic</b>. It is rule-based, and the <b>Decision log</b> shows why it chose each look.
          </li>
          <li>
            <b>SECTION LOOKS</b> assign looks to intro, build, drop and breakdown; <b>THIS TRACK'S LIGHTING</b> saves preferences with the track.
          </li>
          <li>
            <b>WHEN THE MUSIC STOPS</b> decides what happens in silence. The default keeps the last tempo; blackout only if you choose it.
          </li>
        </ol>
        <div className="help-callout">
          Nothing reactive runs at start-up: the Director starts in <b>Manual</b> and mappings start off. If you change something by hand while automation runs, it becomes a
          per-parameter <b>override</b> until you release it.
        </div>
      </section>
      <Safe />
    </article>
  );
}

/* ---------------------------------------------------------------- 5. Show Studio */

export function LightingShowStudioHelpArticle() {
  return (
    <article className="help-article">
      <Hero icon="▤" title="Show Studio: build and launch shows">
        Make repeatable lighting shows — from a quick step pattern to a full arrangement that follows a track. Shows are made of lighting <i>actions</i>, never raw DMX values.
      </Hero>

      <section>
        <h3>The five panels</h3>
        <table className="help-table">
          <tbody>
            <tr>
              <td>Library</td>
              <td>Your shows with categories, tags, search and track association; missing-resource warnings; versioned JSON export / import; nine conservative templates.</td>
            </tr>
            <tr>
              <td>Sequencer</td>
              <td>Step patterns and chains — up to 8 lanes × 64 steps — launched live and quantised to the master deck.</td>
            </tr>
            <tr>
              <td>Arrangement</td>
              <td>Timeline of clips (colour, brightness, scene, effect, pattern, movement, parameter, reactive, Director) plus automation lanes. Drag clips and keyframes.</td>
            </tr>
            <tr>
              <td>Clip Launcher</td>
              <td>A grid of tracks × rows; each slot has its own timing, loop or one-shot and follow actions.</td>
            </tr>
            <tr>
              <td>Recorder</td>
              <td>Capture what you do live.</td>
            </tr>
          </tbody>
        </table>
      </section>

      <section>
        <h3>Make your first show</h3>
        <ol className="help-steps">
          <li>
            In <b>Library</b> start from a template. Templates use generic roles and no fixtures until you remap them to your groups, so nothing lands on the wrong lights.
          </li>
          <li>
            Open it in <b>Arrangement</b>; add clips and adjust their length and automation. A show can be <b>standalone</b> (own tempo or the master deck), <b>follow a track</b>, or be a <b>live show</b>.
          </li>
          <li>
            Use <b>Rehearsal</b> to run it in an isolated preview. Pressing <b>GO LIVE</b> is the explicit step to send it to the rig.
          </li>
          <li>Put favourite clips on the <b>Clip Launcher</b> for performing.</li>
        </ol>
      </section>

      <section>
        <h3>Record a performance</h3>
        <p>
          The <b>Recorder</b> records your lighting actions in modes <b>live capture</b>, <b>overdub</b>, <b>replace</b> and <b>automation</b>, plus <b>capture the last minute</b>. It never
          records raw DMX, arming, blackout or safety changes, so a replay can never arm anything.
        </p>
      </section>

      <section>
        <h3>Sharing and safety</h3>
        <ul className="help-list">
          <li>Importing a show never overwrites, never plays, never arms output and never changes fixture addresses; group remapping and a capability report are offered.</li>
          <li>The lighting transport never starts, stops or seeks a DJ deck.</li>
          <li>Show Studio can map to Launchpad profiles and to MIDI Learn and keyboard actions.</li>
        </ul>
      </section>
    </article>
  );
}

/* ---------------------------------------------------------------- 6. DJ Integration */

export function LightingDjHelpArticle() {
  return (
    <article className="help-article">
      <Hero icon="◉" title="DJ Integration: lights that follow your mix">
        Connect the lighting to Auto DJ, the decks, hot cues, loops and AI Set Studio. Everything here is <b>off by default</b> and nothing in it arms output.
      </Hero>

      <section>
        <h3>Turn it on</h3>
        <ol className="help-steps">
          <li>
            Open <b>Lighting → DJ Integration</b> and enable the integration. A collapsible strip then appears in the DJ workspace so you can watch it.
          </li>
          <li>
            Choose which deck the lights <b>follow</b>: the master deck, the loudest deck, a pair, all playing decks, or per-group decks — weighted by what the audience hears.
          </li>
          <li>
            Choose an <b>Auto DJ lighting mode</b>: off, track preferences, track shows, intelligent, set show or hybrid.
          </li>
        </ol>
      </section>

      <section>
        <h3>Auto DJ transitions</h3>
        <p>
          The lights follow the real transition — queued, running, held, resumed, completed, cancelled or taken over — using 13 transition presets. Continuous parameters blend;
          wheel slots, gobos, effects and scenes switch once; moving heads are handed over rather than mixed. Brightness never drops below 35 %. <b>Lighting-only hold, resume,
          release and finish</b> never touch the audio transition.
        </p>
      </section>

      <section>
        <h3>Performance triggers</h3>
        <p>
          Hot cues, loops, rolls, beat jumps, effects, sampler, stems, sections, track changes and the crossfader can fire a look, dim, scene, Director style, reactive depth or
          effect intensity. Each trigger has quantised starts, a cooldown (minimum 250 ms) and fades (minimum 120 ms), with at most 12 accents at once. New triggers are created
          <b> disabled</b> — enable them one at a time.
        </p>
      </section>

      <section>
        <h3>Sets and transitions</h3>
        <ul className="help-list">
          <li>
            <b>AI Set Studio</b> can generate set lighting and Blend Group lighting. These are ordinary, editable track shows that follow the deck that actually plays each track.
          </li>
          <li>
            <b>Transition Lab</b> transitions can carry lighting lanes; Lab previews rehearse them in the lighting preview only.
          </li>
        </ul>
      </section>

      <section>
        <h3>Rehearsal, recording and timing</h3>
        <ul className="help-list">
          <li>
            <b>Rehearsal mode:</b> everything the integration does is heard in the preview only — ideal before a gig.
          </li>
          <li>
            <b>Combined recording:</b> records a DJ event timeline, a lighting take and the audience master (the headphone cue is excluded). Replay it in{" "}
            <Link to="lighting-creative">Performance Studio</Link>.
          </li>
          <li>
            <b>Latency calibration:</b> shows jitter, missed frames and scheduler delay; set a per-output delay and run the slow bar-locked test pulse. The delay can only advance
            content known ahead of time; live-detected events cannot be sent early.
          </li>
          <li>
            <b>Ownership list:</b> shows what currently drives the lights, in precedence order.
          </li>
        </ul>
      </section>
      <Safe />
    </article>
  );
}

/* ---------------------------------------------------------------- 7. Pixel / Performance Studio / Academy */

export function LightingCreativeHelpArticle() {
  return (
    <article className="help-article">
      <Hero icon="◈" title="Pixel Studio, Performance Studio and Academy">
        Three creative and practice tools. Like the Virtual Stage (<Link to="virtual-stage">its own guide</Link>), they are previs and training: none of them arms output.
      </Hero>

      <section>
        <h3>Pixel Studio — 8×8 art on the Launchpad</h3>
        <ol className="help-steps">
          <li>
            Press <b>Show on Launchpad</b> (drawing a pixel does it too). The pad lights now belong to Pixel Studio; <b>Give the pads back</b> restores the normal controls.
          </li>
          <li>Pick a colour, then draw with the <b>Pencil</b> (hold and drag to paint). <b>Eraser</b>, <b>Pick colour</b>, <b>Fill all</b>, flip, rotate, nudge, Undo and Redo are alongside.</li>
          <li>
            Name it and <b>Save artwork</b>, or start a <b>New animation</b>. Select an animation on the left to see its frames: add the drawing as a new frame, replace or delete the selected one, set the frame time and play it.
          </li>
          <li>
            <b>Music reactive:</b> an 8-band spectrum, VU, Beat or Energy display in the chosen colour, using the shared lighting analysis. Press the lit button again to stop. There is no strobe preset.
          </li>
        </ol>
        <p>Diagnostics and controller actions stay authoritative, and stopping an animation restores the normal pad feedback.</p>
      </section>

      <section>
        <h3>Performance Studio — review recordings</h3>
        <p>Open <b>Lighting → DJ Integration → Rehearsal &amp; Recording</b>.</p>
        <ol className="help-steps">
          <li>
            Record in <b>DJ Integration → Rehearsal &amp; Recording</b>. Each take appears in the <b>Performance library</b>.
          </li>
          <li>
            Select one to see its length, master WAV or event-only badge, a marker timeline, and counts of events, sync points and pauses.
          </li>
          <li>
            Press play on the audio — the <b>lighting preview</b> replays in step; or use <b>Play lighting preview</b> / <b>Pause</b> / <b>Stop</b>. Seeking maps audio time to the nearest recorded lighting beat.
          </li>
          <li>
            <b>Recording folder</b> opens where the audio files are saved.
          </li>
        </ol>
        <div className="help-callout note">Replay defaults to isolated preview and never arms physical output. Video export is not available yet.</div>
      </section>

      <section>
        <h3>Academy — learn by doing</h3>
        <p>
          A hardware-optional curriculum: DMX fundamentals, fixture capabilities, safety, performance, show design, Launchpad lighting, pixel art and challenges. Pick a lesson on
          the left (filter or search), read the task and its <b>completion criterion</b>, press <b>Open …</b> to go to the screen where you do it, then come back and press
          <b> Mark complete</b>. Nothing is checked automatically and progress is stored locally. The Academy never arms output, but the screens it opens are the real ones: if
          output is already armed, what you do there reaches your lights. It is practice, not professional certification.
        </p>
      </section>
    </article>
  );
}

/* ---------------------------------------------------------------- Laser Studio (LS1) */

export function LaserStudioHelpArticle() {
  return (
    <article className="help-article">
      <Hero icon="✦" title="Getting Started with Laser Studio">
        Plan, name and preview laser patterns on screen, and send them to a patched laser. <b>While Lighting output is armed, a patched laser can emit light.</b>
      </Hero>

      <div className="help-callout warn">
        <b>Laser safety.</b> Lasers can injure eyes and skin. While Lighting output is disarmed or blacked out, this software holds every patched laser at its documented dark values. While it is armed,
        laser channels are live and no verification record or authorisation is required. Software is <b>not</b> a substitute for independent physical protection: a physical interlock, an emergency stop that does not depend on this app, safe
        aiming (never at the audience) and the conditions of your own independent safety assessment. Never run a laser unattended.
      </div>

      <section>
        <h3>1 · Find it</h3>
        <p>
          Open <b>Lighting → Laser Studio</b>. Sections: Overview (hardware and readiness), Patterns, <b>Effects</b> (build and animate reusable looks), <b>Designer</b> (song-based show timeline) and Library (saved shows, previews, profiles and
          export/import). Perform plays effects live from the screen or a Launchpad. New to it? Start with the <Link to="laser-quick-start">Laser Studio quick start</Link>.
        </p>
      </section>

      <section>
        <h3>2 · Choose the fixture profile</h3>
        <p>
          Two <b>provisional</b> profiles are built in for the PES Motoreight M01: multicolour 9-channel (default) and mono 8-channel, transcribed from the manual. The colour variant is set to RGB as a
          provisional choice; the manual's wording is ambiguous in places and these are listed under "Unresolved manual ambiguities". Nothing is assumed about the number of optical heads.
        </p>
      </section>

      <section>
        <h3>3 · Browse and name patterns</h3>
        <p>
          The fixture has 25 built-in pattern slots, but the manual gives no names, shapes or DMX boundaries. They appear as "Pattern 01–25" with unknown geometry — nothing is drawn because nothing is known.
          Rename them, add tags and notes, and record observations from your own supervised checks. A separate catalogue of 14 <b>illustrative virtual patterns</b> shows how the preview works.
        </p>
      </section>

      <section>
        <h3>4 · Preview</h3>
        <p>
          Rotate, flip, move, resize and colour a virtual pattern. Controls the profile does not support are disabled with the reason. <b>Preview on Virtual Stage</b> shows a virtual beam on a stage laser
          fixture (use the existing Virtual Stage tab to add one). Previews are labelled illustrative or approximate — they are not a promise of what a fixture will draw.
        </p>
      </section>

      <section>
        <h3>5 · Connectivity and diagnostics</h3>
        <p>
          The Overview shows each universe, each patched laser, the stage it has reached (interface → fixture → profile → output open) and <b>why</b> the gate is closed. It separates what was
          <b> requested</b>, whether the <b>output gate</b> is open and what is <b>physically confirmed</b> (always "unknown" — the app cannot see the fixture). Connecting a DMX interface does not by itself turn a laser on; arming Lighting output opens the gate. You can export redacted diagnostics for support.
        </p>
      </section>

      <section>
        <h3>6 · Verification records</h3>
        <p>
          A verification record keeps the fixture's classification, label text, your independent assessment's reference, restrictions and scope, and confirmation of the physical interlock and emergency stop.
          Capabilities start as documented or provisional; only evidence recorded here can raise one to verified. The record is for your own assurance: it neither enables nor blocks output in this release.
        </p>
      </section>

      <section>
        <h3>7 · What else can drive a laser</h3>
        <p>
          Besides Laser Studio, a patched laser can be driven by the DMX Desk faders (Full On skips lasers), by sound-to-light and its channel links if you switch on <b>Allow lasers</b>, and by incoming Art-Net if
          enabled. The Performance controls and Launchpad lighting pads never drive lasers. Blackout, disarm and quitting darken lasers. See
          <Link to="lighting-fixtures-io"> Fixtures, outputs and the DMX desk</Link>.
        </p>
      </section>
    </article>
  );
}
