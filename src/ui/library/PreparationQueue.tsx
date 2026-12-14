/**
 * Right-hand Preparation / Set Queue.
 *
 * A safe staging list built on an ordinary playlist (`PREPARATION_QUEUE_NAME`). It never reads or
 * writes the Auto DJ queue: loading onto decks A/B is disabled while Auto DJ is running, and the
 * list locks if Auto DJ was started from this very playlist (its repeat logic re-reads it).
 *
 * Future provisions (documented in the architecture doc, intentionally not built yet): event-set
 * stages as collapsible groups in this list, an energy-journey strip under the header, audience
 * requests and played-track markers as per-row badges, and a "send to Auto DJ" hand-off.
 */
import { useCallback, useMemo, useState } from "react";
import type { TrackInfo } from "../../core/engine/types";
import { PlaylistStore } from "../../library/PlaylistStore";
import { deckLockedByAutoDJ, findPreparationQueue, PREPARATION_QUEUE_NAME, queueEditLocked } from "../../library/preparationQueue";
import { useApp, useEngineState } from "../context";
import { deckCssLetter } from "../deckTheme";
import { useFrameStore } from "../hooks";
import { draggedRefs, TRACK_REFS, useAutoDJ, usePlaylists } from "../PlaylistPanel";
import { useWorkspace } from "../workspaceHooks";

const MOVE = "application/x-dbdj-preparation-index";

