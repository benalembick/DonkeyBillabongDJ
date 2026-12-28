import { writeFileSync as wf, mkdirSync } from "node:fs"; import { dirname } from "node:path"; const writeFileSync = (p, d) => { mkdirSync(dirname(p), { recursive: true }); wf(p, d); };
import { spawn } from "node:child_process";
export const SP = "C:/Users/balembic/AppData/Local/Temp/claude/s/453899584178/scratchpad";
export const ISO = process.env.S02_ISO ? process.env.S02_ISO : `${SP}/iso_cv2a`;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function launch({ ud, port, out, width = 1600, height = 1000, env = {} }) {
  mkdirSync(out, { recursive: true }); mkdirSync(ud, { recursive: true });
  const child = spawn(process.execPath, ["scripts/run-electron.mjs", `--remote-debugging-port=${port}`, ...(process.env.S02_THROTTLE === "1" ? [] : ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"])], { cwd: ISO, stdio: "ignore", env: { ...process.env, DBDJ_SMOKE_TEST: "1", DBDJ_SMOKE_USERDATA: ud, DBDJ_SMOKE_WAIT_MS: "1800000", DBDJ_SMOKE_TRACK: `${SP}/vdj_test_124bpm.wav`, ...env } });
  let target; for (let i = 0; i < 90; i++) { try { const l = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); target = l.find((x) => x.type === "page"); if (target) break; } catch {} await sleep(1000); }
  if (!target) throw new Error("no page");
  const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
  let id = 0; const pend = new Map(); const errors = [];
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); } else if (d.method === "Runtime.exceptionThrown") errors.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text); else if (d.method === "Runtime.consoleAPICalled" && d.params.type === "error") errors.push("console.error: " + d.params.args.map((a) => a.value ?? a.description).join(" ").slice(0, 300)); };
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr) => { const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }); return r.result?.result?.value ?? r.result?.exceptionDetails?.text; };
  const A = { child, send, ev, errors, out, sleep };
  A.shot = async (name) => { const r = await send("Page.captureScreenshot", { format: "png" }); writeFileSync(`${out}/${name}.png`, Buffer.from(r.result.data, "base64")); };
  A.setSel = (label, v) => ev(`(()=>{const s=document.querySelector('select[aria-label="${label}"]'); if(!s) return false; const set=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set; set.call(s,'${v}'); s.dispatchEvent(new Event('change',{bubbles:true})); return true})()`);
  A.click = (re, sel = "button") => ev(`(()=>{const b=[...document.querySelectorAll('${sel}')].find(b=>/${re}/.test(b.textContent)); b?.click(); return !!b})()`);
  A.slider = (label, v) => ev(`(()=>{const e=document.querySelector('input[aria-label="${label}"]'); if(!e) return false; const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; set.call(e,'${v}'); e.dispatchEvent(new Event('input',{bubbles:true})); return true})()`);
  A.val = (label) => ev(`document.querySelector('input[aria-label="${label}"]')?.value ?? document.querySelector('select[aria-label="${label}"]')?.value ?? null`);
  A.check = (label, on) => ev(`(()=>{const e=document.querySelector('input[aria-label="${label}"]'); if(!e) return 'missing'; if(e.checked!==${on}) e.click(); return e.checked})()`);
  A.camLabel = () => ev(`document.querySelector('.vdj-camstatus')?.innerText ?? null`);
  A.status = () => ev(`document.querySelector('.vdj-status')?.innerText.replace(/\\n/g,' | ')`);
  A.preset = (n) => ev(`[...document.querySelectorAll('.vdj-preset')].find(b=>/${n}/.test(b.textContent))?.click(); 1`);
  A.tab = (n) => A.click(n, ".vdj-tabs button");
  A.rect = async () => JSON.parse(await ev(`JSON.stringify((()=>{const r=document.querySelector('canvas.vdj-canvas').getBoundingClientRect(); return {x:r.x,y:r.y,w:r.width,h:r.height}})())`));
  A.shotC = async (name) => { const r = await A.rect(); const s = await send("Page.captureScreenshot", { format: "png", clip: { x: r.x, y: r.y, width: r.w, height: r.h, scale: 1 } }); writeFileSync(`${out}/${name}.png`, Buffer.from(s.result.data, "base64")); };
  const mouse = (type, x, y, extra = {}) => send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1, ...extra });
  A.drag = async (dx, dy, mods = 0, steps = 12) => { const r = await A.rect(); const cx = r.x + r.w / 2, cy = r.y + r.h / 2; await mouse("mousePressed", cx, cy, { modifiers: mods }); for (let i = 1; i <= steps; i++) { await mouse("mouseMoved", cx + dx * i / steps, cy + dy * i / steps, { modifiers: mods }); await sleep(16); } await mouse("mouseReleased", cx + dx, cy + dy, { modifiers: mods }); };
  A.wheel = async (dy) => { const r = await A.rect(); await send("Input.dispatchMouseEvent", { type: "mouseWheel", x: r.x + r.w / 2, y: r.y + r.h / 2, deltaX: 0, deltaY: dy }); };
  A.key = async (k, mods = 0) => { await send("Input.dispatchKeyEvent", { type: "keyDown", key: k, text: k.length === 1 ? k : undefined, modifiers: mods }); await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, modifiers: mods }); };
  A.openGroups = () => ev(`[...document.querySelectorAll('details')].forEach(d=>d.open=true); 1`);
  A.close = async () => { try { await Promise.race([send("Browser.close"), sleep(1500)]); } catch {} try { child.kill(); } catch {} await sleep(2500); };
  await send("Runtime.enable"); await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false }); await sleep(14000);
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false }); await sleep(8000);
  A.openVdj = async () => {
    await ev(`document.querySelector('.main-navigation .nav-vdj')?.click(); 1`); await sleep(3500);
    await A.setSel("Audio source", "master"); await sleep(300);
    for (let k = 0; k < 6; k++) { const has = await ev(`!!document.querySelector('.vdj-overlay')`); if (!has) break; await ev(`[...document.querySelectorAll('button')].find(b=>/Restore visuals/.test(b.textContent))?.click(); 1`); await sleep(2500); }
    await sleep(1500); await A.setSel("Quality", "standard"); await sleep(1200);
  };
  A.playMusic = () => ev(`(async()=>{const a=window.dbdj; await a.engine.loadTrack(0,{ref:${JSON.stringify(SP + "/vdj_test_124bpm.wav")},title:'Test 124bpm',artist:'',album:'',source:'local',bpm:null,key:null}); a.bus.send('mixer.channel1.volume',0.3); a.bus.send('deck1.play'); await new Promise(r=>setTimeout(r,800)); return a.engine.getState().decks[0].status})()`);
  return A;
}

/** Attach to another page target of the same Electron (e.g. the audience window). Returns { send, ev, shot, close } or null. */
export async function attachTarget(port, urlRe, out) {
  const l = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const t = l.find((x) => x.type === "page" && urlRe.test(x.url)); if (!t) return null;
  const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
  let id = 0; const pend = new Map();
  const errors = [];
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); } else if (d.method === "Runtime.exceptionThrown") errors.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text); else if (d.method === "Runtime.consoleAPICalled" && (d.params.type === "error" || d.params.type === "warning")) errors.push(d.params.type + ": " + d.params.args.map((a) => a.value ?? a.description).join(" ").slice(0, 300)); };
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); setTimeout(() => { if (pend.has(i)) { pend.delete(i); r({ error: "timeout" }); } }, 8000); });
  const ev = async (expr) => { const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }); return r.result?.result?.value ?? r.result?.exceptionDetails?.text ?? r.error; };
  const shot = async (name) => { const r = await send("Page.captureScreenshot", { format: "png" }); if (r.result) writeFileSync(`${out}/${name}.png`, Buffer.from(r.result.data, "base64")); return !!r.result; };
  await send("Runtime.enable");
  return { send, ev, shot, errors, url: t.url, close: () => { try { ws.close(); } catch {} } };
}
