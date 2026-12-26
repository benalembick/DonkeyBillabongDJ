/** Settings → Remote & network: an overview of cards plus one page per topic (operating mode, mobile remote, desktop remote, devices, remote audio, network). */
import type { ReactNode } from "react";
import { DesktopRemotePanels, DistributedSettings, MODES, useDist } from "../distributed/DistributedSettings";
import { RemoteSettings } from "../remote/RemoteSettings";
import { useRemoteStatus } from "../remote/useRemote";
import { AUDIO_MODES } from "../../remote/audio";
import { NETWORK_PAGES, useNetworkPage, type NetworkPage } from "./networkNav";
import "./network.css";

const ICONS: Record<NetworkPage, ReactNode> = {
  overview: <svg viewBox="0 0 24 24"><rect x="4" y="4" width="6.5" height="6.5" rx="1.5" /><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5" /><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" /><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5" /></svg>,
  mode: <svg viewBox="0 0 24 24"><path d="M4 7h10M18 7h2M4 17h2M10 17h10" /><circle cx="16" cy="7" r="2" /><circle cx="8" cy="17" r="2" /></svg>,
  mobile: <svg viewBox="0 0 24 24"><rect x="7" y="3" width="10" height="18" rx="2" /><path d="M11 18h2" /></svg>,
  desktop: <svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8M12 16v4" /></svg>,
  devices: <svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3" /><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6" /><circle cx="17" cy="9" r="2.2" /><path d="M16 14.2c2.9 0 5 2 5 4.8" /></svg>,
  audio: <svg viewBox="0 0 24 24"><path d="M4 10v4h4l5 4V6l-5 4z" /><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11" /></svg>,
  network: <svg viewBox="0 0 24 24"><circle cx="12" cy="5" r="2.2" /><circle cx="5" cy="19" r="2.2" /><circle cx="19" cy="19" r="2.2" /><path d="M12 7.2v5M12 12.2l-6 5M12 12.2l6 5" /></svg>,
};
export const networkIcon = (id: NetworkPage): ReactNode => <span className="ns-ico">{ICONS[id]}</span>;

function Card({ id, label, value, note, onClick }: { id: NetworkPage; label: string; value: string; note?: string; onClick: () => void }) {
  return (
    <button type="button" className="ns-card" onClick={onClick} title={`Open ${label}`}>
      {networkIcon(id)}
      <span className="ns-card-text"><small>{label}</small><b>{value}</b>{note && <em>{note}</em>}</span>
      <span className="ns-chev" aria-hidden="true">›</span>
    </button>
  );
}

function Overview({ go }: { go: (p: NetworkPage) => void }) {
  const { st: ds } = useDist();
  const rs = useRemoteStatus();
  const mode = ds ? MODES.find((m) => m.id === ds.settings.mode)?.label ?? ds.settings.mode : "—";
  const mobile = !rs ? "Not available" : rs.running ? (rs.locked ? "Running — control locked" : "Enabled") : "Disabled";
  let desktop = "Off (Standalone)";
  if (ds?.settings.mode === "master") desktop = ds.host.running ? `Hosting on ${ds.host.address?.host}:${ds.host.address?.port}` : "Not listening";
  if (ds?.settings.mode === "remote") desktop = ds.remote.phase === "live" ? `Connected to ${ds.remote.host?.name ?? "a master"}` : ds.remote.phase === "retrying" ? "Connection lost — retrying" : "Not connected";
  const connected = (rs?.clients.length ?? 0) + (ds?.host.clients.length ?? 0);
  const trusted = (rs?.devices.length ?? 0) + (ds?.host.devices.length ?? 0);
  const a = rs?.settings.audio;
  const audio = !a ? "Not available" : !a.enabled ? "Off" : AUDIO_MODES.find((m) => m.id === a.mode)?.label ?? a.mode;
  const waiting = (rs?.approvals.length ?? 0) + (ds?.host.pending.length ?? 0);
  return (
    <div className="ns-cards">
      <Card id="mode" label="Operating mode" value={mode} onClick={() => go("mode")} />
      <Card id="mobile" label="Mobile remote" value={mobile} onClick={() => go("mobile")} />
      <Card id="desktop" label="Desktop remote" value={desktop} onClick={() => go("desktop")} />
      <Card id="devices" label="Devices" value={`${connected} connected · ${trusted} trusted`} note={waiting ? `${waiting} waiting for your approval` : undefined} onClick={() => go("devices")} />
      <Card id="audio" label="Remote audio" value={audio} onClick={() => go("audio")} />
      <Card id="network" label="Network & diagnostics" value="Addresses, ports and connection measurements" onClick={() => go("network")} />
    </div>
  );
}

function NetworkInfo() {
  const { st: ds } = useDist();
  const rs = useRemoteStatus();
  const all = ds?.interfaces ?? [];
  const v4 = all.filter((a) => !a.address.includes(":"));
  const addrs = v4.length ? v4 : all; // IPv6 duplicates of the same adapter are noise for this page
  return (
    <section className="ns-block">
      <h4>This computer's network addresses</h4>
      {addrs.length === 0 ? <p className="hint">No Wi-Fi or Ethernet connection with a local address was found.</p> : (
        <table className="remote-table"><tbody>{addrs.map((a) => <tr key={`${a.iface}-${a.address}`}><td><b>{a.label}</b>{a.virtual && <span className="hint"> (virtual adapter)</span>}</td><td>{a.address}</td></tr>)}</tbody></table>
      )}
      <p className="hint">Mobile remote {rs?.running ? <>is listening on port <b>{rs.port}</b>{rs.url ? <> at <b>{rs.url}</b></> : null}</> : "is off"}. Desktop remote {ds?.settings.mode === "master" ? <>{ds.host.running ? <>is listening on <b>{ds.host.address?.host}:{ds.host.address?.port}</b></> : "is not listening"}</> : ds?.settings.mode === "remote" ? "is in Desktop Remote mode (it connects out; nothing listens)" : "is off"}. Change ports and the network connection on the Mobile remote and Desktop remote pages.</p>
    </section>
  );
}

export function RemoteNetworkSettings() {
  const [page, setPage] = useNetworkPage();
  const meta = NETWORK_PAGES.find((p) => p.id === page) ?? NETWORK_PAGES[0];
  return (
    <div className="ns-page" data-settings="network">
      <div className="ns-crumb">
        <button type="button" className="link" onClick={() => setPage("overview")}>Remote &amp; network</button><span> / </span><span>{meta.label}</span>
      </div>
      <h2>{meta.title}</h2>
      <p className="ns-desc">{meta.desc}</p>
      {page === "overview" && <Overview go={setPage} />}
      {page === "mode" && <DistributedSettings variant="mode" />}
      {page === "mobile" && <RemoteSettings section="mobile" />}
      {page === "desktop" && <DesktopRemotePanels part="hosting" goMode={() => setPage("mode")} />}
      {page === "devices" && <><RemoteSettings section="devices" /><DesktopRemotePanels part="devices" goMode={() => setPage("mode")} /></>}
      {page === "audio" && <RemoteSettings section="audio" />}
      {page === "network" && <><NetworkInfo /><RemoteSettings section="diagnostics" /></>}
    </div>
  );
}
