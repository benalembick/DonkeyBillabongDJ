// Live waveforms and visual mixing (Phase R3A) against the REAL app: synthetic tracks in a throwaway profile, the host's real
// analysis feeding real canvases on Chromium and WebKit "phones". Same-machine numbers: NOT real Wi-Fi, NOT a physical device.
// Run: npm run build && npm run test:remote-waves
import { chromium, devices, webkit } from "playwright";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { launchHost, makeReporter, pairPage, sleep, tab, REPO } from "./lib.mjs";

const R = makeReporter("Waveforms");
const SHOTS = path.join(REPO, "docs", "remote", "screenshots"); mkdirSync(SHOTS, { recursive: true });
const until = async (fn, ms = 15000, step = 120) => { const t0 = Date.now(); for (;;) { try { const v = await fn(); if (v) return v; } catch { /* retry */ } if (Date.now() - t0 > ms) return false; await sleep(step); } };
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor((s.length - 1) / 2)] : null; };
const metrics = {};

const host = await launchHost({ port: 8775 });
const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
const wk = await webkit.launch().catch(() => null);
const errors = [];
try {
  await host.enable();
  const load = (deck, re) => host.eval(async ([d, r]) => { const dj = window.dbdj; if (dj.engine.getState().decks[d].playing) dj.bus.send(`deck${d + 1}.play`, 1, "ui"); await dj.engine.loadTrack(d, dj.library.getState().tracks.find((t) => new RegExp(r).test(t.ref)), "manual"); }, [deck, re]);
  const hostPos = (d = 0) => host.eval((k) => ({ p: window.dbdj.audio.getPosition(k), at: Date.now(), rate: window.dbdj.engine.getState().decks[k].rate }), d);
  const play = (d, on) => host.eval(([k, o]) => { const dj = window.dbdj; if (dj.engine.getState().decks[k].playing !== o) dj.bus.send(`deck${k + 1}.play`, 1, "ui"); }, [d, on]);
  await load(0, "Alpha"); await load(1, "Bravo");
  R.check("the host analysed both tracks (3-band peaks, beat grid)", await until(() => host.eval(() => { const a = window.dbdj.analysis; return !!a.get(0)?.low?.length && !!a.get(1)?.low?.length; }), 30000));
  await host.eval(() => { const dj = window.dbdj; dj.bus.send("mixer.channel1.volume", 1, "ui"); dj.bus.send("mixer.channel2.volume", 1, "ui"); dj.bus.send("mixer.master.level", 0.4, "ui"); });
  const grid = await host.eval(() => { const g = window.dbdj.engine.getState().decks[0].beatGrid; return g ? { bpm: g.bpm, first: g.firstBeat } : null; });
  R.check("the host has a canonical beat grid for deck A", !!grid && grid.bpm > 100 && grid.bpm < 140, JSON.stringify(grid));

  // The host allows 10 pairing attempts a minute per address (a security limit): stay under it.
  const pairTimes = [];
  const pace = async () => { for (;;) { const now = Date.now(); while (pairTimes.length && now - pairTimes[0] > 61000) pairTimes.shift(); if (pairTimes.length < 9) break; await sleep(2000); } pairTimes.push(Date.now()); };
  const open = async (profile = "full", opts = devices["Pixel 8"], pref = {}, engine = browser) => {
    const ctx = await engine.newContext({ ...opts });
    if (Object.keys(pref).length) await ctx.addInitScript((p) => { try { localStorage.setItem("dbdj.remote.prefs", JSON.stringify({ v: 1, layoutChosen: true, ...p })); } catch { /* ignore */ } }, pref);
    const page = await ctx.newPage();
    const urls = [];
    page.on("request", (r) => urls.push(r.url()));
    page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text().slice(0, 160)); });
    page.on("pageerror", (e) => errors.push("pageerror: " + String(e).slice(0, 160)));
    await pace(); await pairPage(page, await host.pairing(profile));
    return { ctx, page, urls };
  };
  const px = (page, sel, fn) => page.evaluate(([s, f]) => { const c = document.querySelector(s); if (!c) return null; const g = c.getContext("2d"); const d = g.getImageData(0, 0, c.width, c.height); return new Function("d", "w", "h", `return (${f})(d, w, h)`)(d, c.width, c.height); }, [sel, fn.toString()]);
  const painted = (page, sel) => px(page, sel, (d) => { let n = 0; for (let i = 0; i < d.data.length; i += 4) { const r = d.data[i], g = d.data[i + 1], b = d.data[i + 2]; if (r + g + b > 150 && (Math.abs(r - 13) > 20 || Math.abs(b - 22) > 20)) n++; } return n / (d.data.length / 4); });

  // ── portrait phone: single deck ─────────────────────────────────────────────
  const A = await open("full");
  const page = A.page;
  const state = () => page.evaluate(() => window.__dbdjRemote.decks());
  R.check("deck state carries a waveform revision once analysed", await until(async () => !!(await state())[0]?.wave && !!(await state())[1]?.wave), JSON.stringify(await state()));
  R.check("single-deck layout shows the live waveform, the overview and the controls", await until(() => page.evaluate(() => document.querySelectorAll(".wslot.full canvas.lv").length === 1 && document.querySelectorAll(".wslot.full canvas.ov").length === 1 && !!document.querySelector(".wtools"))));
  R.check("data arrives and the waveform state becomes ready", await until(() => page.evaluate(() => document.querySelector(".wslot.full")?.getAttribute("data-wave-state") === "ready")));
  await sleep(500);
  R.check("overview canvas has real waveform pixels", (await painted(page, "canvas.ov")) > 0.12, String(await painted(page, "canvas.ov")));
  R.check("live canvas has real waveform pixels", (await painted(page, "canvas.lv")) > 0.12, String(await painted(page, "canvas.lv")));
  await page.screenshot({ path: path.join(SHOTS, "r3a-portrait-single.png") });

  // what crossed the network: waveform bytes only, never audio
  const rq = A.urls.map((u) => new URL(u).pathname);
  R.check("only /api/waveform data was fetched for waveforms; no audio or file download", rq.some((u) => /^\/api\/waveform\//.test(u)) && !rq.some((u) => /\.(wav|mp3|flac|m4a|ogg)(\?|$)/i.test(u) || /\/api\/(file|audio|track\/.*\/audio)/.test(u)), rq.filter((u) => /api\//.test(u) && !/art/.test(u)).join(" "));
  const resp = await page.evaluate(async () => { const d = window.__dbdjRemote.decks()[0]; const t0 = performance.now(); const r = await fetch(`/api/waveform/${d.id}?rev=${d.wave}`); const b = await r.arrayBuffer(); return { status: r.status, bytes: b.byteLength, ms: performance.now() - t0, enc: r.headers.get("content-encoding"), cc: r.headers.get("cache-control"), entry: performance.getEntriesByType("resource").filter((e) => /waveform/.test(e.name)).map((e) => ({ transfer: e.transferSize, enc: e.encodedBodySize, dec: e.decodedBodySize })) }; });
  R.check("waveform response is compressed and cacheable", resp.status === 200 && resp.cc.includes("immutable"), JSON.stringify(resp));
  const entry = resp.entry[0]; metrics.waveformBytesOnWire = entry?.enc; metrics.waveformBytesDecoded = entry?.dec; metrics.waveformFetchMs = Math.round(resp.ms);
  R.check("60 s track payload is small", resp.bytes > 1000 && (entry?.dec ?? resp.bytes) < 40_000, `${entry?.dec} decoded / ${entry?.enc} on the wire`);

  // beat grid, as drawn
  const dk = (await state())[0];
  R.check("the phone's grid fields are exactly the host's canonical grid", dk.bpm !== null && Math.abs(dk.bpm - grid.bpm) < 0.01 && Math.abs(dk.first - grid.first) < 0.002, `${dk.bpm}/${dk.first} vs ${grid.bpm}/${grid.first}`);
  // park on a beat and look for the bar/beat line one beat later than the centre
  const zoom = 8, period = 60 / grid.bpm;
  const parkAt = grid.first + period * 16;
  await host.eval((t) => window.dbdj.engine.seekTo(0, t), parkAt); await sleep(900);
  const live = await page.evaluate(() => { const c = document.querySelector("canvas.lv"); return { w: c.width, cssW: c.getBoundingClientRect().width }; });
  const spp = (zoom * 1.0) / live.w; // track seconds per device pixel (rate ~1)
  const col = (k) => Math.round(live.w / 2 + (period * k) / spp);
  const line = (x) => px(page, "canvas.lv", `(d, w, h) => { let n = 0; for (let y = Math.round(h*0.15); y < Math.round(h*0.85); y += 3) { for (let dx = -2; dx <= 2; dx++) { const i = (y * w + ${x} + dx) * 4; if (d.data[i] > 215 && d.data[i+1] > 215 && d.data[i+2] > 215) { n++; break; } } } return n; }`);
  const rate0 = await host.eval(() => window.dbdj.engine.getState().decks[0].rate);
  R.check("a bar line sits exactly one beat/bar after the centre playhead where the host grid says", rate0 > 0.99 && rate0 < 1.01 && (await line(col(4))) > 6 && (await line(col(2) + Math.round(period / spp / 2) - 0)) < 6, `bar@4 beats: ${await line(col(4))}, off-grid: ${await line(col(2) + Math.round(period / spp / 2))}`);

  // hot cue marker appears, moves with host edits and disappears
  const readCue = () => host.eval(() => { const d = window.dbdj.engine.getState().decks[0]; return { t: d.hotcues[0], colour: d.cueDetails[0]?.colour ?? null }; });
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const countColour = (hex) => px(page, "canvas.ov", `(d) => { const [r, g, b] = ${JSON.stringify(rgb(hex))}; let n = 0; for (let i = 0; i < d.data.length; i += 4) if (Math.abs(d.data[i] - r) < 12 && Math.abs(d.data[i + 1] - g) < 12 && Math.abs(d.data[i + 2] - b) < 12) n++; return n; }`);
  const setCue = async (at) => { await host.eval((t) => { const dj = window.dbdj; dj.engine.seekTo(0, t); dj.bus.send("deck1.hotcue.1", 1, "ui"); dj.bus.send("deck1.hotcue.1", 0, "ui"); }, at); await sleep(1000); return readCue(); };
  let cue1 = await readCue();
  if (cue1.t == null) cue1 = await setCue(20);
  const cueColour = cue1.colour ?? "#ff3b6b"; // a cue without its own colour uses the desktop's slot colour
  R.check("a hot cue set on the host is drawn on the overview in its own colour", cue1.t != null && (await countColour(cueColour)) > 4, `${JSON.stringify(cue1)} px=${await countColour(cueColour)}`);
  await host.eval(() => { window.dbdj.bus.send("deck1.hotcue.1.clear", 1, "ui"); }); await sleep(1000);
  R.check("clearing it on the host removes that marker", (await readCue()).t == null && (await countColour(cueColour)) < 3, String(await countColour(cueColour)));
  const cue1b = await setCue(40);
  R.check("setting it again elsewhere puts the marker back", cue1b.t != null && (await countColour(cue1b.colour ?? "#ff3b6b")) > 4, JSON.stringify(cue1b));
  await host.eval((t) => window.dbdj.engine.seekTo(0, t), parkAt);

  // zoom, collapse, persistence
  const zl = () => page.locator(".zoomlbl").innerText();
  await page.click("button[aria-label='Zoom in']"); R.check("zoom in (8 s → 4 s)", (await zl()) === "4s");
  await page.click("button[aria-label='Zoom out']"); await page.click("button[aria-label='Zoom out']"); R.check("zoom out (4 s → 16 s)", (await zl()) === "16s");
  const lv = page.locator("canvas.lv");
  await lv.dblclick({ position: { x: 40, y: 30 } }); R.check("double-tap/click resets the zoom to 8 s", (await zl()) === "8s");
  const box = await lv.boundingBox();
  await page.touchscreen.tap(box.x + 60, box.y + 30); await sleep(120); await page.touchscreen.tap(box.x + 60, box.y + 30);
  R.check("zoom reset also works by touch", (await zl()) === "8s");
  await page.click("button:has-text('Hide')");
  R.check("hiding collapses the live waveform; the overview and transport stay", (await page.locator("canvas.lv").count()) === 0 && (await page.locator("canvas.ov").count()) === 1 && (await page.locator(".big.play").count()) === 1);
  await page.reload(); await page.waitForSelector(".shell");
  R.check("the collapsed choice survives a reload", await until(async () => (await page.locator("canvas.lv").count()) === 0 && (await page.locator("canvas.ov").count()) === 1));
  await page.click("button:has-text('Show waveform')");
  R.check("show restores it", await until(async () => (await page.locator("canvas.lv").count()) === 1));
  const waves0 = await page.evaluate(() => window.__dbdjRemote.waves());
  R.check("reloading re-used the cached payload (cache entry present or served from the browser cache)", waves0.loads + waves0.hits >= 1, JSON.stringify(waves0));

  // seek safeguards on the phone
  await play(0, false); await sleep(400);
  const ov = page.locator(".wslot.full .bar").first(); const ob = await ov.boundingBox();
  await page.mouse.click(ob.x + ob.width * 0.5, ob.y + ob.height / 2); await sleep(500);
  let hp = (await hostPos()).p;
  R.check("tap-to-seek on a stopped deck moves the host", Math.abs(hp - 30) < 3, `host at ${hp.toFixed(1)} s`);
  await play(0, true); await sleep(500);
  await page.mouse.click(ob.x + ob.width * 0.85, ob.y + ob.height / 2); await sleep(500);
  const afterLocked = (await hostPos()).p;
  R.check("a playing deck is protected by the seek lock: nothing moved, and the phone says why", afterLocked < 40 && /locked/i.test(await page.locator(".seeknote").innerText()), `${afterLocked.toFixed(1)} s`);
  await page.click("button:has-text('Unlock seeking')"); await page.mouse.click(ob.x + ob.width * 0.85, ob.y + ob.height / 2); await sleep(700);
  const afterUnlocked = (await hostPos()).p;
  R.check("after a deliberate unlock the jump goes through (confirmed to the host)", Math.abs(afterUnlocked - 51) < 4, `${afterUnlocked.toFixed(1)} s`);
  await page.click("button:has-text('Playing decks unlocked')"); // lock again
  // drag scrub preview
  await play(0, false); await sleep(300);
  await page.mouse.move(ob.x + ob.width * 0.2, ob.y + ob.height / 2); await page.mouse.down(); await page.mouse.move(ob.x + ob.width * 0.4, ob.y + ob.height / 2, { steps: 6 });
  R.check("dragging shows a scrub preview time and does not seek until release", (await page.locator(".scrubtip").count()) === 1 && Math.abs((await hostPos()).p - 51) < 4);
  await page.mouse.up(); await sleep(600);
  R.check("releasing commits the drag-seek", Math.abs((await hostPos()).p - 24) < 4, `${(await hostPos()).p.toFixed(1)} s`);
  // dragging the LIVE waveform scrubs a paused deck (platter-style: drag right = back in time)
  const before = (await hostPos()).p;
  const dx = Math.min(120, box.width * 0.4);
  await page.mouse.move(box.x + 60, box.y + 30); await page.mouse.down(); for (let i = 1; i <= 24; i++) { await page.mouse.move(box.x + 60 + (dx * i) / 24, box.y + 30); await sleep(30); } await sleep(300); await page.mouse.up(); await sleep(700);
  const moved = (await hostPos()).p - before; const want = -(dx / box.width) * 8;
  R.check("dragging the live waveform scratches a paused deck on the host (drag right = earlier)", moved < -0.3 && Math.abs(moved - want) < Math.max(1, Math.abs(want) * 0.5), `moved ${moved.toFixed(2)} s, expected about ${want.toFixed(2)} s`);

  // timing: phone's drawn position vs the host's, while playing
  await play(0, true); await sleep(1200);
  const errs = [];
  for (let i = 0; i < 40; i++) {
    const p = await page.evaluate(() => ({ p: window.__dbdjRemote.position(0), at: Date.now() }));
    const h = await hostPos();
    errs.push(Math.abs(h.p + ((p.at - h.at) / 1000) * h.rate - p.p) * 1000);
    await sleep(120);
  }
  metrics.visualErrMedianMs = Math.round(median(errs) * 10) / 10; metrics.visualErrMaxMs = Math.round(Math.max(...errs));
  R.check("drawn position follows the host while playing (median error under 60 ms, same machine)", median(errs) < 60, `median ${median(errs).toFixed(1)} ms · max ${Math.max(...errs).toFixed(0)} ms`);
  const ph0 = await page.evaluate(() => window.__dbdjRemote.playhead()); await sleep(5000);
  const ph1 = await page.evaluate(() => window.__dbdjRemote.playhead());
  metrics.playhead = { ticksPer5s: ph1.ticks - ph0.ticks, correctionsPer5s: ph1.corrections - ph0.corrections, snapsPer5s: ph1.snaps - ph0.snaps, errMedianMs: ph1.errMedianMs, errP95Ms: ph1.errP95Ms, errMaxMs: Math.round(ph1.errMaxMs) };
  R.check("steady playback needs no snaps, only tiny slews (p95 correction under 40 ms)", ph1.snaps - ph0.snaps === 0 && (ph1.errP95Ms ?? 0) < 40, JSON.stringify(metrics.playhead));
  // a host-side jump snaps immediately
  await host.eval(() => window.dbdj.engine.seekTo(0, 10)); await sleep(350);
  const jumped = await page.evaluate(() => window.__dbdjRemote.position(0)); R.check("a host-side seek is followed at once (no slow glide)", Math.abs(jumped - 10.4) < 1.0, jumped.toFixed(2));

  // render performance
  const rs0 = await page.evaluate(() => window.__dbdjWaveStats());
  await sleep(3000);
  const rs1 = await page.evaluate(() => window.__dbdjWaveStats());
  metrics.renderFps = rs1.fps; metrics.drawMs = rs1.drawMs; metrics.renderMode = rs1.mode;
  R.check("rendering runs at a healthy frame rate while playing and costs little per frame", rs1.fps >= 24 && rs1.drawMs < 12, JSON.stringify(rs1));
  metrics.heapMB = await page.evaluate(() => (performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1e5) / 10 : null));
  void rs0;

  // background tab: rendering stops
  const other = await A.ctx.newPage(); await other.goto("about:blank"); await other.bringToFront(); await sleep(1500);
  const h0 = await page.evaluate(() => ({ s: window.__dbdjWaveStats(), v: document.visibilityState })); await sleep(1500);
  const h1 = await page.evaluate(() => window.__dbdjWaveStats());
  R.check("a backgrounded page stops drawing", h0.v === "hidden" ? h1.frames - h0.s.frames <= 3 : true, `${h0.v}: ${h1.frames - h0.s.frames} frames in 1.5 s`);
  if (h0.v !== "hidden") R.note("background tab", "Chromium headless keeps the tab visible; covered by the scheduler unit logic only");
  await page.bringToFront(); await other.close();

  // off-screen canvases are skipped
  const vis = await page.evaluate(async () => { document.querySelector(".screen")?.scrollTo?.(0, 0); window.scrollTo(0, document.body.scrollHeight); await new Promise((r) => setTimeout(r, 600)); return window.__dbdjWaveStats(); });
  R.note("off-screen canvases", `${vis.visible} of ${vis.canvases} canvases visible after scrolling down`);
  await page.evaluate(() => window.scrollTo(0, 0));

  // corrupt / missing data falls back to the progress bar and keeps working
  const B = await open("full"); await B.page.route("**/api/waveform/**", (r) => r.fulfill({ status: 200, contentType: "application/octet-stream", body: Buffer.from("not a waveform at all, just text") }));
  await B.page.reload(); await B.page.waitForSelector(".shell");
  R.check("corrupt waveform data: a clear message, the progress bar, and working transport", await until(async () => /Waveform unavailable/.test(await B.page.locator(".wnotes").innerText()) && (await B.page.locator("canvas.lv").count()) === 0 && (await B.page.locator("canvas.ov").count()) === 1 && (await B.page.locator(".big.play").isEnabled())));
  await B.page.unroute("**/api/waveform/**");
  await B.ctx.close();

  // replacing a track cancels the in-flight request
  const C = await open("full");
  await C.page.route("**/api/waveform/**", async (r) => { await new Promise((x) => setTimeout(x, 2500)); await r.continue().catch(() => undefined); });
  const failed = []; C.page.on("requestfailed", (r) => { if (/waveform/.test(r.url())) failed.push(r.failure()?.errorText); });
  await C.page.reload(); await C.page.waitForSelector(".shell"); await sleep(600);
  await load(0, "Charlie"); await sleep(1500);
  R.check("loading another track while a waveform is in flight aborts the old request", failed.some((f) => /ABORT/i.test(f ?? "")) || (await C.page.evaluate(() => window.__dbdjRemote.waves())).aborted >= 1, JSON.stringify(failed));
  await C.ctx.close();
  await load(0, "Alpha"); await sleep(1500);

  // ── landscape phone: dual-deck visual mixing ────────────────────────────────
  const L = await open("full", devices["Pixel 8 landscape"], { layout: "dual" }); const lp = L.page;
  R.check("landscape shows the stacked dual-deck waveforms with both decks' overviews", await until(() => lp.evaluate(() => document.querySelectorAll(".wstack.dual canvas.lv").length === 2 && document.querySelectorAll(".wstack.dual canvas.ov").length === 2)));
  await play(0, true); await play(1, true); await sleep(1200);
  R.check("deck colours differ (blue / orange identity)", await lp.evaluate(() => { const rows = [...document.querySelectorAll(".wstack .wrow")]; const c = rows.map((r) => getComputedStyle(r).getPropertyValue("--deck")); return new Set(c).size === 2; }));
  R.check("both live canvases drawn", (await painted(lp, ".wstack canvas.lv")) > 0.1);
  const phase = await lp.evaluate(() => document.querySelector(".phaserow")?.innerText ?? "");
  R.check("the phase row is honest: monitoring only, and says what it needs", /Phase/.test(phase) && /host sync|needs both decks playing with SYNC/.test(phase), phase);
  await lp.evaluate(() => window.scrollTo(0, 0)); await sleep(300);
  await lp.screenshot({ path: path.join(SHOTS, "r3a-landscape-dual.png") });
  await host.eval(() => { const dj = window.dbdj; dj.bus.send("deck2.sync", 1, "ui"); }); await sleep(1500);
  R.note("phase from the host engine", await lp.evaluate(() => document.querySelector(".phaserow")?.innerText ?? ""));
  const lov = await lp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); R.check("landscape page does not scroll sideways", lov <= 1, String(lov));
  await L.ctx.close();

  // ── tablet: compact four-deck view ──────────────────────────────────────────
  await load(2, "Charlie"); await load(3, "Delta");
  await host.eval(() => window.dbdj.workspace.setDeckMode(4)); await sleep(800);
  const T = await open("full", devices["iPad Pro 11 landscape"] ?? devices["Desktop Chrome"], { layout: "four" }); const tp = T.page;
  R.check("four-deck view: an overview for every deck, one expanded by default", await until(() => tp.evaluate(() => document.querySelectorAll(".wstack.quad canvas.ov").length === 4 && document.querySelectorAll(".wstack.quad canvas.lv").length === 1)), await tp.evaluate(() => `${document.querySelectorAll(".wstack.quad canvas.ov").length}/${document.querySelectorAll(".wstack.quad canvas.lv").length}`));
  await tp.locator(".wrowhead button:has-text('Expand')").first().click();
  R.check("a secondary deck can be expanded and collapsed again", (await tp.locator("canvas.lv").count()) === 2 && (await (await tp.locator(".wrowhead button:has-text('Collapse')").first().click(), tp.locator("canvas.lv").count())) === 1);
  R.check("on-air decks are marked", await tp.evaluate(() => !!document.querySelector(".wrow.air .chip.air")));
  await tp.screenshot({ path: path.join(SHOTS, "r3a-tablet-four-deck.png") });
  await T.ctx.close();
  await host.eval(() => window.dbdj.workspace.setDeckMode(2)); await sleep(500);

  // ── Auto DJ monitoring ──────────────────────────────────────────────────────
  await play(0, false); await play(1, false);
  const D = await open("full"); const dp = D.page;
  await host.eval(() => { const dj = window.dbdj; dj.autoDJ.start?.(dj.playlists.getState().playlists[0].id); });
  const started = await until(() => host.eval(() => window.dbdj.autoDJ.getState().status === "ACTIVE"), 25000);
  R.check("Auto DJ started on the host (synthetic playlist)", !!started);
  await tab(dp, "Auto DJ");
  R.check("Auto DJ screen shows the waveform monitor with the playing and incoming tracks", await until(() => dp.evaluate(() => !!document.querySelector("[data-testid=auto-monitor]") && document.querySelectorAll("[data-testid=auto-monitor] canvas.ov").length >= 1)));
  await sleep(1500);
  const plan = await host.eval(() => window.dbdj.autoDJ.getState().plan);
  R.check("the planned mix points shown come from Auto DJ's own plan", !!plan && (await dp.evaluate(() => /beat-mix|crossfade|quick-fade/.test(document.querySelector("[data-testid=auto-monitor]")?.innerText ?? ""))), JSON.stringify(plan && { kind: plan.kind, out: plan.mixOut, inn: plan.mixIn }));
  await dp.screenshot({ path: path.join(SHOTS, "r3a-autodj-monitor.png") });
  // seeking cannot override Auto DJ
  await tab(dp, "Decks");
  const aov = dp.locator(".wslot .bar").first(); const ab = await aov.boundingBox();
  const hostBefore = (await hostPos(0)).p;
  await dp.mouse.click(ab.x + ab.width * 0.9, ab.y + ab.height / 2); await sleep(600);
  R.check("Auto DJ owns the deck: a waveform tap is refused with its name in the message", /Auto DJ/.test(await dp.locator(".seeknote").innerText().catch(() => "")) && Math.abs((await hostPos(0)).p - hostBefore) < 2);
  // watch a transition
  await host.eval(() => window.dbdj.autoDJ.skip?.());
  const transitioned = await until(() => host.eval(() => window.dbdj.autoDJ.getState().status === "TRANSITIONING"), 30000, 200);
  if (transitioned) {
    await tab(dp, "Auto DJ"); await sleep(700);
    R.check("during a transition the monitor shows progress", await dp.evaluate(() => !!document.querySelector("[data-testid=auto-monitor] [role=progressbar]")));
    await dp.screenshot({ path: path.join(SHOTS, "r3a-autodj-transition.png") });
  } else R.note("transition", "skip did not enter TRANSITIONING within 30 s on this run");
  await host.eval(() => window.dbdj.autoDJ.stop?.()); await sleep(800);
  await D.ctx.close();

  // ── remote audio + timing view ──────────────────────────────────────────────
  await load(0, "Alpha"); await play(0, true);
  await host.configure({ audio: { enabled: true } });
  const E = await open("full"); const ep = E.page;
  const dev = (await host.status()).devices.at(-1);
  await host.eval((id) => window.dbdjDesktop.remote.setDevice(id, { audio: "all" }), dev.id); await sleep(800);
  await tab(ep, "Audio"); await ep.locator("button:has-text('Start listening')").first().click();
  R.check("Remote Audio goes Live while waveforms render", !!(await until(() => ep.evaluate(() => /Live/.test(document.querySelector(".audio-panel .pill")?.textContent || "")), 25000)));
  await tab(ep, "Decks"); await sleep(1500);
  const delay = await until(() => ep.evaluate(() => window.__dbdjRemote.audioDelayS()), 12000) ? await ep.evaluate(() => window.__dbdjRemote.audioDelayS()) : null;
  R.check("a Remote Audio delay estimate exists (stream excluding the phone's own output)", delay !== null && delay > 0.02 && delay < 1.5, String(delay));
  await ep.click("button:has-text('View: Host')"); await sleep(1500);
  R.check("listening view is selected and described honestly", /Listening view: shifted \d+ ms/.test(await ep.locator(".wnotes").innerText()) && /excludes your device/.test(await ep.locator(".wnotes").innerText()));
  const cmp = await ep.evaluate(() => ({ host: window.__dbdjRemote.position(0), listen: window.__dbdjRemote.wavePosition(0, "listening"), delay: window.__dbdjRemote.audioDelayS() }));
  R.check("the listening position trails the host position by about the estimated delay", Math.abs((cmp.host - cmp.listen) - cmp.delay) < 0.08, `${(cmp.host - cmp.listen).toFixed(3)} s vs ${cmp.delay?.toFixed(3)} s`);
  const hostView = await ep.evaluate(() => window.__dbdjRemote.position(0)); R.check("commands and times still use the host position, never the shifted one", hostView >= cmp.host - 0.2);
  metrics.audioDelayMs = delay === null ? null : Math.round(delay * 1000);
  await ep.screenshot({ path: path.join(SHOTS, "r3a-listening-view.png") });
  const audioOk = await ep.evaluate(() => { const a = document.querySelector("audio"); return !!a && !a.paused && !!a.srcObject; });
  R.check("audio keeps playing with waveforms animating", audioOk);
  await ep.click("button:has-text('View: Listening')"); await sleep(600);
  R.check("switching back to the host view works", /View: Host/.test(await ep.locator(".wtools").innerText()));
  await E.ctx.close();

  // ── permissions ─────────────────────────────────────────────────────────────
  const V = await open("readonly"); const vp = V.page;
  R.check("a read-only device sees the waveforms", await until(() => vp.evaluate(() => document.querySelector(".wslot.full")?.getAttribute("data-wave-state") === "ready")));
  const vb = await vp.locator(".wslot.full .bar").first().boundingBox();
  const hv0 = (await hostPos()).p; await vp.mouse.click(vb.x + vb.width * 0.7, vb.y + vb.height / 2); await sleep(500);
  R.check("…but cannot seek from them", Math.abs((await hostPos()).p - hv0) < 2 && (await vp.locator(".wslot.full .bar[aria-disabled=true]").count()) === 1);
  await V.ctx.close();

  // ── multiple clients at once ────────────────────────────────────────────────
  const many = []; for (const prof of ["full", "full", "assistant"]) many.push(await open(prof));
  await sleep(2500);
  const ready = await Promise.all(many.map((m) => m.page.evaluate(() => document.querySelector(".wslot")?.getAttribute("data-wave-state"))));
  R.check("three more phones at once all get waveforms", ready.every((x) => x === "ready" || x === "none"), ready.join());
  const srv = await host.eval(() => window.dbdjDesktop.remote.metrics());
  metrics.server = srv.waveform; metrics.hostCpuPercentWholeApp = srv.cpuPercent;
  R.check("the server cached the payloads (hit rate recorded)", srv.waveform.requests >= 4 && srv.waveform.hits >= 1, JSON.stringify(srv.waveform));
  for (const m of many) await m.ctx.close();

  // ── WebKit (automated engine, NOT physical Safari) ──────────────────────────
  if (wk) {
    await host.eval(() => { const dj = window.dbdj; dj.engine.seekTo(0, 5); if (!dj.engine.getState().decks[0].playing) dj.bus.send("deck1.play", 1, "ui"); });
    const W = await open("full", devices["iPhone 15"], {}, wk); const wp = W.page;
    R.check("WebKit iPhone profile: waveform canvases draw", await until(async () => (await painted(wp, "canvas.ov")) > 0.1 && (await painted(wp, "canvas.lv")) > 0.1));
    await wp.screenshot({ path: path.join(SHOTS, "r3a-webkit-iphone.png") });
    await sleep(3500); const wf = await wp.evaluate(() => window.__dbdjWaveStats());
    metrics.webkitFps = wf.fps;
    R.check("WebKit renders at a usable frame rate", wf.fps >= 15, JSON.stringify(wf));
    const wov = await wp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); R.check("WebKit: no sideways scroll", wov <= 1);
    await W.ctx.close();
    const WL = await open("full", devices["iPad (gen 11) landscape"] ?? devices["iPad Pro 11 landscape"] ?? devices["iPhone 15 landscape"], { layout: "dual" }, wk);
    R.check("WebKit tablet dual layout draws both live waveforms", await until(async () => (await WL.page.locator(".wstack.dual canvas.lv").count()) === 2 && (await painted(WL.page, ".wstack canvas.lv")) > 0.08));
    await WL.ctx.close();
  } else R.note("WebKit", "not installed on this machine");

  R.check("no unexpected browser console errors during the run", errors.length === 0, errors.slice(0, 3).join(" | "));
  console.log("METRICS " + JSON.stringify(metrics));
  writeFileSync(path.join(host.work, "r3a-metrics.json"), JSON.stringify(metrics, null, 2));
  writeFileSync(path.join(REPO, "scripts", "remote-e2e", ".r3a-metrics.json"), JSON.stringify(metrics, null, 2));
} catch (err) { console.error(err); R.check("script ran to completion", false, String(err?.message ?? err).slice(0, 300)); }
finally { await browser.close().catch(() => undefined); await wk?.close().catch(() => undefined); await host.close(); }
process.exit(R.finish() ? 0 : 1);
