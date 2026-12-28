/** Main-window hosts of the Mini DJ Console: the in-process console, the app-wide floating panel, and the detached-window controller. */
import { useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "../context";
import { ConsoleHostContext, type ConsoleHost } from "./consoleHost";
import { createEmbeddedHost } from "./embeddedHost";
import { ConsoleBridge } from "./consoleBridge";
import type { PortLike } from "../../vdj/engine/transport";
import { ConsoleContent, useConsolePrefs } from "./MiniConsole";
import type { ConsolePrefs } from "./consolePrefs";

/** In-process view store for an app (tests/tools). */
export function consoleStoreFor(app: ReturnType<typeof useApp>) { const h = createEmbeddedHost(app); return { getView: h.view.get, subscribe: h.view.subscribe, setVisible: h.view.setVisible, clock: h.view.clock }; }

/** The in-process console (provides the embedded host). */
export function MiniConsole({ prefs, update }: { prefs: ConsolePrefs; update: (p: Partial<ConsolePrefs>) => void }) {
  const app = useApp();
  const host = useMemo<ConsoleHost>(() => createEmbeddedHost(app), [app]);
  if (!prefs.open) return null;
  return <ConsoleHostContext.Provider value={host}><ConsoleContent prefs={prefs} update={update} /></ConsoleHostContext.Provider>;
}

/**
 * Application-wide host: a floating panel (drag by its title bar, resize by the bottom-right corner) mounted once at the app root, so the
 * console is available in every area. Position/size persist in the console preferences and are clamped to the window. While the console
 * is detached into its own window this panel is not shown.
 */
interface ConsoleApi { open(r: { session: string; alwaysOnTop: boolean }): Promise<{ ok: boolean; error?: string }>; close(): Promise<void>; setOnTop(on: boolean): Promise<void>; onEvent(cb: (e: { type?: string; session?: string; reason?: string }) => void): () => void }
const consoleApi = (): ConsoleApi | undefined => (typeof window === "undefined" ? undefined : (window as unknown as { dbdjDesktop?: { console?: ConsoleApi } }).dbdjDesktop?.console);

/** Opens/closes the detached window to match prefs.detached, and serves its MessagePort with a ConsoleBridge (one bridge per window session). */
function useDetachedWindow(prefs: ConsolePrefs, update: (p: Partial<ConsolePrefs>) => void): void {
  const app = useApp();
  const bridge = useRef<ConsoleBridge | null>(null);
  const session = useRef(`cw-${Math.random().toString(36).slice(2, 10)}`);
  const api = consoleApi();
  useEffect(() => {
    if (!api) return;
    const onMsg = (ev: MessageEvent) => {
      const d = ev.data as { kind?: string; session?: string } | null;
      if (ev.source !== window || !d || d.kind !== "dbdj-console-port" || d.session !== session.current || !ev.ports[0]) return;
      bridge.current?.dispose();
      bridge.current = new ConsoleBridge(ev.ports[0] as unknown as PortLike, { host: createEmbeddedHost(app, { fresh: true }), tapSource: app.layerStudio });
    };
    window.addEventListener("message", onMsg);
    const off = api.onEvent((e) => { if (e.type === "closed" && e.session === session.current) { bridge.current?.dispose(); bridge.current = null; update({ detached: false, open: true }); } });
    return () => { window.removeEventListener("message", onMsg); off(); bridge.current?.dispose(); bridge.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app, api]);
  useEffect(() => {
    if (!api) return;
    if (prefs.detached) { void api.open({ session: session.current, alwaysOnTop: prefs.onTop }).then((r) => { if (!r.ok) update({ detached: false }); }); }
    else { bridge.current?.dispose(); bridge.current = null; void api.close(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefs.detached, api]);
}

export function FloatingMiniConsole() {
  const [prefs, update] = useConsolePrefs();
  useDetachedWindow(prefs, update);
  const ref = useRef<HTMLDivElement>(null);
  const [, bump] = useState(0);
  useEffect(() => { const h = () => bump((n) => n + 1); window.addEventListener("resize", h); return () => window.removeEventListener("resize", h); }, []);
  if (!prefs.open || prefs.detached) return null;
  const vw = typeof window === "undefined" ? 1280 : window.innerWidth, vh = typeof window === "undefined" ? 800 : window.innerHeight;
  const w = Math.min(prefs.w, vw - 16);
  const x = Math.max(0, Math.min(vw - Math.min(w, 200), prefs.x ?? vw - w - 12));
  const y = Math.max(0, Math.min(vh - 48, prefs.y ?? 56));
  const onDown = (e: React.PointerEvent) => {
    const t = e.target as HTMLElement;
    if (t.closest("button, select, input, label, summary, details")) return;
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
