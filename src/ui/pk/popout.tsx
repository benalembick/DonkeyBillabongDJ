import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { usePkLayout, type FloatRect, type LayoutStore } from "./layout";
import type { Tone } from "./widgets";
import { fitToScreens, nextScreen, type Screen } from "../../performance-keys/acceptance/monitors";

type ScreenApi = { getScreenDetails?: () => Promise<{ screens: Screen[] }> };
/** The screens the app last learned about (the primary one until the browser's multi-screen list has been read). */
let knownScreens: Screen[] | null = null;
const primaryScreen = (): Screen => { const s = window.screen as unknown as { availLeft?: number; availTop?: number; availWidth: number; availHeight: number }; return { left: s.availLeft ?? 0, top: s.availTop ?? 0, width: s.availWidth, height: s.availHeight }; };
/** Reads every connected screen when the browser allows it (needs the multi-screen permission); falls back to the primary screen. */
export async function readScreens(): Promise<{ screens: Screen[]; multi: boolean; extended: boolean; note: string }> {
  const extended = (window.screen as unknown as { isExtended?: boolean }).isExtended === true; const get = (window as unknown as ScreenApi).getScreenDetails;
  // The desktop app can list every display itself (read-only, no permission prompt); prefer that.
  const bridge = (window as unknown as { dbdjDesktop?: { audience?: { displays(): Promise<{ displays: { bounds: { x: number; y: number; width: number; height: number } }[] }> } } }).dbdjDesktop?.audience;
  if (bridge) { try { const l = await bridge.displays(); if (l.displays.length) { knownScreens = l.displays.map((d) => ({ left: d.bounds.x, top: d.bounds.y, width: d.bounds.width, height: d.bounds.height })); return { screens: knownScreens, multi: knownScreens.length > 1, extended: extended || knownScreens.length > 1, note: `${knownScreens.length} display${knownScreens.length === 1 ? "" : "s"} reported by the desktop app.` }; } } catch { /* fall through */ } }
  if (get) { try { const d = await get.call(window); if (d.screens.length) { knownScreens = d.screens.map((x) => ({ left: x.left, top: x.top, width: x.width, height: x.height })); return { screens: knownScreens, multi: knownScreens.length > 1, extended, note: `${knownScreens.length} screen${knownScreens.length === 1 ? "" : "s"} reported.` }; } } catch { /* denied */ } }
  knownScreens = [primaryScreen()]; return { screens: knownScreens, multi: false, extended, note: get ? "The screen list was not allowed; only the primary screen is known." : "This build cannot list screens; only the primary screen is known." };
}

/**
 * Detached panels (WP18A). A panel can be docked in its workspace, floating inside the Performance Keys window, or popped out into its own
 * operating-system window (which can sit on another monitor). Popped and floating panels are rendered by <PopoutHost/>, which lives in the
 * workspace shell, so they keep working when you change tab. Every pop-out is a React portal in the SAME renderer, so it shares the one app
 * object, MIDI, audio and state: there is nothing to synchronise.
 */
export interface PanelSnap { id: string; title: ReactNode; tone: Tone; actions?: ReactNode; children: ReactNode; className?: string }

class Registry {
  private snaps = new Map<string, PanelSnap>(); private ls = new Set<() => void>(); version = 0;
  set(s: PanelSnap) { this.snaps.set(s.id, s); this.bump(); }
  get(id: string) { return this.snaps.get(id); }
  private bump() { this.version++; for (const l of this.ls) l(); }
  subscribe = (f: () => void) => { this.ls.add(f); return () => { this.ls.delete(f); }; };
  snapshot = () => this.version;
}
export const panelRegistry = new Registry();

