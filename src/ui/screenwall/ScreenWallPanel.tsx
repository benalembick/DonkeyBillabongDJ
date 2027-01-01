/** Projection Mapping → Screen Wall (SW-01): start a session, add browser screens and see which is which. */
import { useEffect, useState } from "react";
import { QrSvg } from "../remote/RemoteSettings";
import type { ScreenWallBridge } from "../../screenwall/bridge";
import { colourFor, type ScreenInfo, type WallStatus } from "../../screenwall/protocol";
import "./screenwall.css";

export function useScreenWall(): { bridge: ScreenWallBridge | null; status: WallStatus | null } {
  const bridge = window.dbdjDesktop?.screenwall ?? null;
  const [status, setStatus] = useState<WallStatus | null>(null);
  useEffect(() => {
    if (!bridge) return;
    let alive = true;
    const off = bridge.onStatus((s) => { if (alive) setStatus(s); });
    void bridge.status().then((s) => { if (alive && s) setStatus(s); });
    return () => { alive = false; off(); };
  }, [bridge]);
  return { bridge, status };
}

const pixels = (s: ScreenInfo) => (s.caps ? `${Math.round(s.caps.css[0] * s.caps.pixelRatio)} × ${Math.round(s.caps.css[1] * s.caps.pixelRatio)} ${s.caps.orientation}` : "not connected");

