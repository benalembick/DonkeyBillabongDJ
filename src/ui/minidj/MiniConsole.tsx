/**
 * Mini DJ Console. Renders a ConsoleView through a ConsoleHost (in-process in the main window, or over a MessagePort in the detached window);
 * it never sees the engine. The only per-frame-ish piece is <TimeCell>, which re-renders a few characters four times a second while visible.
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import { useConsoleHost } from "./consoleHost";
import type { ConsoleClock, ConsoleDeck, ConsoleView, DeckPhase } from "./consoleContract";
import { CONSOLE_PREFS_KEY, decksFor, loadConsolePrefs, saveConsolePrefs, WAVE_FPS_CHOICES, PREVIEW_FPS_CHOICES, PREVIEW_WIDTH_CHOICES, type ConsolePrefs, type DeckPair } from "./consolePrefs";
import { BUILTIN_PROFILES, CONSOLE_GROUPS, DEFAULT_PROFILE_ID, GROUP_LABELS, MAX_SAVED_PROFILES, layoutOf, newProfileId, profileById, type ConsoleGroup, type GroupFlags } from "./consoleProfiles";
import { ChannelFader, Crossfader, DeckTransport, Meters, MiniWave } from "./ConsoleControls";
import { AccentStrip, AutoDjStrip, CameraStrip, PreviewPane, QuickLoad, VdjStrip } from "./ConsoleExtras";
import "./minidj.css";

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
if (typeof window !== "undefined") window.addEventListener("storage", (e) => { if (e.key === CONSOLE_PREFS_KEY) { sharedPrefs = loadConsolePrefs(); prefListeners.forEach((l) => l()); } });   // the detached window shares these preferences
const subscribePrefs = (l: () => void) => { prefListeners.add(l); return () => { prefListeners.delete(l); }; };
export function updateConsolePrefs(p: Partial<ConsolePrefs>): void { sharedPrefs = { ...getPrefs(), ...p }; saveConsolePrefs(sharedPrefs); sharedPrefs = loadConsolePrefs(); prefListeners.forEach((l) => l()); }
export function useConsolePrefs(): [ConsolePrefs, (p: Partial<ConsolePrefs>) => void] {
  const prefs = useSyncExternalStore(subscribePrefs, getPrefs);
  return [prefs, updateConsolePrefs];
}

type ClockSource = { clock(): ConsoleClock };
/** Elapsed / remaining for one deck. Ticks 4x/s while mounted; when the value text is unchanged React does not touch the DOM. */
function TimeCell({ store, index, durationS }: { store: ClockSource; index: number; durationS: number | null }) {
  const read = () => store.clock().decks.find((d) => d.i === index)?.pos ?? 0;
  const [pos, setPos] = useState(read);
  useEffect(() => { setPos(read()); const h = setInterval(() => setPos(read()), 250); return () => clearInterval(h); }, [store, index]);
  const el = fmtClock(pos);
  const rem = durationS ? "−" + fmtClock(durationS - pos) : "—";
  return <span className="mdj-time"><span title="Elapsed" aria-label={`Elapsed ${el}`}>{el}</span><span className="mdj-sep" aria-hidden> / </span><span title="Remaining" aria-label={durationS ? `Remaining ${rem.slice(1)}` : "Remaining unknown"}>{rem}</span></span>;
}

export function DeckCard({ deck, store, live, showClock = true, controls = false, waveFps = 0 }: { deck: ConsoleDeck; store: ClockSource | null; live: boolean; showClock?: boolean; controls?: boolean; waveFps?: number }) {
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
          {waveFps > 0 && deck.phase !== "loading" && <MiniWave index={deck.index} fps={waveFps} />}
          {controls && <DeckTransport deck={deck} />}
          {controls && <ChannelFader deck={deck} />}
        </>
      )}
    </article>
  );
}

