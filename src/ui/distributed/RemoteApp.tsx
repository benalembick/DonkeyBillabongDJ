/**
 * The Desktop Remote console: the existing Deck, Mixer, Waveform, FX and four-deck components bound to a mirror of the
 * master (src/app/createRemoteApp.ts), plus what only a remote needs: a connection / synchronisation indicator, a track
 * finder (the master's library, by opaque id) and Auto DJ supervision. This computer plays nothing itself.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppContext, useApp } from "../context";
import { Boundary, Stage } from "../App";
import { FxBar } from "../FxBar";
import { DeckModeSwitch } from "../FourDeck";
import { setLayout, useLayout } from "../layout";
import { DistributedSettings } from "./DistributedSettings";
import { RemoteLibraryPanel } from "./RemoteLibraryPanel";
import { RemoteAudioPanel, PreviewBar } from "./RemoteAudioPanel";
import { RemoteControllersPanel } from "./RemoteControllersPanel";
import { RemoteLightingPanel } from "./RemoteLightingPanel";
import { RemoteShowsPanel } from "./RemoteShowsPanel";
import { createRemoteApp, type RemoteAppBundle } from "../../app/createRemoteApp";
import type { DistBridge, DistStatusDto } from "../../distributed/bridge";
import type { LinkNotice, RemoteLive } from "../../distributed/live/client";
import type { IpcAdapter } from "../../distributed/ipcAdapter";
import type { DesktopOps } from "../../distributed/live/ops";
import type { LibraryPage, RemoteTrack } from "../../remote/protocol";
import { deckLetter } from "../../core/actions";
import brandLogo from "../../assets/donkey-billabong-dj-logo.png";
import "../remote/remote.css";
import "./remote-console.css";

interface RemoteCtx { live: RemoteLive; service: IpcAdapter<DesktopOps>; bridge: DistBridge }
const useRemoteCtx = (): RemoteCtx => (useApp() as unknown as { remote: RemoteCtx }).remote;

function useStatus(bridge: DistBridge): DistStatusDto | null {
  const [st, setSt] = useState<DistStatusDto | null>(null);
  useEffect(() => {
    let alive = true;
    void bridge.status().then((s) => alive && setSt(s)).catch(() => undefined);
    const off = bridge.onStatus((s) => alive && setSt(s));
    return () => { alive = false; off(); };
  }, [bridge]);
  return st;
}

/** Re-renders a couple of times a second: ages, round-trip and sync figures change faster than state does. */
function useTicker(ms = 500): number {
  const [n, setN] = useState(0);
  useEffect(() => { const t = setInterval(() => setN((x) => x + 1), ms); return () => clearInterval(t); }, [ms]);
  return n;
}

// ── connection / synchronisation indicator ──────────────────────────────────────

