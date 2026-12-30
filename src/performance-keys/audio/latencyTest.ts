/**
 * Loopback latency measurement (WP17F). The browser only REPORTS latency (baseLatency + outputLatency); this measures it:
 * a short click is played through the real Keys output path and a microphone / line input captures it again. The click's
 * scheduled audio-clock time and the time the click appears in the captured signal give the ROUND TRIP
 * (output + acoustic/cable + input). It is not one-way latency: one-way is not directly observable without extra hardware, so
 * the report shows the round trip and a "roughly half" estimate, labelled as an estimate.
 */
export interface LoopbackResult {
  trials: number; found: number; roundTripMs: { median: number; min: number; max: number } | null;
  /** Round trip / 2 (assumes the input and output paths are about equal). An estimate, never a measurement. */
  oneWayEstimateMs: number | null; noiseFloor: number; note: string;
}

/** First sample at or after `fromIndex` whose absolute value exceeds `threshold`; -1 if none. */
export function firstOnset(x: Float32Array, fromIndex: number, toIndex: number, threshold: number): number {
  for (let i = Math.max(0, fromIndex); i < Math.min(x.length, toIndex); i++) if (Math.abs(x[i]!) >= threshold) return i;
  return -1;
}

/**
 * Pure analysis: `captured` starts at audio-clock time `captureStart` (s). For each click scheduled at `clickTimes[i]`, find where it
 * shows up (before the next click) and return the delays in ms. The threshold is a multiple of the noise floor measured before the first click.
 */
export function analyseLoopback(captured: Float32Array, sampleRate: number, captureStart: number, clickTimes: number[]): { delaysMs: number[]; noiseFloor: number } {
  const first = Math.round((clickTimes[0]! - captureStart) * sampleRate);
  let nf = 0; for (let i = 0; i < Math.max(0, first - 64); i++) nf = Math.max(nf, Math.abs(captured[i]!));
  const threshold = Math.max(0.02, nf * 6);
  const delays: number[] = [];
  clickTimes.forEach((t, k) => {
    const from = Math.round((t - captureStart) * sampleRate);
    const to = k + 1 < clickTimes.length ? Math.round((clickTimes[k + 1]! - captureStart) * sampleRate) : from + Math.round(0.5 * sampleRate);
    const idx = firstOnset(captured, from, to, threshold);
    if (idx >= 0) delays.push(((idx - from) / sampleRate) * 1000);
  });
  return { delaysMs: delays, noiseFloor: nf };
}

export function summarise(delaysMs: number[], trials: number, noiseFloor: number): LoopbackResult {
  if (!delaysMs.length) return { trials, found: 0, roundTripMs: null, oneWayEstimateMs: null, noiseFloor, note: "No click was heard. Put the microphone next to a speaker (or use a cable from the output to the input), raise the room volume a little, and try again." };
  const s = [...delaysMs].sort((a, b) => a - b); const med = s[Math.floor(s.length / 2)]!;
  return { trials, found: s.length, roundTripMs: { median: med, min: s[0]!, max: s[s.length - 1]! }, oneWayEstimateMs: med / 2, noiseFloor,
    note: "Round trip includes the input device's own latency and, with a microphone, sound travel time (about 3 ms per metre). The one-way figure is only half of it." };
}

export type LatencyBand = "tight" | "good" | "noticeable" | "high";
export interface LatencyAdvice { band: LatencyBand; headline: string; steps: string[] }
/**
 * Plain-language reading of a loopback result. Bands are for the ONE-WAY estimate (what you feel between pressing a key and hearing it),
 * which for a microphone in a room is only approximate. `reportedMs` is what the browser claims (base + output latency); a large gap between
 * that and the measured figure usually means the input device or the acoustic path is adding to the round trip, not that the claim is wrong.
 */
