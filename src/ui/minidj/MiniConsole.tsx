/**
 * Mini DJ Console (S02-A): live deck monitoring. Read-only: no transport, mixer, waveform, library or VDJ-control buttons exist here yet.
 * It renders a ConsoleView; it never sees the engine. The only per-frame-ish piece is <TimeCell>, which re-renders a few characters four
 * times a second and only while the console is visible and expanded.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useApp } from "../context";
import { faderToGain } from "../../core/engine/mixerMath";
import { ConsoleStore } from "./ConsoleStore";
import type { ConsoleDeck, ConsoleView, DeckPhase } from "./consoleContract";
import { decksFor, loadConsolePrefs, saveConsolePrefs, type ConsolePrefs, type DeckPair } from "./consolePrefs";
import { ChannelFader, Crossfader, DeckTransport, Meters, MiniWave } from "./ConsoleControls";
import { WAVE_FPS_CHOICES } from "./consolePrefs";
import { AutoDjStrip, QuickLoad, VdjStrip } from "./ConsoleExtras";
import "./minidj.css";

const stores = new WeakMap<object, ConsoleStore>();
/** One store per app instance (module-level WeakMap: the composition root is not touched). */
export function consoleStoreFor(app: ReturnType<typeof useApp>): ConsoleStore {
  let s = stores.get(app);
  if (!s) {
    s = new ConsoleStore({ engine: app.engine, deckMode: () => app.workspace.get().deckMode, watchDeckMode: (cb) => app.workspace.on("change", cb), masterGain: (e) => faderToGain(e.mixer.masterLevel), levelOf: (i) => app.audio.getLevels().channels[i] ?? null });
    stores.set(app, s);
  }
  return s;
}

export const PHASE_LABEL: Record<DeckPhase, string> = { empty: "EMPTY", loading: "LOADING", ready: "READY", paused: "PAUSED", cueing: "CUEING", playing: "PLAYING", ended: "ENDED", unavailable: "UNAVAILABLE", error: "ERROR" };
const PAIR_LABEL: Record<DeckPair, string> = { auto: "Auto", ab: "Deck A/B", cd: "Deck C/D", all: "All decks" };

