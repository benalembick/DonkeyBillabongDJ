/**
 * Laser Studio help (LS1C, LS2, LS3A): quick start, hardware readiness, effects, musical timing and rehearsal, the Show Designer,
 * compatibility and troubleshooting. Facts follow docs/LASER_STUDIO_*.md. Everything described here is virtual only: no article
 * claims that a physical laser has been tested, and none describes a way to switch a laser on.
 */
import type { ReactNode } from "react";
import { openHelp } from "./helpNav";

function Hero({ icon, title, children }: { icon: string; title: string; children: ReactNode }) {
  return (
    <header className="help-hero">
      <div className="help-hero-art" aria-hidden>{icon}</div>
      <div><h2>{title}</h2><p>{children}</p></div>
    </header>
  );
}
function Link({ to, children }: { to: string; children: ReactNode }) {
  return <button className="help-link" onClick={() => openHelp(to)}>{children}</button>;
}
const Virtual = () => (
  <div className="help-callout warn">
    <b>Live output.</b> Effects and shows preview on screen and on the Virtual Stage, and can be sent to the patched PES lasers (Overview → Laser test, or “Send to physical lasers”). Arm Lighting output first. The app
    does not replace a physical interlock or emergency stop; those are your responsibility. Pattern and colour values are an even-split estimate until verified on your fixture.
  </div>
);

export function LaserQuickStartHelpArticle() {
  return (
    <article className="help-article">
      <Hero icon="✦" title="Laser Studio quick start">From a blank screen to a small song show in ten minutes — all virtual.</Hero>
      <Virtual />
      <section>
        <h3>1 · Make an effect</h3>
        <p>Lighting → Laser Studio → <b>Effects</b>. Pick a built-in preset (for example <i>Slow Spin</i>), press <b>Edit a copy</b>, and change the name, colour or timing in the inspector on the right. Presets are read-only so you can always get back to the original.</p>
      </section>
      <section>
        <h3>2 · Animate it</h3>
        <p>Add an <b>animation layer</b> (for example Rotation with a Sine generator). Use the animation editor at the bottom to see the curve. Choose the <b>Keyframes</b> generator to place your own keys: double-click the curve to add one, drag to move it. See <Link to="laser-effects">Building effects</Link>.</p>
      </section>
      <section>
        <h3>3 · Hear it</h3>
        <p>Press <b>Simulated clock</b> for a tempo-only clock, or load a library track in the Designer. Rehearsal plays on its own speakers-only channel and never touches a DJ deck. See <Link to="laser-timing-music">Musical timing and rehearsal</Link>.</p>
      </section>
      <section>
        <h3>4 · Build a show</h3>
        <p>Open <b>Designer</b>, choose <b>New from template…</b>, then drag effects onto lanes. Press <b>Play</b> to watch it. Everything saves automatically. See <Link to="laser-designer">The Show Designer</Link>.</p>
      </section>
      <section>
        <h3>5 · Check compatibility</h3>
        <p>The coloured chip shows what the show assumes about the fixture. Click it for the five-part report. See <Link to="laser-compat">Compatibility and troubleshooting</Link>.</p>
      </section>
    </article>
  );
}

export function LaserHardwareHelpArticle() {
  return (
    <article className="help-article">
      <Hero icon="⌁" title="Laser hardware: connectivity, readiness and verification">What "connected" does and does not mean.</Hero>
      <Virtual />
      <section>
        <h3>Separate questions, never merged</h3>
        <p>The hardware panel keeps these apart: <b>interface</b> (is a DMX path configured), <b>fixture</b> (patched, address valid, no overlap), <b>capability verification</b> (what your evidence supports), <b>assessment and operational prerequisites</b>, <b>operator authorisation</b>, <b>requested output</b>, <b>transmitted output</b> and <b>physical state</b> (always "unknown" — the app cannot see the fixture). A green interface does not show that emission is safe, and while Lighting output is armed the app does not require verification or authorisation before a patched laser emits.</p>
      </section>
      <section>
        <h3>Readiness checklist</h3>
        <p><b>Hardware &amp; records</b> shows four tracks: <b>Software</b>, <b>Interface</b>, <b>Fixture</b> and <b>Operation</b>, each with its blockers. The checklist is a guide for a supervised bring-up: it never turns anything on and it never claims a physical check happened unless you recorded it.</p>
      </section>
      <section>
        <h3>Verification records</h3>
        <p>Record the fixture's serial and firmware, the number of heads (leave blank if unknown), which colours are independently controllable, your safety assessment reference and conditions, and the acceptance status. A pattern or capability only becomes <i>verified</i> when you save it with mapping evidence and a date — it is never promoted silently. Import never counts as verification.</p>
      </section>
      <section>
        <h3>Diagnostics</h3>
        <p><b>Export redacted diagnostics</b> gives a support report with no personal data. <b>Inputs / Outputs…</b> and <b>Fixtures…</b> jump to the existing Lighting screens — there is only one DMX engine.</p>
      </section>
    </article>
  );
}

