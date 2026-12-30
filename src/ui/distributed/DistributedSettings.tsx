/** Settings → Distributed DJ: operating mode, Master pairing + connected devices, Desktop Remote discovery + connection diagnostics. */
import { useEffect, useState, type ReactElement } from "react";
import { useApp, useEngineState } from "../context";
import type { DistBridge, DistProbeDto, DistStatusDto } from "../../distributed/bridge";
import { ROLES, type Role } from "../../distributed/contracts";
import { canSwitchMode, type OperatingMode } from "../../distributed/mode";
import "../remote/remote.css";
import "./dist-ui.css";
import { reloadForMode } from "./modeReload";

const ROLE_LABEL: Record<Role, string> = { operator: "Full DJ operator", library: "Library & preparation", lighting: "Lighting operator (view only for now)", observer: "Read-only observer" };
const ICONS: Record<OperatingMode, ReactElement> = {
  standalone: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 15v-3a8 8 0 0 1 16 0v3" /><rect x="3" y="14" width="4" height="6" rx="1.2" /><rect x="17" y="14" width="4" height="6" rx="1.2" /></svg>,
  master: <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="7" rx="2" /><rect x="3" y="13" width="18" height="7" rx="2" /><path d="M7 7.5h.01M7 16.5h.01" /></svg>,
  remote: <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8M12 16v4" /></svg>,
};
export const MODES: { id: OperatingMode; label: string; tagline: string; hint: string; start: string }[] = [
  { id: "standalone", label: "Standalone", tagline: "DJ on this computer", hint: "Play music and manage your library on this computer on its own. Phones can still connect through Remote Access.", start: "Start" },
  { id: "master", label: "Master / Host", tagline: "Host a shared DJ session", hint: "Play music on this computer and let other DonkeyBillabongDJ computers connect to it, after you approve each one.", start: "Start hosting" },
  { id: "remote", label: "Desktop Remote", tagline: "Connect to another computer", hint: "Control a Master's decks, mixer, FX and library from this computer using the full desktop interface. This computer plays nothing itself.", start: "Connect to a master" },
];

/** The three-way mode picker (shared by Settings, the start-up dialog and the Desktop Remote connect screen). */
export function ModeCards({ value, onPick, disabled }: { value: OperatingMode; onPick: (m: OperatingMode) => void; disabled?: boolean }) {
  return (
    <div className="dx-modes" role="radiogroup" aria-label="Operating mode">
      {MODES.map((m) => (
        <button key={m.id} type="button" role="radio" aria-checked={value === m.id} disabled={disabled} className={`dx-mode${value === m.id ? " sel" : ""}`} onClick={() => onPick(m.id)} title={`${m.label}: ${m.hint}`}>
          <span className="dx-ico">{ICONS[m.id]}</span>
          <span className="dx-mode-text"><b>{m.label}</b><em>{m.tagline}</em><small>{m.hint}</small></span>
          <span className="dx-radio" aria-hidden="true">{value === m.id ? "✓" : ""}</span>
        </button>
      ))}
    </div>
  );
}

export function useDist(): { bridge: DistBridge | null; st: DistStatusDto | null } {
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

export function DistributedSettings({ variant = "settings" }: { variant?: "settings" | "screen" | "mode" } = {}) {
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
    void run(async (b) => { await b.setMode(mode); if (toggles) reloadForMode(); });
  };

  const body = (
    <>
      {variant === "settings" && <p className="hint">Run one DonkeyBillabongDJ as the <b>Master</b> (it plays, and owns the library) and connect other computers to it over your network. Phones keep using Remote Access above, unchanged. The master keeps playing if any remote disconnects.</p>}
      <ModeCards value={st.settings.mode} disabled={busy} onPick={(m) => { if (m !== st.settings.mode) trySwitch(m); }} />
      {blocked && (
        <div className="dx-alert" role="alert">
          {blocked.reason}{" "}
          <button title="Switch mode now even though the warning above applies" onClick={() => trySwitch(blocked.mode, true)}>Switch anyway</button> <button title="Keep the current mode" onClick={() => setBlocked(null)}>Cancel</button>
        </div>
      )}
      <label className="dx-check" title="Next time the app starts it opens straight into the mode chosen above. Untick it to be asked again at every start."><input type="checkbox" checked={!st.settings.askAtStartup} onChange={(e) => void run((b) => b.configure({ askAtStartup: !e.target.checked }))} /> Remember my choice and skip this screen next time</label>

      {variant !== "mode" && st.settings.mode === "master" && <MasterPanel st={st} run={run} />}
      {variant !== "mode" && st.settings.mode === "remote" && <RemotePanel st={st} run={run} />}
    </>
  );
  return variant === "mode"
    ? <div data-settings="distributed" className="dx dx-mode-page">{body}</div>
    : variant === "screen"
    ? <div data-settings="distributed" className="dx dx-screen-body">{body}</div>
    : <fieldset data-settings="distributed" className="remote-settings dx"><legend>DISTRIBUTED DJ — MASTER / DESKTOP REMOTE</legend>{body}</fieldset>;
}

