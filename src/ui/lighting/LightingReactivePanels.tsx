/**
 * Lighting → Live Performance, Phase L3 sections: Music Reactive (the shared analysis — source, bands, stems, timing,
 * structure, energy, events, stopped behaviour, track preferences), Reactive Mappings (list + visual pipeline editor,
 * curve preview, presets, preview test) and Lighting Director (mode, style, permissions, suggestion, decision log,
 * section looks, styles). Everything goes through the shared IntelligentLighting controller — the same one the
 * Launchpad profiles, MIDI Learn and keyboard actions use. Nothing here arms output.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useApp } from "../context";
import type { IntelligentLighting } from "../../lighting/intelligence/IntelligentLighting";
import { RX_FADERS } from "../../lighting/intelligence/IntelligentLighting";
import type { LightingPerformance } from "../../lighting/performance/LightingPerformance";
import { ALL_GROUP } from "../../lighting/performance/LightingPerformance";
import { BUILT_IN_PALETTES } from "../../lighting/performance/colours";
import { applyCurve, RESPONSE_STEPS, sourceLabel } from "../../lighting/intelligence/mapping";
import {
  AUDIO_SOURCES,
  AUDIO_SOURCE_LABELS,
  BAND_COLOURS,
  BAND_IDS,
  BAND_LABELS,
  BAND_SHORT,
  DIRECTOR_MODES,
  MAPPING_TARGETS,
  PERMISSIONS,
  PLAYBACK_LABELS,
  SECTION_LABELS,
  SECTION_NAMES,
  STEM_IDS,
  STEM_LABEL,
  TARGET_LABELS,
  type DirectorMode,
  type LightingStyle,
  type MappingFallback,
  type ReactiveMapping,
  type ResponseCurve,
  type SectionLabel,
  type StoppedBehaviour,
} from "../../lighting/intelligence/types";

const pct = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `${Math.round(v * 100)}%`);
const STEM_COLOURS = ["#ff50a0", "#ffc830", "#40a0ff", "#60e080"];
const MODE_TEXT: Record<DirectorMode, string> = {
  manual: "Manual — the Director does nothing",
  suggest: "Suggest — proposes looks; you accept them",
  assisted: "Assisted — changes only what you allow below",
  automatic: "Automatic — runs the look within its permissions",
};
const STOPPED_TEXT: Record<StoppedBehaviour, string> = {
  lastTempo: "Keep running at the last tempo (default)",
  hold: "Hold the current look (effects freeze)",
  ambient: "Fade to an ambient scene",
  low: "Dim to a low level",
  freeRun: "Free-run at the style's tempo",
  stopReactive: "Fade reactive mappings out",
  blackout: "Blackout (only if you choose it)",
};

/** Re-render on controller changes and ~10 times a second while shown (live meters). Keeps analysis running. */
export function useIntel(): IntelligentLighting {
  const { intelligentLighting: intel } = useApp();
  const [, setV] = useState(0);
  useEffect(() => {
    const release = intel.watch();
    let raf = 0;
    const bump = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        setV((v) => v + 1);
      });
    };
    const off = intel.on("change", bump);
    const timer = setInterval(bump, 100);
    return () => {
      release();
      off();
      clearInterval(timer);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [intel]);
  return intel;
}

function Meter({ label, value, peak, colour, title }: { label: string; value: number; peak?: number; colour: string; title?: string }) {
  return (
    <div className="rx-meter" title={title ?? `${label}: ${pct(value)}`}>
      <div className="rx-meter-track">
        <div className="rx-meter-fill" style={{ height: `${Math.round(Math.max(0, Math.min(1, value)) * 100)}%`, background: colour }} />
        {peak !== undefined && <div className="rx-meter-peak" style={{ bottom: `${Math.round(Math.max(0, Math.min(1, peak)) * 100)}%` }} />}
      </div>
      <span>{label}</span>
    </div>
  );
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function ImportButton({ label, onText }: { label: string; onText: (text: string) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <button className="tiny" onClick={() => ref.current?.click()}>{label}</button>
      <input
        ref={ref}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) onText(await f.text());
        }}
      />
    </>
  );
}

// ───────────── Music Reactive dashboard ─────────────

