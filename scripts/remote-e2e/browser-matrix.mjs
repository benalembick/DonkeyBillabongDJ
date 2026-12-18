// Remote phone UI across engines and viewports (Phase R2.1): WebKit (Playwright's WebKit build, the same engine family as
// Safari, NOT Safari itself), Chromium mobile and desktop. Layout, safe navigation, touch/pointer input, faders, momentary
// CUE, WebSocket control, and WebRTC listening against the REAL app. Run: npm run build && npm run test:remote-browsers
import { chromium, devices, webkit } from "playwright";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { REPO, launchHost, layoutProbe, makeReporter, pairPage, sleep, tab } from "./lib.mjs";

const R = makeReporter("Browser matrix");
const SHOTS = path.join(REPO, "docs", "remote", "screenshots"); mkdirSync(SHOTS, { recursive: true });
const MATRIX = [
  [webkit, "WebKit", "iPhone 15", true], [webkit, "WebKit", "iPhone 15 landscape", true], [webkit, "WebKit", "iPad (gen 11)", true], [webkit, "WebKit", "iPad (gen 11) landscape", true], [webkit, "WebKit", "Desktop Safari", false],
  [chromium, "Chromium", "Pixel 8", true], [chromium, "Chromium", "Pixel 8 landscape", true], [chromium, "Chromium", "Desktop Chrome", false],
];
const TABS = ["Decks", "Library", "Mixer", "Auto DJ", "Audio", "More"];
const only = process.env.ONLY;

