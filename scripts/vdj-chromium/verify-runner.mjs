// Discriminating verification of the runner (cinematic workstream CP1): requested configuration must equal the effective configuration the page reports.
//   node scripts/vdj-chromium/verify-runner.mjs [--out=<file.json>]
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(path.join(os.tmpdir(), "vdj-verify-runner-"));
const outArg = process.argv.find((a) => a.startsWith("--out="));
let n = 0; const results = []; let failed = 0;
const run = (args) => { const out = path.join(dir, `r${++n}.json`); const p = spawnSync(process.execPath, [path.join(HERE, "run.mjs"), "bench", "--dur=2000", ...args, `--out=${out}`], { encoding: "utf8" }); let doc = null; try { doc = JSON.parse(readFileSync(out, "utf8")).results[0]; } catch { /* no result */ } return { code: p.status, stderr: p.stderr, doc }; };
const check = (name, pass, detail) => { results.push({ name, pass, detail }); if (!pass) failed++; console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`); };
for (const [id, program] of [["factory.cosmic-drift", "cosmic"], ["factory.magnetic-universe", "magnetic"], ["factory.electric-organism", "organism"], ["factory.reactive-plasma", null]]) {
  const r = run([`--preset=${id}`, "--level=minimal"]); const e = r.doc?.effective;
  check(`selecting ${id} renders ${id}`, !!e && e.preset === id && r.doc.valid === true && (program === null || e.runtime?.program === program), `effective ${e?.preset}, program ${e?.runtime?.program}, drawn ${e?.runtime?.lastProgramId}`);
}
const lo = run(["--preset=factory.cosmic-drift", "--level=minimal"]), hi = run(["--preset=factory.cosmic-drift", "--level=high"]);
check("changing quality changes the effective render resolution", lo.doc?.renderResolution?.[0] === 640 && hi.doc?.renderResolution?.[0] === 1920, `minimal ${lo.doc?.renderResolution}, high ${hi.doc?.renderResolution}`);
const f0 = run(["--preset=factory.cosmic-drift", "--level=minimal", "--frame=0"]), f1 = run(["--preset=factory.cosmic-drift", "--level=minimal", "--frame=1"]);
check("--frame=0 disables framing and --frame=1 runs the framing controller", f0.doc?.effective.runtime?.framing === "off" && f1.doc?.effective.runtime?.framing !== "off" && f1.doc?.effective.runtime?.framing !== null, `frame=0 -> ${f0.doc?.effective.runtime?.framing}, frame=1 -> ${f1.doc?.effective.runtime?.framing}`);
const c0 = run(["--preset=factory.magnetic-universe", "--level=minimal", "--camera=0"]), c3 = run(["--preset=factory.magnetic-universe", "--level=minimal", "--camera=3"]);
check("camera configuration is applied", c0.doc?.effective.runtime?.cameraMode === "static" && c3.doc?.effective.runtime?.cameraMode === "fly", `camera 0 -> ${c0.doc?.effective.runtime?.cameraMode}, camera 3 -> ${c3.doc?.effective.runtime?.cameraMode}`);
const d = run(["--preset=factory.cosmic-drift", "--level=minimal", "--dur=4000"]);
check("requested duration is honoured", Math.abs((d.doc?.cells[0].t1 - d.doc?.cells[0].t0) - 4000) < 1500, `${d.doc?.cells[0].t1 - d.doc?.cells[0].t0} ms for 4000`);
const s = run(["--preset=factory.cosmic-drift", "--level=minimal", "--seed=321"]);
check("seed is applied", s.doc?.effective.seed === 321, `effective seed ${s.doc?.effective.seed}`);
const bad = spawnSync(process.execPath, [path.join(HERE, "run.mjs"), "bench", "--presett=factory.cosmic-drift"], { encoding: "utf8" });
check("unknown arguments are rejected before anything runs", bad.status === 64 && /unknown option/.test(bad.stderr), `exit ${bad.status}`);
const bad2 = spawnSync(process.execPath, [path.join(HERE, "run.mjs"), "bench", "--preset=factory.no-such-visual", "--dur=1000"], { encoding: "utf8" });
check("an unsupported preset cannot produce a passing result", bad2.status !== 0, `exit ${bad2.status}`);
if (outArg) writeFileSync(outArg.slice(6), JSON.stringify({ results, failed }, null, 1));
console.log(`\nrunner verification: ${results.length - failed} passed, ${failed} failed`); process.exit(failed ? 1 : 0);
