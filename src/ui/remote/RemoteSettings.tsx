/** Settings → Remote Access: enable, address / QR, pairing PIN, approvals, devices, lock, diagnostics. */
import { useEffect, useMemo, useState } from "react";
import qrcode from "qrcode-generator";
import { useRemoteBridge, useRemoteStatus } from "./useRemote";
import type { RemoteBridge, RemoteDeviceDto } from "../../remote/bridge";
import { PROFILES } from "../../remote/protocol";
import { openHelp } from "../help/helpNav";
import { RemoteAudioPanel } from "./RemoteAudioPanel";
import "./remote.css";

/** Black-on-white SVG QR for `text` (generated locally; nothing is sent anywhere). */
export function QrSvg({ text, size = 176 }: { text: string; size?: number }) {
  const svg = useMemo(() => {
    const qr = qrcode(0, "M");
    qr.addData(text);
    qr.make();
    const n = qr.getModuleCount(), q = 3;
    let d = "";
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + q} ${r + q}h1v1h-1z`;
    return { d, dim: n + q * 2 };
  }, [text]);
  return (
    <svg className="remote-qr" role="img" aria-label="Pairing QR code" width={size} height={size} viewBox={`0 0 ${svg.dim} ${svg.dim}`} shapeRendering="crispEdges">
      <rect width={svg.dim} height={svg.dim} fill="#fff" />
      <path d={svg.d} fill="#000" />
    </svg>
  );
}

function ago(ms: number): string {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

export function RemoteSettings() {
  const bridge = useRemoteBridge();
  const st = useRemoteStatus();
  const [, tick] = useState(0);
  const [port, setPort] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [profile, setProfile] = useState("full");
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t); }, []);
  useEffect(() => { if (st) setPort(String(st.port)); }, [st?.port]);

  if (!bridge) {
    return (
      <fieldset data-settings="remote">
        <legend>REMOTE ACCESS</legend>
        <p className="hint">Remote Access (control from a phone or tablet on your network) is part of the desktop app. It is not available in a browser.</p>
      </fieldset>
    );
  }
  if (!st) return <fieldset data-settings="remote"><legend>REMOTE ACCESS</legend><p className="hint">Loading…</p></fieldset>;

  const run = async (fn: (b: RemoteBridge) => Promise<unknown>) => { setBusy(true); try { await fn(bridge); } finally { setBusy(false); } };
  const pin = st.pairing && st.pairing.expiresAt > Date.now() ? st.pairing : null;
  const left = pin ? Math.max(0, Math.round((pin.expiresAt - Date.now()) / 1000)) : 0;
  const copy = async () => { if (!st.url) return; try { await navigator.clipboard.writeText(st.url); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* clipboard blocked */ } };
  const portChanged = Number(port) !== st.port;

  return (
    <fieldset data-settings="remote" className="remote-settings">
      <legend>REMOTE ACCESS</legend>
      <p className="hint">Control your decks, mixer, library and Auto DJ from a phone or tablet on the same network. Off by default. Nothing leaves your network, and the music keeps playing from this computer whatever the phone does. <button className="link" onClick={() => openHelp("remote")}>Read the guide</button></p>

      <label className="remote-row">
        <input type="checkbox" checked={st.running} disabled={busy} onChange={(e) => void run((b) => b.enable(e.target.checked))} />
        <b>Enable Remote Access</b>
        <span className={`remote-pill ${st.running ? (st.locked ? "warn" : "ok") : st.error ? "warn" : "idle"}`}>{st.running ? (st.locked ? "Running — remote control LOCKED" : "Running") : st.error ? "Not running" : "Off"}</span>
      </label>
      {st.error && (
        <div className="remote-error" role="alert">
          {st.error}
          {st.suggestedPort && <> <button disabled={busy} onClick={() => void run((b) => b.configure({ port: st.suggestedPort! }).then(() => b.enable(true)))}>Use port {st.suggestedPort}</button></>}
        </div>
      )}

      <div className="remote-grid">
        <label>Network connection
          <select value={st.settings.iface ?? ""} disabled={busy} onChange={(e) => void run((b) => b.configure({ iface: e.target.value || null }))}>
            <option value="">Automatic (best Wi-Fi / Ethernet)</option>
            {st.addresses.map((a) => <option key={`${a.iface}-${a.address}`} value={a.address}>{a.label}{a.virtual ? " (virtual?)" : ""}</option>)}
          </select>
        </label>
        <label>Port
          <span className="remote-port">
            <input type="number" min={1024} max={65535} value={port} onChange={(e) => setPort(e.target.value)} />
            <button disabled={busy || !portChanged} onClick={() => void run((b) => b.configure({ port: Number(port) }))}>Apply</button>
          </span>
        </label>
      </div>
      {!st.addresses.length && <p className="hint warn">No Wi-Fi or Ethernet connection with a local address was found.</p>}

      {st.running && st.url && (
        <div className="remote-connect">
          <div>
            <div className="remote-url" title="Open this address on the phone">{st.url}</div>
            <div className="remote-actions">
              <button onClick={() => void copy()}>{copied ? "Copied" : "Copy address"}</button>
              <button onClick={() => void bridge.newPairing(profile).then(() => undefined)}>Pair a new device…</button>
              <button onClick={() => void bridge.openHere()}>Open here</button>
            </div>
            <label className="remote-profile">New devices get
              <select value={profile} onChange={(e) => setProfile(e.target.value)}>{PROFILES.map((p) => <option key={p.id} value={p.id}>{p.label} — {p.description}</option>)}</select>
            </label>
            <p className="hint">This is plain HTTP on your local network. It is not encrypted: anyone who can see your Wi-Fi traffic could read it. Only pair on a network you trust.</p>
          </div>
          {pin ? (
            <div className="remote-pair" aria-live="polite">
              <QrSvg text={pin.url} />
              <div className="remote-pin" aria-label={`Pairing PIN ${pin.pin.split("").join(" ")}`}>{pin.pin.slice(0, 3)} {pin.pin.slice(3)}</div>
              <div className="hint">Scan with the phone camera, then type this PIN. Single use, expires in {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}.</div>
              <button onClick={() => void bridge.cancelPairing()}>Cancel pairing</button>
            </div>
          ) : <div className="remote-pair idle"><p className="hint">Press “Pair a new device…” to show a QR code and one-time PIN.</p></div>}
        </div>
      )}

      {st.approvals.length > 0 && (
        <div className="remote-approvals" role="alert">
          <b>Devices asking for access</b>
          {st.approvals.map((a) => (
            <div key={a.id} className="remote-approval">
              <span>“{a.name}” from {a.ip}</span>
              <button onClick={() => void bridge.approve(a.id, true, profile)}>Allow</button>
              <button onClick={() => void bridge.approve(a.id, false)}>Deny</button>
            </div>
          ))}
        </div>
      )}

      <div className="remote-safety">
        <button className={st.locked ? "danger" : ""} disabled={!st.running} onClick={() => void bridge.setLocked(!st.locked)}>{st.locked ? "Unlock remote control" : "Lock remote control"}</button>
        <span className="hint">Locking stops every remote command at once. Devices can still watch. Music is not affected.</span>
      </div>
      <div className="remote-grid">
        <label className="remote-check"><input type="checkbox" checked={st.settings.protectMaster} onChange={(e) => void bridge.configure({ protectMaster: e.target.checked })} /> Protect master volume from remote changes</label>
        <label className="remote-check"><input type="checkbox" checked={st.settings.confirmHighImpact} onChange={(e) => void bridge.configure({ confirmHighImpact: e.target.checked })} /> Require confirmation for eject and clear</label>
        <label className="remote-check"><input type="checkbox" checked={st.settings.startOnLaunch} onChange={(e) => void bridge.configure({ startOnLaunch: e.target.checked })} /> Start Remote Access when the app starts</label>
        <label>Session length (days)
          <input type="number" min={1} max={365} value={st.settings.sessionDays} onChange={(e) => void bridge.configure({ sessionDays: Number(e.target.value) })} />
        </label>
      </div>

      <h4>Connected now ({st.clients.length})</h4>
      {st.clients.length === 0 ? <p className="hint">No device is connected.</p> : (
        <table className="remote-table"><tbody>
          {st.clients.map((c) => (
            <tr key={c.id}>
              <td>{c.name}</td><td>{c.ip}</td>
              <td><span className={`remote-pill ${c.quality === "good" ? "ok" : c.quality === "fair" ? "idle" : "warn"}`}>{c.rtt === null ? "measuring…" : `${Math.round(c.rtt)} ms · ${c.quality}`}</span></td>
              <td><button onClick={() => void bridge.disconnect(c.deviceId)}>Disconnect</button></td>
            </tr>
          ))}
        </tbody></table>
      )}
      <div className="remote-actions">
        <button disabled={!st.clients.length} onClick={() => void bridge.disconnect()}>Disconnect all</button>
      </div>

      <h4>Trusted devices ({st.devices.length})</h4>
      {st.devices.length === 0 ? <p className="hint">No device has been paired.</p> : (
        <table className="remote-table"><tbody>
          {st.devices.map((d) => <DeviceRow key={d.id} d={d} bridge={bridge} />)}
        </tbody></table>
      )}
      <div className="remote-actions"><button className="danger" disabled={!st.devices.length} onClick={() => { if (confirm("Revoke every paired device? Each will need to pair again.")) void bridge.revoke(); }}>Revoke all devices</button></div>

      <RemoteAudioPanel st={st} bridge={bridge} />

      <details className="remote-diag">
        <summary>Connection and security diagnostics</summary>
        <ul>
          <li>Server: {st.running ? `listening on ${st.url}` : "stopped"}{st.address ? ` (interface “${st.address.iface}”)` : ""}</li>
          <li>Only this one interface is open: other networks on this computer cannot reach it.</li>
          <li>Host app state feed: {st.rendererReady ? "ready" : "waiting for the app"}</li>
          <li>Messages in / out: {st.stats.messagesIn} / {st.stats.messagesOut} · rejected: {st.stats.rejected} · dropped meter frames: {st.stats.droppedTicks}</li>
          <li>Transport: plain HTTP + WebSocket (no TLS). Pairing needs a one-time code; sessions are revocable and expire.</li>
          <li>Windows: if a phone cannot connect, allow Donkey Billabong DJ on <b>Private</b> networks in Windows Defender Firewall. macOS: allow incoming connections when asked. <button className="link" onClick={() => openHelp("remote")}>Troubleshooting</button></li>
        </ul>
      </details>
    </fieldset>
  );
}

function DeviceRow({ d, bridge }: { d: RemoteDeviceDto; bridge: RemoteBridge }) {
  return (
    <tr>
      <td><b>{d.name}</b><div className="hint">{d.connected ? "Connected" : `Last seen ${ago(d.lastSeen)}`}</div></td>
      <td>
        <select value={d.profile} aria-label={`Permissions for ${d.name}`} onChange={(e) => void bridge.setDevice(d.id, { profile: e.target.value, caps: null })}>
          {PROFILES.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
      </td>
      <td>
        <select value={d.audio} aria-label={`Listening permission for ${d.name}`} title="Remote audio listening permission (independent of the control profile)" onChange={(e) => void bridge.setDevice(d.id, { audio: e.target.value as "off" | "master" | "all" })}>
          <option value="off">Audio: off</option><option value="master">Audio: master only</option><option value="all">Audio: all sources</option>
        </select>
      </td>
      <td className="hint">expires {new Date(d.expiresAt).toLocaleDateString()}</td>
      <td><button className="danger" onClick={() => void bridge.revoke(d.id)}>Revoke</button></td>
    </tr>
  );
}
