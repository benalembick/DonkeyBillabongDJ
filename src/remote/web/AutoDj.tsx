import { useEffect, useState } from "react";
import type { CollectionSummary, RemoteTrack } from "../protocol";
import { AutoMonitor } from "./Waveform";
import { Art, Toast, fmtTime, useCan, useClient, useRemote, useToast } from "./ui";

export function AutoDj() {
  const s = useRemote();
  const c = useClient();
  const canView = useCan("autodj.view");
  const canCtl = useCan("autodj.control");
  const [toast, say] = useToast();
  const [cols, setCols] = useState<CollectionSummary[]>([]);
  const [pl, setPl] = useState("");
  const [confirmStop, setConfirmStop] = useState(false);
  const a = s.remote?.autodj;
  const canBrowse = s.caps.includes("library.browse");
  useEffect(() => { if (canBrowse && canCtl) void c.collectionList().then((l) => { const pls = l.items.filter((x) => x.kind === "playlist").map((x) => ({ id: x.id.replace(/^pl:/, ""), kind: "playlist" as const, name: x.name, count: x.count ?? 0 })); setCols(pls); setPl((p) => p || pls[0]?.id || ""); }).catch(() => undefined); }, [c, canBrowse, canCtl]);
  useEffect(() => { if (!confirmStop) return; const t = setTimeout(() => setConfirmStop(false), 4000); return () => clearTimeout(t); }, [confirmStop]);
  if (!a || !s.remote) return <div className="empty-state">Waiting for the DJ computer…</div>;
  if (!canView) return <div className="empty-state">This device cannot view Auto DJ.</div>;

  const run = async (p: Promise<{ ok: boolean; reason?: string }>) => { const r = await p; if (!r.ok) say(r.reason ?? "Not accepted"); };
  const deckLetter = "ABCD"[a.deck] ?? "A";
  const on = a.status !== "OFF";
  const locked = a.queueLocked || a.prepared;
  const transitioning = a.status === "TRANSITIONING";
  const nextTrack = a.upcoming[0];
  const warn = a.message && /pause|blocked|could not|missing|reconnect|leave|wait/i.test(a.message) ? a.message : null;

  const row = (t: RemoteTrack, i: number) => (
    <li key={`${t.id}-${i}`} className="qrow">
      <span className="qn">{i + 1}</span>
      <Art id={t.art} size={36} />
      <span className="ti"><b>{t.title}</b><small>{t.artist}{t.bpm ? ` · ${Math.round(t.bpm)} BPM` : ""}{t.camelot ? ` · ${t.camelot}` : ""}</small></span>
      {canCtl && !locked && (
        <span className="qa">
          <button aria-label="Play next" title="Play next" disabled={i === 0 || transitioning} onClick={() => void run(c.autodj("queue.playNext", { index: i, expect: t.id }))}>⤒</button>
          <button aria-label="Move up" disabled={i === 0 || transitioning} onClick={() => void run(c.autodj("queue.move", { index: i, to: i - 1, expect: t.id }))}>↑</button>
          <button aria-label="Move down" disabled={i >= a.upcoming.length - 1 || transitioning} onClick={() => void run(c.autodj("queue.move", { index: i, to: i + 1, expect: t.id }))}>↓</button>
          <button aria-label="Remove" className="danger" disabled={transitioning} onClick={() => void run(c.autodj("queue.remove", { index: i, expect: t.id }))}>✕</button>
        </span>
      )}
    </li>
  );

  return (
    <div className="autodj">
      <div className={`adj-status ${a.status.toLowerCase()}`}>
        <b>{a.status === "OFF" ? "Auto DJ is off" : a.status === "ACTIVE" ? "Auto DJ running" : a.status === "PAUSED" ? "Auto DJ paused" : "Transitioning"}</b>
        {on && <span className="muted"> · playing on deck {deckLetter}</span>}
        <div className="muted small">{a.message}</div>
      </div>
      {warn && <div className="warnbox" role="alert">⚠ {warn}</div>}
      {a.prepared && <div className="infobox">A prepared event stage is running. Its queue is locked and cannot be edited remotely.</div>}

      <h4>Now playing</h4>
      {a.current ? (
        <div className="now"><Art id={a.current.art} size={64} /><div className="ti"><b>{a.current.title}</b><small>{a.current.artist}</small>{a.nextSeconds !== null && !transitioning && <small className="muted">Next change in {fmtTime(a.nextSeconds)}</small>}</div></div>
      ) : <p className="muted">Nothing queued.</p>}
      {transitioning && a.transition && (
        <div className="trans" aria-label="Transition progress">
          <div className="muted small">Deck {"ABCD"[a.transition.outDeck]} → deck {"ABCD"[a.transition.inDeck]} · {a.plan?.kind ?? "mix"} · {Math.round(a.transition.seconds)} s</div>
          <div className="tbar"><i style={{ width: `${a.transition.progress * 100}%` }} /></div>
        </div>
      )}
      {!transitioning && a.plan && <div className="muted small">Planned: {a.plan.kind}{a.plan.seconds ? ` over ${Math.round(a.plan.seconds)} s` : ""}{a.preparing ? " · loading next track…" : nextTrack ? " · ready" : ""}</div>}

      {on && <AutoMonitor />}

      <div className="adj-ctl">
        {!on && a.current && <button className="primary" disabled={!canCtl} onClick={() => void run(c.autodj("restart"))}>Restart</button>}
        {!on && canBrowse && (
          <span className="startrow">
            <select value={pl} onChange={(e) => setPl(e.target.value)} aria-label="Playlist to start from"><option value="">Choose a playlist…</option>{cols.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.count})</option>)}</select>
            <button className="primary" disabled={!canCtl || !pl} onClick={() => void run(c.autodj("start", { playlist: pl }))}>Start</button>
          </span>
        )}
        {a.status === "PAUSED" && <button className="primary" disabled={!canCtl} onClick={() => void run(c.autodj("resume"))}>Resume</button>}
        {(a.status === "ACTIVE" || transitioning) && <button disabled={!canCtl} onClick={() => void run(c.autodj("pause"))}>Pause</button>}
        {a.status === "ACTIVE" && <button disabled={!canCtl || a.preparing || !nextTrack} onClick={() => void run(c.autodj("skip"))}>Skip to next</button>}
        {on && (confirmStop
          ? <><button className="danger" onClick={() => { setConfirmStop(false); void run(c.autodj("stop", { confirm: true })); }}>Confirm stop</button><button className="ghost" onClick={() => setConfirmStop(false)}>Cancel</button></>
          : <button className="danger" disabled={!canCtl} onClick={() => setConfirmStop(true)}>Stop Auto DJ</button>)}
      </div>
      {on && confirmStop && <p className="small muted">Stopping hands control back to you. The track keeps playing but no automatic transition will happen.</p>}

      <h4>Up next ({a.upcomingTotal}{a.upcomingTotal > a.upcoming.length ? `, showing ${a.upcoming.length}` : ""})</h4>
      {a.upcoming.length ? <ol className="queue">{a.upcoming.map(row)}</ol> : <p className="muted">The queue is empty. Add tracks from the Library.</p>}
      <p className="muted small">Mode: {[a.mode.shuffle && "shuffle", a.mode.keyAware && "key-aware", a.mode.repeat && "repeat"].filter(Boolean).join(", ") || "in order"} · Auto DJ uses decks A and B; C and D stay manual.</p>
      <Toast text={toast} />
    </div>
  );
}
