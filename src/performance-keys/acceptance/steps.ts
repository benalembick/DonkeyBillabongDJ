/**
 * Hardware acceptance (WP19). The guided tests, the automatic diagnostics that can be captured without a person, and the result log.
 * Honesty rule: an automatic reading never marks a physical or listening step as passed. It only records what the app can see
 * ("UMX 25 is connected"). Pass / Fail / Notes for those steps are the person's, and only a person's Pass counts as accepted.
 */
export type Verdict = "" | "pass" | "fail" | "skip";
export type Section = "umx25" | "ddjsb" | "launchpad" | "combined" | "midimap" | "headphones" | "latency" | "instruments" | "stretch" | "recording" | "av" | "windows";
export const SECTIONS: { id: Section; title: string }[] = [
  { id: "umx25", title: "Behringer UMX25" }, { id: "ddjsb", title: "DDJ-SB with the keys" }, { id: "launchpad", title: "Launchpad MK2" }, { id: "combined", title: "All controllers together" },
  { id: "midimap", title: "MIDI mapping" }, { id: "headphones", title: "Headphone routing and levels" }, { id: "latency", title: "Audio latency" }, { id: "instruments", title: "Instrument quality" },
  { id: "stretch", title: "Time-stretch and pitch" }, { id: "recording", title: "Recording and comping" }, { id: "av", title: "Audiovisual integration" }, { id: "windows", title: "Windows and monitors" },
];

/** Ids of readings the app can take by itself (see `evaluate`). */
export type DiagId = "umx" | "ddj" | "lp" | "profile" | "audio" | "rate" | "latency" | "stretch" | "record" | "screens" | "popout" | "fixtures" | "armed" | "show" | "published";
export interface Step { id: string; section: Section; title: string; how: string; expect: string; /** What a person must do: a physical/listening judgement. */ kind: "physical" | "listening" | "auto"; diag?: DiagId[] }

