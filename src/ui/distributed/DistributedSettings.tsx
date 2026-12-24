/** Settings → Distributed DJ: operating mode, Master pairing + connected devices, Desktop Remote discovery + connection diagnostics. */
import { useEffect, useState } from "react";
import { useApp, useEngineState } from "../context";
import type { DistBridge, DistProbeDto, DistStatusDto } from "../../distributed/bridge";
import { ROLES, type Role } from "../../distributed/contracts";
import { canSwitchMode, type OperatingMode } from "../../distributed/mode";
import "../remote/remote.css";

const ROLE_LABEL: Record<Role, string> = { operator: "Full DJ operator", library: "Library & preparation", lighting: "Lighting operator (view only for now)", observer: "Read-only observer" };
const MODES: { id: OperatingMode; label: string; hint: string }[] = [
  { id: "standalone", label: "Standalone", hint: "This computer plays and is controlled only from itself (and from phones through Remote Access)." },
  { id: "master", label: "Master (host a session)", hint: "This computer plays the music and owns the library. Other DonkeyBillabongDJ computers can connect to it after you approve them." },
  { id: "remote", label: "Desktop Remote (connect to a master)", hint: "Connect to a master on your network and operate its decks, mixer, FX and Auto DJ from this computer. This window reloads into the remote console; this computer plays nothing itself." },
];

function useDist(): { bridge: DistBridge | null; st: DistStatusDto | null } {
  const { platform } = useApp();
  const bridge = platform.kind === "desktop" ? (window.dbdjDesktop?.distributed ?? null) : null;
  const [st, setSt] = useState<DistStatusDto | null>(null);
  useEffect(() => {
    if (!bridge) return;
    let alive = true;
    void bridge.status().then((s) => alive && setSt(s)).catch(() => undefined);
    const off = bridge.onStatus((s) => alive && setSt(s));
    const t = setInterval(() => { void bridge.status().then((s) => alive && setSt(s)).catch(() => undefined); }, 2000); // keeps PIN countdowns and "last seen" honest
    return () => { alive = false; off(); clearInterval(t); };
  }, [bridge]);
  return { bridge, st };
}

