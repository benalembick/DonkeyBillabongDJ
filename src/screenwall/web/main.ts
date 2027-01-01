/**
 * Screen Wall receiver: one plain page, no framework, no DJ controls. It joins with the code in the link, shows which screen it
 * is, reports what this browser can do, and reconnects on its own. All text goes in through textContent.
 */
import { WALL_PROTOCOL, colourFor, type ByeCode, type HostMsg, type ScreenCaps } from "../protocol";
import "./screen.css";

type FsDoc = Document & { webkitFullscreenElement?: Element | null; webkitFullscreenEnabled?: boolean; webkitExitFullscreen?: () => void };
type FsEl = HTMLElement & { webkitRequestFullscreen?: () => void };
type Lock = { release(): Promise<void>; addEventListener(t: "release", cb: () => void): void };

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const join = $("join"), card = $("card"), note = $("note"), form = $<HTMLFormElement>("form"), nameBox = $<HTMLInputElement>("name"), hint = $("hint"), linkBadge = $("link");

/** Storage that may be unavailable (private browsing). */
const store = (s: () => Storage) => ({
  get: (k: string): string | null => { try { return s().getItem(k); } catch { return null; } },
  set: (k: string, v: string): void => { try { s().setItem(k, v); } catch { /* not remembered */ } },
});
const local = store(() => localStorage), tabStore = store(() => sessionStorage);
const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");
const tab = tabStore.get("dbdj.wall.tab") ?? randomId();
tabStore.set("dbdj.wall.tab", tab);
const token = () => new URLSearchParams(location.hash.slice(1)).get("k") ?? "";

let ws: WebSocket | null = null;
let wanted = false;
let retry = 0;
let retryTimer = 0;
let deviceId = tabStore.get("dbdj.wall.id") ?? local.get("dbdj.wall.id");
let name = local.get("dbdj.wall.name") ?? "";
let num = 0;
let lock: Lock | null = null;
let awake = false;
nameBox.value = name;

const doc = document as FsDoc;
const canFullscreen = () => !!(doc.fullscreenEnabled || doc.webkitFullscreenEnabled);
const isFull = () => !!(doc.fullscreenElement || doc.webkitFullscreenElement);
const wakeApi = () => (navigator as Navigator & { wakeLock?: { request(t: "screen"): Promise<Lock> } }).wakeLock;

function caps(): ScreenCaps {
  return {
    css: [innerWidth, innerHeight], screen: [screen.width, screen.height], pixelRatio: devicePixelRatio || 1,
    orientation: innerHeight > innerWidth ? "portrait" : "landscape",
    webrtc: typeof RTCPeerConnection !== "undefined", fullscreen: canFullscreen(), wakeLock: !!wakeApi(),
    secureContext: window.isSecureContext, visible: document.visibilityState === "visible", isFullscreen: isFull(),
  };
}

function send(m: unknown): void { if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); }

function paint(): void {
  const colour = colourFor(num);
  card.style.background = colour.hex;
  $("number").textContent = String(num);
  $("label").textContent = name;
  const c = caps();
  $("size").textContent = `${colour.name} · ${Math.round(c.css[0] * c.pixelRatio)} × ${Math.round(c.css[1] * c.pixelRatio)} px · ${c.orientation}`;
  $("full").textContent = isFull() ? "Exit full screen" : "Full screen";
  $("awake").textContent = awake ? "Keep awake: on" : "Keep awake";
  $("awake").hidden = !wakeApi();
}

function showJoin(message: string, canJoin = true): void {
  wanted = false;
  clearTimeout(retryTimer);
  card.hidden = true; join.hidden = false;
  note.textContent = message;
  form.hidden = !canJoin;
  tabStore.set("dbdj.wall.joined", "");
  void lock?.release().catch(() => undefined);
}

const FINAL: Partial<Record<ByeCode, boolean>> = { removed: false, ended: false, "bad-token": false, version: false, disconnected: true, locked: true, full: true, replaced: true, rate: true };

