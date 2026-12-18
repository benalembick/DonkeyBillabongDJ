import { useEffect, useMemo, useState } from "react";
import type { RemoteDeck } from "../protocol";
import { Art, HoldButton, Slider, fmtTime, useCan, useClient, useLayoutMode, usePrefs, useRemote, useViewport } from "./ui";
import { decksShown } from "./layout";
import { EmptyState } from "./LibraryParts";
import { WaveformSlot, WaveformStack } from "./Waveform";
import { PerformanceView } from "./Performance";

const deckVar = (i: number) => `var(--deck-${"abcd"[i] ?? "a"})`;

/** Playback state in words AND a glyph/shape, never colour alone. */
function statusOf(d: RemoteDeck): { text: string; cls: string } {
  if (d.status === "empty") return { text: "∅ EMPTY", cls: "empty" };
  if (d.status === "loading") return { text: d.loadProgress != null ? `⏳ LOADING ${Math.round(d.loadProgress * 100)}%` : "⏳ LOADING", cls: "loading" };
  if (d.status === "error") return { text: "⚠ ERROR", cls: "error" };
  if (d.playing) return { text: d.audible ? "◉ ON AIR" : "▶ PLAYING", cls: d.audible ? "air" : "playing" };
  if (d.previewing) return { text: "◌ CUE", cls: "cued" };
  return { text: "❚❚ PAUSED", cls: "paused" };
}

/** True while Auto DJ is running and this is the deck it is playing from. */
function useAutoOwned(index: number): boolean {
  const a = useRemote().remote?.autodj;
  return !!a && a.status !== "OFF" && a.deck === index;
}

export function HotCues({ d }: { d: RemoteDeck }) {
  const can = useCan("decks");
  const c = useClient();
  const [clear, setClear] = useState<number | null>(null);
  const ready = d.status === "ready";
  return (
    <div className="cues" aria-label={`Hot cues deck ${d.letter}`}>
      {d.cues.map((cue) => {
        const set = cue.time !== null;
        return (
          <HoldButton key={cue.n} action={`deck${d.index + 1}.hotcue.${cue.n}`} disabled={!can || !ready} className={`pad cue ${set ? "set" : "empty"}`}
            style={set && cue.color ? ({ "--cue": cue.color } as React.CSSProperties) : undefined} title={set ? `Jump to ${cue.name || `cue ${cue.n}`}` : `Set cue ${cue.n} here`}>
            <b>{cue.n}</b><span>{set ? cue.name || fmtTime(cue.time!) : "set"}</span>
          </HoldButton>
        );
      })}
      <div className="cue-clear">
        {clear === null
          ? <button className="ghost small" disabled={!can || !ready || !d.cues.some((q) => q.time !== null)} onClick={() => setClear(0)}>Clear a cue…</button>
          : <>
              <span className="muted small">Clear cue:</span>
              {d.cues.filter((q) => q.time !== null).map((q) => <button key={q.n} className="ghost small danger" onClick={() => { void c.command({ k: "bus", a: `deck${d.index + 1}.hotcue.${q.n}.clear`, v: 1, confirm: true }); setClear(null); }}>{q.n}</button>)}
              <button className="ghost small" onClick={() => setClear(null)}>Cancel</button>
            </>}
      </div>
    </div>
  );
}

