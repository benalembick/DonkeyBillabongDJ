import { useEffect, useReducer, useRef, useState } from "react";
import { useApp } from "../context";
import { clearRegion, parseWav, peaksOf, renderComp, setRegion, type CompRegion, type Pcm } from "../../performance-keys/record/comp";
import { fileOffsetsSec } from "../../performance-keys/record/audioRecorder";
import { encodeWav } from "../../production/wav";

/**
 * Multitrack audio view and take comping: one lane per chosen audio take (real waveforms from the recorded WAV files), a comp lane on top.
 * Drag across a take's lane to select a stretch, then "Use in comp" so that stretch of the comp plays that take. Takes can be nudged in time
 * against each other. The comp is rendered with short crossfades and can be auditioned and added to the sampler library.
 */
const COLOURS = ["#4aa3ff", "#3ddc97", "#ffb020", "#c77dff", "#ff6fae", "#ff5a5a"];
const W = 800, LANE = 54;

interface Loaded { id: string; label: string; pcm: Pcm; peaks: Float32Array; offset: number }

export function CompEditor() {
  const { recorder: rec, readKeysRecording: read, samplerLibrary: lib } = useApp();
  const [, tick] = useReducer((x: number) => x + 1, 0); useEffect(() => rec.on(() => tick()), [rec]);
  const withAudio = rec.list().filter((t) => t.audio && t.audio.files.length);
  const [picked, setPicked] = useState<string[]>([]); const [tap, setTap] = useState("keys-post");
  const [lanes, setLanes] = useState<Loaded[]>([]); const [regions, setRegions] = useState<CompRegion[]>([]);
  const [sel, setSel] = useState<{ id: string; a: number; b: number } | null>(null); const [fadeMs, setFadeMs] = useState(12); const [msg, setMsg] = useState(""); const [busy, setBusy] = useState(false);
  const player = useRef<{ ctx: AudioContext; src: AudioBufferSourceNode } | null>(null);
  const drag = useRef<{ id: string; x0: number } | null>(null);
  useEffect(() => () => { try { player.current?.src.stop(); void player.current?.ctx.close(); } catch { /* ok */ } }, []);
  const duration = Math.max(1, ...lanes.map((l) => l.offset + l.pcm.channels[0]!.length / l.pcm.rate));
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length < 6 ? [...p, id] : p));

  const load = async () => {
    setBusy(true); setMsg(""); const out: Loaded[] = [];
    for (const tid of picked) {
      const t = withAudio.find((x) => x.id === tid); const s = t?.audio; if (!t || !s) continue;
      const f = s.files.find((x) => x.tap === tap) ?? s.files[0]!; const buf = await read(f.recordingId); const pcm = buf ? parseWav(buf) : null;
      if (!pcm) { setMsg(`“${t.name}” (${f.label}) could not be read.`); continue; }
      out.push({ id: f.recordingId, label: `${t.name} · ${f.label}`, pcm, peaks: peaksOf(pcm.channels[0]!, 400), offset: s.takeLeadSec - (fileOffsetsSec(s).get(f.recordingId) ?? 0) });
    }
    // Line the takes up on each take's own beat 0 (the moment its MIDI take starts): later-leading files shift right.
    const lead = Math.max(0, ...out.map((l) => l.offset)); for (const l of out) l.offset = lead - l.offset;
    setLanes(out); setRegions([]); setSel(null); setBusy(false);
    if (out.length && !msg) setMsg(`${out.length} take${out.length === 1 ? "" : "s"} loaded. Drag across a lane, then “Use in comp”.`);
  };
  const xToSec = (e: React.PointerEvent<SVGSVGElement>) => { const r = e.currentTarget.getBoundingClientRect(); return Math.max(0, Math.min(duration, ((e.clientX - r.left) / r.width) * duration)); };
  const col = (id: string) => COLOURS[lanes.findIndex((l) => l.id === id) % COLOURS.length]!;
  const render = () => { const takes = new Map(lanes.map((l) => [l.id, l.pcm])); return renderComp(takes, regions, { offsets: new Map(lanes.map((l) => [l.id, l.offset])), fadeMs, rate: lanes[0]?.pcm.rate }); };
  const stop = () => { try { player.current?.src.stop(); void player.current?.ctx.close(); } catch { /* ok */ } player.current = null; };
  const play = (pcm: Pcm | null) => {
    stop(); if (!pcm) { setMsg("Nothing to play yet."); return; }
    const ctx = new AudioContext({ sampleRate: pcm.rate }); const b = ctx.createBuffer(pcm.channels.length, pcm.channels[0]!.length, pcm.rate); pcm.channels.forEach((c, i) => b.copyToChannel(c as Float32Array<ArrayBuffer>, i));
    const src = ctx.createBufferSource(); src.buffer = b; src.connect(ctx.destination); src.onended = () => stop(); src.start(); player.current = { ctx, src };
  };
  const addToLibrary = async () => {
    const c = render(); if (!c) { setMsg("Choose at least one region for the comp first."); return; }
    await lib.addSample({ id: `comp-${Date.now().toString(36)}`, name: `Comp ${new Date().toLocaleTimeString()}`, rate: c.rate, channels: c.channels, source: "captured", origin: "Take comp" });
    setMsg("Comp added to the sampler library (Instruments → Sample instruments).");
  };
  const download = () => { const c = render(); if (!c) { setMsg("Choose at least one region for the comp first."); return; } const url = URL.createObjectURL(new Blob([encodeWav({ sampleRate: c.rate, left: c.channels[0]!, right: c.channels[1] })], { type: "audio/wav" })); const a = document.createElement("a"); a.href = url; a.download = "keys-comp.wav"; a.click(); setTimeout(() => URL.revokeObjectURL(url), 4000); };

  const lane = (l: Loaded, i: number) => {
    const mx = Math.max(0.02, ...l.peaks.map(Math.abs)); const gain = 0.95 / mx; const n = l.peaks.length / 2, x0 = (l.offset / duration) * W, w = ((l.pcm.channels[0]!.length / l.pcm.rate) / duration) * W; let d = "";
    for (let k = 0; k < n; k++) { const x = x0 + (k / n) * w; d += `M${x.toFixed(1)} ${(LANE / 2 - l.peaks[k * 2 + 1]! * gain * (LANE / 2 - 2)).toFixed(1)}V${(LANE / 2 - l.peaks[k * 2]! * gain * (LANE / 2 - 2)).toFixed(1)}`; }
    const s = sel && sel.id === l.id ? sel : null;
    return (
      <div key={l.id} className="pkx-comp-lane">
        <div className="pkx-comp-name"><span style={{ background: COLOURS[i % COLOURS.length] }} className="pkx-dot" /> {l.label}
          <label className="pkx-inline">nudge <input type="number" step={5} value={Math.round(l.offset * 1000)} aria-label={`Nudge ${l.label} in milliseconds`} onChange={(e) => setLanes((ls) => ls.map((x) => (x.id === l.id ? { ...x, offset: Math.max(0, Number(e.target.value) / 1000) } : x)))} /> ms</label>
          <button onClick={() => play(l.pcm)}>▶ Play</button></div>
        <svg viewBox={`0 0 ${W} ${LANE}`} preserveAspectRatio="none" className="pkx-comp-svg" role="img" aria-label={`Waveform of ${l.label}`}
          onPointerDown={(e) => { const x = xToSec(e); drag.current = { id: l.id, x0: x }; setSel({ id: l.id, a: x, b: x }); e.currentTarget.setPointerCapture(e.pointerId); }}
          onPointerMove={(e) => { if (drag.current?.id === l.id) setSel({ id: l.id, a: drag.current.x0, b: xToSec(e) }); }} onPointerUp={() => { drag.current = null; }}>
          <path d={d} stroke={COLOURS[i % COLOURS.length]} strokeWidth={1} fill="none" />
          {s && <rect x={(Math.min(s.a, s.b) / duration) * W} y={0} width={(Math.abs(s.b - s.a) / duration) * W} height={LANE} fill="rgba(255,255,255,.18)" />}
        </svg>
      </div>
    );
  };
  return (
    <div className="pkx-comp" aria-label="Take comping">
      {withAudio.length === 0 ? <p className="hint">No audio takes yet. Record a take with audio above, then choose takes here to compare and comp them.</p> : <>
        <div className="pkx-row"><b>Takes</b>{withAudio.map((t) => <label key={t.id} className="pkx-inline"><input type="checkbox" checked={picked.includes(t.id)} onChange={() => toggle(t.id)} /> {t.name}</label>)}</div>
        <div className="pkx-row"><label>Source <select value={tap} onChange={(e) => setTap(e.target.value)}>{[...new Set(withAudio.flatMap((t) => t.audio!.files.map((f) => f.tap)))].map((x) => <option key={x} value={x}>{withAudio.flatMap((t) => t.audio!.files).find((f) => f.tap === x)?.label ?? x}</option>)}</select></label>
          <button disabled={busy || picked.length === 0} onClick={() => void load()}>{busy ? "Loading…" : "Load waveforms"}</button><span className="hint">Up to 6 takes. Takes recorded from the same starting point line up; use nudge if they do not.</span></div></>}
      {lanes.length > 0 && <>
        <div className="pkx-comp-lane comp"><div className="pkx-comp-name"><b>Comp</b>
          <label className="pkx-inline">crossfade <input type="number" min={0} max={200} value={fadeMs} onChange={(e) => setFadeMs(Math.max(0, Math.min(200, Number(e.target.value))))} aria-label="Crossfade in milliseconds" /> ms</label>
          <button onClick={() => play(render())}>▶ Audition comp</button><button onClick={stop}>■ Stop</button><button onClick={() => void addToLibrary()}>Add to sampler library</button><button onClick={download}>Save as WAV…</button></div>
          <svg viewBox={`0 0 ${W} 22`} preserveAspectRatio="none" className="pkx-comp-svg comp" role="img" aria-label="Comp: which take plays where">
            {regions.map((r, i) => <rect key={i} x={(r.start / duration) * W} y={2} width={Math.max(1, ((r.end - r.start) / duration) * W)} height={18} rx={2} fill={col(r.take)} opacity={0.85}><title>{lanes.find((l) => l.id === r.take)?.label} {r.start.toFixed(2)}–{r.end.toFixed(2)} s</title></rect>)}</svg></div>
        {lanes.map(lane)}
        <div className="pkx-row">
          <span className="hint">{sel && Math.abs(sel.b - sel.a) > 0.01 ? `Selected ${Math.min(sel.a, sel.b).toFixed(2)}–${Math.max(sel.a, sel.b).toFixed(2)} s of ${lanes.find((l) => l.id === sel.id)?.label}` : "Drag across a lane to select a stretch."}</span>
          <button disabled={!sel || Math.abs(sel.b - sel.a) < 0.01} onClick={() => { if (sel) setRegions((r) => setRegion(r, sel.id, sel.a, sel.b)); }}>Use in comp</button>
          <button disabled={!sel || Math.abs(sel.b - sel.a) < 0.01} onClick={() => { if (sel) setRegions((r) => clearRegion(r, sel.a, sel.b)); }}>Remove that stretch from the comp</button>
          <button onClick={() => { const l = lanes[0]; if (l) setRegions([{ take: l.id, start: 0, end: duration }]); }}>Start from the first take</button>
        </div></>}
      {msg && <p role="status" className="hint">{msg}</p>}
    </div>
  );
}