class Popouts {
  private wins = new Map<string, Window>(); private ls = new Set<() => void>(); version = 0; private timer: ReturnType<typeof setInterval> | null = null;
  subscribe = (f: () => void) => { this.ls.add(f); return () => { this.ls.delete(f); }; }; snapshot = () => this.version;
  private bump() { this.version++; for (const l of this.ls) l(); }
  ids(): string[] { return [...this.wins.keys()]; }
  get(id: string) { return this.wins.get(id); }
  has(id: string) { return this.wins.has(id); }
  /** Must be called from a click (the browser decides whether to allow a new window from that). Returns an error message or null. */
  open(id: string, title: string, rect: FloatRect | undefined, store: LayoutStore): string | null {
    const old = this.wins.get(id); if (old && !old.closed) { old.focus(); return null; }
    const want = rect ?? { x: window.screenX + 80, y: window.screenY + 80, w: 560, h: 420 };
    // A window remembered on a monitor that is no longer there comes back onto a connected one.
    const r = fitToScreens(want, knownScreens ?? [primaryScreen()]).rect;
    const w = window.open("about:blank", `pkx-panel-${id}`, `popup=yes,width=${Math.round(r.w)},height=${Math.round(r.h)},left=${Math.round(r.x)},top=${Math.round(r.y)}`);
    if (!w) return "The window could not be opened.";
    try {
      const d = w.document; d.title = `Performance Keys – ${title}`;
      for (const n of Array.from(document.head.querySelectorAll("style,link[rel=stylesheet]"))) {
        if (n.tagName === "LINK") { const l = d.createElement("link"); l.rel = "stylesheet"; l.href = (n as HTMLLinkElement).href; d.head.appendChild(l); } else d.head.appendChild(d.importNode(n, true));
      }
      const cs = getComputedStyle(document.body); d.body.style.cssText = `margin:0;background:#0d1117;color:${cs.color};font-family:${cs.fontFamily}`;
      const root = d.createElement("div"); root.id = "pkx-pop-root"; d.body.appendChild(root);
    } catch { try { w.close(); } catch { /* ok */ } return "The new window could not be prepared."; }
    this.wins.set(id, w);
    const gone = () => { if (this.wins.get(id) === w) { this.wins.delete(id); store.patch({}); this.bump(); } };
    w.addEventListener("pagehide", gone);
    w.addEventListener("resize", () => this.remember(id, w, store)); 
    window.addEventListener("beforeunload", () => { try { w.close(); } catch { /* ok */ } });
    if (!this.timer) this.timer = setInterval(() => { for (const [k, x] of this.wins) { if (x.closed) { this.wins.delete(k); this.bump(); } else this.remember(k, x, store); } if (!this.wins.size && this.timer) { clearInterval(this.timer); this.timer = null; } }, 1000);
    this.bump(); return null;
  }
  private remember(id: string, w: Window, store: LayoutStore) {
    const cur = store.get().popRects[id]; const n = { x: w.screenX, y: w.screenY, w: w.outerWidth, h: w.outerHeight };
    if (!cur || cur.x !== n.x || cur.y !== n.y || cur.w !== n.w || cur.h !== n.h) store.setPopRect(id, n);
  }
  close(id: string) { const w = this.wins.get(id); this.wins.delete(id); try { w?.close(); } catch { /* ok */ } this.bump(); }
  /** Move a pop-out to the next monitor (uses the Window Management API when the app offers it; otherwise says so). */
  async nextMonitor(id: string): Promise<string | null> {
    const w = this.wins.get(id); if (!w) return "That panel is not in its own window.";
    const { screens, multi, note } = await readScreens(); if (!multi) return `Only one monitor is available to the app (${note}) Drag the window to another monitor instead; its position is remembered.`;
    try { const t = screens[nextScreen({ x: w.screenX, y: w.screenY, w: w.outerWidth, h: w.outerHeight }, screens)]!; w.moveTo(t.left + 40, t.top + 40); return null; } catch { return "Moving between monitors was not allowed. Drag the window instead."; }
  }
}
export const popouts = new Popouts();

