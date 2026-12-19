/**
 * Help article 1: "Using your Launchpad" — a friendly, illustrated how-to for the Launchpad MK2 integration
 * (Phases 1–2C). Facts follow docs/user-guides/launchpad-performance-guide.md; profile names, colours and the
 * selector order come from the real factory profiles, so the pictures stay right if they change.
 */
import { useState, type ReactNode } from "react";
import { useApp } from "../context";
import { openProfileHelp } from "./helpNav";
import { useLaunchpad } from "../launchpad/hooks";
import { VirtualLaunchpad } from "../launchpad/VirtualLaunchpad";
import { LaunchpadDiagram, fill, type Key } from "./LaunchpadDiagram";
import { DEFAULT_COLOURS } from "../../controllers/launchpad/registry";
import { EFFECT_COLOURS } from "../../controllers/launchpad/performanceActions";
import { scaleHex } from "../../controllers/launchpad/palette";
import { CATEGORY_LABELS, PROFILE_IDS, SAMPLER_ROWS, factoryProfileList, profileCategory } from "../../controllers/launchpad/profiles";

const [A, B, C, D] = DEFAULT_COLOURS.decks;
const CUE = DEFAULT_COLOURS.hotcues;
const STEM = DEFAULT_COLOURS.stems;
const dim = (hex: string, k = 0.22) => scaleHex(hex, k);
const GREEN = "#00ff30";
const AMBER = "#ffa000";
const RED = "#ff1000";
const WHITE = "#ffffff";
const VIOLET = "#8a3cff";
const NAV = "#3a3a3a";

/** Opens Tools → Launchpad with a profile showing on the Virtual Launchpad (and the hardware). */
function useTry() {
  const { launchpad } = useApp();
  const [note, setNote] = useState<string | null>(null);
  const go = (profileId?: string) => {
    if (profileId && !launchpad.selectProfile(profileId, "ui")) {
      setNote("The profile is locked — unlock it in Settings → MIDI & Controllers — Launchpad.");
      return;
    }
    setNote(null);
    window.dispatchEvent(new CustomEvent("dbdj:open-tool", { detail: "Launchpad" }));
  };
  return { go, note };
}

function TryButton({ profile, children }: { profile?: string; children: ReactNode }) {
  const { go, note } = useTry();
  return (
    <span className="help-try">
      <button className="primary" onClick={() => go(profile)}>
        {children}
      </button>
      {note && <span className="hint warn">{note}</span>}
    </span>
  );
}

function Steps({ children }: { children: ReactNode }) {
  return <ol className="help-steps">{children}</ol>;
}

function Tip({ children, kind = "tip" }: { children: ReactNode; kind?: "tip" | "warn" | "note" }) {
  return (
    <div className={`help-callout ${kind}`}>
      <b>{kind === "tip" ? "💡 Tip" : kind === "warn" ? "⚠ Good to know" : "ℹ Note"}</b> {children}
    </div>
  );
}

function Swatch({ colour, children, pulse }: { colour: string; children: ReactNode; pulse?: "flash" | "pulse" }) {
  return (
    <li>
      <span className={`help-swatch${pulse ? ` ${pulse}` : ""}`} style={{ background: colour }} />
      {children}
    </li>
  );
}

// ───────────── pictures ─────────────

function AnatomyPicture() {
  const markers: { at: Key; n: number }[] = [
    { at: "top:0", n: 1 },
    { at: "top:2", n: 2 },
    { at: "top:4", n: 3 },
    { at: "top:5", n: 4 },
    { at: "top:7", n: 5 },
    { at: "pad:3:3", n: 6 },
    { at: "side:3", n: 7 },
  ];
  return (
    <LaunchpadDiagram
      title="The Launchpad MK2: top row, 64 pads and 8 side buttons"
      topColours={[NAV, NAV, NAV, NAV, "#c8c8c8", dim(A, 0.6), dim("#ffb020", 0.6), "#5a5a5a"]}
      pads={fill(64, (i) => dim([A, B, C, D][Math.floor(i / 16)], 0.18))}
      sideColours={fill(8, () => "#2c2c2c")}
      markers={markers}
      caption="The top row is the same in every profile. What the pads and side buttons do depends on the profile you choose."
    />
  );
}

