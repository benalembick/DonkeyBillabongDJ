// PM1a feasibility harness. Standalone Electron app, throwaway profile, no app code, no library, no devices, no network.
//   electron docs/testing/pm/pm1a/harness <gpu|bench|transport|multi|recovery|load|soak> <outDir> <tmpDir> [seconds] [video.mp4]
// PM1b (physical display): <displays|physical|physbench|physsoak>; physbench, physsoak and load use PM_DISPLAY=<display id> and refuse the primary display.
const { app, BrowserWindow, MessageChannelMain, screen, sharedTexture } = require("electron");
const fs = require("fs"), path = require("path"), { spawn } = require("child_process"), { pathToFileURL } = require("url");
const [what, outDir, tmpDir, secsArg, videoPath] = process.argv.slice(2);
const SECS = Number(secsArg || 10);
app.setPath("userData", path.join(tmpDir, "pm1a-profile-" + what));
for (const s of ["disable-renderer-backgrounding", "disable-background-timer-throttling", "disable-backgrounding-occluded-windows"]) app.commandLine.appendSwitch(s);
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const video = videoPath ? pathToFileURL(videoPath).href : null;
const save = (name, data) => { fs.mkdirSync(outDir, { recursive: true }); fs.writeFileSync(path.join(outDir, name), JSON.stringify(data, null, 1)); console.log("saved " + name); };

function physicalTarget() {
  if (!process.env.PM_DISPLAY) return null;
  const d = screen.getAllDisplays().find((x) => String(x.id) === process.env.PM_DISPLAY);
  if (!d) throw new Error("display " + process.env.PM_DISPLAY + " is not connected");
  if (d.id === screen.getPrimaryDisplay().id) throw new Error("refusing the primary operator display");
  return d;
}
async function mk({ x = 0, y = 40, w = 960, h = 540, extra = {}, show = true, full = null } = {}) {
  if (full) ({ x, y, width: w, height: h } = full.bounds);
  const win = new BrowserWindow({ x, y, width: w, height: h, useContentSize: true, frame: false, show: false, backgroundColor: "#000000",
    webPreferences: { nodeIntegration: true, contextIsolation: false, sandbox: false, backgroundThrottling: false, ...extra } });
  win.webContents.setWindowOpenHandler(() => ({ action: "allow", overrideBrowserWindowOptions: { frame: false, backgroundColor: "#000000" } }));
  win.webContents.on("console-message", (e) => { if (e.level === "error") console.log("page:", e.message); });
  await win.loadFile(path.join(__dirname, "page.html"));
  if (full) win.setFullScreen(true);
  if (show) win.showInactive();
  return win;
}
const call = (win, expr) => win.webContents.executeJavaScript(expr, true);
const H = (win, fn, ...args) => call(win, `H.${fn}(...${JSON.stringify(args)})`);
function connect(a, b) { const { port1, port2 } = new MessageChannelMain(); a.webContents.postMessage("port", null, [port1]); b.webContents.postMessage("port", null, [port2]); }

// CPU seconds and memory of this app's processes, plus Windows GPU counters for the same pids.
function meter() {
  const cpu = () => app.getAppMetrics().reduce((s, p) => s + (p.cpu.cumulativeCPUUsage || 0), 0);
  const pids = app.getAppMetrics().map((p) => p.pid);
  const ps = spawn("powershell", ["-NoProfile", "-File", path.join(__dirname, "gpu.ps1"), "-Pids", pids.join(","), "-Seconds", String(Math.max(2, SECS - 2))]);
  let out = ""; ps.stdout.on("data", (d) => (out += d));
  const c0 = cpu(), t0 = Date.now();
  return async () => {
    const cpuPct = +(((cpu() - c0) / ((Date.now() - t0) / 1000)) * 100).toFixed(1);
    const m = app.getAppMetrics();
    const wsMB = Math.round(m.reduce((s, p) => s + p.memory.workingSetSize, 0) / 1024);
    if (ps.exitCode === null) await new Promise((r) => ps.once("close", r));
    let gpu = null; try { gpu = JSON.parse(out.trim()); } catch { gpu = { error: out.slice(0, 200) }; }
    return { cpuPctOfOneCore: cpuPct, workingSetMB: wsMB, processes: m.length, gpu };
  };
}
async function measure(wins, resetExpr = "H.reset()") {
  await sleep(2500); for (const w of wins) await call(w, resetExpr);
  const stop = meter(); await sleep(SECS * 1000);
  const reports = []; for (const w of wins) reports.push(await H(w, "report"));
  return { ...(await stop()), reports };
}
const fpsOf = (r) => (r.intervalMs ? +(1000 / r.intervalMs.mean).toFixed(1) : 0);
const slim = (r) => { const { presents, ...rest } = r; return rest; };

