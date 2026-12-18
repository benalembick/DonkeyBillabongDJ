// Remote UI redesign (Phase R2.2): responsive layouts, navigation, now-playing, mixer reachability, touch targets,
// scroll-safe sliders, preferences, waveform containers and library parts, on WebKit (Playwright's build, NOT Safari)
// and Chromium. Real app, throwaway profile, synthetic music. Run: npm run build && npm run test:remote-layouts
import { chromium, devices, webkit } from "playwright";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { REPO, launchHost, layoutProbe, makeReporter, pairPage, sleep, tab } from "./lib.mjs";

const R = makeReporter("Layout matrix (R2.2)");
const SHOTS = path.join(REPO, "docs", "remote", "screenshots"); mkdirSync(SHOTS, { recursive: true });
// [engine, engine name, device, expected layout, rail?]
const MATRIX = [
  [webkit, "WebKit", "iPhone 15", "phone-portrait", false], [webkit, "WebKit", "iPhone 15 landscape", "phone-landscape", true],
  [webkit, "WebKit", "iPad (gen 11)", "tablet-portrait", false], [webkit, "WebKit", "iPad (gen 11) landscape", "tablet-landscape", true],
  [webkit, "WebKit", "Desktop Safari", "desktop", true],
  [chromium, "Chromium", "Pixel 8", "phone-portrait", false], [chromium, "Chromium", "Pixel 8 landscape", "phone-landscape", true], [chromium, "Chromium", "Desktop Chrome", "desktop", true],
];
const TABS = ["Decks", "Library", "Mixer", "Auto DJ", "Audio", "More"];
const only = process.env.ONLY;
const shot = (page, ename, dev, name) => page.screenshot({ path: path.join(SHOTS, `r22-${ename.toLowerCase()}-${dev.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${name}.png`) });

