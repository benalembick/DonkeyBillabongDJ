/** Review → Missing Files and File Locations: reconnect moved files, and gather the collection into one folder. */
import { useCallback, useEffect, useMemo, useState } from "react";
import { baseName, summariseFolders, summariseLocations, type Relink } from "../../library/fileLocations";
import type { HomeSettings } from "../../library/LibraryFiles";
import { useApp, useLibraryState } from "../context";

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const size = (bytes: number) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`);
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Library refs whose file can't be found. Rechecked when tracks are added or removed. */
export function useMissingFiles(): { missing: string[]; checking: boolean; recheck: () => void } {
  const app = useApp();
  const lib = useLibraryState();
  const [missing, setMissing] = useState<string[]>([]);
  const [checking, setChecking] = useState(false);
  const [tick, setTick] = useState(0);
  const refs = useMemo(() => lib.tracks.map((t) => t.ref).join("\n"), [lib.tracks]);
  useEffect(() => {
    let live = true;
    setChecking(true);
    void app.files.missing().then((m) => { if (live) setMissing(m); }).catch(() => undefined).finally(() => { if (live) setChecking(false); });
    return () => { live = false; };
  }, [app, refs, tick]);
  return { missing, checking, recheck: useCallback(() => setTick((n) => n + 1), []) };
}

export function MissingFilesPanel() {
  const app = useApp();
  const lib = useLibraryState();
  const { missing, checking, recheck } = useMissingFiles();
  const [found, setFound] = useState<Relink[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const tracks = useMemo(() => new Map(lib.tracks.map((t) => [t.ref, t])), [lib.tracks]);

  const run = async (what: string, fn: () => Promise<void>) => {
    setBusy(what); setError(null);
    try { await fn(); } catch (e) { setError(message(e)); }
    setBusy(null);
  };
  const searchFolder = () => run("Searching…", async () => {
    const folder = await app.files.pickFolder();
    if (folder) setFound(await app.files.search(missing, folder));
  });
  const locate = (ref: string) => run("Reconnecting…", async () => {
    const to = await app.files.pickFile();
    if (!to) return;
    if (baseName(to).toLowerCase() !== baseName(ref).toLowerCase() && !window.confirm(`The file you chose has a different name:\n\n${baseName(ref)}\n→ ${baseName(to)}\n\nUse it for this track?`)) return;
    await app.files.relink([{ from: ref, to, how: "same name" }]);
  });
  const apply = () => run("Reconnecting…", () => app.files.relink(found!));

  if (!app.files.available) return <div className="dup-panel"><p className="dup-empty">Finding files is only available in the desktop app.</p></div>;
  return (
    <div className="dup-panel">
      <header className="dup-head">
        <h2>Missing Files</h2>
        <span className="hint">{checking ? "Checking…" : missing.length ? `${count(missing.length, "track")} can't be found` : "Every file is where the library expects it"}</span>
        <span className="file-actions">
          <button disabled={!!busy || checking} onClick={recheck}>Check again</button>
          <button className="primary" disabled={!!busy || !missing.length} onClick={() => void searchFolder()}>Locate missing files…</button>
        </span>
      </header>
      <p className="hint dup-explain">Choose the folder your music moved to; its subfolders are searched too. Reconnected tracks keep their playlists, crates, rating, tags and cues. A drive that isn’t plugged in also shows here.</p>
      {busy && <p className="dup-note" role="status">{busy}</p>}
      {error && <p className="dup-error" role="alert">{error}</p>}
      {found && (
        <section className="dup-group" role="status">
          <h3>{found.length ? `Found ${found.length} of ${missing.length}` : "No matching files in that folder"}</h3>
          {found.length > 0 && <>
            <table className="dup-table"><thead><tr><th>Track file</th><th>Found at</th><th>Match</th></tr></thead><tbody>
              {found.map((f) => <tr key={f.from}><td title={f.from}>{baseName(f.from)}</td><td title={f.to}>{f.to}</td><td>{f.how === "same file" ? "✓ identical file" : "name only"}</td></tr>)}
            </tbody></table>
            <p className="file-actions"><button className="primary" disabled={!!busy} onClick={() => void apply()}>Reconnect {count(found.length, "track")}</button><button onClick={() => setFound(null)}>Cancel</button><span className="hint">The app window reloads afterwards.</span></p>
          </>}
        </section>
      )}
      {missing.length > 0 && (
        <table className="dup-table"><thead><tr><th>Track</th><th>Expected at</th><th /></tr></thead><tbody>
          {missing.map((ref) => {
            const t = tracks.get(ref);
            return <tr key={ref}><td>{t ? `${t.artist ? `${t.artist} — ` : ""}${t.title}` : baseName(ref)}</td><td title={ref}>{ref}</td><td className="dup-actions"><button disabled={!!busy} onClick={() => void locate(ref)}>Locate…</button></td></tr>;
          })}
        </tbody></table>
      )}
    </div>
  );
}