function SelectorPicture({ page }: { page: 0 | 1 }) {
  const profiles = factoryProfileList();
  const shown = profiles.slice(page * 8, page * 8 + 8);
  const pads = fill(64, (i) => {
    const p = shown[Math.floor(i / 8)];
    if (!p) return null;
    return i % 8 === 0 ? p.colour : dim(p.colour, 0.35);
  });
  return (
    <LaunchpadDiagram
      title={`Profile selector, page ${page + 1}`}
      width={420}
      pads={pads}
      topColours={[page === 1 ? WHITE : null, page === 0 ? WHITE : null, null, null, WHITE, null, null, null]}
      highlight={page === 0 ? ["top:4", "top:1"] : ["top:0"]}
      rowLabels={fill(8, (r) => (shown[r] ? `${shown[r].name}` : null))}
      caption={page === 0 ? "Page 1: DJ, Sampler and Stems profiles. ▼ shows page 2." : "Page 2: the Mixer profiles and the two Diagnostics profiles. ▼ again: page 3, the Lighting profiles (see Lighting with your Launchpad)."}
    />
  );
}

function DjPerformancePicture() {
  const fx = [EFFECT_COLOURS.echo, EFFECT_COLOURS.reverb, EFFECT_COLOURS.filter, EFFECT_COLOURS.roll, EFFECT_COLOURS.gate, EFFECT_COLOURS.flanger, EFFECT_COLOURS.bitcrusher, WHITE];
  const pads = fill(64, (i) => {
    const r = Math.floor(i / 8);
    const c = i % 8;
    switch (r) {
      case 0:
        return c < 3 ? CUE[c] : dim(A);
      case 1:
        return c < 2 ? CUE[c] : dim(B);
      case 2:
        return c === 5 ? GREEN : dim(A);
      case 3:
        return dim(B);
      case 4:
        return dim(A, 0.3);
      case 5:
        return dim(B, 0.3);
      default:
        return dim(fx[c], c === 7 ? 0.5 : 0.3);
    }
  });
  const labels = fill(64, (i) => {
    const r = Math.floor(i / 8);
    const c = i % 8;
    if (r <= 1) return String.fromCharCode(65 + c);
    if (r <= 3) return ["⅛", "¼", "½", "1", "2", "4", "8", "16"][c];
    if (r <= 5) return ["−16", "−8", "−4", "−1", "+1", "+4", "+8", "+16"][c];
    return ["ECHO", "REV", "FILT", "ROLL", "GATE", "FLNG", "CRSH", "OFF"][c];
  });
  return (
    <LaunchpadDiagram
      title="DJ Performance, bank 1 (decks A and B)"
      pads={pads}
      padLabels={labels}
      topColours={[null, NAV, NAV, NAV, NAV, dim(A, 0.8), null, NAV]}
      sideColours={[GREEN, AMBER, dim(A, 0.5), dim(RED, 0.4), dim(B, 0.5), dim(AMBER, 0.4), dim(B, 0.5), dim(RED, 0.4)]}
      sideLabels={["▶", "CUE", "SYN", "EXIT", "▶", "CUE", "SYN", "EXIT"]}
      rowLabels={["A hot cues", "B hot cues", "A loops (beats)", "B loops (beats)", "A beat jump", "B beat jump", "A effects (hold)", "B effects (hold)"]}
      caption="Lit hot cues are set (cue colours); the green loop pad is the active 4-beat loop. Side buttons: deck A play, cue, sync, loop exit (1–4), deck B (5–8)."
    />
  );
}

function SamplerPicture() {
  const pads = fill(64, (i) => {
    const row = SAMPLER_ROWS[Math.floor(i / 8)];
    const loaded = [0, 1, 2, 3, 8, 9, 16, 17, 18, 24, 32, 33, 40, 48].includes(i);
    if (i === 9) return GREEN;
    return loaded ? dim(row.colour, 0.6) : "#1c1c1c";
  });
  return (
    <LaunchpadDiagram
      title="Sampler Performance: all 64 Sampler slots"
      pads={pads}
      sideColours={[null, null, null, null, null, null, null, dim(RED, 0.5)]}
      sideLabels={["", "", "", "", "", "", "", "STOP"]}
      rowLabels={SAMPLER_ROWS.map((r) => r.name)}
      caption="Loaded slots glow in their row colour; a playing slot is green. The row names are only suggestions — any sound can go in any slot."
    />
  );
}

function StemSwapPicture() {
  // Columns: vocals, drums, bass, instruments. Rows: from deck 1 / from deck 2 / both / neither.
  const now = [0, 0, 1, 0]; // vocals A, drums A, bass B, instruments A
  const pads = fill(64, (i) => {
    const r = Math.floor(i / 8);
    const c = i % 8;
    if (r < 4 && c < 4) return now[c] === r ? STEM[c] : dim(STEM[c], 0.16);
    if (r < 4 && c >= 4) return r < 2 ? dim("#ff50a0", 0.4) : dim(WHITE, 0.2);
    return null;
  });
  const labels = fill(64, (i) => {
    const r = Math.floor(i / 8);
    const c = i % 8;
    if (r < 4 && c < 4) return ["VOC", "DRM", "BAS", "INS"][c];
    if (r === 0 && c >= 4) return ["VOX⇄", "DRM⇄", "BAS⇄", "ACAP"][c - 4];
    return null;
  });
  return (
    <LaunchpadDiagram
      title="Stem Swap Performance: which deck plays each stem"
      width={480}
      pads={pads}
      padLabels={labels}
      flashing={["pad:1:0"]}
      rowLabels={["from deck A", "from deck B", "from both", "from neither", "(rows 5–8: decks C/D)", null, null, null]}
      caption="Lit = what you hear now. The dashed amber pad (vocals from deck B) is queued: it flashes until the next bar, then A's vocals go out and B's come in together."
    />
  );
}

