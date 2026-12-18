/**
 * Wires the Remote Access server into Electron: settings + trusted devices persisted under userData, the IPC
 * channels the renderer's RemoteHost uses, and OS power / network events. The renderer never receives a
 * generic bridge: each channel below is one fixed message shape.
 */
import { app, BrowserWindow, ipcMain, powerMonitor, shell, type WebContents } from "electron";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { readArtwork } from "../library/artwork";
import { RemoteServer, type FromRenderer, type RemoteSettings, type RendererMsg } from "./RemoteServer";
import { PROFILES, CAPABILITIES, type Capability } from "../../src/remote/protocol";
import { isAudioPerm } from "../../src/remote/audio";

let server: RemoteServer | null = null;
let netTimer: ReturnType<typeof setInterval> | null = null;

const dataDir = () => path.join(app.getPath("userData"), "remote");
const file = (n: string) => path.join(dataDir(), n);

function readJson(n: string): unknown {
  try { return JSON.parse(readFileSync(file(n), "utf8")); } catch { return null; }
}
function writeJson(n: string, v: unknown): void {
  try { mkdirSync(dataDir(), { recursive: true }); writeFileSync(file(n), JSON.stringify(v, null, 2), { mode: 0o600 }); } catch { /* persistence is best-effort */ }
}

function renderer(): WebContents | null {
  const w = BrowserWindow.getAllWindows().find((x) => !x.isDestroyed());
  return w && !w.webContents.isDestroyed() ? w.webContents : null;
}

export function getRemoteServer(): RemoteServer | null { return server; }

export function registerRemoteIpc(): void {
  if (server) return;
  const smoke = !!process.env.DBDJ_SMOKE_TEST;
  server = new RemoteServer({
    toRenderer: (m: RendererMsg) => { try { renderer()?.send("dbdj:remote:to-renderer", m); } catch { /* window closing */ } },
    networkInterfaces: () => os.networkInterfaces(),
    webRoot: path.join(__dirname, "..", "dist", "remote"),
    readArtwork,
    hostName: os.hostname().replace(/\.local$/i, "").slice(0, 40) || "DJ computer",
    platform: process.platform,
    appVersion: app.getVersion(),
    loadDevices: () => readJson("devices.json"),
    saveDevices: (r) => writeJson("devices.json", r),
  });
  const s = server;
  const saved = s.applySaved(readJson("settings.json"));
  const persist = () => { const st = s.getSettings(); writeJson("settings.json", st); };
  const push = () => { try { renderer()?.send("dbdj:remote:status", s.status()); } catch { /* ignore */ } };
  s.onStatus(push);

  ipcMain.handle("dbdj:remote:status", () => s.status());
  ipcMain.handle("dbdj:remote:meta", () => ({ profiles: PROFILES, capabilities: CAPABILITIES }));
  ipcMain.handle("dbdj:remote:enable", async (_e, on: unknown, patch: unknown) => {
    if (patch && typeof patch === "object") s.configure(patch as Partial<RemoteSettings>);
    if (on === true) { const st = await s.start(); persist(); return st; }
    await s.stop(); persist(); return s.status();
  });
  ipcMain.handle("dbdj:remote:configure", async (_e, patch: unknown) => {
    if (patch && typeof patch === "object") s.configure(patch as Partial<RemoteSettings>);
    persist();
    // Port / interface changes need a re-bind while running.
    if (s.isRunning() && patch && typeof patch === "object" && ("port" in patch || "iface" in patch)) await s.start();
    return s.status();
  });
  // "Open here": opens the server's own address in the default browser. No URL comes from the renderer.
  ipcMain.handle("dbdj:remote:openHere", async () => {
    const url = s.status().url;
    if (!url || !/^http:\/\/[\d.]+:\d+$/.test(url)) return false;
    await shell.openExternal(url);
    return true;
  });
  // Whole-app CPU (sum of Electron process CPU). It cannot isolate Opus encoding, so it is labelled "whole app".
  ipcMain.handle("dbdj:remote:metrics", () => {
    let cpu: number | null = null;
    try { cpu = Math.round(app.getAppMetrics().reduce((a, m) => a + (m.cpu?.percentCPUUsage ?? 0), 0) * 10) / 10; } catch { /* unavailable */ }
    return { appVersion: app.getVersion(), platform: process.platform, cpuPercent: cpu, waveform: s.waveformStats() };
  });
  ipcMain.handle("dbdj:remote:pairing:new",(_e, profile: unknown) => s.newPairing(typeof profile === "string" ? profile : undefined));
  ipcMain.handle("dbdj:remote:pairing:cancel", () => { s.cancelPairing(); return s.status(); });
  ipcMain.handle("dbdj:remote:approve", (_e, id: unknown, approve: unknown, profile: unknown) => { if (typeof id === "string") s.decide(id, approve === true, typeof profile === "string" ? profile : undefined); return s.status(); });
  ipcMain.handle("dbdj:remote:lock", (_e, locked: unknown) => { s.setLocked(locked === true); return s.status(); });
  ipcMain.handle("dbdj:remote:disconnect", (_e, deviceId: unknown) => { if (typeof deviceId === "string") s.disconnectDevice(deviceId); else s.disconnectAll(); return s.status(); });
  ipcMain.handle("dbdj:remote:revoke", (_e, deviceId: unknown) => { if (typeof deviceId === "string") s.revokeDevice(deviceId); else s.revokeAll(); return s.status(); });
  ipcMain.handle("dbdj:remote:device", (_e, id: unknown, patch: unknown) => {
    if (typeof id === "string" && patch && typeof patch === "object") {
      const p = patch as { name?: unknown; profile?: unknown; caps?: unknown; audio?: unknown };
      s.setDevice(id, {
        name: typeof p.name === "string" ? p.name : undefined,
        audio: isAudioPerm(p.audio) ? p.audio : undefined,
        profile: typeof p.profile === "string" ? p.profile : undefined,
        caps: Array.isArray(p.caps) ? (p.caps.filter((c) => (CAPABILITIES as readonly string[]).includes(String(c))) as Capability[]) : p.caps === null ? null : undefined,
      });
    }
    return s.status();
  });
  ipcMain.on("dbdj:remote:from-renderer", (e, m: FromRenderer) => {
    // Only the app's own window may publish state or answer commands.
    if (!m || typeof m !== "object" || e.sender !== renderer()) return;
    s.fromRenderer(m);
  });

  // Network changes: DHCP renewals, Wi-Fi switches, sleep/wake.
  netTimer = setInterval(() => { void s.refreshNetwork(); }, 5000);
  powerMonitor.on("resume", () => { setTimeout(() => void s.refreshNetwork(), 1500); });
  app.on("before-quit", () => { if (netTimer) clearInterval(netTimer); void s.stop(true); });

  if (saved.enabled && !smoke) void s.start();
}
