/**
 * Mini DJ Console (S02-B): interactive controls. Every control sends the SAME command-bus actions the main deck UI, the DDJ-SB, the Launchpad
 * and the remote browser use ("deckN.play", "deckN.cue" press/release, "deckN.sync", "mixer.channelN.volume", "mixer.crossfader"), so cue,
 * sync, hardware takeover and Auto DJ ownership behave exactly as elsewhere. State shown comes from the authoritative ConsoleView (engine
 * `playing`, mixer values); changes made by hardware or the remote arrive through the engine's state events and move these controls.
 * Meters and waveforms run their own throttled timers only while mounted (the console unmounts them when hidden / collapsed / disabled).
 */
import { memo, useEffect, useRef } from "react";
import { useApp, useSend } from "../context";
import type { ConsoleDeck, ConsoleView } from "./consoleContract";

const canAct = (d: ConsoleDeck) => d.phase !== "empty" && d.phase !== "loading" && d.phase !== "error" && d.phase !== "unavailable";

export function DeckTransport({ deck }: { deck: ConsoleDeck }) {
  const send = useSend();
  const p = `deck${deck.index + 1}`;
  const ok = canAct(deck);
  const L = deck.letter;
  return (
    <div className="mdj-transport" role="group" aria-label={`Deck ${L} transport`}>
      <button className={`mdj-tbtn mdj-play${deck.playing ? " is-on" : ""}`} disabled={!ok} aria-pressed={deck.playing} data-testid={`mdj-play-${L}`}
        onClick={() => send(`${p}.play`, 1)} title={deck.playing ? "Pause (the deck keeps its position)" : "Play"}>{deck.playing ? "❚❚ Pause" : "▶ Play"}</button>
      <button className={`mdj-tbtn mdj-cue${deck.phase === "cueing" ? " is-on" : ""}`} disabled={!ok} data-testid={`mdj-cue-${L}`} aria-label={`Cue deck ${L} (hold)`}
        onPointerDown={(e) => { (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); send(`${p}.cue`, 1); }}
        onPointerUp={() => send(`${p}.cue`, 0)} onPointerCancel={() => send(`${p}.cue`, 0)}
        onKeyDown={(e) => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); send(`${p}.cue`, 1); } }}
        onKeyUp={(e) => { if (e.key === " " || e.key === "Enter") send(`${p}.cue`, 0); }}
        title="Cue: hold to preview from the cue point; release returns. When stopped away from the cue point it sets the cue here.">CUE</button>
      <button className={`mdj-tbtn mdj-sync${deck.sync === "yes" ? " is-on" : ""}`} disabled={!ok} aria-pressed={deck.sync === "yes"} data-testid={`mdj-sync-${L}`}
        onClick={() => send(`${p}.sync`, 1)} title="Sync tempo and phase to the master deck">SYNC</button>
    </div>
  );
}

export function ChannelFader({ deck }: { deck: ConsoleDeck }) {
  const send = useSend();
  return (
    <label className="mdj-fader">
      <span>VOL {deck.letter}</span>
      <input type="range" min={0} max={1} step={0.01} value={deck.volume} aria-label={`Deck ${deck.letter} volume`} data-testid={`mdj-vol-${deck.letter}`}
        onChange={(e) => send(`mixer.channel${deck.index + 1}.volume`, Number(e.target.value))} />
      <output>{Math.round(deck.volume * 100)}</output>
    </label>
  );
}

export function Crossfader({ view }: { view: ConsoleView }) {
  const send = useSend();
  return (
    <label className="mdj-xfade">
      <span>A</span>
      <input type="range" min={0} max={1} step={0.01} value={view.mixer.crossfader} aria-label="Crossfader" data-testid="mdj-xfader" onChange={(e) => send("mixer.crossfader", Number(e.target.value))}
        onDoubleClick={() => send("mixer.crossfader.center", 1)} title="Crossfader (double-click to centre)" />
      <span>B</span>
    </label>
  );
}

