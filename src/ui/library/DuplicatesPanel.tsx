/**
 * Review → Duplicates: lists tracks that look like the same recording imported more than once, and lets you
 * remove one copy from the library or rename it (so it is no longer a duplicate). Audio files are never deleted.
 */
import { useMemo, useState } from "react";
import type { TrackInfo } from "../../core/engine/types";
import { findDuplicateGroups } from "../../library/duplicates";
import { useApp, useLibraryState } from "../context";
import { useCollections } from "../CollectionPanel";
import { usePlaylists } from "../PlaylistPanel";
import { fmtDuration } from "./TrackBrowser";

const baseName = (ref: string) => decodeURIComponent(ref.replace(/^file:\/\/\/?/, "")).split(/[\\/]/).pop() || ref;

export function useDuplicateCount(): number {
  const lib = useLibraryState();
  return useMemo(() => findDuplicateGroups(lib.tracks).reduce((n, g) => n + g.tracks.length - 1, 0), [lib.tracks]);
}

export function DuplicatesPanel() {
  const app = useApp();
  const lib = useLibraryState();
  const cols = useCollections();
  const lists = usePlaylists();
  const groups = useMemo(() => findDuplicateGroups(lib.tracks), [lib.tracks]);
  const [filter, setFilter] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ ref: string; title: string; artist: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const canRename = app.platform.kind === "desktop" && !!app.platform.writeTags;

  const q = filter.trim().toLowerCase();
  const shown = q ? groups.filter((g) => g.tracks.some((t) => `${t.artist} ${t.title} ${baseName(t.ref)}`.toLowerCase().includes(q))) : groups;
  const extra = groups.reduce((n, g) => n + g.tracks.length - 1, 0);
  const usage = (ref: string) => cols.collections.filter((c) => c.kind === "crate" && !c.smart && c.refs.includes(ref)).length + lists.playlists.filter((p) => p.refs.includes(ref)).length;

  const remove = async (t: TrackInfo, keep: TrackInfo) => {
    if (!window.confirm(`Remove this copy from your library?\n\n${baseName(t.ref)}\n\nThe audio file stays on your disk. Anywhere it is in a crate or playlist, “${baseName(keep.ref)}” takes its place.`)) return;
    setBusy(true); setError(null);
    const r = await app.removeDuplicateTrack(t.ref, keep.ref);
    setBusy(false);
    if (r.ok) setNote(`Removed “${baseName(t.ref)}”.${r.crates + r.playlists ? ` Swapped for the kept copy in ${r.crates} crate${r.crates === 1 ? "" : "s"} and ${r.playlists} playlist${r.playlists === 1 ? "" : "s"}.` : ""}`);
    else setError(r.error ?? "Couldn't remove that track.");
  };

  const saveRename = async () => {
    if (!renaming) return;
    const title = renaming.title.trim();
    if (!title) { setError("Title can't be empty."); return; }
    setBusy(true); setError(null);
    const r = await app.updateTrackMetadata(renaming.ref, { title, artist: renaming.artist.trim() });
    setBusy(false);
    if (r.ok) { setRenaming(null); setNote("Renamed. If the names no longer match, the track leaves this list."); }
    else setError(r.error ?? "Couldn't save the new name.");
  };

  return (
    <div className="dup-panel">
      <header className="dup-head">
        <h2>Duplicates</h2>
        <span className="hint">{groups.length ? `${groups.length} set${groups.length === 1 ? "" : "s"} · ${extra} extra cop${extra === 1 ? "y" : "ies"}` : "None found"}</span>
        <input aria-label="Filter duplicates" className="dup-filter" placeholder="Filter by artist, title or file…" value={filter} onChange={(e) => setFilter(e.target.value)} />
      </header>
      <p className="hint dup-explain">Tracks with the same artist and title and (when known) the same length, within 3 seconds. Different mixes such as “(Extended Mix)” or “(Remix)” count as different tracks. The first copy in each set is the suggested one to keep (highest rating, then most complete). Removing a copy only takes it out of the library; the file stays on your disk.</p>
      {note && <p className="dup-note" role="status">{note}</p>}
      {error && <p className="dup-error" role="alert">{error}</p>}
      {!groups.length && <p className="dup-empty">No duplicates found in your library.</p>}
      {groups.length > 0 && !shown.length && <p className="dup-empty">No duplicate sets match “{filter}”.</p>}
      {shown.map((g) => (
        <section key={g.id} className="dup-group">
          <h3>{g.tracks[0].artist ? `${g.tracks[0].artist} — ` : ""}{g.tracks[0].title} <span className="hint">· {g.tracks.length} copies</span></h3>
          <table className="dup-table">
            <thead><tr><th>File</th><th>Length</th><th>BPM</th><th>Rating</th><th>Added</th><th>In lists</th><th /></tr></thead>
            <tbody>
              {g.tracks.map((t, i) => (
                <tr key={t.ref} className={i === 0 ? "dup-keep" : undefined}>
                  <td title={t.ref}>{renaming?.ref === t.ref
                    ? <span className="dup-rename"><input aria-label="Title" autoFocus value={renaming.title} onChange={(e) => setRenaming({ ...renaming, title: e.target.value })} /><input aria-label="Artist" value={renaming.artist} onChange={(e) => setRenaming({ ...renaming, artist: e.target.value })} /></span>
                    : <><b>{baseName(t.ref)}</b>{i === 0 && <span className="dup-badge">suggested keep</span>}</>}</td>
                  <td>{t.durationMs ? fmtDuration(t.durationMs) : "—"}</td>
                  <td>{t.bpm ? Math.round(t.bpm) : "—"}</td>
                  <td>{t.rating ? "★".repeat(t.rating) : "—"}</td>
                  <td>{t.addedAt ? new Date(t.addedAt).toLocaleDateString() : "—"}</td>
                  <td>{usage(t.ref) || "—"}</td>
                  <td className="dup-actions">
                    {renaming?.ref === t.ref
                      ? <><button disabled={busy} onClick={() => void saveRename()}>Save</button><button disabled={busy} onClick={() => { setRenaming(null); setError(null); }}>Cancel</button></>
                      : <>
                        <button disabled={busy || !canRename} title={canRename ? "Change this copy's title/artist tags so it is no longer a duplicate. This writes to the audio file's tags." : "Renaming writes the audio file's tags, which is only available in the desktop app."} onClick={() => { setError(null); setRenaming({ ref: t.ref, title: t.title, artist: t.artist }); }}>Rename…</button>
                        <button className="danger" disabled={busy} title="Remove this copy from the library (the file stays on disk)" onClick={() => void remove(t, i === 0 ? g.tracks[1] : g.tracks[0])}>Remove</button>
                      </>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
    </div>
  );
}
