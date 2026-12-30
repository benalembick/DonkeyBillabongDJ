// One page, several roles. Harness only: nodeIntegration on, loads nothing but local files.
const { ipcRenderer, sharedTexture } = require("electron");
const cv = document.getElementById("c");
const now = () => performance.timeOrigin + performance.now();
let cfg, engine, running = false, video = null, port = null, mode = null;
let S = {};
new PerformanceObserver((l) => { for (const e of l.getEntries()) S.long?.push([+(performance.timeOrigin + e.startTime).toFixed(0), +e.duration.toFixed(0)]); }).observe({ entryTypes: ["longtask"] });
const resetStats = () => { S = { long: [], intervals: [], submit: [], presents: [], lat: [], sent: 0, dropped: 0, received: 0, idMismatch: 0, idChecked: 0, capture: [], children: [] }; if (engine) engine.gpuMs.length = 0; };
resetStats();

async function setup(c) {
  cfg = c; cv.width = c.w; cv.height = c.h;
  if (c.video) { video = document.createElement("video"); video.src = c.video; video.muted = true; video.loop = true; await video.play(); }
  if (c.role !== "consumer") engine = createEngine(cv, c);
  return { compileMs: engine?.compileMs, renderer: engine ? engine.gl.getParameter(engine.gl.getExtension("WEBGL_debug_renderer_info")?.UNMASKED_RENDERER_WEBGL ?? engine.gl.RENDERER) : null };
}

const children = [];
function loop(t) {
  if (!running) return;
  requestAnimationFrame(loop);
  const gap = 1000 / cfg.fps;
  if (S.last && t - S.last < gap - 4) return;            // frame-rate cap
  if (S.last) S.intervals.push(t - S.last);
  S.last = t;
  const a = performance.now();
  if (!engine.draw(t / 1000, video)) return;
  S.submit.push(performance.now() - a);
  S.presents.push([engine.frame, +now().toFixed(3)]);
  if (mode === "popout") for (const ch of children) { const s = performance.now(); ch.g.drawImage(cv, 0, 0, ch.c.width, ch.c.height); ch.cost.push(performance.now() - s); ch.presents.push([engine.frame, +now().toFixed(3)]);
    if (engine.frame % 30 === 0) { S.idChecked++; if (readFrameId(ch.c) !== (engine.frame & 0xffff)) S.idMismatch++; } }
  if (port) send();
}

let inflight = 0;
async function send() {
  const id = engine.frame, t0 = now();
  if (mode === "state") { port.postMessage({ id, t0, state: { t: performance.now() / 1000, seed: 7, params: new Array(224).fill(0.5) } }); S.sent++; return; }
  if (inflight >= 1) { S.dropped++; return; }
  inflight++;
  try {
    const c0 = performance.now();
    if (mode === "bitmap") { const bmp = await createImageBitmap(cv); S.capture.push(performance.now() - c0); port.postMessage({ id, t0, bmp }, [bmp]); }
    else if (mode === "pixels") { const gl = engine.gl, px = new Uint8Array(cfg.w * cfg.h * 4); gl.readPixels(0, 0, cfg.w, cfg.h, gl.RGBA, gl.UNSIGNED_BYTE, px); S.capture.push(performance.now() - c0); port.postMessage({ id, t0, px: px.buffer }); }
    S.sent++;
  } catch (e) { S.error = String(e); inflight = 0; }
}

// ── consumer side ──
let g2d = null, lastState = null;
function consume(m) {
  S.received++;
  if (m.bmp) { (g2d ??= cv.getContext("2d")).drawImage(m.bmp, 0, 0); m.bmp.close(); }
  else if (m.px) { const img = new ImageData(new Uint8ClampedArray(m.px), cfg.w, cfg.h); (g2d ??= cv.getContext("2d")).putImageData(img, 0, 0); /* GL rows are bottom-up: shown flipped, cost is the same */ }
  else if (m.state) { engine ??= createEngine(cv, cfg); engine.frame = m.id - 1; engine.draw(m.state.t, video); }
  const t1 = now(); S.lat.push(t1 - m.t0); S.presents.push([m.id, +t1.toFixed(3)]);
  port.postMessage({ ack: m.id });
}
ipcRenderer.on("port", (e, info) => {
  port = e.ports[0];
  port.onmessage = (ev) => { if (ev.data.ack !== undefined) inflight = Math.max(0, inflight - 1); else consume(ev.data); };
});

if (sharedTexture?.setSharedTextureReceiver) sharedTexture.setSharedTextureReceiver(async ({ importedSharedTexture }, t0) => {
  const vf = importedSharedTexture.getVideoFrame();
  g2d ??= cv.getContext("2d"); g2d.drawImage(vf, 0, 0, cv.width, cv.height);
  S.received++; const t1 = now(); S.lat.push(t1 - t0);
  if (S.received % 15 === 0) { const id = readFrameId(cv); S.presents.push([id, +t1.toFixed(3)]); }
  vf.close(); importedSharedTexture.release();
});

window.H = {
  setup,
  setMode: (m) => { mode = m; },
  start: () => { resetStats(); running = true; requestAnimationFrame(loop); },
  stop: () => { running = false; },
  reset: resetStats,
  openPopouts(n, w, h) {
    for (let i = 0; i < n; i++) {
      const win = window.open("about:blank", "pm-out-" + i, `width=${w / 2},height=${h / 2},left=${i * (w / 2 + 10)},top=40`);
      win.document.body.style.cssText = "margin:0;background:#000";
      const c = win.document.createElement("canvas"); c.width = w; c.height = h; c.style.cssText = "width:100vw;height:100vh"; win.document.body.appendChild(c);
      children.push({ win, c, g: c.getContext("2d", { alpha: false }), cost: [], presents: [] });
    }
    return children.length;
  },
  popoutReport: () => children.map((c) => ({ draw: stats(c.cost), presents: c.presents.slice(-600) })),
  popoutReset: () => children.forEach((c) => { c.cost.length = 0; c.presents.length = 0; }),
  closeOnePopout() { const c = children.pop(); c.win.close(); return children.length; },
  loseContext(ms) { const ext = engine.gl.getExtension("WEBGL_lose_context"); ext.loseContext(); setTimeout(() => ext.restoreContext(), ms); return true; },
  report: () => ({ frames: S.presents.length, intervalMs: stats(S.intervals), submitMs: stats(S.submit), gpuMs: engine ? stats(engine.gpuMs) : null, captureMs: stats(S.capture), latencyMs: stats(S.lat),
    sent: S.sent, dropped: S.dropped, received: S.received, idChecked: S.idChecked, idMismatch: S.idMismatch, error: S.error ?? null,
    late: cfg ? S.intervals.filter((x) => x > 1500 / cfg.fps).length : 0, restored: engine?.restored ?? 0, recoveryMs: engine?.recoveryMs ?? null, lost: engine?.lost ?? false, presents: S.presents.slice(-600),
    lateAt: cfg ? S.presents.filter((x, i, a) => i && x[1] - a[i - 1][1] > 1500 / cfg.fps).map((x) => Math.round(x[1])).slice(0, 200) : [], longTasks: (S.long ?? []).slice(0, 100) }),
};
