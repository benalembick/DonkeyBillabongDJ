/**
 * Review → Duplicates: lists tracks that look like the same recording imported more than once, and lets you
 * keep the best copy (the others' files move to a "ToDelete" folder), or remove or rename a single one.
 * Audio files are never deleted.
 */
import { useEffect, useMemo, useState } from "react";
import type { TrackInfo } from "../../core/engine/types";
import { findDuplicateGroups } from "../../library/duplicates";
import { fileName, rankCopies, type CopyFacts } from "../../library/duplicateRating";
import { useApp, useLibraryState } from "../context";
import { useCollections } from "../CollectionPanel";
import { usePlaylists } from "../PlaylistPanel";
import { fmtDuration } from "./TrackBrowser";

const baseName = fileName;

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
  const [sizes, setSizes] = useState<Record<string, number | null>>({});
  useEffect(() => {
    const refs = groups.flatMap((g) => g.tracks.map((t) => t.ref));
    let live = true;
    void app.platform.fileSizes?.(refs).then((r) => { if (live) setSizes(Object.fromEntries(refs.map((ref, i) => [ref, r[i]]))); }).catch(() => undefined);
    return () => { live = false; };
  }, [groups, app]);
  const facts = (t: TrackInfo): CopyFacts => {
    const prep = app.preparation.forRef(t.ref);
    return {
      crates: cols.collections.filter((c) => c.kind === "crate" && !c.smart && c.refs.includes(t.ref)).length,
      playlists: lists.playlists.filter((p) => p.refs.includes(t.ref)).length,
      // "loop-0" is just the last loop played, not one you saved.
      ownCues: prep ? prep.cues.filter((c) => c.source !== "analysis").length + prep.savedLoops.filter((l) => l.slot !== 0).length : 0,
      handGrid: !!prep?.beatGrid?.manuallyAdjusted,
      fileSize: sizes[t.ref] ?? prep?.fileSize ?? null,
    };
  };
  const canKeep = app.platform.kind === "desktop" && !!app.platform.moveToDelete;

  const keepOnly = async (keep: TrackInfo, others: TrackInfo[]) => {
    if (!window.confirm(`Keep this copy:\n${keep.ref}\n\nand move ${others.length === 1 ? "this file" : `these ${others.length} files`} to the “ToDelete” folder in your Music folder?\n\n${others.map((t) => t.ref).join("\n")}\n\nNothing is deleted. Crates and playlists switch to the copy you keep.`)) return;
    setBusy(true); setError(null); setNote(null);
    let moved = 0;
    const failed: string[] = [];
    for (const t of others) {
      const r = await app.removeDuplicateTrack(t.ref, keep.ref, true);
      if (r.ok) moved++; else failed.push(`${baseName(t.ref)}: ${r.error}`);
    }
    setBusy(false);
    if (moved) setNote(`Kept “${baseName(keep.ref)}” and moved ${moved} file${moved === 1 ? "" : "s"} to the ToDelete folder.`);
    if (failed.length) setError(failed.join(" · "));
  };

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
      <p className="hint dup-explain">Tracks with the same artist and title and (when known) the same length, within 3 seconds. Different mixes such as “(Extended Mix)” or “(Remix)” count as different tracks. Each copy is scored out of 100 on where you use it, your rating and cues, sound quality, tags and file name; the best is listed first. <b>Keep</b> moves the other copies’ files to a “ToDelete” folder in your Music folder. <b>Remove</b> only takes one out of the library and leaves its file where it is.</p>
      {note && <p className="dup-note" role="status">{note}</p>}
      {error && <p className="dup-error" role="alert">{error}</p>}
      {!groups.length && <p className="dup-empty">No duplicates found in your library.</p>}
      {groups.length > 0 && !shown.length && <p className="dup-empty">No duplicate sets match “{filter}”.</p>}
      {shown.map((g) => (
        <section key={g.id} className="dup-group">
          <h3>{g.tracks[0].artist ? `${g.tracks[0].artist} — ` : ""}{g.tracks[0].title} <span className="hint">· {g.tracks.length} copies</span></h3>
          <table className="dup-table">
            <thead><tr><th>File</th><th>Keep score</th><th>Length</th><th>BPM</th><th>Rating</th><th>Added</th><th>In lists</th><th /></tr></thead>
            <tbody>
              {rankCopies(g.tracks, facts).map(({ track: t, rating }, i, ranked) => (
                <tr key={t.ref} className={i === 0 ? "dup-keep" : undefined}>
                  <td title={t.ref}>{renaming?.ref === t.ref
                    ? <span className="dup-rename"><input aria-label="Title" autoFocus value={renaming.title} onChange={(e) => setRenaming({ ...renaming, title: e.target.value })} /><input aria-label="Artist" value={renaming.artist} onChange={(e) => setRenaming({ ...renaming, artist: e.target.value })} /></span>
                    : <><b>{baseName(t.ref)}</b>{i === 0 && <span className="dup-badge">best to keep</span>}
                      <small className="dup-why">{rating.good.map((r) => <span key={r} className="good">✓ {r}</span>)}{rating.bad.map((r) => <span key={r} className="bad">✗ {r}</span>)}</small></>}</td>
                  <td><span className="dup-score"><b>{rating.score}</b><i><i style={{ width: `${rating.score}%` }} /></i></span></td>
                  <td>{t.durationMs ? fmtDuration(t.durationMs) : "—"}</td>
                  <td>{t.bpm ? Math.round(t.bpm) : "—"}</td>
                  <td>{t.rating ? "★".repeat(t.rating) : "—"}</td>
                  <td>{t.addedAt ? new Date(t.addedAt).toLocaleDateString() : "—"}</td>
                  <td>{facts(t).crates + facts(t).playlists || "—"}</td>
                  <td className="dup-actions">
                    {renaming?.ref === t.ref
                      ? <><button disabled={busy} onClick={() => void saveRename()}>Save</button><button disabled={busy} onClick={() => { setRenaming(null); setError(null); }}>Cancel</button></>
                      : <>
                        <button className={i === 0 ? "primary" : undefined} disabled={busy || !canKeep} title={canKeep ? "Keep this copy and move the others' files to the ToDelete folder" : "Moving files is only available in the desktop app."} onClick={() => void keepOnly(t, ranked.filter((x) => x.track.ref !== t.ref).map((x) => x.track))}>Keep</button>
                        <button disabled={busy || !canRename} title={canRename ? "Change this copy's title/artist tags so it is no longer a duplicate. This writes to the audio file's tags." : "Renaming writes the audio file's tags, which is only available in the desktop app."} onClick={() => { setError(null); setRenaming({ ref: t.ref, title: t.title, artist: t.artist }); }}>Rename…</button>
                        <button className="danger" disabled={busy} title="Remove this copy from the library (the file stays on disk)" onClick={() => void remove(t, ranked[i === 0 ? 1 : 0].track)}>Remove</button>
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
