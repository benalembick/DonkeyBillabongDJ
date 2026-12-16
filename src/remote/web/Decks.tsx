import { useEffect, useMemo, useRef, useState } from "react";
import type { RemoteDeck } from "../protocol";
import { Art, HoldButton, Slider, fmtTime, useCan, useClient, useFrame, useRemote, useViewport } from "./ui";

const deckVar = (i: number) => `var(--deck-${"abcd"[i] ?? "a"})`;

function statusOf(d: RemoteDeck): { text: string; cls: string } {
  if (d.status === "empty") return { text: "EMPTY", cls: "empty" };
  if (d.status === "loading") return { text: d.loadProgress != null ? `LOADING ${Math.round(d.loadProgress * 100)}%` : "LOADING", cls: "loading" };
  if (d.status === "error") return { text: "ERROR", cls: "error" };
  if (d.playing) return { text: d.audible ? "PLAYING · ON AIR" : "PLAYING", cls: d.audible ? "air" : "playing" };
  if (d.previewing) return { text: "CUE", cls: "cued" };
  return { text: "PAUSED", cls: "paused" };
}

/** Playhead + progress, re-rendered per frame in isolation so the rest of the deck stays still. */
function Progress({ d }: { d: RemoteDeck }) {
  const c = useClient();
  const can = useCan("decks");
  const bar = useRef<HTMLDivElement>(null);
  const time = useRef<HTMLSpanElement>(null);
  const rem = useRef<HTMLSpanElement>(null);
  const [scrub, setScrub] = useState<number | null>(null);
  useFrame(() => {
    const pos = scrub !== null ? scrub * d.duration : Math.min(d.duration, c.position(d.index));
    if (bar.current) bar.current.style.setProperty("--p", String(d.duration ? pos / d.duration : 0));
    if (time.current) time.current.textContent = fmtTime(pos);
    if (rem.current) rem.current.textContent = `-${fmtTime(Math.max(0, d.duration - pos))}`;
  });
  const frac = (e: React.PointerEvent) => { const r = e.currentTarget.getBoundingClientRect(); return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)); };
  const disabled = !can || d.status !== "ready";
  return (
    <div className="progress">
      <div ref={bar} className={`bar ${disabled ? "off" : ""}`} role="slider" aria-label={`Seek deck ${d.letter}`} aria-valuemin={0} aria-valuemax={100}
        onPointerDown={(e) => { if (disabled) return; e.currentTarget.setPointerCapture(e.pointerId); setScrub(frac(e)); }}
        onPointerMove={(e) => { if (scrub !== null) setScrub(frac(e)); }}
        onPointerUp={(e) => { if (scrub === null) return; const f = frac(e); setScrub(null); void c.bus(`deck${d.index + 1}.seek`, f); }}
        onPointerCancel={() => setScrub(null)}>
        <div className="done" /><div className="head" />
      </div>
      <div className="times"><span ref={time}>0:00</span><span className="muted">{fmtTime(d.duration)}</span><span ref={rem}>-0:00</span></div>
    </div>
  );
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

