import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

const here = import.meta.dirname;
import pkg from "./package.json" with { type: "json" };

/**
 * Builds the phone companion (src/remote/web) into dist/remote, which the desktop app serves locally.
 * Separate from the desktop renderer build: the desktop CSP, workers and Electron bridge are not shipped to phones.
 */
export default defineConfig({
  root: path.resolve(here, "src/remote/web"),
  base: "./",
  plugins: [react()],
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  publicDir: path.resolve(here, "src/remote/web/public"),
  build: { outDir: path.resolve(here, "dist/remote"), emptyOutDir: true, target: "safari15", sourcemap: false, assetsInlineLimit: 0, cssTarget: "safari15" },
});