function ChannelMixerPicture() {
  const cols = [A, B, C, D, "#ff9020", "#30e0c0", "#ff50c0", WHITE];
  const level = [5, 7, 7, 3, 6, 7, -1, 5]; // pad the value sits on (−1 = unavailable)
  const pads = fill(64, (i) => {
    const r = Math.floor(i / 8);
    const c = i % 8;
    const pad = 7 - r;
    if (level[c] < 0) return null;
    if (pad === 0) return level[c] === 0 ? RED : dim(RED, 0.18);
    if (pad > level[c]) return null;
    return pad === level[c] ? cols[c] : dim(cols[c], 0.35);
  });
  const labels = fill(64, (i) => (i < 8 ? ["A", "B", "C", "D", "SMPL", "LOOP", "VOX", "MST"][i] : null));
  return (
    <LaunchpadDiagram
      title="Channel Mixer: eight volume faders"
      pads={pads}
      padLabels={labels}
      hatched={fill(8, (r) => `pad:${r}:6`) as Key[]}
      sideColours={[dim(RED, 0.4), dim(RED, 0.4), dim(RED, 0.4), RED, dim(RED, 0.4), dim(RED, 0.4), null, null]}
      sideLabels={["M", "M", "M", "M", "■", "M", "", ""]}
      rowLabels={["0 dB (full)", "−3 dB", "−6 dB", "−10 dB", "−15 dB", "−21 dB", "−30 dB", "silent"]}
      caption="Deck A sits at −6 dB, deck D is muted (side 4 lit). Vocal (striped) has no microphone open, so it's dark. Top = full volume — never louder than the on-screen fader at 100%."
    />
  );
}

function EqPicture() {
  const pads = fill(64, (i) => {
    const r = Math.floor(i / 8);
    const c = i % 8;
    if (c < 4) {
      const pad = 7 - r;
      if (c === 1) return pad === 0 ? B : pad <= 2 ? dim(B, 0.35) : pad === 3 || pad === 4 ? dim(WHITE, 0.12) : null; // deck B cut
      if (c === 2) return pad === 6 ? C : pad === 5 ? dim(C, 0.35) : pad === 3 || pad === 4 ? dim(WHITE, 0.12) : null; // deck C boosted
      return pad === 3 || pad === 4 ? WHITE : null; // flat
    }
    if (r === 0) return c === 5 ? RED : dim(RED, 0.25);
    if (r === 1 || r === 2) return dim(WHITE, 0.15);
    if (r === 7) return dim("#ffd000", 0.2);
    return null;
  });
  return (
    <LaunchpadDiagram
      title="EQ Mixer, Low page"
      width={480}
      pads={pads}
      sideColours={[NAV, NAV, WHITE, null, null, null, null, null]}
      sideLabels={["HI", "MID", "LOW", "", "", "", "", ""]}
      rowLabels={["+6 dB · kill", "+4 dB · reset band", "+2 dB · reset all", "flat", "flat", "−6 dB", "−12 dB", "full cut · CUE"]}
      caption="Columns 1–4 are decks A–D. White middle pads = exactly flat (A and D). Deck B's lows are cut, deck C's boosted. Columns 5–8: kill (B's low kill is on), reset, reset all, CUE."
    />
  );
}

function MeterPicture() {
  const lit = [5, 6, 3, 0, 4, 2, -1, 8];
  const peak = [6, 6, 4, -1, 5, 3, -1, 7];
  const colourOf = (seg: number) => (seg >= 7 ? "#ff0000" : seg >= 5 ? AMBER : GREEN);
  const pads = fill(64, (i) => {
    const seg = 7 - Math.floor(i / 8);
    const c = i % 8;
    if (lit[c] < 0) return null;
    if (seg === 7) return lit[c] >= 8 ? "#ff0000" : null;
    if (seg < lit[c]) return dim(colourOf(seg), 0.55);
    if (seg === peak[c]) return colourOf(seg);
    return seg === 0 ? dim(GREEN, 0.08) : null;
  });
  return (
    <LaunchpadDiagram
      title="Audio Meter Bridge"
      width={480}
      pads={pads}
      padLabels={fill(64, (i) => (i < 8 ? ["A", "B", "C", "D", "SMPL", "LOOP", "VOX", "MST"][i] : null))}
      sideColours={[null, null, null, null, null, null, null, dim(WHITE, 0.25)]}
      sideLabels={["", "", "", "", "", "", "", "PK↺"]}
      rowLabels={["0 dBFS — clip", "−3", "−6", "−12", "−21", "−30", "−39", "−48 dBFS"]}
      caption="Green, amber from −6 dBFS, red only when the sound really hits full scale (the master here). The bright pad above each bar is the recent peak. Pressing a meter only clears its peak."
    />
  );
}

