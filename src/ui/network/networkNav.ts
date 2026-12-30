/** Sub-pages of Settings → Remote & network, shared by the settings side menu and the page itself. */
import { useSyncExternalStore } from "react";

export type NetworkPage = "overview" | "mode" | "mobile" | "desktop" | "devices" | "audio" | "network";
export const NETWORK_PAGES: { id: NetworkPage; label: string; title: string; desc: string }[] = [
  { id: "overview", label: "Overview", title: "Remote & Network", desc: "Manage your remote connections." },
  { id: "mode", label: "Operating mode", title: "Operating mode", desc: "Choose how this computer is used: on its own, as the Master that hosts a session, or as a Desktop Remote that controls another computer." },
  { id: "mobile", label: "Mobile remote", title: "Mobile remote", desc: "Control the decks, mixer, library and Auto DJ from a phone or tablet on the same network. Off by default." },
  { id: "desktop", label: "Desktop remote", title: "Desktop remote", desc: "Host a session for other DonkeyBillabongDJ computers, or connect to a master. Which one depends on the operating mode." },
  { id: "devices", label: "Devices", title: "Devices", desc: "Phones, tablets and computers that are connected now or trusted to connect." },
  { id: "audio", label: "Remote audio", title: "Remote audio", desc: "Let a phone, tablet or laptop listen to this computer's mix. Off by default." },
  { id: "network", label: "Network & diagnostics", title: "Network & diagnostics", desc: "This computer's network addresses, ports and connection measurements." },
];

const KEY = "dbdj.settings.network.page";
const isPage = (v: unknown): v is NetworkPage => NETWORK_PAGES.some((p) => p.id === v);
let current: NetworkPage = (() => { try { const v = localStorage.getItem(KEY); return isPage(v) ? v : "overview"; } catch { return "overview"; } })();
const listeners = new Set<() => void>();

export function setNetworkPage(p: NetworkPage): void {
  if (p === current) return;
  current = p;
  try { localStorage.setItem(KEY, p); } catch { /* not persisted */ }
  for (const l of listeners) l();
}
export function useNetworkPage(): [NetworkPage, (p: NetworkPage) => void] {
  const page = useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; }, () => current, () => "overview" as NetworkPage);
  return [page, setNetworkPage];
}
