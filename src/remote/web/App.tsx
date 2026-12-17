import { useEffect, useMemo, useState } from "react";
import { RemoteClient } from "./client";
import { ClientCtx, useRemote } from "./ui";
import { Pairing } from "./Pairing";
import { Decks } from "./Decks";
import { Mixer } from "./Mixer";
import { Library } from "./Library";
import { AutoDj } from "./AutoDj";
import { More } from "./More";
import { AudioPanel, ListenChip } from "./Audio";

type Tab = "decks" | "library" | "mixer" | "autodj" | "audio" | "more";
const TABS: [Tab, string, string][] = [["decks", "Decks", "◉"], ["library", "Library", "☰"], ["mixer", "Mixer", "≣"], ["autodj", "Auto DJ", "⟳"], ["audio", "Audio", "♪"], ["more", "More", "⋯"]];

function Banner() {
  const s = useRemote();
  let text: string | null = null, cls = "warn";
  if (s.locked) text = "Remote control is locked by the host. You can watch, not control.";
  else if (s.conn === "reconnecting") text = "Reconnecting… controls are off. Music keeps playing.";
  else if (s.conn === "disconnected") text = s.notice ?? "Disconnected. Music keeps playing on the DJ computer.";
  else if (s.conn === "poor") text = `Poor connection (${s.rtt ?? "?"} ms). Controls may lag.`;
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
  const [tab, setTab] = useState<Tab>("decks");
  useEffect(() => { void client.start(); }, [client]);
  return <ClientCtx.Provider value={client}><Shell tab={tab} setTab={setTab} /></ClientCtx.Provider>;
}

function Shell({ tab, setTab }: { tab: Tab; setTab: (t: Tab) => void }) {
  const s = useRemote();
  if (s.conn === "checking") return <div className="splash">DonkeyBillabongDJ Remote…</div>;
  if (s.conn === "unpaired" || s.conn === "expired") return <Pairing />;
  return (
    <div className="shell">
      <header className="topbar"><b>DBDJ Remote</b><span className="host">{s.host?.name ?? ""}</span><ListenChip /><Status /></header>
      <Banner />
      <main className={`screen ${tab}`}>
        {tab === "decks" && <Decks />}
        {tab === "library" && <Library onGoDecks={() => setTab("decks")} />}
        {tab === "mixer" && <Mixer />}
        {tab === "autodj" && <AutoDj />}
        {tab === "audio" && <AudioPanel />}
        {tab === "more" && <More />}
      </main>
      <nav className="tabs" aria-label="Sections">
        {TABS.map(([id, label, icon]) => <button key={id} className={tab === id ? "on" : ""} aria-current={tab === id ? "page" : undefined} onClick={() => setTab(id)}><span aria-hidden>{icon}</span>{label}</button>)}
      </nav>
    </div>
  );
}