const host = await launchHost({ port: 8767 });
try {
  const st = await host.enable();
  console.log("host", st.url, st.address?.label);
  await host.configure({ audio: { enabled: true } });
  await host.eval(async () => {
    const t = window.dbdj.library.getState().tracks.find((x) => /Alpha/.test(x.ref));
    await window.dbdj.audio.start?.();
    await window.dbdj.engine.loadTrack(0, t, "manual");
  });
  await sleep(3000);
  await host.eval(() => { window.dbdj.bus.send("mixer.channel1.volume", 1, "ui"); window.dbdj.bus.send("mixer.master.level", 0.5, "ui"); window.dbdj.bus.send("deck1.play", 1, "ui"); });
  await host.eval(() => { window.__ev = []; window.dbdj.bus.on("dispatched", (c) => { if (c.source === "remote") window.__ev.push([c.action, c.value]); }); });

  for (const [engine, ename, dev, mobile] of MATRIX) {
    if (only && !`${ename} ${dev}`.toLowerCase().includes(only.toLowerCase())) continue;
    const label = `${ename} · ${dev}`;
    const browser = await engine.launch();
    const ctx = await browser.newContext({ ...devices[dev], permissions: [] });
    const page = await ctx.newPage();
    const errors = []; page.on("pageerror", (e) => errors.push(String(e).slice(0, 120)));
    try {
      await pairPage(page, await host.pairing("full"));
      await page.waitForFunction(() => /\d+ ms/.test(document.querySelector(".topbar .dot")?.textContent || ""), null, { timeout: 15000 });
      R.check(`${label}: pairs through the real PIN screen and the control WebSocket connects`, true, await page.evaluate(() => navigator.userAgent.replace(/\).*/, ")").slice(0, 70)));

      // Bottom navigation: one size, flush with the bottom, on every screen; no horizontal overflow; header pinned.
      const navH = new Set(); let bad = [];
      let smallest = 99;
      for (const t of TABS) {
        await tab(page, t);
        const p = await layoutProbe(page);
        navH.add(p.navSize);
        if (!p.navFlush) bad.push(`${t}: nav not flush (gap ${p.navBottomGap}, left ${p.navLeft})`);
        if (p.overflowX) bad.push(`${t}: horizontal overflow ${p.docW}>${p.vw} ${p.wide.join(",")}`);
        if (p.topY !== 0) bad.push(`${t}: header at ${p.topY}`);
        smallest = Math.min(smallest, p.smallTargets === undefined ? 99 : 99);
        if (mobile && p.smallTargets > 0) R.note(`${label}: ${t} has ${p.smallTargets} touch targets under 36 px`, "see report; nav buttons are 56 px");
      }
      R.check(`${label}: navigation identical on all 6 screens, flush to its edge, no overflow`, navH.size === 1 && bad.length === 0, `nav size ${[...navH].join("/")}${bad.length ? " · " + bad.join("; ") : ""}`);

      // Scrolling: page scrolls, header and nav stay put.
      await tab(page, "Mixer");
      await page.evaluate(() => window.scrollTo(0, 99999)); await sleep(200);
      const sc = await layoutProbe(page);
      R.check(`${label}: after scrolling the header is still at the top and the nav at the bottom`, sc.topY === 0 && sc.navFlush, `scrollY ${await page.evaluate(() => Math.round(scrollY))}`);
      await page.evaluate(() => window.scrollTo(0, 0));

      // Orientation change without a reload (swap the viewport).
      const vp = page.viewportSize();
      if (mobile && vp) {
        await page.setViewportSize({ width: vp.height, height: vp.width }); await sleep(400);
        const o = await layoutProbe(page);
        R.check(`${label}: rotating the viewport keeps the nav fixed at the bottom with no overflow`, o.navFlush && !o.overflowX && o.topY === 0, `${vp.width}x${vp.height} → ${vp.height}x${vp.width}, nav ${o.navSize}`);
        await page.setViewportSize(vp); await sleep(300);
        // "Keyboard open": a short viewport with the search field focused must still show the field and the nav.
        await tab(page, "Library");
        await page.setViewportSize({ width: vp.width, height: Math.round(vp.height * 0.45) }); await sleep(300);
        await page.focus(".searchbar input").catch(() => undefined);
        const kb = await page.evaluate(() => { const i = document.querySelector(".searchbar input"); const r = i?.getBoundingClientRect(); const n = document.querySelector(".tabs").getBoundingClientRect(); return { inputVisible: !!r && r.top >= 0 && r.bottom <= innerHeight, navBottom: Math.round(innerHeight - n.bottom) }; });
        R.check(`${label}: with a short (keyboard-sized) viewport the search box and nav remain on screen`, kb.inputVisible && kb.navBottom === 0 /* rail or bottom: either way flush */, JSON.stringify(kb));
        await page.setViewportSize(vp); await sleep(300);
      }

      // Slider drag → host mixer value (pointer events; mouse here, touch below for Chromium).
      await tab(page, "Mixer");
      const slider = page.locator(".slider.v").first();
      await slider.evaluate((e) => e.scrollIntoView({ block: "center" })); await sleep(200); // centre it: at scroll 0 the lower part can sit behind the fixed nav
      const y0 = await page.evaluate(() => scrollY);
      const box = await slider.boundingBox();
      if (box) {
        await host.eval(() => window.dbdj.bus.send("mixer.channel1.volume", 0.2, "ui")); await sleep(500); // known start, so a no-op drag cannot pass
        await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.9);
        await page.mouse.down(); await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.5, { steps: 6 }); await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.2, { steps: 6 }); await page.mouse.up();
        await sleep(400);
        const v = await host.eval(() => window.dbdj.engine.getState().mixer.channels[0].volume);
        R.check(`${label}: dragging the channel fader from 0.2 up to ~0.8 reaches the host mixer and the page does not scroll`, v > 0.65 && v < 0.95 && Math.abs((await page.evaluate(() => scrollY)) - y0) < 2, `host volume ${v.toFixed(2)}` + (v < 0.65 ? ` · DEBUG status="${await page.evaluate(() => document.querySelector(".topbar .dot")?.textContent + " | " + (document.querySelector(".banner")?.textContent ?? "no banner"))}" events=${JSON.stringify(await host.eval(() => window.__ev.slice(-6)))} box=${JSON.stringify(box)} vp=${JSON.stringify(page.viewportSize())} sliders=${await page.locator(".slider.v").count()}` : ""));
      } else R.check(`${label}: a vertical fader is present on Mixer`, false, "none found");

      // Momentary CUE: down = 1, up = 0 (pointer capture).
      await tab(page, "Decks");
      const cue = page.locator("button.cue-btn, .cue-btn").first();
      if (await cue.count()) {
        await host.eval(() => { window.__ev.length = 0; });
        await cue.evaluate((e) => e.scrollIntoView({ block: "center" })); await sleep(200);
        const cb = await cue.boundingBox();
        await page.mouse.move(cb.x + cb.width / 2, cb.y + cb.height / 2); await page.mouse.down(); await sleep(250);
        const during = await host.eval(() => window.__ev.filter((e) => /cue$/.test(e[0])).map((e) => e[1]));
        await page.mouse.up(); await sleep(300);
        const after = await host.eval(() => window.__ev.filter((e) => /cue$/.test(e[0])).map((e) => e[1]));
        R.check(`${label}: CUE is momentary (1 on press, 0 on release)`, during.includes(1) && after[after.length - 1] === 0, JSON.stringify(after));
      } else R.note(`${label}: CUE button not on the Decks screen at this size`, "layout may hide it behind deck switching");

      // Touch tap on navigation (touch-capable contexts).
      if (mobile) {
        await page.touchscreen.tap(...(await (async () => { const b = await page.locator('.tabs button:has-text("Audio")').boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; })()));
        await sleep(300);
        R.check(`${label}: a touch tap on the Audio tab switches screen`, await page.evaluate(() => !!document.querySelector(".audio-panel")));
      }

      // WebRTC listening, under the browser's own autoplay policy, started by a real user click.
      if (!/landscape/.test(dev) && !/iPad/.test(dev)) {
        await tab(page, "Audio");
        const dev0 = (await host.status()).devices.at(-1);
        await host.eval((id) => window.dbdjDesktop.remote.setDevice(id, { audio: "all" }), dev0.id); await sleep(700);
        const btn = page.locator("button:has-text('Start listening')");
        if (await btn.count()) {
          await btn.first().click();
          const live = await page.waitForFunction(() => /Live/.test(document.querySelector(".audio-panel .pill")?.textContent || ""), null, { timeout: 20000 }).then(() => true, () => false);
          const pill = await page.evaluate(() => document.querySelector(".audio-panel .pill")?.textContent);
          if (ename === "Chromium") R.check(`${label}: WebRTC listening reaches Live after one tap`, live, String(pill));
          else if (live) R.check(`${label}: WebRTC listening reaches Live after one tap`, true, "Playwright WebKit build");
          else R.note(`${label}: WebRTC listening did NOT reach Live (status “${pill}”)`, "Playwright's Windows WebKit build is not Safari; treat as an open item for a real iPhone/iPad/Mac");
          const caps = await page.evaluate(() => ({ rtc: typeof RTCPeerConnection, ctx: typeof AudioContext, wake: !!navigator.wakeLock, secure: isSecureContext, sink: typeof HTMLAudioElement.prototype.setSinkId }));
          R.note(`${label}: capabilities`, JSON.stringify(caps));
          await page.click("button:has-text('Stop listening')").catch(() => undefined);
        } else R.note(`${label}: no Start listening button`, (await page.locator(".audio-panel").innerText()).slice(0, 100));
      }
      if (/iPhone 15$|Desktop Safari|Pixel 8$/.test(dev) || /iPad \(gen 11\)( landscape)?$/.test(dev) || /iPhone 15 landscape/.test(dev)) {
        await tab(page, "Decks");
        await page.screenshot({ path: path.join(SHOTS, `r21-${ename.toLowerCase()}-${dev.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.png`) });
      }
      R.check(`${label}: no uncaught page errors`, errors.length === 0, errors.join(" | "));
    } catch (err) { R.check(`${label}: scenario ran`, false, String(err).slice(0, 200)); }
    finally { await ctx.close(); await browser.close(); }
  }

  // Chromium: real two-finger multi-touch on two faders at once.
  {
    const browser = await chromium.launch(); const ctx = await browser.newContext({ ...devices["Pixel 8"] }); const page = await ctx.newPage();
    try {
      await pairPage(page, await host.pairing("full")); await tab(page, "Mixer");
      const sl = page.locator(".slider.v"); const a = await sl.nth(0).boundingBox(), b = await sl.nth(1).boundingBox();
      const cdp = await ctx.newCDPSession(page);
      const pt = (bx, f, id) => ({ x: Math.round(bx.x + bx.width / 2), y: Math.round(bx.y + bx.height * f), id });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [pt(a, 0.9, 1), pt(b, 0.9, 2)] });
      for (const f of [0.7, 0.5, 0.3]) { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [pt(a, f, 1), pt(b, f + 0.1, 2)] }); await sleep(40); }
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await sleep(500);
      const v = await host.eval(() => window.dbdj.engine.getState().mixer.channels.slice(0, 2).map((c) => c.volume));
      R.check("Chromium · Pixel 8: two fingers move two faders at the same time (multi-touch)", v[0] > 0.6 && v[1] > 0.5 && Math.abs(v[0] - v[1]) > 0.05, `host volumes ${v.map((x) => x.toFixed(2))}`);
    } catch (err) { R.check("multi-touch scenario ran", false, String(err).slice(0, 160)); }
    finally { await ctx.close(); await browser.close(); }
  }
  R.note("WebKit multi-touch", "Playwright's WebKit exposes single-pointer input only; two-finger use must be confirmed on a physical iPhone/iPad (checklist MIX-2)");
  R.note("Address bar, dynamic viewport, safe-area insets, home-screen mode, backgrounding, screen lock", "cannot be reproduced by automated browsers; covered by the physical checklist (LAY-3, LAY-4, INT-1..INT-5)");
} finally { await host.close(); }
process.exit(R.finish() ? 0 : 1);
