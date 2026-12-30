// Argument contract of the VDJ Chromium harness runner (cinematic workstream WP4 / CP1).
// History: the runner used to forward only a fixed list of options and silently drop everything else, so "--preset=..." and "--frame=0" had no effect while the run
// still "passed" (see docs/VDJ_CINEMATIC_WORKSTREAM_PROGRESS.md, evidence audit). This module is the single source of truth: every option is declared with the suites it
// applies to and a validator, unknown options and invalid values are errors, and nothing is ever ignored.
export const SUITES = ["engine", "presets", "assess", "latency", "bench", "soak", "feedback", "framing"];
const int = (lo, hi) => (v) => /^\d+$/.test(v) && +v >= lo && +v <= hi ? null : `an integer from ${lo} to ${hi}`;
const oneOf = (...xs) => (v) => (xs.includes(v) ? null : `one of ${xs.join(", ")}`);
const any = () => null;
const res = (v) => (/^\d{2,4}x\d{2,4}$/.test(v) ? null : "WIDTHxHEIGHT, e.g. 1280x720");
const presetId = (v) => (/^factory\.[a-z0-9-]+$/.test(v) ? null : "a factory preset id such as factory.cosmic-drift");
const list = (v) => (/^[a-z0-9.,-]+$/.test(v) ? null : "a comma list of preset id fragments");
const json = (v) => { try { JSON.parse(v); return null; } catch { return "valid JSON"; } };
const LEVELS = ["minimal", "low", "standard", "high"];
const ALL = SUITES;
/** option -> { suites, check, doc } */
export const OPTIONS = {
  out: { suites: ALL, check: any, doc: "result file" },
  timeout: { suites: ALL, check: int(1000, 10800000), doc: "ms" },
  shots: { suites: ALL, check: any, doc: "screenshot directory" },
  thumbs: { suites: ALL, check: any, doc: "thumbnail directory" },
  keep: { suites: ALL, flag: true, doc: "keep the temp directory" },
  part: { suites: ["assess", "framing", "feedback"], check: (v) => (/^[A-Za-z0-9]+$/.test(v) ? null : "a part name"), doc: "harness part" },
  res: { suites: ["assess"], check: res, doc: "assessment resolution" },
  only: { suites: ["assess", "framing", "feedback"], check: list, doc: "preset id fragments" },
  quick: { suites: ["assess"], check: oneOf("0", "1"), doc: "quick sweep" },
  stream: { suites: ["assess"], check: oneOf("cal", "legacy"), doc: "audio stream: cal (calibrated, production default) or legacy" },
  legacy: { suites: ["assess", "framing"], check: (v) => (v.split(",").every((x) => ["treble", "orbit", "accents", "all"].includes(x)) ? null : "treble, orbit, accents or all"), doc: "engineering A/B switches" },
  shots2: { suites: ["framing"], check: oneOf("0", "1"), doc: "multi-camera screenshots" },
  minutes: { suites: ["soak"], check: int(1, 600), doc: "soak duration" },
  windows: { suites: ["bench"], check: json, doc: "window matrix" },
  preset: { suites: ["bench", "framing"], check: presetId, doc: "visualiser to benchmark" },
  level: { suites: ["bench", "soak", "framing"], check: oneOf(...LEVELS), doc: "requested quality" },
  w: { suites: ["bench"], check: int(64, 7680), doc: "width" },
  h: { suites: ["bench"], check: int(64, 4320), doc: "height" },
  dur: { suites: ["bench"], check: int(1000, 3600000), doc: "measurement duration, ms" },
  switch: { suites: ["soak"], check: int(5, 600), doc: "seconds between visual switches" },
  frame: { suites: ["bench", "assess"], check: oneOf("0", "1"), doc: "automatic framing forced off/on" },
  cine: { suites: ["bench", "soak"], check: oneOf("0", "1"), doc: "apply the cinematic configuration" },
  camera: { suites: ["bench"], check: oneOf("0", "1", "2", "3", "4", "5"), doc: "camera mode index" },
  seed: { suites: ["bench"], check: int(0, 999), doc: "formation/evolution seed" },
  audio: { suites: ["bench"], check: oneOf("silence", "low-energy", "high-energy", "bass-dominant", "treble-dominant", "beat-events", "tempo-change", "hostile-onsets", "representative"), doc: "synthetic audio fixture" },
  label: { suites: ["bench"], check: (v) => (/^[\w .-]{1,60}$/.test(v) ? null : "a short label"), doc: "output label" },
};
/** Parse argv (without node and script). Returns { suite, opts } or throws Error with every problem listed. */
export function parseArgs(argv) {
  const problems = []; let suite = null; const opts = {};
  for (const a of argv) {
    if (!a.startsWith("--")) { if (suite === null) suite = a; else problems.push(`unexpected extra argument "${a}"`); continue; }
    const eq = a.indexOf("="); const k = a.slice(2, eq < 0 ? undefined : eq), v = eq < 0 ? null : a.slice(eq + 1);
    const spec = OPTIONS[k];
    if (!spec) { problems.push(`unknown option --${k}`); continue; }
    if (spec.flag) { if (v !== null) problems.push(`--${k} takes no value`); opts[k] = "1"; continue; }
    if (v === null || v === "") { problems.push(`--${k} needs a value`); continue; }
    const why = spec.check(v); if (why) problems.push(`--${k}=${v} is invalid: expected ${why}`);
    opts[k] = v;
  }
  suite = suite ?? "engine";
  if (!SUITES.includes(suite)) problems.push(`unknown suite "${suite}" (use one of ${SUITES.join(", ")})`);
  else for (const k of Object.keys(opts)) if (!OPTIONS[k].suites.includes(suite)) problems.push(`--${k} is not supported by the ${suite} suite (supported by: ${OPTIONS[k].suites.join(", ")})`);
  if (problems.length) { const e = new Error(problems.join("\n")); e.problems = problems; throw e; }
  return { suite, opts };
}
/** Options that are forwarded to the page as the query string (everything the page reads). */
export const PAGE_OPTIONS = ["part", "res", "only", "quick", "legacy", "shots2", "minutes", "switch", "preset", "level", "w", "h", "dur", "frame", "cine", "camera", "seed", "audio", "label", "stream"];
