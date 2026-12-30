// Bundles the Electron main + preload scripts (TypeScript) into CommonJS.
import { build } from "esbuild";

const common = {
  bundle: true,
  platform: "node",
  target: "node22",
  format: "cjs",
  sourcemap: true,
  // Loaded from node_modules at runtime: the native addon (unpacked from the asar in packaged
  // builds), electron-updater (lazy-loads its per-platform updaters), and ffmpeg-static (its
  // binary path is `__dirname`-relative — bundling it collapses that to dist-electron/).
  // unzipper (portable packages) can read zips from S3 through this optional SDK; the app never does, so it stays unresolved.
  external: ["electron", "electron-updater", "onnxruntime-node", "loopback-capture", "ffmpeg-static", "@aws-sdk/client-s3"],
  logLevel: "info",
};

await Promise.all([
  build({ ...common, entryPoints: ["electron/main.ts"], outfile: "dist-electron/main.cjs" }),
  build({ ...common, entryPoints: ["electron/preload.ts"], outfile: "dist-electron/preload.cjs" }),
  build({ ...common, entryPoints: ["electron/audiencePreload.ts"], outfile: "dist-electron/audience-preload.cjs" }),
  build({ ...common, entryPoints: ["electron/consolePreload.ts"], outfile: "dist-electron/console-preload.cjs" }),
  build({ ...common, entryPoints: ["electron/stems/worker.ts"], outfile: "dist-electron/stems-worker.cjs" }),
]);