function LinkBar({ st }: { st: DistStatusDto }) {
  const { live, bridge } = useRemoteCtx();
  useTicker();
  const c = live.link.connection();
  const s = live.clock.stats();
  const host = st.remote.host;
  const neg = st.remote.negotiated;
  const label = c.status === "live" ? "LIVE" : c.status === "resyncing" ? "RESYNCING" : st.remote.phase === "retrying" ? "RECONNECTING" : "OFFLINE";
  const cls = c.status === "live" ? "ok" : c.status === "resyncing" ? "warn" : "bad";
  const q = c.status !== "live" ? "n/a" : c.rttMs == null ? "…" : c.rttMs < 25 ? "excellent" : c.rttMs < 60 ? "good" : c.rttMs < 150 ? "fair" : "poor";
  const fig = (v: number | null | undefined, unit: string, d = 0) => (v == null ? "–" : `${v.toFixed(d)} ${unit}`);
  return (
    <div className="remote-linkbar" role="status" aria-live="polite">
      <span className={`link-chip ${cls}`} title="Connection to the master">{label}</span>
      <span className="link-host" title={host ? `${host.os} · fingerprint ${host.fingerprintShort}` : ""}><b>{neg?.hostName ?? host?.name ?? "Master"}</b>{neg ? ` · ${neg.role}` : ""}</span>
      <span className="link-fig" title="Command round trip to the master (ping)">RTT {fig(c.rttMs, "ms")}</span>
      <span className="link-fig" title="Quality of the link, judged from the round trip. Not a sync guarantee.">{q}</span>
      <span className="link-fig" title="Master clock minus this computer's clock (estimated). Playheads are corrected with it.">clock {fig(c.clockOffsetMs, "ms")}</span>
      <span className="link-fig" title="Time since the last position update arrived (the master pauses updates while nothing is playing)">tick {live.clock.anyPlaying() ? fig(s.tickAgeMs, "ms") : "idle"}</span>
      <span className="link-fig" title="Spread of the gaps between position updates while playing">jitter {fig(s.jitterMs, "ms", 1)}</span>
      <span className="link-fig" title="Largest disagreement between this computer's predicted playhead and the master's report over recent updates">playhead error ≤ {fig(s.jitterMs !== null ? s.maxErrorS * 1000 : null, "ms")}</span>
      <button className="tiny" onClick={() => void bridge.disconnectRemote()} title="Leave the master. Its playback is not affected.">Disconnect</button>
    </div>
  );
}

function Notices() {
  const { live } = useRemoteCtx();
  const [items, setItems] = useState<LinkNotice[]>([]);
  useEffect(() => live.link.on("notice", (n) => { setItems((x) => [...x.slice(-3), n]); setTimeout(() => setItems((x) => x.filter((y) => y.id !== n.id)), 6000); }), [live]);
  if (!items.length) return null;
  return <div className="remote-notices" role="alert">{items.map((n) => <div key={n.id} className={`remote-notice ${n.level}`}>{n.text}</div>)}</div>;
}

// ── track finder ────────────────────────────────────────────────────────────────

function TrackFinder() {
  const { live, service } = useRemoteCtx();
  const [q, setQ] = useState("");
  const [page, setPage] = useState<LibraryPage | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const deckCount = live.engine.deckCount();
  const gen = useRef(0);
  const run = useCallback((text: string, offset: number) => {
    const my = ++gen.current; setBusy(true); setErr(null);
    service.query("library.find", { q: text.trim() || undefined, offset, limit: 30 })
      .then((p) => { if (my === gen.current) setPage((old) => (offset > 0 && old ? { ...p, items: [...old.items, ...p.items] } : p)); })
      .catch((e) => { if (my === gen.current) setErr(e instanceof Error ? e.message : "Search failed"); })
      .finally(() => { if (my === gen.current) setBusy(false); });
  }, [service]);
  useEffect(() => { const t = setTimeout(() => run(q, 0), 250); return () => clearTimeout(t); }, [q, run]);
  const live_ = live.link.isLive();
  return (
    <div className="remote-finder">
      <div className="remote-row"><input type="search" placeholder="Search the master's library…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search the master's library" />{busy && <span className="hint">searching…</span>}</div>
      {err && <p className="remote-warn">{err}</p>}
      <ul className="remote-tracks">
        {(page?.items ?? []).map((t: RemoteTrack) => (
          <li key={t.id} draggable onDragStart={(e) => { e.dataTransfer.setData("application/x-dbdj-track", JSON.stringify({ id: t.id, ref: t.id, title: t.title, artist: t.artist, album: t.album, source: "local", bpm: t.bpm, key: t.key })); e.dataTransfer.effectAllowed = "copy"; }}>
            <span className="rt-title"><b>{t.title}</b> <span className="hint">{t.artist}</span></span>
            <span className="rt-meta">{t.bpm ? Math.round(t.bpm) : "–"} · {t.camelot ?? t.key ?? "–"}</span>
            <span className="rt-load"><button className="tiny" title="Listen to this track on this computer only (not the programme)" disabled={!live_} onClick={() => void live.preview.load(t.id)}>▶ Preview</button>{Array.from({ length: deckCount }, (_, d) => <button key={d} className="tiny" disabled={!live_ || !t.available} title={t.available ? `Load on deck ${deckLetter(d)} on the master` : t.unavailableReason ?? "Unavailable"} onClick={() => void live.engine.loadTrackById(d, t.id)}>{deckLetter(d)}</button>)}</span>
          </li>
        ))}
      </ul>
      {page && page.nextOffset !== null && <button onClick={() => run(q, page.nextOffset!)} disabled={busy}>More ({page.total - page.items.length} left)</button>}
      {page && page.items.length === 0 && !busy && <p className="hint">No tracks match.</p>}
    </div>
  );
}

