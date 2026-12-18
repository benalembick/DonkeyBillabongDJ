/** Persistent now-playing bar and the Remote Audio status strip (Phase R2.2). Read-only views of host state; nothing is duplicated. */
import { useRef } from "react";
import type { RemoteDeck } from "../protocol";
import { QUALITY_PRESETS, sourceLabel } from "../audio";
import { Art, fmtTime, useCan, useClient, useFrame, useRemote } from "./ui";
import { useListener } from "./Audio";
import type { TabId } from "./prefs";

const deckVar = (i: number) => `var(--deck-${"abcd"[i] ?? "a"})`;

/** Which deck the bar describes: the Auto DJ deck while it runs, else the deck that is audibly on air, else any playing deck, else the preferred one. */
export function pickNowPlaying(decks: RemoteDeck[], autoDeck: number | null, preferred: number): RemoteDeck | null {
  if (!decks.length) return null;
  if (autoDeck !== null && decks[autoDeck]?.status === "ready") return decks[autoDeck];
  return decks.find((d) => d.playing && d.audible) ?? decks.find((d) => d.playing) ?? decks[Math.min(preferred, decks.length - 1)];
}

export function NowPlaying({ preferred, onOpenDeck }: { preferred: number; onOpenDeck: () => void }) {
  const s = useRemote();
  const c = useClient();
  const can = useCan("decks");
  const bar = useRef<HTMLDivElement>(null);
  const rem = useRef<HTMLSpanElement>(null);
  const decks = s.remote?.decks ?? [];
  const adj = s.remote?.autodj;
  const auto = adj && adj.status !== "OFF" ? adj.deck : null;
  const d = pickNowPlaying(decks, auto, preferred);
  useFrame(() => {
    if (!d) return;
    const pos = Math.min(d.duration, c.position(d.index));
    bar.current?.style.setProperty("--p", String(d.duration ? pos / d.duration : 0));
    if (rem.current) rem.current.textContent = `-${fmtTime(Math.max(0, d.duration - pos))}`;
  });
  if (!d) return null;
  const t = d.track;
  const state = d.status !== "ready" ? (d.status === "loading" ? "LOADING" : d.status === "error" ? "ERROR" : "EMPTY") : d.playing ? (d.audible ? "ON AIR" : "PLAYING") : d.previewing ? "CUE" : "PAUSED";
  return (
    <section className="nowplaying" aria-label="Now playing" style={{ "--deck": deckVar(d.index) } as React.CSSProperties}>
      <button className="np-open" onClick={onOpenDeck} aria-label={`Open deck ${d.letter}`}>
        <span className="letter" data-deck={d.letter}>{d.letter}</span>
        <Art id={t?.art ?? null} size={36} label={d.letter} />
        <span className="np-text">
          <b className="np-title">{t ? t.title : "No track loaded"}</b>
          <small className="np-sub"><span className={`np-state ${state === "ON AIR" ? "air" : ""}`}>{state === "ON AIR" ? "◉ " : d.playing ? "▶ " : ""}{state}</span>{auto === d.index ? " · AUTO DJ" : ""}{t?.artist ? ` · ${t.artist}` : ""}</small>
        </span>
        <span className="np-rem" ref={rem} aria-label="Time remaining">-0:00</span>
      </button>
      <button className={`np-play ${d.playing ? "on" : ""}`} disabled={!can || d.status !== "ready"} aria-label={d.playing ? `Pause deck ${d.letter}` : `Play deck ${d.letter}`} onClick={() => void c.bus(`deck${d.index + 1}.play`, 1)}>{d.playing ? "❚❚" : "▶"}</button>
      <div className="np-bar" ref={bar} aria-hidden><i /></div>
    </section>
  );
}

/** One line: is this device listening, to what, how well, with a quick mute. Never offers host output modes. */
export function AudioStrip({ onOpen }: { onOpen: () => void }) {
  const { audio, s } = useListener();
  if (s.status === "idle" || s.status === "error") return null;
  const good = s.status === "live" && s.lossPct < 1 && s.concealedPct < 2;
  const poor = s.status !== "live" || s.lossPct >= 5 || s.concealedPct >= 8;
  const health = poor ? "poor" : good ? "good" : "fair";
  const label = { good: "Good", fair: "Fair", poor: s.status === "live" ? "Poor" : "…" }[health];
  return (
    <div className={`audiostrip h-${health}`} role="group" aria-label="Remote audio">
      <button className="as-main ghost" onClick={onOpen} aria-label="Open audio settings">
        <span aria-hidden>🎧</span><b>{s.status === "live" ? "Listening" : s.status === "buffering" ? "Buffering" : "Connecting"}</b>
        <span className="muted">{sourceLabel(s.source)} · {QUALITY_PRESETS[s.quality].label}{s.latencyMs != null ? ` · ≈${Math.round(s.latencyMs)} ms` : ""}</span>
        <span className={`hl ${health}`}>{label}</span>
      </button>
      <button className={`as-mute ${s.muted ? "on" : ""}`} aria-pressed={s.muted} onClick={() => audio.setMuted(!s.muted)}>{s.muted ? "🔇 Unmute" : "🔈 Mute"}</button>
    </div>
  );
}

export type { TabId };
