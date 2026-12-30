/** Karaoke: lyrics for the tracks on the decks, and the lines shown over the visuals (preview and audience window). */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { drawLyrics } from "../../vdj/karaoke/frame";
import type { KaraokeSettings } from "../../vdj/karaoke/KaraokeService";
import type { MediaStudioBridge } from "../../media-studio/types";
import { useApp } from "../context";
import { openHelp } from "../help/helpNav";
import { useWorkspaceDecks } from "../workspaceHooks";

function useKaraoke() {
  const { karaoke } = useApp();
  return useSyncExternalStore(karaoke.subscribe, karaoke.getState);
}

/** The operator's copy of what the audience sees. */
export function KaraokeOverlay() {
  const { vdjStudio } = useApp();
  const { frame } = useKaraoke();
  const studio = useSyncExternalStore(vdjStudio.subscribe, vdjStudio.getState);
  const ref = useRef<HTMLCanvasElement>(null);
  const shown = studio.blackout ? null : frame;
  useEffect(() => {
    const g = ref.current?.getContext("2d");
    if (g) drawLyrics(g, ref.current!.width, ref.current!.height, shown);
  }, [shown]);
  return <canvas ref={ref} width={960} height={540} className="vdj-karaoke-overlay" style={{ display: shown ? "block" : "none" }} aria-label="Karaoke lyrics preview" />;
}

const studioBridge = () => (window.dbdjDesktop as unknown as { mediaStudio?: MediaStudioBridge } | undefined)?.mediaStudio ?? null;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");

export function KaraokeTab() {
  const app = useApp();
  const { karaoke } = app;
  const state = useKaraoke();
  const decks = useWorkspaceDecks();
  const s = state.settings;
  const [editing, setEditing] = useState<{ ref: string; title: string; text: string } | null>(null);
  const [link, setLink] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const bridge = studioBridge();
  const set = (patch: Partial<KaraokeSettings>) => karaoke.set(patch);

  const load = (ref: string, title: string, text: string) => {
    try { setNote(`${karaoke.setLyrics(ref, title, text)} lines loaded for “${title}”.`); return true; }
    catch (e) { setNote(message(e)); return false; }
  };
  const fromLink = async (ref: string, title: string) => {
    if (!bridge) return;
    setBusy(ref); setNote(null);
    try {
      const r = await bridge.call("captions", { url: link[ref] ?? "", language: "en" });
      if (load(ref, title, r.text) && r.automatic) setNote("Loaded automatic captions. Check them: they often have mistakes.");
    } catch (e) { setNote(message(e)); }
    finally { setBusy(null); }
  };

  return (
    <div className="vdj-karaoke">
      <label className="vdj-kar-on"><input type="checkbox" checked={s.enabled} onChange={(e) => set({ enabled: e.target.checked })} /> <b>Show lyrics</b> on the preview and audience screen</label>
      <div className="vdj-kar-row">
        <label>Follow
          <select value={String(s.deck)} onChange={(e) => set({ deck: e.target.value === "auto" ? "auto" : (Number(e.target.value) as 0) })}>
            <option value="auto">The playing deck</option>
            {decks.map((_, i) => <option key={i} value={i}>Deck {String.fromCharCode(65 + i)}</option>)}
          </select>
        </label>
        <label>Position
          <select value={s.position} onChange={(e) => set({ position: e.target.value as KaraokeSettings["position"] })}>
            <option value="bottom">Bottom</option><option value="middle">Middle</option><option value="top">Top</option>
          </select>
        </label>
        <label>Size <input type="range" min={0.04} max={0.12} step={0.005} value={s.size} onChange={(e) => set({ size: Number(e.target.value) })} /></label>
        <label>Highlight <input type="color" value={s.colour} onChange={(e) => set({ colour: e.target.value })} /></label>
        <label><input type="checkbox" checked={s.backdrop} onChange={(e) => set({ backdrop: e.target.checked })} /> Dark band</label>
      </div>
      {note && <div className="vdj-hint" role="status">{note}</div>}

      {decks.map((d, i) => {
        const track = d.track;
        const doc = karaoke.lyricsFor(track?.ref ?? null);
        return (
          <section key={i} className={`vdj-kar-deck${state.deck === i ? " live" : ""}`}>
            <h4>Deck {String.fromCharCode(65 + i)} · {track?.title ?? "No track loaded"}{state.deck === i && " · showing"}</h4>
            {track && (
              <>
                <div className="vdj-hint">{doc ? `${karaoke.lines(doc).length} timed lines` : "No lyrics yet"}</div>
                <div className="vdj-kar-row">
                  <label className="vdj-kar-file">Load file…
                    <input type="file" accept=".lrc,.srt,.vtt,text/plain" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void f.text().then((t) => load(track.ref, track.title, t)); }} />
                  </label>
                  <button onClick={() => setEditing({ ref: track.ref, title: track.title, text: doc?.lrc ?? "" })}>{doc ? "Edit" : "Type or paste"}</button>
                  {doc && <button onClick={() => karaoke.remove(track.ref)}>Remove</button>}
                  {doc && (
                    <span title="Positive shows lines sooner">
                      <button onClick={() => karaoke.setOffset(track.ref, doc.offsetMs - 250)}>−</button>
                      {" "}{(doc.offsetMs / 1000).toFixed(2)} s{" "}
                      <button onClick={() => karaoke.setOffset(track.ref, doc.offsetMs + 250)}>+</button>
                    </span>
                  )}
                </div>
                {bridge && (
                  <div className="vdj-kar-row">
                    <input aria-label="YouTube link for subtitles" placeholder="YouTube link to take subtitles from" value={link[track.ref] ?? ""} onChange={(e) => setLink({ ...link, [track.ref]: e.target.value })} />
                    <button disabled={!link[track.ref] || busy === track.ref} onClick={() => void fromLink(track.ref, track.title)}>{busy === track.ref ? "Getting…" : "Get subtitles"}</button>
                  </div>
                )}
              </>
            )}
          </section>
        );
      })}

      {editing && (
        <section className="vdj-kar-deck">
          <h4>Lyrics for {editing.title}</h4>
          <p className="vdj-hint">One line per row with its start time, like <code>[01:12.50] Words of the line</code>.</p>
          <textarea rows={12} value={editing.text} onChange={(e) => setEditing({ ...editing, text: e.target.value })} />
          <div className="vdj-kar-row">
            <button className="primary" onClick={() => { if (load(editing.ref, editing.title, editing.text)) setEditing(null); }}>Save</button>
            <button onClick={() => setEditing(null)}>Cancel</button>
          </div>
        </section>
      )}
      <p className="vdj-hint">Lyrics are remembered per track. To quieten the singer, use the deck's stem controls. <button className="linklike" onClick={() => openHelp("karaoke")}>Karaoke guide</button></p>
    </div>
  );
}
