// PM1b operator-driven physical display validation. Nothing opens on the output display until the operator presses Start in the panel.
// The primary (operator) display is refused. A disconnected output is destroyed and never reopened or moved automatically.
// PM_DRYRUN=1 (harness self-check only) allows a small window on the primary display instead, labelled SIMULATED.
const { app, BrowserWindow, ipcMain, screen } = require("electron");
const fs = require("fs"), path = require("path");

module.exports = async function physical({ outDir }) {
  const DRY = process.env.PM_DRYRUN === "1";
  fs.mkdirSync(outDir, { recursive: true });
  const logFile = path.join(outDir, `physical-events-${Date.now()}.jsonl`);
  let panel = null, out = null, outId = null, closing = false;
  const state = { live: false, blackout: false, frozen: false, pattern: "identify", dryRun: DRY };
  const info = (d) => ({ id: d.id, label: d.label, bounds: d.bounds, nativePx: [Math.round(d.size.width * d.scaleFactor), Math.round(d.size.height * d.scaleFactor)], scale: d.scaleFactor, hz: d.displayFrequency, rotation: d.rotation, internal: d.internal, primary: d.id === screen.getPrimaryDisplay().id });
  const displays = () => screen.getAllDisplays().map(info);
  const log = (type, data = {}) => { const e = { t: new Date().toISOString(), type, ...data }; fs.appendFileSync(logFile, JSON.stringify(e) + "\n"); if (panel && !panel.isDestroyed()) panel.webContents.send("log", e); };
  const push = () => { if (panel && !panel.isDestroyed()) panel.webContents.send("state", { ...state, outId, displays: displays() }); if (out && !out.isDestroyed()) out.webContents.send("state", state); };
  const windowsNow = () => BrowserWindow.getAllWindows().map((w) => ({ role: w === panel ? "panel" : w === out ? "output" : "other", onDisplay: screen.getDisplayMatching(w.getBounds()).id, visible: w.isVisible() }));

  function destroyOut(reason) {
    const w = out; out = null; outId = null; state.live = false; state.frozen = false; state.blackout = false;
    if (w && !w.isDestroyed()) { closing = true; w.destroy(); closing = false; }
    log("output-closed", { reason, windows: windowsNow() }); push();
  }
  async function start(id) {
    const d = displays().find((x) => x.id === id);
    if (!d) return log("start-refused", { why: "display not connected", id });
    if (d.primary && !DRY) return log("start-refused", { why: "primary operator display", id });
    if (out) destroyOut("restart");
    const w = new BrowserWindow({ ...(DRY ? { x: 60, y: 60, width: 640, height: 360 } : d.bounds), frame: false, show: false, backgroundColor: "#000000", skipTaskbar: false,
      webPreferences: { nodeIntegration: true, contextIsolation: false, sandbox: false, backgroundThrottling: false } });
    out = w; outId = d.id; state.blackout = false; state.frozen = false;
    w.webContents.on("render-process-gone", (_e, det) => { if (out === w) destroyOut("renderer-gone: " + det.reason); });
    w.on("closed", () => { if (out === w && !closing) destroyOut("window closed"); });
    await w.loadFile(path.join(__dirname, "output.html"));
    if (out !== w) return;
    if (!DRY) w.setFullScreen(true);
    w.showInactive(); state.live = true;
    log("output-started", { display: d, simulated: DRY, windows: windowsNow() }); push();
  }

  const changed = (type) => (_e, d) => { log(type, { display: info(d) }); if (type === "display-removed" && d.id === outId) destroyOut("display disconnected"); push(); };
  screen.on("display-added", changed("display-added")); screen.on("display-removed", changed("display-removed")); screen.on("display-metrics-changed", changed("display-metrics-changed"));

  ipcMain.on("panel", (_e, m) => {
    if (m.cmd === "ready") push();
    else if (m.cmd === "start") void start(m.id);
    else if (m.cmd === "stop") destroyOut("operator stop");
    else if (m.cmd === "blackout") { state.blackout = true; log("blackout"); push(); }
    else if (m.cmd === "resume") { state.blackout = false; state.frozen = false; log("resume"); push(); }
    else if (m.cmd === "freeze") { state.frozen = true; log("freeze"); push(); }
    else if (m.cmd === "pattern") { state.pattern = m.name; log("pattern", { name: m.name }); push(); }
    else if (m.cmd === "nudge" && out) out.webContents.send("nudge", m);
    else if (m.cmd === "close-window" && out) { log("close-window requested"); out.close(); }
    else if (m.cmd === "crash" && out) { log("crash requested"); out.webContents.forcefullyCrashRenderer(); }
    else if (m.cmd === "result") { fs.writeFileSync(path.join(outDir, "physical-acceptance.json"), JSON.stringify({ updated: new Date().toISOString(), displays: displays(), results: m.results }, null, 1)); log("result", { id: m.id, verdict: m.results[m.id]?.verdict }); }
    else if (m.cmd === "quit") { destroyOut("quit"); app.quit(); }
  });
  ipcMain.on("output-report", (_e, r) => { log("output-report", r); });

  const p = screen.getPrimaryDisplay().workArea;
  panel = new BrowserWindow({ x: p.x + 40, y: p.y + 40, width: 900, height: Math.min(1000, p.height - 80), title: "PM1b physical display validation", webPreferences: { nodeIntegration: true, contextIsolation: false, sandbox: false } });
  panel.setMenuBarVisibility(false);
  log("session-start", { displays: displays(), gpu: (await app.getGPUInfo("basic")).gpuDevice, dryRun: DRY });
  panel.on("closed", () => { destroyOut("panel closed"); app.quit(); });
  await panel.loadFile(path.join(__dirname, "panel.html"));

  if (DRY) { // self-check: start, patterns, warp, freeze, blackout, crash, restart, simulated unplug, primary refusal
    const js = (x) => panel.webContents.executeJavaScript(x, true); const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    await wait(800); const id = displays()[0].id;
    await start(id); for (const n of ["grid", "bars", "timing", "surfaces", "identify"]) { await js(`send({cmd:'pattern',name:'${n}'})`); await wait(700); fs.writeFileSync(path.join(outDir, `dry-${n}.png`), (await out.webContents.capturePage()).toPNG()); }
    await js(`send({cmd:'nudge',corner:0,dx:20,dy:10})`); await js(`send({cmd:'freeze'})`); await wait(500); await js(`send({cmd:'blackout'})`); await wait(500);
    fs.writeFileSync(path.join(outDir, "dry-blackout.png"), (await out.webContents.capturePage()).toPNG()); await js(`send({cmd:'resume'})`); await wait(500);
    await js(`send({cmd:'crash'})`); await wait(1500); await start(id); await wait(500);
    screen.emit("display-removed", {}, screen.getAllDisplays()[0]); await wait(800);
    process.env.PM_DRYRUN = "0"; fs.writeFileSync(path.join(outDir, "dry-panel.png"), (await panel.webContents.capturePage()).toPNG());
    app.quit(); app.exit(0);
  }
  await new Promise(() => {});
};
