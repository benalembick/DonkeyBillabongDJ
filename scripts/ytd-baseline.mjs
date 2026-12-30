// YTD audio baseline. Usage: node scripts/ytd-baseline.mjs <repo with dist + node_modules> <empty work folder>. Uses a throwaway profile; plays very quiet test tones.
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
const repo = process.argv[2], work = process.argv[3];
const require = createRequire(path.join(repo, "package.json"));
const { _electron } = require("playwright");
const ffmpeg = require("ffmpeg-static");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// quiet stereo tones (~ -50 dBFS), 3 min
function wav(file, hz, secs = 180, sr = 48000) {
  const n = sr * secs, data = n * 4, b = Buffer.alloc(44 + data);
  b.write("RIFF", 0); b.writeUInt32LE(36 + data, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22);
  b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(data, 40);
  for (let i = 0; i < n; i++) { const v = Math.round(100 * Math.sin((2 * Math.PI * hz * i) / sr)); b.writeInt16LE(v, 44 + i * 4); b.writeInt16LE(v, 46 + i * 4); }
  fs.writeFileSync(file, b);
}
const tones = [220, 330, 440, 550].map((hz, i) => { const f = path.join(work, `tone${i}.wav`); wav(f, hz); return f; });
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
const profile = path.join(work, "profile");
const t0 = Date.now();
const app = await _electron.launch({ executablePath: require("electron"), args: [repo, `--user-data-dir=${profile}`], cwd: repo, env });
const results = { scenarios: [] };
try {
  const userData = await app.evaluate(({ app }) => app.getPath("userData"));
  if (path.resolve(userData).toLowerCase() !== path.resolve(profile).toLowerCase()) throw new Error("profile not isolated: " + userData);
  results.userData = userData;
  const page = await app.firstWindow();
  await page.waitForFunction(() => !!window.dbdj, null, { timeout: 60000 });
  results.startupMs = Date.now() - t0;
  await sleep(8000);
  const snap = () => page.evaluate(() => { const a = window.dbdj; return { perf: a.audio.getPerformance(), status: a.audio.getStatus(), decks: a.engine.getState().decks.map((d) => ({ status: d.status, playing: d.playing, keylock: d.keylock })) }; });
  const mem = () => app.evaluate(({ app }) => { const m = app.getAppMetrics(); return { totalMB: Math.round(m.reduce((s, p) => s + p.memory.workingSetSize, 0) / 1024), cpuPct: +m.reduce((s, p) => s + p.cpu.percentCPUUsage, 0).toFixed(1) }; });
  async function measure(name, secs = 45) {
    await sleep(3000); await mem();
    const before = await snap(); const cpu = [], ram = [];
    for (let i = 0; i < secs / 5; i++) { await sleep(5000); const m = await mem(); cpu.push(m.cpuPct); ram.push(m.totalMB); }
    const after = await snap(); const p0 = before.perf, p1 = after.perf;
    const row = { name, secs, underrunEvents: p1.playbackStats ? p1.playbackStats.underrunEvents - (p0.playbackStats?.underrunEvents ?? 0) : null,
      underrunMs: p1.playbackStats ? +(p1.playbackStats.underrunDurationMs - (p0.playbackStats?.underrunDurationMs ?? 0)).toFixed(1) : null,
      clockStalls: p1.clockStalls - p0.clockStalls, renderLoad: p1.renderCapacity, cpuPctAvg: +(cpu.reduce((a, b) => a + b, 0) / cpu.length).toFixed(1), memMBmax: Math.max(...ram),
      playing: after.decks.filter((d) => d.playing).length, keylock: after.decks.filter((d) => d.keylock).length };
    results.scenarios.push(row); console.log(JSON.stringify(row));
  }
  await measure("idle", 30);
  results.deckCount = await page.evaluate(() => window.dbdj.engine.deckCount);
  // Each scenario reloads its decks, so every track starts at zero with a known key-lock state.
  async function setup(n, keylock) {
    await page.evaluate(async ([files, n, keylock]) => {
      const a = window.dbdj, s = () => a.engine.getState().decks;
      for (let i = 0; i < a.engine.deckCount; i++) if (s()[i].playing) a.bus.send(`deck${i + 1}.play`);
      for (let i = 0; i < n; i++) {
        await a.engine.loadTrack(i, { ref: files[i], title: "tone" + i, artist: "", album: "", source: "local", bpm: null, key: null });
        a.bus.send(`mixer.channel${i + 1}.volume`, 0.3);
      }
      for (let i = 0; i < n; i++) { if (s()[i].keylock !== keylock) a.bus.send(`deck${i + 1}.keylock`); a.bus.send(`deck${i + 1}.play`); }
    }, [tones, n, keylock]);
  }
  const ffmpegLoad = () => spawn(ffmpeg, ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=1920x1080:rate=30", "-t", "600", "-c:v", "libx264", "-preset", "medium", "-f", "null", "-"], { windowsHide: true });
  for (let rep = 1; rep <= 3; rep++) {
    for (const [n, kl] of [[2, false], [2, true], [4, false], [4, true]]) {
      await setup(n, kl); await measure(`#${rep} ${n} decks${kl ? " + keylock" : ""}`, 30);
    }
    await setup(2, true); const c = ffmpegLoad(); await measure(`#${rep} 2 decks + keylock + FFmpeg x264 encode`, 30); c.kill();
    await setup(4, true); const d = ffmpegLoad(); await measure(`#${rep} 4 decks + keylock + FFmpeg x264 encode`, 30); d.kill();
  }
} finally {
  results.errors = results.errors ?? [];
  fs.writeFileSync(path.join(work, "results.json"), JSON.stringify(results, null, 2));
  await app.close().catch(() => {});
}
console.log(JSON.stringify({ userData: results.userData, startupMs: results.startupMs, deckCount: results.deckCount }));
process.exit(0);