export function LaserEffectsHelpArticle() {
  return (
    <article className="help-article">
      <Hero icon="◎" title="Building effects: layers, keyframes and curves">A reusable laser look made of a pattern, static values and animation layers.</Hero>
      <Virtual />
      <section>
        <h3>What an effect holds</h3>
        <p>A base <b>pattern</b> (an illustrative virtual one, or a fixture slot) plus values for colour, rotation, horizontal and vertical flip, position, size, zoom, pattern animation and blackout. "Pattern animation" is an illustrative draw-on; it is not a fixture capability. Parameters the fixture profile does not support are flagged in the inspector.</p>
      </section>
      <section>
        <h3>Layers</h3>
        <p>Each layer animates one parameter with a generator: constant, linear, ramp, sine, triangle, square, sawtooth, pulse, steps or keyframes. Layers combine in order: <b>replace</b>, <b>add</b>, <b>multiply</b>, <b>max</b> or <b>min</b>. Discrete parameters (pattern, colour, flips, blackout) always replace and <b>never blend or interpolate</b> — a colour does not fade through other colours.</p>
      </section>
      <section>
        <h3>Keyframes and curves</h3>
        <p>Keys hold a position inside the layer (0–1), a value and an interpolation: hold, linear, ease in, ease out, ease in/out or smooth. Double-click the curve to add, drag to move, Shift-click to select several, then copy, paste, duplicate or delete. Edit a key's exact numbers with the fields above the curve. Snap aligns keys to beat fractions.</p>
      </section>
      <section>
        <h3>Presets, library and thumbnails</h3>
        <p>28 built-in presets across Geometric, Rhythmic, Movement, Colour and Performance. Your effects can be searched, tagged, favourited, duplicated, exported and imported. Thumbnails animate on hover by default; change it with the <b>Thumbnails</b> selector (static / on hover / visible). Hidden or off-screen thumbnails never animate.</p>
      </section>
    </article>
  );
}

export function LaserTimingHelpArticle() {
  return (
    <article className="help-article">
      <Hero icon="♪" title="Musical timing and rehearsal">Beats, bars and phrases — and an honest note about what is supported.</Hero>
      <section>
        <h3>Timing modes</h3>
        <p>An effect's length can be in <b>seconds</b>, <b>beats</b>, <b>bars</b> (four beats) or <b>phrases</b> (eight bars). Musical timing assumes a <b>constant tempo and 4/4</b>. Variable tempo, live deck transport and scratching are not supported in this release.</p>
      </section>
      <section>
        <h3>Where the tempo comes from</h3>
        <p>In order: the library's beat grid for the track, then Track Tracer's saved grid (read-only), then your manual BPM. A manual BPM is labelled <b>not beat-exact</b> because it cannot know where the beats fall.</p>
      </section>
      <section>
        <h3>Rehearsal</h3>
        <p>Rehearsal plays a track on the <b>speakers-only reference channel</b> — the same isolated output Track Tracer uses. It does not use, load, sync or change a DJ deck. <b>Simulated clock</b> gives a tempo-only clock when you have no audio. Turn on <b>Follow rehearsal music</b> in the Effect Builder to drive the preview from that clock.</p>
      </section>
      <section>
        <h3>Virtual Stage</h3>
        <p><b>Preview on Virtual Stage</b> drives a stage laser's colour, aim, zoom and brightness from the effect or show. It shows a virtual beam only — the pattern shape is drawn in the on-screen preview, not on the stage. Add a laser fixture on the Virtual Stage tab first; <b>Clear stage preview</b> restores it.</p>
      </section>
    </article>
  );
}

