/**
 * Mini DJ Console extras. They talk to a ConsoleHost only (in-process or over the detached-window port): Auto DJ status/skip, VDJ blackout / look /
 * palette, accent and camera controls, quick library search + load (protected by the shared deck-load guard in the engine), and the small output preview.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useConsoleHost, type Store, type TrackHit } from "./consoleHost";

function useStore<T>(s: Store<T>): T { return useSyncExternalStore(s.subscribe, s.get); }

export function AutoDjStrip() {
  const ad = useConsoleHost().autoDj;
  const st = useStore(ad);
  const off = st.status === "OFF";
  return (
    <div className="mdj-strip" data-testid="mdj-autodj" aria-label="Auto DJ">
      <strong>Auto DJ</strong>
      <span className="mdj-chip" data-testid="mdj-autodj-status">{st.status}</span>
      {!off && <span className="mdj-ellip" title={st.current ?? ""}>Now: {st.current ?? "—"}</span>}
      {!off && st.next && <span className="mdj-ellip" title={st.next}>Next: {st.next}</span>}
      {!off && st.nextSeconds !== null && <span className="mdj-chip">next in {Math.max(0, Math.round(st.nextSeconds))}s</span>}
      {off && <span className="mdj-dim">Not running (start it from the library)</span>}
      {!off && st.status !== "PAUSED" && <button className="mdj-btn" onClick={() => ad.pause()} data-testid="mdj-autodj-pause">Pause</button>}
      {st.status === "PAUSED" && <button className="mdj-btn" onClick={() => ad.resume()} data-testid="mdj-autodj-resume">Resume</button>}
      {!off && <button className="mdj-btn" onClick={() => ad.skip()} disabled={st.status === "TRANSITIONING"} data-testid="mdj-autodj-skip" title="Skip to the next track">Skip</button>}
    </div>
  );
}

/** Blackout, look, palette (with swatches). */
export function VdjStrip() {
  const vdj = useConsoleHost().vdj;
  const st = useStore(vdj);
  const live = st.lifecycle === "running" || st.lifecycle === "paused";
  const [msg, setMsg] = useState("");
  const pal = st.palettes.find((p) => p.id === st.paletteId);
  return (
    <div className="mdj-strip" data-testid="mdj-vdj" aria-label="VDJ visuals">
      <strong>VDJ</strong>
      <button className={`mdj-btn mdj-blackout${st.blackout ? " is-on" : ""}`} data-testid="mdj-blackout" aria-pressed={st.blackout} onClick={async () => { if (st.blackout) { const r = await vdj.restore(); setMsg(r.ok ? "" : r.reason ?? "Could not restore"); } else vdj.blackout(); }}
        title="Blackout the VDJ visuals immediately (same as B in VDJ Studio). Press again to restore.">{st.blackout ? "Restore visuals" : "BLACKOUT"}</button>
      <select aria-label="VDJ look" data-testid="mdj-look" value={st.variationId ?? ""} onChange={async (e) => { const r = await vdj.selectLook(e.target.value); setMsg(r.ok ? "" : r.reason ?? "That look is not available"); }}>
        {!st.variationId && <option value="">Choose a look…</option>}
        {st.looks.map((l) => <option key={l.id} value={l.id}>{l.restricted ? "🔒 " : ""}{l.label}</option>)}
      </select>
      <span className="mdj-pal" title="Palette">
        {pal && pal.swatch.length > 0 && <i className="mdj-swatch" style={{ background: `linear-gradient(90deg, ${pal.swatch.join(", ")})` }} />}
        <select aria-label="Palette" data-testid="mdj-palette" value={st.paletteId} onChange={(e) => vdj.setPalette(e.target.value)}>
          {st.palettes.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </span>
      <span className="mdj-dim">{live ? (st.blackout ? "blacked out" : `${Math.round(st.fps)} fps`) : st.lifecycle === "closed" ? "open VDJ Studio to show visuals" : st.lifecycle}</span>
      {msg && <span className="mdj-err" role="status">{msg}</span>}
    </div>
  );
}

/** The current visual's "Musical accents" parameters (the same setParam the VDJ Controls tab uses, so limits/safety still apply). */
export function AccentStrip() {
  const vdj = useConsoleHost().vdj;
  const st = useStore(vdj);
  if (!st.accents.length) return <div className="mdj-strip mdj-dim" data-testid="mdj-accents">Accents: the current visual has none.</div>;
  return (
    <div className="mdj-strip mdj-params" data-testid="mdj-accents" aria-label="Accent controls">
      <strong>Accents</strong>
      {st.accents.map((a) => (
        <label key={a.id} className="mdj-param"><span title={a.label}>{a.label}</span>
          <input type="range" min={a.min} max={a.max} step={a.step} value={a.value} aria-label={a.label} data-testid={`mdj-accent-${a.id}`} onChange={(e) => vdj.setParam(a.id, Number(e.target.value))} />
        </label>
      ))}
    </div>
  );
}

const CAM_LABEL: Record<string, string> = { static: "Static", orbit: "Orbit", drift: "Drift", fly: "Fly", musical: "Musical", journey: "Journey" };
export function CameraStrip() {
  const vdj = useConsoleHost().vdj;
  const st = useStore(vdj);
  const c = st.camera;
  if (!c) return <div className="mdj-strip mdj-dim" data-testid="mdj-camera">Camera: not available for this visual.</div>;
  const nudge = (d: Parameters<typeof vdj.cameraNudge>[0]) => vdj.cameraNudge(d);
  return (
    <div className="mdj-strip" data-testid="mdj-camera" aria-label="Camera">
      <strong>Camera</strong>
      <select aria-label="Camera mode" value={c.mode} onChange={(e) => vdj.setParam("camMode", Number(e.target.value))} data-testid="mdj-cammode">
        {c.modes.map((m, i) => <option key={m} value={i}>{CAM_LABEL[m] ?? m}</option>)}
      </select>
      <span className="mdj-pad" role="group" aria-label="Nudge camera">
        <button className="mdj-btn" onClick={() => nudge({ az: -0.15 })} title="Orbit left">◀</button>
        <button className="mdj-btn" onClick={() => nudge({ el: -0.1 })} title="Up">▲</button>
        <button className="mdj-btn" onClick={() => nudge({ el: 0.1 })} title="Down">▼</button>
        <button className="mdj-btn" onClick={() => nudge({ az: 0.15 })} title="Orbit right">▶</button>
        <button className="mdj-btn" onClick={() => nudge({ zoom: 0.1 })} title="Zoom in">＋</button>
        <button className="mdj-btn" onClick={() => nudge({ zoom: -0.1 })} title="Zoom out">－</button>
      </span>
      <button className="mdj-btn" onClick={() => vdj.cameraReset()} data-testid="mdj-camreset" title="Return the camera to the automatic path">Reset</button>
      <span className="mdj-dim">{c.label}{c.override ? " · manual" : ""}</span>
    </div>
  );
}

export function QuickLoad({ deckCount }: { deckCount: 2 | 4 }) {
  const lib = useConsoleHost().library;
  const [q, setQ] = useState("");
  const [results, setResults] = useState<TrackHit[]>([]);
  const [searched, setSearched] = useState("");
  const [note, setNote] = useState<{ text: string; retry?: () => void } | null>(null);
  useEffect(() => {
    let alive = true;
    const h = setTimeout(() => { const dq = q.trim(); if (dq.length < 2) { setResults([]); setSearched(""); return; } void lib.search(dq).then((r) => { if (alive) { setResults(r); setSearched(dq); } }); }, 200);
    return () => { alive = false; clearTimeout(h); };
  }, [q, lib]);
  const load = async (deck: number, t: TrackHit, confirmed = false) => {
    const r = await lib.load(deck, t.ref, confirmed);
    if (!r.ok) setNote({ text: r.reason ?? "Could not load", retry: r.overridable ? () => { setNote(null); void load(deck, t, true); } : undefined }); else setNote(null);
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
              {Array.from({ length: deckCount }, (_, d) => <button key={d} className="mdj-btn" onClick={() => void load(d, t)} aria-label={`Load ${t.title} to deck ${"ABCD"[d]}`} data-testid={`mdj-load-${"ABCD"[d]}`}>{"ABCD"[d]}</button>)}
            </li>
          ))}
        </ul>
      )}
      {searched.length >= 2 && results.length === 0 && <span className="mdj-dim">No matches</span>}
    </div>
  );
}