export function DeckCard({ d, compact, wave = "slot", full = false }: { d: RemoteDeck; compact?: boolean; wave?: "slot" | "none"; /** Single-deck layout: live waveform + overview + controls (R3A). */ full?: boolean }) {
  const c = useClient();
  const { remote } = useRemote();
  const can = useCan("decks");
  const [ejecting, setEjecting] = useState(false);
  const st = statusOf(d);
  const auto = useAutoOwned(d.index);
  const t = d.track;
  const loaded = d.status === "ready";
  const tempoPct = (d.rate - 1) * 100;
  const down = remote?.meta.tempoDownIsFaster;
  const act = (s: string, v = 1) => void c.bus(`deck${d.index + 1}.${s}`, v);
  useEffect(() => { if (!ejecting) return; const x = setTimeout(() => setEjecting(false), 4000); return () => clearTimeout(x); }, [ejecting]);
  const gridWarn = t && (d.grid === "unreliable" || d.grid === "none");
  return (
    <section className={`deck ${compact ? "compact" : ""} ${d.audible && d.playing ? "onair" : ""} st-${st.cls}`} data-state={st.cls} style={{ "--deck": deckVar(d.index) } as React.CSSProperties} aria-label={`Deck ${d.letter}`}>
      <header>
        <span className="letter" data-deck={d.letter}>{d.letter}</span>
        <span className={`chip ${st.cls}`}>{st.text}</span>
        {auto && <span className="chip tag">⟳ AUTO DJ</span>}
        {d.sync && <span className="chip tag">SYNC</span>}
        {d.master && <span className="chip tag">MASTER</span>}
        {d.loop && <span className="chip tag">LOOP</span>}
        {d.keylock && <span className="chip tag">KEY LOCK</span>}
      </header>
      <div className="meta">
        <Art id={t?.art ?? null} size={compact ? 44 : 56} label={d.letter} />
        <div className="titles">
          <div className="title" title={t?.title}>{t ? t.title : d.status === "loading" ? "Loading…" : "No track loaded"}</div>
          <div className="artist">{t ? t.artist || "Unknown artist" : "Load a track from the Library"}</div>
          {d.error && <div className="error small">{d.error}</div>}
        </div>
      </div>
      <div className="stats">
        <div><small>BPM</small><b>{d.bpm ? d.bpm.toFixed(1) : "—"}</b>{d.originalBpm ? <small className="orig">orig {d.originalBpm.toFixed(1)}</small> : null}</div>
        <div><small>KEY</small><b>{t?.camelot ?? t?.key ?? "—"}</b></div>
        <div><small>TEMPO</small><b>{loaded ? `${tempoPct >= 0 ? "+" : ""}${tempoPct.toFixed(1)}%` : "—"}</b></div>
        <div title={d.grid}><small>GRID</small><b className={gridWarn ? "warn" : "ok"}>{!t ? "—" : d.grid === "analysed" || d.grid === "manual" ? "✓" : d.grid === "unreliable" ? "⚠" : "?"}</b></div>
      </div>
      {wave === "slot" && <WaveformSlot d={d} kind="overview" full={full && !compact} />}
      <div className="transport">
        <HoldButton action={`deck${d.index + 1}.cue`} className="big cue-btn" disabled={!can || !loaded}>CUE</HoldButton>
        <button className={`big play ${d.playing ? "on" : ""}`} disabled={!can || !loaded} onClick={() => act("play")} aria-label={d.playing ? "Pause" : "Play"}>{d.playing ? "❚❚" : "▶"}</button>
        <button className={`big sync ${d.sync ? "on" : ""}`} disabled={!can || !loaded} onClick={() => act("sync")}>SYNC</button>
      </div>
      <div className="tempo">
        <span className="muted small">{down ? "faster" : "slower"}</span>
        <Slider label={`Tempo deck ${d.letter}`} value={d.tempoSlider} center disabled={!can || !loaded} color={deckVar(d.index)}
          onChange={(v) => c.slide(`deck${d.index + 1}.tempo`, v)} onEnd={(v) => c.slideEnd(`deck${d.index + 1}.tempo`, v)} />
        <span className="muted small">{down ? "slower" : "faster"}</span>
        <button className="ghost small" disabled={!can || !loaded} onClick={() => act("tempo.reset")}>0%</button>
        <button className={`ghost small ${d.keylock ? "on" : ""}`} disabled={!can || !loaded} onClick={() => act("keylock")}>Key lock</button>
      </div>
      <HotCues d={d} />
      <div className="eject" data-eject>
        {ejecting
          ? <><span className="small">{d.playing ? (d.audible ? "This deck is ON AIR. Unload it?" : "Unload the playing deck?") : "Unload this track?"}</span>
              <button className="danger small" onClick={() => { void c.command({ k: "bus", a: `deck${d.index + 1}.eject`, v: 1, confirm: true }); setEjecting(false); }}>Unload</button>
              <button className="ghost small" onClick={() => setEjecting(false)}>Keep</button></>
          : <button className="ghost small" disabled={!can || d.status === "empty"} onClick={() => setEjecting(true)}>Eject…</button>}
      </div>
    </section>
  );
}