export const STEPS: Step[] = [
  { id: "umx.keys", section: "umx25", kind: "physical", diag: ["umx", "profile"], title: "Every key, wheel, slider and knob", how: "Settings → Keyboard map. Press keys, move both wheels, the slider, every knob and B1–B6.", expect: "Each control lights or moves on the diagram; MIDI Learn can assign a knob." },
  { id: "umx.feel", section: "umx25", kind: "listening", diag: ["umx", "audio"], title: "Playing feel and velocity", how: "Instruments → Festival Synth. Play ten notes fast, then soft and hard.", expect: "No stuck or missed notes; soft and hard notes clearly differ; a held chord releases cleanly." },
  { id: "umx.oct", section: "umx25", kind: "physical", diag: ["umx"], title: "Octave buttons and sustain", how: "Use the octave buttons (and sustain if connected) while playing.", expect: "Octave shifts as labelled and the on-screen keyboard follows." },
  { id: "ddj.decks", section: "ddjsb", kind: "physical", diag: ["ddj"], title: "Decks keep playing while you play keys", how: "Load tracks on both decks, play, jog and crossfade while playing the keys.", expect: "Decks never glitch, stop or jump." },
  { id: "ddj.cue", section: "ddjsb", kind: "physical", diag: ["ddj", "audio"], title: "Headphone cue of a Keys strip", how: "Keys mixer: press C on Synth, then on Drums, with the DDJ-SB headphone cue on.", expect: "Only that source is in the headphones; C off removes it." },
  { id: "ddj.key", section: "ddjsb", kind: "listening", diag: ["ddj"], title: "Smart Play follows the master deck", how: "Play a track with a known key; set it master. Change master to another deck.", expect: "The scale shown and the notes marked in key follow the master deck." },
  { id: "lp.map", section: "launchpad", kind: "physical", diag: ["lp"], title: "Launchpad map matches the real pads", how: "Settings → Launchpad MK2 map. Step through each bank and compare with the real Launchpad.", expect: "Pad labels and colours match what the Launchpad shows." },
  { id: "lp.act", section: "launchpad", kind: "physical", diag: ["lp"], title: "Pads do what the map says", how: "Press note, drum, sample, session, macro pads; then the panic pad.", expect: "Each does its labelled job; pad lights follow state; Panic silences everything." },
  { id: "all.three", section: "combined", kind: "physical", diag: ["umx", "ddj", "lp"], title: "UMX25, DDJ-SB and Launchpad together", how: "With all three connected, play all of them at once for two minutes.", expect: "No dropouts, no cross-triggering, no stuck notes." },
  { id: "all.replug", section: "combined", kind: "physical", diag: ["umx"], title: "Unplug and re-plug", how: "Unplug the UMX25 while playing, wait three seconds, plug it back in.", expect: "It reconnects without restarting the app; no hanging notes." },
  { id: "map.learn", section: "midimap", kind: "physical", diag: ["umx", "profile"], title: "MIDI Learn and the factory profiles", how: "Settings → Control mapping: Learn a knob to a parameter and move it. Check the default profile is the UMX25 one.", expect: "The knob moves the parameter; the right profile is chosen automatically." },
  { id: "map.monitor", section: "midimap", kind: "physical", diag: ["umx"], title: "MIDI monitor shows real messages", how: "Settings → MIDI monitor, then play and turn controls.", expect: "Messages appear with correct channel, note and value." },
  { id: "hp.route", section: "headphones", kind: "listening", diag: ["audio"], title: "Output device and headphones", how: "Pick the output in Settings; play the keys through master, then cue only.", expect: "Keys heard on master; cue heard in headphones only when C is on." },
  { id: "hp.levels", section: "headphones", kind: "listening", diag: ["audio"], title: "Strip faders, mute, solo and clipping", how: "Mute, solo and fade Synth, Sampler, Drums, Transitions; play a loud chord.", expect: "Each does what it says; the limiter prevents clipping." },
  { id: "lat.report", section: "latency", kind: "auto", diag: ["audio", "latency"], title: "Reported output latency", how: "Read automatically (Run diagnostics).", expect: "Recorded for the report. The browser's own figure, not a measurement." },
  { id: "lat.loop", section: "latency", kind: "physical", diag: ["latency"], title: "Measured loopback latency", how: "Press 'Measure real latency' in Audio diagnostics with a microphone next to a speaker (low volume).", expect: "A round-trip figure and a verdict appear; the result is saved here." },
  { id: "lat.feel", section: "latency", kind: "listening", diag: ["latency"], title: "Does it feel tight enough?", how: "Play fast runs and a drum pattern.", expect: "Answer honestly: tight, slightly late, or too late." },
  { id: "ins.presets", section: "instruments", kind: "listening", diag: ["audio"], title: "Instrument presets you would use live", how: "Audition five presets (Festival Synth, House Piano, Disco Strings, Dance Bass, Warm Ambient Pad).", expect: "No clicks, zipper noise or harsh highs; volume balanced." },
  { id: "ins.lfo", section: "instruments", kind: "listening", diag: ["audio"], title: "Tempo-synced LFO", how: "Instruments → Modulation: LFO 1 → cutoff, Synced 1/8, with a deck playing.", expect: "The wobble locks to the beat and changes with the deck's tempo." },
  { id: "st.prepared", section: "stretch", kind: "listening", diag: ["audio"], title: "Prepared engine quality", how: "Remix: play a drum loop, a vocal and a pad at ±3 and ±7 semitones and 0.75× / 1.25× speed (Engine: Prepared).", expect: "Artefacts acceptable for performance; pitch and tempo independent." },
  { id: "st.live", section: "stretch", kind: "listening", diag: ["stretch"], title: "Live engine quality", how: "Same material with Engine: Live.", expect: "Comparable to Prepared, and playable immediately on every note." },
  { id: "rec.take", section: "recording", kind: "physical", diag: ["record"], title: "Record audio and a MIDI take", how: "Recording workspace: record with audio, stop, play back.", expect: "A take with audio appears; the WAV plays in Production Studio." },
  { id: "rec.comp", section: "recording", kind: "listening", diag: ["record"], title: "Comping, lane volume and punch-in", how: "Comp three takes; adjust lane volume and mute; Punch in over a selection.", expect: "Crossfades are clean; the punch-in join is not audible or can be nudged right." },
  { id: "av.light", section: "av", kind: "physical", diag: ["fixtures", "armed"], title: "Lights follow the keys (you arm the output)", how: "Visuals: check 'Which lights respond', set white if a PAR is dark, arm in Lighting yourself, play.", expect: "Fixtures follow velocity; hold and VDJ-colour options behave as labelled." },
  { id: "av.vdj", section: "av", kind: "physical", diag: ["show"], title: "VDJ visuals follow the keys", how: "Visuals: map note velocity to a VDJ parameter and play.", expect: "The VDJ visual responds." },
  { id: "av.stage", section: "av", kind: "physical", diag: ["fixtures"], title: "Virtual Stage mirrors the rig", how: "Visuals: tick the embedded Virtual Stage and play.", expect: "The stage shows the same fixtures responding." },
  { id: "av.studio", section: "av", kind: "physical", diag: ["published"], title: "Production Studio hand-offs", how: "Publish a pattern from Production Studio to Keys; save a take back to Production Studio.", expect: "Both appear on the other side." },
  { id: "win.pop", section: "windows", kind: "auto", diag: ["popout", "screens"], title: "Pop-out window opens, shares state, closes", how: "Press 'Test pop-out window now'.", expect: "A window opens, shows the panel, a change in it appears in the main window, closing docks the panel." },
  { id: "win.multi", section: "windows", kind: "physical", diag: ["screens"], title: "Pop-out on a second monitor", how: "Pop a panel out, use ⇄ to send it to another monitor, close and reopen it, then unplug the monitor and reopen.", expect: "It lands on the other monitor, reopens there, and comes back to the main screen when that monitor is gone." },
  { id: "win.scale", section: "windows", kind: "physical", diag: ["screens"], title: "Interface scale on your screen", how: "Settings → Interface scale 80 % and 140 %.", expect: "Nothing is cut off or overlapping; the keyboard controls are readable." },
];