// ───────────── the article ─────────────

const SECTIONS = [
  ["what", "What you can do"],
  ["connect", "1 · Connect it"],
  ["know", "2 · Know your Launchpad"],
  ["profiles", "3 · Change profiles"],
  ["pages", "4 · Pages (banks)"],
  ["modifier", "5 · The Mixer button"],
  ["tour", "Profile tour"],
  ["guides", "Guide for each profile"],
  ["examples", "Try these examples"],
  ["colours", "What the colours mean"],
  ["custom", "Make it yours"],
  ["virtual", "No Launchpad? Use the virtual one"],
  ["trouble", "If something doesn't work"],
] as const;

export function LaunchpadHelpArticle() {
  const snap = useLaunchpad();
  const device = snap.devices.find((d) => d.active) ?? snap.devices[0] ?? null;
  const jump = (id: string) => document.getElementById(`help-lp-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  const groups = new Map<string, { id: string; name: string; colour: string }[]>();
  for (const p of factoryProfileList()) {
    const cat = CATEGORY_LABELS[profileCategory(p)];
    groups.set(cat, [...(groups.get(cat) ?? []), { id: p.id, name: p.name, colour: p.colour }]);
  }
  return (
    <article className="help-article">
      <header className="help-hero">
        <div className="help-hero-art" aria-hidden>
          ▦
        </div>
        <div>
          <h2>Using your Launchpad</h2>
          <p>
            Your Novation <b>Launchpad MK2</b> is a grid of 64 coloured pads that plays hot cues, loops, samples, stems and a full
            mixer — next to your DDJ-SB or on its own. This guide shows you how it's laid out, how to switch between its
            <b> profiles</b> (layouts), and walks you through real examples.
          </p>
          <p className="help-status">
            {device ? (
              <>
                <span className={`lpad-chip ${device.connected ? "ok" : "danger"}`}>{device.connected ? "LAUNCHPAD CONNECTED" : "DISCONNECTED"}</span> Current profile: <b>{snap.profile.name}</b>
              </>
            ) : (
              <>
                <span className="lpad-chip warn">NO LAUNCHPAD CONNECTED</span> You can still follow along with the Virtual Launchpad.
              </>
            )}
          </p>
        </div>
      </header>

      <nav className="help-toc" aria-label="In this article">
        {SECTIONS.map(([id, label]) => (
          <button key={id} onClick={() => jump(id)}>
            {label}
          </button>
        ))}
      </nav>

      <section id="help-lp-what">
        <h3>What you can do</h3>
        <div className="help-cards">
          <div className="help-card">
            <b>🎧 DJ</b>
            <span>Hot cues, loops, beat jumps, beat rolls, SLIP and effects for two or four decks.</span>
          </div>
          <div className="help-card">
            <b>🥁 Sampler</b>
            <span>All 64 Sampler slots on one grid — finger-drum, trigger loops and effects.</span>
          </div>
          <div className="help-card">
            <b>🎚 Stems</b>
            <span>Mute, solo and swap vocals, drums, bass and instruments between decks on the beat.</span>
          </div>
          <div className="help-card">
            <b>🎛 Mixer</b>
            <span>Volume, EQ, filter, pan and FX faders, plus live level meters — lit on the pads.</span>
          </div>
        </div>
        <p>
          Everything the Launchpad does, the screen and the DDJ-SB see too — set a hot cue on the Launchpad and it lights on the
          DDJ-SB; move a DDJ-SB fader and the Launchpad's fader follows. Unplugging the Launchpad never stops the music.
        </p>
      </section>

      <section id="help-lp-connect">
        <h3>1 · Connect it</h3>
        <Steps>
          <li>Plug the Launchpad MK2 into a USB port. No driver and no restart needed.</li>
          <li>
            Wait a second: the app asks the Launchpad who it is, then the pads light up. <b>Settings → MIDI &amp; Controllers — Launchpad</b> shows{" "}
            <span className="lpad-chip ok">CONNECTED · ACTIVE</span> and the firmware version.
          </li>
          <li>
            You start on <b>DJ Performance</b>. To start on a different profile every time, pick it under <i>Default profile</i> in the same Settings page.
          </li>
        </Steps>
        <Tip kind="note">Only the Launchpad <b>MK2</b> is supported. Other Launchpad models are detected but stay dark (they speak a different MIDI language).</Tip>
      </section>

      <section id="help-lp-know">
        <h3>2 · Know your Launchpad</h3>
        <div className="help-split">
          <AnatomyPicture />
          <ol className="help-legend">
            <li>
              <b>▲ ▼ — pages.</b> Many profiles have more than one page (bank). ▼ next page, ▲ previous.
            </li>
            <li>
              <b>◀ ▶ — profiles.</b> Step to the previous or next profile.
            </li>
            <li>
              <b>Session — profile selector.</b> Shows every profile as a row of pads; press a row to switch.
            </li>
            <li>
              <b>User 1 / User 2 — shortcuts.</b> User 1 jumps to DJ Performance, User 2 to Sampler Performance.
            </li>
            <li>
              <b>Mixer — the modifier.</b> <b>Hold</b> it and press a pad for a second action (e.g. delete a hot cue). <b>Tap</b> it to open the profile selector.
            </li>
            <li>
              <b>The 64 pads</b> do the profile's main job: hot cues, samples, stems, faders, meters…
            </li>
            <li>
              <b>Side buttons</b> (right edge) are extra controls for the profile: play/cue/sync, mute, page buttons…
            </li>
          </ol>
        </div>
      </section>

      <section id="help-lp-profiles">
        <h3>3 · Change profiles</h3>
        <p>
          A <b>profile</b> is a complete layout for the grid. There are {factoryProfileList().length} built in, grouped like this:
        </p>
        <div className="help-profile-groups">
          {[...groups].map(([cat, list]) => (
            <div key={cat}>
              <b>{cat}</b>
              {list.map((p) => (
                <span key={p.id} className="help-profile-chip" style={{ borderColor: p.colour }}>
                  <i style={{ background: p.colour }} />
                  {p.name}
                </span>
              ))}
            </div>
          ))}
        </div>

        <h4>Way 1 — the profile selector (best for jumping anywhere)</h4>
        <Steps>
          <li>
            Press <b>Session</b> (or tap <b>Mixer</b>). The grid turns into a menu: <b>each row is one profile</b>, in its own colour. The profile you're on pulses.
          </li>
          <li>
            Press any pad in a row to switch to that profile. The selector closes by itself.
          </li>
          <li>
            Profiles that aren't on this page? Press <b>▼</b> for page 2 (the Mixer profiles) and again for page 3 (Lighting), <b>▲</b> to come back. Press <b>Session</b> again to close without changing.
          </li>
        </Steps>
        <div className="help-pair">
          <SelectorPicture page={0} />
          <SelectorPicture page={1} />
        </div>

        <h4>Way 2 — step with ◀ ▶</h4>
        <p>
          <b>▶</b> goes to the next profile, <b>◀</b> to the previous one, in the order shown above (Hardware Diagnostics is skipped — it's a test mode, see <i>If something doesn't work</i>).
        </p>

        <h4>Way 3 — the shortcuts</h4>
        <p>
          <b>User 1</b> = DJ Performance and <b>User 2</b> = Sampler Performance, from any profile. Handy as "home" buttons.
        </p>

        <h4>Way 4 — on screen</h4>
        <p>
          <b>Tools (top-right) → Launchpad → Profiles</b> lists every profile with a <i>Select</i> button and a description. The current profile's name is also
          shown above the Virtual Launchpad.
        </p>
        <TryButton>Open Tools → Launchpad</TryButton>
        <Tip>
          Playing a gig and don't want to switch by accident? Tick <b>Lock the current profile</b> in Settings → MIDI &amp; Controllers — Launchpad. Pages (▲ ▼) still work.
        </Tip>
        <Tip kind="note">Switching profiles never changes the sound: queued actions, mutes and fader levels stay exactly as they are.</Tip>
      </section>

      <section id="help-lp-pages">
        <h3>4 · Pages (banks)</h3>
        <p>Some profiles have more than one page. Press <b>▼</b> for the next page and <b>▲</b> to go back — the screen shows "Bank 1/2" above the Virtual Launchpad. For example:</p>
        <ul className="help-list">
          <li>
            <b>DJ Performance</b>: page 1 = decks A and B, page 2 = decks C and D (needs <b>4 DECK</b> mode — otherwise those pads stay dark).
          </li>
          <li>
            <b>Channel Mixer</b>: page 1 = the eight channels, page 2 = your Live Looper's eight loop tracks.
          </li>
          <li>
            <b>EQ Mixer</b> and <b>Filter &amp; Pan</b> also have page buttons on the side (High / Mid / Low, Filter / Pan) so you can jump straight to one.
          </li>
        </ul>
      </section>

      <section id="help-lp-modifier">
        <h3>5 · The Mixer button (hold for more)</h3>
        <p>Hold <b>Mixer</b> (top-right round button) and press a pad to get its second action. A few you'll use a lot:</p>
        <table className="help-table">
          <tbody>
            <tr>
              <td>Hot cue pad</td>
              <td>Mixer + pad deletes the cue</td>
            </tr>
            <tr>
              <td>Effect pad</td>
              <td>Mixer + pad latches the effect on (press again to switch off)</td>
            </tr>
            <tr>
              <td>Sampler slot</td>
              <td>Mixer + pad stops that slot</td>
            </tr>
            <tr>
              <td>Stem pad, not separated yet</td>
              <td>Mixer + pad starts separating that deck's stems</td>
            </tr>
            <tr>
              <td>Mixer fader pad</td>
              <td>Mixer + pad makes a small step (1 dB) instead of a jump</td>
            </tr>
            <tr>
              <td>Channel Mixer side button</td>
              <td>Mixer + side switches the headphone CUE instead of mute</td>
            </tr>
          </tbody>
        </table>
        <Tip>A quick <b>tap</b> of Mixer (without pressing anything else) opens the profile selector instead.</Tip>
      </section>

      <section id="help-lp-guides">
        <h3>Guide for each profile</h3>
        <p>
          Every profile has its own page with a pad map and step-by-step instructions. Pick one:{" "}
          <select value="" onChange={(e) => e.target.value && openProfileHelp(e.target.value)} aria-label="Open a profile guide">
            <option value="">Choose a profile…</option>
            {[...groups].map(([cat, list]) => (
              <optgroup key={cat} label={cat}>
                {list.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>{" "}
          <button onClick={() => openProfileHelp(snap.profile.id)}>Guide for {snap.profile.name}</button>
        </p>
      </section>

      <section id="help-lp-tour">
        <h3>Profile tour</h3>

        <h4>DJ Performance</h4>
        <DjPerformancePicture />
        <ul className="help-list">
          <li>
            <b>Hot cues:</b> an empty pad sets a cue where the track is now; a lit pad jumps to it. On a paused deck, hold to preview and let go to return.
          </li>
          <li>
            <b>Loops:</b> press a length to loop that many beats; the active one lights green; press it again to leave the loop.
          </li>
          <li>
            <b>Beat jumps:</b> move the track forward or back by whole beats, staying on the beat.
          </li>
          <li>
            <b>Effects:</b> hold a pad for the effect; the last pad (white) switches every effect on that deck off.
          </li>
        </ul>
        <TryButton profile={PROFILE_IDS.dj}>Show DJ Performance</TryButton>
        <p className="hint">
          Also in the DJ group: <b>Four Deck Performance</b> (hot cues and loops for all four decks at once) and <b>Beat Roll Performance</b> (hold a pad to stutter
          the beat while the track carries on underneath, plus SLIP).
        </p>

        <h4>Sampler Performance</h4>
        <SamplerPicture />
        <p>
          Load sounds in <b>Production Studio → Sampler</b>, then play them here. Each slot keeps its own settings (one-shot, hold, toggle, loop). Hold Mixer + pad to stop a
          slot; side button 8 stops everything.
        </p>
        <TryButton profile={PROFILE_IDS.sampler}>Show Sampler Performance</TryButton>

        <h4>Stems (vocals, drums, bass, instruments)</h4>
        <StemSwapPicture />
        <p>
          Stems need to be separated first (Settings → STEMS). Until then the stem pads are near-black — hold Mixer and press one to start. Changes can wait for the next
          beat or bar: a waiting pad <b>flashes amber</b>; press it again to cancel.
        </p>
        <ul className="help-list">
          <li>
            <b>Stems Performance</b> — mute, solo, hold-to-hear-only-this and restore each stem on all four decks.
          </li>
          <li>
            <b>Stem Swap Performance</b> — choose which deck plays each stem (pictured), plus ready-made blends like Vocal Swap, Acapella and Double Drop.
          </li>
          <li>
            <b>Stem Mixer</b> — eight stem volume faders. <b>Stem FX Performance</b> — echo, reverb or delay on just one stem.
          </li>
        </ul>
        <TryButton profile={PROFILE_IDS.stemSwap}>Show Stem Swap Performance</TryButton>

        <h4>Mixer profiles</h4>
        <p>
          A column of eight pads works like a <b>fader</b>: press a pad to set the level there. The brightest pad is where the control is now. For volume, the top
          pad is full and the bottom is silent. For pan, EQ and filter, the <b>two middle pads are exactly the centre</b> (white when you're right on it).
        </p>
        <ChannelMixerPicture />
        <TryButton profile={PROFILE_IDS.channelMixer}>Show Channel Mixer</TryButton>
        <EqPicture />
        <TryButton profile={PROFILE_IDS.eqMixer}>Show EQ Mixer</TryButton>
        <ul className="help-list">
          <li>
            <b>Filter &amp; Pan</b> — the filter (up = high-pass, down = low-pass) and left/right pan for decks A–D. Each deck strip on screen also has a small PAN slider above CUE.
          </li>
          <li>
            <b>FX Mixer</b> — levels and settings of the two FX units, which decks feed them, and which effect is in each slot.
          </li>
          <li>
            <b>Performance Mixer</b> — the most-used buttons for all four decks at once: kills, play, sync, CUE, mute, filter, pan, volume, echo.
          </li>
        </ul>
        <MeterPicture />
        <TryButton profile={PROFILE_IDS.meterBridge}>Show Audio Meter Bridge</TryButton>
        <Tip kind="warn">
          While <b>Auto DJ</b> is mixing, the crossfader, the EQ it's shaping and the FX unit it's using show <span style={{ color: "#b58cff" }}>violet</span> and won't respond —
          so you never fight it. Hold Mixer to take an EQ band back. Everything else keeps working.
        </Tip>
      </section>

      <section id="help-lp-examples">
        <h3>Try these examples</h3>
        <div className="help-recipes">
          <div className="help-recipe">
            <h4>🎯 Set a hot cue and jump back to it</h4>
            <Steps>
              <li>Load a track on deck A and press <b>User 1</b> (DJ Performance).</li>
              <li>Play the track. At a good moment, press the first pad of the <b>top row</b> — it lights up: that's hot cue A.</li>
              <li>Press it again any time to jump back to that moment.</li>
              <li>Don't want it any more? Hold <b>Mixer</b> and press it.</li>
            </Steps>
          </div>
          <div className="help-recipe">
            <h4>🔁 Loop four beats, then carry on</h4>
            <Steps>
              <li>In DJ Performance, press the <b>6th pad of row 3</b> (labelled 4) while deck A plays.</li>
              <li>It turns green and the 4 beats repeat. Try ½ or 1 for a quick stutter.</li>
              <li>Press the green pad again to leave the loop.</li>
            </Steps>
          </div>
          <div className="help-recipe">
            <h4>🎤 Swap the vocals on the next bar</h4>
            <Steps>
              <li>Load two tracks on A and B, separate their stems, press SYNC on both and play them.</li>
              <li>Open the selector (<b>Session</b>) and pick <b>Stem Swap Performance</b>.</li>
              <li>
                Press the <b>vocals pad in row 2</b> ("from deck B"). It flashes amber…
              </li>
              <li>…and on the next bar A's vocals go out and B's come in, at the same instant.</li>
            </Steps>
          </div>
          <div className="help-recipe">
            <h4>🎚 Fade a deck down — gently</h4>
            <Steps>
              <li>Switch to <b>Channel Mixer</b> (Session → page 2 with ▼ → first row).</li>
              <li>Column 1 is deck A. Press its <b>third pad from the top</b>: deck A drops to −6 dB.</li>
              <li>Hold <b>Mixer</b> and tap the top pad a few times: it rises 1 dB per tap.</li>
              <li>Press <b>side button 1</b> to mute deck A; press it again to bring it back.</li>
            </Steps>
          </div>
          <div className="help-recipe">
            <h4>🔊 Take the bass out of deck B</h4>
            <Steps>
              <li>Open <b>EQ Mixer</b> and press <b>side button 3</b> (Low page).</li>
              <li>Press the <b>bottom pad of column 2</b>: deck B's bass is fully cut.</li>
              <li>To bring it back exactly, press either <b>middle pad</b> of the column — they're white when flat.</li>
            </Steps>
          </div>
          <div className="help-recipe">
            <h4>📈 Keep an eye on your levels</h4>
            <Steps>
              <li>Open <b>Audio Meter Bridge</b> (selector page 2, the row just above Hardware Diagnostics).</li>
              <li>Each column is a channel; the right-most is the Master.</li>
              <li>Mostly green with a little amber is healthy. A red top pad on Master means it reached full scale — turn something down.</li>
            </Steps>
          </div>
        </div>
      </section>

      <section id="help-lp-colours">
        <h3>What the colours mean</h3>
        <ul className="help-colours">
          <Swatch colour={A}>Deck colour (A blue, B orange, C green, D purple) — a control for that deck; dim = available</Swatch>
          <Swatch colour={CUE[0]}>Hot cue colour — a cue is set (the same colour as on screen)</Swatch>
          <Swatch colour={GREEN}>Green — playing / active (active loop, playing sample, held roll)</Swatch>
          <Swatch colour={AMBER} pulse="flash">Amber, flashing — waiting for the beat or bar; press again to cancel</Swatch>
          <Swatch colour={STEM[0]} pulse="pulse">Stem colour, pulsing — stems are being separated</Swatch>
          <Swatch colour={WHITE}>White — soloed stem, or a mixer control exactly at its centre</Swatch>
          <Swatch colour={dim(RED, 0.5)}>Dim red — muted, or the "silence" pad at the bottom of a fader</Swatch>
          <Swatch colour={VIOLET}>Violet — Auto DJ is controlling this right now</Swatch>
          <Swatch colour="#1c1d22">Off / dark — nothing assigned, or not available right now (no track, deck hidden in 2 DECK mode)</Swatch>
        </ul>
        <p className="hint">On the Virtual Launchpad, unavailable pads have diagonal stripes. Hover any pad to see what it does — and why it isn't available.</p>
      </section>

      <section id="help-lp-custom">
        <h3>Make it yours</h3>
        <Steps>
          <li>
            Open <b>Tools → Launchpad</b> and click <b>Edit</b> above the Virtual Launchpad.
          </li>
          <li>Click any pad or button. The <b>Mapping</b> panel shows what it does: the action, the deck or slot, the Mixer (modifier) action and a long-press action.</li>
          <li>
            Change it and press <b>Apply</b>. <b>Default</b> puts that pad back to how it came; <b>Copy / Paste</b> move an assignment.
          </li>
          <li>
            In <b>Profiles</b>: <b>Duplicate</b> a profile to make your own, rename it, <b>Export</b> it to a file to share or back up, and <b>Import</b> one. Edited built-in
            profiles show <i>Factory (edited)</i>; <b>Restore defaults</b> brings the original back.
          </li>
        </Steps>
        <Tip>Settings → MIDI &amp; Controllers — Launchpad also has brightness, which button is the modifier, long-press time, beat-synced flashing and the meter refresh rate.</Tip>
      </section>

      <section id="help-lp-virtual">
        <h3>No Launchpad? Use the virtual one</h3>
        <p>
          The on-screen Virtual Launchpad works exactly like the real one, with the same profiles — click and hold pads with the mouse. It's live right here; try pressing{" "}
          <b>Session</b>:
        </p>
        <div className="help-virtual">
          <VirtualLaunchpad mode="play" compact />
        </div>
      </section>

      <section id="help-lp-trouble">
        <h3>If something doesn't work</h3>
        <table className="help-table">
          <tbody>
            <tr>
              <td>"No Launchpad MK2 detected"</td>
              <td>Try another USB port or cable. Close other music apps that might be holding the Launchpad.</td>
            </tr>
            <tr>
              <td>"Identity not confirmed — idle"</td>
              <td>Unplug and plug it back in. If it still says this, tick <i>Trust the port name</i> in Settings → Launchpad. The pads and LEDs then work; the LEDs use the Launchpad's 128 built-in colours, because the identity reply (and full-RGB colour) needs MIDI SysEx, which doesn't reach the Launchpad on some Macs.</td>
            </tr>
            <tr>
              <td>Pads for decks C/D are dark</td>
              <td>
                Switch to <b>4 DECK</b> mode (top bar).
              </td>
            </tr>
            <tr>
              <td>Stem pads do nothing</td>
              <td>The stems aren't separated yet — hold Mixer and press a stem pad to start.</td>
            </tr>
            <tr>
              <td>A pad is violet and ignores me</td>
              <td>Auto DJ is using it mid-transition. Wait for the transition, or hold Mixer (EQ only).</td>
            </tr>
            <tr>
              <td>The profile won't change</td>
              <td>
                <i>Lock the current profile</i> is on in Settings.
              </td>
            </tr>
            <tr>
              <td>The DDJ-SB fader doesn't move the level after I used the Launchpad</td>
              <td>That's pickup: move the DDJ-SB fader to where the level is now (the screen shows a ghost marker) and it takes over.</td>
            </tr>
            <tr>
              <td>Lights look wrong or a button doesn't respond</td>
              <td>
                Run <b>Hardware Diagnostics</b> (Tools → Launchpad → Diagnostics): every press lights the pad and is listed, nothing plays while it runs, and you
                can test all the colours.
              </td>
            </tr>
          </tbody>
        </table>
        <p className="hint">The full reference is in the app's documentation: docs/user-guides/launchpad-performance-guide.md.</p>
      </section>
    </article>
  );
}