export function fmtClock(s: number): string {
  if (!Number.isFinite(s) || s < 0) s = 0;
  const m = Math.floor(s / 60), sec = Math.floor(s % 60);
  return `${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

/** One shared preferences store: the toolbar toggle, the VDJ Studio button and the floating console all see the same state. */
let sharedPrefs: ConsolePrefs | null = null;
const prefListeners = new Set<() => void>();
const getPrefs = (): ConsolePrefs => (sharedPrefs ??= loadConsolePrefs());
const subscribePrefs = (l: () => void) => { prefListeners.add(l); return () => { prefListeners.delete(l); }; };
export function updateConsolePrefs(p: Partial<ConsolePrefs>): void { sharedPrefs = { ...getPrefs(), ...p }; saveConsolePrefs(sharedPrefs); sharedPrefs = loadConsolePrefs(); prefListeners.forEach((l) => l()); }
export function useConsolePrefs(): [ConsolePrefs, (p: Partial<ConsolePrefs>) => void] {
  const prefs = useSyncExternalStore(subscribePrefs, getPrefs);
  return [prefs, updateConsolePrefs];
}

/** Elapsed / remaining for one deck. Ticks 4x/s while mounted; when the value text is unchanged React does not touch the DOM. */
function TimeCell({ store, index, durationS }: { store: ConsoleStore; index: number; durationS: number | null }) {
  const read = () => store.clock().decks.find((d) => d.i === index)?.pos ?? 0;
  const [pos, setPos] = useState(read);
  useEffect(() => { setPos(read()); const h = setInterval(() => setPos(read()), 250); return () => clearInterval(h); }, [store, index]);
  const el = fmtClock(pos);
  const rem = durationS ? "−" + fmtClock(durationS - pos) : "—";
  return <span className="mdj-time"><span title="Elapsed" aria-label={`Elapsed ${el}`}>{el}</span><span className="mdj-sep" aria-hidden> / </span><span title="Remaining" aria-label={durationS ? `Remaining ${rem.slice(1)}` : "Remaining unknown"}>{rem}</span></span>;
}

export function DeckCard({ deck, store, live, showClock = true, controls = false, waveFps = 0 }: { deck: ConsoleDeck; store: ConsoleStore | null; live: boolean; showClock?: boolean; controls?: boolean; waveFps?: number }) {
  const onAir = deck.onAir === "yes";
  return (
    <article className={`mdj-deck mdj-${deck.phase}${onAir ? " mdj-onair" : ""}`} style={{ "--mdj-c": `var(--deck-${deck.letter.toLowerCase()}-primary, #4aa3ff)` } as React.CSSProperties} data-testid={`mdj-deck-${deck.letter}`} data-phase={deck.phase} aria-label={`Deck ${deck.letter}: ${PHASE_LABEL[deck.phase]}${deck.air === "tail" ? ", effect tail audible" : onAir ? ", on air" : ""}`}>
      <header className="mdj-dhead">
        <strong className="mdj-letter">DECK {deck.letter}</strong>
        <span className="mdj-badges">
          <span className="mdj-badge mdj-state" data-testid={`mdj-state-${deck.letter}`}>{PHASE_LABEL[deck.phase]}</span>
          {deck.air === "on-air" && <span className="mdj-badge mdj-air" data-testid={`mdj-air-${deck.letter}`}>ON AIR</span>}
          {deck.air === "tail" && <span className="mdj-badge mdj-air mdj-tail" data-testid={`mdj-air-${deck.letter}`} title="Stopped, but an effect tail is still audible on the master">TAIL</span>}
          {deck.onAir === "unknown" && <span className="mdj-badge mdj-unk" title="The app could not read this deck's routing">ON AIR ?</span>}
          {deck.sync === "yes" && <span className="mdj-badge mdj-sync">SYNC</span>}
          {!live && <span className="mdj-badge mdj-stale">STALE</span>}
        </span>
      </header>
      {deck.phase === "empty" ? <p className="mdj-title mdj-dim">No track loaded</p> : (
        <>
          <p className="mdj-title" title={deck.title ?? undefined}>{deck.title ?? "Unknown title"}</p>
          <p className="mdj-artist mdj-dim" title={deck.artist ?? undefined}>{deck.artist ?? "Unknown artist"}</p>
          {deck.phase === "loading" && <p className="mdj-note" role="status">Loading{deck.loadProgress !== null ? ` ${Math.round(deck.loadProgress * 100)}%` : "…"}</p>}
          {deck.phase === "error" && <p className="mdj-note mdj-err" role="alert">{deck.error ?? "Load failed"}</p>}
          {deck.phase === "unavailable" && <p className="mdj-note mdj-err" role="status">{deck.unavailableReason ?? "Track unavailable"}</p>}
          <dl className="mdj-facts">
            <div><dt>BPM</dt><dd data-testid={`mdj-bpm-${deck.letter}`}>{deck.bpm !== null ? deck.bpm.toFixed(1) : deck.analysis === "none" ? "not analysed" : "—"}</dd></div>
            <div><dt>Key</dt><dd data-testid={`mdj-key-${deck.letter}`}>{deck.key ?? "—"}</dd></div>
            <div><dt>Time</dt><dd>{showClock && store ? <TimeCell store={store} index={deck.index} durationS={deck.durationS} /> : "—"}</dd></div>
          </dl>
          {controls && waveFps > 0 && deck.phase !== "loading" && <MiniWave index={deck.index} fps={waveFps} />}
          {controls && <DeckTransport deck={deck} />}
          {controls && <ChannelFader deck={deck} />}
        </>
      )}
    </article>
  );
}

/** Presentational part: renders a view (also used by tests and, later, the detached window). */
export function ConsoleBody({ view, pair, store, collapsed, controls = false, waveFps = 0, meters = false }: { view: ConsoleView; pair: DeckPair; store: ConsoleStore | null; collapsed: boolean; controls?: boolean; waveFps?: number; meters?: boolean }) {
  const idx = decksFor(pair, view.deckCount);
  const live = view.connection === "live";
  return (
    <>
      <div className={`mdj-grid mdj-n${idx.length}`} hidden={collapsed}>
        {!collapsed && idx.map((i) => <DeckCard key={i} deck={view.decks[i]} store={store} live={live} controls={controls} waveFps={waveFps} />)}
      </div>
      {!collapsed && controls && (
        <div className="mdj-mix">
          <Crossfader view={view} />
          {meters && <Meters decks={idx} />}
        </div>
      )}
    </>
  );
}

