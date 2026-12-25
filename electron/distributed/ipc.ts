/**
 * Electron glue for distributed mode: one fixed IPC channel per DistBridge method. The renderer never receives a
 * generic bridge, and every handler re-validates its arguments. Logic lives in Manager.ts (tested directly).
 */
import { app, BrowserWindow, ipcMain, powerMonitor, safeStorage, type WebContents } from "electron";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { isRole } from "../../src/distributed/contracts";
import { isOperatingMode } from "../../src/distributed/mode";
import type { HostRelayEvent } from "../../src/distributed/bridge";
import { DistributedManager } from "./Manager";
import { DistStore } from "./store";
import type { BonjourFactory, BonjourLike } from "./discoveryService";

let manager: DistributedManager | null = null;
export function getDistributedManager(): DistributedManager | null { return manager; }

function appWindow(): WebContents | null {
  const w = BrowserWindow.getAllWindows().find((x) => !x.isDestroyed());
  return w && !w.webContents.isDestroyed() ? w.webContents : null;
}

export function registerDistributedIpc(): void {
  if (manager) return;
  const smoke = !!process.env.DBDJ_SMOKE_TEST;
  const store = new DistStore(path.join(app.getPath("userData"), "distributed"), safeStorage);
  // bonjour-service is created lazily (opening multicast sockets is deferred until a mode actually needs it).
  let b: BonjourLike | null = null;
  const lazy: BonjourFactory = (iface) => {
    if (b) return b;
    // Bundled into main.cjs by esbuild, so a synchronous require is fine here.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require("bonjour-service") as { Bonjour?: new (o?: unknown, cb?: (e: unknown) => void) => BonjourLike; default?: new (o?: unknown, cb?: (e: unknown) => void) => BonjourLike };
    const Ctor = (mod.Bonjour ?? mod.default)!;
    // Do NOT bind multicast-dns to one interface address: on macOS that fails with EADDRINUSE because the system mDNS responder owns port 5353,
    // and the unhandled socket error crashed the main process. Bind the default way (all interfaces, shared), and never let a discovery
    // problem throw: discovery is optional (manual address always works).
    void iface;
    const inst = new Ctor(undefined, () => undefined) as unknown as BonjourLike & { server?: { mdns?: { on(ev: string, cb: () => void): void } } };
    try { inst.server?.mdns?.on("error", () => undefined); inst.server?.mdns?.on("warning", () => undefined); } catch { /* best effort */ }
    return (b = inst);
  };
  // Master log: one small file (rotated at 512 KB) so a connection that drops can be explained afterwards. It never contains tokens, PINs or DJ data.
  const logFile = path.join(app.getPath("userData"), "distributed", "master.log");
  const masterLog = (msg: string): void => {
    try {
      fs.mkdirSync(path.dirname(logFile), { recursive: true });
      try { if (fs.statSync(logFile).size > 512 * 1024) fs.renameSync(logFile, `${logFile}.old`); } catch { /* none yet */ }
      fs.appendFileSync(logFile, `${new Date().toISOString()} ${msg}\n`);
    } catch { /* logging must never break the app */ }
  };
  masterLog(`--- start v${app.getVersion()} ${process.platform} ${process.arch} electron ${process.versions.electron} ---`);
  // Monitor only (does not change crash behaviour): record what killed or upset the main process.
  process.on("uncaughtExceptionMonitor", (e) => masterLog(`uncaught exception: ${String((e as Error)?.stack ?? e)}`));
  process.on("unhandledRejection", (e) => masterLog(`unhandled rejection: ${String((e as Error)?.stack ?? e)}`));
  const m = new DistributedManager({
    store, interfaces: () => os.networkInterfaces(),
    app: { version: app.getVersion(), platform: process.platform, hostName: os.hostname().replace(/\.local$/i, "").slice(0, 40) || "DJ computer" },
    toRenderer: (e: HostRelayEvent) => { try { appWindow()?.send("dbdj:dist:relay", e); } catch { /* window closing */ } },
    svcUpdate: (subId, u) => { try { appWindow()?.send("dbdj:dist:svcUpdate", subId, u); } catch { /* window closing */ } },
    bonjour: smoke && !process.env.DBDJ_DIST_MDNS ? null : lazy,
    importsDir: path.join(app.getPath("userData"), "Remote Imports"),
    log: masterLog,
  });
  manager = m;
  m.onStatus((s) => { try { appWindow()?.send("dbdj:dist:status", s); } catch { /* window closing */ } });

  const fromApp = (e: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent) => e.sender === appWindow();
  const guard = <T>(e: Electron.IpcMainInvokeEvent, f: () => T): T => { if (!fromApp(e)) throw new Error("Not permitted"); return f(); };
  ipcMain.handle("dbdj:dist:status", (e) => guard(e, () => m.status()));
  ipcMain.handle("dbdj:dist:setMode", (e, mode: unknown) => guard(e, () => (isOperatingMode(mode) ? m.setMode(mode) : m.status())));
  ipcMain.handle("dbdj:dist:configure", (e, patch: unknown) => guard(e, () => (patch && typeof patch === "object" ? m.configure(patch as never) : m.status())));
  ipcMain.handle("dbdj:dist:openPairing", (e, role: unknown) => guard(e, () => m.openPairing(isRole(role) ? role : "operator")));
  ipcMain.handle("dbdj:dist:closePairing", (e) => guard(e, () => m.closePairing()));
  ipcMain.handle("dbdj:dist:decide", (e, id: unknown, approve: unknown, role: unknown) => guard(e, () => (typeof id === "string" ? m.decide(id, approve === true, isRole(role) ? role : undefined) : m.status())));
  ipcMain.handle("dbdj:dist:revokeDevice", (e, id: unknown) => guard(e, () => (typeof id === "string" ? m.revokeDevice(id) : m.status())));
  ipcMain.handle("dbdj:dist:revokeAll", (e) => guard(e, () => m.revokeAll()));
  ipcMain.handle("dbdj:dist:setDeviceRole", (e, id: unknown, role: unknown) => guard(e, () => (typeof id === "string" && isRole(role) ? m.setDeviceRole(id, role) : m.status())));
  ipcMain.handle("dbdj:dist:disconnectDevice", (e, id: unknown) => guard(e, () => (typeof id === "string" ? m.disconnectDevice(id) : m.status())));
  ipcMain.handle("dbdj:dist:rescan", (e) => guard(e, () => m.rescan()));
  ipcMain.handle("dbdj:dist:probe", (e, a: unknown) => guard(e, () => m.probe(String(a ?? "").slice(0, 120))));
  ipcMain.handle("dbdj:dist:pairWith", (e, a: unknown, pin: unknown, name: unknown) => guard(e, () => m.pairWith(String(a ?? "").slice(0, 120), String(pin ?? "").slice(0, 12), String(name ?? "").slice(0, 40))));
  ipcMain.handle("dbdj:dist:cancelPairing", (e) => guard(e, () => m.cancelPairing()));
  ipcMain.handle("dbdj:dist:connectTrusted", (e, id: unknown) => guard(e, () => (typeof id === "string" ? m.connectTrusted(id) : m.status())));
  ipcMain.handle("dbdj:dist:disconnectRemote", (e) => guard(e, () => m.disconnectRemote()));
  ipcMain.handle("dbdj:dist:forgetHost", (e, id: unknown) => guard(e, () => (typeof id === "string" ? m.forgetHost(id) : m.status())));
  // Desktop Remote: operations and topics of the master this computer is paired with. Main holds the TLS session; the master validates everything again.
  ipcMain.handle("dbdj:dist:svcCall", (e, kind: unknown, op: unknown, input: unknown, opts: unknown) => guard(e, () => m.svc.call(kind, op, input, (opts && typeof opts === "object" ? opts : {}) as never)));
  ipcMain.on("dbdj:dist:svcSub", (e, subId: unknown, topic: unknown) => { if (fromApp(e)) m.svc.sub(subId, topic); });
  ipcMain.on("dbdj:dist:svcUnsub", (e, subId: unknown) => { if (fromApp(e)) m.svc.unsub(subId); });
  // Master: staging of Desktop Remote uploads. Only the app's own window calls these; the stage validates names, sizes, content and ownership.
  const stage = (f: () => unknown) => { try { return Promise.resolve(f()).catch((err: unknown) => { throw new Error(`${(err as { code?: string })?.code ?? "invalid"}: ${(err as Error)?.message ?? "failed"}`); }); } catch (err) { return Promise.reject(new Error(`${(err as { code?: string })?.code ?? "invalid"}: ${(err as Error)?.message ?? "failed"}`)); } };
  const ownerOk = (o: unknown): o is string => typeof o === "string" && o.length > 0 && o.length <= 64;
  ipcMain.handle("dbdj:dist:importConfig", (e) => guard(e, () => m.imports.config()));
  ipcMain.handle("dbdj:dist:importBegin", (e, owner: unknown, name: unknown, size: unknown, dest: unknown) => guard(e, () => stage(() => (ownerOk(owner) && typeof name === "string" && typeof size === "number" ? m.imports.begin(owner, name.slice(0, 260), size, typeof dest === "string" ? dest.slice(0, 32) : undefined) : (() => { throw new Error("invalid"); })()))));
  ipcMain.handle("dbdj:dist:importChunk", (e, owner: unknown, upload: unknown, index: unknown, bytes: unknown) => guard(e, () => stage(() => (ownerOk(owner) && typeof upload === "string" && typeof index === "number" && bytes instanceof Uint8Array ? m.imports.chunk(owner, upload, index, bytes) : (() => { throw new Error("invalid"); })()))));
  ipcMain.handle("dbdj:dist:importCommit", (e, owner: unknown, upload: unknown, sha: unknown) => guard(e, () => stage(() => (ownerOk(owner) && typeof upload === "string" && typeof sha === "string" ? m.imports.commit(owner, upload, sha) : (() => { throw new Error("invalid"); })()))));
  ipcMain.handle("dbdj:dist:importCancel", (e, owner: unknown, upload: unknown) => guard(e, () => stage(() => { if (ownerOk(owner) && typeof upload === "string") m.imports.cancel(owner, upload); })));
  // A reload of the window starts a new renderer that knows nothing of the old one's subscriptions or uploads: drop them in main, or the new
  // page's ids would collide with stale ones (and its first snapshot would never arrive). Sessions to the master are unaffected.
  app.on("web-contents-created", (_e, wc) => { wc.on("did-start-loading", () => { if (wc === appWindow()) { m.svc.clear(); m.imports.cancelAll(); } }); });
  // Master relay: only the app's own window may answer for a connection.
  ipcMain.on("dbdj:dist:relayReady", (e) => { if (fromApp(e)) m.relayReady(); });
  ipcMain.on("dbdj:dist:relayOut", (e, connId: unknown, text: unknown) => { if (fromApp(e) && typeof connId === "string" && typeof text === "string") m.relayOut(connId, text); });
  ipcMain.on("dbdj:dist:relayClosed", (e, connId: unknown) => { if (fromApp(e) && typeof connId === "string") m.relayClosed(connId); });

  // Sleep/wake and network changes: the Remote's session retries on its own; the Master simply keeps listening.
  powerMonitor.on("resume", () => { setTimeout(() => m.rescan(), 2000); });
  app.on("before-quit", () => { void m.shutdown(); });
  if (!smoke) void m.init();
}