/** Presentational part: renders a view (also used by tests and the detached window). `groups` hides control groups (all shown when omitted). */
export function ConsoleBody({ view, pair, store, collapsed, controls = false, waveFps = 0, meters = false, groups }: { view: ConsoleView; pair: DeckPair; store: ClockSource | null; collapsed: boolean; controls?: boolean; waveFps?: number; meters?: boolean; groups?: GroupFlags }) {
  const idx = decksFor(pair, view.deckCount);
  const live = view.connection === "live";
  const g = (k: ConsoleGroup) => groups?.[k] ?? true;
  return (
    <>
      <div className={`mdj-grid mdj-n${idx.length}`} hidden={collapsed}>
        {!collapsed && idx.map((i) => <DeckCard key={i} deck={view.decks[i]} store={store} live={live} controls={controls && g("decks")} waveFps={controls && g("waves") ? waveFps : 0} />)}
      </div>
      {!collapsed && controls && (g("mixer") || (meters && g("meters"))) && (
        <div className="mdj-mix">
          {g("mixer") && <Crossfader view={view} />}
          {meters && g("meters") && <Meters decks={idx} />}
        </div>
      )}
    </>
  );
}

function LayoutMenu({ prefs, update }: { prefs: ConsolePrefs; update: (p: Partial<ConsolePrefs>) => void }) {
  const [name, setName] = useState("");
  const apply = (id: string) => {
    const p = profileById(id, prefs.saved); if (!p) return;
    update({ profile: p.id, pair: p.pair, waveFps: p.waveFps, compact: p.compact, groups: { ...p.groups }, meters: p.groups.meters });
  };
  const custom = (p: Partial<ConsolePrefs>) => update({ ...p, profile: "custom" });
  const setGroup = (k: ConsoleGroup, on: boolean) => custom({ groups: { ...prefs.groups, [k]: on }, ...(k === "meters" ? { meters: on } : {}) });
  const save = () => {
    const n = name.trim().replace(/[<>]/g, "").slice(0, 32); if (!n || prefs.saved.length >= MAX_SAVED_PROFILES) return;
    const rest = prefs.saved.filter((s) => s.name.toLowerCase() !== n.toLowerCase());
    const entry = { ...layoutOf(prefs), id: newProfileId(n), name: n, builtin: false };
    update({ saved: [...rest, entry].slice(0, MAX_SAVED_PROFILES), profile: entry.id }); setName("");
  };
  const del = () => { const cur = prefs.saved.find((s) => s.id === prefs.profile); if (cur) { update({ saved: prefs.saved.filter((s) => s !== cur) }); apply(DEFAULT_PROFILE_ID); } };
  return (
    <details className="mdj-layout" data-testid="mdj-layout">
      <summary title="Layout and profiles">Layout</summary>
      <div className="mdj-layout-body">
        <label>Profile
          <select value={prefs.profile} onChange={(e) => e.target.value !== "custom" && apply(e.target.value)} aria-label="Console profile" data-testid="mdj-profile">
            {BUILTIN_PROFILES.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            {prefs.saved.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            <option value="custom">Custom</option>
          </select>
        </label>
        <div className="mdj-groups">
          {CONSOLE_GROUPS.map((k) => <label key={k}><input type="checkbox" checked={prefs.groups[k]} onChange={(e) => setGroup(k, e.target.checked)} data-testid={`mdj-group-${k}`} /> {GROUP_LABELS[k]}</label>)}
          <label><input type="checkbox" checked={prefs.compact} onChange={(e) => custom({ compact: e.target.checked })} data-testid="mdj-compact" /> Compact layout</label>
        </div>
        <div className="mdj-row">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Save as…" maxLength={32} aria-label="New profile name" data-testid="mdj-profile-name" />
          <button className="mdj-btn" onClick={save} disabled={!name.trim()} data-testid="mdj-profile-save">Save</button>
          {prefs.saved.some((s) => s.id === prefs.profile) && <button className="mdj-btn" onClick={del}>Delete</button>}
          <button className="mdj-btn" onClick={() => apply(DEFAULT_PROFILE_ID)} data-testid="mdj-profile-reset">Reset</button>
        </div>
      </div>
    </details>
  );
}

/** The console surface. `detached` swaps Hide/Detach for Dock / Always on top. */
export function ConsoleContent({ prefs, update, detached = false }: { prefs: ConsolePrefs; update: (p: Partial<ConsolePrefs>) => void; detached?: boolean }) {
  const host = useConsoleHost();
  const view = useSyncExternalStore(host.view.subscribe, host.view.get);
  const active = (prefs.open || detached) && !prefs.collapsed;
  useEffect(() => { host.view.setVisible(active); return () => host.view.setVisible(false); }, [host, active]);
  const g = prefs.groups;
  const four = view.deckCount === 4;
  const desktop = typeof window !== "undefined" && !!(window as unknown as { dbdjDesktop?: { console?: unknown } }).dbdjDesktop?.console;
  return (
    <section className={`mdj${prefs.compact ? " mdj-compact" : ""}`} aria-label="Mini DJ Console" data-testid="mdj" data-collapsed={prefs.collapsed ? "1" : "0"} data-detached={detached ? "1" : "0"}>
      <header className="mdj-bar">
        <h3 className="mdj-h">Mini DJ Console</h3>
        {!prefs.collapsed && four && (
          <div className="mdj-pairs" role="group" aria-label="Decks shown">
            {(["ab", "cd", "all"] as const).map((p) => <button key={p} className="mdj-pair" aria-pressed={(prefs.pair === "auto" ? "all" : prefs.pair) === p} onClick={() => update({ pair: p, profile: "custom" })} data-testid={`mdj-pair-${p}`}>{PAIR_LABEL[p]}</button>)}
          </div>
        )}
        <span className="mdj-spacer" />
        {!prefs.collapsed && (
          <span className="mdj-opts">
            <label title="Waveform refresh rate (Off saves CPU)">Waves
              <select value={prefs.waveFps} onChange={(e) => update({ waveFps: Number(e.target.value), profile: "custom" })} aria-label="Waveform refresh rate" data-testid="mdj-wavefps">
                {WAVE_FPS_CHOICES.map((f) => <option key={f} value={f}>{f === 0 ? "Off" : `${f} fps`}</option>)}
              </select>
            </label>
            <label title="Level meters"><input type="checkbox" checked={prefs.meters} onChange={(e) => update({ meters: e.target.checked, groups: { ...prefs.groups, meters: e.target.checked }, profile: "custom" })} data-testid="mdj-meters-toggle" /> Meters</label>
            <LayoutMenu prefs={prefs} update={update} />
          </span>
        )}
        {detached && <label className="mdj-ontop" title="Keep this window above other windows"><input type="checkbox" checked={prefs.onTop} onChange={(e) => { update({ onTop: e.target.checked }); host.window?.setAlwaysOnTop(e.target.checked); }} data-testid="mdj-ontop" /> On top</label>}
        <button className="mdj-btn" aria-expanded={!prefs.collapsed} onClick={() => update({ collapsed: !prefs.collapsed })} data-testid="mdj-collapse">{prefs.collapsed ? "Expand" : "Collapse"}</button>
        {detached
          ? <button className="mdj-btn" onClick={() => host.window?.dock()} data-testid="mdj-dock" title="Close this window and show the console inside the main window again">Dock</button>
          : <>
            {desktop && <button className="mdj-btn" onClick={() => update({ detached: true })} data-testid="mdj-detach" title="Open the console in its own window (it can sit on another monitor)">Detach</button>}
            <button className="mdj-btn" onClick={() => update({ open: false })} aria-label="Hide the Mini DJ Console" data-testid="mdj-hide">Hide</button>
          </>}
      </header>
      <ConsoleBody view={view} pair={prefs.pair} store={host.view} collapsed={prefs.collapsed} controls waveFps={prefs.waveFps} meters={prefs.meters} groups={g} />
      {!prefs.collapsed && (
        <>
          {g.preview && <PreviewPane on={prefs.preview.on} fps={prefs.preview.fps} width={prefs.preview.width} />}
          {g.preview && host.preview && (
            <div className="mdj-strip mdj-previewopts">
              <label><input type="checkbox" checked={prefs.preview.on} onChange={(e) => update({ preview: { ...prefs.preview, on: e.target.checked } })} data-testid="mdj-preview-on" /> Preview</label>
              <label>Size <select value={prefs.preview.width} onChange={(e) => update({ preview: { ...prefs.preview, width: Number(e.target.value) } })} aria-label="Preview size">{PREVIEW_WIDTH_CHOICES.map((w) => <option key={w} value={w}>{w}px</option>)}</select></label>
              <label>Rate <select value={prefs.preview.fps} onChange={(e) => update({ preview: { ...prefs.preview, fps: Number(e.target.value) } })} aria-label="Preview frame rate">{PREVIEW_FPS_CHOICES.map((f) => <option key={f} value={f}>{f} fps</option>)}</select></label>
            </div>
          )}
          {g.vdj && <VdjStrip />}
          {g.accents && <AccentStrip />}
          {g.camera && <CameraStrip />}
          {g.autodj && <AutoDjStrip />}
          {g.quick && <QuickLoad deckCount={view.deckCount} />}
        </>
      )}
    </section>
  );
}
