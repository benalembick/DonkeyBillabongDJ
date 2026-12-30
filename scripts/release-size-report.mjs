#!/usr/bin/env node
/**
 * Release size report (PKG-01). Usage:
 *   node scripts/release-size-report.mjs <unpacked-app-dir> [--installer <file>] [--history docs/release-sizes.json] [--warn-mb 50] [--warn-pct 10] [--record]
 * <unpacked-app-dir> is electron-builder's `win-unpacked`, or `<name>.app/Contents` on macOS (the folder that contains `Resources/app.asar` or `resources/app.asar`).
 * Reports installed size, installer size, the app archive by top-level folder / dependency, unpacked native libraries, files that must never ship,
 * and growth against the last recorded release. Exit code 1 when a forbidden path is packed or growth exceeds BOTH-sided thresholds (warn-mb OR warn-pct).
 */
import fs from "node:fs"; import path from "node:path";
const args = process.argv.slice(2); const dir = args.find((a) => !a.startsWith("--")); const opt = (n, d) => { const i = args.indexOf("--" + n); return i >= 0 ? args[i + 1] : d; };
if (!dir) { console.error("usage: release-size-report.mjs <unpacked-app-dir> [--installer f] [--history f] [--warn-mb 50] [--warn-pct 10] [--record]"); process.exit(2); }
const WARN_MB = Number(opt("warn-mb", 50)), WARN_PCT = Number(opt("warn-pct", 10)); const historyFile = opt("history", "docs/release-sizes.json");
const MB = (n) => (n / 1048576).toFixed(1);
const FORBIDDEN = [/^docs\//, /^\.tmp\//, /^tests\//, /^src\//, /^scripts\//, /^release\//, /^\.claude\//, /\.map$/];
function walk(p, f) { for (const e of fs.readdirSync(p, { withFileTypes: true })) { const q = path.join(p, e.name); if (e.isDirectory()) walk(q, f); else f(q, fs.statSync(q).size); } }
let installed = 0; walk(dir, (_, s) => { installed += s; });
const asarPath = ["resources/app.asar", "Resources/app.asar"].map((x) => path.join(dir, x)).find((x) => fs.existsSync(x));
const byTop = {}, bad = []; let asarFiles = 0; const dup = new Map();
if (asarPath) {
  const fd = fs.openSync(asarPath, "r"); const b = Buffer.alloc(16); fs.readSync(fd, b, 0, 16, 0); const n = b.readUInt32LE(12); const hb = Buffer.alloc(n); fs.readSync(fd, hb, 0, n, 16); fs.closeSync(fd);
  (function w(node, p) { for (const [k, v] of Object.entries(node.files || {})) { const q = p ? p + "/" + k : k; if (v.files) { w(v, q); continue; } asarFiles++; const sz = +v.size || 0; const parts = q.split("/"); const key = parts[0] === "node_modules" ? parts.slice(0, parts[1]?.startsWith("@") ? 3 : 2).join("/") : parts[0]; byTop[key] = (byTop[key] || 0) + sz; if (FORBIDDEN.some((r) => r.test(q)) && !q.startsWith("node_modules/")) bad.push(q); if (v.integrity?.hash && sz > 262144) { const d = dup.get(v.integrity.hash); if (d) d.n++; else dup.set(v.integrity.hash, { n: 1, sz, p: q }); } } })(JSON.parse(hb.toString("utf8")), "");
}
const dupBytes = [...dup.values()].reduce((s, d) => s + (d.n > 1 ? d.sz * (d.n - 1) : 0), 0);
const installerFile = opt("installer", null); const installer = installerFile && fs.existsSync(installerFile) ? fs.statSync(installerFile).size : null;
const version = JSON.parse(fs.readFileSync("package.json", "utf8")).version;
const cur = { version, at: new Date().toISOString(), installedMB: +MB(installed), installerMB: installer == null ? null : +MB(installer), asarMB: asarPath ? +MB(fs.statSync(asarPath).size) : null };
let hist = []; try { hist = JSON.parse(fs.readFileSync(historyFile, "utf8")); } catch { /* first report */ }
const prev = [...hist].reverse().find((h) => h.version !== version) ?? null;
console.log(`Release size report ${version}\n  installed ${cur.installedMB} MB${cur.installerMB == null ? "" : ` · installer ${cur.installerMB} MB`} · app archive ${cur.asarMB ?? "n/a"} MB (${asarFiles} files)`);
console.log("  archive by folder / dependency:"); for (const [k, v] of Object.entries(byTop).sort((a, b) => b[1] - a[1]).slice(0, 12)) console.log(`   ${MB(v).padStart(8)} MB  ${k}`);
if (dupBytes > 1048576) console.log(`  WARNING duplicated archive content: ${MB(dupBytes)} MB`);
let fail = false;
if (bad.length) { fail = true; console.log(`  FAIL ${bad.length} development / evidence files are packed, e.g. ${bad.slice(0, 5).join(", ")}`); }
if (prev) { const d = cur.installedMB - prev.installedMB, pct = prev.installedMB ? (d / prev.installedMB) * 100 : 0; const over = d > WARN_MB || pct > WARN_PCT; console.log(`  vs ${prev.version}: ${d >= 0 ? "+" : ""}${d.toFixed(1)} MB (${pct.toFixed(1)}%)${over ? `  WARNING above the ${WARN_MB} MB / ${WARN_PCT}% threshold` : ""}`); if (over) fail = true; } else console.log("  no earlier release recorded to compare with");
if (args.includes("--record")) { hist = hist.filter((h) => h.version !== version); hist.push({ ...cur, categoriesMB: Object.fromEntries(Object.entries(byTop).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, v]) => [k, +MB(v)])) }); fs.mkdirSync(path.dirname(historyFile), { recursive: true }); fs.writeFileSync(historyFile, JSON.stringify(hist, null, 2)); console.log(`  recorded in ${historyFile}`); }
process.exit(fail ? 1 : 0);
