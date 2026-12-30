// Builds the Linux packages for this computer's CPU into release/. Run `npm run build` first.
//   node scripts/dist-linux.mjs                  every format
//   node scripts/dist-linux.mjs AppImage deb     only these
//
// Each format gets its own electron-builder run and folder: the .deb, .rpm and .pacman builds write
// resources/package-type into the unpacked app, and a shared folder would put one format's marker
// (or a half-written one) into another — the AppImage would then try to update itself as a .deb.
import { spawn } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

if (process.platform !== "linux" || !["x64", "arm64"].includes(process.arch)) {
  // The bundled FFmpeg is the one npm installed for this computer, so packages can't be built elsewhere.
  console.error("Linux packages must be built on 64-bit Intel/AMD or ARM Linux.");
  process.exit(1);
}

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "release");
if (!existsSync(path.join(root, "node_modules/ffmpeg-static/ffmpeg"))) {
  // npm 12 and later don't run packages' install scripts unless they are approved.
  console.error("The bundled FFmpeg is missing. Run: node node_modules/ffmpeg-static/install.js");
  process.exit(1);
}
const all = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).build.linux.target;
const queue = process.argv.length > 2 ? process.argv.slice(2) : [...all];
mkdirSync(out, { recursive: true });
chmodSync(path.join(root, "build/linux/start.sh"), 0o755); // a Windows checkout loses this

function build(target) {
  const dir = path.join(out, `.linux-${target}`);
  rmSync(dir, { recursive: true, force: true });
  const args = ["electron-builder", "--linux", target, `--${process.arch}`, "--publish", "never", `-c.directories.output=${dir}`];
  return new Promise((resolve, reject) => {
    const child = spawn("npx", args, {
      cwd: root,
      stdio: "inherit",
      env: { ELECTRON_BUILDER_COMPRESSION_LEVEL: "6", ...process.env },
    });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code) return reject(new Error(`${target} failed (exit ${code})`));
      // Only the AppImage updates itself, so only its update file is published.
      for (const f of readdirSync(dir)) if (f.startsWith("DonkeyBillabongDJ-Linux-") || (target === "AppImage" && /^latest.*\.yml$/.test(f))) copyFileSync(path.join(dir, f), path.join(out, f));
      rmSync(dir, { recursive: true, force: true });
      resolve();
    });
  });
}

// Two at a time: quicker than one by one without exhausting memory or disk.
const worker = async () => { while (queue.length) await build(queue.shift()); };
await Promise.all([worker(), worker()]);
