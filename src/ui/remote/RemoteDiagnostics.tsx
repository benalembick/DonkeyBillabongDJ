/** Desktop Remote Access diagnostics (Phase R2.1): per-device control and audio measurements, kept apart, plus export. */
import { useEffect, useState } from "react";
import { audioHealth, buildReport, controlHealth, type DiagnosticReport, type Health, type ReportDevice } from "../../remote/diag";
import { QUALITY_PRESETS, estimateLatencyMs } from "../../remote/audio";
import type { RemoteBridge, RemoteStatusDto } from "../../remote/bridge";
import { useRemoteAudio } from "./RemoteAudioPanel";

const ms = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `${Math.round(v)} ms`);
const Pill = ({ h }: { h: Health }) => <span className={`remote-pill ${h === "good" ? "ok" : h === "unknown" ? "idle" : "warn"}`}>{h}</span>;

export function RemoteDiagnostics({ st, bridge }: { st: RemoteStatusDto; bridge: RemoteBridge }) {
  const { view } = useRemoteAudio();
  const [m, setM] = useState<{ appVersion: string; platform: string; cpuPercent: number | null } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => { let alive = true; const poll = () => void bridge.metrics().then((x) => alive && setM(x)).catch(() => undefined); poll(); const t = setInterval(poll, 4000); return () => { alive = false; clearInterval(t); }; }, [bridge]);

  const make = (): DiagnosticReport => {
    const now = Date.now();
    const devices: ReportDevice[] = st.devices.map((d) => {
      const c = st.clients.find((x) => x.deviceId === d.id);
      const l = c ? view.listeners.find((x) => x.client === c.id) : undefined;
      return {
        name: d.name, profile: d.profile, audioPermission: d.audio, connected: !!c,
        server: { rttMs: c?.rtt ?? null, processingMedianMs: c?.diag.processingMedianMs ?? null, connectedForSec: c ? Math.round((now - c.connectedSince) / 1000) : null, reconnects: c?.diag.reconnects ?? 0, heartbeatAgeMs: c?.diag.heartbeatAgeMs ?? null },
        remote: c?.diag.remote ?? null,
        audioHost: l ? { status: l.status, source: l.source, quality: l.quality, kbps: l.kbps, bitrate: l.bitrate, lossPct: l.lossPct, jitterMs: l.phoneJitterMs, concealedPct: l.concealedPct, estimatedDelayMs: l.latencyMs, offsetMs: l.offsetMs } : null,
      };
    });
    return buildReport({
      generatedAt: new Date(now).toISOString(),
      app: { version: m?.appVersion ?? "unknown", platform: m?.platform ?? "unknown" },
      server: { running: st.running, port: st.running ? st.port : null, interface: st.address?.iface ?? null, transport: "http+ws (not encrypted); WebRTC media encrypted", messagesIn: st.stats.messagesIn, messagesOut: st.stats.messagesOut, rejected: st.stats.rejected, droppedTicks: st.stats.droppedTicks, locked: st.locked },
      audio: { enabled: st.settings.audio.enabled, mode: st.settings.audio.mode, quality: st.settings.audio.quality, fallback: st.settings.audio.fallback, hostSpeakersMuted: view.hostMuted, liveListeners: view.live, hostDelayMs: view.hostDelayMs },
      hostCpu: m?.cpuPercent == null ? null : { appPercent: m.cpuPercent, note: "Whole Electron app (all processes) since the last sample, not just streaming. Compare with and without a listener to estimate streaming cost." },
      devices,
    });
  };
  const text = () => JSON.stringify(make(), null, 2);
  const save = () => {
    try {
      const url = URL.createObjectURL(new Blob([text()], { type: "application/json" }));
      const a = document.createElement("a"); a.href = url; a.download = `dbdj-remote-diagnostics-${new Date().toISOString().replace(/[:.]/g, "-")}.json`; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000); setNote("Saved to your Downloads folder.");
    } catch { setNote("Could not save the file."); }
  };
  const copy = async () => { try { await navigator.clipboard.writeText(text()); setNote("Copied to the clipboard."); } catch { setNote("Clipboard unavailable."); } };

  return (
    <details className="remote-diag" data-settings="remote-diagnostics">
      <summary>Connection, audio and security diagnostics</summary>
      <ul>
        <li>Server: {st.running ? `listening on ${st.url}` : "stopped"}{st.address ? ` (interface “${st.address.iface}”)` : ""}. Only this one interface is open.</li>
        <li>Host app state feed: {st.rendererReady ? "ready" : "waiting for the app"} · messages in / out: {st.stats.messagesIn} / {st.stats.messagesOut} · rejected: {st.stats.rejected} · dropped meter frames: {st.stats.droppedTicks}</li>
        <li>Whole-app CPU: {m?.cpuPercent == null ? "not measurable" : `${m.cpuPercent}%`} <span className="hint">(all of the app, not only streaming)</span></li>
      </ul>
      {st.clients.length === 0 ? <p className="hint">No device is connected, so there are no per-device measurements.</p> : st.clients.map((c) => {
        const r = c.diag.remote;
        const l = view.listeners.find((x) => x.client === c.id);
        const ch = r ? controlHealth({ rttMedianMs: r.control.rttMedianMs, jitterMs: r.control.jitterMs, heartbeatAgeMs: c.diag.heartbeatAgeMs }) : controlHealth({ rttMedianMs: c.rtt, jitterMs: null, heartbeatAgeMs: c.diag.heartbeatAgeMs });
        const ah = l ? audioHealth({ status: l.status === "live" ? "live" : l.status === "buffering" ? "buffering" : l.status === "reconnecting" ? "reconnecting" : "connecting", lossPct: l.lossPct, concealedPct: l.concealedPct, jitterBufferMs: l.phoneJitterMs }) : "unknown";
        return (
          <div key={c.id} className="remote-diag-device">
            <div className="rl-head"><b>{c.name}</b> <span className="hint">{c.ip}{r ? ` · ${r.browser.name} ${r.browser.version} on ${r.browser.os}${r.view.standalone ? " (Home Screen)" : ""}` : ""}</span></div>
            <div className="rd-cols">
              <div>
                <h5>Control connection <Pill h={ch} /></h5>
                <ul>
                  <li>Round trip: host {ms(c.rtt)}{r ? ` · phone median ${ms(r.control.rttMedianMs)}, jitter ${ms(r.control.jitterMs)}` : ""}</li>
                  <li>Command to acknowledgement: {r ? `${ms(r.control.ackMedianMs)} median, ${ms(r.control.ackP95Ms)} slowest 5% (${r.control.acks} sent${r.control.ackFailures ? `, ${r.control.ackFailures} failed` : ""})` : "—"} · host processing {ms(c.diag.processingMedianMs)}</li>
                  <li>Host state age on the phone: {r ? ms(r.control.propagationMs) : "—"} <span className="hint">(approximate)</span></li>
                  <li>Reconnections: {c.diag.reconnects} · last heartbeat {ms(c.diag.heartbeatAgeMs)} ago{r && !r.visible ? " · page in background" : ""}</li>
                </ul>
              </div>
              <div>
                <h5>Audio stream <Pill h={ah} /></h5>
                {l ? (
                  <ul>
                    <li>{l.status} · {QUALITY_PRESETS[l.quality].label} · {l.kbps} kbps (target {Math.round(l.bitrate / 1000)})</li>
                    <li>Packet loss {l.lossPct}% · concealed {l.concealedPct}% · jitter buffer {ms(l.phoneJitterMs)}{r?.audio ? ` · ${r.audio.stalls} stall${r.audio.stalls === 1 ? "" : "s"}` : ""}</li>
                    <li>Estimated delay ≈ {estimateLatencyMs({ ptime: QUALITY_PRESETS[l.quality].ptime, rttMs: l.rttMs, jitterMs: l.phoneJitterMs, offsetMs: l.offsetMs })} ms <span className="hint">(excludes the phone's output; Bluetooth/AirPlay add more)</span></li>
                  </ul>
                ) : <p className="hint">Not listening.</p>}
              </div>
            </div>
            {r && <p className="hint">Browser features: {Object.entries(r.caps).map(([k, v]) => `${v ? "✓" : "✗"} ${k}`).join(" · ")}</p>}
          </div>
        );
      })}
      <div className="remote-actions">
        <button onClick={save}>Save diagnostic report…</button>
        <button onClick={() => void copy()}>Copy report</button>
        {note && <span className="hint" role="status">{note}</span>}
      </div>
      <p className="hint">The report holds measurements and feature flags only: no tokens, PINs, file paths or audio.</p>
      <ul>
        <li>Transport: plain HTTP + WebSocket (no TLS). The audio stream is encrypted (DTLS-SRTP), but pairing and set-up travel unencrypted on your local network. Pairing needs a one-time code; sessions are revocable and expire.</li>
        <li>Windows: if a phone cannot connect, allow Donkey Billabong DJ on <b>Private</b> networks in Windows Defender Firewall (audio also needs inbound UDP). macOS: allow incoming connections when asked.</li>
      </ul>
    </details>
  );
}
