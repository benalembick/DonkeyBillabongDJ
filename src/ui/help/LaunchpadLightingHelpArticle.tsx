/**
 * Help article 2: "Lighting with your Launchpad" (Phases L1 + L2) — quick start, the Lighting Performance layout,
 * blackout / output arming / preview, the other lighting profiles, effects / parameters / moving heads, and safety. Facts follow
 * docs/user-guides/launchpad-lighting-guide.md.
 */
import { useApp } from "../context";
import { LaunchpadDiagram, fill } from "./LaunchpadDiagram";
import { BUILT_IN_COLOURS, BUILT_IN_PALETTES } from "../../lighting/performance/colours";
import { PROFILE_IDS } from "../../controllers/launchpad/profiles";
import { scaleHex } from "../../controllers/launchpad/palette";

const dim = (hex: string, k = 0.3) => scaleHex(hex, k);
const col = (id: string) => BUILT_IN_COLOURS.find((c) => c.id === id)!.hex;
const pal = (id: string) => BUILT_IN_PALETTES.find((p) => p.id === id)!.colours[0];

function PerformancePicture() {
  const row1 = ["red", "orange", "yellow", "green", "cyan", "blue", "purple", "white"].map(col);
  const row2 = ["warm", "cool", "pastel", "neon", "sunset", "ocean", "fire"].map(pal);
  const groupCols = ["#ff5050", "#ffa030", "#ffe040", null, null, null, null, "#ffffff"];
  const pads = fill(64, (i) => {
    const r = Math.floor(i / 8);
    const c = i % 8;
    switch (r) {
      case 0:
        return c === 5 ? row1[c] : dim(row1[c], 0.4);
      case 1:
        return c < 7 ? dim(row2[c], 0.4) : null;
      case 2:
        return groupCols[c] ? (c === 0 ? groupCols[c] : dim(groupCols[c]!, 0.2)) : null;
      case 3:
        return dim(["#ffffff", "#ffa000", "#ffa000", "#ff50c0", "#ff50c0", "#30e060", "#ffa000", "#ffa000"][c], c === 1 ? 1 : 0.2);
      case 4:
        return c === 0 ? "#ffa000" : c < 6 ? dim("#ffa000", 0.15) : dim("#60a0ff", 0.3);
      case 5:
        return dim("#ffd060", 0.15 + c * 0.1);
      case 6:
        return c < 3 ? dim(["#ff0000", "#0040ff", "#ffb000"][c], c === 1 ? 1 : 0.3) : "#121212";
      default:
        return [dim("#ff8020", 0.2), dim("#ffffff", 0.25), dim("#ffffff", 0.25), dim("#00e0ff", 0.2), dim("#ffffff", 0.15), dim("#80c0ff", 0.15), dim("#ffffff", 0.15), dim("#ff1000", 0.4)][c];
    }
  });
  const labels = fill(64, (i) => {
    const r = Math.floor(i / 8);
    const c = i % 8;
    if (r === 3) return ["STAT", "PULSE", "CHASE", "FADE", "RAINB", "SWEEP", "BNCE", "SPRK"][c];
    if (r === 4) return ["NOW", "BEAT", "BAR", "2BAR", "4BAR", "8BAR", "SPD−", "SPD+"][c];
    if (r === 5) return ["0", "15", "30", "45", "60", "75", "90", "100"][c];
    if (r === 7) return ["MAN", "AUTO", "REST", "PREV", "OUT", "FRZ", "FADE", "BLACK"][c];
    if (r === 2) return c === 7 ? "ALL" : c < 3 ? ["FRNT", "BACK", "BARS"][c] : null;
    return null;
  });
  return (
    <LaunchpadDiagram
      title="Lighting Performance"
      pads={pads}
      padLabels={labels}
      sideColours={[dim("#ffffff", 0.25), dim("#ffffff", 0.2), dim("#ffffff", 0.2), dim("#ffffff", 0.2), dim("#ffffff", 0.2), dim("#ffffff", 0.2), dim("#ffffff", 0.25), dim("#ff1000", 0.4)]}
      sideLabels={["REST", "GRP▶", "ALL", "CLR", "M−", "M+", "AUTO", "BLK"]}
      rowLabels={["Colours", "Palettes", "Groups · All", "Effects", "Timing · speed", "Level 0–100 %", "Scenes 1–8", "Manual … Blackout"]}
      caption="Blue is the colour last applied; group FRONT is selected; a PULSE effect is running; launch timing is NOW; scene 2 is active. Empty group and scene pads stay dark."
    />
  );
}

