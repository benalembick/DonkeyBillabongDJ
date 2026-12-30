/**
 * Desktop Remote: audio monitoring and preview. Two different things, kept visibly apart:
 *   LISTEN  - a copy of the master's programme (or its headphone cue mix), streamed live, for monitoring on this computer.
 *   PREVIEW - a track from the master's library played on this computer only; it is not the programme and nobody else hears it.
 * The master keeps generating and outputting its audio exactly as before; nothing here can stop or alter it.
 */
import { useEffect, useState } from "react";
import { useApp } from "../context";
import type { RemoteLive } from "../../distributed/live/client";
import { BUFFER_PRESETS, type MonitorMode, type MonitorState, type PreviewState } from "../../distributed/audio/monitor-types";
import type { DistStatusDto } from "../../distributed/bridge";

const useLive = (): RemoteLive => (useApp() as unknown as { remote: { live: RemoteLive } }).remote.live;
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export function useMonitor(live: RemoteLive): MonitorState {
  const [s, setS] = useState<MonitorState>(live.monitor.state());
  useEffect(() => live.monitor.on("change", setS), [live]);
  useEffect(() => { void live.monitor.refresh(); }, [live]);
  return s;
}
export function usePreview(live: RemoteLive): PreviewState {
  const [s, setS] = useState<PreviewState>(live.preview.state());
  useEffect(() => live.preview.on("change", setS), [live]);
  return s;
}

/** The bar shown whenever a preview exists, anywhere in the console, so it cannot be mistaken for programme audio. */
export function PreviewBar() {
  const live = useLive(); const p = usePreview(live); const m = useMonitor(live);
  useEffect(() => { live.preview.setOutput(m.volume, m.muted, m.outputId); }, [live, m.volume, m.muted, m.outputId]);
  if (p.status === "idle") return null;
  return (
    <div className="preview-bar" role="region" aria-label="Track preview">
      <span className="preview-tag" title="Plays on this computer only. It is not the programme and does not touch the master's decks or output.">PREVIEW · THIS COMPUTER ONLY</span>
      <b className="preview-title">{p.title || "…"}</b>
      {(p.status === "downloading" || p.status === "decoding") && <span className="hint">{p.status === "downloading" ? `downloading ${Math.round(p.progress * 100)}%` : "decoding…"}</span>}
      {(p.status === "playing" || p.status === "paused" || p.status === "ready") && (
        <>
          <button className="tiny" onClick={() => (p.status === "playing" ? live.preview.pause() : live.preview.play())} aria-label={p.status === "playing" ? "Pause preview" : "Play preview"}>{p.status === "playing" ? "❚❚" : "▶"}</button>
          <input type="range" min={0} max={Math.max(1, p.duration)} step={0.5} value={p.position} onChange={(e) => live.preview.seek(Number(e.target.value))} aria-label="Preview position" />
          <span className="hint">{mmss(p.position)} / {mmss(p.duration)}</span>
        </>
      )}
      {p.status === "error" && <span className="remote-warn">{p.error}</span>}
      <button className="tiny" onClick={() => live.preview.stop()}>Close preview</button>
    </div>
  );
}

const MODE_LABEL: Record<MonitorMode, string> = { off: "Off", master: "Master output", cue: "Headphone cue", both: "Master + cue" };

function Stat({ label, value, warn }: { label: string; value: string; warn?: boolean }) { return <div className={`ms-stat${warn ? " warn" : ""}`}><span>{label}</span><b>{value}</b></div>; }

