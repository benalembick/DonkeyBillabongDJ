/**
 * Audience output window manager (S01). The ONLY main-process code for the audience display; everything about what is drawn lives in the
 * renderer (src/vdj/output). This module does four things:
 *   1. reports the connected displays and changes to them;
 *   2. creates / destroys one sandboxed, frameless audience window on the display the operator chose (never on its own initiative);
 *   3. connects the operator renderer and the audience renderer with a MessageChannel, then steps out of the way (no per-frame relay here);
 *   4. tells the operator renderer when the window closed, its renderer died, or its display went away.
 *
 * Security: dedicated in-memory session partition with every permission denied, sandbox + contextIsolation, no node, navigation and
 * window.open denied, no devtools, only the narrowly scoped IPC channels below, each checked against the operator window's WebContents.
 * Test hook: DBDJ_AUDIENCE_SIM=1 adds a simulated-display channel used by the production verification (display hot-plug can't be done in software).
 */
import { BrowserWindow, MessageChannelMain, ipcMain, screen, session, app, type Display, type IpcMainInvokeEvent } from "electron";
import path from "node:path";

type Mode = "fullscreen" | "windowed";
interface RawDisplay { id: number; label: string; bounds: { x: number; y: number; width: number; height: number }; scaleFactor: number; rotation: number; internal: boolean; displayFrequency: number }
interface Listing { displays: RawDisplay[]; primaryId: number | null }

const SIM = process.env.DBDJ_AUDIENCE_SIM === "1";
const toRaw = (d: Display): RawDisplay => ({ id: d.id, label: d.label ?? "", bounds: { ...d.bounds }, scaleFactor: d.scaleFactor, rotation: d.rotation, internal: d.internal, displayFrequency: d.displayFrequency });
const sessionOk = (s: unknown): s is string => typeof s === "string" && /^[A-Za-z0-9._:-]{1,64}$/.test(s);