const ago = (ms: number) => { const s = Math.max(0, Math.round((Date.now() - ms) / 1000)); return s < 60 ? "just now" : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} d ago`; };

export function DistributedSettings() {
  const { bridge, st } = useDist();
  const engine = useEngineState();
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState<{ mode: OperatingMode; reason: string } | null>(null);
  const run = async (f: (b: DistBridge) => Promise<unknown>) => { if (!bridge) return; setBusy(true); try { await f(bridge); } finally { setBusy(false); } };

  if (!bridge) return <fieldset data-settings="distributed"><legend>DISTRIBUTED DJ</legend><p className="hint">Master / Desktop Remote mode is part of the desktop app. It is not available in a browser.</p></fieldset>;
  if (!st) return <fieldset data-settings="distributed"><legend>DISTRIBUTED DJ</legend><p className="hint">Loading…</p></fieldset>;

  const playing = engine.decks.some((d) => d.playing);
  const trySwitch = (mode: OperatingMode, confirmed = false) => {
    const verdict = canSwitchMode(st.settings.mode, mode, { playing, clients: st.host.clients.length, confirmed });
    if (!verdict.ok) { setBlocked({ mode, reason: verdict.reason }); return; }
    setBlocked(null);
    // Becoming (or leaving) a Desktop Remote swaps this window between the full local app and the remote console: the page reloads. It never touches a master's playback.
    const toggles = mode === "remote" || st.settings.mode === "remote";
    void run(async (b) => { await b.setMode(mode); if (toggles) window.location.reload(); });
  };

  return (
    <fieldset data-settings="distributed" className="remote-settings">
      <legend>DISTRIBUTED DJ — MASTER / DESKTOP REMOTE</legend>
      <p className="hint">Run one DonkeyBillabongDJ as the <b>Master</b> (it plays, and owns the library) and connect other computers to it over your network. Phones keep using Remote Access above, unchanged. The master keeps playing if any remote disconnects.</p>

      <div className="remote-block" role="radiogroup" aria-label="Operating mode">
        {MODES.map((m) => (
          <label key={m.id} className="remote-row">
            <input type="radio" name="dist-mode" checked={st.settings.mode === m.id} disabled={busy} onChange={() => trySwitch(m.id)} />
            <b>{m.label}</b><span className="hint"> — {m.hint}</span>
          </label>
        ))}
        {blocked && (
          <div className="remote-warn" role="alert">
            {blocked.reason}{" "}
            <button onClick={() => trySwitch(blocked.mode, true)}>Switch anyway</button> <button onClick={() => setBlocked(null)}>Cancel</button>
          </div>
        )}
        <label className="remote-row"><input type="checkbox" checked={st.settings.askAtStartup} onChange={(e) => void run((b) => b.configure({ askAtStartup: e.target.checked }))} /> Show the mode choice every time the app starts</label>
      </div>

      {st.settings.mode === "master" && <MasterPanel st={st} run={run} />}
      {st.settings.mode === "remote" && <RemotePanel st={st} run={run} />}
    </fieldset>
  );
}

type Run = (f: (b: DistBridge) => Promise<unknown>) => Promise<void>;

function MasterPanel({ st, run }: { st: DistStatusDto; run: Run }) {
  const h = st.host;
  const [role, setRole] = useState<Role>("operator");
  const [name, setName] = useState(st.settings.sessionName);
  const [importFolder, setImportFolder] = useState(st.settings.importFolder ?? "");
  const [port, setPort] = useState(String(st.settings.port));
  const pin = h.pairing && h.pairing.expiresAt > Date.now() ? h.pairing : null;
  const left = pin ? Math.max(0, Math.round((pin.expiresAt - Date.now()) / 1000)) : 0;
  return (
    <div className="remote-block">
      <h4>This computer is the Master</h4>
      <p><span className={`remote-pill ${h.running ? "ok" : "warn"}`}>{h.running ? `Listening on ${h.address?.host}:${h.address?.port}` : h.error ?? "Not listening"}</span>{" "}
        {h.running && <span className="hint">{h.advertising ? "Visible to other computers on this network." : "Not advertised: remotes must enter this address manually."}</span>}</p>
      <p className="hint">Certificate fingerprint (confirm it matches on the remote when pairing): <b>{h.fingerprintShort || "—"}</b>{!h.keyProtected && h.running && " · The key is stored in a protected file, not the system keychain."}</p>
      {!st.secureStorage && <p className="remote-warn">Secure credential storage is unavailable on this computer. Trusted devices still work; the key is kept in a protected file.</p>}
      <div className="remote-row">
        <label>Session name <input value={name} maxLength={40} placeholder={st.hostName} onChange={(e) => setName(e.target.value)} onBlur={() => name !== st.settings.sessionName && void run((b) => b.configure({ sessionName: name }))} /></label>
        <label className="check" title="Lets a connected Desktop Remote listen to this computer's master mix (and the headphone cue mix, if this computer has a cue output) through its own speakers or headphones. This computer keeps playing exactly as before; the remote only receives a copy. Off by default."><input type="checkbox" checked={st.settings.audioMonitoring} onChange={(e) => void run((b) => b.configure({ audioMonitoring: e.target.checked }))} /> Allow Desktop Remotes to listen (audio monitoring)</label>
        <label className="check" title="Lets a Desktop Remote relay a DJ controller (DDJ-SB, Launchpad MK2) that is plugged into it, so it drives this session. Only MIDI is relayed, never audio. A relayed controller can never arm lighting or laser output. Off by default."><input type="checkbox" checked={st.settings.remoteControllers} onChange={(e) => void run((b) => b.configure({ remoteControllers: e.target.checked }))} /> Allow Desktop Remotes to connect controllers</label>
        <label title="Audio files sent by a Desktop Remote are stored here. Leave empty to use the app's own Remote Imports folder. The folder must already exist.">Folder for files uploaded by remotes <input value={importFolder} maxLength={300} placeholder="(app folder: Remote Imports)" onChange={(e) => setImportFolder(e.target.value)} onBlur={() => importFolder !== (st.settings.importFolder ?? "") && void run((b) => b.configure({ importFolder }))} /></label>
        <label>Port <input value={port} inputMode="numeric" style={{ width: 72 }} onChange={(e) => setPort(e.target.value)} onBlur={() => Number(port) !== st.settings.port && void run((b) => b.configure({ port: Number(port) }))} /></label>
        <label>Network <select value={st.settings.iface ?? ""} onChange={(e) => void run((b) => b.configure({ iface: e.target.value || null }))}>
          <option value="">Best available</option>
          {st.interfaces.map((i) => <option key={i.address} value={i.address}>{i.label}{i.virtual ? " (virtual)" : ""}</option>)}
        </select></label>
      </div>

      <h4>Pair a desktop</h4>
      {pin ? (
        <div className="remote-pin" aria-live="polite">
          <div>PIN <b style={{ fontSize: "1.6em", letterSpacing: "0.15em" }}>{pin.pin}</b> <span className="hint">· {left}s · single use · role: {ROLE_LABEL[pin.role]}</span></div>
          <button onClick={() => void run((b) => b.closePairing())}>Cancel</button>
        </div>
      ) : (
        <div className="remote-row">
          <select value={role} onChange={(e) => setRole(e.target.value as Role)} aria-label="Role for the new device">{ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select>
          <button disabled={!h.running} onClick={() => void run((b) => b.openPairing(role))}>Show a pairing PIN</button>
        </div>
      )}
      {h.pending.map((p) => (
        <div key={p.id} className="remote-approval" role="alert">
          <b>{p.name}</b> ({p.os}, v{p.appVersion}, {p.ip}) wants to connect as <b>{ROLE_LABEL[p.role]}</b>.<br />
          <span className="hint">Approve only if that device shows the code <b>{h.fingerprintShort}</b> on its screen. A different code means something is intercepting the connection.</span>{" "}
          <button onClick={() => void run((b) => b.decide(p.id, true, p.role))}>Approve</button> <button onClick={() => void run((b) => b.decide(p.id, false))}>Deny</button>
        </div>
      ))}

      <h4>Connected and trusted desktops</h4>
      {h.devices.length === 0 && <p className="hint">No desktops are paired yet.</p>}
      {h.devices.map((d) => (
        <div key={d.id} className="remote-row">
          <b>{d.name}</b> <span className="hint">{d.os} · v{d.appVersion} · {d.connected ? "connected" : `last seen ${ago(d.lastSeen)}`} · expires {new Date(d.expiresAt).toLocaleDateString()}</span>
          <select value={d.role} onChange={(e) => void run((b) => b.setDeviceRole(d.id, e.target.value as Role))} aria-label={`Role for ${d.name}`}>{ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select>
          {d.connected && <button onClick={() => void run((b) => b.disconnectDevice(d.id))}>Disconnect</button>}
          <button onClick={() => void run((b) => b.revokeDevice(d.id))}>Revoke</button>
        </div>
      ))}
      {h.devices.length > 1 && <button onClick={() => void run((b) => b.revokeAll())}>Revoke all</button>}
      <p className="hint">Diagnostics: {h.counters.clients} connected · {h.counters.pairRequests} pairing requests · {h.counters.upgrades} connections accepted · {h.counters.rejected} refused.</p>
    </div>
  );
}

function RemotePanel({ st, run }: { st: DistStatusDto; run: Run }) {
  const { platform } = useApp();
  const bridge = platform.kind === "desktop" ? window.dbdjDesktop!.distributed! : null;
  const [address, setAddress] = useState("");
  const [pin, setPin] = useState("");
  const [name, setName] = useState(st.hostName);
  const [probe, setProbe] = useState<DistProbeDto | { error: string } | null>(null);
  const r = st.remote;
  const doProbe = async (a: string) => { setAddress(a); setProbe(null); try { setProbe(await bridge!.probe(a)); } catch (e) { setProbe({ error: e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : "Could not reach that address" }); } };
  const phaseText: Record<string, string> = { idle: "Not connected", connecting: "Connecting…", live: "Connected", resyncing: "Connected — synchronising with the master", retrying: "Connection lost — retrying", revoked: "This computer is no longer trusted by the master — pair again", incompatible: "Incompatible versions", stopped: "Disconnected" };
  return (
    <div className="remote-block">
      <h4>This computer is a Desktop Remote</h4>
      {r.host && (
        <div className="remote-row" aria-live="polite">
          <span className={`remote-pill ${r.phase === "live" ? "ok" : r.phase === "resyncing" || r.phase === "connecting" ? "idle" : "warn"}`}>{phaseText[r.phase] ?? r.phase}</span>
          <b>{r.host.name}</b> <span className="hint">{r.host.device} ({r.host.os}) · {r.host.endpoint.host}:{r.host.endpoint.port}</span>
          {r.phase === "retrying" && <span className="hint"> attempt {r.attempt}, next in {Math.round((r.nextRetryMs ?? 0) / 1000)}s</span>}
          <button onClick={() => void run((b) => b.disconnectRemote())}>Disconnect</button>
        </div>
      )}
      {r.lastError && r.phase !== "live" && <p className="remote-warn" role="alert">{r.lastError}</p>}
      {r.negotiated && (
        <p className="hint">Master: {r.negotiated.hostName} · {r.negotiated.hostPlatform} · app v{r.negotiated.hostVersion || "?"} · protocol {r.negotiated.protocol} · your role: <b>{ROLE_LABEL[r.negotiated.role]}</b> · {r.negotiated.ops} operations, {r.negotiated.topics.length} live topics ·
          round trip {r.connection.rttMs == null ? "—" : `${Math.round(r.connection.rttMs)} ms`} · clock offset {r.connection.clockOffsetMs == null ? "—" : `${Math.round(r.connection.clockOffsetMs)} ms`}</p>
      )}

      <h4>Masters found on this network</h4>
      <div className="remote-row"><button onClick={() => void run((b) => b.rescan())}>Search again</button><span className="hint">Discovery can be blocked by guest Wi-Fi, firewalls or VPNs: enter the address below instead.</span></div>
      {st.discovered.length === 0 && <p className="hint">None found yet.</p>}
      {st.discovered.map((d) => (
        <div key={d.id} className="remote-row">
          <b>{d.session}</b> <span className="hint">{d.device} · {d.os} · v{d.appVersion} · protocol {d.protoMin}–{d.protoMax} · {d.address}:{d.port}</span>
          <span className={`remote-pill ${d.compat === "compatible" ? "ok" : "warn"}`} title={d.compatNote}>{d.compat === "compatible" ? "Compatible" : d.compat === "host-newer" ? "Master is newer" : d.compat === "host-older" ? "Master is older" : "Unknown"}</span>
          {d.trusted && <span className="remote-pill idle">Trusted</span>}
          <button disabled={d.compat !== "compatible"} onClick={() => { void doProbe(`${d.address}:${d.port}`); }}>{d.trusted ? "Check" : "Pair…"}</button>
          {d.trusted && <button disabled={d.compat !== "compatible"} onClick={() => void run((b) => b.connectTrusted(d.id))}>Connect</button>}
        </div>
      ))}

      <h4>Connect by address</h4>
      <div className="remote-row">
        <input aria-label="Master address" placeholder="192.168.1.20:8766" value={address} onChange={(e) => setAddress(e.target.value)} />
        <button disabled={!address} onClick={() => void doProbe(address)}>Check</button>
      </div>
      {probe && "error" in probe && <p className="remote-warn" role="alert">{probe.error}</p>}
      {probe && !("error" in probe) && (
        <div className="remote-block">
          <p><b>{probe.session}</b> <span className="hint">{probe.device} · {probe.os} · v{probe.appVersion} · protocol {probe.protoMin}–{probe.protoMax}</span> <span className={`remote-pill ${probe.compat === "compatible" ? "ok" : "warn"}`}>{probe.compat === "compatible" ? "Compatible" : probe.compatNote}</span></p>
          <p className="hint">Certificate fingerprint: <b>{probe.fingerprintShort}</b>. The master will show the same code when you pair.{!probe.pairing && " The master is not currently showing a pairing PIN."}</p>
          <div className="remote-row">
            <label>PIN <input value={pin} inputMode="numeric" maxLength={6} style={{ width: 80 }} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} /></label>
            <label>This computer's name <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} /></label>
            <button disabled={probe.compat !== "compatible" || pin.length !== 6} onClick={() => void run((b) => b.pairWith(`${probe.address.host}:${probe.address.port}`, pin, name))}>Pair</button>
          </div>
        </div>
      )}
      {r.pairing && (
        <p className={r.pairing.stage === "failed" ? "remote-warn" : "hint"} role="status">
          {r.pairing.stage === "failed" ? r.pairing.message : r.pairing.stage === "done" ? "Paired." : r.pairing.message}
          {r.pairing.stage === "awaiting-approval" && <> <button onClick={() => void run((b) => b.cancelPairing())}>Cancel</button></>}
        </p>
      )}

      <h4>Trusted masters</h4>
      {st.trusted.length === 0 && <p className="hint">No masters are trusted yet.</p>}
      {st.trusted.map((h) => (
        <div key={h.hostId} className="remote-row">
          <b>{h.name}</b> <span className="hint">{h.device} · {h.endpoint.host}:{h.endpoint.port} · {ROLE_LABEL[h.role]} · fingerprint {h.fingerprintShort} · paired {ago(h.pairedAt)}</span>
          {!h.remembered && <span className="remote-pill warn" title="Secure storage was unavailable">Not remembered</span>}
          <button onClick={() => void run((b) => b.connectTrusted(h.hostId))}>Connect</button>
          <button onClick={() => void run((b) => b.forgetHost(h.hostId))}>Forget</button>
        </div>
      ))}
    </div>
  );
}