export interface Result { verdict: Verdict; notes: string; at: number }
export interface DiagReading { id: DiagId; label: string; status: "ok" | "warn" | "missing" | "info"; detail: string }

/** What the app can see. Every field is optional/nullable: a missing one is reported as "not available", never guessed. */
export interface DiagInput {
  ports: { name: string; connected: boolean; driverId?: string | null; mappingName?: string | null }[];
  keyboards: { name: string; connected: boolean; profileId: string }[];
  audio: { state: string; sampleRate: number; baseLatencyMs: number | null; outputLatencyMs: number | null } | null;
  loopback: { roundTripMs: number; oneWayMs: number; at: number } | null;
  liveStretch: boolean | null; recordingAvailable: boolean | null;
  screens: { count: number; extended: boolean; note: string } | null; popout: { ok: boolean; detail: string; at: number } | null;
  fixtures: number | null; armed: boolean | null; showControl: boolean | null; published: number | null;
}

const has = (n: string, re: RegExp) => re.test(n);
export function evaluate(i: DiagInput): DiagReading[] {
  const out: DiagReading[] = []; const live = i.ports.filter((p) => p.connected);
  const find = (re: RegExp) => live.find((p) => has(p.name, re));
  const umx = find(/umx\s*-?\s*25/i) ?? i.keyboards.find((k) => k.connected && has(k.name, /umx/i));
  out.push(umx ? { id: "umx", label: "UMX25", status: "ok", detail: `${umx.name} is connected.` } : { id: "umx", label: "UMX25", status: "missing", detail: "No UMX25 found. Connect it by USB." });
  const ddj = find(/ddj/i); out.push(ddj ? { id: "ddj", label: "DDJ-SB", status: "ok", detail: `${ddj.name} is connected${ddj.mappingName ? ` (${ddj.mappingName})` : ""}.` } : { id: "ddj", label: "DDJ-SB", status: "missing", detail: "No DDJ controller found." });
  const lp = find(/launchpad/i); out.push(lp ? { id: "lp", label: "Launchpad MK2", status: "ok", detail: `${lp.name} is connected${lp.driverId ? " and handled by its driver" : ""}.` } : { id: "lp", label: "Launchpad MK2", status: "missing", detail: "No Launchpad found." });
  const kb = i.keyboards.find((k) => k.connected);
  out.push(kb ? { id: "profile", label: "Keyboard profile", status: /umx/i.test(kb.name) && !/umx/i.test(kb.profileId) ? "warn" : "ok", detail: `${kb.name} uses profile “${kb.profileId}”.${/umx/i.test(kb.name) && !/umx/i.test(kb.profileId) ? " The UMX25 profile is not selected; the factory one is recommended." : ""}` } : { id: "profile", label: "Keyboard profile", status: "missing", detail: "No hardware keyboard is using a profile." });
  const a = i.audio;
  out.push(a ? { id: "audio", label: "Instrument audio", status: a.state === "ready" ? "ok" : "warn", detail: `State ${a.state}${a.sampleRate ? `, ${a.sampleRate} Hz` : ""}.` } : { id: "audio", label: "Instrument audio", status: "missing", detail: "The Keys sound is not available." });
  out.push(a && a.sampleRate === 0 ? { id: "rate", label: "Sample rate", status: "info", detail: "Audio has not started yet (press Run diagnostics, or play a note)." } : a ? { id: "rate", label: "Sample rate", status: a.sampleRate === 48000 || a.sampleRate === 44100 ? "ok" : "warn", detail: `${a.sampleRate} Hz${a.sampleRate === 48000 || a.sampleRate === 44100 ? "" : " (unusual: set the output device to 48,000 Hz)"}.` } : { id: "rate", label: "Sample rate", status: "missing", detail: "Unknown." });
  const rep = a && a.baseLatencyMs !== null && a.outputLatencyMs !== null ? a.baseLatencyMs + a.outputLatencyMs : null;
  const lb = i.loopback;
  out.push({ id: "latency", label: "Latency", status: lb ? (lb.oneWayMs < 40 ? "ok" : "warn") : rep !== null ? (rep < 60 ? "info" : "warn") : "missing",
    detail: `${rep !== null ? `Reported ${rep.toFixed(0)} ms (browser's figure). ` : ""}${lb ? `Measured round trip ${lb.roundTripMs.toFixed(1)} ms, one-way estimate ${lb.oneWayMs.toFixed(1)} ms.` : "No loopback measurement yet."}` });
  out.push({ id: "stretch", label: "Live stretch engine", status: i.liveStretch ? "ok" : i.liveStretch === false ? "warn" : "missing", detail: i.liveStretch ? "The streaming stretch worklet is loaded." : i.liveStretch === false ? "The worklet is not loaded (audio may not have started yet); Remix uses the Prepared engine." : "Unknown." });
  out.push({ id: "record", label: "Audio recording", status: i.recordingAvailable ? "ok" : "warn", detail: i.recordingAvailable ? "The desktop recorder is available." : "Audio recording needs the desktop app." });
  out.push(i.screens ? { id: "screens", label: "Screens", status: "info", detail: `${i.screens.count} screen${i.screens.count === 1 ? "" : "s"} visible to the app${i.screens.extended ? " (extended desktop)" : ""}. ${i.screens.note}` } : { id: "screens", label: "Screens", status: "missing", detail: "Not read yet." });
  out.push(i.popout ? { id: "popout", label: "Pop-out test", status: i.popout.ok ? "ok" : "warn", detail: i.popout.detail } : { id: "popout", label: "Pop-out test", status: "missing", detail: "Not run yet." });
  out.push({ id: "fixtures", label: "Lighting fixtures", status: i.fixtures === null ? "missing" : i.fixtures > 0 ? "ok" : "warn", detail: i.fixtures === null ? "Unknown." : i.fixtures > 0 ? `${i.fixtures} fixture${i.fixtures === 1 ? "" : "s"} patched.` : "No fixtures are patched in Lighting." });
  out.push({ id: "armed", label: "Lighting output", status: "info", detail: i.armed === null ? "Unknown." : i.armed ? "Armed (by you). The app never arms it." : "Not armed. Arm it yourself in Lighting to see real lights respond." });
  out.push({ id: "show", label: "Show control", status: i.showControl ? "ok" : "info", detail: i.showControl ? "Keys show control is on." : "Keys show control is off (Visuals → turn on)." });
  out.push({ id: "published", label: "Production Studio items", status: "info", detail: i.published === null ? "Unknown." : `${i.published} item${i.published === 1 ? "" : "s"} published to Keys from Production Studio.` });
  return out;
}

export interface Summary { total: number; pass: number; fail: number; skip: number; open: number }
export function summarise(results: Record<string, Result>, steps: Step[] = STEPS): Summary {
  const s: Summary = { total: steps.length, pass: 0, fail: 0, skip: 0, open: 0 };
  for (const st of steps) { const v = results[st.id]?.verdict ?? ""; if (v === "pass") s.pass++; else if (v === "fail") s.fail++; else if (v === "skip") s.skip++; else s.open++; }
  return s;
}

const KEY = "dbdj.pk.acceptance.v1";
export interface Stored { v: 1; results: Record<string, Result>; diag: { at: number; readings: DiagReading[] } | null; loopback: DiagInput["loopback"]; popout: DiagInput["popout"] }
export function sanitise(raw: unknown): Stored {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>; const results: Record<string, Result> = {}; const ids = new Set(STEPS.map((s) => s.id));
  const r = (o.results && typeof o.results === "object" ? o.results : {}) as Record<string, Record<string, unknown>>;
  for (const [k, v] of Object.entries(r)) { if (!ids.has(k) || !v) continue; const verdict = v.verdict === "pass" || v.verdict === "fail" || v.verdict === "skip" ? v.verdict : ""; results[k] = { verdict, notes: typeof v.notes === "string" ? v.notes.slice(0, 2000) : "", at: Number.isFinite(v.at) ? Number(v.at) : 0 }; }
  const d = o.diag as { at?: unknown; readings?: unknown } | null;
  const lb = o.loopback as Record<string, unknown> | null; const po = o.popout as Record<string, unknown> | null;
  return { v: 1, results, diag: d && Array.isArray(d.readings) ? { at: Number(d.at) || 0, readings: (d.readings as DiagReading[]).slice(0, 40) } : null,
    loopback: lb && Number.isFinite(lb.roundTripMs) && Number.isFinite(lb.oneWayMs) ? { roundTripMs: Number(lb.roundTripMs), oneWayMs: Number(lb.oneWayMs), at: Number(lb.at) || 0 } : null,
    popout: po && typeof po.ok === "boolean" ? { ok: po.ok, detail: String(po.detail ?? "").slice(0, 300), at: Number(po.at) || 0 } : null };
}
export function loadStored(storage: Pick<Storage, "getItem"> = localStorage): Stored { try { return sanitise(JSON.parse(storage.getItem(KEY) ?? "null")); } catch { return sanitise(null); } }
export function saveStored(s: Stored, storage: Pick<Storage, "setItem"> = localStorage): void { try { storage.setItem(KEY, JSON.stringify(s)); } catch { /* full */ } }

/** Plain-text report to keep or send back: automatic readings first, then every step with the person's verdict and notes. */
export function toMarkdown(s: Stored, meta: { appVersion: string; when: Date }): string {
  const sum = summarise(s.results); const L: string[] = [];
  L.push(`# Performance Keys hardware acceptance`, ``, `App ${meta.appVersion} · ${meta.when.toISOString().slice(0, 16).replace("T", " ")}`, ``, `**${sum.pass} passed · ${sum.fail} failed · ${sum.skip} skipped · ${sum.open} not done** of ${sum.total}. Only a person's Pass counts as accepted; automatic readings are evidence, not acceptance.`, ``);
  if (s.diag) { L.push(`## Automatic readings (${new Date(s.diag.at).toISOString().slice(0, 16).replace("T", " ")})`, ``); for (const r of s.diag.readings) L.push(`- ${r.status === "ok" ? "✔" : r.status === "warn" ? "⚠" : r.status === "missing" ? "✖" : "ℹ"} **${r.label}**: ${r.detail}`); L.push(``); }
  for (const sec of SECTIONS) {
    L.push(`## ${sec.title}`, ``);
    for (const st of STEPS.filter((x) => x.section === sec.id)) { const r = s.results[st.id]; L.push(`- [${r?.verdict === "pass" ? "x" : " "}] **${st.title}** — ${r?.verdict ? r.verdict.toUpperCase() : "NOT DONE"}${r?.notes ? ` — ${r.notes.replace(/\s+/g, " ")}` : ""}`); }
    L.push(``);
  }
  return L.join("\n");
}
