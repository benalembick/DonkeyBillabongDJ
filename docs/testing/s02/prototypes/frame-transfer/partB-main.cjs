// Part B: cross-process ImageBitmap transfer over MessageChannelMain with bounded (1 in flight) latest-frame-only delivery.
const { app, BrowserWindow, MessageChannelMain, ipcMain } = require("electron");
const fs = require("fs"), path = require("path");
const out = process.argv[2] || path.join(__dirname, "partB-result.json");
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");
const results = [];
const mk = (f, show) => { const w = new BrowserWindow({ show, width: 420, height: 260, webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, backgroundThrottling: true } }); w.loadFile(path.join(__dirname, f)); return w; };
function connect(prod, cons) { const { port1, port2 } = new MessageChannelMain(); prod.webContents.postMessage("port", null, [port1]); cons.webContents.postMessage("port", null, [port2]); }
app.whenReady().then(async () => {
  const prod = mk("producer.html", false), cons = mk("consumer.html", true);
  await Promise.all([new Promise((r) => prod.webContents.once("did-finish-load", r)), new Promise((r) => cons.webContents.once("did-finish-load", r))]);
  ipcMain.on("result", (e, r) => results.push(r));
  const finished = new Promise((r) => ipcMain.once("all-done", r));
  connect(prod, cons);
  const matrix = [];
  for (const [w, h] of [[160, 90], [320, 180], [480, 270]]) for (const fps of [2, 5, 10, 15]) matrix.push({ w, h, fps, ms: 6000 });
  prod.webContents.send("run", matrix);
  await finished;
  // lifecycle checks: hidden consumer suspension, consumer close, reconnect
  const life = {};
  prod.webContents.send("life-start", { w: 320, h: 180, fps: 15 }); await new Promise((r) => setTimeout(r, 2500));
  cons.hide(); await new Promise((r) => setTimeout(r, 2500)); life.afterHide = await ask(prod, "life-stats");
  cons.show(); await new Promise((r) => setTimeout(r, 2500)); life.afterShow = await ask(prod, "life-stats");
  cons.close(); await new Promise((r) => setTimeout(r, 1500)); life.afterClose = await ask(prod, "life-stats");
  const cons2 = mk("consumer.html", true); await new Promise((r) => cons2.webContents.once("did-finish-load", r));
  const { port1, port2 } = new MessageChannelMain(); prod.webContents.postMessage("port", null, [port1]); cons2.webContents.postMessage("port", null, [port2]);
  await new Promise((r) => setTimeout(r, 2500)); life.afterReconnect = await ask(prod, "life-stats");
  fs.writeFileSync(out, JSON.stringify({ electron: process.versions.electron, chrome: process.versions.chrome, platform: process.platform, results, life }, null, 1));
  app.exit(0);
});
function ask(w, ch) { return new Promise((res) => { ipcMain.once(ch + "-reply", (e, v) => res(v)); w.webContents.send(ch); }); }
