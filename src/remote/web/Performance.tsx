/**
 * Performance layout: a landscape "DJ controller" deck view for two decks (a pair of four on a four-deck host).
 *
 *   header      : title / artist / BPM / key per deck, both track overviews between them
 *   main        : platter + pitch fader + level meter per deck, the two scrolling waveforms stacked in the middle
 *   controls    : play / CUE / SYNC / key lock and eight hot-cue pads per deck, crossfader in the middle
 *
 * Every control here is backed by an existing, host-checked remote command (transport, hot cues, tempo, crossfader, seek and
 * scratch). There are no effects, loop or roll pads because the host does not expose them remotely, so none are drawn.
 * Dragging a platter or a scrolling waveform scratches the deck on the host; the usual guards apply (Seek lock, Auto DJ).
 */
import { useRef } from "react";
import type { RemoteDeck } from "../protocol";
import { Art, HoldButton, Slider, fmtTime, useCan, useClient, useFrame, useRemote, useViewport } from "./ui";
import { LiveWave, OverviewWave } from "./Waveform";
import { useWave } from "./waveStore";
import { useScratch } from "./scratch";
import { Meter } from "./Mixer";

const deckVar = (i: number) => `var(--deck-${"abcd"[i] ?? "a"})`;
/** One platter turn = 1.8 s of track (a 33⅓ rpm record). */
const REV_S = 1.8;
const R = 46, CIRC = 2 * Math.PI * R;

function PerfHead({ d, area }: { d: RemoteDeck; area: string }) {
  const t = d.track;
  const st = d.status === "ready" ? (d.playing ? (d.audible ? "ON AIR" : "PLAYING") : "PAUSED") : d.status === "loading" ? "LOADING" : "EMPTY";
  return (
    <div className={`pf-head ${area}`} style={{ "--deck": deckVar(d.index) } as React.CSSProperties} data-state={st}>
      <span className="letter" data-deck={d.letter}>{d.letter}</span>
      <Art id={t?.art ?? null} size={34} />
      <div className="titles">
        <div className="title" title={t?.title}>{t ? t.title : d.status === "loading" ? "Loading…" : "No track loaded"}</div>
        <div className="artist">{t ? t.artist || "Unknown artist" : "Load a track from the Library"}</div>
      </div>
      <div className="pf-key"><b>{t?.camelot ?? t?.key ?? "—"}</b><small>{st}</small></div>
    </div>
  );
}