// ── Auto DJ ─────────────────────────────────────────────────────────────────────

function AutoDjPanel() {
  const { live, service } = useRemoteCtx();
  const [, force] = useState(0);
  useEffect(() => live.autoDJ.on("change", () => force((n) => n + 1)), [live]);
  useTicker(1000);
  const [lists, setLists] = useState<{ id: string; name: string; count: number }[]>([]);
  const [pick, setPick] = useState("");
  useEffect(() => { void service.query("playlists.list", {}).then((r) => { setLists(r.items); setPick((p) => p || r.items[0]?.id || ""); }).catch(() => undefined); }, [service]);
  const a = live.autoDJ.remote();
  const on = live.link.isLive() && !live.autoDJ.isStale();
  if (!a) return <p className="hint">Waiting for the master's Auto DJ state…</p>;
  const off = a.status === "OFF";
  const tr = a.transition;
  return (
    <div className="remote-autodj">
      <div className="remote-row">
        <span className={`link-chip ${a.status === "ACTIVE" || a.status === "TRANSITIONING" ? "ok" : a.status === "PAUSED" ? "warn" : ""}`}>{a.status}</span>
        <span>{a.current ? <><b>{a.current.title}</b> <span className="hint">{a.current.artist}</span></> : <span className="hint">Nothing playing</span>}</span>
        {a.nextSeconds !== null && !tr && <span className="hint">next in {Math.floor(a.nextSeconds / 60)}:{String(a.nextSeconds % 60).padStart(2, "0")}</span>}
      </div>
      {a.message && <p className="hint">{a.message}</p>}
      {tr && <div className="remote-prog" title={`Transition ${Math.round(tr.progress * 100)}%`}><i style={{ width: `${Math.round(tr.progress * 100)}%` }} /></div>}
      <div className="remote-row">
        {off && <>
          <select value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Playlist to start from">{lists.map((l) => <option key={l.id} value={l.id}>{l.name} ({l.count})</option>)}</select>
          <button disabled={!on || !pick} onClick={() => void live.autoDJ.do("start", { playlist: pick })}>Start Auto DJ</button>
        </>}
        {!off && a.status !== "PAUSED" && <button disabled={!on} onClick={() => void live.autoDJ.do("pause")}>Pause</button>}
        {a.status === "PAUSED" && <button disabled={!on} onClick={() => void live.autoDJ.do("resume")}>Resume</button>}
        {!off && <button disabled={!on || a.status !== "ACTIVE" || a.preparing} onClick={() => void live.autoDJ.do("skip")}>Skip</button>}
        {!off && <button disabled={!on} onClick={() => void live.autoDJ.do("stop")}>Stop…</button>}
      </div>
      <div className="remote-row">
        {(["shuffle", "keyAware", "repeat"] as const).map((f) => <label key={f}><input type="checkbox" disabled={!on || a.prepared} checked={a.mode[f]} onChange={(e) => void live.autoDJ.set(f, e.target.checked)} /> {f === "keyAware" ? "key aware" : f}</label>)}
        {a.prepared && <span className="hint">A prepared event stage owns the queue.</span>}
      </div>
      <h4>Up next ({a.upcomingTotal})</h4>
      <ol className="remote-tracks">
        {a.upcoming.map((t, i) => (
          <li key={`${t.id}-${i}`}>
            <span className="rt-title"><b>{t.title}</b> <span className="hint">{t.artist}</span></span>
            <span className="rt-load">
              <button className="tiny" disabled={!on || i === 0 || a.prepared} title="Play next" onClick={() => void live.autoDJ.do("queue.playNext", { index: i, expect: t.id })}>⏫</button>
              <button className="tiny" disabled={!on || a.prepared} title="Remove from the queue" onClick={() => void live.autoDJ.do("queue.remove", { index: i, expect: t.id })}>✕</button>
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

// ── shell ───────────────────────────────────────────────────────────────────────

function PresenceBadge() {
  const live = (useApp() as unknown as { remote: { live: RemoteLive } }).remote.live;
  const [open, setOpen] = useState(false); const [, bump] = useState(0);
  useEffect(() => live.presence.on("change", () => bump((n) => n + 1)), [live]);
  const cs = live.presence.clients(); const act = live.presence.activity().slice(0, 12);
  const ago = (t: number) => { const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 60 ? `${s}s ago` : `${Math.round(s / 60)}m ago`; };
  return (
    <div className="presence">
      <button aria-expanded={open} onClick={() => setOpen((v) => !v)} title="Computers connected to this master, and recent actions">{cs.length} connected{live.presence.isStale() ? " (stale)" : ""}</button>
      {open && (
        <div className="presence-pop" role="dialog" aria-label="Connected computers">
          <ul>{cs.map((c) => <li key={c.id}><b>{c.name}</b> · {c.role}{c.cmds ? ` · ${c.cmds} actions` : ""}</li>)}</ul>
          <h5>Recent actions</h5>
          {act.length === 0 ? <p className="hint">Nothing yet.</p> : <ul>{act.map((a, i) => <li key={i}>{a.who}: {a.op}{a.n > 1 ? ` ×${a.n}` : ""}{a.ok ? "" : " (refused)"} <span className="hint">{ago(a.at)}</span></li>)}</ul>}
        </div>
      )}
    </div>
  );
}

type Tab = "tracks" | "library" | "audio" | "controllers" | "lighting" | "shows" | "autodj";

function RemoteShell({ st }: { st: DistStatusDto }) {
  const { live } = useRemoteCtx();
  const layout = useLayout();
  const [tab, setTab] = useState<Tab>("tracks");
  const [fx, setFx] = useState(false);
  const [, bump] = useState(0);
  useEffect(() => live.engine.on("state", () => bump((n) => n + 1)), [live]);
  useTicker(500);
  const stale = !live.link.isLive() || live.engine.isStale();
  const c = live.link.connection();
  const caps = live.link.service.negotiated()?.caps ?? [];
  const hasLighting = caps.includes("lighting.view"); const canEditStage = caps.includes("stage.edit"); const hasShows = caps.includes("shows.view"); const canEditShows = caps.includes("shows.edit");
  return (
    <div className={`app remote-app layout-${layout.mode}${stale ? " remote-stale" : ""}`}>
      <header className="topbar">
        <div className="brand"><img className="brand-logo" src={brandLogo} alt="Donkey Billabong DJ" width={800} height={267} draggable={false} /></div>
        <div className="remote-mode-tag" title="This computer is a Desktop Remote: it plays nothing itself. All audio is the master's.">DESKTOP REMOTE</div>
        <div className="layout-actions">
          <DeckModeSwitch />
          <div className="layout-switch" role="group" aria-label="View options">
            {(["horizontal", "vertical", "classic"] as const).map((m) => <button key={m} className={layout.mode === m ? "active" : ""} onClick={() => setLayout({ mode: m })}>{m.toUpperCase()}</button>)}
          </div>
          <button className={`fx-strip-toggle${fx ? " active" : ""}`} aria-expanded={fx} onClick={() => setFx((v) => !v)}><span aria-hidden>{fx ? "▾" : "▸"}</span> FX</button>
        </div>
        <PresenceBadge />
        <LinkBar st={st} />
      </header>
      {stale && <div className="remote-stale-banner" role="alert">{c.status === "resyncing" ? "Resynchronising with the master… controls are off until the state is confirmed." : "Connection to the master lost. Controls are off. The master keeps playing. This computer will keep trying to reconnect."}{c.status !== "resyncing" && st.remote.lastError ? ` Last problem: ${st.remote.lastError}${st.remote.attempt ? ` (attempt ${st.remote.attempt})` : ""}.` : ""}</div>}
      <div className="top-tools">{fx && live.engine.hasState() && <div id="fx-bar" className="fx-bar-slot"><Boundary name="FX"><FxBar /></Boundary></div>}</div>
      {live.engine.hasState() ? <Stage mode={layout.mode} remote /> : <div className="remote-waiting">Waiting for the master's state…</div>}
      <section className="remote-lower">
        <PreviewBar />
        <nav className="tabs" role="tablist">
          <button role="tab" aria-selected={tab === "tracks"} className={tab === "tracks" ? "active" : ""} onClick={() => setTab("tracks")}>Find tracks</button>
          <button role="tab" aria-selected={tab === "library"} className={tab === "library" ? "active" : ""} onClick={() => setTab("library")}>Library</button>
          <button role="tab" aria-selected={tab === "audio"} className={tab === "audio" ? "active" : ""} onClick={() => setTab("audio")}>Audio</button>
          <button role="tab" aria-selected={tab === "controllers"} className={tab === "controllers" ? "active" : ""} onClick={() => setTab("controllers")}>Controllers</button>
          {hasLighting && <button role="tab" aria-selected={tab === "lighting"} className={tab === "lighting" ? "active" : ""} onClick={() => setTab("lighting")}>Lighting</button>}
          {hasShows && <button role="tab" aria-selected={tab === "shows"} className={tab === "shows" ? "active" : ""} onClick={() => setTab("shows")}>Shows</button>}
          <button role="tab" aria-selected={tab === "autodj"} className={tab === "autodj" ? "active" : ""} onClick={() => setTab("autodj")}>Auto DJ</button>
        </nav>
        <div className="remote-lower-body"><Boundary name={tab}>{tab === "tracks" ? <TrackFinder /> : tab === "library" ? <RemoteLibraryPanel /> : tab === "audio" ? <RemoteAudioPanel st={st} /> : tab === "controllers" ? <RemoteControllersPanel /> : tab === "lighting" ? <RemoteLightingPanel canEdit={canEditStage} /> : tab === "shows" ? <RemoteShowsPanel canEdit={canEditShows} /> : <AutoDjPanel />}</Boundary></div>
      </section>
      <Notices />
    </div>
  );
}

function ConnectScreen() {
  return (
    <div className="dx dist-connect">
      <div className="dx-startup-panel dc-panel">
        <img className="brand-logo" src={brandLogo} alt="Donkey Billabong DJ" width={800} height={267} draggable={false} />
        <h2>Choose your DJ mode</h2>
        <p className="sub">How would you like to use DonkeyBillabongDJ today? This computer is a Desktop Remote: pick a master below to connect, or switch mode.</p>
        <DistributedSettings variant="screen" />
      </div>
    </div>
  );
}

function RemoteGate({ bridge }: { bridge: DistBridge }) {
  const st = useStatus(bridge);
  if (!st) return <div className="dist-connect"><p className="hint">Loading…</p></div>;
  const p = st.remote.phase;
  const inSession = (p === "live" || p === "resyncing" || p === "retrying") && st.remote.host !== null;
  return inSession ? <RemoteShell st={st} /> : <ConnectScreen />;
}

export function RemoteAppRoot({ bridge }: { bridge: DistBridge }) {
  const bundle = useMemo<RemoteAppBundle>(() => createRemoteApp(bridge), [bridge]);
  useEffect(() => () => bundle.dispose(), [bundle]);
  return (
    <AppContext.Provider value={bundle.app}>
      <RemoteGate bridge={bridge} />
    </AppContext.Provider>
  );
}

