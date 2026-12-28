/**
 * Mini DJ Console (S02-A): live deck monitoring. Read-only: no transport, mixer, waveform, library or VDJ-control buttons exist here yet.
 * It renders a ConsoleView; it never sees the engine. The only per-frame-ish piece is <TimeCell>, which re-renders a few characters four
 * times a second and only while the console is visible and expanded.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useApp } from "../context";
import { faderToGain } from "../../core/engine/mixerMath";
import { ConsoleStore } from "./ConsoleStore";
import type { ConsoleDeck, ConsoleView, DeckPhase } from "./consoleContract";
import { decksFor, loadConsolePrefs, saveConsolePrefs, type ConsolePrefs, type DeckPair } from "./consolePrefs";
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

export function useConsolePrefs(): [ConsolePrefs, (p: Partial<ConsolePrefs>) => void] {
  const [prefs, setPrefs] = useState<ConsolePrefs>(() => loadConsolePrefs());
  const update = (p: Partial<ConsolePrefs>) => setPrefs((cur) => { const next = { ...cur, ...p }; saveConsolePrefs(next); return next; });
  return [prefs, update];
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

export function DeckCard({ deck, store, live, showClock = true }: { deck: ConsoleDeck; store: ConsoleStore | null; live: boolean; showClock?: boolean }) {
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
        </>
      )}
    </article>
  );
}

/** Presentational part: renders a view (also used by tests and, later, the detached window). */
export function ConsoleBody({ view, pair, store, collapsed }: { view: ConsoleView; pair: DeckPair; store: ConsoleStore | null; collapsed: boolean }) {
  const idx = decksFor(pair, view.deckCount);
  const live = view.connection === "live";
  return (
    <div className={`mdj-grid mdj-n${idx.length}`} hidden={collapsed}>
      {!collapsed && idx.map((i) => <DeckCard key={i} deck={view.decks[i]} store={store} live={live} />)}
    </div>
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
        <span className="mdj-ro" title="Monitoring only in this version: playback, mixer, VDJ and library controls arrive in later steps.">monitor only</span>
        <button className="mdj-btn" aria-expanded={!prefs.collapsed} onClick={() => update({ collapsed: !prefs.collapsed })} data-testid="mdj-collapse">{prefs.collapsed ? "Expand" : "Collapse"}</button>
        <button className="mdj-btn" onClick={() => update({ open: false })} aria-label="Hide the Mini DJ Console" data-testid="mdj-hide">Hide</button>
      </header>
      <ConsoleBody view={view} pair={prefs.pair} store={store} collapsed={prefs.collapsed} />
    </section>
  );
}
