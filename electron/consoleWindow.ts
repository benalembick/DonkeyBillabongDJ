/**
 * Detached Mini DJ Console window manager. Main-process code only creates, places and supervises the window; everything the console shows or
 * does flows over a MessageChannel between the operator (main) window's ConsoleBridge and the console window, so the operator window remains
 * the sole owner of the DJ engine, MIDI and playback state.
 *
 * Window: sandboxed, contextIsolation, no node, navigation/window.open denied. Bounds and always-on-top are remembered in userData and are
 * validated against the connected displays on open and whenever displays change (a window left on an unplugged monitor is moved to the primary one).
 */
import { BrowserWindow, MessageChannelMain, app, ipcMain, screen, type IpcMainInvokeEvent, type Rectangle } from "electron";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { MIN, placeBounds, visibleOn } from "../src/ui/minidj/windowPlacement";

interface Saved { bounds: Rectangle; alwaysOnTop: boolean }
const file = () => path.join(app.getPath("userData"), "console-window.json");

function load(): Saved | null { try { const s = JSON.parse(readFileSync(file(), "utf8")) as Saved; return s?.bounds ? { bounds: s.bounds, alwaysOnTop: s.alwaysOnTop === true } : null; } catch { return null; } }
function save(s: Saved): void { try { writeFileSync(file(), JSON.stringify(s)); } catch { /* optional */ } }
const sessionOk = (s: unknown): s is string => typeof s === "string" && /^[A-Za-z0-9._:-]{1,64}$/.test(s);

export function registerConsoleWindow(getMain: () => BrowserWindow | null, distDir: string): { closeAll(): void } {
  let win: BrowserWindow | null = null;
  let winSession = "";
  let closingByUs = false;
  let alwaysOnTop = false;
  let saveTimer: ReturnType<typeof setTimeout> | null = null;

  const areas = (): Rectangle[] => screen.getAllDisplays().map((d) => d.workArea);
  const sendMain = (e: unknown): void => { const m = getMain(); if (m && !m.isDestroyed()) m.webContents.send("dbdj:console:event", e); };
  const fromMain = (e: IpcMainInvokeEvent): boolean => { const m = getMain(); return !!m && !m.isDestroyed() && e.sender === m.webContents; };
  const fromConsole = (e: IpcMainInvokeEvent): boolean => !!win && !win.isDestroyed() && e.sender === win.webContents;
  const persist = (): void => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { saveTimer = null; if (win && !win.isDestroyed() && !win.isMinimized()) save({ bounds: win.getBounds(), alwaysOnTop }); }, 400);
  };
  const applyOnTop = (on: boolean): void => { alwaysOnTop = on; if (win && !win.isDestroyed()) win.setAlwaysOnTop(on, on ? "floating" : "normal"); persist(); };

  function destroy(reason: "operator" | "user" | "dock" | "renderer-gone" | "shutdown"): void {
    const w = win; const s = winSession; win = null; winSession = "";
    if (!w) return;
    if (!w.isDestroyed()) { try { save({ bounds: w.getBounds(), alwaysOnTop }); } catch { /* ignore */ } closingByUs = true; try { w.destroy(); } catch { /* gone */ } closingByUs = false; }
    if (s) sendMain({ type: "closed", session: s, reason });
  }

  async function open(req: { session: string; alwaysOnTop: boolean }): Promise<{ ok: true } | { ok: false; error: string }> {
    const main = getMain(); if (!main || main.isDestroyed()) return { ok: false, error: "no operator window" };
    if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.focus(); return { ok: true }; }
    const saved = load();
    alwaysOnTop = req.alwaysOnTop || saved?.alwaysOnTop === true;
    const primary = screen.getDisplayMatching(main.getBounds()).workArea;
    const b = placeBounds(saved?.bounds ?? null, areas(), primary);
    const w = new BrowserWindow({
      ...b, minWidth: MIN.width, minHeight: MIN.height, show: false, backgroundColor: "#0e141d", title: "Donkey Billabong DJ – Mini DJ Console", autoHideMenuBar: true, alwaysOnTop,
      webPreferences: { preload: path.join(__dirname, "console-preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false, webSecurity: true, devTools: !!process.env.DBDJ_DEVTOOLS },
    });
    win = w; winSession = req.session;
    w.setMenuBarVisibility(false);
    if (alwaysOnTop) w.setAlwaysOnTop(true, "floating");
    w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    w.webContents.on("will-navigate", (e) => e.preventDefault());
    w.on("closed", () => { if (win === w && !closingByUs) { const s = winSession; win = null; winSession = ""; sendMain({ type: "closed", session: s, reason: "user" }); } });
    w.on("move", persist); w.on("resize", persist);
    w.webContents.on("render-process-gone", (_e, d) => { if (win === w && d.reason !== "clean-exit") destroy("renderer-gone"); });
    const dev = process.env.DBDJ_DEV_SERVER;
    try { if (dev) await w.loadURL(`${dev}/console.html`); else await w.loadFile(path.join(distDir, "console.html")); }
    catch (err) { destroy("operator"); return { ok: false, error: `could not load the console page (${err instanceof Error ? err.message : String(err)})` }; }
    if (win !== w || w.isDestroyed()) return { ok: false, error: "closed while starting" };
    w.show();
    const ch = new MessageChannelMain();
    w.webContents.postMessage("dbdj-console-port", { session: req.session }, [ch.port2]);
    main.webContents.postMessage("dbdj-console-port", { session: req.session }, [ch.port1]);
    sendMain({ type: "ready", session: req.session });
    return { ok: true };
  }

  // A window left on an unplugged / resized monitor is brought back to the primary display.
  let deb: ReturnType<typeof setTimeout> | null = null;
  const onDisplays = (): void => {
    if (deb) clearTimeout(deb);
    deb = setTimeout(() => {
      deb = null;
      if (!win || win.isDestroyed()) return;
      if (!visibleOn(win.getBounds(), areas())) { win.setBounds(placeBounds(null, areas(), screen.getPrimaryDisplay().workArea)); persist(); sendMain({ type: "moved", reason: "display-lost" }); }
    }, 300);
  };
  screen.on("display-removed", onDisplays); screen.on("display-metrics-changed", onDisplays);

  ipcMain.handle("dbdj:console:open", async (e, req: unknown) => {
    if (!fromMain(e)) return { ok: false, error: "not permitted" };
    const r = req as { session?: unknown; alwaysOnTop?: unknown };
    if (!sessionOk(r?.session)) return { ok: false, error: "invalid request" };
    return open({ session: r.session as string, alwaysOnTop: r.alwaysOnTop === true });
  });
  ipcMain.handle("dbdj:console:close", (e) => { if (fromMain(e)) destroy("operator"); });
  ipcMain.handle("dbdj:console:setOnTop", (e, on: unknown) => { if ((fromMain(e) || fromConsole(e)) && typeof on === "boolean") applyOnTop(on); });
  ipcMain.handle("dbdj:console:dock", (e) => { if (fromConsole(e)) destroy("dock"); });
  ipcMain.handle("dbdj:console:state", (e) => (fromMain(e) ? { open: !!win && !win.isDestroyed(), bounds: win && !win.isDestroyed() ? win.getBounds() : null, alwaysOnTop: !!win && !win.isDestroyed() && win.isAlwaysOnTop(), visible: !!win && win.isVisible() } : null));
  app.on("before-quit", () => destroy("shutdown"));
  return { closeAll: () => destroy("shutdown") };
}