// How far apart two outputs are: at each present of B, which frame was A showing, and when did each first show a given frame.
function skew(a, b) {
  const first = new Map(a.map(([id, t]) => [id, t])); const d = [];
  for (const [id, t] of b) if (first.has(id)) d.push(t - first.get(id));
  const abs = d.map(Math.abs).sort((x, y) => x - y);
  return { matched: d.length, ofB: b.length, medianAbsMs: abs.length ? +abs[abs.length >> 1].toFixed(2) : null, p95AbsMs: abs.length ? +abs[Math.floor(abs.length * .95)].toFixed(2) : null, maxAbsMs: abs.length ? +abs[abs.length - 1].toFixed(2) : null };
}

const RUN = {
  async gpu() {
    const win = await mk();
    const web = await call(win, `(async()=>{const c=document.createElement('canvas').getContext('webgl2'); const i=c.getExtension('WEBGL_debug_renderer_info');
      let gpu=null; try{const a=await navigator.gpu?.requestAdapter(); if(a) gpu={vendor:a.info.vendor,arch:a.info.architecture,features:[...a.features].length,maxTex:a.limits.maxTextureDimension2D}}catch(e){gpu={error:String(e)}}
      return {webgl2:c.getParameter(i.UNMASKED_RENDERER_WEBGL), maxTex:c.getParameter(c.MAX_TEXTURE_SIZE), maxRenderbuffer:c.getParameter(c.MAX_RENDERBUFFER_SIZE), timerQuery:!!c.getExtension('EXT_disjoint_timer_query_webgl2'), webgpu:gpu, webcodecs:typeof VideoFrame!=='undefined', offscreenCanvas:typeof OffscreenCanvas!=='undefined'}})()`);
    save("gpu.json", { electron: process.versions.electron, chrome: process.versions.chrome, features: app.getGPUFeatureStatus(), info: await app.getGPUInfo("complete"), web, sharedTextureApi: !!sharedTexture,
      displays: screen.getAllDisplays().map((d) => ({ label: d.label, bounds: d.bounds, scale: d.scaleFactor, hz: d.displayFrequency, internal: d.internal, rotation: d.rotation })) });
  },
  async bench() {
    const sizes = { "720p": [1280, 720], "1080p": [1920, 1080], "4k": [3840, 2160] };
    const loads = { solid: { mode: 0 }, pattern: { mode: 1 }, video: { mode: 2, video }, shader: { mode: 3, iters: 48 }, mapped: { mode: 3, iters: 48, surfaces: 12 }, "mapped-video": { mode: 2, video, surfaces: 12 } };
    const rows = [];
    const plan = [];
    for (const res of ["720p", "1080p", "4k"]) for (const fps of [30, 60]) for (const outs of [1, 2]) {
      if (outs === 2 && res !== "1080p") continue;
      for (const load of Object.keys(loads)) {
        if ((load === "solid" || load === "pattern") && (res !== "1080p" || fps !== 60)) continue;
        plan.push({ res, fps, outs, load });
      }
    }
    for (const p of plan) {
      const [w, h] = sizes[p.res]; const wins = [];
      for (let i = 0; i < p.outs; i++) wins.push(await mk({ x: i * 960, y: 60 }));
      let setup; for (const win of wins) setup = await H(win, "setup", { ...loads[p.load], w, h, fps: p.fps });
      for (const win of wins) await H(win, "start");
      const m = await measure(wins);
      rows.push({ ...p, compileMs: setup.compileMs, fpsMeasured: m.reports.map(fpsOf), cpuPctOfOneCore: m.cpuPctOfOneCore, workingSetMB: m.workingSetMB, gpu: m.gpu, outputs: m.reports.map(slim) });
      console.log(JSON.stringify({ ...p, fps_: m.reports.map(fpsOf), p95: m.reports.map((r) => r.intervalMs?.p95), cpu: m.cpuPctOfOneCore, gpu: m.gpu?.util3dMean }));
      for (const win of wins) win.destroy(); save("bench.json", { seconds: SECS, note: "canvas backing store is the stated size; the window is 960x540 on a 1920x1200 panel, so final scan-out is simulated", rows }); await sleep(1000);
    }
  },
  async transport() {
    const base = { w: 1920, h: 1080, fps: 60, mode: 3, iters: 24, surfaces: 12 };
    const rows = [];
    const record = (name, m, extra = {}) => { const row = { name, cpuPctOfOneCore: m.cpuPctOfOneCore, workingSetMB: m.workingSetMB, gpu: m.gpu, producer: slim(m.reports[0]), consumer: m.reports[1] ? slim(m.reports[1]) : null, ...extra };
      rows.push(row); console.log(JSON.stringify({ name, prodFps: fpsOf(m.reports[0]), recv: m.reports[1]?.received, lat: (m.reports[1] ?? m.reports[0]).latencyMs?.p95, cpu: m.cpuPctOfOneCore, gpu: m.gpu?.util3dMean, ...extra })); save("transport.json", { seconds: SECS, source: base, rows }); };

    { const a = await mk(); await H(a, "setup", base); await H(a, "start"); record("baseline: render only, one window", await measure([a])); a.destroy(); await sleep(800); }
    for (const [name, mode] of [["A state messages, consumer re-renders (current audience method)", "state"], ["B2 ImageBitmap to second process", "bitmap"], ["D raw pixel readback to second process", "pixels"]]) {
      const a = await mk(), b = await mk({ x: 960 });
      await H(a, "setup", base); await H(b, "setup", { ...base, role: "consumer" });
      connect(a, b); await sleep(300); await H(a, "setMode", mode); await H(a, "start");
      const m = await measure([a, b]); record(name, m, { deliveredFps: +(m.reports[1].received / SECS).toFixed(1) });
      a.destroy(); b.destroy(); await sleep(800);
    }
    for (const n of [1, 2]) {
      const a = await mk(); await H(a, "setup", base); await H(a, "openPopouts", n, 1920, 1080); await H(a, "setMode", "popout"); await H(a, "start");
      await sleep(2500); await H(a, "popoutReset");
      const m = await measure([a]); const kids = await H(a, "popoutReport");
      record(`B1 one renderer, ${n} same-process output window(s), GPU canvas copy`, m, { copies: kids.map((k) => k.draw), skewSourceToOutput: kids.map((k) => skew(m.reports[0].presents, k.presents)), skewBetweenOutputs: n === 2 ? skew(kids[0].presents, kids[1].presents) : null });
      for (const w of BrowserWindow.getAllWindows()) w.destroy(); await sleep(800);
    }
    // C: offscreen renderer with a shared GPU texture handed to another process
    for (const consumers of [1, 2]) {
      try {
        const src = await mk({ show: false, w: 1920, h: 1080, extra: { offscreen: { useSharedTexture: true } } });
        const outs = []; for (let i = 0; i < consumers; i++) { const o = await mk({ x: i * 960 }); await H(o, "setup", { ...base, role: "consumer" }); outs.push(o); }
        let paints = 0, sent = 0, skipped = 0, errors = [], busy = false;
        src.webContents.on("paint", async (e) => {
          const tex = e.texture; if (!tex) return; paints++;
          if (busy) { skipped++; tex.release(); return; }
          busy = true;
          try {
            const imported = sharedTexture.importSharedTexture({ textureInfo: tex.textureInfo, allReferencesReleased: () => tex.release() });
            const t0 = performance.timeOrigin + performance.now();
            await Promise.all(outs.map((o) => sharedTexture.sendSharedTexture({ frame: o.webContents.mainFrame, importedSharedTexture: imported }, t0)));
            imported.release(); sent++;
          } catch (err) { if (errors.length < 3) errors.push(String(err)); tex.release(); }
          busy = false;
        });
        src.webContents.setFrameRate(60);
        await H(src, "setup", base); await H(src, "start");
        await sleep(2500); for (const o of outs) await H(o, "reset"); await H(src, "reset");
        paints = sent = skipped = 0;
        const stop = meter(); await sleep(SECS * 1000);
        const reports = [await H(src, "report")]; for (const o of outs) reports.push(await H(o, "report"));
        const m = { ...(await stop()), reports };
        record(`C shared GPU texture, offscreen source to ${consumers} process(es)`, m, { paints, sent, skipped, errors, deliveredFps: +(reports[1].received / SECS).toFixed(1),
          skewBetweenOutputs: consumers === 2 ? skew(reports[1].presents, reports[2].presents) : null });
      } catch (err) { rows.push({ name: `C shared texture (${consumers})`, failed: String(err?.stack ?? err) }); console.log("C failed", String(err)); save("transport.json", { seconds: SECS, source: base, rows }); }
      for (const w of BrowserWindow.getAllWindows()) w.destroy(); await sleep(800);
    }
  },
  async multi() {
    // Independent renderers each animating from their own clock, the thing a "copy of the audience window per projector" would do.
    const wins = [await mk(), await mk({ x: 960 })];
    for (const w of wins) await H(w, "setup", { w: 1920, h: 1080, fps: 60, mode: 1 });
    await H(wins[0], "start"); await sleep(137); await H(wins[1], "start");
    await sleep(2000); for (const w of wins) await H(w, "reset"); const t = Date.now(); await sleep(SECS * 1000);
    const [a, b] = [await H(wins[0], "report"), await H(wins[1], "report")];
    const offset = (x, y) => { const d = []; for (const [, ty] of y) { let best = null; for (const [, tx] of x) if (best === null || Math.abs(tx - ty) < Math.abs(best)) best = tx - ty; d.push(Math.abs(best)); } d.sort((p, q) => p - q); return { medianMs: +d[d.length >> 1].toFixed(2), p95Ms: +d[Math.floor(d.length * .95)].toFixed(2) }; };
    save("multi.json", { seconds: (Date.now() - t) / 1000, independentRenderers: { nearestPresentOffset: offset(a.presents, b.presents), frameCounters: [a.presents.at(-1)[0], b.presents.at(-1)[0]], fps: [fpsOf(a), fpsOf(b)] },
      note: "rAF callback timestamps, not physical scan-out; one physical display, so refresh synchronisation between displays cannot be tested" });
  },
  async recovery() {
    const R = {};
    const a = await mk(); await H(a, "setup", { w: 1920, h: 1080, fps: 60, mode: 3, iters: 24, surfaces: 12 }); await H(a, "openPopouts", 2, 1920, 1080); await H(a, "setMode", "popout"); await H(a, "start"); await sleep(2000);
    await H(a, "loseContext", 800); await sleep(3000); let r = await H(a, "report");
    R.contextLoss = { restored: r.restored, recoveryMsIncludingForced800: r.recoveryMs, stillLost: r.lost };
    await H(a, "reset"); await H(a, "closeOnePopout"); await sleep(2000); r = await H(a, "report"); R.closeOneOutputWindow = { sourceFps: fpsOf(r), error: r.error };
    let t0 = Date.now(); const gone = new Promise((res) => a.webContents.once("render-process-gone", (_e, d) => res(d.reason)));
    a.webContents.forcefullyCrashRenderer(); const reason = await gone; await sleep(500);
    R.rendererCrash = { reason, windowsLeft: BrowserWindow.getAllWindows().length, note: "same-process output windows are part of the renderer that crashed" };
    for (const w of BrowserWindow.getAllWindows()) w.destroy(); await sleep(500);
    t0 = Date.now(); const b = await mk(); await H(b, "setup", { w: 1920, h: 1080, fps: 60, mode: 3, iters: 48, surfaces: 12 }); await H(b, "openPopouts", 2, 1920, 1080); await H(b, "setMode", "popout"); await H(b, "start");
    await call(b, "new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))"); R.coldRestartToFirstFrameMs = Date.now() - t0;
    save("recovery.json", R);
  },
  async soak() {   // 10 consecutive windows of SECS seconds: dual 1080p60 mapped video from one renderer
    const a = await mk(); await H(a, "setup", { w: 1920, h: 1080, fps: 60, mode: 2, video, surfaces: 12 }); await H(a, "openPopouts", 2, 1920, 1080); await H(a, "setMode", "popout"); await H(a, "start"); await sleep(3000);
    const minutes = [];
    for (let i = 1; i <= 10; i++) { await H(a, "reset"); const stop = meter(); await sleep(SECS * 1000); const r = await H(a, "report"); const m = await stop();
      minutes.push({ i, fps: fpsOf(r), late: r.late, p99: r.intervalMs.p99, max: r.intervalMs.max, gpuMsP95: r.gpuMs?.p95, ...m }); console.log(JSON.stringify(minutes.at(-1))); save("soak.json", { secondsPerSample: SECS, minutes }); }
  },
  async displays() {
    save("displays.json", { gpu: (await app.getGPUInfo("basic")).gpuDevice, displays: screen.getAllDisplays().map((d) => ({ id: d.id, label: d.label, primary: d.id === screen.getPrimaryDisplay().id, bounds: d.bounds, scale: d.scaleFactor, hz: d.displayFrequency, rotation: d.rotation, internal: d.internal })) });
  },
  async physical() { await require("./physical.cjs")({ outDir }); },
  async physbench() {
    const d = physicalTarget(); if (!d) throw new Error("PM_DISPLAY required");
    const native = [Math.round(d.size.width * d.scaleFactor), Math.round(d.size.height * d.scaleFactor)];
    const sizes = [["720p", 1280, 720], ["1080p", 1920, 1080]]; if (native[0] > 1920 || native[1] > 1080) sizes.push(["native", ...native]);
    const loads = { video: { mode: 2, video }, mapped: { mode: 3, iters: 48, surfaces: 12 }, "mapped-video": { mode: 2, video, surfaces: 12 } };
    const rows = [];
    for (const [res, w, h] of sizes) for (const fps of [30, 60]) for (const [load, cfg] of Object.entries(loads)) {
      const win = await mk({ full: d }); await H(win, "setup", { ...cfg, w, h, fps }); await H(win, "start");
      const m = await measure([win]);
      rows.push({ res, fps, load, fpsMeasured: fpsOf(m.reports[0]), cpuPctOfOneCore: m.cpuPctOfOneCore, workingSetMB: m.workingSetMB, gpu: m.gpu, output: slim(m.reports[0]) });
      console.log(JSON.stringify({ res, fps, load, got: fpsOf(m.reports[0]), late: m.reports[0].late, gpu: m.gpu?.util3dMean }));
      win.destroy(); save("physbench.json", { display: { label: d.label, native, hz: d.displayFrequency, scale: d.scaleFactor }, seconds: SECS, rows }); await sleep(1000);
    }
  },
  async physsoak() {   // SECS = total minutes. One sample a minute, late-frame and long-task times, and system-wide counters every 5 s for correlation.
    const d = physicalTarget(); if (!d) throw new Error("PM_DISPLAY required");
    const a = await mk({ full: d }); await H(a, "setup", { w: 1920, h: 1080, fps: 60, mode: 2, video, surfaces: 12 }); await H(a, "start"); await sleep(3000);
    const diag = spawn("powershell", ["-NoProfile", "-File", path.join(__dirname, "diag.ps1"), "-Out", path.join(outDir, "physsoak-system.jsonl"), "-Minutes", String(SECS + 1)]);
    const minutes = []; const started = new Date().toISOString();
    for (let i = 1; i <= SECS && !a.isDestroyed(); i++) {
      await H(a, "reset"); await sleep(60000); const r = await H(a, "report"); const m = app.getAppMetrics();
      minutes.push({ i, at: new Date().toISOString(), fps: fpsOf(r), late: r.late, lateAt: r.lateAt, longTasks: r.longTasks, interval: r.intervalMs, gpuMs: r.gpuMs, contextLost: r.lost, workingSetMB: Math.round(m.reduce((s, p) => s + p.memory.workingSetSize, 0) / 1024) });
      console.log(JSON.stringify({ i, fps: fpsOf(r), late: r.late })); save("physsoak.json", { started, display: { label: d.label, hz: d.displayFrequency }, minutes });
    }
    diag.kill();
  },
  async load() {   // sustained GPU load used during audio tests: two 1080p60 mapped outputs (or a deliberately saturating shader)
    const saturate = videoPath === "saturate", single = videoPath === "single", phys = physicalTarget(); const a = await mk(phys ? { full: phys } : { x: 0, y: 500, w: 640, h: 360 });
    await H(a, "setup", saturate ? { w: 3840, h: 2160, fps: 60, mode: 3, iters: 200 } : { w: 1920, h: 1080, fps: 60, mode: 3, iters: 24, surfaces: 12 });
    if (!saturate && !phys) { await H(a, "openPopouts", single ? 1 : 2, 1920, 1080); await H(a, "setMode", "popout"); }
    await H(a, "start"); await sleep(2000); await H(a, "reset"); await sleep(SECS * 1000);
    const r = await H(a, "report"); save(`load-${videoPath}-${Date.now()}.json`, { fps: fpsOf(r), intervalMs: r.intervalMs, gpuMs: r.gpuMs, lost: r.lost });
  },
};

app.on("window-all-closed", () => {});
app.whenReady().then(async () => {
  const guard = setTimeout(() => { console.log("guard timeout"); app.exit(2); }, 25 * 60 * 1000);
  try { await RUN[what](); clearTimeout(guard); app.exit(0); }
  catch (e) { console.log("FAILED", e?.stack ?? String(e)); app.exit(1); }
});
