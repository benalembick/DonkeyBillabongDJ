// Generates docs/remote/PHYSICAL_DEVICE_ACCEPTANCE_TEST.md from src/remote/checklist.ts (the same list the phone shows),
// so the document and the in-app checklist can never drift. Run: node scripts/generate-remote-checklist.mjs
import { build } from "esbuild";
import { writeFileSync, mkdirSync } from "node:fs";
import { pathToFileURL } from "node:url";
import path from "node:path";
import os from "node:os";

const out = path.join(os.tmpdir(), `dbdj-checklist-${process.pid}.mjs`);
await build({ entryPoints: ["src/remote/checklist.ts"], bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "silent" });
const { CHECKLIST } = await import(pathToFileURL(out).href);

const lines = [];
lines.push("# Remote Access — physical device acceptance test", "");
lines.push("> Generated from `src/remote/checklist.ts` (`node scripts/generate-remote-checklist.mjs`). The same list is on the phone under **More → Acceptance checklist**, where each item is recorded as Pass, Fail, Not tested or N/A on the device and included when you copy the diagnostics.", "");
lines.push("**Automated browser tests are not physical-device tests.** Nothing in this table counts as accepted until a person has run it on a real phone. Leave an item as *Not tested* (or *N/A*) rather than guessing.", "");
lines.push("## Before you start", "");
lines.push("1. Run the **built** app (`npm start` after `npm run build`), not an older installed copy. Quit the app completely first.");
lines.push("2. Settings → Remote Access → turn it on, then **Pair a new device…**. Use the QR code from the *current* pairing only.");
lines.push("3. Settings → Remote Access → Remote Audio Output: enable streaming, then in Trusted devices set this phone's *Audio* to “all sources”.");
lines.push("4. Windows: if the phone cannot connect, allow the app on **Private** networks in Windows Defender Firewall (audio also needs inbound UDP).");
lines.push("5. Put the phone and the computer on the same Wi-Fi. Test with a synthetic or copied library, not your only copy.", "");
lines.push("Record for each run: phone model, iOS/Android version, browser (Safari / Chrome / Home Screen app), Wi-Fi band, and the date.", "");
lines.push("| Device | OS and browser | Date | Tester |", "|---|---|---|---|", "| | | | |", "");
for (const sec of CHECKLIST) {
  lines.push(`## ${sec.title}`, "", "| ID | Check | Result (Pass / Fail / Not tested / N/A) | Notes |", "|---|---|---|---|");
  for (const it of sec.items) lines.push(`| ${it.id} | ${it.text.replace(/\|/g, "\\|")} | Not tested | |`);
  lines.push("");
}
lines.push("## After the run", "");
lines.push("- On the phone: **More → Diagnostics → Copy / share diagnostics** and paste the result into your notes (it holds measurements and your checklist results, no PINs, tokens or file paths).");
lines.push("- On the computer: **Settings → Remote Access → Connection, audio and security diagnostics → Save diagnostic report…**.");
lines.push("- Any **Fail** is a defect to report, with the ID, what you did and what happened.", "");
mkdirSync("docs/remote", { recursive: true });
writeFileSync("docs/remote/PHYSICAL_DEVICE_ACCEPTANCE_TEST.md", lines.join("\n"), "utf8");
console.log("wrote docs/remote/PHYSICAL_DEVICE_ACCEPTANCE_TEST.md");