export function DeckCard({ d, compact }: { d: RemoteDeck; compact?: boolean }) {
  const c = useClient();
  const { remote } = useRemote();
  const can = useCan("decks");
  const [ejecting, setEjecting] = useState(false);
  const st = statusOf(d);
  const t = d.track;
  const loaded = d.status === "ready";
  const tempoPct = (d.rate - 1) * 100;
  const down = remote?.meta.tempoDownIsFaster;
  const act = (s: string, v = 1) => void c.bus(`deck${d.index + 1}.${s}`, v);
  useEffect(() => { if (!ejecting) return; const x = setTimeout(() => setEjecting(false), 4000); return () => clearTimeout(x); }, [ejecting]);
  const gridWarn = t && (d.grid === "unreliable" || d.grid === "none");
  return (
    <section className={`deck ${compact ? "compact" : ""}`} style={{ "--deck": deckVar(d.index) } as React.CSSProperties} aria-label={`Deck ${d.letter}`}>
      <header>
        <span className="letter" data-deck={d.letter}>{d.letter}</span>
        <span className={`chip ${st.cls}`}>{st.text}</span>
        {d.sync && <span className="chip tag">SYNC</span>}
        {d.master && <span className="chip tag">MASTER</span>}
        {d.loop && <span className="chip tag">LOOP</span>}
        {d.keylock && <span className="chip tag">KEY LOCK</span>}
      </header>
      <div className="meta">
        <Art id={t?.art ?? null} size={compact ? 52 : 72} label={d.letter} />
        <div className="titles">
          <div className="title" title={t?.title}>{t ? t.title : d.status === "loading" ? "Loading…" : "No track loaded"}</div>
          <div className="artist">{t ? t.artist || "Unknown artist" : "Load a track from the Library"}</div>
          {d.error && <div className="error small">{d.error}</div>}
        </div>
      </div>
      <div className="stats">
        <div><small>BPM</small><b>{d.bpm ? d.bpm.toFixed(1) : "—"}</b></div>
        <div><small>ORIG</small><b className="muted">{d.originalBpm ? d.originalBpm.toFixed(1) : "—"}</b></div>
        <div><small>KEY</small><b>{t?.camelot ?? t?.key ?? "—"}</b></div>
        <div><small>TEMPO</small><b>{loaded ? `${tempoPct >= 0 ? "+" : ""}${tempoPct.toFixed(1)}%` : "—"}</b></div>
        <div title={d.grid}><small>GRID</small><b className={gridWarn ? "warn" : "ok"}>{!t ? "—" : d.grid === "analysed" || d.grid === "manual" ? "✓" : d.grid === "unreliable" ? "⚠" : "?"}</b></div>
      </div>
      <Progress d={d} />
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
      <div className="eject">
        {ejecting
          ? <><span className="small">{d.playing ? (d.audible ? "This deck is ON AIR. Unload it?" : "Unload the playing deck?") : "Unload this track?"}</span>
              <button className="danger small" onClick={() => { void c.command({ k: "bus", a: `deck${d.index + 1}.eject`, v: 1, confirm: true }); setEjecting(false); }}>Unload</button>
              <button className="ghost small" onClick={() => setEjecting(false)}>Keep</button></>
          : <button className="ghost small" disabled={!can || d.status === "empty"} onClick={() => setEjecting(true)}>Eject…</button>}
      </div>
    </section>
  );
}

/** Compact one-line summary used for quick deck switching on small screens. */
function DeckChip({ d, active, onPick }: { d: RemoteDeck; active: boolean; onPick: () => void }) {
  const st = statusOf(d);
  return (
    <button className={`deckchip ${active ? "active" : ""} ${st.cls}`} style={{ "--deck": deckVar(d.index) } as React.CSSProperties} onClick={onPick} aria-pressed={active} aria-label={`Deck ${d.letter}: ${d.track?.title ?? "empty"}, ${st.text}`}>
      <span className="letter" data-deck={d.letter}>{d.letter}</span>
      <span className="ct"><b>{d.track?.title ?? "Empty"}</b><small>{st.text}</small></span>
    </button>
  );
}

export function Decks() {
  const s = useRemote();
  const c = useClient();
  const vp = useViewport();
  const [picked, setPicked] = useState(0);
  const decks = s.remote?.decks ?? [];
  const layout = c.layout;
  // Auto layout: 1 deck on phones held upright, 2 on wide screens, 4 on very wide ones when the host runs 4 decks.
  const auto = vp.w >= 1280 && decks.length >= 4 ? 4 : vp.w >= 640 && !(vp.portrait && vp.w < 700) ? Math.min(2, decks.length) : 1;
  const n = layout === "single" ? 1 : layout === "dual" ? Math.min(2, decks.length) : layout === "four" ? decks.length : auto;
  const idx = Math.min(picked, Math.max(0, decks.length - 1));
  const shown = useMemo(() => (n === 1 ? decks.slice(idx, idx + 1) : n >= decks.length ? decks : [...decks.slice(0, n)]), [n, decks, idx]);
  if (!decks.length) return <div className="empty-state">Waiting for the DJ computer…</div>;
  return (
    <div className={`decks n${shown.length}`}>
      {(n === 1 || decks.length > shown.length) && <div className="deckbar">{decks.map((d) => <DeckChip key={d.index} d={d} active={d.index === idx} onPick={() => setPicked(d.index)} />)}</div>}
      <div className="deckgrid">{shown.map((d) => <DeckCard key={d.index} d={d} compact={shown.length > 2 || (vp.phoneLandscape && shown.length > 1)} />)}</div>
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
