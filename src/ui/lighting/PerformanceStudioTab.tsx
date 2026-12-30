import { useEffect, useMemo, useState } from "react";
import { useApp } from "../context";
import type { CombinedSession } from "../../lighting/integration/types";
import { CombinedRecordingPanel, SessionTimeline } from "./DjIntegrationPanels";

export function PerformanceStudioTab() {
  const { combinedRecorder: combined, mixRecorder, platform } = useApp(); const [, redraw] = useState(0); const sessions = combined.sessions(); const [selected, setSelected] = useState<string | null>(sessions[0]?.id ?? null); const [audioUrl, setAudioUrl] = useState<string | null>(null); const [error, setError] = useState("");
  useEffect(() => combined.on("change", () => redraw((x) => x + 1)), [combined]); const session = sessions.find((x) => x.id === selected) ?? null;
  useEffect(() => { let url: string | null = null, cancelled = false; setAudioUrl(null); setError(""); if (session?.audio.kind === "file" && session.audio.path) void platform.readAudio(session.audio.path).then((data) => { if (cancelled) return; url = URL.createObjectURL(new Blob([data], { type: "audio/wav" })); setAudioUrl(url); }).catch((e) => setError(String(e))); return () => { cancelled = true; if (url) URL.revokeObjectURL(url); }; }, [platform, session?.id]);
  return <div className="l6-performance"><div className="lx-toolbar"><b>AUDIO-VISUAL PERFORMANCE STUDIO</b><span className="hint">Audio, semantic DJ events and lighting takes · lighting replay defaults to isolated preview</span><span className="lx-spacer"/><button onClick={() => mixRecorder.reveal()}>Recording folder</button></div><div className="l6-performance-grid"><section><CombinedRecordingPanel /><h3>Performance library</h3>{sessions.map((s) => <button key={s.id} className={`l6-performance-item ${selected === s.id ? "active" : ""}`} onClick={() => setSelected(s.id)}><b>{s.name}</b><small>{Math.round(s.durationMs / 1000)}s · {s.audio.kind === "file" ? "master WAV" : "event-only"} · {s.events.length} events · {s.lightingShowId ? "lighting take" : "no lighting"}</small></button>)}{!sessions.length && <p className="hint">Record a performance above to create one.</p>}</section><section>{session ? <><PerformanceReview session={session} audioUrl={audioUrl} error={error} onReplay={() => combined.replay(session.id)} onPause={() => combined.pauseReplay()} onStop={() => combined.stopReplay()} onSeek={(ms) => combined.seekReplay(session.id, ms)}/><SessionDetail session={session} onDeleted={() => setSelected(null)} /></> : <p className="hint">Select a performance.</p>}</section></div></div>;
}

/** The DJ timeline of one recording, and the only place to delete it. */
function SessionDetail({ session, onDeleted }: { session: CombinedSession; onDeleted: () => void }) {
  const { combinedRecorder } = useApp();
  return (
    <>
      <SessionTimeline s={session} />
      <button onClick={() => { if (window.confirm(`Delete the combined timeline “${session.name}”? Its WAV and lighting show are kept.`)) { combinedRecorder.remove(session.id); onDeleted(); } }}>Delete this recording</button>
    </>
  );
}

function PerformanceReview({ session, audioUrl, error, onReplay, onPause, onStop, onSeek }: { session: CombinedSession; audioUrl: string | null; error: string; onReplay: () => unknown; onPause: () => void; onStop: () => void; onSeek: (ms: number) => void }) {
  const kinds = useMemo(() => [...new Set(session.events.map((x) => x.kind))], [session]);
  return <><h2>{session.name}</h2><p>{new Date(session.createdAt).toLocaleString()} · {session.audio.kind === "file" ? "Recorded audience master (headphone cue excluded)" : "Legacy/event-only recording"}</p>{audioUrl ? <audio controls src={audioUrl} onPlay={() => onReplay()} onPause={onPause} onSeeked={(e) => onSeek(e.currentTarget.currentTime * 1000)} onEnded={onStop}/> : session.audio.kind === "file" ? <p className="hint">{error || "Loading WAV…"}</p> : null}<div className="l6-replay-controls"><button onClick={() => onReplay()}>Play lighting preview</button><button onClick={onPause}>Pause</button><button onClick={onStop}>Stop</button></div><div className="l6-timeline" aria-label="Recorded event timeline">{session.events.map((e, i) => <i key={i} style={{ left: `${Math.min(100, e.at / Math.max(1, session.durationMs) * 100)}%` }} title={`${(e.at / 1000).toFixed(2)}s · ${e.kind}${e.detail ? ` · ${e.detail}` : ""}`}/>)}</div><div className="l6-review-stats"><div><b>{session.events.length}</b><small>DJ / lighting markers</small></div><div><b>{session.sync.length}</b><small>monotonic sync points</small></div><div><b>{session.pauses.length}</b><small>recording pauses</small></div></div><h3>Recorded actions</h3><p>{kinds.join(" · ") || "No semantic DJ events"}</p><small className="hint">Seeking maps audio time to the nearest recorded lighting beat. Physical output is never armed by replay. Offline video export is deferred: reliable muxed export needs an approved media/rendering dependency.</small></>;
}
