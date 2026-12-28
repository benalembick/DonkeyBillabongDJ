/**
 * Mini DJ Console (S02-C/D): practical extras that reuse existing services only — Auto DJ status/skip (AutoDJ API), VDJ blackout / look /
 * palette / camera reset (VdjStudio API), quick library search + load (LibraryStore + MatchingService.loadToDeck, protected by the shared
 * deck-load guard in the engine). No new engines, no new MIDI, no audio nodes.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useApp } from "../context";
import { FACTORY_PRESETS } from "../../vdj/presets/registry";
import { FACTORY_PALETTES } from "../../vdj/palette/palette";
import type { TrackInfo } from "../../core/engine/types";

export function AutoDjStrip() {
  const app = useApp();
  const ad = app.autoDJ;
  const st = useSyncExternalStore((l) => ad.on("change", l), () => ad.getState());
  const title = (ref: string | null) => (ref ? app.library.getState().tracks.find((t) => t.ref === ref)?.title ?? "—" : "—");
  const off = st.status === "OFF";
  return (
    <div className="mdj-strip" data-testid="mdj-autodj" aria-label="Auto DJ">
      <strong>Auto DJ</strong>
      <span className="mdj-chip" data-testid="mdj-autodj-status">{st.status}</span>
      {!off && <span className="mdj-ellip" title={title(st.current)}>Now: {title(st.current)}</span>}
      {!off && st.upcoming[0] && <span className="mdj-ellip" title={title(st.upcoming[0])}>Next: {title(st.upcoming[0])}</span>}
      {!off && st.nextSeconds !== null && <span className="mdj-chip">next in {Math.max(0, Math.round(st.nextSeconds))}s</span>}
      {off && <span className="mdj-dim">Not running (start it from the library)</span>}
      {!off && st.status !== "PAUSED" && <button className="mdj-btn" onClick={() => ad.pause()} data-testid="mdj-autodj-pause">Pause</button>}
      {st.status === "PAUSED" && <button className="mdj-btn" onClick={() => ad.resume()} data-testid="mdj-autodj-resume">Resume</button>}
      {!off && <button className="mdj-btn" onClick={() => ad.skip()} disabled={st.status === "TRANSITIONING"} data-testid="mdj-autodj-skip" title="Skip to the next track">Skip</button>}
    </div>
  );
}

export function VdjStrip() {
  const app = useApp();
  const studio = app.vdjStudio;
  const st = useSyncExternalStore(studio.subscribe, studio.getState);
  const live = st.lifecycle === "running" || st.lifecycle === "paused";
  const looks = useMemo(() => FACTORY_PRESETS.flatMap((p) => p.variations.map((v) => ({ id: v.id, label: `${p.name} — ${v.name}` }))), []);
  const [msg, setMsg] = useState("");
  return (
    <div className="mdj-strip" data-testid="mdj-vdj" aria-label="VDJ visuals">
      <strong>VDJ</strong>
      <button className={`mdj-btn mdj-blackout${st.blackout ? " is-on" : ""}`} data-testid="mdj-blackout" aria-pressed={st.blackout} onClick={() => { if (st.blackout) { const r = studio.restore(); setMsg(r.ok ? "" : r.reason ?? "Could not restore"); } else studio.blackout(); }}
        title="Blackout the VDJ visuals immediately (same as B in VDJ Studio). Press again to restore.">{st.blackout ? "Restore visuals" : "BLACKOUT"}</button>
      <select aria-label="VDJ look" data-testid="mdj-look" value={st.variationId ?? ""} onChange={(e) => { const r = studio.selectVariation(e.target.value); setMsg(r.ok ? "" : r.reason ?? "That look is not available"); }}>
        {!st.variationId && <option value="">Choose a look…</option>}
        {looks.map((l) => <option key={l.id} value={l.id}>{studio.availability(l.id).state === "restricted" ? "🔒 " : ""}{l.label}</option>)}
      </select>
      <select aria-label="Palette" data-testid="mdj-palette" value={st.paletteId} onChange={(e) => studio.setPalette(e.target.value)}>
        {[...FACTORY_PALETTES, ...st.customPalettes].map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
      {st.camera && <button className="mdj-btn" onClick={() => studio.cameraReset()} data-testid="mdj-camreset" title="Return the camera to the automatic path">Camera reset</button>}
      <span className="mdj-dim">{live ? (st.blackout ? "blacked out" : `${Math.round(st.fps)} fps`) : st.lifecycle === "closed" ? "open VDJ Studio to show visuals" : st.lifecycle}</span>
      {msg && <span className="mdj-err" role="status">{msg}</span>}
    </div>
  );
}

export function QuickLoad({ deckCount }: { deckCount: 2 | 4 }) {
  const app = useApp();
  const [q, setQ] = useState("");
  const [dq, setDq] = useState("");
  const [note, setNote] = useState<{ text: string; retry?: () => void } | null>(null);
  useEffect(() => { const h = setTimeout(() => setDq(q.trim().toLowerCase()), 200); return () => clearTimeout(h); }, [q]);
  const results = useMemo(() => {
    if (dq.length < 2) return [] as TrackInfo[];
    const out: TrackInfo[] = [];
    for (const t of app.library.getState().tracks) {
      if (`${t.title} ${t.artist ?? ""}`.toLowerCase().includes(dq)) { out.push(t); if (out.length >= 8) break; }
    }
    return out;
  }, [app, dq]);
  const load = (deck: number, t: TrackInfo) => {
    const v = app.engine.deckLoadVerdict(deck, "manual");
    if (!v.allow) {
      setNote({ text: v.reason, retry: v.overridable ? () => { setNote(null); void app.engine.loadTrack(deck, t, "manual", { confirmed: true }); } : undefined });
      return;
    }
    setNote(null);
    void app.matching.loadToDeck(deck, t);
  };
  return (
    <div className="mdj-strip mdj-quick" data-testid="mdj-quick">
      <strong>Load</strong>
      <input type="search" placeholder="Search your library…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Quick library search" data-testid="mdj-search" />
      {note && <span className="mdj-err" role="alert" data-testid="mdj-load-note">{note.text}{note.retry && <button className="mdj-btn" onClick={note.retry} data-testid="mdj-load-anyway">Load anyway</button>}</span>}
      {results.length > 0 && (
        <ul className="mdj-results" data-testid="mdj-results">
          {results.map((t) => (
            <li key={t.ref}>
              <span className="mdj-ellip" title={`${t.title} — ${t.artist ?? ""}`}>{t.title}<span className="mdj-dim"> — {t.artist ?? "Unknown"}</span></span>
              {Array.from({ length: deckCount }, (_, d) => <button key={d} className="mdj-btn" onClick={() => load(d, t)} aria-label={`Load ${t.title} to deck ${"ABCD"[d]}`} data-testid={`mdj-load-${"ABCD"[d]}`}>{"ABCD"[d]}</button>)}
            </li>
          ))}
        </ul>
      )}
      {dq.length >= 2 && results.length === 0 && <span className="mdj-dim">No matches</span>}
    </div>
  );
}
