/** Live recording and watched sources. */
import { useEffect, useState } from "react";
import type { LiveInfo, LiveStatus, WatchList } from "../../media-studio/types";
import { bytes, duration, ErrorLine, Panel, setKept, useKept, type TabProps } from "./shared";
import { errorText } from "./store";

function Recorder({ bridge }: TabProps) {
  const [url, setUrl] = useKept("live.url", "");
  const [info, setInfo] = useKept<LiveInfo | null>("live.info", null);
  const [status, setStatus] = useState<LiveStatus | null>(null);
  const [rights, setRights] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const running = status?.state === "recording" || status?.state === "saving";

  useEffect(() => {
    const read = () => void bridge.call("liveStatus", null).then(setStatus).catch(() => undefined);
    read();
    const t = setInterval(read, 1000);
    return () => clearInterval(t);
  }, [bridge]);

  const check = async () => {
    setBusy(true); setError(null); setInfo(null); setRights(false);
    try { setInfo(await bridge.call("liveInspect", { url })); }
    catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  };
  const start = async (kind: "audio" | "video") => {
    setError(null);
    try { setStatus(await bridge.call("liveStart", { inspectionId: info!.inspectionId, kind, rightsConfirmed: rights })); }
    catch (e) { setError(errorText(e)); }
  };

  return (
    <Panel title="Record a live stream">
      <form className="ms-bar" onSubmit={(e) => { e.preventDefault(); void check(); }}>
        <input className="ms-grow" aria-label="Live stream link" placeholder="YouTube or Vimeo link to a stream that is live now" value={url} onChange={(e) => setUrl(e.target.value)} />
        <button type="submit" disabled={busy || running || !url.trim()}>{busy ? "Checking…" : "Check stream"}</button>
      </form>
      <ErrorLine text={error} />
      {info && !running && (
        <>
          <b>{info.title}</b>
          <span className="ms-hint">{info.creator} · live now</span>
          <label className="ms-rights"><input type="checkbox" checked={rights} onChange={(e) => setRights(e.target.checked)} /><span>I have permission to record this stream and use it.</span></label>
          <div className="ms-row">
            {info.hasVideo && <button className="primary" disabled={!rights} onClick={() => void start("video")}>● Record video</button>}
            <button disabled={!rights} onClick={() => void start("audio")}>● Record audio only</button>
          </div>
        </>
      )}
      {status && status.state !== "idle" && (
        <div className="ms-notice">
          {status.state === "recording" ? "● Recording" : status.state === "saving" ? "Saving" : status.state === "done" ? "Saved" : "Failed"}: {status.title} · {duration(status.seconds)} · {bytes(status.bytes)}
          {status.message && <div>{status.message}</div>}
          {status.state === "recording" && (
            <div className="ms-row">
              <button onClick={() => void bridge.call("liveStop", { keep: true })}>■ Stop and keep</button>
              <button onClick={() => void bridge.call("liveStop", { keep: false })}>Discard</button>
            </div>
          )}
        </div>
      )}
      <p className="ms-hint">Recording starts from the live moment and stops at the time and size limits in Settings. Closing the app discards a recording in progress.</p>
    </Panel>
  );
}

function Watches({ bridge, go }: TabProps) {
  const [list, setList] = useState<WatchList | null>(null);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (work: () => Promise<WatchList>) => {
    setBusy(true); setError(null);
    try { setList(await work()); return true; }
    catch (e) { setError(errorText(e)); return false; }
    finally { setBusy(false); }
  };
  useEffect(() => { void bridge.call("watches", null).then(setList).catch((e) => setError(errorText(e))); }, [bridge]);
  const inspect = (target: string) => { setKept("url.text", target); setKept("url.auto", target); go("url"); };

  return (
    <Panel title="Watched channels and playlists">
      <form className="ms-bar" onSubmit={(e) => { e.preventDefault(); void run(() => bridge.call("watchAdd", { url })).then((ok) => ok && setUrl("")); }}>
        <input className="ms-grow" aria-label="Channel or playlist link" placeholder="YouTube channel or playlist, SoundCloud set, or Bandcamp album" value={url} onChange={(e) => setUrl(e.target.value)} />
        <button type="submit" disabled={busy || !url.trim()}>Watch</button>
        <button type="button" disabled={busy || !list?.watches.length} onClick={() => void run(() => bridge.call("watchCheck", {}))}>{busy ? "Working…" : "Check all now"}</button>
      </form>
      <label className="ms-rights"><input type="checkbox" checked={list?.auto ?? true} onChange={(e) => void run(() => bridge.call("watchAuto", { on: e.target.checked }))} /><span>Check every few hours while the app is open. Nothing is downloaded automatically.</span></label>
      <ErrorLine text={error} />
      {list?.watches.map((w) => (
        <div key={w.id} className="ms-watch">
          <div className="ms-row">
            <b className="ms-grow">{w.title}{w.fresh.length ? ` · ${w.fresh.length} new` : ""}</b>
            <span className="ms-hint">{w.lastCheckedAt ? `Checked ${new Date(w.lastCheckedAt).toLocaleString()}` : ""}</span>
            {!!w.fresh.length && <button onClick={() => void run(() => bridge.call("watchDismiss", { id: w.id }))}>Clear new</button>}
            <button onClick={() => void run(() => bridge.call("watchRemove", { id: w.id }))}>Stop watching</button>
          </div>
          {w.error && <div className="ms-error">⚠ {w.error}</div>}
          {!!w.fresh.length && (
            <ul className="ms-list">
              {w.fresh.map((e) => (
                <li key={e.sourceId}>
                  {e.title} <span className="ms-hint">{duration(e.durationS)}</span>{" "}
                  <button onClick={() => inspect(e.url)}>Inspect</button>{" "}
                  <button onClick={() => void run(() => bridge.call("watchDismiss", { id: w.id, sourceId: e.sourceId }))}>Dismiss</button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
    </Panel>
  );
}

export function LiveTab(props: TabProps) {
  return <><Recorder {...props} /><Watches {...props} /></>;
}
