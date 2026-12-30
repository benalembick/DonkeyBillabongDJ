/** Clip Studio: choose a saved or local file, mark a range on its waveform, export a new file. Sources are never changed. */
import { useEffect, useRef, useState } from "react";
import { bridge as visualMedia } from "../../vdj/layers/mediaLibrary";
import type { ClipRequest, ClipSource, VideoPreset } from "../../media-studio/types";
import { SampleAssign, useSampleAssign } from "./SampleAssign";
import { useApp } from "../context";
import { MediaBrowser } from "./MediaBrowser";
import { ErrorLine, Panel, type TabProps } from "./shared";
import { errorText } from "./store";

const clock = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(3).padStart(6, "0")}`;
function parseClock(text: string): number | null {
  const m = /^(?:(\d+):)?(\d+(?:\.\d*)?)$/.exec(text.trim());
  return m ? Number(m[1] ?? 0) * 60 + Number(m[2]) : null;
}

function TimeField({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  const [text, setText] = useState(clock(value));
  useEffect(() => setText(clock(value)), [value]);
  const commit = () => { const v = parseClock(text); if (v === null) setText(clock(value)); else onChange(v); };
  return <label>{label}<input value={text} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && commit()} /></label>;
}

export function ClipTab({ bridge }: TabProps) {
  const app = useApp();
  const [source, setSource] = useState<ClipSource | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [peaks, setPeaks] = useState<Float32Array | null>(null);
  const [length, setLength] = useState(0);
  const [range, setRange] = useState<[number, number]>([0, 0]);
  const [zoom, setZoom] = useState(1);
  const [fadeIn, setFadeIn] = useState(0);
  const [fadeOut, setFadeOut] = useState(0);
  const [normalise, setNormalise] = useState(false);
  const [trim, setTrim] = useState(false);
  const [format, setFormat] = useState<ClipRequest["format"]>("wav");
  const [name, setName] = useState("");
  const [preset, setPreset] = useState<VideoPreset>("original");
  const assign = useSampleAssign();
  const [dest, setDest] = useState({ library: true, sampler: false, media: false });
  const [loop, setLoop] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const player = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const dragFrom = useRef<number | null>(null);
  const loadId = useRef(0);

  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);

  const load = async (s: ClipSource) => {
    const mine = ++loadId.current;
    setSource(s); setError(null); setDone(null); setPeaks(null); setUrl(null); setLength(0); setBusy("Loading…");
    setName(`${s.name.replace(/\.[^.]+$/, "").replace(/ \[[^\]]*\]$/, "")} clip`);
    setFormat(s.kind === "video" ? "mp4" : "wav");
    setDest({ library: s.kind === "audio", sampler: false, media: s.kind === "video" });
    try {
      const data = await bridge.call("clipData", { id: s.id });
      if (mine !== loadId.current) return;
      const copy = data.slice();
      setUrl(URL.createObjectURL(new Blob([copy.buffer as ArrayBuffer])));
      const ctx = new OfflineAudioContext(1, 1, 22050);
      const audio = await ctx.decodeAudioData(copy.slice().buffer as ArrayBuffer).catch(() => null);
      if (mine !== loadId.current) return;
      if (audio) {
        const ch = audio.getChannelData(0);
        const out = new Float32Array(4000);
        const step = ch.length / out.length;
        for (let i = 0; i < out.length; i++) {
          let max = 0;
          for (let k = Math.floor(i * step); k < Math.min(ch.length, Math.ceil((i + 1) * step)); k++) max = Math.max(max, Math.abs(ch[k]));
          out[i] = max;
        }
        setPeaks(out); setLength(audio.duration); setRange([0, audio.duration]);
      }
    } catch (e) { setError(errorText(e)); }
    finally { if (mine === loadId.current) setBusy(null); }
  };

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const g = c.getContext("2d")!;
    const { width: w, height: h } = c;
    g.clearRect(0, 0, w, h);
    if (!length) return;
    const x0 = (range[0] / length) * w, x1 = (range[1] / length) * w;
    g.fillStyle = "rgba(45,140,255,0.22)";
    g.fillRect(x0, 0, x1 - x0, h);
    if (peaks) {
      for (let x = 0; x < w; x++) {
        const v = peaks[Math.floor((x / w) * peaks.length)];
        g.fillStyle = x >= x0 && x <= x1 ? "#6db4ff" : "#44536a";
        g.fillRect(x, h / 2 - (v * h) / 2, 1, Math.max(1, v * h));
      }
    }
    g.fillStyle = "#fff";
    g.fillRect(x0, 0, 2, h);
    g.fillRect(x1 - 2, 0, 2, h);
  }, [peaks, length, range, zoom]);

  const timeAt = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(length, ((e.clientX - box.left) / box.width) * length));
  };
  const performing = () => app.engine.getState().decks.some((d) => d.playing);
  const play = () => {
    const p = player.current;
    if (!p) return;
    if (performing()) { setError("Preview is off while a deck is playing: it would come out of the computer's default output."); return; }
    setError(null);
    p.currentTime = range[0];
    void p.play().catch((e) => setError(errorText(e)));
  };
  const keepInRange = () => {
    const p = player.current;
    if (!p || p.paused || p.currentTime < range[1]) return;
    if (loop) p.currentTime = range[0];
    else p.pause();
  };

  const exportClip = async () => {
    if (!source) return;
    setError(null); setDone(null); setBusy("Exporting…");
    player.current?.pause();
    try {
      const r = await bridge.call("exportClip", { sourceId: source.id, startS: range[0], endS: range[1], fadeInS: fadeIn, fadeOutS: fadeOut, normalise, trimSilence: trim, format, preset, name });
      const sent: string[] = [];
      if (format !== "mp4" && dest.library) { await app.addFiles([{ ref: r.path, name: r.name }]); sent.push("Music Library"); }
      if (format !== "mp4" && dest.sampler) {
        const data = (await bridge.call("clipData", { id: r.id })).slice();
        const audio = await new OfflineAudioContext(2, 1, 48000).decodeAudioData(data.buffer as ArrayBuffer);
        if (audio.duration > 120) throw new Error("Saved, but not sent to the sampler: samples are limited to 2 minutes.");
        const channels = Array.from({ length: Math.min(2, audio.numberOfChannels) }, (_, i) => audio.getChannelData(i).slice());
        const stored = await app.samplerLibrary.addSample({ id: "", name: name || r.name, rate: audio.sampleRate, channels, source: "imported", origin: "Online Media Studio" });
        sent.push(assign.apply(stored.id, stored.name));
        app.performanceSound.refreshSampler();
      }
      if (format === "mp4" && dest.media) {
        const res = await visualMedia()!.importPaths([r.path], { managed: false, collection: null });
        if (res.rejected.length) throw new Error(res.rejected[0].reason);
        sent.push("Visual media library (VDJ Studio and Projection Mapping)");
      }
      setDone(`Saved ${r.name}${sent.length ? ` → ${sent.join(", ")}` : ""}.`);
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(null); }
  };

  return (
    <>
      {!source && <MediaBrowser bridge={bridge} onEdit={(i) => void load(i)} onPickFile={() => void bridge.call("pickClipSource", null).then((s) => { if (s) void load(s); }).catch((e) => setError(errorText(e)))} />}
      {source && (
        <div className="ms-row">
          <button onClick={() => { loadId.current++; setSource(null); setUrl(null); setBusy(null); setError(null); setDone(null); }}>← Back to my media</button>
          <b>{source.name}</b>
        </div>
      )}
      <ErrorLine text={error} />
      {done && <div className="ms-notice">{done}</div>}
      {busy && <p className="ms-hint">{busy}</p>}
      {source && (
        <>
          <Panel>
            <video ref={player} src={url ?? undefined} className={source.kind === "video" ? "ms-video" : "ms-hidden"} onTimeUpdate={keepInRange}
              onLoadedMetadata={(e) => { const d = e.currentTarget.duration; if (!length && Number.isFinite(d)) { setLength(d); setRange([0, d]); } }} />
            <div className="ms-wave-scroll">
              <canvas ref={canvas} className="ms-wave" width={Math.round(1200 * zoom)} height={110} style={{ width: `${zoom * 100}%` }}
                onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); dragFrom.current = timeAt(e); }}
                onPointerMove={(e) => { if (dragFrom.current === null) return; const t = timeAt(e); setRange([Math.min(dragFrom.current, t), Math.max(dragFrom.current, t)]); }}
                onPointerUp={(e) => { const from = dragFrom.current; dragFrom.current = null; if (from !== null && Math.abs(timeAt(e) - from) < length / 1000 && player.current) player.current.currentTime = from; }} />
            </div>
            <div className="ms-row">
              <button onClick={play} disabled={!url}>▶ Play selection</button>
              <button onClick={() => player.current?.pause()} disabled={!url}>■ Stop</button>
              <label><input type="checkbox" checked={loop} onChange={(e) => setLoop(e.target.checked)} /> Loop preview</label>
              <label>Zoom <input type="range" min={1} max={8} step={0.5} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} /></label>
              <span className="ms-hint">Drag on the waveform to select. {clock(Math.max(0, range[1] - range[0]))} selected of {clock(length)}.</span>
            </div>
          </Panel>
          <Panel title="Export">
            <div className="ms-form ms-form-row">
              <TimeField label="Start" value={range[0]} onChange={(v) => setRange([Math.min(v, range[1]), range[1]])} />
              <TimeField label="End" value={range[1]} onChange={(v) => setRange([range[0], Math.max(range[0], Math.min(v, length))])} />
              <label>Fade in (s)<input type="number" min={0} max={30} step={0.05} value={fadeIn} onChange={(e) => setFadeIn(Math.max(0, Number(e.target.value)))} /></label>
              <label>Fade out (s)<input type="number" min={0} max={30} step={0.05} value={fadeOut} onChange={(e) => setFadeOut(Math.max(0, Number(e.target.value)))} /></label>
              <label>Format
                <select value={format} onChange={(e) => setFormat(e.target.value as ClipRequest["format"])}>
                  {source.kind === "video" && <option value="mp4">MP4 video</option>}
                  <option value="wav">WAV</option><option value="flac">FLAC</option><option value="mp3">MP3</option>
                </select>
              </label>
              {format === "mp4" && (
                <label>Video preset
                  <select value={preset} onChange={(e) => setPreset(e.target.value as VideoPreset)}>
                    <option value="original">Same shape as the source</option>
                    <option value="loop">Seamless loop (silent)</option>
                    <option value="vertical">Vertical 9:16 (1080×1920)</option>
                    <option value="square">Square</option>
                    <option value="projection">Projection (silent, 1080p)</option>
                    <option value="proxy">Light copy (720p)</option>
                  </select>
                </label>
              )}
              <label>Name<input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} /></label>
            </div>
            <div className="ms-row">
              <label><input type="checkbox" checked={normalise} onChange={(e) => setNormalise(e.target.checked)} /> Normalise loudness</label>
              <label><input type="checkbox" checked={trim} onChange={(e) => setTrim(e.target.checked)} /> Trim silence at the ends</label>
              <span className="ms-sep" />
              <b>Send to:</b>
              {format === "mp4"
                ? <label><input type="checkbox" checked={dest.media} onChange={(e) => setDest({ ...dest, media: e.target.checked })} /> Visual media</label>
                : <>
                  <label><input type="checkbox" checked={dest.library} onChange={(e) => setDest({ ...dest, library: e.target.checked })} /> Music Library</label>
                  <label><input type="checkbox" checked={dest.sampler} onChange={(e) => setDest({ ...dest, sampler: e.target.checked })} /> Performance Keys samples</label>
                </>}
              <button className="primary" disabled={!!busy || !length || range[1] - range[0] < 0.05} onClick={() => void exportClip()}>Export clip</button>
            </div>
            {format !== "mp4" && dest.sampler && <SampleAssign assign={assign} />}
          </Panel>
        </>
      )}
    </>
  );
}