function GesturePicture() {
  return (
    <LaunchpadDiagram
      title="Blackout and output gestures"
      width={420}
      pads={fill(64, (i) => (i === 63 ? "#ff1000" : i === 60 ? "#00ff30" : i === 59 ? "#00e0ff" : null))}
      padLabels={fill(64, (i) => (i === 63 ? "BLACK" : i === 60 ? "OUT" : i === 59 ? "PREV" : null))}
      topColours={[null, null, null, null, null, null, null, "#ffffff"]}
      highlight={["pad:7:7", "pad:7:4", "top:7"]}
      markers={[{ at: "pad:7:7", n: 1 }, { at: "pad:7:4", n: 2 }, { at: "pad:7:3", n: 3 }]}
      sideColours={[null, null, null, null, null, null, null, "#ff1000"]}
      caption="① BLACKOUT: press = on instantly; Mixer + press = release. ② OUTPUT: Mixer + press = ARM (start sending DMX); a plain press = disarm. ③ PREVIEW: try looks without touching the fixtures; Mixer + PREVIEW = go live."
    />
  );
}

export function LaunchpadLightingHelpArticle() {
  const { launchpad } = useApp();
  const show = (id: string) => {
    launchpad.selectProfile(id, "ui");
    window.dispatchEvent(new CustomEvent("dbdj:open-tool", { detail: "Launchpad" }));
  };
  return (
    <article className="help-article">
      <header className="help-hero">
        <div className="help-hero-art" aria-hidden>
          ✺
        </div>
        <div>
          <h2>Lighting with your Launchpad</h2>
          <p>
            Play your <b>DJ Lighting</b> rig from the Launchpad MK2 — colours, palettes, groups, levels, scenes and the existing sound-to-light effects — while the DDJ-SB keeps
            playing the music. It drives the same lighting engine as the Lighting screen, so both always agree.
          </p>
        </div>
      </header>

      <section>
        <h3>Quick start</h3>
        <ol className="help-steps">
          <li>
            Patch your fixtures in <b>Lighting → Fixtures & Patch</b> and choose an output in <b>Inputs / Outputs</b> (as before).
          </li>
          <li>
            In <b>Lighting → Live Performance</b>, make a few <b>groups</b> (e.g. Front PARs, Bars) — they become the group pads.
          </li>
          <li>
            On the Launchpad: <b>Session</b>, then <b>▼ ▼</b> to selector page 3, first row = <b>Lighting Performance</b>. (Or "Use Lighting Performance" in the Lighting
            screen's Launchpad strip.)
          </li>
          <li>
            Try it safely first: press <b>PREVIEW</b> (row 8, pad 4). Changes show on screen only.
          </li>
          <li>
            When you're ready for the real lights: hold <b>Mixer</b> and press <b>OUTPUT</b> (row 8, pad 5) to <b>arm</b> the output. New setups start disarmed — nothing is sent
            until you do this.
          </li>
          <li>Pick a group (row 3), press a colour (row 1), set a level (row 6). Hold Mixer and press an empty scene pad (row 7) to save the look.</li>
        </ol>
        <button className="primary" onClick={() => show(PROFILE_IDS.lightingPerformance)}>
          Show Lighting Performance
        </button>
      </section>

      <section>
        <h3>The Lighting Performance layout</h3>
        <PerformancePicture />
        <ul className="help-list">
          <li>
            <b>Groups select, they don't light.</b> Choosing a group never changes the lights — the next colour or level does. Mixer + group pad adds a group; ALL selects everything.
          </li>
          <li>
            <b>Colours</b> go through the same conversion as sound-to-light: an RGBW fixture's white channel lights for whites. Fixtures with only a colour wheel can't take colours yet.
          </li>
          <li>
            <b>Palettes</b> spread colours over the selected fixtures in patch order (universe, then address), repeating.
          </li>
          <li>
            <b>Row 4</b> launches effects on the selection in time with the master deck: STATIC, PULSE, CHASE, colour FADE, RAINBOW, SWEEP (calibrated moving heads only), BOUNCE and SPARKLE.
            Press = on / off; Mixer + pad = only while held. Sound-to-light and the rest are on the Lighting Effects profile. (A row-4 pad you re-mapped yourself keeps your mapping.)
          </li>
          <li>
            <b>Timing</b> (row 5): colours, palettes and scenes can wait for the next beat or bar of the master deck — the pad flashes amber; press again to cancel.
          </li>
          <li>
            <b>AUTO</b> gives the selected fixtures back to the desk / sound-to-light (Mixer + AUTO: everything). <b>RESTORE</b> brings back the look before the last scene.
          </li>
        </ul>
      </section>

      <section>
        <h3>Blackout, output and preview</h3>
        <GesturePicture />
        <div className="help-callout warn">
          <b>⚠ Good to know</b> BLACKOUT stays on through profile changes and if the Launchpad is unplugged — release it deliberately with Mixer + BLACKOUT. It never stops the
          music or touches the mixer. Side button 8 is BLACKOUT on every lighting profile.
        </div>
      </section>

      <section>
        <h3>The other lighting profiles</h3>
        <table className="help-table">
          <tbody>
            <tr>
              <td>Lighting Colours</td>
              <td>32 colours, 16 palettes, groups, fade time and whites; your saved colours on the side buttons.</td>
            </tr>
            <tr>
              <td>Lighting Dimmer</td>
              <td>Eight faders: groups 1–7 and the grand master (▼ for groups 8–14 and single fixtures). Amber = the group's fixtures are at different levels.</td>
            </tr>
            <tr>
              <td>Lighting Scenes</td>
              <td>64 scene pads per page. Press = launch; Mixer + empty pad = capture; Mixer + saved pad = preview.</td>
            </tr>
            <tr>
              <td>Lighting Diagnostics</td>
              <td>One pad per fixture, coloured by its status. Mixer + pad identifies it with a low steady light (output must be armed).</td>
            </tr>
          </tbody>
        </table>
        <div className="help-try">
          <button onClick={() => show(PROFILE_IDS.lightingColours)}>Show Colours</button>
          <button onClick={() => show(PROFILE_IDS.lightingDimmer)}>Show Dimmer</button>
          <button onClick={() => show(PROFILE_IDS.lightingScenes)}>Show Scenes</button>
          <button onClick={() => show(PROFILE_IDS.lightingDiagnostics)}>Show Diagnostics</button>
        </div>
      </section>

      <section>
        <h3>Effects, parameters and moving heads</h3>
        <p>
          Six more profiles go further. Everything works on the current selection, follows the master deck's tempo and launch timing, and is also on screen in{" "}
          <b>Lighting → Live Performance</b> (Effects, Moving heads and Fixture parameters tabs).
        </p>
        <table className="help-table">
          <tbody>
            <tr>
              <td>Lighting Effects</td>
              <td>
                Press an effect pad to latch it on or off; <b>Mixer + pad</b> runs it only while held. Rows 4–6 set the speed, intensity and spread of the <i>focused</i> effect (the last one started). Bottom row: FX STOP
                (Mixer: stop all), focus ◀ ▶, reverse, half / double speed. No effect strobes.
              </td>
            </tr>
            <tr>
              <td>Lighting FX Mixer</td>
              <td>Eight faders for the focused effect: speed, intensity, spread, phase, minimum, maximum, fade-in and fade-out (▼ for movement settings). With nothing running they set the defaults for the next effect.</td>
            </tr>
            <tr>
              <td>Lighting Mixer</td>
              <td>A fader per parameter for the selected fixtures — brightness, red, green, blue, white, amber, UV, colour temperature (▼ zoom, focus, iris, frost and more). A dark column means no selected fixture has it.</td>
            </tr>
            <tr>
              <td>Fixture Parameters</td>
              <td>Colour-wheel slots, gobos and prism options straight from each fixture's own definition. They switch on the launch timing and never sweep through other slots; strobe and service ranges are never offered.</td>
            </tr>
            <tr>
              <td>Moving Head Position</td>
              <td>An 8 × 8 pan / tilt pad inside each head's calibrated area, plus CENTRE, PARK and HOLD. Mixer + pad moves a quarter of the way.</td>
            </tr>
            <tr>
              <td>Moving Head Patterns</td>
              <td>Circle, figure 8, sweeps, fan, mirror, follow and more, with size, speed and spread rows and eight position presets (Mixer + empty pad stores).</td>
            </tr>
          </tbody>
        </table>
        <ul className="help-list">
          <li>
            <b>Moving heads never move until you calibrate them</b> (Lighting → Live Performance → Moving heads: the pan / tilt range, a speed limit and any restricted areas), and never while the output is disarmed or in preview.
          </li>
          <li>A colour or level you set by hand takes over from an effect on those fixtures; a newer effect replaces an older one where they drive the same thing. Holding an effect ends when you let go, unplug the Launchpad or change profile.</li>
          <li>Effect and position presets can be exported and imported — importing never switches anything on.</li>
        </ul>
        <div className="help-try">
          <button onClick={() => show(PROFILE_IDS.lightingEffects)}>Show Effects</button>
          <button onClick={() => show(PROFILE_IDS.lightingFxMixer)}>Show FX Mixer</button>
          <button onClick={() => show(PROFILE_IDS.lightingMixer)}>Show Mixer</button>
          <button onClick={() => show(PROFILE_IDS.fixtureParameters)}>Show Fixture Parameters</button>
          <button onClick={() => show(PROFILE_IDS.movingHeadPosition)}>Show MH Position</button>
          <button onClick={() => show(PROFILE_IDS.movingHeadPatterns)}>Show MH Patterns</button>
        </div>
      </section>

      <section>
        <h3>Music-reactive lighting and the Lighting Director</h3>
        <p>
          The lights can follow the music: its frequency bands, the separated stems, the beat and phrase, the song's sections and its energy. Everything below is also on screen in{" "}
          <b>Lighting → Live Performance</b> (Music reactive, Reactive mappings and Director tabs). <b>Nothing reacts or automates when the app starts</b>: mappings are off and the Director is in Manual until you switch them on, and none of
          it ever arms the output.
        </p>
        <ul className="help-list">
          <li>
            <b>What it listens to:</b> the master output by default (what the audience hears). It can also listen to one deck, the dominant deck, the Sampler / Production bus, the Looper or the microphone. Headphone cue audio is never
            used. A deck that's faded out or crossfaded away counts as silent.
          </li>
          <li>
            <b>How sure it is:</b> every reading shows where it came from. A phrase is <i>marked</i> if you set a phrase anchor, otherwise <i>estimated</i>. A section is <i>confirmed</i> by you, <i>analysed</i>, or unknown. A drop
            worked out from the live audio is recognised after it happens, never predicted. Detection follows rules and can be wrong; it isn't guaranteed.
          </li>
          <li>
            <b>Reactive mappings</b> connect a sound to a light parameter, for example bass → brightness on the front PARs. Several can run at once (the higher priority wins; they never add up). The reactive master scales them all, and
            the grand master stays the final limit. <i>Preview only</i> lets you test one safely.
          </li>
          <li>
            <b>Stems</b> come from the app's existing stem separation and drive lights only while audible: a muted stem stays dark. Until stems are ready, a stem mapping uses its fallback and shows FALLBACK.
          </li>
          <li>
            <b>The Lighting Director</b> uses transparent rules, not a trained AI model. It picks from your own palettes, effects and scenes, and shows why. <b>Manual</b> does nothing. <b>Suggest</b> proposes a look for you to ACCEPT.{" "}
            <b>Assisted</b> changes only what you allow. <b>Automatic</b> runs within its permissions; movement is off unless you allow it, and only works on calibrated heads. There are 14 styles; duplicate one to make your own.
          </li>
          <li>
            <b>You stay in charge:</b> a colour, level or effect you set by hand becomes an <b>override</b> (OVR on the rig preview), which the Director and the mappings leave alone until you press OVERRIDE to release it. HOLD freezes
            the Director's look and RELEASE hands everything back.
          </li>
          <li>
            <b>When the music stops</b>, the lights keep running at the last tempo by default. You can choose hold, an ambient scene, a low level, free-run, fading the mappings out, or blackout (blackout only if you pick it).
          </li>
        </ul>
        <table className="help-table">
          <tbody>
            <tr>
              <td>Spectrum Reactive</td>
              <td>Eight frequency bands → a parameter on the selection (press = choose, Mixer + press = add). Rows for groups, parameter, sensitivity, response, palettes and audio source; bottom row REACT, ADD, HOLD, MANUAL, PREVIEW, FREEZE, RESTORE, BLACKOUT.</td>
            </tr>
            <tr>
              <td>Stem Reactive</td>
              <td>Drums, bass, vocals and instruments → groups 1–7 or All (Mixer + pad = only while held). Dim = stems not prepared, amber flashing = preparing, red = muted. PREP prepares stems for the master deck.</td>
            </tr>
            <tr>
              <td>Musical Structure</td>
              <td>Pick a section (pulsing = now), give it a scene, effect preset or palette, and choose when it changes (now, beat, bar, phrase). CONFIRM corrects the section at the playhead and is saved with the track.</td>
            </tr>
            <tr>
              <td>Intelligent Lighting</td>
              <td>Styles 1–16, energy target (calm … hot), palette, effect family, ACCEPT / REJECT / NEXT, movement, permissions, and the four Director modes.</td>
            </tr>
            <tr>
              <td>Reactive Mixer</td>
              <td>Faders for the focused mapping: sensitivity, intensity, attack, release, smoothing, threshold and more (▼ for ranges and priority). Mixer + pad = a small step.</td>
            </tr>
            <tr>
              <td>Reactive Performance</td>
              <td>The favourite controls on one page: source and stems, effects, colours, groups, sections, energy, scenes and the Director modes.</td>
            </tr>
          </tbody>
        </table>
        <div className="help-try">
          <button onClick={() => show(PROFILE_IDS.spectrumReactive)}>Show Spectrum Reactive</button>
          <button onClick={() => show(PROFILE_IDS.stemReactive)}>Show Stem Reactive</button>
          <button onClick={() => show(PROFILE_IDS.musicalStructure)}>Show Musical Structure</button>
          <button onClick={() => show(PROFILE_IDS.intelligentLighting)}>Show Intelligent Lighting</button>
          <button onClick={() => show(PROFILE_IDS.reactiveMixer)}>Show Reactive Mixer</button>
          <button onClick={() => show(PROFILE_IDS.reactivePerformance)}>Show Reactive Performance</button>
        </div>
      </section>

      <section>
        <h3>Show Studio — patterns, shows, clips and recording</h3>
        <p>
          <b>Lighting → Show Studio</b> builds and runs lighting shows. Its transport is the lighting show's own: it never starts, stops or seeks a DJ deck, and nothing in the Show Studio arms the output.
        </p>
        <ul className="help-list">
          <li>
            <b>Templates</b> (Library → Templates) are generic: their tracks have roles such as "Front wash" and no fixtures, so they drive nothing until you press <b>Remap</b> and pick your groups. They're gentle: 80 % intensity, no
            strobe and no laser. Remap tells you what your fixtures can't do (for example movement on PARs).
          </li>
          <li>
            <b>Sequencer</b>: step patterns with up to 8 lanes and 64 steps, launched live on the beat or bar. <b>Arrangement</b>: a timeline of clips and automation lanes, with markers and sections. <b>Clip Launcher</b>: a grid of clips
            per track, launched on their own timing (amber = queued, green = playing). <b>Recorder</b>: records what you do as lighting actions — never DMX values, arming, blackout or safety changes.
          </li>
          <li>
            <b>Rehearse first</b>: preview a clip, a pattern or a section, or rehearse clip launching in the preview — the fixtures keep the live look. Press <b>GO LIVE</b> when you're ready; nothing goes live by itself.
          </li>
          <li>
            <b>Export / Import</b> share shows as versioned files. Import shows what's inside first, lets you map groups and replace missing scenes, and never overwrites anything, plays a show, arms the output or changes fixture
            addresses.
          </li>
        </ul>
        <table className="help-table">
          <tbody>
            <tr>
              <td>Lighting Step Sequencer</td>
              <td>8 lanes × 8 steps of the focused pattern, with pages; a second bank for patterns, edit modes, direction, length and resolution.</td>
            </tr>
            <tr>
              <td>Lighting Pattern Performance</td>
              <td>Launch, layer or hold patterns and chains; launch timing and live intensity.</td>
            </tr>
            <tr>
              <td>Lighting Automation</td>
              <td>Keyframe values across eight time positions of the focused lane; pages, lanes, add, remove and clear.</td>
            </tr>
            <tr>
              <td>Lighting Clip Launcher</td>
              <td>The clip grid: press a clip to launch, again to stop; side buttons launch rows; banks for rows and tracks.</td>
            </tr>
            <tr>
              <td>Lighting Live Recorder</td>
              <td>ARM, REC, OVERDUB, REPLACE (press twice), AUTOMATION, STOP, RECENT, MARKER, SAVE, DISCARD (press twice), UNDO / REDO and quantise.</td>
            </tr>
            <tr>
              <td>Lighting Show Performance</td>
              <td>Shows 1–16, play / pause / stop / restart, sections (queued to the bar), loop, intensity and preview.</td>
            </tr>
          </tbody>
        </table>
        <p>Side button 8 is BLACKOUT on all six; only Mixer + side 8 releases it.</p>
        <div className="help-try">
          <button onClick={() => show(PROFILE_IDS.stepSequencer)}>Show Step Sequencer</button>
          <button onClick={() => show(PROFILE_IDS.patternPerformance)}>Show Pattern Performance</button>
          <button onClick={() => show(PROFILE_IDS.automation)}>Show Automation</button>
          <button onClick={() => show(PROFILE_IDS.clipLauncher)}>Show Clip Launcher</button>
          <button onClick={() => show(PROFILE_IDS.liveRecorder)}>Show Live Recorder</button>
          <button onClick={() => show(PROFILE_IDS.showPerformance)}>Show Show Performance</button>
        </div>
      </section>

      <section>
        <h3>DJ + lighting together</h3>
        <p>
          <b>Lighting → DJ Integration</b> connects the lighting to the decks, Auto DJ, Transition Lab and AI Set Studio. It is off until you switch it on, it never arms the output, and switching it off never stops the music.
        </p>
        <ul className="help-list">
          <li>
            <b>Auto DJ lighting</b> follows the real transition. Colours blend, scenes and gobos switch once, and moving heads are handed over. The lighting-only HOLD, RELEASE and FINISH controls never pause or cancel the audio.
          </li>
          <li>
            <b>Triggers</b> let hot cues, loops, rolls, stem changes and sections launch a look or scene. Each one has a cooldown and a gentle fade, so hammering a pad can't strobe. Triggers start disabled.
          </li>
          <li>
            <b>Rehearsal</b> sends all of this to the lighting preview only. <b>Combined recording</b> saves your DJ moves and lighting on one timeline and replays the lighting in the preview. The mix audio itself isn't recorded.
          </li>
          <li>
            <b>Latency calibration</b> sets how far ahead the lighting runs for things that are known in advance (followed shows, Auto DJ transitions, quantised triggers). Use the test pulse with a camera or light sensor to measure
            it; the app doesn't guess it for you.
          </li>
        </ul>
        <table className="help-table">
          <tbody>
            <tr>
              <td>DJ + Lighting Performance</td>
              <td>Hot cues, loops and effects for two decks (bank 2 = C / D), with lighting colours, effects, scenes and Director controls underneath.</td>
            </tr>
            <tr>
              <td>Auto DJ + Lighting</td>
              <td>Auto DJ HOLD / RESUME / MIX NOW (Mixer + HOLD stops Auto DJ), transition status and settings, lighting modes, presets, styles and section looks.</td>
            </tr>
            <tr>
              <td>Stems + Lighting</td>
              <td>Stem mute, solo, source and swaps, with stem-reactive lighting, effects, groups and scenes.</td>
            </tr>
            <tr>
              <td>Transition + Lighting</td>
              <td>Auto DJ transitions and their lighting: presets plus lighting-only hold, resume, release and finish.</td>
            </tr>
            <tr>
              <td>Set Lighting Performance</td>
              <td>Set shows, now / next track lighting readiness (green ready · amber partial · red missing), sections, looks and show intensity.</td>
            </tr>
            <tr>
              <td>Hybrid Creative Performance</td>
              <td>Four quadrants: DJ, Sampler, Live Looper (mute only; the rest is dark) and lighting.</td>
            </tr>
          </tbody>
        </table>
        <p>Side button 8 is lighting BLACKOUT on all six. It never stops the decks, and only Mixer + side 8 releases it.</p>
        <div className="help-try">
          <button onClick={() => show(PROFILE_IDS.djLighting)}>Show DJ + Lighting</button>
          <button onClick={() => show(PROFILE_IDS.autoDjLighting)}>Show Auto DJ + Lighting</button>
          <button onClick={() => show(PROFILE_IDS.stemsLighting)}>Show Stems + Lighting</button>
          <button onClick={() => show(PROFILE_IDS.transitionLighting)}>Show Transition + Lighting</button>
          <button onClick={() => show(PROFILE_IDS.setLighting)}>Show Set Lighting</button>
          <button onClick={() => show(PROFILE_IDS.hybridCreative)}>Show Hybrid Creative</button>
        </div>
      </section>

      <section>
        <h3>Sound-to-light and MANUAL</h3>
        <p>
          Fixtures under sound-to-light belong to it: colour and level pads skip them (pads show <span style={{ color: "#b58cff" }}>violet</span>). Press <b>MANUAL</b> to take
          them over; press it again to hand them back.
        </p>
      </section>

      <section>
        <h3>Safety</h3>
        <ul className="help-list">
          <li>
            <b>Lighting → Live Performance → Output &amp; Safety</b>: maximum output (nothing can exceed it), UV limit, disable rapid flashing (no strobe; effects slowed; no light channel swings from off to full in under a quarter of a second; and no more than about 2½ flashes a second, including alternating colours and many fixtures changing together), arm at start. Disable rapid flashing is on for new setups; a setup saved before this change keeps its own choice and shows a one-time notice at the top of the Lighting screen. It's a rate limit, not a certified photosensitivity safeguard, so keep it on whenever there's an audience.
          </li>
          <li>Strobe is never on a factory pad. Moving heads only move once calibrated and armed. The Launchpad never drives lasers and never sends reset commands.</li>
          <li>This is entertainment lighting control — not an emergency or safety lighting system.</li>
        </ul>
      </section>
    </article>
  );
}
