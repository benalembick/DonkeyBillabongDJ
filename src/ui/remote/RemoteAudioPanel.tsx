/** Remote Audio Output (Phase R2A): the Settings → Remote Access section and the compact selector for the DJ Decks page. */
import { useSyncExternalStore } from "react";
import { useApp } from "../context";
import { AUDIO_MODES, MAX_HOST_DELAY_MS, MAX_DEVICE_OFFSET_MS, QUALITY_PRESETS, allowedSources, sourceLabel, type AudioMode, type AudioQuality, type AudioSource } from "../../remote/audio";
import type { AudioView } from "../../remote/RemoteAudioHost";
import type { RemoteBridge, RemoteStatusDto } from "../../remote/bridge";
import { useRemoteStatus } from "./useRemote";

const EMPTY: AudioView = { supported: false, settings: { enabled: false, mode: "host", fallback: "host", hostDelayMs: 0, quality: "balanced" }, listeners: [], live: 0, hostMuted: false, fallbackActive: false, hostDelayMs: 0, error: null };
const none = () => () => undefined;

/** Live audio view from the renderer's RemoteAudioHost (null host in browser mode → an inert view). */
export function useRemoteAudio(): { view: AudioView; host: import("../../remote/RemoteAudioHost").RemoteAudioHost | null } {
  const app = useApp();
  const host = app.remote?.audio ?? null;
  const view = useSyncExternalStore(host ? host.subscribe : none, host ? host.getView : () => EMPTY, () => EMPTY);
  return { view, host };
}

const STATUS_TEXT: Record<AudioView["listeners"][number]["status"], string> = { connecting: "Connecting…", live: "Live", buffering: "Buffering…", reconnecting: "Reconnecting…", ended: "Ended" };

