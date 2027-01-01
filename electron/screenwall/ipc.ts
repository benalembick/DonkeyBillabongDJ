/** Wires the Screen Wall server into Electron: saved screens under userData and one fixed IPC channel per action. */
import { app, ipcMain, shell, type BrowserWindow } from "electron";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { ScreenWallServer, type SimKind } from "./server";

export function registerScreenWallIpc(getMain: () => BrowserWindow | null): void {
  const dir = () => path.join(app.getPath("userData"), "screenwall");
  const file = () => path.join(dir(), "wall.json");
  const server = new ScreenWallServer({
    networkInterfaces: () => os.networkInterfaces(),
    webRoot: path.join(__dirname, "..", "dist", "screenwall"),
    load: () => { try { return JSON.parse(readFileSync(file(), "utf8")); } catch { return null; } },
    save: (data) => { try { mkdirSync(dir(), { recursive: true }); writeFileSync(file(), JSON.stringify(data, null, 2), { mode: 0o600 }); } catch { /* best effort */ } },
  });
  server.onStatus(() => {
    const w = getMain();
    if (w && !w.isDestroyed() && !w.webContents.isDestroyed()) w.webContents.send("dbdj:screenwall:status", server.status());
  });
  // Only the app's own window may control the wall (never the audience or console windows).
  const handle = (name: string, fn: (...args: unknown[]) => unknown) =>
    ipcMain.handle(`dbdj:screenwall:${name}`, async (e, ...args: unknown[]) => {
      const w = getMain();
      if (!w || w.isDestroyed() || e.sender !== w.webContents) return null;
      await fn(...args);
      return server.status();
    });
  const id = (v: unknown, fn: (id: string) => void) => { if (typeof v === "string") fn(v); };
  handle("status", () => undefined);
  handle("start", () => server.start());
  handle("stop", () => server.stop());
  handle("configure", (patch) => (patch && typeof patch === "object" ? server.configure(patch as { port?: unknown; iface?: unknown }) : undefined));
  handle("lock", (on) => server.setLocked(on === true));
  handle("newCode", () => server.newCode());
  handle("disconnect", (d) => id(d, (x) => server.disconnect(x)));
  handle("remove", (d) => id(d, (x) => server.remove(x)));
  handle("rename", (d, name) => id(d, (x) => server.rename(x, name)));
  handle("identify", (d) => server.identify(typeof d === "string" ? d : undefined));
  handle("simulate", (kind) => server.simulate(kind as SimKind));
  handle("clearSimulated", () => server.clearSimulated());
  // Opens this session's own join address in the default browser. No URL comes from the renderer.
  handle("openHere", async () => {
    const url = server.status().joinUrl;
    if (url && /^http:\/\/[\d.]+:\d+\/#k=[A-Za-z0-9_-]+$/.test(url)) await shell.openExternal(url);
  });
  const net = setInterval(() => void server.refreshNetwork(), 5000);
  app.on("before-quit", () => { clearInterval(net); void server.stop(); });
}