const host = await launchHost({ port: 8771 });
try {
  const st = await host.enable();
  console.log("host", st.url);
  await host.configure({ audio: { enabled: true } });
  await host.eval(async () => {
    const lib = window.dbdj.library.getState().tracks;
    await window.dbdj.audio.start?.();
    await window.dbdj.engine.loadTrack(0, lib.find((x) => /Alpha/.test(x.ref)), "manual");
    await window.dbdj.engine.loadTrack(1, lib.find((x) => /Beta|Bravo|Charlie/.test(x.ref)) ?? lib[1], "manual");
  });
  await sleep(3500);
  await host.eval(() => { window.dbdj.bus.send("mixer.channel1.volume", 1, "ui"); window.dbdj.bus.send("mixer.master.level", 0.5, "ui"); window.dbdj.bus.send("deck1.play", 1, "ui"); window.__ev = []; window.dbdj.bus.on("dispatched", (c) => { if (c.source === "remote") window.__ev.push([c.action, c.value]); }); });

  for (const [engine, ename, dev, expect, rail] of MATRIX) {
    if (only && !`${ename} ${dev}`.toLowerCase().includes(only.toLowerCase())) continue;
    const label = `${ename} · ${dev}`;
    await host.eval(async () => { const d = window.dbdj, lib = d.library.getState().tracks; if (d.engine.getState().decks[0].playing) d.bus.send("deck1.play", 1, "ui"); await d.engine.loadTrack(0, lib.find((x) => /Alpha/.test(x.ref)), "manual"); }); await sleep(1500);
    await host.eval(() => { window.dbdj.bus.send("mixer.channel1.volume", 1, "ui"); if (!window.dbdj.engine.getState().decks[0].playing) window.dbdj.bus.send("deck1.play", 1, "ui"); }); await sleep(500);
    const browser = await engine.launch();
    const ctx = await browser.newContext({ ...devices[dev], permissions: [] });
    const page = await ctx.newPage();
    const errors = []; page.on("pageerror", (e) => errors.push(String(e).slice(0, 120)));
    try {
      await pairPage(page, await host.pairing("full"));
      await page.waitForSelector(".shell .deck", { timeout: 15000 });
      const info = await page.evaluate(() => { const s = document.querySelector(".shell"); return { layout: s.dataset.layout, nav: s.dataset.nav, decks: document.querySelectorAll(".deckgrid .deck").length, chips: document.querySelectorAll(".deckchip").length }; });
      R.check(`${label}: classified as ${expect} with a ${rail ? "left rail" : "bottom bar"}`, info.layout === expect && info.nav === (rail ? "rail" : "bottom"), JSON.stringify(info));

      // Decks screen content per layout
      const wantDecks = { "phone-portrait": 1, "phone-landscape": 2, "tablet-portrait": 2, "tablet-landscape": 2, desktop: 2 }[expect];
      R.check(`${label}: shows ${wantDecks} deck(s) with quick A–D switching where it applies`, info.decks === wantDecks && (expect !== "phone-portrait" || info.chips >= 2), JSON.stringify(info));
      R.check(`${label}: waveform containers present (${wantDecks > 1 ? "stacked dual" : "per-deck overview"})`, await page.evaluate((n) => document.querySelectorAll("[data-waveform-slot]").length === n, wantDecks));
      if (expect === "tablet-landscape" || expect === "desktop") {
        const ws = await page.evaluate(() => ({ side: !!document.querySelector(".ws-side"), panels: document.querySelectorAll(".wspanel").length, lib: !!document.querySelector(".ws-side .library") }));
        R.check(`${label}: multi-panel workspace (Library, Mixer, Auto DJ panels; Library open)`, ws.side && ws.panels === 3 && ws.lib, JSON.stringify(ws));
        await page.click('.wsp-head:has-text("Auto DJ")'); await sleep(250);
        const open = await page.evaluate(() => !!document.querySelector(".ws-side .autodj"));
        await page.click('.wsp-head:has-text("Auto DJ")'); await sleep(250);
        R.check(`${label}: workspace panels expand and collapse`, open && !(await page.evaluate(() => !!document.querySelector(".ws-side .autodj"))));
      }
      if (expect === "tablet-portrait") R.check(`${label}: optional secondary panels under the decks`, await page.evaluate(() => document.querySelectorAll(".ws-below .wspanel").length === 3));
      await shot(page, ename, dev, "decks");

      // Every screen: no horizontal overflow, header pinned, navigation flush and one size.
      const sizes = new Set(); const bad = [];
      for (const t of TABS) {
        await tab(page, t);
        const p = await layoutProbe(page);
        sizes.add(p.navSize);
        if (!p.navFlush) bad.push(`${t}: nav not flush`); if (p.overflowX) bad.push(`${t}: overflow ${p.docW}>${p.vw} ${p.wide.join(",")}`); if (p.topY !== 0) bad.push(`${t}: header at ${p.topY}`);
      }
      R.check(`${label}: all 6 screens: same navigation size, flush, no horizontal overflow`, sizes.size === 1 && bad.length === 0, `nav ${[...sizes].join("/")}${bad.length ? " · " + bad.join("; ") : ""}`);

      // Persistent now-playing on non-deck screens, never overlapping content, with a working play/pause.
      // The 60 s synthetic track can finish on a slow machine before this point; make sure the deck is playing again.
      await host.eval(() => { const d = window.dbdj; const st = d.engine.getState().decks[0]; if (!st.playing) { d.bus.send("deck1.play", 1, "ui"); } }); await sleep(600);
      await tab(page, "Library");
      const np = await page.evaluate(() => { const n = document.querySelector(".nowplaying"); if (!n) return null; const r = n.getBoundingClientRect(); const nav = document.querySelector(".tabs").getBoundingClientRect(); const sh = document.querySelector(".shell"); return { top: Math.round(r.top), bottom: Math.round(r.bottom), navTop: Math.round(nav.top), title: n.querySelector(".np-title")?.textContent, state: n.querySelector(".np-state")?.textContent, pad: parseFloat(getComputedStyle(sh).paddingBottom), h: Math.round(r.height) }; });
      R.check(`${label}: now-playing bar is on the Library screen, sits above the bottom nav, and the page reserves room for it`, !!np && np.pad >= np.h && (rail ? true : np.bottom <= np.navTop + 1), JSON.stringify(np));
      R.check(`${label}: now-playing names the playing deck and its state in words`, !!np && /Alpha/i.test(np.title ?? "") && /ON AIR|PLAYING/.test(np.state ?? ""), `${np?.title} · ${np?.state}`);
      await host.eval(() => { window.__ev.length = 0; });
      await page.click(".np-play"); await sleep(500);
      const ev = await host.eval(() => window.__ev.filter((e) => /deck1\.play/.test(e[0])).length);
      R.check(`${label}: now-playing play/pause reaches the host (then restored)`, ev >= 1, `${ev} command(s)`);
      await page.click(".np-play"); await sleep(400); // toggle back to playing for the next device
      await shot(page, ename, dev, "library");

      // Mixer: every fader fully reachable (not under the nav) without scrolling, on phones.
      await tab(page, "Mixer"); await page.evaluate(() => window.scrollTo(0, 0)); await sleep(150);
      const mx = await page.evaluate(() => {
        const nav = document.querySelector(".tabs").getBoundingClientRect(), np = document.querySelector(".nowplaying")?.getBoundingClientRect();
        const limit = Math.min(innerHeight, nav.top < innerHeight / 2 ? innerHeight : nav.top, np && np.top > innerHeight / 2 ? np.top : innerHeight);
        const faders = [...document.querySelectorAll(".mixer .slider.v")].map((e) => e.getBoundingClientRect());
        const xf = document.querySelector(".xfader")?.getBoundingClientRect();
        return { phone: !!document.querySelector(".mixer.phone"), n: faders.length, scrollY: Math.round(scrollY), allVisible: faders.every((r) => r.top >= 0 && r.bottom <= limit + 1), xfVisible: !xf || (xf.top >= 0 && xf.bottom <= limit + 1), limit: Math.round(limit), lowest: Math.round(Math.max(...faders.map((r) => r.bottom))) };
      });
      if (mx.phone) R.check(`${label}: Mixer faders and crossfader are fully on screen at scroll 0, clear of the navigation and now-playing`, mx.allVisible && mx.xfVisible && mx.scrollY === 0, JSON.stringify(mx));
      else R.check(`${label}: Mixer shows full channel strips (${mx.n} faders)`, mx.n >= 3, JSON.stringify(mx));
      await shot(page, ename, dev, "mixer");
      if (mx.phone) {
        await page.click('.seg button:has-text("EQ")'); await sleep(250);
        const eq = await page.evaluate(() => ({ knobs: document.querySelectorAll(".mx-knob .slider.h").length, h: [...document.querySelectorAll(".mx-knob .slider.h")].map((e) => Math.round(e.getBoundingClientRect().height)) }));
        R.check(`${label}: EQ & filter view offers gain/high/mid/low/filter for the chosen channel with large touch targets`, eq.knobs === 5 && eq.h.every((h) => h >= 44), JSON.stringify(eq));
        await page.click('.seg button:has-text("Faders")'); await sleep(200);
      }

      // Touch targets: important controls are about 44 px.
      await tab(page, "Decks");
      const small = await page.evaluate(() => {
        const sel = ".big, .pad, .deckchip, .tabs button, .np-play, .np-open, .seg button, .loadbtn, .cuebtn, .assign button, .as-mute";
        return [...document.querySelectorAll(sel)].map((e) => ({ e, r: e.getBoundingClientRect() })).filter(({ r }) => r.width > 0 && r.height > 0 && (r.height < 43.5 || r.width < 30)).map(({ e, r }) => `${e.className.toString().slice(0, 24)} ${Math.round(r.width)}x${Math.round(r.height)}`);
      });
      R.check(`${label}: important controls are ~44 px tall (play/CUE/SYNC/pads/deck chips/navigation)`, small.length === 0, small.slice(0, 5).join("; "));

      // Deck switching and remembered preferences (phone only: one deck at a time).
      if (expect === "phone-portrait") {
        await page.click('.deckchip:has-text("B")'); await sleep(250);
        const sel = await page.evaluate(() => ({ letter: document.querySelector(".deckgrid .deck .letter")?.textContent, pressed: [...document.querySelectorAll(".deckchip")].map((c) => c.getAttribute("aria-pressed")) }));
        await page.reload({ waitUntil: "domcontentloaded" }); await page.waitForSelector(".shell .deck", { timeout: 15000 });
        const after = await page.evaluate(() => document.querySelector(".deckgrid .deck .letter")?.textContent);
        R.check(`${label}: switching to deck B works and is remembered after a reload (presentation only)`, sel.letter === "B" && after === "B", `${JSON.stringify(sel)} → ${after}`);
        const stored = await page.evaluate(() => Object.keys(localStorage).filter((k) => /dbdj/.test(k)));
        const prefs = await page.evaluate(() => JSON.parse(localStorage.getItem("dbdj.remote.prefs") || "{}"));
        R.check(`${label}: stored preferences hold presentation fields only (no tokens, PINs, DJ state)`, Object.keys(prefs).every((k) => ["v", "deck", "layout", "layoutChosen", "density", "start", "waveform", "library", "audioStrip", "panels", "mixerView", "trackInfo", "waveZoom", "waveCollapsed", "waveTiming", "seekLock", "waveHeight", "waveDetail", "recent"].includes(k)) && !/token|pin|secret|session/i.test(JSON.stringify(prefs)), stored.join(","));
        await page.click('.deckchip:has-text("A")'); await sleep(200);
        await shot(page, ename, dev, "decks-single");
      }

      // Deck state clarity: chips say what each deck is doing in words/glyphs (not colour alone).
      const states = await page.evaluate(() => [...document.querySelectorAll(".deck .chip:not(.tag)")].map((c) => c.textContent));
      R.check(`${label}: deck state is stated in text with a glyph`, states.length > 0 && states.every((t) => /[◉▶◌❚∅⏳⚠]/.test(t) && /[A-Z]{3,}/.test(t)), states.join(" | "));

      // Library parts: compact toggle, playlists row / breadcrumbs, load more.
      await tab(page, "Library"); await sleep(600);
      const lib = await page.evaluate(() => ({ rows: document.querySelectorAll(".track").length, cards: document.querySelectorAll(".ccard").length }));
      R.check(`${label}: library shows track rows through the reusable components`, lib.rows > 0, JSON.stringify(lib));
      await page.click('.listtools button'); await sleep(250);
      R.check(`${label}: compact list preference applies`, await page.evaluate(() => document.querySelectorAll(".track.tight").length > 0));
      await page.click('.listtools button'); await sleep(150);

      // Scroll-safe sliders (Chromium touch): a vertical swipe that starts on a horizontal slider must not move it.
      if (ename === "Chromium" && expect === "phone-portrait") {
        await tab(page, "Mixer"); await page.click('.seg button:has-text("EQ")'); await sleep(250);
        const knob = page.locator('.mx-knob .slider.h').nth(1);
        await knob.evaluate((e) => e.scrollIntoView({ block: "center" })); await sleep(200);
        const b = await knob.boundingBox();
        const before = await host.eval(() => window.dbdj.engine.getState().mixer.channels[0].eqHigh);
        const cdp = await ctx.newCDPSession(page);
        const x = b.x + b.width * 0.8, y = b.y + b.height / 2; // away from the thumb
        const t = (type, yy) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y: yy, id: 1 }] });
        await host.eval(() => { window.__ev.length = 0; });
        await t("touchStart", y); for (let i = 1; i <= 8; i++) await t("touchMove", y - i * 14); await t("touchEnd", y - 112); await sleep(500);
        const after = await host.eval(() => window.dbdj.engine.getState().mixer.channels[0].eqHigh);
        const evs = await host.eval(() => window.__ev.filter((e) => /eq\.high/.test(e[0])).length);
        R.check(`${label}: a vertical swipe starting on a horizontal slider scrolls instead of changing it`, Math.abs(after - before) < 0.01 && evs === 0, `eqHigh ${before.toFixed(2)} → ${after.toFixed(2)}, ${evs} command(s)`);
        // A deliberate sideways drag still works.
        await host.eval(() => { window.__ev.length = 0; });
        const b2 = await knob.boundingBox(); const y2 = b2.y + b2.height / 2;
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: y2, id: 1 }] }); for (let i = 1; i <= 5; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x - i * 12, y: y2, id: 1 }] }); await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await sleep(500);
        const last = await host.eval(() => { const e = window.__ev.filter((x) => /channel1\.eq\.high$/.test(x[0])); return { n: e.length, v: e.length ? e[e.length - 1][1] : null }; });
        R.check(`${label}: a deliberate sideways drag still moves the slider`, last.n > 0 && Math.abs(last.v - 0.5) > 0.05, `${last.n} command(s), last value ${last.v}`);
        await host.eval(() => window.dbdj.bus.send("mixer.channel1.eq.high", 0.5, "ui"));
      }

      // Remote audio reachable throughout (Chromium, one tap).
      if (ename === "Chromium" && !/landscape/.test(dev)) {
        const d0 = (await host.status()).devices.at(-1);
        await host.eval((id) => window.dbdjDesktop.remote.setDevice(id, { audio: "all" }), d0.id); await sleep(700);
        await tab(page, "Audio"); await page.click("button:has-text('Start listening')");
        await page.waitForFunction(() => /Live/.test(document.querySelector(".audio-panel .pill")?.textContent || ""), null, { timeout: 20000 }).catch(() => undefined);
        await tab(page, "Library");
        await page.waitForFunction(() => /Listening/.test(document.querySelector(".audiostrip")?.textContent || ""), null, { timeout: 15000 }).catch(() => undefined);
        const strip = await page.evaluate(() => ({ text: document.querySelector(".audiostrip")?.textContent ?? "", mute: !!document.querySelector(".as-mute"), outputMode: !!document.querySelector(".audiostrip select, .audiostrip [data-output-mode]") }));
        R.check(`${label}: audio status strip shows listening/source/quality with a quick mute, and no host output-mode control`, /Listening/.test(strip.text) && /Master|Deck|CUE/i.test(strip.text) && strip.mute && !strip.outputMode, strip.text.replace(/\s+/g, " ").slice(0, 90));
        await page.click(".as-mute"); await sleep(250);
        R.check(`${label}: quick mute works from any screen`, await page.evaluate(() => /Unmute/.test(document.querySelector(".as-mute")?.textContent || "")));
        await shot(page, ename, dev, "audio-strip");
        await tab(page, "Audio"); await page.click("button:has-text('Stop listening')").catch(() => undefined);
      }

      if (/landscape/.test(dev) || /Desktop Safari|Desktop Chrome/.test(dev)) { await tab(page, "Decks"); await shot(page, ename, dev, "decks-final"); }
      R.check(`${label}: no uncaught page errors`, errors.length === 0, errors.join(" | "));
    } catch (e) { R.check(`${label}: scenario completed`, false, String(e).slice(0, 300)); await page.screenshot({ path: path.join(SHOTS, `r22-FAIL-${ename}-${dev.replace(/\W+/g, "-")}.png`) }).catch(() => undefined); }
    await browser.close();
  }
} finally { await host.close(); }
process.exit(R.finish() ? 0 : 1);
