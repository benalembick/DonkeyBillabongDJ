import { FullscreenButton } from "./Fullscreen";
import { useEffect, useMemo, useRef, useState } from "react";
import { RemoteClient } from "./client";
import { ClientCtx, useLayoutMode, usePrefs, useRemote } from "./ui";
import { hasRail, isWorkspace } from "./layout";
import { NowPlaying, AudioStrip } from "./NowPlaying";
import { Workspace, WorkspacePanels } from "./Workspace";
import { prefsStore, type TabId } from "./prefs";
import { Pairing } from "./Pairing";
import { Decks } from "./Decks";
import { Mixer } from "./Mixer";
import { Library } from "./Library";
import { AutoDj } from "./AutoDj";
import { More } from "./More";
import { AudioPanel, ListenChip } from "./Audio";
import { waves } from "./waveStore";

type Tab = TabId;
const TABS: [Tab, string, string][] = [["decks", "Decks", "◉"], ["library", "Library", "☰"], ["mixer", "Mixer", "≣"], ["autodj", "Auto DJ", "⟳"], ["audio", "Audio", "♪"], ["more", "More", "⋯"]];

function Banner() {
  const s = useRemote();
  let text: string | null = null, cls = "warn";
  if (s.locked) text = "Remote control is locked by the host. You can watch, not control.";
  else if (s.conn === "reconnecting") text = "Reconnecting… controls are off. Music keeps playing.";
  else if (s.conn === "disconnected") text = s.notice ?? "Disconnected. Music keeps playing on the DJ computer.";
  else if (s.conn === "poor") text = s.stale ? "No reply from the DJ computer. Controls may not respond. The music keeps playing." : `Poor connection (${s.rtt ?? "?"} ms). Controls may lag.`;
  else if (s.conn === "connecting") { text = "Connecting…"; cls = "info"; }
  else if ((s.conn === "connected") && !s.remote) { text = "Waiting for the DJ computer to share its state…"; cls = "info"; }
  return text ? <div className={`banner ${cls}`} role="status">{text}</div> : null;
}

function Status() {
  const s = useRemote();
  const cls = s.locked ? "locked" : s.conn === "connected" ? "ok" : s.conn === "poor" ? "poor" : "bad";
  const label = s.locked ? "LOCKED" : s.conn === "connected" ? `${s.rtt ?? "…"} ms` : s.conn.toUpperCase();
  return <span className={`dot ${cls}`} title={`Connection: ${s.conn}`}>● {label}</span>;
}

export function App() {
  const client = useMemo(() => new RemoteClient(), []);
  const [tab, setTab] = useState<Tab>(() => prefsStore.get().start);
  useEffect(() => { void client.start(); }, [client]);
  // Read-only timing/diagnostic hook (positions and counters only) used by the browser tests and by support; it exposes no controls.
  useEffect(() => { (window as unknown as { __dbdjRemote?: unknown }).__dbdjRemote = { position: (i: number) => client.position(i), wavePosition: (i: number, m: "host" | "listening") => client.wavePosition(i, m), audioDelayS: () => client.audioDelayS(), phase: (i: number) => client.phase(i), playhead: () => client.playheadStats(), waves: () => waves.getStats(), decks: () => client.getState().remote?.decks.map((d) => ({ i: d.index, wave: d.wave ?? null, id: d.track?.id ?? null, bpm: d.originalBpm, first: d.beatOffset, grid: d.grid, cues: d.cues.length, loop: d.loop })) ?? [] }; }, [client]);
  return <ClientCtx.Provider value={client}><Shell tab={tab} setTab={setTab} /></ClientCtx.Provider>;
}

function Shell({ tab, setTab }: { tab: Tab; setTab: (t: Tab) => void }) {
  const s = useRemote();
  const mode = useLayoutMode();
  const [prefs] = usePrefs();
  const navRef = useRef<HTMLElement>(null);
  if (s.conn === "checking") return <div className="splash">DonkeyBillabongDJ Remote…</div>;
  if (s.conn === "unpaired" || s.conn === "expired") return <Pairing />;
  const np = tab !== "decks" && (s.remote?.decks.length ?? 0) > 0;
  const rail = hasRail(mode);
  // Arrow keys / Home / End move between sections (desktop keyboard and screen-reader friendly).
  const navKey = (e: React.KeyboardEvent) => {
    const keys = ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp", "Home", "End"];
    if (!keys.includes(e.key)) return;
    e.preventDefault();
    const at = TABS.findIndex(([id]) => id === tab);
    const next = e.key === "Home" ? 0 : e.key === "End" ? TABS.length - 1 : (at + (e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : -1) + TABS.length) % TABS.length;
    setTab(TABS[next][0]);
    requestAnimationFrame(() => navRef.current?.querySelectorAll("button")[next]?.focus());
  };
  return (
    <div className="shell" data-layout={mode} data-nav={rail ? "rail" : "bottom"} data-np={np ? "on" : "off"} data-density={prefs.density} data-wave={prefs.waveform ? "on" : "off"}>
      <header className="topbar"><b>DBDJ Remote</b><span className="host">{s.host?.name ?? ""}</span><ListenChip /><FullscreenButton /><Status /></header>
      <Banner />
      {prefs.audioStrip && tab !== "audio" && <AudioStrip onOpen={() => setTab("audio")} />}
      <main className={`screen ${tab}`}>
        {tab === "decks" && (isWorkspace(mode) ? <Workspace /> : mode === "tablet-portrait" ? <><Decks /><div className="ws-below"><WorkspacePanels /></div></> : <Decks />)}
        {tab === "library" && <Library onGoDecks={() => setTab("decks")} />}
        {tab === "mixer" && <Mixer />}
        {tab === "autodj" && <AutoDj />}
        {tab === "audio" && <AudioPanel />}
        {tab === "more" && <More />}
      </main>
      {np && <NowPlaying preferred={prefs.deck} onOpenDeck={() => setTab("decks")} />}
      <nav className="tabs" aria-label="Sections" ref={navRef} onKeyDown={navKey}>
        {TABS.map(([id, label, icon]) => <button key={id} className={tab === id ? "on" : ""} aria-current={tab === id ? "page" : undefined} onClick={() => setTab(id)}><span aria-hidden>{icon}</span>{label}</button>)}
      </nav>
    </div>
  );
}