export function MusicReactivePanel({ lx }: { lx: LightingPerformance }): ReactNode {
  const intel = useIntel();
  const c = intel.config;
  const f = intel.analysis.frame;
  const meta = intel.trackMeta();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <>
      <section className="lx-panel">
        <h4>
          MUSIC ANALYSIS
          <span className={`lx-badge ${f?.signal ? "fx" : "todo"}`}>{f ? PLAYBACK_LABELS[f.playback] : "Starting…"}</span>
        </h4>
        <div className="lx-row wrap">
          <label>
            Listen to{" "}
            <select value={c.source} onChange={(e) => intel.setSource(e.target.value as typeof c.source)}>
              {AUDIO_SOURCES.map((s) => (
                <option key={s} value={s}>{AUDIO_SOURCE_LABELS[s]}</option>
              ))}
            </select>
          </label>
          <label title="Audible: decks and stems count only as far as they reach the master (faders, crossfader, mute, solo). Raw: the deck's own signal even when faded out.">
            <select value={c.audibility} onChange={(e) => intel.update({ audibility: e.target.value as "audible" | "raw" })}>
              <option value="audible">What the audience hears</option>
              <option value="raw">Raw deck / stem signal</option>
            </select>
          </label>
          <label>
            Rate{" "}
            <select value={c.analysisHz} onChange={(e) => intel.update({ analysisHz: Number(e.target.value) })}>
              {[10, 20, 40].map((hz) => (
                <option key={hz} value={hz}>{hz} Hz</option>
              ))}
            </select>
          </label>
        </div>
        <p className="hint">
          {f ? f.sourceDetail : AUDIO_SOURCE_LABELS[c.source]}
          {f?.sourceIssue ? ` — ${f.sourceIssue}` : ""}. Headphone cue audio is never used. Sampler and Production Studio share one output bus, so they're analysed together.
        </p>
        <div className="rx-meters">
          {BAND_IDS.map((b) => (
            <Meter key={b} label={BAND_SHORT[b]} value={f?.bands[b].level ?? 0} peak={f?.bands[b].peak} colour={BAND_COLOURS[b]} title={`${BAND_LABELS[b]} (${c.bands.edges[BAND_IDS.indexOf(b)]}–${c.bands.edges[BAND_IDS.indexOf(b) + 1]} Hz): ${pct(f?.bands[b].level)}`} />
          ))}
          <Meter label="LEVEL" value={f?.level ?? 0} colour="#ffffff" />
          <Meter label="ENERGY" value={f?.energy.smoothed ?? 0} colour="#ff8020" />
        </div>
        <details>
          <summary>Band response</summary>
          <div className="lx-row wrap">
            {(
              [
                ["sensitivity", "Sensitivity", 0, 1, 0.05],
                ["attackMs", "Attack ms", 0, 500, 5],
                ["releaseMs", "Release ms", 0, 2000, 10],
                ["smoothing", "Smoothing", 0, 1, 0.05],
                ["noiseFloorDb", "Noise floor dB", -120, -30, 1],
                ["rangeDb", "Range dB", 12, 72, 1],
                ["adaptS", "Auto-gain s (0 = off)", 0, 60, 1],
              ] as const
            ).map(([k, label, min, max, st]) => (
              <label key={k}>
                {label}{" "}
                <input type="range" min={min} max={max} step={st} value={c.bands[k]} onChange={(e) => intel.update({ bands: { ...c.bands, [k]: Number(e.target.value) } })} /> {c.bands[k]}
              </label>
            ))}
          </div>
        </details>
      </section>

      <section className="lx-panel">
        <h4>STEMS</h4>
        <div className="rx-meters small">
          {STEM_IDS.map((s, i) => {
            const st = f?.stems[s];
            return <Meter key={s} label={STEM_LABEL[s].slice(0, 5).toUpperCase()} value={st?.level ?? 0} colour={st?.muted ? "#663333" : STEM_COLOURS[i]} title={`${STEM_LABEL[s]}: ${st ? (st.level === null ? st.availability : pct(st.level)) : "—"}${st?.muted ? " (muted)" : ""}${st?.soloed ? " (solo)" : ""}`} />;
          })}
        </div>
        <p className="hint">
          {f ? STEM_IDS.map((s) => `${STEM_LABEL[s]}: ${f.stems[s].level === null ? f.stems[s].availability.replace("-", " ") : pct(f.stems[s].level)}`).join(" · ") : ""}. Stems come from the existing STEMS service — no second separation.
        </p>
        <button className="tiny" onClick={() => setMsg(intel.prepareStems())}>Prepare stems for the master deck</button>
        {msg && <p className="hint warn">{msg}</p>}
      </section>

      <section className="lx-panel">
        <h4>TIMING · STRUCTURE · ENERGY</h4>
        {f ? (
          <ul className="rx-facts">
            <li>
              {f.timing.bpm ? `${f.timing.bpm.toFixed(1)} BPM` : "No tempo"} · bar {f.timing.bar !== null ? Math.floor(f.timing.bar) + 1 : "—"} · beat {f.timing.beatInBar + 1} · {f.timing.phraseBars}-bar phrase {f.timing.phrase !== null ? f.timing.phrase + 1 : "—"} ({pct(f.timing.phrasePos)}) ·{" "}
              {f.timing.phraseSource === "user" ? "marked phrase" : "estimated phrase grid (4/4 assumed)"} · confidence {pct(f.timing.confidence)}
            </li>
            <li>
              Section: {f.structure.current ? `${SECTION_NAMES[f.structure.current.label]} (${f.structure.current.source}, ${pct(f.structure.current.confidence)})` : "unknown"}
              {f.structure.next ? ` · next ${SECTION_NAMES[f.structure.next.label]} in ${Math.max(0, Math.round(f.structure.barsToNext ?? 0))} bar(s)` : ""}
            </li>
            <li>
              Energy: {f.energy.level} ({f.energy.trend}) · {pct(f.energy.smoothed)} · confidence {pct(f.energy.confidence)}
              {f.energy.track !== null ? ` · track analysis ${pct(f.energy.track)}` : ""}
            </li>
          </ul>
        ) : (
          <p className="hint">Analysis starts when this page is open, mappings are on or the Director isn't Manual.</p>
        )}
        <div className="lx-row wrap">
          <label>
            Phrase length{" "}
            <select value={c.phraseBars} onChange={(e) => intel.update({ phraseBars: Number(e.target.value) as 4 | 8 | 16 | 32 })}>
              {[4, 8, 16, 32].map((n) => (
                <option key={n} value={n}>{n} bars</option>
              ))}
            </select>
          </label>
          <label>
            Structure from{" "}
            <select value={intel.structureDeck() ?? -1} onChange={(e) => intel.setStructureDeck(Number(e.target.value) < 0 ? null : Number(e.target.value))}>
              <option value={-1}>Automatic</option>
              {[0, 1, 2, 3].map((d) => (
                <option key={d} value={d}>Deck {String.fromCharCode(65 + d)}</option>
              ))}
            </select>
          </label>
          <label>
            Correct section to{" "}
            <select value={intel.selectedSection} onChange={(e) => {
              intel.selectedSection = e.target.value as SectionLabel;
              intel.emit("change", undefined);
            }}>
              {SECTION_LABELS.filter((s) => s !== "unknown").map((s) => (
                <option key={s} value={s}>{SECTION_NAMES[s]}</option>
              ))}
            </select>
          </label>
          <button className="tiny" onClick={() => setMsg(intel.confirmSection())}>Confirm at playhead</button>
        </div>
        <h5>Recent events</h5>
        <ul className="rx-events">
          {(!f || f.events.length === 0) && <li className="hint">None yet.</li>}
          {(f?.events ?? []).map((e, i) => (
            <li key={i}>
              <b>{e.type}</b> — {e.timing === "anticipated" ? "anticipated" : e.timing === "detected" ? "detected after it happened" : "at the boundary"} · {e.source} · {pct(e.confidence)} · {e.detail}
            </li>
          ))}
        </ul>
      </section>

      <section className="lx-panel">
        <h4>WHEN THE MUSIC STOPS</h4>
        <div className="lx-row wrap">
          <select value={c.stopped.behaviour} onChange={(e) => intel.update({ stopped: { ...c.stopped, behaviour: e.target.value as StoppedBehaviour } })}>
            {(Object.keys(STOPPED_TEXT) as StoppedBehaviour[]).map((b) => (
              <option key={b} value={b}>{STOPPED_TEXT[b]}</option>
            ))}
          </select>
          {c.stopped.behaviour === "ambient" && (
            <select value={c.stopped.ambientScene ?? ""} onChange={(e) => intel.update({ stopped: { ...c.stopped, ambientScene: e.target.value || null } })}>
              <option value="">Choose a scene…</option>
              {lx.scenes().map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          )}
          {c.stopped.behaviour === "low" && (
            <label>
              Level <input type="range" min={0} max={1} step={0.05} value={c.stopped.lowLevel} onChange={(e) => intel.update({ stopped: { ...c.stopped, lowLevel: Number(e.target.value) } })} /> {pct(c.stopped.lowLevel)}
            </label>
          )}
          <label>
            After <input type="number" min={0} max={30} step={0.5} value={c.stopped.graceS} onChange={(e) => intel.update({ stopped: { ...c.stopped, graceS: Number(e.target.value) } })} /> s
          </label>
          <label title="Long silence while a deck plays (e.g. a gap in the track) counts as stopped">
            <input type="checkbox" checked={c.stopped.silenceActs} onChange={(e) => intel.update({ stopped: { ...c.stopped, silenceActs: e.target.checked } })} /> Long silence counts too
          </label>
        </div>
        <p className="hint">Paused or stopped decks trigger this; brief silence, a loading track, missing analysis or an audio device problem never do. {intel.isStopped() ? "Stopped behaviour is active now." : ""}</p>
      </section>

      <section className="lx-panel">
        <h4>THIS TRACK'S LIGHTING</h4>
        {intel.analysis.frame?.structure.deck === null || !intel.analysis.frame ? (
          <p className="hint">Play a track to set its lighting preferences (saved with the track's preparation data).</p>
        ) : (
          <div className="lx-row wrap">
            <label>
              Style{" "}
              <select value={meta?.style ?? ""} onChange={(e) => setMsg(intel.saveTrackPrefs({ style: e.target.value || null }))}>
                <option value="">Use the Director's</option>
                {intel.styles().map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </label>
            <label>
              Palette{" "}
              <select value={meta?.palette ?? ""} onChange={(e) => setMsg(intel.saveTrackPrefs({ palette: e.target.value || null }))}>
                <option value="">Style's own</option>
                {[...BUILT_IN_PALETTES, ...lx.config.palettes].map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            </label>
            <label>
              Energy{" "}
              <input type="range" min={-0.3} max={0.3} step={0.05} value={meta?.energyAdjust ?? 0} onChange={(e) => setMsg(intel.saveTrackPrefs({ energyAdjust: Number(e.target.value) }))} />
            </label>
            <label>
              Movement{" "}
              <select value={meta?.movement ?? "normal"} onChange={(e) => setMsg(intel.saveTrackPrefs({ movement: e.target.value as "normal" | "reduced" | "off" }))}>
                <option value="normal">Normal</option>
                <option value="reduced">Reduced</option>
                <option value="off">None</option>
              </select>
            </label>
            <label>
              <input type="checkbox" checked={meta?.automation !== false} onChange={(e) => setMsg(intel.saveTrackPrefs({ automation: e.target.checked }))} /> Director may automate this track
            </label>
          </div>
        )}
      </section>
    </>
  );
}

// ───────────── Reactive Mappings ─────────────

function CurvePreview({ m, input, output }: { m: ReactiveMapping; input: number | null; output: number | null }) {
  const pts: string[] = [];
  for (let i = 0; i <= 40; i++) {
    const x = i / 40;
    const w = m.inMax - m.inMin;
    const xin = w > 0 ? Math.max(0, Math.min(1, (x - m.inMin) / w)) : 0;
    let y = applyCurve(xin, m.curve);
    if (m.invert) y = 1 - y;
    y = m.outMin + (m.outMax - m.outMin) * y;
    pts.push(`${x * 100},${(1 - y) * 60}`);
  }
  return (
    <svg className="rx-curve" viewBox="0 0 100 60" aria-label="Response curve: input (across) to output (up)">
      <rect x={m.inMin * 100} y={0} width={(m.inMax - m.inMin) * 100} height={60} className="rx-curve-window" />
      <polyline points={pts.join(" ")} className="rx-curve-line" />
      {input !== null && <line x1={input * 100} x2={input * 100} y1={0} y2={60} className="rx-curve-in" />}
      {output !== null && <line x1={0} x2={100} y1={(1 - output) * 60} y2={(1 - output) * 60} className="rx-curve-out" />}
    </svg>
  );
}

function MappingEditor({ intel, lx, m }: { intel: IntelligentLighting; lx: LightingPerformance; m: ReactiveMapping }) {
  const save = (patch: Partial<ReactiveMapping>) => intel.saveMapping({ ...m, ...patch });
  const input = intel.input(m.id);
  const out = intel.value(m.id);
  const reach = intel.targetsOf(m).length;
  const sourceValue = `${m.source.kind}:${"id" in m.source ? m.source.id ?? "" : ""}`;
  const sources: [string, string][] = [
    ...BAND_IDS.map((b) => [`band:${b}`, `Band: ${BAND_LABELS[b]}`] as [string, string]),
    ...STEM_IDS.map((s) => [`stem:${s}`, `Stem: ${STEM_LABEL[s]}`] as [string, string]),
    ["level:", "Overall level"],
    ["energy:", "Energy"],
    ["onsets:", "Onsets (kick / snare)"],
    ["brightness:", "Spectral brightness"],
    ["beat:", "Beat pulse"],
    ["downbeat:", "Downbeat pulse"],
  ];
  const slider = (k: "sensitivity" | "threshold" | "inMin" | "inMax" | "outMin" | "outMax" | "smoothing" | "depth", label: string) => (
    <label>
      {label} <input type="range" min={0} max={1} step={0.01} value={m[k]} onChange={(e) => save({ [k]: Number(e.target.value) })} /> {pct(m[k])}
    </label>
  );
  return (
    <div className="rx-editor">
      <div className="rx-pipeline" aria-label="Signal path">
        <div className="rx-stage">
          <b>1 · Source</b>
          <select value={sourceValue} onChange={(e) => {
            const [kind, id] = e.target.value.split(":");
            save({ source: { kind: kind as ReactiveMapping["source"]["kind"], ...(id ? { id: id as never } : {}), audio: m.source.audio } as ReactiveMapping["source"] });
          }}>
            {sources.map(([v, l]) => (
              <option key={v} value={v}>{l}</option>
            ))}
          </select>
          <select value={m.source.audio ?? ""} onChange={(e) => save({ source: { ...m.source, audio: (e.target.value || null) as never } })} title="Audio source for this mapping only (bands)">
            <option value="">Analysis source</option>
            {AUDIO_SOURCES.filter((s) => s !== "combined").map((s) => (
              <option key={s} value={s}>{AUDIO_SOURCE_LABELS[s]}</option>
            ))}
          </select>
          <div className="rx-bar"><span style={{ width: pct(input) === "—" ? 0 : pct(input) }} /></div>
          {intel.onFallback(m.id) && <span className="lx-badge todo" title="The stem isn't available: this mapping is running on its fallback">FALLBACK</span>}
        </div>
        <div className="rx-stage">
          <b>2 · Shape</b>
          {slider("sensitivity", "Sensitivity")}
          {slider("threshold", "Threshold")}
          {slider("inMin", "Input min")}
          {slider("inMax", "Input max")}
          <select value={m.curve} onChange={(e) => save({ curve: e.target.value as ResponseCurve })}>
            {(["linear", "exponential", "logarithmic", "sCurve", "step"] as const).map((c) => (
              <option key={c} value={c}>{c === "sCurve" ? "S-curve" : c[0].toUpperCase() + c.slice(1)}</option>
            ))}
          </select>
          <label>
            <input type="checkbox" checked={m.invert} onChange={(e) => save({ invert: e.target.checked })} /> Invert
          </label>
        </div>
        <div className="rx-stage">
          <b>3 · Response</b>
          <label>
            Attack <input type="range" min={0} max={500} step={5} value={m.attackMs} onChange={(e) => save({ attackMs: Number(e.target.value) })} /> {m.attackMs} ms
          </label>
          <label>
            Release <input type="range" min={0} max={4000} step={10} value={m.releaseMs} onChange={(e) => save({ releaseMs: Number(e.target.value) })} /> {m.releaseMs} ms
          </label>
          {slider("smoothing", "Smoothing")}
          <select value={m.quantise} onChange={(e) => save({ quantise: e.target.value as ReactiveMapping["quantise"] })}>
            <option value="none">Continuous</option>
            <option value="beat">Hold per beat</option>
            <option value="bar">Hold per bar</option>
          </select>
          {lx.flashingDisabled() && <p className="hint">Rapid flashing is disabled: brightness and colour can't respond faster than the safe minimum.</p>}
        </div>
        <div className="rx-stage">
          <b>4 · Output</b>
          <CurvePreview m={m} input={input} output={out} />
          {slider("outMin", "Output min")}
          {slider("outMax", "Output max")}
          {slider("depth", "Intensity")}
        </div>
        <div className="rx-stage">
          <b>5 · Target</b>
          <select value={m.target} onChange={(e) => save({ target: e.target.value as ReactiveMapping["target"] })}>
            {MAPPING_TARGETS.map((t) => (
              <option key={t} value={t}>{TARGET_LABELS[t]}</option>
            ))}
          </select>
          <select value={m.groups[0] ?? ""} onChange={(e) => save({ groups: e.target.value ? [e.target.value] : [], fixtures: e.target.value ? [] : m.fixtures })}>
            <option value="">Specific fixtures</option>
            <option value={ALL_GROUP}>All fixtures</option>
            {lx.groups().map((g) => (
              <option key={g.id} value={g.id}>{g.name}</option>
            ))}
          </select>
          <button className="tiny" onClick={() => {
            const s = lx.selection();
            save({ groups: [...s.groups], fixtures: [...s.fixtures] });
          }}>Use the selection</button>
          <span className="hint">{reach} fixture(s)</span>
          <label>
            Priority <input type="number" min={-100} max={100} value={m.priority} onChange={(e) => save({ priority: Number(e.target.value) })} />
          </label>
          <label title="When the stem isn't available">
            Fallback{" "}
            <select value={m.fallback} onChange={(e) => save({ fallback: e.target.value as MappingFallback })}>
              <option value="neutral">None (no effect)</option>
              <option value="hold">Hold last value</option>
              <option value="minimum">Output minimum</option>
              <option value="band">Use a frequency band (labelled)</option>
            </select>
          </label>
          <div className="rx-bar out"><span style={{ width: out === null ? 0 : pct(out) }} /></div>
        </div>
      </div>
      <div className="lx-row wrap">
        {RESPONSE_STEPS.map((r, i) => (
          <button key={i} className="tiny" onClick={() => intel.saveMapping({ ...m, attackMs: r.attackMs, releaseMs: r.releaseMs, smoothing: r.smoothing })}>{r.label}</button>
        ))}
        <label title="Test it in the preview: never reaches the fixtures">
          <input type="checkbox" checked={!!m.previewOnly} onChange={(e) => save({ previewOnly: e.target.checked || undefined })} /> Preview only (test)
        </label>
        {m.previewOnly && !lx.isPreview() && <button className="tiny" onClick={() => lx.control("preview")}>Open preview</button>}
      </div>
    </div>
  );
}

export function ReactiveMappingsPanel({ lx }: { lx: LightingPerformance }): ReactNode {
  const intel = useIntel();
  const c = intel.config;
  const list = intel.mappings();
  const focused = intel.focused();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <>
      <section className="lx-panel rx-wide">
        <h4>
          REACTIVE MAPPINGS
          <label className="rx-switch">
            <input type="checkbox" checked={c.reactiveOn} onChange={(e) => intel.setReactive(e.target.checked)} /> {c.reactiveOn ? "ON" : "OFF"}
          </label>
        </h4>
        <div className="lx-row wrap">
          <label>
            Reactive master <input type="range" min={0} max={1} step={0.01} value={c.masterAmount} onChange={(e) => intel.setMasterAmount(Number(e.target.value))} /> {pct(c.masterAmount)}
          </label>
          <button className="tiny" onClick={() => intel.createMapping({ ...(() => { const s = lx.selection(); return { groups: [...s.groups], fixtures: [...s.fixtures] }; })() })}>+ Mapping on the selection</button>
          <span className="hint">The reactive master scales every mapping without changing them; the lighting grand master stays the final limit. Nothing reacts at start-up until you switch mappings on.</span>
        </div>
        {list.length === 0 ? (
          <p className="hint">No mappings yet. Add one, or start from a preset below.</p>
        ) : (
          <table className="rx-list">
            <tbody>
              {list.map((m) => {
                const v = intel.value(m.id);
                return (
                  <tr key={m.id} className={focused?.id === m.id ? "on" : ""} onClick={() => {
                    intel.focusedMapping = m.id;
                    intel.emit("change", undefined);
                  }}>
                    <td><input type="checkbox" checked={m.enabled} onChange={(e) => intel.setMappingEnabled(m.id, e.target.checked)} onClick={(e) => e.stopPropagation()} /></td>
                    <td>{m.name}</td>
                    <td className="hint">{sourceLabel(m)} → {TARGET_LABELS[m.target]}</td>
                    <td><div className="rx-bar out"><span style={{ width: v === null ? 0 : pct(v) }} /></div></td>
                    <td>
                      {m.priority !== 0 && <span className="lx-badge">P{m.priority}</span>}
                      {m.momentary && <span className="lx-badge fx" title={`Held by ${m.owner}`}>HELD</span>}
                      {m.previewOnly && <span className="lx-badge">PREVIEW</span>}
                      {intel.onFallback(m.id) && <span className="lx-badge todo">FALLBACK</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {focused && (
          <>
            <div className="lx-row wrap">
              <input value={focused.name} onChange={(e) => intel.saveMapping({ ...focused, name: e.target.value })} aria-label="Mapping name" />
              <button className="tiny" onClick={() => setMsg(intel.duplicateMapping(focused.id))}>Duplicate</button>
              <button className="tiny" onClick={() => setMsg(intel.resetMapping(focused.id))}>Reset response</button>
              <button className="tiny" onClick={() => setMsg(intel.saveFocusedAsPreset())}>Save as preset</button>
              <button className="tiny danger" onClick={() => intel.removeMapping(focused.id)}>Remove</button>
            </div>
            <MappingEditor intel={intel} lx={lx} m={focused} />
          </>
        )}
        {(msg || intel.recentMessages()[0]) && <p className="hint warn">{msg ?? intel.recentMessages()[0]}</p>}
      </section>
      <section className="lx-panel">
        <h4>MAPPING PRESETS</h4>
        <div className="lx-row wrap">
          {intel.presets().map((p) => (
            <span key={p.id} className="rx-preset">
              <button className="tiny" title={p.description ?? ""} onClick={() => setMsg(intel.applyPreset(p.id))}>{p.name}</button>
              {!p.builtIn && <button className="tiny" title="Delete preset" onClick={() => intel.deletePreset(p.id)}>×</button>}
            </span>
          ))}
        </div>
        <p className="hint">A preset adds its mappings to the selected fixtures / groups.</p>
        <div className="lx-row">
          <button className="tiny" onClick={() => download("lighting-reactive-presets.json", intel.exportPresets())}>Export</button>
          <ImportButton label="Import…" onText={(t) => {
            const res = intel.importPresets(t);
            setMsg(`${res.added} preset(s) imported${res.errors.length ? ` · ${res.errors.join(" · ")}` : ""}`);
          }} />
        </div>
      </section>
    </>
  );
}

// ───────────── Lighting Director ─────────────

function StyleEditor({ intel, s }: { intel: IntelligentLighting; s: LightingStyle }) {
  const own = !s.builtIn;
  const [msg, setMsg] = useState<string | null>(null);
  const save = (patch: Partial<LightingStyle>) => setMsg(intel.saveStyle({ ...s, ...patch }));
  return (
    <details className="rx-style">
      <summary>{own ? "Edit this style" : "About this style (duplicate it to edit)"}</summary>
      <p className="hint">{s.description}</p>
      <fieldset disabled={!own} className="lx-row wrap">
        <label>
          Name <input value={s.name} onChange={(e) => save({ name: e.target.value })} />
        </label>
        <label>
          Brightness {pct(s.brightnessMin)}–{pct(s.brightnessMax)}{" "}
          <input type="range" min={0} max={1} step={0.05} value={s.brightnessMin} onChange={(e) => save({ brightnessMin: Number(e.target.value) })} />
          <input type="range" min={0} max={1} step={0.05} value={s.brightnessMax} onChange={(e) => save({ brightnessMax: Number(e.target.value) })} />
        </label>
        <label>
          Movement <input type="range" min={0} max={1} step={0.05} value={s.movement} onChange={(e) => save({ movement: Number(e.target.value) })} />
        </label>
        <label>
          Changes on{" "}
          <select value={s.changeOn} onChange={(e) => save({ changeOn: e.target.value as LightingStyle["changeOn"] })}>
            <option value="immediate">Immediately</option>
            <option value="beat">Beat</option>
            <option value="bar">Bar</option>
            <option value="phrase">Phrase</option>
          </select>
        </label>
        <label>
          Hold looks ≥ <input type="number" min={0} max={120} value={s.minLookS} onChange={(e) => save({ minLookS: Number(e.target.value) })} /> s
        </label>
        <label>
          Drops{" "}
          <select value={s.dropBehaviour} onChange={(e) => save({ dropBehaviour: e.target.value as LightingStyle["dropBehaviour"] })}>
            <option value="accent">Colour + brightness accent</option>
            <option value="scene">Drop scene</option>
            <option value="none">Ignore</option>
          </select>
        </label>
        <label>
          Breakdowns{" "}
          <select value={s.breakdownBehaviour} onChange={(e) => save({ breakdownBehaviour: e.target.value as LightingStyle["breakdownBehaviour"] })}>
            <option value="dim">Dim and calm</option>
            <option value="ambient">Ambient look</option>
            <option value="hold">Hold</option>
          </select>
        </label>
        <label>
          Complexity{" "}
          <select value={s.complexity} onChange={(e) => save({ complexity: Number(e.target.value) as 1 | 2 | 3 })}>
            <option value={1}>Colour only</option>
            <option value={2}>+ brightness effect</option>
            <option value={3}>+ movement</option>
          </select>
        </label>
      </fieldset>
      {msg && <p className="hint warn">{msg}</p>}
    </details>
  );
}

export function DirectorPanel({ lx }: { lx: LightingPerformance }): ReactNode {
  const intel = useIntel();
  const d = intel.config.director;
  const style = intel.style();
  const look = intel.currentLook();
  const sug = intel.suggestion();
  const [msg, setMsg] = useState<string | null>(null);
  const permSet = d.mode === "assisted" ? "assisted" : "automatic";
  return (
    <>
      <section className="lx-panel">
        <h4>
          LIGHTING DIRECTOR
          {intel.isHeld() && <span className="lx-badge todo">HOLD</span>}
          {intel.isStopped() && <span className="lx-badge">MUSIC STOPPED</span>}
        </h4>
        <p className="hint">Transparent rules (not a trained AI model): it reads the music's energy, structure and stems and chooses your existing palettes, effects and scenes. It never arms output, leaves preview or clears blackout, and never overrides what you change by hand.</p>
        <div className="lx-row wrap" role="radiogroup" aria-label="Director mode">
          {DIRECTOR_MODES.map((m) => (
            <button key={m} className={d.mode === m ? "on" : ""} aria-pressed={d.mode === m} onClick={() => intel.setMode(m)} title={MODE_TEXT[m]}>
              {m[0].toUpperCase() + m.slice(1)}
            </button>
          ))}
          <button className={intel.isHeld() ? "on" : ""} onClick={() => intel.setHold(!intel.isHeld())}>Hold look</button>
          <button onClick={() => intel.releaseAutomation()}>Release automation</button>
        </div>
        <p className="hint">{MODE_TEXT[d.mode]}</p>
        <div className="lx-row wrap">
          <label>
            Style{" "}
            <select value={d.style} onChange={(e) => setMsg(intel.setStyle(e.target.value))}>
              {intel.styles().map((s) => (
                <option key={s.id} value={s.id}>{s.name}{s.builtIn ? "" : " (yours)"}</option>
              ))}
            </select>
          </label>
          {intel.trackMeta()?.style && <span className="hint">This track uses its own style: {style.name}</span>}
          <button className="tiny" onClick={() => {
            const r = intel.duplicateStyle(d.style);
            if (typeof r === "string") setMsg(r);
            else setMsg(intel.setStyle(r.id));
          }}>Duplicate</button>
          {!style.builtIn && <button className="tiny danger" onClick={() => intel.deleteStyle(style.id)}>Delete</button>}
          <button className="tiny" onClick={() => download("lighting-styles.json", intel.exportStyles())}>Export</button>
          <ImportButton label="Import…" onText={(t) => {
            const res = intel.importStyles(t);
            setMsg(`${res.added} style(s) imported${res.errors.length ? ` · ${res.errors.join(" · ")}` : ""}`);
          }} />
        </div>
        <StyleEditor intel={intel} s={style} />
        <div className="lx-row wrap">
          <label>
            Energy target{" "}
            <input type="range" min={-1} max={1} step={0.05} value={d.energyBias} onChange={(e) => intel.updateDirector({ energyBias: Number(e.target.value) })} /> {d.energyBias === 0 ? "as measured" : d.energyBias < 0 ? "calmer" : "hotter"}
          </label>
          <label>
            Palette{" "}
            <select value={d.palette ?? ""} onChange={(e) => intel.updateDirector({ palette: e.target.value || null })}>
              <option value="">The style's own</option>
              {[...BUILT_IN_PALETTES, ...lx.config.palettes].map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </label>
          <label>
            Effects{" "}
            <select value={d.family ?? ""} onChange={(e) => intel.updateDirector({ family: (e.target.value || null) as typeof d.family })}>
              <option value="">The style's own</option>
              <option value="colour">Colour</option>
              <option value="brightness">Brightness</option>
              <option value="combined">Combined</option>
              <option value="movement">Movement</option>
            </select>
          </label>
          <label>
            Movement <input type="range" min={0} max={1} step={0.05} value={d.movement} onChange={(e) => intel.updateDirector({ movement: Number(e.target.value) })} /> {pct(d.movement)}
          </label>
          <label>
            <input type="checkbox" checked={d.followSections} onChange={(e) => intel.updateDirector({ followSections: e.target.checked })} /> Follow section looks
          </label>
        </div>
        <div className="lx-row wrap">
          <span>{permSet === "assisted" ? "Assisted" : "Automatic"} may change:</span>
          {PERMISSIONS.map((p) => (
            <label key={p}>
              <input type="checkbox" checked={d[permSet][p]} onChange={(e) => intel.updateDirector({ [permSet]: { ...d[permSet], [p]: e.target.checked } })} /> {p === "dimmer" ? "brightness" : p}
            </label>
          ))}
        </div>
        <p className="hint">An effect needs the permission for everything it drives (a brightness effect also needs brightness). Movement only runs on calibrated heads with output armed.</p>
        <details>
          <summary>Event detection</summary>
          <div className="lx-row wrap">
            <label>
              Minimum confidence <input type="range" min={0.3} max={0.95} step={0.05} value={d.eventConfidence} onChange={(e) => intel.updateDirector({ eventConfidence: Number(e.target.value) })} /> {pct(d.eventConfidence)}
            </label>
            <label>
              Cooldown <input type="number" min={1} max={120} value={d.eventCooldownS} onChange={(e) => intel.updateDirector({ eventCooldownS: Number(e.target.value) })} /> s
            </label>
          </div>
          <p className="hint">Builds, drops and breakdowns come from the track's sections when it has them (confirmed › analysed); otherwise they're inferred from the live audio, labelled as such, and a detected drop is recognised after it happens — never predicted.</p>
        </details>
      </section>

      <section className="lx-panel">
        <h4>NOW</h4>
        {look ? (
          <>
            <p>
              <b>{look.label}</b> {look.urgent && <span className="lx-badge todo">EVENT</span>}
            </p>
            <ul className="rx-facts">
              {look.reasons.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
          </>
        ) : (
          <p className="hint">{d.mode === "manual" ? "Manual: the Director is idle." : "Waiting for music…"}</p>
        )}
        {d.mode === "suggest" && (
          <div className="lx-row wrap">
            <span>{sug ? <>Suggested: <b>{sug.label}</b> — {sug.reasons[0]}</> : "No suggestion yet"}</span>
            <button onClick={() => setMsg(intel.acceptSuggestion())} disabled={!sug}>Accept</button>
            <button onClick={() => setMsg(intel.rejectSuggestion())} disabled={!sug}>Reject</button>
            <button onClick={() => setMsg(intel.nextSuggestion())}>Next</button>
          </div>
        )}
        {msg && <p className="hint warn">{msg}</p>}
        <details>
          <summary>Decision log</summary>
          <ul className="rx-events">
            {intel.decisionLog().map((e, i) => (
              <li key={i} className={e.applied ? "" : "hint"}>{e.text}</li>
            ))}
          </ul>
        </details>
      </section>

      <section className="lx-panel rx-wide">
        <h4>SECTION LOOKS</h4>
        <table className="rx-list">
          <thead>
            <tr>
              <th>Section</th>
              <th>Scene</th>
              <th>Effect preset</th>
              <th>Palette</th>
              <th>Change on</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {SECTION_LABELS.filter((s) => s !== "unknown").map((label) => {
              const sl = intel.config.sectionLooks[label];
              const set = (patch: Record<string, unknown>) => intel.assignSection(label, patch);
              return (
                <tr key={label} className={intel.analysis.frame?.structure.current?.label === label ? "on" : ""}>
                  <td>{SECTION_NAMES[label]}</td>
                  <td>
                    <select value={sl?.scene ?? ""} onChange={(e) => set({ scene: e.target.value || null })}>
                      <option value="">—</option>
                      {lx.scenes().map((s) => (
                        <option key={s.id} value={s.id}>{s.name}</option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <select value={sl?.effectPreset ?? ""} onChange={(e) => set({ effectPreset: e.target.value || null })}>
                      <option value="">—</option>
                      {lx.effectPresets().map((p) => (
                        <option key={p.id} value={p.id}>{p.name}</option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <select value={sl?.palette ?? ""} onChange={(e) => set({ palette: e.target.value || null })}>
                      <option value="">—</option>
                      {[...BUILT_IN_PALETTES, ...lx.config.palettes].map((p) => (
                        <option key={p.id} value={p.id}>{p.name}</option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <select value={sl?.timing ?? "bar"} disabled={!sl} onChange={(e) => set({ timing: e.target.value })}>
                      <option value="immediate">Now</option>
                      <option value="beat">Beat</option>
                      <option value="bar">Bar</option>
                      <option value="phrase">Phrase</option>
                    </select>
                  </td>
                  <td>
                    <button className="tiny" disabled={!sl} onClick={() => setMsg(intel.applySectionLook(label))}>Apply</button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="hint">Looks use the scenes, effect presets and palettes you already have. They follow the music with the Director in Assisted or Automatic (and "Follow section looks" on).</p>
      </section>
    </>
  );
}

/** RX / DIR / OVR badges for the rig preview. */
export function ReactiveBadges({ fixtureId }: { fixtureId: string }): ReactNode {
  const { intelligentLighting: intel, lightingPerformance: lx } = useApp();
  if (!intel.active() && !lx.overridesOf(fixtureId).length) return null;
  const who = intel.ownership(fixtureId);
  return (
    <>
      {who.some((w) => w.startsWith("Manual override")) && <span className="lx-badge todo" title={who.filter((w) => w.startsWith("Manual")).join("\n")}>OVR</span>}
      {who.some((w) => w.startsWith("Reactive")) && <span className="lx-badge fx" title={who.filter((w) => w.startsWith("Reactive")).join("\n")}>RX</span>}
      {who.some((w) => w.startsWith("Director")) && <span className="lx-badge auto" title="Lighting Director">DIR</span>}
    </>
  );
}

/** Compact status for chips / the Launchpad panel. */
export function ReactiveStatus(): ReactNode {
  const { intelligentLighting: intel } = useApp();
  const [, setV] = useState(0);
  useEffect(() => intel.on("change", () => setV((v) => v + 1)), [intel]);
  if (!intel.active()) return null;
  return <span className="lx-chip manual" title={intel.summary()}>{intel.config.director.mode !== "manual" ? `DIRECTOR ${intel.config.director.mode.toUpperCase()}` : "REACTIVE"}</span>;
}

export const RX_FADER_KEYS = Object.keys(RX_FADERS);
