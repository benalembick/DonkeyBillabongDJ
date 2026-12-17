/** Phone: Audio Output panel — listen to the host's mix (or headphone/CUE mix) on this device. */
import { useSyncExternalStore } from "react";
import { AUDIO_MODES, QUALITY_PRESETS, sourceLabel, type AudioQuality, type AudioSource } from "../audio";
import { useClient } from "./ui";

export function useListener() {
  const c = useClient();
  return { audio: c.audio, s: useSyncExternalStore(c.audio.subscribe, c.audio.getState) };
}

const STATUS: Record<string, string> = { idle: "Not listening", starting: "Starting…", live: "Live", buffering: "Buffering…", reconnecting: "Reconnecting…", error: "Problem" };

export function AudioPanel() {
  const { audio, s } = useListener();
  const a = s.avail;
  const listening = s.status !== "idle" && s.status !== "error";
  const mode = a ? AUDIO_MODES.find((m) => m.id === a.mode)?.label : null;
  const unavailable = !audio.supported() ? "This browser cannot receive live audio." : !a ? "Waiting for the host…" : !a.enabled ? "Audio streaming is turned off on the DJ computer." : a.perm === "off" ? "The host has not allowed this device to listen. Ask them to enable it in Remote Access → Trusted devices." : null;
  const sources: AudioSource[] = a?.sources ?? [];
  const eff = s.latencyMs;
  return (
    <div className="audio-panel">
      <h4>Audio output</h4>
      {unavailable && <p className="muted small" role="status">{unavailable}</p>}
      {!unavailable && (
        <>
          <p className="muted small">Hear the music on this device. Your volume here never changes the host's master volume. Host output mode: <b>{mode}</b>{a?.hostMuted ? " — the host speakers are muted" : ""}.</p>
          <div className="row">
            {listening
              ? <button className="danger" onClick={() => audio.stop()}>Stop listening</button>
              : <button className="primary" onClick={() => void audio.start()}>▶ Start listening</button>}
            <span className={`pill ${s.status === "live" ? "ok" : s.status === "error" ? "bad" : "warn"}`} role="status">{STATUS[s.status]}</span>
          </div>
          {s.error && <p className="muted small warn" role="alert">{s.error}</p>}
          <label className="field">Listen to
            <select value={s.source} onChange={(e) => audio.setSource(e.target.value as AudioSource)}>
              {sources.map((src) => <option key={src} value={src}>{sourceLabel(src)}</option>)}
            </select>
          </label>
          {sources.length === 1 && <p className="muted small">This device may listen to the master mix only.</p>}
          <label className="field">Quality
            <select value={s.quality} onChange={(e) => audio.setQuality(e.target.value as AudioQuality)}>
              {(Object.keys(QUALITY_PRESETS) as AudioQuality[]).map((q) => <option key={q} value={q}>{QUALITY_PRESETS[q].label}</option>)}
            </select>
          </label>
          <p className="muted small">{QUALITY_PRESETS[s.quality].hint}</p>
          <label className="field">Volume (this device only){s.volumeMode === "device" ? " — use the hardware buttons" : ""}
            <input type="range" min={0} max={1} step={0.01} value={s.volume} aria-label="Local volume" onChange={(e) => audio.setVolume(Number(e.target.value))} />
          </label>
          <div className="row">
            <button className={s.muted ? "danger" : "ghost"} aria-pressed={s.muted} onClick={() => audio.setMuted(!s.muted)}>{s.muted ? "🔇 Unmute" : "🔈 Mute"}</button>
            {s.canAirPlay && <button className="ghost" onClick={() => audio.airPlay()}>AirPlay / speakers…</button>}
          </div>
          {s.canPickOutput && s.outputs.length > 1 && (
            <label className="field">Output device
              <select value={s.outputId} onChange={(e) => void audio.setOutput(e.target.value)}>{s.outputs.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select>
            </label>
          )}
          <dl>
            <dt>Estimated delay</dt><dd>{eff === null ? "—" : `≈ ${eff} ms`} <span className="muted">(before your device's own output{s.canAirPlay ? "; AirPlay adds more" : "; Bluetooth adds ~100–300 ms"})</span></dd>
            <dt>Buffer</dt><dd>{s.jitterMs === null ? "—" : `${s.jitterMs} ms`}{s.lossPct > 0 ? ` · lost ${s.lossPct}%` : ""}</dd>
            <dt>Network round trip</dt><dd>{s.rttMs === null ? "—" : `${s.rttMs} ms`}</dd>
            {s.hostMuted && <><dt>Host</dt><dd>muted this listener</dd></>}
          </dl>
          <p className="muted small">Sound plays through whatever output this phone is using: its speaker, wired or Bluetooth headphones. On iPhone/iPad, choose Bluetooth or AirPlay in Control Centre. Audio can sound slightly behind the room, and never exactly in sync with other devices.</p>
        </>
      )}
    </div>
  );
}

/** Top-bar chip while listening: quick mute without leaving the current screen. */
export function ListenChip() {
  const { audio, s } = useListener();
  if (s.status === "idle" || s.status === "error") return null;
  return <button className={`listen-chip ${s.muted ? "muted" : ""}`} onClick={() => audio.setMuted(!s.muted)} aria-label={s.muted ? "Unmute audio" : "Mute audio"} title={`Listening: ${sourceLabel(s.source)} · ${s.status}`}>{s.muted ? "🔇" : "🎧"}{s.status === "live" ? "" : "…"}</button>;
}