type Run = (f: (b: DistBridge) => Promise<unknown>) => Promise<void>;

function MasterPanel({ st, run, part }: { st: DistStatusDto; run: Run; part?: "hosting" | "devices" }) {
  const h = st.host;
  const [role, setRole] = useState<Role>("operator");
  const [name, setName] = useState(st.settings.sessionName);
  const [importFolder, setImportFolder] = useState(st.settings.importFolder ?? "");
  const [port, setPort] = useState(String(st.settings.port));
  const pin = h.pairing && h.pairing.expiresAt > Date.now() ? h.pairing : null;
  const left = pin ? Math.max(0, Math.round((pin.expiresAt - Date.now()) / 1000)) : 0;
  return (
    <div className="dx-sections">
      {part !== "devices" && <>
      <section className="dx-card">
      <h4>This computer is the Master</h4>
      <p><span className={`remote-pill ${h.running ? "ok" : "warn"}`}>{h.running ? `Listening on ${h.address?.host}:${h.address?.port}` : h.error ?? "Not listening"}</span>{" "}
        {h.running && <span className="hint">{h.advertising ? "Visible to other computers on this network." : "Not advertised: remotes must enter this address manually."}</span>}</p>
      <p className="hint">Certificate fingerprint (confirm it matches on the remote when pairing): <b>{h.fingerprintShort || "—"}</b>{!h.keyProtected && h.running && " · The key is stored in a protected file, not the system keychain."}</p>
      {!st.secureStorage && <p className="remote-warn">Secure credential storage is unavailable on this computer. Trusted devices still work; the key is kept in a protected file.</p>}
      <div className="dx-form">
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

      </section>

      <section className="dx-card">
      <h4>Pair a desktop</h4>
      <p className="hint">To let another computer control this one: choose a role, press “Show a pairing PIN”, then type the PIN on the other computer (Desktop Remote mode).</p>
      {pin ? (
        <div className="remote-pin" aria-live="polite">
          <div>PIN <b style={{ fontSize: "1.6em", letterSpacing: "0.15em" }}>{pin.pin}</b> <span className="hint">· {left}s · single use · role: {ROLE_LABEL[pin.role]}</span></div>
          <button title="Close the pairing window; the PIN stops working" onClick={() => void run((b) => b.closePairing())}>Cancel</button>
        </div>
      ) : (
        <div className="dx-item">
          <select value={role} onChange={(e) => setRole(e.target.value as Role)} aria-label="Role for the new device">{ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select>
          <button className="dx-primary" disabled={!h.running} title="Show a one-time 6-digit PIN for 2 minutes. Type it on the other computer (Desktop Remote mode) to pair; you then approve that computer here." onClick={() => void run((b) => b.openPairing(role))}>Show a pairing PIN</button>
        </div>
      )}
      {h.pending.map((p) => (
        <div key={p.id} className="remote-approval" role="alert">
          <b>{p.name}</b> ({p.os}, v{p.appVersion}, {p.ip}) wants to connect as <b>{ROLE_LABEL[p.role]}</b>.<br />
          <span className="hint">Approve only if that device shows the code <b>{h.fingerprintShort}</b> on its screen. A different code means something is intercepting the connection.</span>{" "}
          <button className="dx-primary" title="Let this computer connect as the role shown. Only approve if the code matches what it shows." onClick={() => void run((b) => b.decide(p.id, true, p.role))}>Approve</button> <button title="Refuse this computer" onClick={() => void run((b) => b.decide(p.id, false))}>Deny</button>
        </div>
      ))}

      </section>
      </>}

      {part !== "hosting" && <section className="dx-card">
      <h4>Connected and paired desktops</h4>
      {h.devices.length === 0 && <p className="hint">No desktops are paired yet.</p>}
      {h.devices.map((d) => (
        <div key={d.id} className="dx-item">
          <div className="dx-main"><b>{d.name}</b><span className="hint">{d.os} · v{d.appVersion} · {d.connected ? "connected" : `last seen ${ago(d.lastSeen)}`} · expires {new Date(d.expiresAt).toLocaleDateString()}</span></div>
          <select value={d.role} onChange={(e) => void run((b) => b.setDeviceRole(d.id, e.target.value as Role))} aria-label={`Role for ${d.name}`}>{ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select>
          {d.connected && <button title="Cut this computer off now. It stays paired and can reconnect." onClick={() => void run((b) => b.disconnectDevice(d.id))}>Disconnect</button>}
          <button className="danger" title="Remove this computer's access immediately. It has to pair again with a new PIN." onClick={() => void run((b) => b.revokeDevice(d.id))}>Revoke</button>
        </div>
      ))}
      {h.devices.length > 1 && <button className="danger" title="Remove access for every paired computer at once" onClick={() => void run((b) => b.revokeAll())}>Revoke all</button>}
      <p className="hint">Diagnostics: {h.counters.clients} connected · {h.counters.pairRequests} pairing requests · {h.counters.upgrades} connections accepted · {h.counters.rejected} refused.</p>
      </section>}
    </div>
  );
}

/** The Desktop-remote parts of Settings → Remote & network, according to the current mode. `part` picks hosting/pairing or the device list (Master only). */
export function DesktopRemotePanels({ part, goMode }: { part: "hosting" | "devices"; goMode: () => void }) {
  const { bridge, st } = useDist();
  const [, setBusy] = useState(false);
  if (!bridge || !st) return <p className="hint">Desktop remote is part of the desktop app.</p>;
  const run: Run = async (f) => { setBusy(true); try { await f(bridge); } finally { setBusy(false); } };
  if (st.settings.mode === "master") return <div className="dx"><MasterPanel st={st} run={run} part={part} /></div>;
  if (part === "devices") return null;
  if (st.settings.mode === "remote") return <div className="dx"><RemotePanel st={st} run={run} /></div>;
  return (
    <div className="dx"><section className="dx-card">
      <h4>Desktop remote is off</h4>
      <p className="hint">This computer is in Standalone mode, so it neither hosts a session nor controls another computer. Choose <b>Master / Host</b> to let other computers connect to this one, or <b>Desktop Remote</b> to control another computer from this one.</p>
      <button className="dx-primary" title="Open Operating mode to choose how this computer is used" onClick={goMode}>Choose operating mode</button>
    </section></div>
  );
}

/** The master list + pairing, usable on its own (the start-up dialog shows it under "Desktop Remote"). `onConnected` runs after a Connect is accepted. */
export function RemoteConnectSection({ onConnected, continueButton }: { onConnected?: () => void; continueButton?: boolean }) {
  const { bridge, st } = useDist();
  const [, setBusy] = useState(false);
  if (!bridge || !st) return null;
  const run: Run = async (f) => { setBusy(true); try { await f(bridge); } finally { setBusy(false); } };
  return <RemotePanel st={st} run={run} onConnected={onConnected} continueButton={continueButton} />;
}

function RemotePanel({ st, run, onConnected, continueButton }: { st: DistStatusDto; run: Run; onConnected?: () => void; continueButton?: boolean }) {
  const { platform } = useApp();
  const bridge = platform.kind === "desktop" ? window.dbdjDesktop!.distributed! : null;
  const [address, setAddress] = useState("");
  const [pin, setPin] = useState("");
  const [name, setName] = useState(st.hostName);
  const [probe, setProbe] = useState<DistProbeDto | { error: string } | null>(null);
  const r = st.remote;
  const doProbe = async (a: string) => { setAddress(a); setProbe(null); try { setProbe(await bridge!.probe(a)); } catch (e) { setProbe({ error: e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : "Could not reach that address" }); } };
  const phaseText: Record<string, string> = { idle: "Not connected", connecting: "Connecting…", live: "Connected", resyncing: "Connected — synchronising with the master", retrying: "Connection lost — retrying", revoked: "This computer is no longer trusted by the master — pair again", incompatible: "Incompatible versions", stopped: "Disconnected" };
  const connect = (id: string) => void run(async (b) => { await b.connectTrusted(id); onConnected?.(); });
  const foundIds = new Set(st.discovered.map((d) => d.id));
  const offline = st.trusted.filter((h) => !foundIds.has(h.hostId));
  const rows = st.discovered.length + offline.length;
  // The big "continue" button connects to the master that is most likely meant: one seen on the network and already paired, else the first paired one.
  const target = st.discovered.find((d) => d.trusted && d.compat === "compatible") ?? null;
  const targetId = target?.id ?? st.trusted[0]?.hostId ?? null;
  const targetName = target?.session ?? st.trusted.find((h) => h.hostId === targetId)?.name ?? null;
  const [addrOpen, setAddrOpen] = useState(false);
  const CHECK_TIP = "Check this master: contacts it, confirms it is a DonkeyBillabongDJ master and shows its security code. Nothing is changed and you are not connected.";
  return (
    <div className="dx-sections">
      {r.host && (
        <section className="dx-card dx-wide" aria-live="polite">
          <h4>Connection</h4>
          <div className="dx-item">
            <div className="dx-main"><b>{r.host.name}</b><span className="hint">{r.host.device} ({r.host.os}) · {r.host.endpoint.host}:{r.host.endpoint.port}{r.phase === "retrying" ? ` · attempt ${r.attempt}, next in ${Math.round((r.nextRetryMs ?? 0) / 1000)}s` : ""}</span></div>
            <span className={`remote-pill ${r.phase === "live" ? "ok" : r.phase === "resyncing" || r.phase === "connecting" ? "idle" : "warn"}`}>{phaseText[r.phase] ?? r.phase}</span>
            <button title="Disconnect from the master. It keeps playing and this computer stays paired, so you can reconnect any time." onClick={() => void run((b) => b.disconnectRemote())}>Disconnect</button>
          </div>
          {r.lastError && r.phase !== "live" && <p className="dx-alert" role="alert">{r.lastError}</p>}
          {r.negotiated && (
            <p className="hint">Master: {r.negotiated.hostName} · {r.negotiated.hostPlatform} · app v{r.negotiated.hostVersion || "?"} · protocol {r.negotiated.protocol} · your role: <b>{ROLE_LABEL[r.negotiated.role]}</b> · {r.negotiated.ops} operations, {r.negotiated.topics.length} live topics ·
              round trip {r.connection.rttMs == null ? "—" : `${Math.round(r.connection.rttMs)} ms`} · clock offset {r.connection.clockOffsetMs == null ? "—" : `${Math.round(r.connection.clockOffsetMs)} ms`}</p>
          )}
        </section>
      )}

      <section className="dx-card">
        <div className="dx-head"><h4>Connect to a master</h4><button title="Look for masters on this network again. Works only when this computer and the master are on the same Wi-Fi or network." onClick={() => void run((b) => b.rescan())}>Search again</button></div>
        {rows === 0 && <p className="hint">No master found yet. On the other computer choose <b>Master / Host</b>, then press Search again. If none appears, your network may block discovery (guest Wi-Fi, firewall or VPN): use “Connect by address” below.</p>}
        {st.discovered.map((d) => {
          const t = st.trusted.find((x) => x.hostId === d.id);
          return (
            <div key={d.id} className="dx-item">
              <div className="dx-main"><b>{d.session}</b><span className="hint">{d.device} · {d.os} · v{d.appVersion} · {d.address}:{d.port}</span></div>
              <span className={`remote-pill ${d.compat === "compatible" ? "ok" : "warn"}`} title={d.compatNote}>{d.compat === "compatible" ? "Found" : d.compat === "host-newer" ? "Master is newer" : d.compat === "host-older" ? "Master is older" : "Unknown"}</span>
              {d.trusted && <span className="remote-pill idle" title="This computer has already been paired with this master">Paired</span>}
              {d.trusted
                ? <button className="dx-primary" disabled={d.compat !== "compatible"} title="Connect to this master using the saved pairing and take control of its decks." onClick={() => connect(d.id)}>Connect</button>
                : <button className="dx-primary" disabled={d.compat !== "compatible"} title="Pair with this master. You need the 6-digit PIN shown on the master (its Settings → Remote & network → Desktop remote → Show a pairing PIN), and the master then asks its operator to approve." onClick={() => { void doProbe(`${d.address}:${d.port}`); }}>Pair…</button>}
              {t && <button className="danger" title="Remove this master from this computer. You will need a new PIN to pair with it again." onClick={() => void run((b) => b.forgetHost(t.hostId))}>Forget</button>}
            </div>
          );
        })}
        {offline.map((h) => (
          <div key={h.hostId} className="dx-item">
            <div className="dx-main"><b>{h.name}</b><span className="hint">{h.device} · {h.endpoint.host}:{h.endpoint.port} · {ROLE_LABEL[h.role]} · code {h.fingerprintShort} · paired {ago(h.pairedAt)}</span></div>
            <span className="remote-pill idle" title="Not seen by discovery just now. You can still try to connect to its saved address.">Paired</span>
            {!h.remembered && <span className="remote-pill warn" title="Secure storage was unavailable, so this pairing will be forgotten when the app closes">Not remembered</span>}
            <button className="dx-primary" title="Connect to this master at its saved address using the saved pairing, and take control of its decks." onClick={() => connect(h.hostId)}>Connect</button>
            <button className="danger" title="Remove this master from this computer. You will need a new PIN to pair with it again." onClick={() => void run((b) => b.forgetHost(h.hostId))}>Forget</button>
          </div>
        ))}
      </section>

      <details className="dx-card dx-details" open={addrOpen || rows === 0} onToggle={(e) => setAddrOpen((e.currentTarget as HTMLDetailsElement).open)}>
        <summary title="Type the master's address yourself. Use this if the master does not appear in the list.">Connect by address</summary>
        <p className="hint">The address is shown on the master in Settings → Remote & network → Desktop remote (for example 192.168.1.20:8766).</p>
        <div className="dx-item">
          <input className="dx-input" aria-label="Master address" placeholder="192.168.1.20:8766" value={address} onChange={(e) => setAddress(e.target.value)} />
          <button disabled={!address} title={CHECK_TIP} onClick={() => void doProbe(address)}>Check</button>
        </div>
      </details>
      {probe && "error" in probe && <p className="dx-alert" role="alert">{probe.error}</p>}
      {probe && !("error" in probe) && (
        <section className="dx-card">
          <h4>Pair with {probe.session}</h4>
          <p><span className="hint">{probe.device} · {probe.os} · v{probe.appVersion} · protocol {probe.protoMin}–{probe.protoMax}</span> <span className={`remote-pill ${probe.compat === "compatible" ? "ok" : "warn"}`}>{probe.compat === "compatible" ? "Compatible" : probe.compatNote}</span></p>
          <p className="hint">Security code: <b>{probe.fingerprintShort}</b>. The master shows the same code when you pair; if the codes differ, do not continue.{!probe.pairing && " The master is not currently showing a pairing PIN: press “Show a pairing PIN” on it first."}</p>
          <div className="dx-item">
            <label className="dx-field" title="The 6-digit PIN shown on the master">PIN <input className="dx-input" value={pin} inputMode="numeric" maxLength={6} style={{ width: 96 }} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} /></label>
            <label className="dx-field" title="How this computer appears on the master (for example “Studio PC”)">This computer's name <input className="dx-input" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} /></label>
            <button className="dx-primary" disabled={probe.compat !== "compatible" || pin.length !== 6} title="Send the PIN to the master. Its operator then has to approve this computer before you are connected." onClick={() => void run((b) => b.pairWith(`${probe.address.host}:${probe.address.port}`, pin, name))}>Pair</button>
          </div>
        </section>
      )}
      {r.pairing && (
        <p className={r.pairing.stage === "failed" ? "dx-alert" : "hint"} role="status">
          {r.pairing.stage === "failed" ? r.pairing.message : r.pairing.stage === "done" ? "Paired." : r.pairing.message}
          {r.pairing.stage === "awaiting-approval" && <> <button title="Stop waiting for the master's approval" onClick={() => void run((b) => b.cancelPairing())}>Cancel</button></>}
        </p>
      )}
      {continueButton && (
        <button className="dx-startup-go dx-primary" disabled={!targetId} onClick={() => targetId && connect(targetId)}
          title={targetId ? `Connect to ${targetName} and open the remote console.` : "No paired master yet. Choose “Pair…” on a master above (or use Connect by address) first."}>
          {targetName ? `Connect to ${targetName}` : "Connect to a master"} <span aria-hidden="true">→</span>
        </button>
      )}
    </div>
  );
}