export function RemoteAudioPanel({ st, bridge }: { st: RemoteStatusDto; bridge: RemoteBridge }) {
  const { view, host } = useRemoteAudio();
  const a = st.settings.audio;
  const set = (patch: Partial<typeof a>) => void bridge.configure({ audio: { ...a, ...patch } });
  const deckCount = 4;
  return (
    <div className="remote-audio" data-settings="remote-audio">
      <h4>Remote Audio Output</h4>
      <p className="hint">Listen to the mix — or just the headphone / CUE mix — on a phone, tablet or laptop. The audio is the engine's own output, sent as a live Opus stream; no music files are transferred. Off by default; each device needs its own listening permission.</p>
      {!view.supported && <p className="hint warn">This build cannot create audio streams.</p>}
      <h5 className="remote-sub">1 · Streaming: can phones listen at all?</h5>
      <label className="remote-check"><input type="checkbox" checked={a.enabled} disabled={!view.supported} onChange={(e) => set({ enabled: e.target.checked })} /> Enable remote audio streaming</label>
      <p className="hint">Independent of the output mode below. With this off nothing is tapped or encoded, and no phone can listen whatever the mode says.</p>
      {!st.running && a.enabled && <p className="hint warn">Remote Access is off, so nothing can listen yet.</p>}

      <fieldset className="remote-audio-modes" disabled={!a.enabled}>
        <legend>2 · Host speaker output: what this computer plays</legend>
        {AUDIO_MODES.map((m) => (
          <label key={m.id} className="remote-check" title={m.hint}>
            <input type="radio" name="remote-audio-mode" checked={a.mode === m.id} onChange={() => set({ mode: m.id as AudioMode })} /> <b>{m.label}</b> <span className="hint">{m.hint}</span>
          </label>
        ))}
        <p className="hint">Changing the mode never stops a track, resets a deck, restarts Auto DJ or changes lighting. The mode returns to “Host only” every time the app starts.</p>
      </fieldset>
      {a.enabled && view.hostMuted && <p className="hint warn" role="status">This computer's speakers are muted: {view.live} remote listener{view.live === 1 ? " is" : "s are"} receiving the sound.</p>}
      {a.enabled && view.fallbackActive && <p className="hint" role="status">Remote only is selected but nobody is listening, so this computer's speakers are on.</p>}

      <div className="remote-grid">
        <label>If the last remote listener leaves (Remote only)
          <select value={a.fallback} disabled={!a.enabled} onChange={(e) => set({ fallback: e.target.value as "host" | "muted" })}>
            <option value="host">Switch this computer's speakers back on (safe)</option>
            <option value="muted">Stay muted (silence until someone listens)</option>
          </select>
        </label>
        <label>Default stream quality
          <select value={a.quality} disabled={!a.enabled} onChange={(e) => set({ quality: e.target.value as AudioQuality })}>
            {(Object.keys(QUALITY_PRESETS) as AudioQuality[]).map((q) => <option key={q} value={q}>{QUALITY_PRESETS[q].label} — {QUALITY_PRESETS[q].hint}</option>)}
          </select>
        </label>
        <label>Host speaker delay (Host + remote only): {a.hostDelayMs === 0 ? "off" : `${a.hostDelayMs} ms`}
          <input type="range" min={0} max={MAX_HOST_DELAY_MS} step={5} value={a.hostDelayMs} disabled={!a.enabled || a.mode !== "both"} onChange={(e) => set({ hostDelayMs: Number(e.target.value) })} />
          <span className="hint">Delays only this computer's speakers so they line up with a phone. It also delays what the room hears after you press a button, so leave it at 0 unless you need it. Headphones and recordings are not delayed.</span>
        </label>
      </div>

      <h4>3 · Listening now ({view.listeners.length})</h4>
      <p className="hint">Each phone chooses what it monitors (master mix, headphone/CUE mix, or one deck) separately from the host speakers above. You can also change it here.</p>
      {view.listeners.length === 0 ? <p className="hint">No device is listening.</p> : view.listeners.map((l) => (
        <div key={l.client} className="remote-listener">
          <div className="rl-head">
            <b>{l.name}</b>
            <span className={`remote-pill ${l.status === "live" ? "ok" : l.status === "connecting" ? "idle" : "warn"}`}>{STATUS_TEXT[l.status]}</span>
            <span className="hint">{QUALITY_PRESETS[l.quality].label}</span>
          </div>
          <div className="rl-controls">
            <select aria-label={`Source for ${l.name}`} value={l.source} onChange={(e) => host?.setListener(l.client, { source: e.target.value as AudioSource })}>
              {allowedSources("all", deckCount).map((s) => <option key={s} value={s}>{sourceLabel(s)}</option>)}
            </select>
            <input type="range" aria-label={`Volume for ${l.name}`} title="Volume for this device" min={0} max={1} step={0.01} value={l.volume} onChange={(e) => host?.setListener(l.client, { volume: Number(e.target.value) })} />
            <button className={l.muted ? "danger" : ""} onClick={() => host?.setListener(l.client, { muted: !l.muted })}>{l.muted ? "Unmute" : "Mute"}</button>
            <label className="rl-offset" title="Extra delay added to this device's stream, to line it up with other outputs">
              Delay <input type="number" aria-label={`Extra delay for ${l.name}`} min={0} max={MAX_DEVICE_OFFSET_MS} step={10} value={l.offsetMs} onChange={(e) => host?.setListener(l.client, { offsetMs: Number(e.target.value) })} /> ms
            </label>
            <button onClick={() => host?.disconnectListener(l.client)}>Disconnect</button>
          </div>
          <div className="hint" title="Estimate of the stream's delay up to the device's audio output. It does not include Bluetooth or AirPlay, which usually add 100–300 ms.">
            ≈ {l.latencyMs} ms delay{l.rttMs !== null ? ` · round trip ${l.rttMs} ms` : ""} · {l.kbps} kbps{l.lossPct > 0 ? ` · loss ${l.lossPct}%` : ""}
          </div>
        </div>
      ))}
      <p className="hint">Latency figures are estimates for the network and buffering only. Bluetooth and AirPlay add their own delay, and separate devices are never sample-synchronised: use the delay boxes to line devices up by ear.</p>
      <p className="hint">Security: the audio itself is encrypted (DTLS-SRTP), but the pairing and set-up messages travel over plain HTTP on your local network, so treat it as a trusted-network feature. Only paired devices that you allow below can listen.</p>
    </div>
  );
}

/** Compact output-mode selector for the DJ Decks page. Visible only while remote audio streaming is switched on. */
export function AudioOutputSwitch() {
  const st = useRemoteStatus();
  const { view } = useRemoteAudio();
  const bridge = typeof window !== "undefined" ? window.dbdjDesktop?.remote ?? null : null;
  if (!st || !bridge || !st.settings.audio.enabled || !st.running) return null;
  const a = st.settings.audio;
  return (
    <div className="audio-out-switch" role="group" aria-label="Host speaker output mode">
      <span className="aos-label" title="Host speaker output. Phones can still monitor separately when streaming is on.">OUT</span>
      {AUDIO_MODES.map((m) => (
        <button key={m.id} className={a.mode === m.id ? "active" : ""} title={`${m.label}: ${m.hint}`} aria-pressed={a.mode === m.id} onClick={() => void bridge.configure({ audio: { ...a, mode: m.id } })}>
          {m.id === "host" ? "HOST" : m.id === "remote" ? "REMOTE" : "BOTH"}
        </button>
      ))}
      <span className={`aos-live ${view.live ? "on" : ""}`} title={`${view.live} remote listener${view.live === 1 ? "" : "s"}${view.hostMuted ? " · host speakers muted" : ""}`}>🎧 {view.live}{view.hostMuted ? " · muted" : ""}</span>
    </div>
  );
}
