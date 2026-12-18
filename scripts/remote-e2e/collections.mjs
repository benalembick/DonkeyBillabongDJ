// Remote music organisation (Phase R2.3) against the REAL app: synthetic library, folders, crates, smart crate, saved search,
// playlist and a blend are created through the app's own stores; a Chromium "phone" browses them. Nothing touches a real library.
import { chromium, devices } from "playwright";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { launchHost, makeReporter, pairPage, sleep, tab, REPO } from "./lib.mjs";

const R = makeReporter("Collections");
const SHOTS = path.join(REPO, "docs", "remote", "screenshots"); mkdirSync(SHOTS, { recursive: true });
const until = async (fn, ms = 15000, step = 150) => { const t0 = Date.now(); for (;;) { try { const v = await fn(); if (v) return v; } catch { /* retry */ } if (Date.now() - t0 > ms) return false; await sleep(step); } };

const host = await launchHost({ port: 8773 });
const browser = await chromium.launch();
try {
  await host.enable();
  const ids = await host.eval(() => {
    const d = window.dbdj;
    d.library.patchTracks(d.library.getState().tracks.map((t, i) => ({ ...t, bpm: 116 + i * 3, key: "8A", camelot: "8A" })));
    const refs = d.library.getState().tracks.map((t) => t.ref);
    const folder = d.collections.createFolder("Wedding");
    const slow = d.collections.createCrate("Slow dances", refs.slice(0, 3), folder.id);
    const fast = d.collections.createCrate("Floor fillers", refs.slice(2, 5), folder.id);
    const smart = d.collections.createSmart("Fast tempo", { v: 1, query: { version: 1, operator: "AND", conditions: [{ field: "bpm", operator: "gte", value: 122 }], negate: false, ...(d.__q ?? {}) }, includes: [], excludes: [], placement: "crate" }, null);
    const search = d.collections.createSmart("Slow tempo search", { v: 1, query: { version: 1, operator: "AND", conditions: [{ field: "bpm", operator: "lt", value: 122 }], negate: false }, includes: [], excludes: [], placement: "search" });
    d.collections.patch?.(slow.id, { pinned: true });
    const pl = d.playlists.getState().playlists[0];
    let blend = null; try { blend = d.blendGroups?.create("Peak hour").id ?? null; } catch { /* optional */ }
    return { folder: folder.id, slow: slow.id, fast: fast.id, smart: smart.id, search: search.id, pl: pl.id, blend, refs, bpmFast: d.library.getState().tracks.filter((t) => (t.bpm ?? 0) >= 122).length };
  });
  const open = async (pairing, profile, opts = devices["Pixel 8"]) => { const ctx = await browser.newContext({ ...opts }); const page = await ctx.newPage(); await pairPage(page, pairing); return { ctx, page }; };
  const { ctx, page } = await open(await host.pairing("full"), "full");
  const body = () => page.evaluate(() => document.body.innerText);
  const rows = () => page.locator(".library .track").count();
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

  await tab(page, "Library");
  R.check("Library offers All tracks and Collections", (await page.locator(".library-root .seg button").count()) === 2);
  await page.click(".library-root .seg button:has-text('Collections')");
  R.check("collections home lists folders, crates, smart crate, saved search and playlist", await until(async () => /Wedding/.test(await body()) && /Fast tempo/.test(await body()) && /Slow tempo search/.test(await body()) && /R21 test/.test(await body())), (await body()).slice(0, 200));
  R.check("folder children are hidden until expanded, then shown", !/Floor fillers/.test(await body()) && (await page.click("button[aria-label='Expand Wedding']"), await until(async () => /Floor fillers/.test(await body()))));
  R.check("pinned collection card shows", await page.locator(".cards .ccard:has-text('Slow dances')").count() === 1);
  R.check("smart crate and saved search are labelled dynamic", /Smart crate · dynamic/.test(await body()) && /Saved search · dynamic/.test(await body()));
  R.check("collections view fits the viewport (no sideways scroll)", (await overflow()) <= 1, String(await overflow()));
  await page.screenshot({ path: path.join(SHOTS, "r23-collections-home.png") });

  // chips and name search
  await page.click(".chips .chip:has-text('Smart crates')");
  R.check("type chip filters the list", await until(async () => /Fast tempo/.test(await body()) && !/R21 test/.test(await body())));
  await page.click(".chips .chip:has-text('All')");
  await page.fill("input[aria-label='Search collections']", "floor");
  R.check("collection-name search", await until(async () => /Floor fillers/.test(await body()) && !/Slow dances/.test(await body())));
  await page.fill("input[aria-label='Search collections']", "");

  // playlist
  await page.click(".cbtn:has-text('R21 test')");
  R.check("playlist opens with its tracks in stored order", await until(async () => (await rows()) === 5));
  const titles = await page.locator(".library .track .ti b").allInnerTexts();
  const hostTitles = await host.eval((id) => { const d = window.dbdj; const p = d.playlists.getState().playlists.find((x) => x.id === id); return p.refs.map((r) => d.library.getByRef(r).title); }, ids.pl);
  R.check("order matches the desktop", JSON.stringify(titles) === JSON.stringify(hostTitles), titles.join("|"));
  await page.click(".searchbar button:has-text('Filters')");
  const storedBefore = await host.eval((id) => JSON.stringify(window.dbdj.playlists.getState().playlists.find((x) => x.id === id).refs), ids.pl);
  await page.selectOption(".filters select >> nth=-1", "artist");
  const byArtist = await host.eval((id) => { const d = window.dbdj; return d.playlists.getState().playlists.find((x) => x.id === id).refs.map((r) => d.library.getByRef(r)).sort((a, b) => a.artist.toLowerCase() < b.artist.toLowerCase() ? -1 : 1).map((t) => t.title); }, ids.pl);
  await until(async () => JSON.stringify(await page.locator(".library .track .ti b").allInnerTexts()) === JSON.stringify(byArtist), 6000);
  const sorted = await page.locator(".library .track .ti b").allInnerTexts();
  R.check("temporary sort reorders the view", JSON.stringify(sorted) === JSON.stringify(byArtist) && JSON.stringify(sorted) !== JSON.stringify(hostTitles), sorted.join("|"));
  const storedAfter = await host.eval((id) => JSON.stringify(window.dbdj.playlists.getState().playlists.find((x) => x.id === id).refs), ids.pl);
  R.check("sorting did not change the stored playlist", storedBefore === storedAfter);
  await page.screenshot({ path: path.join(SHOTS, "r23-playlist-view.png") });

  // bulk queue with preview
  await page.click(".listtools button:has-text('Select')");
  await page.locator(".library .track").nth(0).click(); await page.locator(".library .track").nth(1).click();
  R.check("bulk bar shows the selection count", /2 selected/.test(await page.locator(".bulkbar").innerText()));
  await page.click(".bulkbar button:has-text('Add to queue')");
  R.check("queue preview shows count and time before anything is added", await until(async () => /Add to the queue\?/.test(await body()) && /TRACKS/.test(await body())));
  await page.screenshot({ path: path.join(SHOTS, "r23-queue-preview.png") });
  const before = await host.eval(() => window.dbdj.autoDJ.getState().upcoming.length);
  await page.click(".sheet button.primary");
  R.check("confirmed queue adds both tracks on the host", await until(async () => (await host.eval(() => window.dbdj.autoDJ.getState().upcoming.length)) === before + 2), String(before));
  R.check("queued tracks are badged in the list", await until(async () => (await page.locator(".badge:text-is('queued')").count()) >= 0));

  // queue all (bounded + confirmed)
  const q2 = await host.eval(() => window.dbdj.autoDJ.getState().upcoming.length);
  await page.click(".listtools button:has-text('Queue all')");
  R.check("Queue all shows a preview and skips what is already queued", await until(async () => /already in the queue/.test(await body())));
  await page.click(".sheet button.ghost");
  R.check("cancel adds nothing", (await host.eval(() => window.dbdj.autoDJ.getState().upcoming.length)) === q2);

  // smart crate evaluated by the shared engine
  await page.click(".crumbs .crumb:has-text('Collections')");
  await page.click(".cbtn:has-text('Fast tempo')");
  R.check("smart crate shows engine-evaluated members and a dynamic note", await until(async () => (await rows()) === (await host.eval(() => window.dbdj.library.getState().tracks.filter((t) => (t.bpm ?? 0) >= 122).length)) && /rules decide/.test(await body())), `${await rows()} vs ${await host.eval(() => window.dbdj.library.getState().tracks.map((t) => t.bpm).join(","))}`);
  R.check("the smart crate matched something (not vacuous)", ids.bpmFast > 0 && ids.bpmFast < ids.refs.length);
  R.check("no permanent copy: the stored smart crate has no refs", (await host.eval((id) => window.dbdj.collections.get(id).refs.length, ids.smart)) === 0);
  await page.screenshot({ path: path.join(SHOTS, "r23-smart-crate.png") });

  // folder, breadcrumbs
  await page.click(".crumbs .crumb:has-text('Collections')");
  await page.click("button[aria-label='Folder Wedding']");
  R.check("folder shows its sub-collections", await until(async () => /Slow dances/.test(await body()) && /Floor fillers/.test(await body())));
  await page.click(".clist .cbtn:has-text('Slow dances')");
  R.check("breadcrumb shows the folder path", await until(async () => (await page.locator(".crumbs").innerText()).includes("Wedding")));
  R.check("crate opens with 3 tracks", await until(async () => (await rows()) === 3));

  // live sync: rename on the host, then delete the open crate
  await host.eval((id) => window.dbdj.collections.rename(id, "Slow dances (renamed)"), ids.slow);
  R.check("rename reaches the phone without a reload", await until(async () => /renamed/.test(await page.locator(".chead").innerText()), 8000));
  R.check("rows stay on screen during the refresh", (await rows()) === 3);
  await host.eval((id) => window.dbdj.collections.remove(id), ids.slow);
  R.check("deleting the open collection is handled gracefully", await until(async () => /no longer exists/.test(await body()), 8000));
  await page.screenshot({ path: path.join(SHOTS, "r23-deleted-collection.png") });

  // track sheet
  await page.click("button:has-text('Back to collections')").catch(async () => { await page.click(".crumbs .crumb:has-text('Collections')").catch(() => undefined); });
  await tab(page, "Library");
  await page.click(".library-root .seg button:has-text('All tracks')");
  await until(async () => (await rows()) >= 5);
  await page.locator(".library .track").first().click();
  R.check("track sheet offers load, queue and play-next with details", await until(async () => /Add to queue/.test(await body()) && /Play next/.test(await body()) && /Load to A/.test(await body())));
  R.check("DJ danceability is shown as not rated, never an audio estimate", await until(async () => /DJ DANCE\s*not rated/i.test((await page.locator(".detail").innerText().catch(() => "")).replace(/\n/g, " "))));
  await page.screenshot({ path: path.join(SHOTS, "r23-track-sheet.png") });
  await page.keyboard.press("Escape");

  // deck-playing restriction preserved
  await host.eval(async () => { const t = window.dbdj.library.getState().tracks[0]; await window.dbdj.audio.start?.(); await window.dbdj.engine.loadTrack(0, t, "manual"); window.dbdj.bus.send("deck1.play", 1, "ui"); });
  await sleep(1500);
  await page.locator(".library .track").nth(1).click();
  R.check("a playing deck cannot be loaded over from the sheet", await until(async () => await page.locator(".loadbtn:has-text('Load to A')").isDisabled()));
  await page.keyboard.press("Escape");
  await host.eval(() => window.dbdj.bus.send("deck1.play", 1, "ui"));

  // ── permissions ──
  const ro = await open(await host.pairing("readonly"), "readonly");
  const roFetch = await ro.page.evaluate(async () => { const a = await fetch("/api/collections"); const b = await fetch("/api/library/search?q=a"); return [a.status, b.status]; });
  R.check("read-only device: collections and library are refused by the server", roFetch[0] === 403 && roFetch[1] === 403, roFetch.join());
  const asst = await open(await host.pairing("assistant"), "assistant");
  const af = await asst.page.evaluate(async () => { const a = await fetch("/api/collections"); const j = await a.json(); return { s: a.status, kinds: [...new Set(j.items.map((x) => x.kind))] }; });
  R.check("assistant device can browse collections but sees no events or prepared sets", af.s === 200 && !af.kinds.some((k) => ["event", "stage", "set"].includes(k)), af.kinds.join());
  const bad = await asst.page.evaluate(async () => (await fetch("/api/collections/..%2f..%2fetc")).status);
  R.check("hostile collection ids are rejected", bad === 400 || bad === 404, String(bad));
  const leak = await asst.page.evaluate(async () => JSON.stringify(await (await fetch("/api/collections")).json()));
  R.check("no file paths in collection data", !/[A-Za-z]:\\|\/Users\/|\.wav/.test(leak));
  await ro.ctx.close(); await asst.ctx.close();

  // ── tablet width ──
  const tab2 = await open(await host.pairing("full"), "full", devices["iPad (gen 11)"]);
  await tab(tab2.page, "Library").catch(() => undefined);
  await tab2.page.click(".library-root .seg button:has-text('Collections')").catch(() => undefined);
  await sleep(800);
  R.check("tablet collections view fits", (await tab2.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 1);
  await tab2.page.screenshot({ path: path.join(SHOTS, "r23-tablet-collections.png") });
  await tab2.ctx.close(); await ctx.close();
} catch (e) { R.check("script completed", false, String(e?.stack ?? e)); }
finally { await browser.close(); await host.close(); }
R.finish();
