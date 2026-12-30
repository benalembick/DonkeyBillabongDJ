/** Online Media Studio: the workspace shell under Audio Sources. */
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import type { EngineStatus } from "../../media-studio/types";
import { useApp } from "../context";
import { ClipTab } from "./ClipTab";
import { DiscoverTab, PlaylistsTab, UrlTab } from "./ImportTabs";
import { HistoryTab, QueueTab, SettingsTab } from "./ManageTabs";
import { openHelp } from "../help/helpNav";
import { LiveTab } from "./LiveTab";
import { useKept, type Tab } from "./shared";
import { errorText, mediaStudioStore, type MediaStudioStore } from "./store";
import "./media-studio.css";

const TABS: [Tab, string][] = [["discover", "Discover"], ["url", "URL Import"], ["playlists", "Playlists"], ["clip", "Clip Studio"], ["live", "Live & Watch"], ["queue", "Queue"], ["history", "History"], ["settings", "Settings"]];
const MODE = { preparation: "Preparation", background: "Background", live: "Live Performance" };

export function MediaStudioWorkspace() {
  const app = useApp();
  const store = mediaStudioStore(app);
  if (!store) return <div className="media-studio"><h2>Online Media Studio</h2><p>This feature is available in the desktop app.</p></div>;
  return <Studio store={store} />;
}

function Studio({ store }: { store: MediaStudioStore }) {
  const bridge = (window.dbdjDesktop as unknown as { mediaStudio: import("../../media-studio/types").MediaStudioBridge }).mediaStudio;
  const [tab, setTab] = useKept<Tab>("tab", "url");
  const [engine, setEngine] = useState<EngineStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const queue = useSyncExternalStore(store.subscribe, store.get);
  const onEngine = useCallback((s: EngineStatus) => setEngine(s), []);
  useEffect(() => {
    void store.refresh().catch((e) => setError(errorText(e)));
    void bridge.call("engineStatus", {}).then(setEngine).catch((e) => setError(errorText(e)));
  }, [store, bridge]);
  const waiting = queue.jobs.filter((j) => !["completed", "cancelled"].includes(j.state)).length;
  const props = { bridge, go: setTab };

  return (
    <div className="media-studio">
      <header className="ms-head">
        <h2>Online Media Studio</h2>
        <span className="ms-hint">Powered by yt-dlp</span>
        <span className="ms-grow" />
        <button onClick={() => openHelp("online-media")} title="Open the Online Media Studio guide">? Help</button>
        {engine && <button className={`ms-badge ${engine.ytdlp.available ? "ms-el-open-licence" : "ms-el-needs-statement"}`} onClick={() => setTab("settings")}>{engine.ytdlp.available ? `● Engine ready ${engine.ytdlp.version}` : "○ Engine not installed"}</button>}
        <span className={`ms-badge${queue.mode === "live" ? " ms-el-needs-statement" : ""}`} title={queue.modeReason}>Mode: {MODE[queue.mode]}</span>
      </header>
      <nav className="ms-tabs" role="tablist">
        {TABS.map(([id, label]) => <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? "active" : ""} onClick={() => setTab(id)}>{label}{id === "queue" && waiting ? ` (${waiting})` : ""}</button>)}
      </nav>
      {error && <div className="ms-error">⚠ {error}</div>}
      {engine && !engine.ytdlp.available && tab !== "settings" && (
        <div className="ms-notice">YouTube, SoundCloud, Vimeo and Bandcamp need the optional yt-dlp engine. Internet Archive works without it. <button className="linklike" onClick={() => setTab("settings")}>Install it in Settings</button></div>
      )}
      {engine?.ytdlp.source === "system" && tab !== "settings" && (
        <div className="ms-notice">Using the yt-dlp already on your computer ({engine.ytdlp.version}). If downloads fail, install the app's own up-to-date copy. <button className="linklike" onClick={() => setTab("settings")}>Open Settings</button></div>
      )}
      <div className="ms-body">
        {tab === "discover" && <DiscoverTab {...props} />}
        {tab === "url" && <UrlTab {...props} />}
        {tab === "playlists" && <PlaylistsTab {...props} />}
        {tab === "clip" && <ClipTab {...props} />}
        {tab === "live" && <LiveTab {...props} />}
        {tab === "queue" && <QueueTab {...props} store={store} />}
        {tab === "history" && <HistoryTab {...props} />}
        {tab === "settings" && <SettingsTab {...props} onEngine={onEngine} />}
      </div>
    </div>
  );
}
