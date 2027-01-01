import { defineConfig } from "vite";
import path from "node:path";

const here = import.meta.dirname;

/** Builds the Screen Wall receiver (src/screenwall/web) into dist/screenwall, which the desktop app serves on the LAN. */
export default defineConfig({
  root: path.resolve(here, "src/screenwall/web"),
  base: "./",
  publicDir: path.resolve(here, "src/screenwall/web/public"),
  build: { outDir: path.resolve(here, "dist/screenwall"), emptyOutDir: true, target: "safari15", sourcemap: false, cssTarget: "safari15" },
});
