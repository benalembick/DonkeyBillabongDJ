/** Queue, History and Settings. */
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { PROVIDERS } from "../../media-studio/policy";
import { ACTIVE_STATES, FINISHED_STATES, type EngineStatus, type Job, type Settings, type StorageUsage } from "../../media-studio/types";
import { bytes, duration, ErrorLine, Panel, setKept, type TabProps } from "./shared";
import { errorText, type MediaStudioStore } from "./store";

const STAGE: Record<Job["state"], string> = { queued: "Queued", deferred: "Deferred (performing)", acquiring: "Downloading", converting: "Converting", validating: "Checking", importing: "Importing", completed: "Completed", failed: "Failed", cancelled: "Cancelled", interrupted: "Interrupted" };
const destination = (j: Job) => (j.choice.kind === "video" ? "Visual media" : j.playlist ? `Library · ${j.playlist}` : "Library");

export function QueueTab({ bridge, store }: TabProps & { store: MediaStudioStore }) {
  const q = useSyncExternalStore(store.subscribe, store.get);
  const [error, setError] = useState<string | null>(null);
  const call = (p: Promise<unknown>) => void p.catch((e) => setError(errorText(e)));
  const act = (id: string, action: "cancel" | "retry" | "remove" | "up" | "down") => call(bridge.call("jobAction", { id, action }));
  return (
    <>
      <div className="ms-bar">
        <button onClick={() => call(bridge.call("setPaused", { paused: !q.paused }))}>{q.paused ? "▶ Resume scheduling" : "❚❚ Pause scheduling"}</button>
        <button onClick={() => call(bridge.call("clearFinished", null))}>Clear finished</button>
        <button onClick={() => call(bridge.call("reveal", { id: "downloads" }))}>Open downloads folder</button>
        <span className="ms-hint ms-grow">{q.paused ? "Paused: running jobs finish, waiting jobs stay." : q.modeReason ? `${q.modeReason}.` : ""}</span>
      </div>
      <ErrorLine text={error} />
      {!q.jobs.length && <p className="ms-hint">The queue is empty.</p>}
      {!!q.jobs.length && (
        <table className="ms-table">
          <thead><tr><th>Title</th><th>Source → destination</th><th>Stage</th><th>Progress</th><th>Speed</th><th /></tr></thead>
          <tbody>
            {q.jobs.map((j) => (
              <tr key={j.id}>
                <td className="ms-title" title={j.title}>{j.title}{j.error && <div className="ms-error">{j.error}</div>}</td>
                <td>{PROVIDERS[j.provider].name} → {destination(j)}</td>
                <td className={`ms-state-${j.state}`}>{STAGE[j.state]}{j.reused ? " (existing file)" : ""}</td>
                <td>{j.progress != null ? <><progress max={1} value={j.progress} /> {Math.round(j.progress * 100)}%</> : ACTIVE_STATES.includes(j.state) || j.state === "importing" ? <progress /> : "—"}</td>
                <td>{j.speedBps ? `${bytes(j.speedBps)}/s` : "—"}{j.etaS != null ? ` · ${duration(j.etaS)} left` : ""}</td>
                <td className="ms-actions">
                  {(ACTIVE_STATES.includes(j.state) || j.state === "queued" || j.state === "deferred") && <button onClick={() => act(j.id, "cancel")}>Cancel</button>}
                  {["failed", "cancelled", "interrupted"].includes(j.state) && <button onClick={() => act(j.id, "retry")}>Retry</button>}
                  {(j.state === "queued" || j.state === "deferred") && <><button title="Move up" onClick={() => act(j.id, "up")}>↑</button><button title="Move down" onClick={() => act(j.id, "down")}>↓</button></>}
                  {(FINISHED_STATES.includes(j.state) || j.state === "queued" || j.state === "deferred") && <button onClick={() => act(j.id, "remove")}>Remove</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

export function HistoryTab({ bridge, go }: TabProps) {
  const [items, setItems] = useState<Job[] | null>(null);
  const [filter, setFilter] = useState("all");
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => bridge.call("history", null).then(setItems).catch((e) => setError(errorText(e))), [bridge]);
  useEffect(() => { void load(); }, [load]);
  const shown = (items ?? []).filter((j) => (filter === "all" || j.state === filter) && `${j.title} ${j.creator}`.toLowerCase().includes(text.toLowerCase()));
  return (
    <>
      <div className="ms-bar">
        <input className="ms-grow" aria-label="Filter history" placeholder="Filter by title or creator" value={text} onChange={(e) => setText(e.target.value)} />
        <select aria-label="Status" value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="all">All results</option><option value="completed">Completed</option><option value="failed">Failed</option><option value="cancelled">Cancelled</option><option value="interrupted">Interrupted</option>
        </select>
      </div>
      <ErrorLine text={error} />
      {items && !shown.length && <p className="ms-hint">Nothing here yet.</p>}
      {!!shown.length && (
        <table className="ms-table">
          <thead><tr><th>Date</th><th>Title</th><th>Source</th><th>Source format</th><th>Saved</th><th>Size</th><th>Status</th><th /></tr></thead>
          <tbody>
            {shown.map((j) => (
              <tr key={j.id}>
                <td>{new Date(j.updatedAt).toLocaleString()}</td>
                <td className="ms-title" title={j.outputPath ?? j.title}>{j.title}{j.error && <div className="ms-error">{j.error}</div>}</td>
                <td title={`${j.sourceId}\n${j.statementAt ? "Permission confirmed " + new Date(j.statementAt).toLocaleString() : j.licenceUrl ?? ""}`}>{PROVIDERS[j.provider].name} · {j.statementAt ? "confirmed" : "open licence"}</td>
                <td>{j.sourceFormat ?? "—"}</td>
                <td>{j.savedFormat ? `${j.savedFormat} · ${destination(j)}` : "—"}{j.reused ? " (duplicate: existing file kept)" : ""}</td>
                <td>{bytes(j.sizeBytes)}</td>
                <td className={`ms-state-${j.state}`}>{STAGE[j.state]}</td>
                <td className="ms-actions">
                  {j.outputPath && <button onClick={() => void bridge.call("reveal", { id: j.id }).catch((e) => setError(errorText(e)))}>Show file</button>}
                  <button onClick={() => { setKept("url.text", j.url); setKept("url.auto", j.url); go("url"); }}>Re-inspect</button>
                  <button title="Removes this record only; the file is kept" onClick={() => void bridge.call("removeHistory", { id: j.id }).then(load)}>Delete record</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

export function SettingsTab({ bridge, onEngine }: TabProps & { onEngine: (s: EngineStatus) => void }) {
  const [engine, setEngine] = useState<EngineStatus | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [usage, setUsage] = useState<StorageUsage | null>(null);
  const [logs, setLogs] = useState<string[]>([]);
  const [update, setUpdate] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const got = useCallback((s: EngineStatus) => { setEngine(s); onEngine(s); }, [onEngine]);
  const task = async (label: string, work: () => Promise<void>) => {
    setBusy(label); setError(null);
    try { await work(); } catch (e) { setError(errorText(e)); }
    finally { setBusy(null); void bridge.call("logs", null).then(setLogs); }
  };
  useEffect(() => {
    void task("Checking components…", async () => {
      setSettings(await bridge.call("settings", null));
      got(await bridge.call("engineStatus", {}));
      setUsage(await bridge.call("usage", null));
    });
  }, [bridge]);

  const save = (patch: Partial<Settings>) => void task("Saving…", async () => {
    setSettings(await bridge.call("saveSettings", patch));
    got(await bridge.call("engineStatus", {}));
  });
  const install = () => void task("Downloading and verifying yt-dlp…", async () => {
    const info = await bridge.call("engineCheckUpdate", null);
    if (!window.confirm(`Download yt-dlp ${info.latest}${info.sizeBytes ? ` (${bytes(info.sizeBytes)})` : ""} from the official GitHub release?\n\nIts signature and checksum are verified before it is used. The program is published under GPLv3+ (github.com/yt-dlp/yt-dlp).`)) return;
    got(await bridge.call("engineInstall", null));
    setUpdate(null);
    setUsage(await bridge.call("usage", null));
  });
  const number = (label: string, key: "concurrency" | "rateLimitKBps" | "maxSizeMB" | "maxDurationMin", min: number) => (
    <label>{label}<input type="number" min={min} defaultValue={settings![key]} key={settings![key]} onBlur={(e) => Number(e.target.value) !== settings![key] && save({ [key]: Number(e.target.value) })} /></label>
  );

  return (
    <>
      <ErrorLine text={error} />
      {busy && <p className="ms-hint">{busy}</p>}
      <div className="ms-split">
        <Panel title="Components">
          {engine && (
            <dl className="ms-dl">
              <dt>yt-dlp</dt>
              <dd>{engine.ytdlp.available ? <span className="ms-ok">● {engine.ytdlp.version} ({engine.ytdlp.source === "managed" ? "installed by this app" : "your own installation"})</span> : <span className="ms-warn">○ {engine.ytdlp.problem ?? "Not installed"}</span>}
                {engine.ytdlp.path && <div className="ms-hint">{engine.ytdlp.path}</div>}</dd>
              <dt>FFmpeg</dt><dd>{engine.ffmpeg.available ? <span className="ms-ok">● {engine.ffmpeg.version} (bundled)</span> : <span className="ms-warn">○ Unavailable</span>}</dd>
              <dt>FFprobe</dt><dd>Not needed (the app reads file details itself)</dd>
              <dt>JavaScript runtime</dt><dd className={engine.jsRuntime.available ? "ms-ok" : "ms-warn"}>{engine.jsRuntime.description}</dd>
            </dl>
          )}
          <div className="ms-row">
            {engine?.platformAsset && <button className="primary" disabled={!!busy} onClick={install}>{engine.managedVersions.length ? "Update / reinstall…" : "Install yt-dlp…"}</button>}
            <button disabled={!!busy} onClick={() => void task("Checking for updates…", async () => { const r = await bridge.call("engineCheckUpdate", null); setUpdate(r.updateAvailable ? `Version ${r.latest} is available.` : `Up to date (${r.latest}).`); })}>Check for update</button>
            {(engine?.managedVersions.length ?? 0) > 1 && <button disabled={!!busy} onClick={() => void task("Rolling back…", async () => got(await bridge.call("engineRollback", null)))}>Roll back</button>}
            {!!engine?.managedVersions.length && <button disabled={!!busy} onClick={() => window.confirm("Remove the yt-dlp installed by this app?") && void task("Removing…", async () => got(await bridge.call("engineRemove", null)))}>Remove</button>}
            <button disabled={!!busy} onClick={() => void task("Checking components…", async () => got(await bridge.call("engineStatus", { force: true })))}>Recheck</button>
          </div>
          {update && <div className="ms-notice">{update}</div>}
          {settings && (
            <div className="ms-form ms-form-row">
              <label>Use<select value={settings.engineSource} onChange={(e) => save({ engineSource: e.target.value as Settings["engineSource"] })}><option value="managed">The app's own copy</option><option value="system" disabled={!engine?.systemFound}>My installation{engine?.systemFound ? ` (${engine.systemFound.version})` : " (none found)"}</option></select></label>
              <label>Update channel<select value={settings.channel} onChange={(e) => save({ channel: e.target.value as Settings["channel"] })}><option value="stable">Stable</option><option value="nightly">Nightly</option></select></label>
            </div>
          )}
        </Panel>
        {settings && (
          <Panel title="Downloads and performance">
            <div className="ms-form">
              <label>Download folder<div className="ms-row"><input className="ms-grow" readOnly value={settings.downloadDir} title={settings.downloadDir} /><button onClick={() => void task("", async () => setSettings(await bridge.call("pickDownloadDir", null)))}>Change…</button></div></label>
              <div className="ms-form-row ms-form">
                {number("Jobs at once (1–3)", "concurrency", 1)}
                {number("Speed limit KB/s (0 = none)", "rateLimitKBps", 0)}
                {number("Largest file (MB)", "maxSizeMB", 10)}
                {number("Longest item (minutes)", "maxDurationMin", 1)}
              </div>
              <label className="ms-check"><input type="checkbox" checked={settings.performanceAware} onChange={(e) => save({ performanceAware: e.target.checked })} /> Slow down or wait while decks or Program output are running</label>
              <label className="ms-check"><input type="checkbox" checked={settings.forceLive} onChange={(e) => save({ forceLive: e.target.checked })} /> Live Performance mode (start no new jobs, no installs)</label>
              <small className="ms-hint">Imported audio is analysed by the library's usual analysis, which follows its own playback-priority setting.</small>
            </div>
          </Panel>
        )}
      </div>
      <Panel title="Storage" actions={<button disabled={!!busy} onClick={() => void task("Clearing…", async () => setUsage(await bridge.call("clearCache", null)))}>Clear cache</button>}>
        {usage && <div className="ms-row">Downloads {bytes(usage.downloadBytes)} · Temporary {bytes(usage.stagingBytes)} · Cache {bytes(usage.cacheBytes)} · Engine {bytes(usage.engineBytes)} · Free on disk {bytes(usage.freeBytes)}</div>}
      </Panel>
      <Panel title="Diagnostics">
        <pre className="ms-log">{logs.length ? logs.join("\n") : "No messages."}</pre>
      </Panel>
    </>
  );
}