function connect(): void {
  clearTimeout(retryTimer);
  if (!wanted || ws) return;
  const sock = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
  ws = sock;
  linkBadge.textContent = "Connecting…";
  sock.onopen = () => sock.send(JSON.stringify({ t: "hello", v: WALL_PROTOCOL, token: token(), tab, deviceId, name, caps: caps() }));
  sock.onmessage = (e) => {
    let m: HostMsg;
    try { m = JSON.parse(String(e.data)) as HostMsg; } catch { return; }
    if (m.t === "ping") send({ t: "pong", n: m.n });
    else if (m.t === "welcome" || m.t === "you") {
      if (m.t === "welcome") { deviceId = m.deviceId; local.set("dbdj.wall.id", m.deviceId); tabStore.set("dbdj.wall.id", m.deviceId); tabStore.set("dbdj.wall.joined", "1"); retry = 0; }
      num = m.number; name = m.name; local.set("dbdj.wall.name", name); nameBox.value = name;
      join.hidden = true; card.hidden = false; linkBadge.textContent = "";
      document.title = `${num} · Screen Wall`;
      paint(); quietSoon();
    } else if (m.t === "identify") {
      card.classList.remove("identify"); void card.offsetWidth; card.classList.add("identify");
    } else if (m.t === "bye") showJoin(m.reason, FINAL[m.code] === true);
  };
  sock.onclose = () => {
    if (ws !== sock) return;
    ws = null;
    if (!wanted) return;
    linkBadge.textContent = "Reconnecting…";
    if (card.hidden) note.textContent = "Cannot reach the DJ computer. Still trying. Check this device is on the same Wi-Fi.";
    retryTimer = window.setTimeout(connect, Math.min(8000, 1000 * 2 ** retry++));
  };
}

function start(): void {
  wanted = true; retry = 0;
  note.textContent = "Joining…";
  connect();
}

let quietTimer = 0;
function quietSoon(): void {
  card.classList.remove("quiet");
  clearTimeout(quietTimer);
  quietTimer = window.setTimeout(() => { card.classList.add("quiet"); hint.textContent = ""; }, 6000);
}

async function keepAwake(): Promise<void> {
  const api = wakeApi();
  if (!api || !awake || document.visibilityState !== "visible") return;
  try { lock = await api.request("screen"); lock.addEventListener("release", () => { lock = null; }); }
  catch { awake = false; hint.textContent = "The browser would not keep the screen awake."; }
  paint();
}

let capsTimer = 0;
function report(): void {
  clearTimeout(capsTimer);
  capsTimer = window.setTimeout(() => { send({ t: "caps", caps: caps() }); if (!card.hidden) paint(); }, 250);
}

form.addEventListener("submit", (e) => {
  e.preventDefault();
  name = nameBox.value.trim().slice(0, 32);
  if (!token()) { note.textContent = "This link has no join code. Scan the QR code on the DJ computer."; return; }
  start();
});
card.addEventListener("pointerup", quietSoon);
$("full").addEventListener("click", () => {
  const el = document.documentElement as FsEl;
  if (!canFullscreen()) { hint.textContent = "This browser cannot go full screen. On iPhone: Share, then Add to Home Screen, and open it from there."; return; }
  if (isFull()) void (doc.exitFullscreen?.() ?? doc.webkitExitFullscreen?.());
  else void (el.requestFullscreen?.() ?? el.webkitRequestFullscreen?.());
});
$("awake").addEventListener("click", () => { awake = !awake; if (awake) void keepAwake(); else void lock?.release().catch(() => undefined); paint(); });
$("rename").addEventListener("click", () => { const v = prompt("Name this screen", name)?.trim().slice(0, 32); if (v) send({ t: "name", name: v }); });
$("leave").addEventListener("click", () => { showJoin("You left the wall."); ws?.close(); ws = null; });

for (const ev of ["resize", "orientationchange", "fullscreenchange", "webkitfullscreenchange"]) addEventListener(ev, report, true);
document.addEventListener("visibilitychange", () => { report(); if (document.visibilityState === "visible") { void keepAwake(); if (wanted && !ws) { retry = 0; connect(); } } });
// A new code scanned into the same tab.
addEventListener("hashchange", () => showJoin("New join code. Press Join."));

if (!wakeApi()) hint.textContent = "Keep this device from sleeping: turn off Auto-Lock while it is part of the wall.";
// Reloading a screen that was on the wall puts it straight back.
if (!token()) showJoin("Scan the QR code on the DJ computer to join.", false);
else if (tabStore.get("dbdj.wall.joined") === "1") start();