/** Shown in the header of a panel in every mode. */
export function PanelButtons({ id, title, mode, store }: { id: string; title: string; mode: "docked" | "float" | "popout"; store: LayoutStore }) {
  const lay = store.get(); const rect = lay.popRects[id]; const [msg, setMsg] = useState("");
  const toFloat = () => store.setFloating(id, { x: 60, y: 60, w: 460, h: 320 });
  const popOut = () => { const e = popouts.open(id, title, rect, store); if (e) setMsg(e); else store.setFloating(id, null); };
  const dock = () => { popouts.close(id); store.setFloating(id, null); };
  return (
    <>
      {msg && <small className="hint" role="status">{msg}</small>}
      {mode === "popout" && <button className="pkx-collapse" title="Move this window to the next monitor" aria-label={`Move ${title} to the next monitor`} onClick={() => void popouts.nextMonitor(id).then((m) => setMsg(m ?? ""))}>⇄</button>}
      {mode !== "popout" && <button className="pkx-collapse" title="Open in its own window (can go on another monitor)" aria-label={`Open ${title} in its own window`} onPointerDown={(e) => e.stopPropagation()} onClick={popOut}>↗</button>}
      {mode === "docked" && <button className="pkx-collapse" title="Detach into a floating window inside Performance Keys" aria-label={`Detach ${title} into a floating window`} onClick={toFloat}>⧉</button>}
      {mode !== "docked" && <button className="pkx-collapse" title="Dock back into the workspace" aria-label={`Dock ${title} back into the workspace`} onPointerDown={(e) => e.stopPropagation()} onClick={dock}>⤓</button>}
    </>
  );
}

/** Renders every floating and popped-out panel from its last known content. Mounted once, in the workspace shell. */
export function PopoutHost({ startDrag, watchSize }: { startDrag: (e: React.PointerEvent, id: string, r: FloatRect, store: LayoutStore) => void; watchSize: (el: HTMLElement | null, id: string, store: LayoutStore) => void }) {
  const [lay, store] = usePkLayout();
  useSyncExternalStore(panelRegistry.subscribe, panelRegistry.snapshot); useSyncExternalStore(popouts.subscribe, popouts.snapshot);
  useEffect(() => () => { for (const id of popouts.ids()) popouts.close(id); }, []);
  const host = document.querySelector(".pkx");
  const els: ReactNode[] = [];
  for (const id of Object.keys(lay.floating)) {
    const s = panelRegistry.get(id); const fl = lay.floating[id]; if (!s || !fl || !host) continue;
    els.push(createPortal(
      <section key={`f-${id}`} className={`pkx-panel pkx-float tone-${s.tone} ${s.className ?? ""}`} aria-label={typeof s.title === "string" ? s.title : id} data-panel={id} data-floating="true" style={{ left: fl.x, top: fl.y, width: fl.w, height: fl.h }} ref={(el) => watchSize(el, id, store)}>
        <header className="pkx-panel-head" onPointerDown={(e) => startDrag(e, id, fl, store)}><h3>{s.title}</h3><span className="pkx-grow" />{s.actions}<PanelButtons id={id} title={typeof s.title === "string" ? s.title : id} mode="float" store={store} /></header>
        <div className="pkx-panel-body">{s.children}</div>
      </section>, host, `f-${id}`));
  }
  for (const id of popouts.ids()) {
    const s = panelRegistry.get(id); const w = popouts.get(id); const root = w?.document.getElementById("pkx-pop-root"); if (!s || !w || !root) continue;
    els.push(createPortal(
      <div key={`p-${id}`} className={`pkx pkx-popout tone-${s.tone}`}>
        <section className={`pkx-panel tone-${s.tone} pkx-popbody ${s.className ?? ""}`} aria-label={typeof s.title === "string" ? s.title : id} data-panel={id} data-popout="true">
          <header className="pkx-panel-head"><h3>{s.title}</h3><span className="pkx-grow" />{s.actions}<PanelButtons id={id} title={typeof s.title === "string" ? s.title : id} mode="popout" store={store} /></header>
          <div className="pkx-panel-body">{s.children}</div>
        </section>
      </div>, root, `p-${id}`));
  }
  return <>{els}</>;
}