export function RemoteAudioPanel({ st }: { st: DistStatusDto }) {
  const live = useLive(); const m = useMonitor(live); const mon = live.monitor;
  const a = m.available;
  const sameComputer = !!st.remote.host && st.remote.host.device === st.hostName;
  const can = (mode: MonitorMode): string | null => {
    if (!live.link.isLive()) return "Not connected to the master";
    if (!a) return "Checking what the master offers…";
    if (!a.enabled) return "The master has monitoring switched off (its Settings → Distributed DJ)";
    if (mode === "master") return a.sources.includes("master") ? null : "This device may not listen";
    if (mode === "cue") return a.sources.includes("cue") ? null : "The master has no separate headphone (cue) output, or this device may not hear it";
    if (mode === "both") return a.sources.includes("master") && a.sources.includes("cue") ? null : "Needs both the master mix and a cue output";
    return null;
  };
  return (
    <div className="ra">
      <p className="ra-note"><b>The master's audio is generated and played by the master.</b> Here you can listen to a <em>copy</em> of it (or of its headphone cue mix) on this computer. Stopping, muting or losing this stream never affects what the master plays.</p>
      {sameComputer && <p className="remote-warn">This looks like the same computer as the master. Listening here would play the programme twice (and can feed back through speakers). Use headphones, or leave monitoring off.</p>}
      {m.reason && <p className="remote-warn">{m.reason}</p>}
      <fieldset className="ra-modes"><legend>Listen to</legend>
        {(["off", "master", "cue", "both"] as const).map((mode) => { const why = mode === "off" ? null : can(mode); return (
          <label key={mode} className={why ? "disabled" : ""} title={why ?? undefined}><input type="radio" name="monmode" checked={m.mode === mode} disabled={!!why} onChange={() => void mon.setMode(mode)} /> {MODE_LABEL[mode]}{why && mode !== "off" ? <span className="hint"> — {why}</span> : null}</label>
        ); })}
      </fieldset>
      <div className="ra-row">
        <label>Output device <select value={m.outputId} onChange={(e) => void mon.setOutput(e.target.value)} disabled={!m.canPickOutput} onFocus={() => void mon.refreshOutputs()}><option value="default">System default</option>{m.outputs.filter((o) => o.id !== "default").map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select></label>
        <label>Volume <input type="range" min={0} max={1} step={0.01} value={m.volume} onChange={(e) => mon.setVolume(Number(e.target.value))} aria-label="Monitoring volume" /></label>
        <button className={m.muted ? "active" : ""} aria-pressed={m.muted} onClick={() => mon.setMuted(!m.muted)}>{m.muted ? "Unmute here" : "Mute here"}</button>
        <span className="hint">Mute and volume only change this computer's playback.</span>
      </div>
      <div className="ra-row">
        <label>Buffer <select value={m.bufferPreset} onChange={(e) => { if (e.target.value !== "custom") mon.setBuffer(e.target.value as keyof typeof BUFFER_PRESETS); }}>{(Object.keys(BUFFER_PRESETS) as (keyof typeof BUFFER_PRESETS)[]).map((k) => <option key={k} value={k}>{BUFFER_PRESETS[k].label}</option>)}<option value="custom">Custom</option></select></label>
        <label>Jitter buffer target <input type="range" min={0} max={500} step={10} value={m.buffer.targetMs} onChange={(e) => mon.setBuffer({ quality: m.buffer.quality, targetMs: Number(e.target.value) })} aria-label="Jitter buffer target" /> {m.buffer.targetMs} ms</label>
        <span className="hint">{m.bufferPreset !== "custom" ? BUFFER_PRESETS[m.bufferPreset].hint : "Higher is safer on poor networks and adds delay."}</span>
      </div>
      {m.streams.length === 0 && m.mode === "off" && <p className="hint">Monitoring is off. Nothing is being sent to this computer.</p>}
      {m.streams.map((s) => (
        <section key={s.id} className={`ra-stream st-${s.status}`} aria-label={`${s.source} stream`}>
          <h4>{s.source === "master" ? "Master output" : "Headphone cue"} <span className={`link-chip ${s.status === "live" ? "ok" : s.status === "error" ? "bad" : "warn"}`}>{s.status.toUpperCase()}</span></h4>
          {s.error && <p className="remote-warn">{s.error}{s.attempts ? ` (attempt ${s.attempts})` : ""}</p>}
          <div className="ms-grid">
            <Stat label="Est. delay" value={s.stats.latencyMs === null ? "–" : `${s.stats.latencyMs} ms`} />
            <Stat label="Network RTT" value={s.stats.rttMs === null ? "–" : `${s.stats.rttMs} ms`} />
            <Stat label="Jitter buffer" value={s.stats.jitterBufferMs === null ? "–" : `${s.stats.jitterBufferMs} ms`} />
            <Stat label="Bandwidth" value={`${s.stats.kbps} kbps (avg ${s.stats.avgKbps})`} />
            <Stat label="Packet loss" value={`${s.stats.lossPct}%`} warn={s.stats.lossPct > 2} />
            <Stat label="Concealed" value={`${s.stats.concealedPct}%`} warn={s.stats.concealedPct > 3} />
            <Stat label="Underruns" value={String(s.stats.underruns)} warn={s.stats.underruns > 0} />
            <Stat label="Dropouts" value={String(s.stats.dropouts)} warn={s.stats.dropouts > 0} />
            <Stat label="Received" value={`${(s.stats.bytes / 1048576).toFixed(2)} MB`} />
          </div>
        </section>
      ))}
      <p className="hint">Delay is an <b>estimate</b> from measured network round trip, jitter buffer and packet time; it is not an acoustic measurement. Monitoring is for listening, not for beatmatching against the master's speakers.</p>
    </div>
  );
}