/** Level meters for the shown decks plus the master. Reads the existing analyser levels at 15 Hz; no new audio node. */
export const Meters = memo(function Meters({ decks }: { decks: number[] }) {
  const app = useApp();
  const refs = useRef<(HTMLDivElement | null)[]>([]);
  const mref = useRef<HTMLDivElement | null>(null);
  const peak = useRef<number[]>([]);
  useEffect(() => {
    const h = setInterval(() => {
      if (document.hidden) return;
      let lv: { channels: number[]; master: number } | null = null;
      try { lv = app.audio.getLevels(); } catch { lv = null; }
      const set = (el: HTMLDivElement | null, v: number, k: number) => {
        if (!el) return;
        const x = Math.max(0, Math.min(1, Math.sqrt(Math.max(0, v))));   // perceptual-ish curve
        peak.current[k] = Math.max(x, (peak.current[k] ?? 0) - 0.04);
        el.style.setProperty("--lv", String(x)); el.style.setProperty("--pk", String(peak.current[k]));
        el.dataset.clip = v > 0.98 ? "1" : "0";
      };
      decks.forEach((d, k) => set(refs.current[k], lv?.channels[d] ?? 0, k));
      set(mref.current, lv?.master ?? 0, 9);
    }, 66);
    return () => clearInterval(h);
  }, [app, decks]);
  return (
    <div className="mdj-meters" role="img" aria-label="Level meters">
      {decks.map((d, k) => <div key={d} className="mdj-meter" ref={(el) => { refs.current[k] = el; }} data-testid={`mdj-meter-${"ABCD"[d]}`} title={`Deck ${"ABCD"[d]} level`}><i /><b>{"ABCD"[d]}</b></div>)}
      <div className="mdj-meter mdj-meter-master" ref={mref} data-testid="mdj-meter-master" title="Master output level"><i /><b>M</b></div>
    </div>
  );
});

/** Compact overview waveform with playhead, cue and beat-grid (bar) markers. Drawn at `fps` while mounted; the base raster is cached per track and size. */
export const MiniWave = memo(function MiniWave({ index, fps }: { index: number; fps: number }) {
  const app = useApp();
  const send = useSend();
  const cv = useRef<HTMLCanvasElement>(null);
  const cache = useRef<{ key: string; img: HTMLCanvasElement | null }>({ key: "", img: null });
  useEffect(() => {
    if (fps <= 0) return;
    const draw = () => {
      const c = cv.current; if (!c || document.hidden) return;
      const w = Math.max(2, Math.floor(c.clientWidth)), h = Math.max(2, Math.floor(c.clientHeight));
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
      const g = c.getContext("2d"); if (!g) return;
      const d = app.engine.getState().decks[index];
      g.clearRect(0, 0, w, h);
      if (!d || d.status !== "ready" || d.duration <= 0) return;
      const ov = app.analysis.get(index);
      const key = `${d.track?.ref ?? ""}:${w}x${h}:${ov ? ov.peaks.length : 0}`;
      if (cache.current.key !== key) {
        const off = document.createElement("canvas"); off.width = w; off.height = h;
        const og = off.getContext("2d")!;
        if (ov && ov.peaks.length) {
          const style = getComputedStyle(c).getPropertyValue("--mdj-c").trim() || "#4aa3ff";
          og.fillStyle = style; og.globalAlpha = 0.85;
          for (let x = 0; x < w; x++) {
            const i0 = Math.floor((x / w) * ov.peaks.length), i1 = Math.max(i0 + 1, Math.floor(((x + 1) / w) * ov.peaks.length));
            let m = 0; for (let i = i0; i < i1; i++) m = Math.max(m, ov.peaks[i]);
            const hh = Math.max(1, Math.min(1, m) * h * 0.95);
            og.fillRect(x, (h - hh) / 2, 1, hh);
          }
        }
        cache.current = { key, img: off };
      }
      if (cache.current.img) g.drawImage(cache.current.img, 0, 0);
      const X = (t: number) => (t / d.duration) * w;
      const pos = app.engine.getPosition(index);
      g.fillStyle = "rgba(0,0,0,0.45)"; g.fillRect(0, 0, X(pos), h);
      const bg = d.beatGrid;
      if (bg && bg.bpm > 0) {
        const bar = (60 / bg.bpm) * 4;
        if (bar > 0 && d.duration / bar < 400) { g.fillStyle = "rgba(255,255,255,0.22)"; for (let t = bg.firstBeat ?? 0; t < d.duration; t += bar) g.fillRect(Math.round(X(t)), 0, 1, h); }
      }
      g.fillStyle = "#ffd166"; g.fillRect(Math.round(X(d.cuePoint ?? 0)), 0, 2, h);
      g.fillStyle = "#fff"; g.fillRect(Math.round(X(pos)) - 1, 0, 2, h);
    };
    draw();
    const h = setInterval(draw, Math.round(1000 / fps));
    return () => clearInterval(h);
  }, [app, index, fps]);
  return <canvas ref={cv} className="mdj-wave" data-testid={`mdj-wave-${"ABCD"[index]}`} aria-label={`Deck ${"ABCD"[index]} waveform. Click to jump.`}
    onPointerDown={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); send(`deck${index + 1}.seek`, Math.max(0, Math.min(1, (e.clientX - r.left) / r.width))); }} />;
});
