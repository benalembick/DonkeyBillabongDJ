// Electron main for the VDJ Chromium harness. Isolated userData, bounded lifetime, writes only to the paths it is given.
// Never opens the user's library or database; there is no access to the app's own code or settings.
const { app, BrowserWindow, ipcMain, powerMonitor } = require("electron");
const fs = require("fs"), os = require("os"), path = require("path");
const opts = JSON.parse(process.argv[2]);
app.setPath("userData", path.join(opts.tmp, "userData"));
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");
app.commandLine.appendSwitch("disable-renderer-backgrounding");
const results = [];
let expected = 1;
const samples = [];
let prevCpu = os.cpus().map((c) => ({ ...c.times }));
const sysCpu = () => { const cur = os.cpus().map((c) => ({ ...c.times })); let idle = 0, tot = 0; cur.forEach((c, i) => { const p = prevCpu[i]; const d = Object.keys(c).reduce((a, k) => a + (c[k] - p[k]), 0); tot += d; idle += c.idle - p.idle; }); prevCpu = cur; return tot ? +(100 * (1 - idle / tot)).toFixed(1) : null; };
const sampler = setInterval(() => {
  const m = app.getAppMetrics();
  const by = (t) => m.filter((x) => x.type === t).reduce((a, x) => a + (x.cpu?.percentCPUUsage ?? 0), 0);
  samples.push({ t: Date.now(), gpuCpu: +by("GPU").toFixed(1), rendererCpu: +by("Tab").toFixed(1), systemCpu: sysCpu(), mainMB: Math.round(m.reduce((a, x) => a + (x.memory?.workingSetSize ?? 0), 0) / 1024) });
}, 500);
const safe = (s) => /^[A-Za-z0-9._-]{1,80}$/.test(s);
ipcMain.handle("vdj:progress", (_e, r) => { if (opts.out) fs.appendFileSync(opts.out + ".progress.jsonl", JSON.stringify(r) + "\n"); });
ipcMain.handle("vdj:file", (_e, kind, name, b64) => { const dir = kind === "thumb" ? opts.thumbsDir : opts.shotsDir; if (!dir || !safe(name)) return false; fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, name), Buffer.from(b64, "base64")); return true; });
ipcMain.handle("vdj:result", (_e, r) => {
  results.push(r);
  if (--expected > 0) return;
  clearInterval(sampler);
  const host = { platform: process.platform, electron: process.versions.electron, chrome: process.versions.chrome, cpuModel: os.cpus()[0]?.model, onBattery: (() => { try { return powerMonitor.isOnBatteryPower(); } catch { return null; } })(), thermalState: (() => { try { return powerMonitor.getCurrentThermalState(); } catch { return "unavailable"; } })(), gpuUtilisation: null, note: "GPU utilisation and thermal metrics are not exposed by Electron on this platform; gpuCpu is the GPU process CPU share" };
  fs.writeFileSync(opts.out, JSON.stringify({ results, hostSamples: samples, host }, null, 1));
  setTimeout(() => app.exit(0), 200);
});
app.whenReady().then(() => {
  const wins = opts.windows && opts.windows.length ? opts.windows : [{ query: opts.query || `suite=${opts.suite}`, visible: true }];
  expected = wins.length;
  const info = [];
  for (const w of wins) {
    const win = new BrowserWindow({ width: w.width || 960, height: w.height || 600, show: w.visible !== false, webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, sandbox: true, backgroundThrottling: false } });
    win.loadFile(path.join(__dirname, "page.html"), { search: w.query });
    info.push(win);
  }
  setTimeout(() => info.forEach((w, i) => { try { samples.push({ t: Date.now(), window: i, visible: w.isVisible(), focused: w.isFocused() }); } catch { /* ignore */ } }), 3000);
  setTimeout(() => { fs.writeFileSync(opts.out + ".timeout", JSON.stringify({ results, samples: samples.length })); app.exit(2); }, opts.timeoutMs);
});