export function adviseLatency(r: LoopbackResult, reportedMs: number | null): LatencyAdvice {
  if (!r.roundTripMs || r.oneWayEstimateMs === null) return { band: "high", headline: "No click was heard, so nothing could be measured.", steps: [
    "Put the microphone right next to a speaker, or connect the output to a line input with a cable.", "Check the input is the one you expect (Windows Sound settings → Input) and is not muted.", "Raise the speaker volume a little (the clicks are brief) and try again."] };
  const one = r.oneWayEstimateMs, spread = r.roundTripMs.max - r.roundTripMs.min; const steps: string[] = [];
  const band: LatencyBand = one < 20 ? "tight" : one < 40 ? "good" : one < 80 ? "noticeable" : "high";
  const headline = band === "tight" ? `About ${one.toFixed(0)} ms one way: tight enough for most playing.` : band === "good" ? `About ${one.toFixed(0)} ms one way: fine for pads and chords; fast runs may feel slightly behind.` : band === "noticeable" ? `About ${one.toFixed(0)} ms one way: you will feel the delay on fast playing.` : `About ${one.toFixed(0)} ms one way: too high for comfortable playing.`;
  if (band === "noticeable" || band === "high") steps.push("Use a wired output (headphones or speakers on the sound card or a USB audio interface). Bluetooth adds 100–250 ms.", "Close other programs that play audio, and turn off Windows 'Audio enhancements' for the output device.", "Set the output device to 48,000 Hz in Windows Sound settings so the app does not resample.");
  if (band === "high") steps.push("Try a different output device; some HDMI and monitor speakers add their own delay.");
  if (spread > 8 && r.found > 1) steps.push(`The five clicks varied by ${spread.toFixed(1)} ms, which suggests the system is busy or the input is noisy: close heavy programs and measure again.`);
  if (r.noiseFloor > 0.05) steps.push("The input was noisy before the first click; move the microphone away from fans or keep the room quiet.");
  if (reportedMs !== null && reportedMs > 0 && one > reportedMs * 2 + 15) steps.push(`The browser reports ${reportedMs.toFixed(0)} ms but about ${one.toFixed(0)} ms was measured: the extra is probably the input device or sound travel (about 3 ms per metre), so measure again with a cable if you can.`);
  if (r.found < r.trials) steps.push(`Only ${r.found} of ${r.trials} clicks were heard; the result is less certain.`);
  if (!steps.length) steps.push("Nothing to change. Measure again after changing audio devices.");
  return { band, headline, steps };
}

/** Run on the live audio context: plays `clicks` clicks into `dest` and records `input` meanwhile. */
export async function runLoopback(ctx: AudioContext, dest: AudioNode, clicks = 5): Promise<LoopbackResult> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("This computer has no audio input available to the app.");
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  const src = ctx.createMediaStreamSource(stream);
  const proc = ctx.createScriptProcessor(1024, 1, 1); const chunks: Float32Array[] = []; let captureStart = -1;
  proc.onaudioprocess = (e) => { if (captureStart < 0) captureStart = e.playbackTime - proc.bufferSize / ctx.sampleRate; chunks.push(new Float32Array(e.inputBuffer.getChannelData(0))); };
  const sink = ctx.createGain(); sink.gain.value = 0; src.connect(proc); proc.connect(sink); sink.connect(ctx.destination);
  // A 2 ms burst of noise-free sine at 2 kHz, easy to find and short enough to be mild.
  const n = Math.round(ctx.sampleRate * 0.002); const buf = ctx.createBuffer(1, n, ctx.sampleRate); const d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = Math.sin((2 * Math.PI * 2000 * i) / ctx.sampleRate) * Math.sin((Math.PI * i) / n) * 0.35;
  await new Promise((r) => setTimeout(r, 400));
  const t0 = ctx.currentTime + 0.6; const times: number[] = [];
  for (let i = 0; i < clicks; i++) { const t = t0 + i * 0.5; times.push(t); const s = ctx.createBufferSource(); s.buffer = buf; s.connect(dest); s.start(t); }
  await new Promise((r) => setTimeout(r, (0.6 + clicks * 0.5 + 0.8) * 1000));
  try { src.disconnect(); proc.disconnect(); sink.disconnect(); } catch { /* ok */ } stream.getTracks().forEach((t) => t.stop());
  const total = chunks.reduce((a, c) => a + c.length, 0); const all = new Float32Array(total); let o = 0; for (const c of chunks) { all.set(c, o); o += c.length; }
  const a = analyseLoopback(all, ctx.sampleRate, captureStart, times);
  return summarise(a.delaysMs, clicks, a.noiseFloor);
}
