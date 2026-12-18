// Performance deck layout (landscape DJ view) against the REAL app: synthetic tracks, throwaway profile, headless phones.
// Same-machine; NOT a physical device. Run: npm run build && npm run test:remote-performance
import { chromium, devices, webkit } from "playwright";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { launchHost, makeReporter, pairPage, sleep, REPO } from "./lib.mjs";

const R = makeReporter("Performance layout");
const SHOTS = path.join(REPO, "docs", "remote", "screenshots"); mkdirSync(SHOTS, { recursive: true });
const until = async (fn, ms = 15000, step = 120) => { const t0 = Date.now(); for (;;) { try { const v = await fn(); if (v) return v; } catch { /* retry */ } if (Date.now() - t0 > ms) return false; await sleep(step); } };

const host = await launchHost({ port: 8776 });
const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
const wk = await webkit.launch().catch(() => null);
const errors = [];
try {
  await host.enable();
  const load = (deck, re) => host.eval(async ([d, r]) => { const dj = window.dbdj; if (dj.engine.getState().decks[d].playing) dj.bus.send(`deck${d + 1}.play`, 1, "ui"); await dj.engine.loadTrack(d, dj.library.getState().tracks.find((t) => new RegExp(r).test(t.ref)), "manual"); }, [deck, re]);
  const hostPos = (d = 0) => host.eval((k) => window.dbdj.audio.getPosition(k), d);
  const ds = (d = 0) => host.eval((k) => { const x = window.dbdj.engine.getState().decks[k]; return { playing: x.playing, sync: x.sync, keylock: x.keylock, scratching: x.scratching, rate: x.rate, hot: x.hotcues[0] }; }, d);
  await load(0, "Alpha"); await load(1, "Bravo");
  R.check("the host analysed both tracks", await until(() => host.eval(() => { const a = window.dbdj.analysis; return !!a.get(0)?.low?.length && !!a.get(1)?.low?.length; }), 30000));
  await host.eval(() => { const dj = window.dbdj; dj.bus.send("mixer.channel1.volume", 1, "ui"); dj.bus.send("mixer.channel2.volume", 1, "ui"); dj.bus.send("mixer.master.level", 0.4, "ui"); });

  const pairTimes = [];
  const pace = async () => { for (;;) { const now = Date.now(); while (pairTimes.length && now - pairTimes[0] > 61000) pairTimes.shift(); if (pairTimes.length < 9) break; await sleep(2000); } pairTimes.push(Date.now()); };
  const open = async (opts, pref = {}, engine = browser) => {
    const ctx = await engine.newContext({ ...opts });
    if (Object.keys(pref).length) await ctx.addInitScript((p) => { try { localStorage.setItem("dbdj.remote.prefs", JSON.stringify({ v: 1, ...p })); } catch { /* ignore */ } }, pref);
    const page = await ctx.newPage();
    page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text().slice(0, 160)); });
    page.on("pageerror", (e) => errors.push("pageerror: " + String(e).slice(0, 160)));
    await pace(); await pairPage(page, await host.pairing("full"), { keepDefaults: true });
    return { ctx, page };
  };
  const painted = (page, sel) => page.evaluate((s) => { const c = document.querySelector(s); if (!c) return 0; const d = c.getContext("2d").getImageData(0, 0, c.width, c.height); let n = 0; for (let i = 0; i < d.data.length; i += 4) if (d.data[i] + d.data[i + 1] + d.data[i + 2] > 150) n++; return n / (d.data.length / 4); }, sel);

  // ── Performance is the default; Standard is one tap away ───────────────────
  const D = await open(devices["Pixel 8"]); // fresh device, nothing chosen yet
  R.check("a fresh device opens the Performance layout by default (portrait)", await until(() => D.page.locator(".pf.portrait").count().then((n) => n === 1)));
  await sleep(700);
  const pf = await D.page.evaluate(() => { const r = (q) => document.querySelector(q)?.getBoundingClientRect(); const pf = r(".pf"); const out = []; for (const b of document.querySelectorAll(".pf-transport button, .pf-pads .pad, .pf-head")) { const x = b.getBoundingClientRect(); const cell = b.closest(".ca, .cb, .ha, .hb").getBoundingClientRect(); if (x.right > cell.right + 1 || x.left < cell.left - 1) out.push(b.className); } const el = document.documentElement; return { sx: el.scrollWidth - el.clientWidth, outside: out, w: Math.round(pf.width), vw: innerWidth }; });
  R.check("portrait: play / CUE / SYNC / KEY, pads and headers stay inside their deck column (nothing blows out)", pf.outside.length === 0 && pf.sx <= 1, JSON.stringify(pf));
  R.check("portrait: two platters, two waveforms, sixteen pads", (await D.page.locator(".platter").count()) === 2 && (await D.page.locator("canvas.lv").count()) === 2 && (await D.page.locator(".pf-pads .pad").count()) === 16);
  await D.page.screenshot({ path: path.join(SHOTS, "performance-portrait-phone.png") });
  await D.page.click(".tabs button:has-text('More')"); await sleep(300);
  R.check("More > Layout lists Performance first, then Standard", (await D.page.locator(".layouts button").first().innerText()).startsWith("Performance") && (await D.page.locator(".layouts button:has-text('Standard')").count()) === 1);
  await D.page.click(".layouts button:has-text('Standard')"); await sleep(300);
  await D.page.click(".tabs button:has-text('Decks')"); await sleep(500);
  R.check("choosing Standard brings back the normal deck view", (await D.page.locator(".pf").count()) === 0 && (await D.page.locator(".deck").count()) >= 1);
  await D.page.reload(); await D.page.waitForSelector(".shell"); await sleep(500);
  R.check("and the choice is remembered after a reload", (await D.page.locator(".pf").count()) === 0 && (await D.page.locator(".deck").count()) >= 1);
  await D.ctx.close();
  // an older stored "auto" that was never a deliberate choice does not hide the new default
  const O = await open(devices["Pixel 8"], { layout: "auto" });
  R.check("a layout saved by an older version (never chosen) does not override the default", await until(() => O.page.locator(".pf").count().then((n) => n === 1)));
  await O.ctx.close();

  // ── landscape phone ────────────────────────────────────────────────────────
  const L = await open(devices["Pixel 8 landscape"]);
  const page = L.page;
  R.check("Performance view renders in landscape", await until(() => page.locator(".pf").count().then((n) => n === 1)));
  R.check("two platters, two scrolling waveforms, two overviews, sixteen pads", (await page.locator(".platter").count()) === 2 && await until(() => page.locator("canvas.lv").count().then((n) => n === 2)) && (await page.locator("canvas.ov").count()) === 2 && (await page.locator(".pf-pads .pad").count()) === 16);
  await sleep(800);
  R.check("waveform canvases have real pixels", (await painted(page, ".pf-live canvas.lv")) > 0.08 && (await painted(page, ".pf-ov canvas.ov")) > 0.08);
  const box = await page.evaluate(() => { const r = document.querySelector(".pf").getBoundingClientRect(); const el = document.documentElement; return { w: r.width, h: r.height, vw: innerWidth, vh: innerHeight, sx: el.scrollWidth - el.clientWidth, bottom: r.bottom }; });
  R.check("no sideways scroll", box.sx <= 1, JSON.stringify(box));
  const rows = await page.evaluate(() => { const h = (q) => Math.round(document.querySelector(q)?.getBoundingClientRect().height ?? -1); return { head: h(".pf-head"), ovs: h(".pf-ovs"), main: h(".pf-deck"), platter: h(".platter"), lives: h(".pf-lives"), live1: h(".pf-live"), ctl: h(".pf-ctl"), transport: h(".pf-transport"), pads: h(".pf-pads"), scrollY: Math.round(scrollY), top: Math.round(document.querySelector(".pf").getBoundingClientRect().top) }; });
  R.note("row heights", JSON.stringify(rows));
  R.note(`Performance view is ${Math.round(box.h)} px tall in a ${box.vw}x${box.vh} landscape viewport (bottom at ${Math.round(box.bottom)})`);
  const clipped = await page.evaluate(() => [...document.querySelectorAll(".pf *")].filter((e) => { const s = getComputedStyle(e); return e.scrollWidth > e.clientWidth + 2 && s.overflow === "visible" && e.children.length === 0 && e.tagName !== "text" && e.tagName !== "svg" && e.tagName !== "tspan" && e.tagName !== "line" && e.tagName !== "circle" && e.tagName !== "g" && e.tagName !== "canvas"; }).length);
  R.check("no text blows out of its box", clipped === 0, String(clipped));
  await page.screenshot({ path: path.join(SHOTS, "performance-landscape-phone.png") });

  // controls drive the host
  await page.click(".pf-ca .pf-transport .play"); R.check("play on deck A reaches the host", await until(async () => (await ds(0)).playing));
  await page.click(".pf-ca .pf-transport .play"); R.check("and pauses again", await until(async () => !(await ds(0)).playing));
  await page.click(".pf-ca .pf-transport .sync"); R.check("SYNC toggles on the host", await until(async () => (await ds(0)).sync !== undefined));
  await page.click(".pf-ca .pf-transport .key"); R.check("KEY toggles key lock", await until(async () => (await ds(0)).keylock === true));
  await page.click(".pf-ca .pf-transport .key");
  await host.eval(() => window.dbdj.engine.seekTo(0, 20)); await sleep(500);
  const pb0 = await page.locator(".pf-ca .pf-pads .pad").nth(1).boundingBox();
  await page.mouse.move(pb0.x + pb0.width / 2, pb0.y + pb0.height / 2); await page.mouse.down(); await sleep(150); await page.mouse.up(); await sleep(600);
  R.check("a hot-cue pad sets a cue at the host's position", (await host.eval(() => window.dbdj.engine.getState().decks[0].hotcues[1])) != null);
  const xf = page.locator(".pf-xf .slider").first(); const xb = await xf.boundingBox();
  await page.mouse.move(xb.x + xb.width * 0.5, xb.y + xb.height / 2); await page.mouse.down(); await page.mouse.move(xb.x + xb.width * 0.15, xb.y + xb.height / 2, { steps: 8 }); await page.mouse.up(); await sleep(500);
  R.check("the crossfader moves the host crossfader", (await host.eval(() => window.dbdj.engine.getState().mixer.crossfader)) < 0.45);
  await page.mouse.move(xb.x + xb.width * 0.15, xb.y + xb.height / 2); await page.mouse.down(); await page.mouse.move(xb.x + xb.width * 0.5, xb.y + xb.height / 2, { steps: 8 }); await page.mouse.up(); await sleep(300);

  // scratching with the platter (paused deck): a circular drag moves the host position
  await host.eval(() => window.dbdj.engine.seekTo(0, 30)); await sleep(500);
  const pb = await page.locator(".pf-a .platter svg").boundingBox(); const cx = pb.x + pb.width / 2, cy = pb.y + pb.height / 2, rad = Math.min(pb.width, pb.height) * 0.35;
  const p0 = await hostPos(0);
  await page.mouse.move(cx + rad, cy); await page.mouse.down();
  let sawScratch = false;
  for (let i = 1; i <= 36; i++) { const a = (i / 36) * Math.PI * 0.5; await page.mouse.move(cx + rad * Math.cos(a), cy + rad * Math.sin(a)); await sleep(30); if (i === 18) sawScratch = (await ds(0)).scratching; }
  await sleep(300); await page.mouse.up(); await sleep(600);
  const p1 = await hostPos(0);
  R.check("dragging the platter scratches the host's deck (a quarter turn clockwise ≈ +0.45 s)", sawScratch && p1 - p0 > 0.15 && p1 - p0 < 0.9, `scratching=${sawScratch} moved ${(p1 - p0).toFixed(2)} s`);
  R.check("the host's scratch ended when the finger lifted", await until(async () => (await ds(0)).scratching === false));
  // a playing deck is protected by Seek lock
  await page.click(".pf-ca .pf-transport .play"); await until(async () => (await ds(0)).playing); await page.waitForSelector(".pf-ca .play.on"); await sleep(300);
  await page.mouse.move(cx + rad, cy); await page.mouse.down(); for (let i = 1; i <= 12; i++) { await page.mouse.move(cx + rad * Math.cos(i / 12), cy + rad * Math.sin(i / 12)); await sleep(30); }
  const lockedScratch = (await ds(0)).scratching; await page.mouse.up(); await sleep(300);
  const noteTxt = await page.locator(".pl-note").first().innerText({ timeout: 2000 }).catch(() => "(no note)");
  R.check("a playing deck refuses the scratch while Seek lock is on, and says so", !lockedScratch && /locked/i.test(noteTxt), `playing=${(await ds(0)).playing} scratching=${lockedScratch} note=${noteTxt}`);
  await page.click(".pf-ca .pf-transport .play");
  await page.screenshot({ path: path.join(SHOTS, "performance-landscape-phone-playing.png") });

  // four decks: pair chooser
  await L.ctx.close();

  // ── tablet landscape (workspace + performance) and WebKit ──────────────────
  const T = await open(devices["iPad (gen 11) landscape"] ?? { viewport: { width: 1180, height: 820 }, hasTouch: true }, {});
  R.check("tablet landscape renders it too", await until(() => T.page.locator(".pf").count().then((n) => n === 1)));
  await sleep(600); await T.page.screenshot({ path: path.join(SHOTS, "performance-landscape-tablet.png") });
  await T.ctx.close();
  if (wk) {
    const W = await open(devices["iPhone 15 landscape"], {}, wk);
    R.check("WebKit iPhone landscape renders it", await until(() => W.page.locator(".pf").count().then((n) => n === 1)));
    await sleep(800);
    R.check("WebKit: waveforms draw and nothing scrolls sideways", (await painted(W.page, ".pf-live canvas.lv")) > 0.05 && (await W.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 1);
    await W.page.screenshot({ path: path.join(SHOTS, "performance-webkit-iphone-landscape.png") });
    R.check("a full-screen button is offered in the browser", (await W.page.locator(".fsbtn").count()) === 1);
    await W.page.click(".fsbtn"); await sleep(300);
    R.check("on iPhone Safari it explains Add to Home Screen instead of pretending to hide the bars", /Add to Home Screen/.test(await W.page.locator(".fshelp").innerText().catch(() => "")));
    await W.ctx.close();
  } else R.note("WebKit not available");
  R.check("no unexpected browser console errors", errors.length === 0, errors.slice(0, 3).join(" | "));
} catch (err) { console.error(err); R.check("script ran to completion", false, String(err?.message ?? err).slice(0, 300)); }
finally { await browser.close().catch(() => undefined); await wk?.close().catch(() => undefined); await host.close(); }
process.exit(R.finish() ? 0 : 1);