export function FileLocationsPanel() {
  const app = useApp();
  const lib = useLibraryState();
  const [home, setHome] = useState<HomeSettings>(() => app.files.settings());
  const [sizes, setSizes] = useState<Record<string, number | null>>({});
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refs = useMemo(() => lib.tracks.filter((t) => t.source === "local").map((t) => t.ref), [lib.tracks]);
  useEffect(() => {
    let live = true;
    void app.platform.fileSizes?.(refs).then((r) => { if (live) setSizes(Object.fromEntries(refs.map((ref, i) => [ref, r[i]]))); }).catch(() => undefined);
    return () => { live = false; };
  }, [app, refs]);
  const folders = useMemo(() => summariseFolders(refs, sizes, home.folder), [refs, sizes, home.folder]);
  const locations = useMemo(() => summariseLocations(folders), [folders]);
  const outside = folders.filter((f) => !f.inHome);
  const chosen = outside.filter((f) => picked.has(f.folder)).flatMap((f) => f.refs).filter((ref) => sizes[ref] !== null);
  const total = folders.reduce((n, f) => n + f.bytes, 0);
  const inHome = refs.length - outside.reduce((n, f) => n + f.refs.length, 0);

  const save = (patch: Partial<HomeSettings>) => setHome(app.files.save(patch));
  const chooseHome = async () => { const folder = await app.files.pickFolder(); if (folder) { save({ folder }); setPicked(new Set()); } };
  const toggle = (folder: string) => setPicked((s) => { const next = new Set(s); if (!next.delete(folder)) next.add(folder); return next; });
  /** Tick or untick every folder of a location that isn't already in the home folder. */
  const toggleAll = (names: string[], on: boolean) => setPicked((s) => { const next = new Set(s); for (const n of names) { if (on) next.add(n); else next.delete(n); } return next; });
  const tidy = async (mode: "copy" | "move") => {
    const verb = mode === "move" ? "Move" : "Copy";
    if (!window.confirm(`${verb} ${count(chosen.length, "file")} into:\n${home.folder}\n\n${mode === "move" ? "Originals are removed once each copy is in place." : "Originals stay where they are; the library uses the new copies."}\nPlaylists, crates, ratings, tags and cues follow. The app window reloads afterwards.`)) return;
    setBusy(true); setError(null);
    try { await app.files.tidy(chosen, mode, (summary) => window.alert(summary)); } catch (e) { setError(message(e)); }
    setBusy(false);
  };

  if (!app.files.available) return <div className="dup-panel"><p className="dup-empty">File locations are only available in the desktop app.</p></div>;
  return (
    <div className="dup-panel">
      <header className="dup-head">
        <h2>File Locations</h2>
        <span className="hint">{count(refs.length, "track")} in {count(folders.length, "folder")}{total ? ` · ${size(total)}` : ""}</span>
      </header>
      <section className="dup-group">
        <h3>Home music folder</h3>
        <p className="file-actions">
          <b title={home.folder ?? undefined}>{home.folder ?? "Not set"}</b>
          <button disabled={busy} onClick={() => void chooseHome()}>{home.folder ? "Change…" : "Choose folder…"}</button>
          {home.folder && <button disabled={busy} onClick={() => save({ folder: null, onAdd: "off" })}>Clear</button>}
          {home.folder && <span className="hint">{inHome} of {refs.length} tracks are in it</span>}
        </p>
        <p className="file-actions">
          <label>When new music is added{" "}
            <select value={home.onAdd} disabled={!home.folder} onChange={(e) => save({ onAdd: e.target.value as HomeSettings["onAdd"] })}>
              <option value="off">leave the file where it is</option>
              <option value="copy">copy it into the home folder</option>
              <option value="move">move it into the home folder</option>
            </select>
          </label>
          <label><input type="checkbox" checked={home.byArtist} disabled={!home.folder} onChange={(e) => save({ byArtist: e.target.checked })} /> a subfolder for each artist</label>
        </p>
      </section>
      {error && <p className="dup-error" role="alert">{error}</p>}
      {home.folder && outside.length > 0 && (
        <p className="file-actions">
          <button onClick={() => setPicked(picked.size === outside.length ? new Set() : new Set(outside.map((f) => f.folder)))}>{picked.size === outside.length ? "Select none" : "Select all"}</button>
          <button className="primary" disabled={busy || !chosen.length} onClick={() => void tidy("move")}>Move {count(chosen.length, "file")} to home folder</button>
          <button disabled={busy || !chosen.length} onClick={() => void tidy("copy")}>Copy instead</button>
          {busy && <span className="hint">Working… don’t close the app.</span>}
        </p>
      )}
      <section className="dup-group">
        <h3>Where your music is</h3>
        <table className="dup-table"><thead><tr><th /><th>Location</th><th>Tracks</th><th>Folders</th><th>Size</th><th>Share</th><th /></tr></thead><tbody>
          {locations.map((l) => {
            const movable = l.folders.filter((f) => !f.inHome).map((f) => f.folder), inside = l.folders.length - movable.length;
            return (
              <tr key={l.root}>
                <td>{home.folder && movable.length > 0 && <input type="checkbox" aria-label={`Select everything in ${l.root}`} checked={movable.every((n) => picked.has(n))} onChange={(e) => toggleAll(movable, e.target.checked)} />}</td>
                <td title={l.root}><b>{l.root}</b></td>
                <td>{l.tracks}</td>
                <td>{l.folders.length}</td>
                <td>{l.bytes ? size(l.bytes) : "—"}</td>
                <td><span className="dup-score"><i><i style={{ width: `${(100 * l.tracks) / Math.max(1, refs.length)}%` }} /></i></span></td>
                <td>{inside > 0 && <span className="dup-badge">{movable.length ? "partly home" : "home"}</span>}{l.missing > 0 && <span className="dup-error">{l.missing} missing</span>}</td>
              </tr>
            );
          })}
        </tbody></table>
      </section>
      <h3 className="file-heading">Every folder</h3>
      <table className="dup-table"><thead><tr><th /><th>Folder</th><th>Tracks</th><th>Size</th><th>Share</th><th /></tr></thead><tbody>
        {folders.map((f) => (
          <tr key={f.folder}>
            <td>{home.folder && !f.inHome && <input type="checkbox" aria-label={`Select ${f.folder}`} checked={picked.has(f.folder)} onChange={() => toggle(f.folder)} />}</td>
            <td title={f.folder}>{f.folder}</td>
            <td>{f.refs.length}</td>
            <td>{f.bytes ? size(f.bytes) : "—"}</td>
            <td><span className="dup-score"><i><i style={{ width: `${(100 * f.refs.length) / Math.max(1, refs.length)}%` }} /></i></span></td>
            <td>{f.inHome && <span className="dup-badge">home</span>}{f.missing > 0 && <span className="dup-error">{f.missing} missing</span>}</td>
          </tr>
        ))}
      </tbody></table>
    </div>
  );
}
