// Remote Audio Output regression against the REAL app (R2A behaviour, re-run for every remote phase). Headless Chromium
// phones, synthetic probe audio, the host's real LAN address. Measures the stream, not the room: latency excludes the
// phone's output hardware and is same-machine, NOT real Wi-Fi. Run: npm run build && npm run test:remote-audio
import { chromium, devices } from "playwright";
import { launchHost, makeReporter, pairPage, sleep, tab } from "./lib.mjs";

const R = makeReporter("Remote audio regression");
const until = async (fn, ms = 20000, step = 150) => { const t0 = Date.now(); for (;;) { try { const v = await fn(); if (v) return Date.now() - t0; } catch { /* retry */ } if (Date.now() - t0 > ms) return false; await sleep(step); } };
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; };
const BASELINE_R2A = { low: 62.5, balanced: 70.2, high: 150.6 }; // ms, measured on the R2A build (same machine, same method)

const host = await launchHost({ port: 8770, probes: true });
const browser = await chromium.launch();
try {
  const st = await host.enable();
  console.log("host", st.url);
  const ref = (re) => host.eval((r) => window.dbdj.library.getState().tracks.find((t) => new RegExp(r).test(t.ref)), re);
  const load = (deck, re) => host.eval(async ([d, r]) => { await window.dbdj.engine.loadTrack(d, window.dbdj.library.getState().tracks.find((t) => new RegExp(r).test(t.ref)), "manual"); }, [deck, re]);
  const gate = () => host.eval(() => window.dbdj.audio.hostGate.gain.value);
  const pos = () => host.eval(() => window.dbdj.audio.getPosition(0));
  const view = () => host.eval(() => { const v = window.dbdj.remote.audio.getView(); return { live: v.live, n: v.listeners.length, ls: v.listeners.map((l) => ({ client: l.client, status: l.status, quality: l.quality, source: l.source })) }; });
  void ref;
  await host.eval(async () => { await window.dbdj.audio.start?.(); });

  // host-side detector on the very tap the stream uses
  await host.eval(() => { const t = window.dbdj.audio.getRemoteTap("master"); const an = t.context.createAnalyser(); an.fftSize = 256; t.node.connect(an); const h = (window.__h = { on: [], rms: 0, prev: 0, acc: [] }); const buf = new Float32Array(256);
    setInterval(() => { an.getFloatTimeDomainData(buf); let pk = 0, s = 0; for (const v of buf) { const x = Math.abs(v); if (x > pk) pk = x; s += v * v; } h.rms = Math.sqrt(s / 256); const now = performance.timeOrigin + performance.now(); if (pk > 0.15 && h.prev < 0.03) h.on.push(now); h.prev = pk; h.acc.push(h.rms); if (h.acc.length > 400) h.acc.shift(); }, 2); });
  const detector = (page, name) => page.evaluate((n) => { if (window[n]) return 1; const ctx = new AudioContext(); const p = (window[n] = { on: [], rms: 0, prev: 0, stream: null, acc: [], quiet: 0, longestQuiet: 0, last: performance.now() }); const buf = new Float32Array(256);
    setInterval(() => { const el = document.querySelector("audio"); const st = el && el.srcObject; if (st && st !== p.stream) { p.stream = st; p.src = ctx.createMediaStreamSource(st); p.an = ctx.createAnalyser(); p.an.fftSize = 256; p.src.connect(p.an); ctx.resume(); }
      if (!p.an || !st) { p.rms = 0; return; } p.an.getFloatTimeDomainData(buf); let pk = 0, s = 0; for (const v of buf) { const x = Math.abs(v); if (x > pk) pk = x; s += v * v; } p.rms = Math.sqrt(s / 256);
      const t = performance.now(); if (p.rms < 0.002) p.quiet += t - p.last; else { p.longestQuiet = Math.max(p.longestQuiet, p.quiet); p.quiet = 0; } p.last = t;
      const now = performance.timeOrigin + performance.now(); if (pk > 0.15 && p.prev < 0.03) p.on.push(now); p.prev = pk; p.acc.push(p.rms); if (p.acc.length > 400) p.acc.shift(); }, 2); return 1; }, name);
  const avgH = async (ms = 700) => { await host.eval(() => { window.__h.acc.length = 0; }); await sleep(ms); return host.eval(() => { const a = window.__h.acc; return a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0; }); };
  const avgP = async (page, n, ms = 700) => { await page.evaluate((k) => { window[k].acc.length = 0; }, n); await sleep(ms); return page.evaluate((k) => { const a = window[k].acc; return a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0; }, n); };

  // ── phone 1 (Pixel 8 profile; Chromium's default autoplay rule needs a tap, like Safari) ──
  const ctx1 = await browser.newContext({ ...devices["Pixel 8"] }); const p1 = await ctx1.newPage();
  await pairPage(p1, await host.pairing("full"));
  await tab(p1, "Audio");
  const panel = (pg = p1) => pg.evaluate(() => document.querySelector(".audio-panel")?.innerText || "");
  R.check("audio is off by default and the phone says so", /turned off/i.test(await panel()), (await panel()).split("\n").slice(-1)[0]);
  await host.configure({ audio: { enabled: true } }); await sleep(800);
  R.check("enabled but the device is not allowed: the phone says to ask the host", /not allowed/i.test(await panel()));
  const dev1 = (await host.status()).devices.at(-1);
  await host.eval((id) => window.dbdjDesktop.remote.setDevice(id, { audio: "master" }), dev1.id); await sleep(800);
  R.check("master-only permission: Start is offered with just the master source", /Start listening/.test(await panel()) && (await p1.locator(".audio-panel select").first().locator("option").count()) === 1);
  await host.eval((id) => window.dbdjDesktop.remote.setDevice(id, { audio: "all" }), dev1.id); await sleep(800);
  R.check("'all sources' offers master, CUE mix and every deck", (await p1.locator(".audio-panel select").first().locator("option").count()) >= 4);

  await load(0, "Steady Tone"); await sleep(3000);
  await host.eval(() => { window.dbdj.bus.send("mixer.channel1.volume", 1, "ui"); window.dbdj.bus.send("mixer.master.level", 0.6, "ui"); window.dbdj.bus.send("deck1.play", 1, "ui"); }); await sleep(1200);
  const perf0 = await host.eval(() => { const p = window.dbdj.audio.getPerformance(); return { stalls: p.clockStalls, underruns: p.playbackStats?.underrunEvents ?? null }; });
  await detector(p1, "__p");
  await p1.locator("button:has-text('Start listening')").first().click();
  R.check("one tap reaches Live under the browser's autoplay rule", (await until(() => p1.evaluate(() => /Live/.test(document.querySelector(".audio-panel .pill")?.textContent || "")), 20000)) !== false);
  R.check("the <audio> element is really playing", (await until(() => p1.evaluate(() => { const e = document.querySelector("audio"); return !!e && !e.paused && !!e.srcObject; }), 5000)) !== false);
  await sleep(1500);
  const hostRms = await avgH(), phoneRms = await avgP(p1, "__p");
  R.check("the stream carries the host mix, at the host's level (±25%)", phoneRms > 0.05 && Math.abs(phoneRms / hostRms - 1) < 0.25, `host ${hostRms.toFixed(3)} · phone ${phoneRms.toFixed(3)} · ratio ${(phoneRms / hostRms).toFixed(2)}`);
  R.check("the desktop shows one live listener on the master mix", JSON.stringify(await view()).includes('"live":1') && (await view()).ls[0].source === "master");

  await host.eval(() => window.dbdj.bus.send("mixer.channel1.volume", 0.3, "ui")); await sleep(1000);
  const lowered = await avgP(p1, "__p");
  R.check("lowering the channel fader lowers the streamed level", lowered < phoneRms * 0.6, `${phoneRms.toFixed(3)} → ${lowered.toFixed(3)}`);
  await host.eval(() => window.dbdj.bus.send("mixer.channel1.volume", 1, "ui")); await sleep(800);

  // phone volume and mute are local
  const master0 = await host.eval(() => window.dbdj.engine.getState().mixer.masterLevel);
  await p1.locator(".audio-panel input[type=range]").first().evaluate((el) => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; set.call(el, "0.2"); el.dispatchEvent(new Event("input", { bubbles: true })); });
  await sleep(500);
  const elVol = await p1.evaluate(() => document.querySelector("audio").volume);
  await p1.locator(".audio-panel button:has-text('Mute')").first().click(); await sleep(500);
  const mutedEl = await p1.locator(".audio-panel button:has-text('Unmute')").count() > 0 && await p1.evaluate(() => document.querySelector("audio").volume === 0), hostAfter = await avgH(), master1 = await host.eval(() => window.dbdj.engine.getState().mixer.masterLevel);
  R.check("phone volume and mute change only that device; the host master level is untouched", Math.abs(elVol - 0.2) < 0.02 && master1 === master0 && mutedEl === true && hostAfter > 0.05, `element volume ${elVol} · host master ${master0}→${master1} · element muted ${mutedEl} · host rms ${hostAfter.toFixed(3)}`);
  await p1.locator(".audio-panel button:has-text('Unmute')").first().click(); await p1.locator(".audio-panel input[type=range]").first().evaluate((el) => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; set.call(el, "1"); el.dispatchEvent(new Event("input", { bubbles: true })); }); await sleep(500);

  // sources
  const pick = (v) => p1.locator(".audio-panel select").first().selectOption(v);
  await host.eval(() => { window.dbdj.bus.send("mixer.headphone.mix", 0, "ui"); window.dbdj.bus.send("mixer.channel1.volume", 0, "ui"); }); // headphone knob fully on CUE, channel fader down: the master mix is silent
  await pick("cue"); await sleep(1200);
  const cueQuiet = await avgP(p1, "__p");
  await host.eval(() => window.dbdj.bus.send("mixer.channel1.cue", 1, "ui")); await sleep(1200);
  const cueLoud = await avgP(p1, "__p");
  await host.eval(() => { window.dbdj.bus.send("mixer.channel1.cue", 0, "ui"); window.dbdj.bus.send("mixer.channel1.volume", 1, "ui"); });
  R.check("CUE mix source: silent until a deck is cued (PFL), then carries it", cueQuiet < 0.005 && cueLoud > 0.03, `${cueQuiet.toFixed(4)} → ${cueLoud.toFixed(3)}`);
  await pick("deck0"); await sleep(1200); const deckA = await avgP(p1, "__p");
  await pick("deck1"); await sleep(1200); const deckB = await avgP(p1, "__p");
  R.check("Deck A source streams the deck; empty Deck B is silent", deckA > 0.05 && deckB < 0.005, `A ${deckA.toFixed(3)} · B ${deckB.toFixed(4)}`);
  await pick("master"); await sleep(800);

  // two listeners
  const ctx2 = await browser.newContext({ ...devices["Pixel 7"] }); const p2 = await ctx2.newPage();
  await pairPage(p2, await host.pairing("full"));
  const dev2 = (await host.status()).devices.at(-1);
  await host.eval((id) => window.dbdjDesktop.remote.setDevice(id, { audio: "all" }), dev2.id);
  await tab(p2, "Audio"); await detector(p2, "__p2");
  await p2.locator("button:has-text('Start listening')").first().click();
  R.check("a second device listens at the same time (two live listeners)", (await until(async () => (await view()).live === 2, 20000)) !== false);
  await sleep(1500);
  const a1 = await avgP(p1, "__p"), a2 = await avgP(p2, "__p2");
  R.check("both receive audio", a1 > 0.05 && a2 > 0.05, `${a1.toFixed(3)} / ${a2.toFixed(3)}`);
  await p2.locator("button:has-text('Stop listening')").first().click(); await sleep(1500);
  R.check("one listener leaving does not interrupt the other or the host deck", (await view()).n === 1 && (await avgP(p1, "__p")) > 0.05 && (await pos()) > 0);
  await ctx2.close();

  // output modes and fallbacks
  await host.configure({ audio: { mode: "remote", fallback: "host" } }); await sleep(800);
  const gMuted = await gate(); const ph = await avgP(p1, "__p");
  R.check("Remote only: host speakers muted while the stream keeps its level and the deck plays", gMuted < 0.01 && ph > 0.05, `gate ${gMuted.toFixed(2)} · phone ${ph.toFixed(3)}`);
  await p1.locator("button:has-text('Stop listening')").first().click(); await sleep(1300);
  R.check("Remote only + 'speakers on': the last listener leaving restores the host speakers", (await gate()) > 0.99);
  await host.configure({ audio: { fallback: "muted" } }); await sleep(500);
  R.check("…and with 'stay muted' the host stays silent", (await gate()) < 0.01);
  await host.configure({ audio: { mode: "host", fallback: "host" } }); await sleep(700);
  R.check("Host only again: speakers on", (await gate()) > 0.99);
  await p1.locator("button:has-text('Start listening')").first().click(); await until(async () => (await view()).live === 1, 15000); await sleep(600);
  await host.configure({ audio: { mode: "both", hostDelayMs: 120 } }); await sleep(900);
  const ds = await host.eval(() => ({ delay: window.dbdj.audio.hostDelay ? window.dbdj.audio.hostDelay.delayTime.value : 0, gate: window.dbdj.audio.hostGate.gain.value }));
  R.check("Host + remote with host delay: both play, the host path carries the delay", ds.gate > 0.99 && Math.abs(ds.delay - 0.12) < 0.01, JSON.stringify(ds));
  await host.configure({ audio: { mode: "host" } }); await sleep(800);
  R.check("leaving Host + remote removes the delay (default: no delay in the path)", (await host.eval(() => window.dbdj.audio.hostOut.delayMs)) === 0);

  // latency per preset (click train; same machine, excludes phone output hardware)
  await host.eval(() => window.dbdj.bus.send("deck1.play", 1, "ui")); await sleep(400);
  await load(0, "Click Train"); await sleep(3000);
  await host.configure({ audio: { mode: "remote" } });
  await host.eval(() => window.dbdj.bus.send("deck1.play", 1, "ui")); await sleep(800);
  const lat = {};
  for (const q of ["low", "balanced", "high"]) {
    await p1.locator(".audio-panel select").nth(1).selectOption(q);
    await until(async () => { const v = await view(); return v.ls[0]?.quality === q && v.ls[0]?.status === "live"; }, 25000);
    await sleep(3000);
    await p1.evaluate(() => { window.__p.on.length = 0; }); await host.eval(() => { window.__h.on.length = 0; });
    await sleep(28000);
    const hs = await host.eval(() => window.__h.on), ps = await p1.evaluate(() => window.__p.on);
    const d = []; for (const h of hs) { const p = ps.find((x) => x > h - 5 && x < h + 1500); if (p !== undefined) d.push(p - h); }
    const v = await host.eval(() => { const l = window.dbdj.remote.audio.getView().listeners[0]; return { est: l.latencyMs, rtt: l.rttMs, jitterBuf: l.phoneJitterMs }; });
    lat[q] = { n: d.length, median: median(d), min: Math.min(...d), max: Math.max(...d), ...v };
    console.log("LAT", q, JSON.stringify(lat[q]));
  }
  R.check("latency measured for all three presets (≥6 click pairs each)", Object.values(lat).every((l) => l.n >= 6), Object.entries(lat).map(([q, l]) => `${q}: ${l.median?.toFixed(1)} ms`).join(" · "));
  R.check("Low latency is not slower than High quality", lat.low.median <= lat.high.median + 15);
  R.check("no material latency regression against the R2A baseline (62.5 / 70.2 / 150.6 ms; +40 ms allowed for machine load)", ["low", "balanced", "high"].every((q) => lat[q].median !== null && lat[q].median <= BASELINE_R2A[q] + 40), Object.entries(lat).map(([q, l]) => `${q} ${l.median?.toFixed(1)} vs ${BASELINE_R2A[q]}`).join(" · "));

  // Auto DJ transition while streaming: no dropout in the stream
  await host.eval(() => window.dbdj.bus.send("deck1.play", 1, "ui")); await sleep(500);
  await host.configure({ audio: { mode: "host" } });
  await pick("master"); await sleep(500);
  await tab(p1, "Auto DJ");
  const pl = p1.locator("select[aria-label='Playlist to start from']");
  await pl.selectOption({ label: /R21 test/.test(await pl.innerText()) ? (await pl.locator("option").allInnerTexts()).find((t) => /R21 test/.test(t)) : "" }).catch(() => undefined);
  await p1.locator("button.primary:has-text('Start')").first().click();
  await until(async () => (await host.eval(() => window.dbdj.engine.getState().decks[0].playing || window.dbdj.engine.getState().decks[1].playing)), 25000);
  await sleep(6000);
  await p1.evaluate(() => { window.__p.longestQuiet = 0; window.__p.quiet = 0; });
  const skip = p1.locator("button:has-text('Skip to next')");
  if (await skip.count()) { await skip.first().click(); await sleep(16000); }
  const quiet = await p1.evaluate(() => window.__p.longestQuiet);
  R.check("Auto DJ skip + transition while streaming: no silent gap in the stream", quiet < 250, `longest silence ${Math.round(quiet)} ms`);
  await host.eval(() => window.dbdj.remote ? 0 : 0);
  const perf1 = await host.eval(() => { const p = window.dbdj.audio.getPerformance(); return { stalls: p.clockStalls, underruns: p.playbackStats?.underrunEvents ?? null }; });
  R.check("no new audio-clock stalls or playback underruns during the whole run", perf1.stalls === perf0.stalls && (perf1.underruns === null || perf1.underruns === perf0.underruns), `stalls ${perf0.stalls}→${perf1.stalls}, underruns ${perf0.underruns}→${perf1.underruns}`);
  await host.configure({ audio: { enabled: false } }); await sleep(1500);
  R.check("turning streaming off ends the stream and restores the host speakers", (await view()).n === 0 && (await gate()) > 0.99);
  await ctx1.close();
} catch (err) { R.check("run completed without an exception", false, String(err).slice(0, 300)); }
finally { await browser.close(); await host.close(); }
process.exit(R.finish() ? 0 : 1);