/** The platter: rotates with the track (33⅓ rpm), ring shows progress, drag it to scratch. */
function Platter({ d }: { d: RemoteDeck }) {
  const c = useClient();
  const scr = useScratch(d);
  const needle = useRef<SVGGElement>(null), arc = useRef<SVGCircleElement>(null), el = useRef<SVGSVGElement>(null);
  const tEl = useRef<SVGTextElement>(null), rEl = useRef<SVGTextElement>(null);
  const drag = useRef<{ cx: number; cy: number; last: number; rot: number; moved: number } | null>(null);
  const tempoPct = (d.rate - 1) * 100;
  useFrame(() => {
    const dur = d.duration || 0;
    const pos = Math.min(dur, c.position(d.index));
    const rot = drag.current ? drag.current.rot : ((pos / REV_S) * 360) % 360;
    needle.current?.setAttribute("transform", `rotate(${rot.toFixed(1)} 50 50)`);
    if (arc.current) arc.current.style.strokeDashoffset = String(CIRC * (1 - (dur ? pos / dur : 0)));
    if (tEl.current) tEl.current.textContent = fmtTime(pos);
    if (rEl.current) rEl.current.textContent = `-${fmtTime(Math.max(0, dur - pos))}`;
  });
  const ang = (e: React.PointerEvent) => { const g = drag.current!; return Math.atan2(e.clientY - g.cy, e.clientX - g.cx); };
  const end = () => { drag.current = null; scr.end(); };
  return (
    <div className={`platter ${d.playing ? "on" : ""} ${d.audible && d.playing ? "air" : ""}`} style={{ "--deck": deckVar(d.index) } as React.CSSProperties}>
      <svg ref={el} viewBox="0 0 100 100" role="img" aria-label={`Platter deck ${d.letter}. Drag to scratch.`}
        onPointerDown={(e) => {
          if (d.status !== "ready") return;
          const r = e.currentTarget.getBoundingClientRect();
          e.currentTarget.setPointerCapture(e.pointerId);
          const rot = needle.current?.getAttribute("transform")?.match(/rotate\(([-\d.]+)/)?.[1];
          drag.current = { cx: r.left + r.width / 2, cy: r.top + r.height / 2, last: 0, rot: rot ? Number(rot) : 0, moved: 0 };
          drag.current.last = ang(e);
        }}
        onPointerMove={(e) => {
          const g = drag.current; if (!g) return;
          const a = ang(e); let dth = a - g.last; if (dth > Math.PI) dth -= 2 * Math.PI; else if (dth < -Math.PI) dth += 2 * Math.PI;
          g.last = a; g.moved += Math.abs(dth); g.rot += (dth * 180) / Math.PI;
          if (g.moved > 0.08) { if (!scr.active() && !scr.begin()) return; scr.add((dth / (2 * Math.PI)) * REV_S); }
        }}
        onPointerUp={end} onPointerCancel={end}>
        <circle cx="50" cy="50" r={R} className="pl-track" />
        <circle ref={arc} cx="50" cy="50" r={R} className="pl-arc" strokeDasharray={CIRC} strokeDashoffset={CIRC} transform="rotate(-90 50 50)" />
        <circle cx="50" cy="50" r="40" className="pl-disc" />
        <g ref={needle}><line x1="50" y1="14" x2="50" y2="6" className="pl-needle" /><circle cx="50" cy="10" r="2.6" className="pl-dot" /></g>
        <text x="50" y="26" className="pl-lbl">BPM</text>
        <text x="50" y="45" className="pl-bpm">{d.bpm ? d.bpm.toFixed(1) : "—"}</text>
        <text x="50" y="57" className="pl-pitch">{d.status === "ready" ? `${tempoPct >= 0 ? "+" : ""}${tempoPct.toFixed(1)}%` : ""}</text>
        <text ref={tEl} x="50" y="71" className="pl-time">0:00</text>
        <text ref={rEl} x="50" y="82" className="pl-rem">-0:00</text>
      </svg>
      {scr.note && <div className="seeknote pl-note" role="status">{scr.note.text}{scr.note.unlock && <button className="ghost small" onClick={scr.unlock}>Unlock</button>}</div>}
    </div>
  );
}

function Pitch({ d }: { d: RemoteDeck }) {
  const c = useClient();
  const can = useCan("decks");
  const loaded = d.status === "ready";
  return (
    <div className="pf-pitch">
      <Slider vertical center label={`Tempo deck ${d.letter}`} value={d.tempoSlider} disabled={!can || !loaded} color={deckVar(d.index)}
        onChange={(v) => c.slide(`deck${d.index + 1}.tempo`, v)} onEnd={(v) => c.slideEnd(`deck${d.index + 1}.tempo`, v)} />
      <button className="ghost small" disabled={!can || !loaded} onClick={() => void c.bus(`deck${d.index + 1}.tempo.reset`, 1)} aria-label={`Reset tempo deck ${d.letter}`}>0%</button>
    </div>
  );
}

function Transport({ d }: { d: RemoteDeck }) {
  const c = useClient();
  const can = useCan("decks");
  const ok = can && d.status === "ready";
  const act = (s: string) => void c.bus(`deck${d.index + 1}.${s}`, 1);
  return (
    <div className="pf-transport" style={{ "--deck": deckVar(d.index) } as React.CSSProperties}>
      <button className={`play ${d.playing ? "on" : ""}`} disabled={!ok} onClick={() => act("play")} aria-label={d.playing ? "Pause" : "Play"}>{d.playing ? "❚❚" : "▶"}</button>
      <HoldButton action={`deck${d.index + 1}.cue`} className="cue-btn" disabled={!ok}>CUE</HoldButton>
      <button className={`sync ${d.sync ? "on" : ""}`} disabled={!ok} onClick={() => act("sync")}>SYNC</button>
      <button className={`key ${d.keylock ? "on" : ""}`} disabled={!ok} onClick={() => act("keylock")} aria-pressed={d.keylock}>KEY</button>
    </div>
  );
}

function CuePads({ d }: { d: RemoteDeck }) {
  const can = useCan("decks");
  const ok = can && d.status === "ready";
  return (
    <div className="pf-pads" aria-label={`Hot cues deck ${d.letter}`}>
      {d.cues.slice(0, 8).map((cue) => {
        const set = cue.time !== null;
        return (
          <HoldButton key={cue.n} action={`deck${d.index + 1}.hotcue.${cue.n}`} disabled={!ok} className={`pad cue ${set ? "set" : "empty"}`}
            style={set && cue.color ? ({ "--cue": cue.color } as React.CSSProperties) : undefined} title={set ? `Jump to ${cue.name || `cue ${cue.n}`}` : `Set cue ${cue.n} here`}>
            <b>{cue.n}</b><span>{set ? cue.name || fmtTime(cue.time!) : "set"}</span>
          </HoldButton>
        );
      })}
    </div>
  );
}

function PerfOverview({ d }: { d: RemoteDeck }) {
  const w = useWave(d);
  return <div className="pf-ov" style={{ "--deck": deckVar(d.index) } as React.CSSProperties}><b>{d.letter}</b><OverviewWave d={d} w={w} height={22} /></div>;
}
function PerfLive({ d }: { d: RemoteDeck }) {
  const w = useWave(d);
  const vp = useViewport();
  const h = vp.w > vp.h ? Math.max(40, Math.min(110, Math.floor((vp.h - 232) / 2))) : 58; // two waveforms share what is left after the header and the controls
  return (
    <div className="pf-live" style={{ "--deck": deckVar(d.index) } as React.CSSProperties}>
      {d.status === "ready" && w.wave ? <LiveWave d={d} w={w} height={h} /> : <div className="pf-nowave muted small">{d.status !== "ready" ? "No track loaded" : w.state === "loading" ? "Loading waveform…" : "Waveform not ready: the host is still analysing"}</div>}
    </div>
  );
}

function Crossfader() {
  const s = useRemote();
  const c = useClient();
  const can = useCan("mixer");
  const m = s.remote?.mixer;
  if (!m) return null;
  return (
    <div className="pf-xf"><b style={{ color: deckVar(0) }}>A</b>
      <Slider label="Crossfader" value={m.crossfader} center disabled={!can} onChange={(v) => c.slide("mixer.crossfader", v)} onEnd={(v) => c.slideEnd("mixer.crossfader", v)} className="xf" />
      <b style={{ color: deckVar(1) }}>B</b></div>
  );
}

export function PerformanceView({ decks, portrait = false }: { decks: RemoteDeck[]; portrait?: boolean }) {
  const s = useRemote();
  const [a, b] = decks;
  if (!a || !b) return null;
  const lvl = (i: number) => () => s.levels[i] ?? 0;
  return (
    <div className={`pf ${portrait ? "portrait" : ""}`} data-testid="performance-view" aria-label="Performance layout">
      <PerfHead d={a} area="ha" />
      <div className="pf-mid pf-ovs ov"><PerfOverview d={a} /><PerfOverview d={b} /></div>
      <PerfHead d={b} area="hb" />

      <div className="pf-deck pf-a da">
        <Meter label={`Level deck ${a.letter}`} get={lvl(a.index)} /><Pitch d={a} /><Platter d={a} />
      </div>
      <div className="pf-mid pf-lives lv"><PerfLive d={a} /><PerfLive d={b} /></div>
      <div className="pf-deck pf-b db">
        <Platter d={b} /><Pitch d={b} /><Meter label={`Level deck ${b.letter}`} get={lvl(b.index)} />
      </div>

      <div className="pf-ctl pf-ca ca"><Transport d={a} /><CuePads d={a} /></div>
      <div className="pf-mid pf-bottom xf"><Crossfader /></div>
      <div className="pf-ctl pf-cb cb"><Transport d={b} /><CuePads d={b} /></div>
    </div>
  );
}
