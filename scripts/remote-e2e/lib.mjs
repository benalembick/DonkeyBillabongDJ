// Shared helpers for the Remote Access browser tests (Phase R2.1).
//   host  = the real Electron app in a THROWAWAY profile (DBDJ_SMOKE_USERDATA), loaded with synthetic WAVs. Never your library.
//   phone = a Playwright browser context (WebKit, Chromium) pointed at the host's real LAN address.
// Automated browsers are not physical phones: results from here never count as physical acceptance.
import { _electron as electron } from "playwright";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
/** The app to launch. Defaults to this repo; set DBDJ_APP_DIR to A/B-test another build (e.g. a worktree of an earlier commit). */
export const APP_DIR = process.env.DBDJ_APP_DIR ? path.resolve(process.env.DBDJ_APP_DIR) : REPO;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function makeReporter(title) {
  const rows = [];
  const check = (name, ok, detail = "") => { rows.push({ name, ok: !!ok, detail }); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`); return !!ok; };
  const note = (name, detail) => { rows.push({ name, ok: null, detail }); console.log(`NOTE  ${name}  — ${detail}`); };
  const finish = () => {
    const failed = rows.filter((r) => r.ok === false);
    console.log(`\n${title}: ${rows.filter((r) => r.ok === true).length} passed, ${failed.length} failed, ${rows.filter((r) => r.ok === null).length} notes`);
    return failed.length === 0;
  };
  return { check, note, finish, rows };
}

/** Writes short synthetic tracks (kick + hat pattern, with different tempos) so no real music is ever touched. */
export function synthMusic(dir) {
  mkdirSync(dir, { recursive: true });
  const tracks = [["Daft Test - Alpha Groove", 120, 55], ["Sample Band - Bravo Beat", 124, 60], ["Nova - Charlie Lights", 126, 48], ["Delta Duo - Disco Fever", 118, 52], ["Echo Club - Echo Park", 122, 58], ["Foxtrot - Fade Out", 110, 50]];
  const sr = 22050, secs = 60, files = [];
  for (const [name, bpm, hz] of tracks) {
    const n = sr * secs, buf = Buffer.alloc(44 + n * 2), beat = 60 / bpm;
    buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write("WAVEfmt ", 8); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
    buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write("data", 36); buf.writeUInt32LE(n * 2, 40);
    for (let i = 0; i < n; i++) {
      const t = i / sr, ph = t % beat, kick = Math.exp(-ph * 18) * Math.sin(2 * Math.PI * (hz + 90 * Math.exp(-ph * 30)) * ph), hat = (t % (beat / 2)) < 0.02 ? (((i * 2654435761) >>> 0) / 4294967296 - 0.5) * 0.25 : 0;
      buf.writeInt16LE((Math.max(-1, Math.min(1, kick * 0.8 + hat + 0.12 * Math.sin(2 * Math.PI * hz * 4 * t))) * 12000) | 0, 44 + i * 2);
    }
    const f = path.join(dir, name + ".wav"); writeFileSync(f, buf); files.push(f);
  }
  return files;
}

/** Latency/level probes: a steady 440 Hz tone and an 8 ms 1 kHz click every 2 s (unambiguous onsets). */
export function synthProbes(dir) {
  mkdirSync(dir, { recursive: true });
  const sr = 44100, out = [];
  const wav = (name, secs, fn) => {
    const n = sr * secs, buf = Buffer.alloc(44 + n * 2);
    buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write("WAVEfmt ", 8); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write("data", 36); buf.writeUInt32LE(n * 2, 40);
    for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, fn(i / sr))) * 32000), 44 + i * 2);
    const f = path.join(dir, name); writeFileSync(f, buf); out.push(f);
  };
  wav("Probe - Click Train.wav", 200, (t) => { const ph = (t - 0.5) % 2; return t >= 0.5 && ph < 0.008 ? 0.9 * Math.sin(2 * Math.PI * 1000 * ph) * Math.sin(Math.PI * ph / 0.008) : 0; });
  wav("Probe - Steady Tone.wav", 300, (t) => 0.5 * Math.sin(2 * Math.PI * 440 * t));
  return out;
}

/** Launches the real app (must be built: `npm run build`) in a throwaway profile, Remote Access on `port`. */
export async function launchHost({ port = 8767, tracks = true, probes = false } = {}) {
  const work = mkdtempSync(path.join(os.tmpdir(), "dbdj-remote-e2e-"));
  const env = { ...process.env, DBDJ_SMOKE_TEST: "1", DBDJ_SMOKE_USERDATA: path.join(work, "profile"), DBDJ_SMOKE_WAIT_MS: "3600000" };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: ["."], cwd: APP_DIR, env });
  const win = await app.firstWindow();
  await win.waitForFunction(() => !!window.dbdj, null, { timeout: 60000 });
  const host = {
    app, win, work,
    eval: (fn, arg) => win.evaluate(fn, arg),
    async enable(extra = {}) { const st = await win.evaluate(([p, x]) => window.dbdjDesktop.remote.enable(true, { port: p, ...x }), [port, extra]); if (!st.running) throw new Error("remote server did not start: " + st.error); return st; },
    async status() { return win.evaluate(() => window.dbdjDesktop.remote.status()); },
    async pairing(profile = "full") { return win.evaluate((p) => window.dbdjDesktop.remote.newPairing(p), profile); },
    async configure(patch) { return win.evaluate((p) => window.dbdjDesktop.remote.configure(p), patch); },
    async close() { try { await app.close(); } catch { /* gone */ } rmSync(work, { recursive: true, force: true }); },
  };
  if (tracks) {
    const files = [...synthMusic(path.join(work, "music")), ...(probes ? synthProbes(path.join(work, "probes")) : [])];
    await win.evaluate(async (fs) => { await window.dbdj.addFiles(fs.map((p) => ({ ref: p, name: p.split(/[\\/]/).pop() }))); }, files);
    await win.waitForFunction((n) => window.dbdj.library.getState().tracks.length >= n, files.length, { timeout: 30000 });
    await win.evaluate(() => { const t = window.dbdj.library.getState().tracks.map((x) => x.ref); window.dbdj.playlists.create("R21 test", t.slice(0, 5)); });
  }
  return host;
}

/** Pairs a Playwright page through the real pairing screen (QR URL + PIN). */
/** `keepDefaults`: leave the app's real default layout (Performance) alone; otherwise the older suites run on the Standard layout they were written for. */
export async function pairPage(page, pairing, { keepDefaults = false } = {}) {
  if (!keepDefaults) await page.context().addInitScript(() => { try { const k = "dbdj.remote.prefs"; const p = JSON.parse(localStorage.getItem(k) || "{}"); if (p.layout === undefined) { localStorage.setItem(k, JSON.stringify({ v: 1, ...p, layout: "auto", layoutChosen: true })); } } catch { /* ignore */ } });
  await page.goto(pairing.url, { waitUntil: "domcontentloaded" });
  await page.fill("input.pin", pairing.pin);
  await page.click("button.primary:has-text('Pair')");
  await page.waitForSelector(".shell", { timeout: 15000 });
}
export const tab = async (page, name) => { await page.click(`.tabs button:has-text("${name}")`); await sleep(250); };

/** Layout facts for the bottom navigation and the page: used by the viewport matrix. */
export const layoutProbe = (page) => page.evaluate(() => {
  const n = document.querySelector(".tabs").getBoundingClientRect(), t = document.querySelector(".topbar").getBoundingClientRect();
  const over = []; const vw = document.documentElement.clientWidth;
  for (const el of document.querySelectorAll(".screen *")) { const r = el.getBoundingClientRect(); if (r.width && r.right > vw + 1 && getComputedStyle(el).position !== "fixed") { over.push(el.tagName + "." + String(el.className).slice(0, 30)); if (over.length > 4) break; } }
  const small = [...document.querySelectorAll("button, select, input[type=range]")].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && (r.height < 36 || r.width < 36) && !e.closest(".tabs"); }).length;
  const rail = n.width < vw / 2;
  return { vw, vh: innerHeight, rail, navW: Math.round(n.width), navLeft: Math.round(n.left), navTop: Math.round(n.top), navH: Math.round(n.height), navBottomGap: Math.round(innerHeight - n.bottom), navFlush: rail ? Math.round(n.left) === 0 && Math.round(innerHeight - n.bottom) === 0 : Math.round(innerHeight - n.bottom) === 0, navSize: rail ? "rail " + Math.round(n.width) : Math.round(n.height), topY: Math.round(t.top), topH: Math.round(t.height), docW: document.documentElement.scrollWidth, overflowX: document.documentElement.scrollWidth > vw + 1, wide: over, smallTargets: small };
});
