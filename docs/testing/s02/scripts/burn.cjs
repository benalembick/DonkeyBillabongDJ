// CPU contention generator (control experiment): N busy loops for D seconds. Started and killed by the measuring script only.
const { Worker, isMainThread, workerData } = require("node:worker_threads");
if (isMainThread) { const n = +process.argv[2] || 6, d = +process.argv[3] || 60; for (let i = 0; i < n; i++) new Worker(__filename, { workerData: d }); setTimeout(() => process.exit(0), d * 1000 + 500); }
else { const end = Date.now() + workerData * 1000; let x = 0; while (Date.now() < end) { x += Math.sqrt(Math.random()); } }
