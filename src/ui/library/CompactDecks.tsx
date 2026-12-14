/**
 * Compact playback strip shown in Browse and Prepare mode.
 *
 * The full decks, waveforms and mixer stay mounted (just hidden) while this strip is on screen, so
 * nothing about playback, deck state, transitions or automation depends on which layout is visible.
 * This strip only reads engine state and sends the same `deckN.play` command a deck's play button does.
 */
import { Fragment } from "react";
import type { LibraryViewMode } from "../layout";
import { useApp, useEngineState, useSend } from "../context";
import { deckCssLetter } from "../deckTheme";
import { useTick } from "../hooks";
import { useHeadphonePreview } from "../PreviewArt";
import { useAutoDJ } from "../PlaylistPanel";
import { useWorkspace } from "../workspaceHooks";
import { OverviewWaveform } from "../Waveforms";
import { Hold } from "../FourDeck";

const mmss = (s: number) => { const t = Math.max(0, Math.round(s)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`; };

export function CompactDecks({ mode, onMode }: { mode: Exclude<LibraryViewMode, "perform">; onMode: (m: LibraryViewMode) => void }) {
  const app = useApp();
  const state = useEngineState();
  const send = useSend();
  const auto = useAutoDJ();
  const preview = useHeadphonePreview();
  const { deckMode } = useWorkspace();
  useTick(250);
  const shown = state.decks.map((d, i) => ({ d, i })).filter(({ d, i }) => i < deckMode || d.playing || d.track);
  const slim = mode === "prepare";
  const previewing = preview.ref ? app.library.getByRef(preview.ref) : null;
  return (
    <div className={`compact-decks compact-decks-${mode}`} role="region" aria-label="Deck status">
      {shown.map(({ d, i }) => {
        const letter = String.fromCharCode(65 + i), css = deckCssLetter(i);
        const pos = app.engine.getPosition(i), bpm = app.engine.getBpm(i);
        const remaining = d.duration > 0 ? d.duration - pos : 0;
        const status = d.status === "loading" ? "Loading…" : d.status === "error" ? "Error" : !d.track ? "Empty" : d.playing ? "Playing" : "Paused";
        return (
          <Fragment key={i}>
          {i === 1 && !slim && (
            <label className="cd-xf" title="Crossfader (double-click to centre)">
              <span>A</span>
              <input type="range" min={0} max={1} step={0.001} value={state.mixer.crossfader} aria-label="Crossfader"
                onChange={(e) => send("mixer.crossfader", Number(e.target.value))} onDoubleClick={() => send("mixer.crossfader", 0.5)} />
              <span>B</span>
            </label>
          )}
          <div className={`cd-deck deck-${css}${d.playing ? " playing" : ""}`} style={{ ["--cd" as string]: `var(--deck-${css})` }}>
            <span className="cd-letter" aria-hidden>{letter}</span>
            <button className={`cd-play${d.playing ? " lit" : ""}`} disabled={!d.track || d.status !== "ready"} aria-label={`${d.playing ? "Pause" : "Play"} deck ${letter}`} title={`${d.playing ? "Pause" : "Play"} deck ${letter}`} onClick={() => send(`deck${i + 1}.play`)}>{d.playing ? "❚❚" : "▶"}</button>
            <span className="cd-text">
              <b title={d.track?.title}>{d.track?.title ?? "No track loaded"}</b>
              {!slim && <small>{d.track?.artist ?? status}</small>}
            </span>
            <span className="cd-meta">
              {d.track && <span className="cd-bpm" title="Current BPM">{bpm ? bpm.toFixed(1) : "—"}<small> BPM</small></span>}
              {!slim && d.track?.camelot && <span className="cd-key" title="Key">{d.track.camelot}</span>}
              <span className="cd-time" title="Time remaining">{d.track && d.duration > 0 ? `-${mmss(remaining)}` : status}</span>
              {deckLockedBadge(auto.status, i) && <span className="cd-auto" title="Auto DJ is controlling this deck">AUTO</span>}
            </span>
            {!slim && (
              <span className="cd-lower">
                <span className="cd-wave"><OverviewWaveform deck={i} /></span>
                <input type="range" className="cd-vol" min={0} max={1} step={0.001} value={state.mixer.channels[i]?.volume ?? 1}
                  aria-label={`Channel ${letter} volume`} title={`Channel ${letter} fader`} onChange={(e) => send(`mixer.channel${i + 1}.volume`, Number(e.target.value))} />
                <Hold action={`deck${i + 1}.cue`} className="round small cue" disabled={!d.track || d.status !== "ready"} title="Cue (hold to preview from the cue point)">CUE</Hold>
                <button className={`tiny${d.sync ? " lit" : ""}`} disabled={!d.track || d.status !== "ready"} onClick={() => send(`deck${i + 1}.sync`)} title="Beat sync to the master">SYNC</button>
              </span>
            )}
          </div>
          </Fragment>
        );
      })}
      {slim && previewing && <span className="cd-preview" title="Headphone preview">🎧 {previewing.title} <button className="tiny" onClick={() => app.preview.stop()}>■</button></span>}
      <span className="cd-modes">
        {mode === "prepare" && <button onClick={() => onMode("browse")} title="Compact decks above a large library">Browse</button>}
        <button className="primary" onClick={() => onMode("perform")} title="Back to the full decks and mixer (Esc)">◂ Perform</button>
      </span>
    </div>
  );
}

const deckLockedBadge = (status: string, deck: number) => status !== "OFF" && deck < 2;
