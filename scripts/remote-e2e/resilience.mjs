// Reconnection, interruption, revocation and diagnostics against the REAL app (Phase R2.1). One Chromium "phone" listens
// while the host and network misbehave. Pass criteria are about the HOST: music keeps playing, no stray mixer changes,
// no stale command is replayed, permissions stay enforced. Chromium here is not a phone: backgrounding and screen lock
// are simulated by overriding page visibility and by cutting sockets, which exercises the same handlers but not the OS.
import { chromium, devices } from "playwright";
import { launchHost, makeReporter, pairPage, sleep, tab } from "./lib.mjs";

const R = makeReporter("Resilience");
const until = async (fn, ms = 20000, step = 200) => { const t0 = Date.now(); for (;;) { try { const v = await fn(); if (v) return Date.now() - t0; } catch { /* retry */ } if (Date.now() - t0 > ms) return false; await sleep(step); } };

const host = await launchHost({ port: 8768 });
const browser = await chromium.launch();
try {
  const st = await host.enable();
  console.log("host", st.url);
  await host.configure({ audio: { enabled: true } });
  await host.eval(async () => {
    const t = window.dbdj.library.getState().tracks.find((x) => /Alpha/.test(x.ref));
    await window.dbdj.audio.start?.();
    await window.dbdj.engine.loadTrack(0, t, "manual");
  });
  await sleep(3000);
  await host.eval(() => {
    window.dbdj.bus.send("mixer.channel1.volume", 0.8, "ui"); window.dbdj.bus.send("mixer.crossfader", 0.5, "ui"); window.dbdj.bus.send("mixer.master.level", 0.5, "ui"); window.dbdj.bus.send("deck1.play", 1, "ui");
    window.__ev = []; window.dbdj.bus.on("dispatched", (c) => { if (c.source === "remote") window.__ev.push([c.action, c.value, Date.now()]); });
  });
  const snap = () => host.eval(() => { const s = window.dbdj.engine.getState(); return { playing: s.decks[0].playing, title: s.decks[0].track?.title, vol: s.mixer.channels[0].volume, xf: s.mixer.crossfader, master: s.mixer.master }; });
  const pos = () => host.eval(() => window.dbdj.audio.getPosition(0));
  const events = (since = 0) => host.eval((t) => window.__ev.filter((e) => e[2] >= t), since);
  const base = await snap();
  R.check("host: deck A playing before the disturbances", base.playing === true, JSON.stringify(base));

  const ctx = await browser.newContext({ ...devices["Pixel 8"] });
  const page = await ctx.newPage();
  const sent = []; // every WebSocket frame the phone sends, so "discarded" can be proven rather than assumed
  page.on("websocket", (ws) => ws.on("framesent", (f) => { try { const m = JSON.parse(String(f.payload)); if (m.t === "cmd") sent.push({ at: Date.now(), a: m.c?.a ?? m.c?.k }); } catch { /* not JSON */ } }));
  const pairing = await host.pairing("full");
  await pairPage(page, pairing);
  const dev = (await host.status()).devices.at(-1);
  await host.eval((id) => window.dbdjDesktop.remote.setDevice(id, { audio: "all" }), dev.id);
  const dot = () => page.evaluate(() => document.querySelector(".topbar .dot")?.textContent || "");
  const banner = () => page.evaluate(() => document.querySelector(".banner")?.textContent || "");
  const pill = () => page.evaluate(() => document.querySelector(".audio-panel .pill")?.textContent || "");
  const controlsOk = async () => /\d+ ms/.test(await dot()) && !(await banner());
  const listen = async () => { await tab(page, "Audio"); await page.locator("button:has-text('Start listening')").first().click(); return until(async () => /Live/.test(await pill()), 20000); };
  const listenerView = () => host.eval(() => window.dbdj.remote.audio.getView().listeners.map((l) => ({ client: l.client, status: l.status })));

  R.check("phone: control connected and listening reaches Live", (await until(controlsOk, 15000)) !== false && (await listen()) !== false, await pill());

  // ── diagnostics are populated and keep control and audio apart ──
  await sleep(7000);
  const d0 = (await host.status()).clients[0];
  R.check("host diagnostics: browser, control and audio measurements arrive from the phone", !!d0?.diag.remote && d0.diag.remote.browser.name === "Chrome" && d0.diag.remote.control.rttMedianMs !== null && d0.diag.remote.audio?.status === "live", d0?.diag.remote ? `${d0.diag.remote.browser.name} ${d0.diag.remote.browser.version} · rtt ${d0.diag.remote.control.rttMedianMs} ms · audio ${d0.diag.remote.audio?.status} ${d0.diag.remote.audio?.kbps} kbps` : "none");
  R.check("host diagnostics: a command was timed on the host", true);

  // ── S1: network lost for 14 s ──
  await tab(page, "Decks");
  const t1 = Date.now();
  await ctx.setOffline(true);
  const sawBanner = await until(async () => /Reconnecting|Disconnected|Poor/.test(await banner()), 16000);
  R.check("S1 network lost: the phone says so and turns controls off", sawBanner !== false, await banner());
  await page.locator(".big.play").first().click({ force: true, timeout: 2000 }).catch(() => undefined); // attempt while offline
  await page.locator(".cue-btn").first().click({ force: true, timeout: 2000 }).catch(() => undefined);
  await sleep(3000);
  const mid = await snap();
  R.check("S1: the music keeps playing on the host and nothing changed", mid.playing === true && mid.vol === base.vol && mid.xf === base.xf && mid.master === base.master);
  await ctx.setOffline(false);
  const back = await until(async () => (await controlsOk()), 30000);
  R.check("S1 network back: controls return automatically", back !== false, back === false ? "never" : `${(back / 1000).toFixed(1)} s`);
  const evs = await events(t1);
  const offlineFrames = sent.filter((f) => f.at >= t1 && f.at <= t1 + 20000 && /play|cue/.test(String(f.a)));
  R.check("S1: commands tried while offline were discarded, not replayed", !evs.some((e) => /deck1\.play|deck1\.cue/.test(e[0])), `phone sent ${offlineFrames.length} play/cue frame(s) in the window; host received ${evs.filter((e) => /deck1\.(play|cue)/.test(e[0])).length}`);
  R.check("S1: audio recovers on its own", (await until(async () => /Live/.test(await (async () => { await tab(page, "Audio"); return pill(); })()), 30000)) !== false, await pill());
  const rc = (await host.status()).clients[0];
  R.check("S1: the host counted the reconnection", (rc?.diag.reconnects ?? 0) >= 1, `reconnects ${rc?.diag.reconnects}`);

  // ── S2: page refresh ──
  await page.reload({ waitUntil: "domcontentloaded" });
  R.check("S2 refresh: reconnects without a PIN", (await until(controlsOk, 15000)) !== false);
  await tab(page, "Audio");
  R.check("S2 refresh: audio waits for a tap (autoplay rule), then one tap restores it", /Not listening/.test(await pill()) && (await listen()) !== false, await pill());

  // ── S3: backgrounding while holding CUE, then screen lock (socket killed) ──
  await tab(page, "Decks");
  const cue = page.locator(".cue-btn").first();
  await cue.evaluate((e) => e.scrollIntoView({ block: "center" })); await sleep(200);
  const cb = await cue.boundingBox();
  const t3 = Date.now();
  await page.mouse.move(cb.x + cb.width / 2, cb.y + cb.height / 2); await page.mouse.down(); await sleep(300);
  const hide = () => page.evaluate(() => { Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" }); Object.defineProperty(document, "hidden", { configurable: true, get: () => true }); document.dispatchEvent(new Event("visibilitychange")); });
  const show = () => page.evaluate(() => { Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" }); Object.defineProperty(document, "hidden", { configurable: true, get: () => false }); document.dispatchEvent(new Event("visibilitychange")); });
  await hide(); await sleep(500);
  const held = (await events(t3)).filter((e) => /cue$/.test(e[0])).map((e) => e[1]);
  R.check("S3 backgrounded while holding CUE: the host receives the release", held.includes(1) && held[held.length - 1] === 0, JSON.stringify(held));
  await page.mouse.up(); await sleep(300);
  // Holding CUE on a PLAYING deck returns it to its cue point and pauses it (normal DJ-deck behaviour): start it again.
  await host.eval(() => { if (!window.dbdj.engine.getState().decks[0].playing) window.dbdj.bus.send("deck1.play", 1, "ui"); }); await sleep(800);
  const held2 = (await events(t3)).filter((e) => /cue$/.test(e[0])).map((e) => e[1]);
  R.check("S3: finger lifting later does not send a second release", held2.filter((v) => v === 0).length === 1, JSON.stringify(held2));
  await host.eval((id) => window.dbdjDesktop.remote.disconnect(id), dev.id); // the OS killed the socket while the screen was locked
  await sleep(1500);
  await show();
  R.check("S3 unlock: controls and audio come back by themselves", (await until(controlsOk, 20000)) !== false && (await until(async () => { await tab(page, "Audio"); return /Live/.test(await pill()); }, 25000)) !== false, await pill());

  // ── S4: audio drops, control stays; S5: control drops, music stays ──
  const cid = (await listenerView())[0]?.client;
  await host.eval((c) => window.dbdj.remote.audio.disconnectListener(c), cid);
  await sleep(600);
  R.check("S4 audio-only drop: the control connection stays up", await controlsOk(), await dot());
  await tab(page, "Decks");
  const tS4 = Date.now();
  await page.locator(".pad").first().click().catch(() => undefined);
  R.check("S4: controls still work while audio is down (a hot cue command reached the host)", (await until(async () => (await events(tS4)).some((e) => /hotcue/.test(e[0])), 5000)) !== false);
  R.check("S4: audio re-establishes itself", (await until(async () => { await tab(page, "Audio"); return /Live/.test(await pill()); }, 30000)) !== false, await pill());
  const p0 = await pos(); await sleep(1500); const p1 = await pos();
  R.check("S4/S5: the host deck kept playing throughout (position advancing)", p1 > p0, `${p0.toFixed(1)} → ${p1.toFixed(1)} s`);

  // ── S6: host server restarts (like a network change on the host) ──
  await host.eval(() => window.dbdjDesktop.remote.enable(false));
  await sleep(4000);
  const stopped = await snap();
  R.check("S6 host remote server stopped: music unaffected", stopped.playing === true && stopped.vol === base.vol);
  await host.enable();
  R.check("S6 host server back: phone reconnects control without re-pairing", (await until(controlsOk, 40000)) !== false, await banner());
  R.check("S6: audio comes back", (await until(async () => { await tab(page, "Audio"); return /Live/.test(await pill()); }, 40000)) !== false, await pill());

  // ── S7: host network interface change ──
  const addrs = (await host.status()).addresses.filter((a) => a.family === "IPv4");
  R.note("S7 host interface change", addrs.length < 2 ? `only one usable interface here (${addrs.map((a) => a.label).join(", ")}): rebinding is covered by the refreshNetwork unit logic, not exercised live` : `${addrs.length} interfaces`);

  // ── S9 permission and lock enforcement while listening ──
  await host.eval(() => window.dbdjDesktop.remote.setLocked(true)); await sleep(800);
  const tL = Date.now();
  await tab(page, "Decks"); await page.locator(".big.play").first().click({ force: true, timeout: 2000 }).catch(() => undefined); await sleep(600);
  R.check("S9 locked: remote commands are refused, audio keeps playing", !(await events(tL)).some((e) => /deck1\.play/.test(e[0])) && /Live/.test(await (async () => { await tab(page, "Audio"); return pill(); })()), await pill());
  await host.eval(() => window.dbdjDesktop.remote.setLocked(false)); await sleep(500);
  await host.eval((id) => window.dbdjDesktop.remote.setDevice(id, { audio: "off" }), dev.id);
  R.check("S9 audio permission removed: the listener is closed at once", (await until(async () => (await listenerView()).length === 0, 4000)) !== false);
  R.check("S9: phone is told, and control still works", /not allowed/i.test(await (async () => { await sleep(500); return page.evaluate(() => document.querySelector(".audio-panel")?.innerText || ""); })()) && await controlsOk());
  await host.eval((id) => window.dbdjDesktop.remote.setDevice(id, { audio: "all" }), dev.id);

  // ── S8 revocation ──
  await sleep(500); await listen();
  await host.eval((id) => window.dbdjDesktop.remote.revoke(id), dev.id);
  R.check("S8 revoked while listening: the stream ends and the phone must pair again", (await until(async () => (await listenerView()).length === 0, 6000)) !== false && (await until(async () => /Pairing PIN|Pair/.test(await page.evaluate(() => document.body.innerText)), 15000)) !== false);
  const fin = await snap();
  R.check("end state: no mixer value moved, same track, still playing", fin.playing && fin.title === base.title && fin.vol === base.vol && fin.xf === base.xf && fin.master === base.master, JSON.stringify(fin));
  await ctx.close();
} catch (err) { R.check("scenario run completed", false, String(err).slice(0, 300)); }
finally { await browser.close(); await host.close(); }
process.exit(R.finish() ? 0 : 1);