import { attachMediaProtocol } from "./media/mediaStore";
export function registerAudienceOutput(getMain: () => BrowserWindow | null, distDir: string): { closeAll(): void } {
  let win: BrowserWindow | null = null;
  let winDisplayId: number | null = null;
  let winSession = "";
  let closingByUs = false;
  let ident: BrowserWindow[] = [];
  // Simulated displays (SIM only): extra entries and ids hidden from the real list.
  const simAdded: RawDisplay[] = [];
  const simHidden = new Set<number>();

  const listing = (): Listing => {
    const real = screen.getAllDisplays().map(toRaw).filter((d) => !simHidden.has(d.id));
    const displays = SIM ? [...real, ...simAdded] : screen.getAllDisplays().map(toRaw);
    const pid = screen.getPrimaryDisplay().id;
    return { displays, primaryId: displays.some((d) => d.id === pid) ? pid : null };
  };
  const find = (id: number): RawDisplay | undefined => listing().displays.find((d) => d.id === id);
  const sendMain = (channel: string, payload: unknown): void => { const m = getMain(); if (m && !m.isDestroyed()) m.webContents.send(channel, payload); };
  const event = (e: unknown): void => sendMain("dbdj:audience:event", e);

  const fromMain = (e: IpcMainInvokeEvent): boolean => { const m = getMain(); return !!m && !m.isDestroyed() && e.sender === m.webContents; };

  function destroyWindow(reason: "operator" | "user" | "display-lost" | "renderer-gone" | "shutdown"): void {
    const w = win; const s = winSession;
    win = null; winDisplayId = null; winSession = "";
    if (!w) return;
    closingByUs = true;
    try { if (!w.isDestroyed()) { w.setFullScreen(false); w.hide(); w.destroy(); } } catch { /* already gone */ }
    closingByUs = false;
    if (s) event({ type: "closed", session: s, reason });
  }

  let sessionPartition: Electron.Session | null = null;
  const audienceSession = (): Electron.Session => {
    if (!sessionPartition) {
      sessionPartition = session.fromPartition("dbdj-audience"); // in-memory (no "persist:" prefix): nothing is stored
      sessionPartition.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
      sessionPartition.setPermissionCheckHandler(() => false);
      sessionPartition.setDevicePermissionHandler(() => false);
      attachMediaProtocol(sessionPartition); // read-only, id-only media (VML): the audience window can show the operator's images and videos
    }
    return sessionPartition;
  };

  function applyMode(w: BrowserWindow, mode: Mode, d: RawDisplay): void {
    const b = d.bounds;
    if (mode === "fullscreen") {
      w.setBounds({ x: b.x, y: b.y, width: b.width, height: b.height });
      if (process.platform === "darwin") w.setSimpleFullScreen(true); else w.setFullScreen(true);
    } else {
      if (process.platform === "darwin") w.setSimpleFullScreen(false);
      w.setFullScreen(false);
      const width = Math.min(960, b.width - 80), height = Math.min(540, b.height - 80);
      w.setBounds({ x: b.x + Math.round((b.width - width) / 2), y: b.y + Math.round((b.height - height) / 2), width, height });
    }
  }

  async function open(req: { displayId: number; mode: Mode; session: string }): Promise<{ ok: true } | { ok: false; error: string }> {
    const main = getMain();
    if (!main || main.isDestroyed()) return { ok: false, error: "no operator window" };
    const d = find(req.displayId);
    if (!d) return { ok: false, error: "that display is not connected" };
    if (win) destroyWindow("operator");
    const w = new BrowserWindow({
      x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height, show: false, frame: req.mode === "windowed", backgroundColor: "#000000",
      title: "Donkey Billabong DJ – audience output", autoHideMenuBar: true, skipTaskbar: false, fullscreenable: true, resizable: true, thickFrame: true,
      webPreferences: { preload: path.join(__dirname, "audience-preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false, webSecurity: true, devTools: !!process.env.DBDJ_DEV_SERVER, spellcheck: false, session: audienceSession() },
    });
    win = w; winDisplayId = d.id; winSession = req.session;
    w.setMenuBarVisibility(false);
    w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    w.webContents.on("will-navigate", (e) => e.preventDefault());
    w.on("closed", () => { if (win === w && !closingByUs) { const s = winSession; win = null; winDisplayId = null; winSession = ""; event({ type: "closed", session: s, reason: "user" }); } });
    w.webContents.on("render-process-gone", (_e, details) => { if (win === w && details.reason !== "clean-exit") destroyWindow("renderer-gone"); });
    w.on("enter-full-screen", () => event({ type: "mode", session: req.session, mode: "fullscreen" }));
    w.on("leave-full-screen", () => { if (win === w) event({ type: "mode", session: req.session, mode: "windowed" }); });
    const dev = process.env.DBDJ_DEV_SERVER;
    try { if (dev) await w.loadURL(`${dev}/audience.html`); else await w.loadFile(path.join(distDir, "audience.html")); }
    catch (err) { destroyWindow("operator"); return { ok: false, error: `could not load the audience page (${err instanceof Error ? err.message : String(err)})` }; }
    if (win !== w || w.isDestroyed()) return { ok: false, error: "closed while starting" };
    applyMode(w, req.mode, d);
    w.showInactive(); // never steals keyboard focus from the operator window
    const ch = new MessageChannelMain();
    w.webContents.postMessage("dbdj-audience-port", { session: req.session }, [ch.port2]);
    main.webContents.postMessage("dbdj-audience-port", { session: req.session }, [ch.port1]);
    event({ type: "ready", session: req.session });
    return { ok: true };
  }

  // ── display changes ──
  let debounce: ReturnType<typeof setTimeout> | null = null;
  const onDisplays = (): void => {
    if (debounce) clearTimeout(debounce);
    debounce = setTimeout(() => {
      debounce = null;
      const l = listing();
      // The audience display vanished: hide the window at once (the OS may already have moved it to the primary screen) and report it.
      if (win && winDisplayId !== null && !l.displays.some((x) => x.id === winDisplayId)) destroyWindow("display-lost");
      else if (win && winDisplayId !== null) { const d = l.displays.find((x) => x.id === winDisplayId); if (d && win.isFullScreen() && !SIM) win.setBounds(d.bounds); }
      event({ type: "displays", ...l });
    }, 250);
  };
  screen.on("display-added", onDisplays); screen.on("display-removed", () => { if (win && winDisplayId !== null && !screen.getAllDisplays().some((x) => x.id === winDisplayId) && !SIM) destroyWindow("display-lost"); onDisplays(); }); screen.on("display-metrics-changed", onDisplays);

  function identify(): void {
    for (const w of ident) { try { if (!w.isDestroyed()) w.destroy(); } catch { /* ignore */ } }
    ident = [];
    listing().displays.forEach((d, i) => {
      const w = new BrowserWindow({ x: d.bounds.x + 40, y: d.bounds.y + 40, width: 360, height: 260, frame: false, show: false, focusable: false, alwaysOnTop: true, skipTaskbar: true, backgroundColor: "#000000", webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, devTools: false } });
      const name = (d.label || "Display").replace(/[<>&"']/g, " ");
      const html = `<body style="margin:0;background:#000;color:#fff;font:700 120px system-ui;display:flex;flex-direction:column;align-items:center;justify-content:center;height:100vh"><div>${i + 1}</div><div style="font:600 20px system-ui;opacity:.8">${name} · ${Math.round(d.bounds.width * d.scaleFactor)}×${Math.round(d.bounds.height * d.scaleFactor)}</div></body>`;
      w.setIgnoreMouseEvents(true);
      void w.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html)).then(() => { if (!w.isDestroyed()) w.showInactive(); });
      ident.push(w);
      setTimeout(() => { try { if (!w.isDestroyed()) w.destroy(); } catch { /* ignore */ } }, 3000);
    });
  }

  ipcMain.handle("dbdj:audience:displays", (e) => (fromMain(e) ? listing() : { displays: [], primaryId: null }));
  ipcMain.handle("dbdj:audience:open", async (e, req: unknown) => {
    if (!fromMain(e)) return { ok: false, error: "not permitted" };
    const r = req as { displayId?: unknown; mode?: unknown; session?: unknown };
    if (!Number.isInteger(r?.displayId) || (r.mode !== "fullscreen" && r.mode !== "windowed") || !sessionOk(r.session)) return { ok: false, error: "invalid request" };
    return open({ displayId: r.displayId as number, mode: r.mode as Mode, session: r.session });
  });
  ipcMain.handle("dbdj:audience:close", (e) => { if (fromMain(e)) destroyWindow("operator"); });
  ipcMain.handle("dbdj:audience:setMode", (e, mode: unknown) => {
    if (!fromMain(e) || !win || winDisplayId === null || (mode !== "fullscreen" && mode !== "windowed")) return false;
    const d = find(winDisplayId); if (!d) return false;
    applyMode(win, mode, d); return true;
  });
  ipcMain.handle("dbdj:audience:identify", (e) => { if (fromMain(e)) identify(); });
  if (SIM) {
    // Verification only: add/remove a simulated display and emit the same events a real hot-plug would, via the same code path.
    ipcMain.handle("dbdj:audience:sim", (e, cmd: unknown) => {
      if (!fromMain(e)) return false;
      const c = cmd as { op?: string; id?: number; label?: string; x?: number; y?: number; width?: number; height?: number; scale?: number };
      if (c.op === "add" && Number.isInteger(c.id)) {
        simAdded.push({ id: c.id as number, label: String(c.label ?? "Simulated display"), bounds: { x: c.x ?? 0, y: c.y ?? 0, width: c.width ?? 1280, height: c.height ?? 720 }, scaleFactor: c.scale ?? 1, rotation: 0, internal: false, displayFrequency: 60 });
        onDisplays(); return true;
      }
      if (c.op === "remove" && Number.isInteger(c.id)) {
        const i = simAdded.findIndex((d) => d.id === c.id); if (i >= 0) simAdded.splice(i, 1); else simHidden.add(c.id as number);
        if (win && winDisplayId === c.id) destroyWindow("display-lost");
        onDisplays(); return true;
      }
      if (c.op === "metrics" && Number.isInteger(c.id)) { const d = simAdded.find((x) => x.id === c.id); if (d) { d.bounds.width = c.width ?? d.bounds.width; d.bounds.height = c.height ?? d.bounds.height; d.scaleFactor = c.scale ?? d.scaleFactor; } onDisplays(); return true; }
      if (c.op === "kill-renderer" && win) { try { win.webContents.forcefullyCrashRenderer(); } catch { /* ignore */ } return true; }
      if (c.op === "state") return { open: !!win, fullscreen: !!win?.isFullScreen(), bounds: win?.getBounds() ?? null, displayId: winDisplayId, focused: !!win?.isFocused(), visible: !!win?.isVisible(), cursor: null };
      return false;
    });
  }
  app.on("before-quit", () => destroyWindow("shutdown"));
  return { closeAll: () => { destroyWindow("shutdown"); for (const w of ident) { try { if (!w.isDestroyed()) w.destroy(); } catch { /* ignore */ } } } };
}