/** Quick deck switch: letter shape + state glyph + title, with the selected deck marked by a tick and a heavier border. */
function DeckChip({ d, active, onPick }: { d: RemoteDeck; active: boolean; onPick: () => void }) {
  const st = statusOf(d);
  const auto = useAutoOwned(d.index);
  return (
    <button className={`deckchip ${active ? "active" : ""} ${st.cls}`} style={{ "--deck": deckVar(d.index) } as React.CSSProperties} onClick={onPick} aria-pressed={active}
      aria-label={`Deck ${d.letter}: ${d.track?.title ?? "empty"}, ${st.text.replace(/^\S+\s/, "")}${auto ? ", Auto DJ" : ""}${active ? ", selected" : ""}`}>
      <span className="letter" data-deck={d.letter}>{d.letter}</span>
      <span className="ct"><b>{d.track?.title ?? "Empty"}</b><small>{active ? "✓ " : ""}{st.text}{auto ? " · ⟳" : ""}</small></span>
    </button>
  );
}

export function Decks() {
  const s = useRemote();
  const vp = useViewport();
  const mode = useLayoutMode();
  const [prefs, setPrefs] = usePrefs();
  const decks = s.remote?.decks ?? [];
  const n = decksShown(mode, prefs.layout, decks.length, vp.w);
  const idx = Math.min(prefs.deck, Math.max(0, decks.length - 1));
  const shown = useMemo(() => {
    if (n <= 1) return decks.slice(idx, idx + 1);
    if (n >= decks.length) return decks;
    const page = Math.floor(idx / n) * n; // two of four: the pair that contains the selected deck
    return decks.slice(page, page + n);
  }, [n, decks, idx]);
  if (!decks.length) return <EmptyState title="Waiting for the DJ computer…" />;
  const stacked = shown.length > 1 && prefs.waveform;
  // Performance layout (the default): a DJ-controller view for a pair of decks, in landscape or portrait. One deck (or the Standard layout) uses the normal cards.
  if (prefs.layout === "performance" && shown.length === 2) {
    return (
      <div className="decks perf" data-layout-decks="performance">
        {decks.length > 2 && <div className="deckbar" role="group" aria-label="Choose deck pair">{decks.map((d) => <DeckChip key={d.index} d={d} active={shown.some((x) => x.index === d.index)} onPick={() => setPrefs({ deck: d.index })} />)}</div>}
        <PerformanceView decks={shown} portrait={vp.w <= vp.h} />
      </div>
    );
  }
  return (
    <div className={`decks n${shown.length}`} data-layout-decks={shown.length}>
      {(n === 1 || decks.length > shown.length) && <div className="deckbar" role="group" aria-label="Choose deck">{decks.map((d) => <DeckChip key={d.index} d={d} active={shown.some((x) => x.index === d.index)} onPick={() => setPrefs({ deck: d.index })} />)}</div>}
      {stacked && <WaveformStack decks={shown} />}
      <div className="deckgrid">{shown.map((d) => <DeckCard key={d.index} d={d} wave={stacked ? "none" : "slot"} full={shown.length === 1} compact={shown.length > 2 || (mode === "phone-landscape" && shown.length > 1) || prefs.density === "compact"} />)}</div>
      {shown.length > 1 && shown.length < 4 && <MiniMixer />}
    </div>
  );
}

/** Compact central mixer for the two-deck layouts: channel faders, crossfader, master. */
export function MiniMixer() {
  const s = useRemote();
  const c = useClient();
  const can = useCan("mixer");
  const canMaster = useCan("master");
  const m = s.remote?.mixer;
  if (!m) return null;
  return (
    <div className="minimixer" aria-label="Mixer">
      <div className="mm-faders">
        {m.channels.slice(0, 2).map((ch, i) => (
          <div key={i} className="mm-ch">
            <Slider vertical label={`Channel ${"ABCD"[i]} volume`} value={ch.volume} disabled={!can} color={deckVar(i)} onChange={(v) => c.slide(`mixer.channel${i + 1}.volume`, v)} onEnd={(v) => c.slideEnd(`mixer.channel${i + 1}.volume`, v)} />
            <b style={{ color: deckVar(i) }}>{"ABCD"[i]}</b>
          </div>
        ))}
        <div className="mm-ch">
          <Slider vertical label="Master volume" value={m.master} disabled={!canMaster} onChange={(v) => c.slide("mixer.master.level", v)} onEnd={(v) => c.slideEnd("mixer.master.level", v)} />
          <b>M</b>
        </div>
      </div>
      <Slider label="Crossfader" value={m.crossfader} center disabled={!can} onChange={(v) => c.slide("mixer.crossfader", v)} onEnd={(v) => c.slideEnd("mixer.crossfader", v)} className="xf" />
    </div>
  );
}
