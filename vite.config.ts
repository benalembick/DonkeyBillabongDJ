import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
import pkg from "./package.json" with { type: "json" };

// "owner/name" of the GitHub repo that hosts desktop releases (from package.json "repository").
const repo = /github\.com\/([^/]+\/[^/.]+)/.exec(pkg.repository?.url ?? "")?.[1] ?? "";

/** Timing-sensitive test files: run serially after everything else (see `test.projects`). */
const SERIAL_TESTS = ["tests/perf/**/*.test.ts", "tests/keylock.test.ts", "tests/separator.test.ts"];

// Production-only CSP. The dev server needs inline scripts for React Fast Refresh.
const CSP =
  "default-src 'self'; script-src 'self' https://js-cdn.music.apple.com; style-src 'self' 'unsafe-inline'; frame-src https://*.apple.com; " +
  "img-src 'self' data: blob: https: dbdj-art: dbdj-media:; media-src 'self' blob: dbdj-media:; worker-src 'self' blob:; connect-src 'self' https: blob: data: dbdj-media:";

function productionCsp(): Plugin {
  return {
    name: "dbdj-production-csp",
    apply: "build",
    transformIndexHtml: (html) =>
      html.replace("<head>", `<head>\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`),
  };
}

export default defineConfig({
  plugins: [react(), productionCsp()],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __GITHUB_REPO__: JSON.stringify(repo),
  },
  // Relative base so the built renderer loads from file:// inside Electron.
  base: "./",
  server: { host: "127.0.0.1", port: 5173, strictPort: true },
  build: { outDir: "dist", target: "es2022", sourcemap: true, rollupOptions: { input: { index: path.resolve(__dirname, "index.html"), audience: path.resolve(__dirname, "audience.html"), console: path.resolve(__dirname, "console.html") } } },
  worker: { format: "es" },
  test: {
    environment: "node",
    // On CI (shared runners, ~2,000 tests) the timing-sensitive tests occasionally miss a timeout or budget that passes
    // on rerun, which failed a release build. Retry on CI only; locally a failure is always reported at once.
    retry: process.env.CI ? 2 : 0,
    // Two groups. "unit": every functional test file, in parallel. "serial": wall-clock real-time budgets
    // (tests/perf/, the key lock budget) and the CPU-heavy separator tests — run one file at a time, and only
    // after the parallel group has finished, so they measure the code rather than CPU contention from ~90
    // other test files on a hybrid laptop CPU. `npm test` runs both; `npm run test:perf` runs the serial group.
    projects: [
      { extends: true, test: { name: "unit", include: ["tests/**/*.test.ts"], exclude: [...SERIAL_TESTS, "**/node_modules/**"], testTimeout: 15_000 } },
      // Serial benchmarks enforce their own numeric budgets. The longer wall-clock allowance prevents setup,
      // JIT and fixture construction from masking a passing measured budget on slower/thermally limited hosts.
      { extends: true, test: { name: "serial", include: SERIAL_TESTS, fileParallelism: false, testTimeout: 20_000, sequence: { groupOrder: 1 } } },
    ],
  },
});