export function formatDuration(ms: number): string {
  if (!ms) return "0:00";
  const s = Math.round(ms / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}:${String(s % 60).padStart(2, "0")}`;
}

/** Tracks currently staged, for the sidebar badge. */
export function usePreparationCount(): number {
  return findPreparationQueue(usePlaylists().playlists)?.refs.length ?? 0;
}

export function PreparationQueue({ onCollapse }: { onCollapse: () => void }) {
  const app = useApp();
  const playlists = usePlaylists();
  const auto = useAutoDJ();
  const engine = useEngineState();
  const { deckMode } = useWorkspace();
  const libraryTick = useFrameStore(useCallback((cb) => app.library.on("change", cb), [app.library]), () => app.library.getState());
  const queue = findPreparationQueue(playlists.playlists);
  const locked = queueEditLocked(auto, queue?.id);
  const [over, setOver] = useState<number | null>(null);
  const [saving, setSaving] = useState<"crate" | "playlist" | null>(null);
  const [name, setName] = useState("");
  const rows = useMemo(() => (queue?.refs ?? []).map((ref) => ({ ref, track: app.library.getByRef(ref) as TrackInfo | null })), [queue?.refs, app.library, libraryTick]);
  const summary = queue ? PlaylistStore.summary(queue, (ref) => app.library.getByRef(ref) ?? undefined) : { count: 0, durationMs: 0, missing: 0 };
  const ensure = () => queue ?? app.playlists.create(PREPARATION_QUEUE_NAME);

  const dropAt = (e: React.DragEvent, index: number) => {
    e.preventDefault(); e.stopPropagation(); setOver(null);
    if (locked) return;
    const from = e.dataTransfer.getData(MOVE);
    if (from !== "" && queue) { const f = Number(from); if (Number.isFinite(f) && f !== index && f !== index - 1) app.playlists.move(queue.id, f, index); return; /* `index` is the insertion point before removal, which is what move() expects */ }
    const refs = draggedRefs(e.dataTransfer);
    if (refs.length) app.playlists.addTracks(ensure().id, refs, index);
  };
  const accepts = (e: React.DragEvent) => e.dataTransfer.types.includes(TRACK_REFS) || e.dataTransfer.types.includes(MOVE);
  const save = () => {
    const finalName = name.trim();
    if (!queue || !finalName || !saving) return;
    if (saving === "crate") app.collections.createCrate(finalName, queue.refs); else app.playlists.create(finalName, queue.refs);
    setSaving(null); setName("");
  };

  return (
    <aside className="preparation-queue" aria-label="Preparation queue" onDragOver={(e) => { if (accepts(e) && !locked) { e.preventDefault(); } }} onDrop={(e) => dropAt(e, queue?.refs.length ?? 0)}>
      <header>
        <div className="pq-title"><b>PREPARATION</b><span>{summary.count} track{summary.count === 1 ? "" : "s"} · {formatDuration(summary.durationMs)}</span></div>
        <button className="icon-btn" onClick={onCollapse} aria-label="Hide preparation queue" title="Hide preparation queue">⟩</button>
      </header>
      <p className="pq-safe" title="Staging never changes the Auto DJ queue or the decks that are playing">Safe staging — never changes a live Auto DJ</p>
      {locked && <p className="pq-lock" role="status">Auto DJ is running from this queue, so it is locked. Stop Auto DJ to edit it.</p>}
      <ol className="pq-list" onDragLeave={() => setOver(null)}>
        {rows.map(({ ref, track }, index) => (
          <li key={ref} className={`pq-row${over === index ? " over" : ""}`} draggable={!locked}
            onDragStart={(e) => { e.dataTransfer.setData(MOVE, String(index)); e.dataTransfer.setData(TRACK_REFS, JSON.stringify([ref])); e.dataTransfer.effectAllowed = "copyMove"; }}
            onDragOver={(e) => { if (accepts(e) && !locked) { e.preventDefault(); e.stopPropagation(); setOver(index); } }}
            onDrop={(e) => dropAt(e, index)}
            tabIndex={0}
            onKeyDown={(e) => { if ((e.key === "Delete" || e.key === "Backspace") && queue && !locked) { e.preventDefault(); app.playlists.removeAt(queue.id, [index]); } }}>
            <span className="pq-num">{index + 1}</span>
            <span className="pq-text"><b title={track?.title ?? ref}>{track?.title ?? ref.split(/[\\/]/).pop()}</b><small>{track ? `${track.artist || "Unknown artist"}${track.bpm ? ` · ${Math.round(track.bpm)}` : ""}${track.camelot ? ` · ${track.camelot}` : ""}` : "Missing from library"}</small></span>
            <span className="pq-actions">
              {track && engine.decks.slice(0, deckMode).map((d, i) => {
                const blocked = deckLockedByAutoDJ(auto, i) || d.playing;
                const why = deckLockedByAutoDJ(auto, i) ? `Auto DJ is controlling deck ${String.fromCharCode(65 + i)}` : d.playing ? `Deck ${String.fromCharCode(65 + i)} is playing` : `Load into deck ${String.fromCharCode(65 + i)}`;
                return <button key={i} className={`tiny deck-${deckCssLetter(i)}-btn`} disabled={blocked} title={why} aria-label={why} onClick={() => void app.engine.loadTrack(i, track)}>{String.fromCharCode(65 + i)}</button>;
              })}
              <button className="tiny" disabled={locked} title="Remove from the queue" aria-label={`Remove ${track?.title ?? ref} from the queue`} onClick={() => queue && app.playlists.removeAt(queue.id, [index])}>×</button>
            </span>
          </li>
        ))}
        {!rows.length && <li className="pq-empty">Drag tracks here, or use <b>Stage</b> in the track menu, to prepare a set. Nothing is played or changed until you load it.</li>}
      </ol>
      {saving ? (
        <form className="pq-save" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <input autoFocus aria-label={saving === "crate" ? "New crate name" : "New playlist name"} placeholder={saving === "crate" ? "Crate name" : "Playlist name"} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") setSaving(null); }} />
          <button className="primary" disabled={!name.trim()}>Save</button><button type="button" onClick={() => setSaving(null)}>Cancel</button>
        </form>
      ) : (
        <footer>
          <button disabled={!summary.count} onClick={() => { setSaving("crate"); setName("Prepared Set"); }}>Save as Crate</button>
          <button disabled={!summary.count} onClick={() => { setSaving("playlist"); setName("Prepared Set"); }}>Save as Playlist</button>
          <button disabled={!summary.count || locked} onClick={() => queue && app.playlists.removeAt(queue.id, queue.refs.map((_, i) => i))}>Clear</button>
        </footer>
      )}
    </aside>
  );
}