export function ScreenWallPanel() {
  const { bridge, status } = useScreenWall();
  const [sel, setSel] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!bridge) return <div className="sw-empty">Screen Wall needs the desktop app.</div>;
  if (!status) return <div className="sw-empty">Loading Screen Wall…</div>;
  const run = async (p: Promise<WallStatus>) => { setBusy(true); try { await p; } finally { setBusy(false); } };
  const screens = status.screens;
  const connected = screens.filter((s) => s.connected);
  const picked = screens.find((s) => s.deviceId === sel) ?? null;

  return (
    <div className="sw">
      <div className="sw-bar">
        <strong>Screen Wall</strong>
        <span className={status.running ? "sw-on" : "sw-off"}>{status.running ? `● Open · ${connected.length} screen${connected.length === 1 ? "" : "s"}` : "○ Closed"}</span>
        <span className="sw-grow" />
        {status.running
          ? <button type="button" className="danger" disabled={busy} onClick={() => void run(bridge.stop())}>End session</button>
          : <button type="button" className="on" disabled={busy} onClick={() => void run(bridge.start())}>Start session</button>}
      </div>
      {status.error && <p className="sw-error" role="alert">{status.error}{status.suggestedPort && <button type="button" onClick={() => void run(bridge.configure({ port: status.suggestedPort! }).then(() => bridge.start()))}>Use port {status.suggestedPort}</button>}</p>}

      <section className="sw-join" aria-label="Add screens">
        <h3>Add screens</h3>
        {status.joinUrl ? <>
          <QrSvg text={status.joinUrl} size={200} />
          <p>Scan with a phone or tablet on the same Wi-Fi, or type this address:</p>
          <code className="sw-url">{status.joinUrl}</code>
          <div className="sw-row">
            <button type="button" onClick={() => void navigator.clipboard.writeText(status.joinUrl!)}>Copy link</button>
            <button type="button" onClick={() => void bridge.openHere()}>Open a screen here</button>
          </div>
          <label><input type="checkbox" checked={status.locked} onChange={(e) => void bridge.setLocked(e.target.checked)} /> Lock: no new screens</label>
          <button type="button" title="Disconnects every screen; they must scan again" onClick={() => void bridge.newCode()}>New join code</button>
        </> : <p>Start a session to get the QR code. Screens can only display; they cannot control the app.</p>}
        <label className="sw-field">Network
          <select value={status.iface ?? ""} onChange={(e) => void bridge.configure({ iface: e.target.value || null })}>
            <option value="">Automatic</option>
            {status.addresses.map((a) => <option key={a.address} value={a.iface}>{a.label}</option>)}
          </select>
        </label>
        <details>
          <summary>A device will not join?</summary>
          <ul>
            <li>It must be on the same network as this computer, not mobile data or a guest network that separates devices.</li>
            <li>Allow the app through the firewall if Windows or macOS asks.</li>
            <li>Turn off a VPN on either side.</li>
            <li>With several network adapters, pick the right one above.</li>
          </ul>
        </details>
      </section>

      <section className="sw-wall" aria-label="Screens">
        <h3>Screens <small>preview of what each one shows</small></h3>
        <div className="sw-tiles">
          {screens.map((s) => {
            const [w, h] = s.caps?.css ?? [16, 9];
            const ratio = Math.min(2.4, Math.max(0.42, w / Math.max(1, h)));
            return (
              <button type="button" key={s.deviceId} className={`sw-tile ${s.connected ? "" : "offline"} ${s.deviceId === sel ? "sel" : ""}`} aria-pressed={s.deviceId === sel}
                style={{ background: colourFor(s.number).hex, aspectRatio: String(ratio), height: ratio < 1 ? 170 : 130 }} onClick={() => setSel(s.deviceId)}>
                <span className="sw-num">{s.number}</span>
                <span className="sw-name">{s.name}</span>
                <span className="sw-sub">{s.simulated ? "simulated" : s.connected ? pixels(s) : "offline"}</span>
              </button>
            );
          })}
          {!screens.length && <p className="sw-note">No screens yet.</p>}
        </div>
        <div className="sw-row">
          <button type="button" disabled={!connected.length} onClick={() => void bridge.identify()}>Identify all</button>
          <span className="sw-grow" />
          <span className="sw-note">Try without devices:</span>
          {(["phone", "tablet", "laptop", "tv"] as const).map((k) => <button type="button" key={k} onClick={() => void bridge.simulate(k)}>+ {k === "tv" ? "TV" : k}</button>)}
          <button type="button" disabled={!screens.some((s) => s.simulated)} onClick={() => void bridge.clearSimulated()}>Clear simulated</button>
        </div>
      </section>

      <section className="sw-detail" aria-label="Selected screen">
        <h3>{picked ? `Screen ${picked.number} (${colourFor(picked.number).name})` : "Screen details"}</h3>
        {picked ? <>
          <label className="sw-field">Name
            <input key={`${picked.deviceId}:${picked.name}`} defaultValue={picked.name} maxLength={32} onBlur={(e) => { if (e.target.value.trim() && e.target.value !== picked.name) void bridge.rename(picked.deviceId, e.target.value); }} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); e.stopPropagation(); }} />
          </label>
          <dl>
            <dt>State</dt><dd>{picked.simulated ? "simulated" : picked.connected ? "connected" : "offline"}</dd>
            {picked.rttMs !== null && <><dt>Round trip</dt><dd>{picked.rttMs} ms</dd></>}
            <dt>Picture</dt><dd>{pixels(picked)}</dd>
            {picked.caps && <><dt>Window</dt><dd>{picked.caps.isFullscreen ? "full screen" : "in the browser"}{picked.caps.visible ? "" : ", hidden"}</dd></>}
          </dl>
          {picked.limits.length > 0 && <ul className="sw-limits">{picked.limits.map((l) => <li key={l}>{l}</li>)}</ul>}
          <div className="sw-row">
            <button type="button" disabled={!picked.connected || picked.simulated} onClick={() => void bridge.identify(picked.deviceId)}>Identify</button>
            <button type="button" disabled={!picked.connected || picked.simulated} onClick={() => void bridge.disconnect(picked.deviceId)}>Disconnect</button>
            <button type="button" className="danger" onClick={() => { void bridge.remove(picked.deviceId); setSel(null); }}>Remove</button>
          </div>
        </> : <p className="sw-note">Select a screen.</p>}
      </section>
    </div>
  );
}