/**
 * Small output preview. Embedded: only a note (the VDJ stage is on screen already / frames are tapped by the bridge for the detached window).
 * Detached: draws frames received from the main window (bounded: one in flight, latest wins). Blackout frames are black, never a cached picture.
 */
export function PreviewPane({ width, fps, on }: { width: number; fps: number; on: boolean }) {
  const host = useConsoleHost();
  const cv = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<"idle" | "live" | "black" | "waiting">("waiting");
  useEffect(() => {
    if (!host.preview) return;
    host.preview.configure({ on, fps, width });
    if (!on) return;
    const last = { t: 0 };
    const off = host.preview.subscribe((f) => {
      const c = cv.current; if (!c) { f.bitmap?.close(); return; }
      last.t = performance.now();
      const h = Math.round((width * 9) / 16); if (c.width !== width || c.height !== h) { c.width = width; c.height = h; }
      const g = c.getContext("2d"); if (!g) { f.bitmap?.close(); return; }
      if (f.black || !f.bitmap) { g.fillStyle = "#000"; g.fillRect(0, 0, c.width, c.height); setState("black"); f.bitmap?.close(); return; }
      g.drawImage(f.bitmap, 0, 0, c.width, c.height); f.bitmap.close(); setState("live");
    });
    // No frame for 3 s (window hidden, main window busy, link lost): say so rather than leave a stale picture.
    const watch = setInterval(() => { if (performance.now() - last.t > 3000) { const c = cv.current; c?.getContext("2d")?.clearRect(0, 0, c.width, c.height); setState("waiting"); } }, 1000);
    return () => { off(); clearInterval(watch); host.preview?.configure({ on: false, fps, width }); };
  }, [host, on, fps, width]);
  if (!host.preview) return <div className="mdj-strip mdj-dim" data-testid="mdj-preview-note">The output preview is shown in the detached console window.</div>;
  return (
    <div className="mdj-preview" data-testid="mdj-preview" data-state={state}>
      <canvas ref={cv} width={width} height={Math.round((width * 9) / 16)} aria-label="Visual output preview" />
      <span className="mdj-dim">{!on ? "Preview off" : state === "live" ? "Live output" : state === "black" ? "Blackout" : "Waiting for output…"}</span>
    </div>
  );
}