export function LaserDesignerHelpArticle() {
  return (
    <article className="help-article">
      <Hero icon="▤" title="The Show Designer">A song-based timeline of laser effects, blackouts and markers.</Hero>
      <Virtual />
      <section>
        <h3>Layout</h3>
        <p>Toolbar and rehearsal bar on top; a browser on the left (Effects, Patterns, Templates); the timeline in the middle with a waveform, time and bar rulers, a marker row, lanes and a blackout row; and an inspector on the right. Hide the browser or inspector for more room.</p>
      </section>
      <section>
        <h3>Editing</h3>
        <p>Drag an effect onto a lane, or press <b>+</b> to add it at the playhead. Drag a clip to move it (also between lanes); drag its right edge to resize. Snap to beat, bar or time. Shortcuts: <b>Space</b> play/pause, <b>Delete</b> remove, <b>Ctrl+C / V / D</b> copy, paste, duplicate, <b>Ctrl+Z / Y</b> undo and redo, <b>Ctrl+A</b> select all. A drag or resize is one undo step.</p>
      </section>
      <section>
        <h3>Overlaps and blackouts</h3>
        <p>On one lane the latest-starting clip wins and the others are shown as covered. Lanes with the same target are exclusive — the later lane wins; effects are never merged. A blackout region darkens everything inside it. These are creative controls, not safety devices.</p>
      </section>
      <section>
        <h3>Songs</h3>
        <p>Load a track for rehearsal, then <b>Associate rehearsal track</b>. The show remembers the audio by its <b>content</b>, never its title. If you load a different recording you get a warning; if the track is gone the show still opens and says so. A same-titled track is <b>not</b> assumed to be the same audio.</p>
      </section>
      <section>
        <h3>Saving and reuse</h3>
        <p>Shows save automatically. A clip keeps its own <b>snapshot</b> of the effect, so editing the library effect does not change a finished show; use <b>Update from library</b> on purpose. The Library section lists shows with search, favourites and problem flags, and supports duplicate, rename, export and import. Exports keep only the track's file name.</p>
      </section>
    </article>
  );
}

export function LaserCompatHelpArticle() {
  return (
    <article className="help-article">
      <Hero icon="✓" title="Compatibility and troubleshooting">What the compatibility chip means — and what it never means.</Hero>
      <Virtual />
      <section>
        <h3>The chip</h3>
        <p><b>Virtual only</b>: uses features that exist only in the preview. <b>Provisional</b>: relies on documented but unverified fixture behaviour. <b>Verified</b>: every parameter has recorded evidence. <b>Incompatible</b>: uses something the profile does not support. Compatibility describes <i>capability knowledge</i> only — it is not a safety approval, an authorisation or physical acceptance.</p>
      </section>
      <section>
        <h3>The five-part show report</h3>
        <p><b>Creative</b> (what the show uses), <b>References</b> (missing effects or tracks, stale profile), <b>Timing</b> (tempo source and assumptions), <b>Overlaps</b> and <b>Operation</b> (outstanding hardware-readiness blockers). They are reported separately so one good answer cannot hide another.</p>
      </section>
      <section>
        <h3>Troubleshooting</h3>
        <ul>
          <li><b>"The Virtual Stage has no laser fixture"</b> — patch a laser under Fixtures & Patch, then add it to the stage on the Virtual Stage tab.</li>
          <li><b>No shape on a fixture pattern</b> — the geometry is unknown. Choose an approximate virtual stand-in in Patterns, or record an observation.</li>
          <li><b>"not beat-exact"</b> — the tempo is a manual BPM. Analyse the track in the library or Track Tracer for a real grid.</li>
          <li><b>Clipboard unavailable</b> — exports appear in a text box you can select and copy by hand.</li>
          <li><b>A clip is red</b> — its library effect was deleted. The clip still plays its own snapshot.</li>
        </ul>
        <p>Back to <Link to="laser-getting-started">Getting Started with Laser Studio</Link>.</p>
      </section>
    </article>
  );
}
