// Repository-owned real-Chromium harness for the VDJ visual engine. Real Electron, real WebGL, real MessageChannel, real Web Audio.
//   npm run test:vdj-chromium -- <suite> [options]
// Suites: engine | presets | assess | latency | bench | soak | feedback | framing          (see docs/testing/VDJ_STUDIO_V1_ACCEPTANCE.md)
// Options: --out=<file.json>  --timeout=<ms>  --shots=<dir>  --thumbs=<dir>  --part=<A..F|all> (assess)  --res=<WxH> (assess, default 128x72)  --only=<preset id fragments, comma list> (assess)  --minutes=<n> (soak)  --windows=<json> (bench)  --keep
// Safety: uses an isolated userData directory in the OS temp folder; never reads the music library or app database; synthetic audio only
// (a quiet oscillator, never routed to the master output of the app); kills ONLY the Electron child it started; bounded by --timeout.
import { build } from "esbuild";
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import electronPath from "electron";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "..", "..");
import { PAGE_OPTIONS, parseArgs } from "./args.mjs";
const args = process.argv.slice(2);
let parsed; try { parsed = parseArgs(args); } catch (e) { console.error("VDJ Chromium harness: invalid arguments (nothing was run):\n  " + e.problems.join("\n  ")); process.exit(64); }
const suite = parsed.suite;
const opt = (k, d) => (parsed.opts[k] !== undefined ? parsed.opts[k] : d);
const DEFAULT_TIMEOUT = { engine: 240000, presets: 420000, assess: 1500000, latency: 300000, bench: 300000, soak: 0, feedback: 300000, framing: 900000 };
const minutes = Number(opt("minutes", "30"));
const timeoutMs = Number(opt("timeout", String(suite === "soak" ? (minutes + 5) * 60000 : DEFAULT_TIMEOUT[suite])));
const tmp = mkdtempSync(path.join(os.tmpdir(), "dbdj-vdj-chromium-"));
const out = path.resolve(opt("out", path.join(tmp, `${suite}.json`)));
mkdirSync(path.dirname(out), { recursive: true });

await build({ entryPoints: [path.join(HERE, "harness.ts")], bundle: true, format: "iife", platform: "browser", target: "chrome120", outfile: path.join(tmp, "bundle.js"), logLevel: "error", absWorkingDir: REPO });
for (const f of ["page.html", "preload.cjs", "main.cjs"]) copyFileSync(path.join(HERE, f), path.join(tmp, f));

const query = new URLSearchParams({ suite, ...Object.fromEntries(PAGE_OPTIONS.filter((k) => parsed.opts[k] !== undefined).map((k) => [k, parsed.opts[k]])), part: opt("part", "all"), res: opt("res", "128x72"), minutes: String(minutes) }).toString();
let windows = opt("windows", ""); windows = windows ? JSON.parse(windows) : undefined;
const cfg = { tmp, out, suite, query, timeoutMs, windows: windows?.map((w) => ({ ...w, query: query + "&" + (w.query || "") })), shotsDir: opt("shots", ""), thumbsDir: opt("thumbs", "") };
const child = spawn(electronPath, [path.join(tmp, "main.cjs"), JSON.stringify(cfg)], { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
let killed = false;
const killTree = () => { if (killed || child.exitCode !== null) return; killed = true; if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"]); else child.kill("SIGKILL"); };
process.on("SIGINT", () => { killTree(); process.exit(130); });
process.on("exit", killTree);
const guard = setTimeout(() => { console.error(`Timed out after ${timeoutMs} ms; stopping the harness process tree.`); killTree(); }, timeoutMs + 5000);
child.stderr.on("data", (d) => { const s = String(d); if (!/Autofill|DevTools|dbus|GPU process|ERROR:/i.test(s)) process.stderr.write(s); });
const code = await new Promise((r) => child.on("exit", (c) => r(c)));
clearTimeout(guard);

import { createHash } from "node:crypto";
/** Reproducibility metadata (appended to every result): what code, what arguments, what machine, when. */
function reproducibility() {
  const git = (a) => { try { return spawnSync("git", a, { cwd: REPO, encoding: "utf8" }).stdout.trim(); } catch { return ""; } };
  const diff = git(["diff", "HEAD", "--stat"]) + git(["ls-files", "--others", "--exclude-standard"]);
  let harnessHash = ""; try { harnessHash = createHash("sha1").update(readFileSync(path.join(HERE, "harness.ts"))).update(readFileSync(path.join(HERE, "args.mjs"))).update(readFileSync(path.join(HERE, "run.mjs"))).digest("hex").slice(0, 12); } catch { /* optional */ }
  let version = ""; try { version = JSON.parse(readFileSync(path.join(REPO, "package.json"), "utf8")).version; } catch { /* optional */ }
  return { appVersion: version, gitHead: git(["rev-parse", "--short", "HEAD"]), workingTreeFingerprint: createHash("sha1").update(diff).digest("hex").slice(0, 12), harnessFingerprint: harnessHash, args: process.argv.slice(2), suite, nodeVersion: process.version, platform: process.platform + " " + os.release(), cpus: os.cpus()[0]?.model ?? null, cpuCount: os.cpus().length, totalMemGB: +(os.totalmem() / 2 ** 30).toFixed(1), date: new Date().toISOString(), concurrentWorkloadNote: "A run is not isolated from other programs on the machine; see hostSamples (system CPU) in this file and the register for contention." };
}
let ok = false, reason = "";
if (existsSync(out)) {
  const doc = JSON.parse(readFileSync(out, "utf8"));
  const results = doc.results || [];
  // Attach host CPU observations to timed cells (t0/t1 epoch ms reported by the page).
  const hs = (doc.hostSamples || []).filter((s) => s.gpuCpu !== undefined);
  const attach = (cell) => { const w = hs.filter((s) => s.t >= cell.t0 && s.t <= cell.t1); if (w.length) cell.host = { samples: w.length, gpuCpuPct: +(w.reduce((a, s) => a + s.gpuCpu, 0) / w.length).toFixed(1), rendererCpuPct: +(w.reduce((a, s) => a + s.rendererCpu, 0) / w.length).toFixed(1), systemCpuPct: +(w.reduce((a, s) => a + (s.systemCpu ?? 0), 0) / w.length).toFixed(1) }; };
  for (const r of results) for (const c of r.cells || []) if (c.t0 && c.t1) attach(c);
  doc.meta = reproducibility();
  writeFileSync(out, JSON.stringify(doc, null, 1));
  let pass = 0, fail = 0;
  for (const r of results) for (const c of r.checks || []) { console.log(`${c.pass ? "PASS" : "FAIL"}  ${c.name}${c.detail ? "  — " + c.detail : ""}`); c.pass ? pass++ : fail++; }
  for (const r of results) if (r.error) { console.log("ERROR " + r.error); fail++; }
  console.log(`\nVDJ Chromium harness [${suite}]: ${pass} passed, ${fail} failed. Result: ${out}`);
  ok = fail === 0;
} else reason = code === 2 ? "timed out" : `no result written (exit ${code})`;
if (reason) console.error(`VDJ Chromium harness [${suite}] failed: ${reason}`);
if (!parsed.opts.keep) { try { rmSync(tmp, { recursive: true, force: true }); } catch { /* temp cleanup is best effort */ } } else console.log(`kept ${tmp}`);
process.exit(ok ? 0 : 1);