/** The embedded console. Rendered only when the owner (VdjStudioWorkspace) says it is open. */
export function MiniConsole({ prefs, update }: { prefs: ConsolePrefs; update: (p: Partial<ConsolePrefs>) => void }) {
  const app = useApp();
  const store = useMemo(() => consoleStoreFor(app), [app]);
  const view = useSyncExternalStore(store.subscribe, store.getView);
  const active = prefs.open && !prefs.collapsed;
  useEffect(() => { store.setVisible(active); return () => store.setVisible(false); }, [store, active]);
  if (!prefs.open) return null;
  const four = view.deckCount === 4;
  return (
    <section className="mdj" aria-label="Mini DJ Console" data-testid="mdj" data-collapsed={prefs.collapsed ? "1" : "0"}>
      <header className="mdj-bar">
        <h3 className="mdj-h">Mini DJ Console</h3>
        {!prefs.collapsed && four && (
          <div className="mdj-pairs" role="group" aria-label="Decks shown">
            {(["ab", "cd", "all"] as const).map((p) => <button key={p} className="mdj-pair" aria-pressed={(prefs.pair === "auto" ? "all" : prefs.pair) === p} onClick={() => update({ pair: p })} data-testid={`mdj-pair-${p}`}>{PAIR_LABEL[p]}</button>)}
          </div>
        )}
        <span className="mdj-spacer" />
        {!prefs.collapsed && (
          <span className="mdj-opts">
            <label title="Waveform refresh rate (Off saves CPU)">Waves
              <select value={prefs.waveFps} onChange={(e) => update({ waveFps: Number(e.target.value) })} aria-label="Waveform refresh rate" data-testid="mdj-wavefps">
                {WAVE_FPS_CHOICES.map((f) => <option key={f} value={f}>{f === 0 ? "Off" : `${f} fps`}</option>)}
              </select>
            </label>
            <label title="Level meters"><input type="checkbox" checked={prefs.meters} onChange={(e) => update({ meters: e.target.checked })} data-testid="mdj-meters-toggle" /> Meters</label>
          </span>
        )}
        <button className="mdj-btn" aria-expanded={!prefs.collapsed} onClick={() => update({ collapsed: !prefs.collapsed })} data-testid="mdj-collapse">{prefs.collapsed ? "Expand" : "Collapse"}</button>
        <button className="mdj-btn" onClick={() => update({ open: false })} aria-label="Hide the Mini DJ Console" data-testid="mdj-hide">Hide</button>
      </header>
      <ConsoleBody view={view} pair={prefs.pair} store={store} collapsed={prefs.collapsed} controls waveFps={prefs.waveFps} meters={prefs.meters} />
      {!prefs.collapsed && <><VdjStrip /><AutoDjStrip /><QuickLoad deckCount={view.deckCount} /></>}
    </section>
  );
}

/**
 * Application-wide host: a floating panel (drag by its title bar, resize by the bottom-right corner) mounted once at the app root, so the
 * console is available in every area. Position/size persist in the console preferences and are clamped to the window.
 */
export function FloatingMiniConsole() {
  const [prefs, update] = useConsolePrefs();
  const ref = useRef<HTMLDivElement>(null);
  const [, bump] = useState(0);
  useEffect(() => { const h = () => bump((n) => n + 1); window.addEventListener("resize", h); return () => window.removeEventListener("resize", h); }, []);
  if (!prefs.open) return null;
  const vw = typeof window === "undefined" ? 1280 : window.innerWidth, vh = typeof window === "undefined" ? 800 : window.innerHeight;
  const w = Math.min(prefs.w, vw - 16);
  const x = Math.max(0, Math.min(vw - Math.min(w, 200), prefs.x ?? vw - w - 12));
  const y = Math.max(0, Math.min(vh - 48, prefs.y ?? 56));
  const onDown = (e: React.PointerEvent) => {
    const t = e.target as HTMLElement;
    if (t.closest("button, select, input, label")) return;
    const el = ref.current; if (!el) return;
    const sx = e.clientX, sy = e.clientY, ox = x, oy = y;
    el.setPointerCapture(e.pointerId);
    const move = (m: PointerEvent) => { el.style.left = `${Math.max(0, Math.min(window.innerWidth - 120, ox + m.clientX - sx))}px`; el.style.top = `${Math.max(0, Math.min(window.innerHeight - 40, oy + m.clientY - sy))}px`; };
    const up = () => { el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); el.removeEventListener("pointercancel", up); update({ x: parseInt(el.style.left, 10), y: parseInt(el.style.top, 10) }); };
    el.addEventListener("pointermove", move); el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up);
  };
  return (
    <div ref={ref} className="mdj-float" style={{ left: x, top: y, width: w }} onPointerDown={onDown} data-testid="mdj-float"
      onPointerUp={() => { const el = ref.current; if (el && Math.abs(el.offsetWidth - w) > 4) update({ w: el.offsetWidth }); }}>
      <MiniConsole prefs={prefs} update={update} />
    </div>
  );
}
