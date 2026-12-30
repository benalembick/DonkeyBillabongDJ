import { PublishToKeys } from "./PublishToKeys";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { TrackInfo } from "../core/engine/types";
import { midiName, scalePitchClasses, type ScaleName } from "../production/midi";
import { WAVEFORM_RATE } from "../production/ProductionStudio";
import { padLabel } from "../production/types";
import type { AudioClip, MidiClip, ProductionClip, ProductionTrack, SamplerProjectState, SamplerSample } from "../production/types";
import { useApp } from "./context";
import { useTick } from "./hooks";
import { SamplerWorkspace } from "./SamplerWorkspace";

import { PATTERN_MIME, SAMPLE_MIME, TRACK_MIME } from "./productionDnd";
import { ProductionBrowser } from "./ProductionBrowser";
import { VocalStudioWorkspace } from "./VocalStudioWorkspace";
import { LiveLooperWorkspace } from "./LiveLooperWorkspace";
import { DrumTranscriberWorkspace } from "./DrumTranscriberWorkspace";
import { TrackTracerWorkspace } from "./TrackTracerWorkspace";
import { ArrangementOverlay } from "./TracerGhost";
import { AddTrackButtons, STEM_PART_LABEL, TrackIcon, trackClass, trackKind, trackLabel } from "./TrackIcons";

type Workspace = "arrangement" | "sampler" | "vocal" | "looper" | "drums" | "tracer";
/** Sub-navigation: the workspaces (each tile carries its workspace's accent as a colour bar). */
const WORKSPACE_TABS: [Workspace, string, string][] = [
  ["arrangement", "Arrangement", "Arrangement: tracks and clips on the timeline"],
  ["sampler", "Sampler", "Sampler: pads, slicing and chromatic playback"],
  ["vocal", "Vocal", "Vocal Studio: record vocals and takes"],
  ["looper", "Looper", "Live Looper: record, layer and perform loops"],
  ["drums", "Drum Transcriber", "Drum Transcriber: turn drum audio into editable MIDI drums"],
  ["tracer", "Track Tracer", "Track Tracer: map a reference track's structure and use it to plan an original production"],
];
const WORKSPACE_ICONS: Record<Workspace, React.ReactNode> = {
  arrangement: <><path d="M3 6h7M13 6h8M3 12h11M17 12h4M3 18h4M10 18h11" /></>,
  sampler: <><rect x="3" y="3" width="7.5" height="7.5" rx="1.5" /><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5" /><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5" /><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.5" /></>,
  vocal: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7" /></>,
  looper: <><path d="M20 12a8 8 0 1 1-2.3-5.6" /><path d="M20 4v5h-5" /></>,
  tracer: <><path d="M3 17c3 0 3-10 6-10s3 10 6 10 3-6 6-6" /><path d="M3 21h18" /></>,
  drums: <><ellipse cx="12" cy="9" rx="8" ry="3" /><path d="M4 9v6c0 1.7 3.6 3 8 3s8-1.3 8-3V9" /><path d="M9 3.5l2.5 4.5M17 3l-3 5" /></>,
};
/** Meter fill for a peak level: -60…0 dBFS → 0–100%. */
const meterPct = (level: number) => `${Math.max(0, Math.min(100, (20 * Math.log10(Math.max(1e-6, level)) + 60) / 60 * 100))}%`;
const dbText = (level: number) => level > 1e-5 ? `${(20 * Math.log10(level)).toFixed(1)} dB` : "−∞ dB";
/** Arrangement geometry shared with styles.css (.ps-lane / .ps-track-head, .ps-add-buttons, .ps-midi-editor, mixer row). */
const LANE_HEIGHT = 74, ADD_ROW_HEIGHT = 96, MIDI_EDITOR_HEIGHT = 330, MIXER_HEIGHT = 190;
const DRUMS = [{ name: "Kick", pitch: 36 }, { name: "Snare", pitch: 38 }, { name: "Closed Hat", pitch: 42 }, { name: "Open Hat", pitch: 46 }, { name: "Clap", pitch: 39 }, { name: "Percussion", pitch: 43 }];
/** General MIDI percussion names for drum-track piano-roll rows. */
const GM_DRUM_NAMES: Record<number, string> = { 35: "Kick 2", 36: "Kick", 37: "Side Stick", 38: "Snare", 39: "Clap", 40: "Snare 2", 41: "Low Floor Tom", 42: "Closed Hat", 43: "High Floor Tom", 44: "Pedal Hat", 45: "Low Tom", 46: "Open Hat", 47: "Mid Tom", 48: "Hi-Mid Tom", 49: "Crash", 50: "High Tom", 51: "Ride", 52: "China", 53: "Ride Bell", 54: "Tambourine", 55: "Splash", 56: "Cowbell", 57: "Crash 2", 59: "Ride 2" };
/** A Drums clip the 16-step sequencer can show completely: one bar, on 16ths, only its six voices. Longer or finer clips (e.g. from the Drum Transcriber) open in the piano roll. */
const stepPattern = (clip: MidiClip) => clip.patternBars <= 1 && clip.notes.every((n) => n.start < 4 && Math.abs(n.start * 4 - Math.round(n.start * 4)) < .01 && DRUMS.some((d) => d.pitch === n.pitch));
const KEYS: Record<string, number> = { a: 60, w: 61, s: 62, e: 63, d: 64, f: 65, t: 66, g: 67, y: 68, h: 69, u: 70, j: 71, k: 72 };
/** Arrangement snap grid: musical length of one grid step (OFF = free placement). Remembered per viewer. */
type SnapGrid = "off" | "bar" | "1/2" | "1/4" | "1/8" | "1/16" | "1/32";
const SNAP_OPTIONS: [SnapGrid, string][] = [["off", "Off"], ["bar", "1 Bar"], ["1/2", "1/2"], ["1/4", "1/4 (beat)"], ["1/8", "1/8"], ["1/16", "1/16"], ["1/32", "1/32"]];
const SNAP_BEATS: Record<Exclude<SnapGrid, "off" | "bar">, number> = { "1/2": 2, "1/4": 1, "1/8": .5, "1/16": .25, "1/32": .125 };
const SNAP_KEY = "dbdj.ui.psSnap"; const readSnap = (): SnapGrid => { try { const v = localStorage.getItem(SNAP_KEY); return SNAP_OPTIONS.some(([g]) => g === v) ? v as SnapGrid : "1/16"; } catch { return "1/16"; } };
function laneHint(track: ProductionTrack): string {
  if (track.instrument?.type === "sampler") return (track.instrument.samplerMode ?? "slices") === "chromatic" ? "Sampler · Chromatic — drop a sample to play it across the keys, or double-click to draw notes" : "Sampler — drop samples here: each goes on a pad and is played by a MIDI note · double-click to draw notes";
  if (track.kind === "instrument") return "Double-click to create a MIDI clip";
  return "Drop audio, samples or library tracks here";
}
/** Timeline lines: bars strong, the snap grid (or beats when it is too dense / off) faint. */
function gridBackground(beatPx: number, barBeats: number, stepBeats: number): React.CSSProperties {
  const step = stepBeats * beatPx >= 6 ? stepBeats * beatPx : beatPx;
  return { backgroundImage: "linear-gradient(90deg, #3c4a5e 1px, transparent 1px), linear-gradient(90deg, #26303d 1px, transparent 1px)", backgroundSize: `${barBeats * beatPx}px 100%, ${step}px 100%` };
}
/** Clip edges within this many pixels of another clip's edge (or the playhead) stick to it. */
const MAGNET_PX = 8;
const clock = (seconds: number): string => `${Math.floor(seconds / 60).toString().padStart(2, "0")}:${Math.floor(seconds % 60).toString().padStart(2, "0")}.${Math.floor((seconds % 1) * 10)}`;

/** Detailed clip waveform: one filled column per pixel over the clip's region of its source. */
function ClipWave({ clip, px }: { clip: AudioClip; px: number }) {
  const { production } = useApp(); const data = production.waveform(clip.ref);
  const shape = useMemo(() => {
    if (!data) return null;
    const width = Math.max(1, Math.round(clip.duration * px)); const sourceBins = Math.round(clip.sourceDuration * WAVEFORM_RATE); let top = "", bottom = "";
    for (let x = 0; x < width; x++) {
      // Reversed clips play the source backwards from `offset` measured at its end.
      let a = (clip.offset + x / px) * WAVEFORM_RATE, b = (clip.offset + (x + 1) / px) * WAVEFORM_RATE;
      if (clip.reverse) [a, b] = [sourceBins - b, sourceBins - a];
      let peak = 0; for (let i = Math.max(0, Math.floor(a)), end = Math.min(data.length, Math.max(Math.floor(a) + 1, Math.ceil(b))); i < end; i++) if (data[i] > peak) peak = data[i];
      const h = Math.max(.5, peak * 46) * clip.gain;
      top += `${x === 0 ? "M" : "L"}${x} ${(50 - Math.min(48, h)).toFixed(1)}`; bottom = `L${x + 1} ${(50 + Math.min(48, h)).toFixed(1)}` + bottom;
    }
    return { width, d: `${top}L${width} 50${bottom}Z` };
  }, [data, clip.offset, clip.duration, clip.sourceDuration, clip.reverse, clip.gain, px]);
  if (!shape) return <Wave peaks={clip.peaks} />;
  return <svg className="ps-wave" viewBox={`0 0 ${shape.width} 100`} preserveAspectRatio="none"><path className="ps-wave-centre" d={`M0 50H${shape.width}`}/><path className="ps-wave-fill" d={shape.d}/></svg>;
}

function Wave({ peaks }: { peaks: number[] }) {
  const maximum = Math.max(.01, ...peaks);
  const detail = peaks.map((peak, index) => {
    const x = index / Math.max(1, peaks.length - 1) * 100;
    const amplitude = Math.max(.75, peak / maximum * 46);
    return `M${x.toFixed(3)} ${(50 - amplitude).toFixed(2)}V${(50 + amplitude).toFixed(2)}`;
  }).join("");
  return <svg className="ps-wave" viewBox="0 0 100 100" preserveAspectRatio="none"><path className="ps-wave-centre" d="M0 50H100"/><path className="ps-wave-detail" d={detail}/></svg>;
}
function MidiPreview({ clip }: { clip: MidiClip }) { return <div className="ps-midi-preview">{clip.notes.map((n) => <i key={n.id} style={{ left: `${n.start / (clip.patternBars * 4) * 100}%`, width: `${Math.max(1, n.duration / (clip.patternBars * 4) * 100)}%`, bottom: `${(n.pitch - 24) / 84 * 100}%` }} />)}</div>; }

interface ClipDrop { start: number; clientY: number; copy: boolean; exact: boolean }
/**
 * Arrangement clip: drag to move (also onto another track), Ctrl/⌘-drag to drag a copy, Alt+click to split,
 * right-click for the clip menu. Trim handles on both edges.
 */
function ClipView({ clip, kind, stemPart, px, selected, onSelect, onDrag, onDrop, onTrim, onSplit, onMenu }: { clip: ProductionClip; kind: string; stemPart?: keyof typeof STEM_PART_LABEL; px: number; selected: boolean; onSplit(at: number, exact: boolean): void; onSelect(): void; onDrag(start: number, exact: boolean): void; onDrop(drop: ClipDrop): void; onTrim(side: "left" | "right", edge: number, final: boolean, exact: boolean): void; onMenu(x: number, y: number, at: number): void }) {
  const drag = useRef<{ x: number; y: number; start: number; copy: boolean; moved: boolean } | null>(null); const [ghost, setGhost] = useState<{ dx: number; dy: number; copy: boolean } | null>(null);
  // Trim handles report the absolute edge time from where the drag began (the clip re-renders while trimming).
  const trim = (side: "left" | "right") => (e: React.PointerEvent) => { e.stopPropagation(); if (e.button !== 0) return; const target = e.currentTarget as HTMLElement; target.setPointerCapture(e.pointerId); const x = e.clientX; const edge0 = side === "left" ? clip.start : clip.start + clip.duration; const edge = (ev: PointerEvent) => edge0 + (ev.clientX - x) / px; const move = (ev: PointerEvent) => onTrim(side, edge(ev), false, ev.shiftKey); const up = (ev: PointerEvent) => { target.removeEventListener("pointermove", move); onTrim(side, edge(ev), true, ev.shiftKey); }; target.addEventListener("pointermove", move); target.addEventListener("pointerup", up, { once: true }); };
  const style = { left: clip.start * px, width: Math.max(12, clip.duration * px) };
  const body = <>{clip.type === "audio" ? <ClipWave clip={clip} px={px} /> : <MidiPreview clip={clip} />}{stemPart && <b className="ps-stem-badge">{STEM_PART_LABEL[stemPart]}</b>}<span>{clip.name}</span></>;
  const colour = `kind-${kind}${stemPart ? ` stem-${stemPart}` : ""}`;
  return <>
    <div className={`ps-clip ${clip.type} ${colour}${selected ? " selected" : ""}${ghost && !ghost.copy ? " dragging" : ""}`} style={{ ...style, transform: ghost && !ghost.copy && ghost.dy ? `translateY(${ghost.dy}px)` : undefined }} title={`Drag to move (onto another track too) · Ctrl/⌘-drag to copy${clip.type === "audio" ? " · Alt+click to split" : ""} · right-click for more`}
      onContextMenu={(e) => { e.preventDefault(); onSelect(); onMenu(e.clientX, e.clientY, clip.start + (e.clientX - e.currentTarget.getBoundingClientRect().left) / px); }}
      onPointerDown={(e) => { if (e.button !== 0 || (e.target as HTMLElement).classList.contains("ps-trim")) return; if (e.altKey && clip.type === "audio") { e.preventDefault(); onSelect(); onSplit(clip.start + (e.clientX - e.currentTarget.getBoundingClientRect().left) / px, e.shiftKey); return; } onSelect(); e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, start: clip.start, copy: e.ctrlKey || e.metaKey, moved: false }; }}
      onPointerMove={(e) => { const d = drag.current; if (!d) return; const dx = e.clientX - d.x, dy = e.clientY - d.y; if (!d.moved && Math.abs(dx) < 3 && Math.abs(dy) < 3) return; d.moved = true; if (!d.copy) onDrag(d.start + dx / px, e.shiftKey); setGhost({ dx: d.copy ? dx : 0, dy, copy: d.copy }); }}
      onPointerUp={(e) => { const d = drag.current; drag.current = null; setGhost(null); if (d?.moved) onDrop({ start: d.start + (e.clientX - d.x) / px, clientY: e.clientY, copy: d.copy, exact: e.shiftKey }); }}
      onPointerCancel={() => { drag.current = null; setGhost(null); }}>
      {body}<i className="ps-trim left" onPointerDown={trim("left")} /><i className="ps-trim right" onPointerDown={trim("right")} />
    </div>
    {ghost?.copy && <div className={`ps-clip ${clip.type} ${colour} ghost`} style={{ ...style, transform: `translate(${ghost.dx}px, ${ghost.dy}px)` }} aria-hidden>{body}<em>＋ COPY</em></div>}
  </>;
}

interface MenuItem { label: string; hint?: string; disabled?: boolean; danger?: boolean; run?: () => void; sub?: MenuItem[] }
/** Fixed-position context menu; closes on outside click, Escape, scroll or after an action. */
function ContextMenu({ x, y, items, onClose }: { x: number; y: number; items: (MenuItem | "-")[]; onClose(): void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); }; const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("pointerdown", away, true); window.addEventListener("keydown", key); window.addEventListener("wheel", onClose, { passive: true }); window.addEventListener("blur", onClose);
    return () => { window.removeEventListener("pointerdown", away, true); window.removeEventListener("keydown", key); window.removeEventListener("wheel", onClose); window.removeEventListener("blur", onClose); };
  }, [onClose]);
  const left = Math.min(x, window.innerWidth - 250), top = Math.min(y, window.innerHeight - items.length * 26 - 16);
  const render = (list: (MenuItem | "-")[]) => list.map((item, i) => item === "-" ? <hr key={i}/> : <div key={item.label} className={`ps-menu-item${item.sub ? " has-sub" : ""}${item.danger ? " danger" : ""}`} role="menuitem" aria-disabled={item.disabled || undefined} onClick={() => { if (item.disabled || item.sub) return; item.run?.(); onClose(); }}><span>{item.label}</span>{item.hint && <small>{item.hint}</small>}{item.sub && <><b aria-hidden>▸</b><div className="ps-menu ps-menu-sub" role="menu">{item.sub.length ? render(item.sub) : <div className="ps-menu-item" aria-disabled>No other tracks of this kind</div>}</div></>}</div>);
  return <div className="ps-menu" role="menu" ref={ref} style={{ left, top }} onContextMenu={(e) => e.preventDefault()}>{render(items)}</div>;
}

function TrackHeader({ track, onGrip, moving }: { track: ProductionTrack; onGrip(e: React.PointerEvent<HTMLButtonElement>): void; moving: boolean }) { const { production } = useApp(); const kind = trackKind(track); return <div className={`ps-track-head ${trackClass(track)}${moving ? " reordering" : ""}`} title={track.name}><button className="ps-grip" aria-label={`Drag to reorder ${track.name}`} title="Drag up or down to reorder" onPointerDown={onGrip}>⋮⋮</button><input value={track.name} aria-label="Track name" onChange={(e) => production.updateTrack(track.id, { name: e.target.value })} /><div className="ps-track-buttons"><button className={track.muted ? "on" : ""} onClick={() => production.updateTrack(track.id, { muted: !track.muted })}>M</button><button className={track.solo ? "on" : ""} onClick={() => production.updateTrack(track.id, { solo: !track.solo })}>S</button><button className={track.armed ? "armed" : ""} onClick={() => production.updateTrack(track.id, { armed: !track.armed })}>●</button></div><small className="ps-track-kind"><TrackIcon kind={kind}/>{trackLabel(track)}{track.instrument?.type === "sampler" ? ` · ${(track.instrument.samplerMode ?? "slices").toUpperCase()}` : ""}</small><label>VOL <input type="range" min="0" max="1.5" step=".01" value={track.gain} onChange={(e) => production.updateTrack(track.id, { gain: +e.target.value })} /></label></div>; }

interface RollRow { pitch: number; label: string; title: string; black: boolean; accent?: boolean }
/**
 * Piano-roll rows: a Sampler track in SLICES mode shows one row per loaded pad (its note, pad and sample);
 * CHROMATIC shows two octaves either side of the sample's root; other instruments C3–B5.
 */
function rollRows(track: ProductionTrack, sampler: SamplerProjectState, clip: MidiClip): RollRow[] {
  const isBlack = (pitch: number) => [1, 3, 6, 8, 10].includes(pitch % 12);
  const plain = (pitch: number): RollRow => ({ pitch, label: midiName(pitch), title: midiName(pitch), black: isBlack(pitch) });
  if (track.instrument?.type === "drums") { const pitches = new Set([...DRUMS.map((d) => d.pitch), ...clip.notes.map((n) => n.pitch)]); return [...pitches].sort((a, b) => b - a).map((pitch) => ({ pitch, label: `${GM_DRUM_NAMES[pitch] ?? midiName(pitch)} ${pitch}`, title: `${GM_DRUM_NAMES[pitch] ?? "Note"} · ${midiName(pitch)} (${pitch})`, black: false })); }
  if (track.instrument?.type !== "sampler") return Array.from({ length: 36 }, (_, i) => plain(83 - i));
  if ((track.instrument.samplerMode ?? "slices") === "chromatic") { const root = sampler.chromatic.rootNote; return Array.from({ length: 49 }, (_, i) => root + 24 - i).filter((x) => x >= 0 && x <= 127).map((pitch) => ({ ...plain(pitch), accent: pitch === root, label: pitch === root ? `${midiName(pitch)} ROOT` : midiName(pitch) })); }
  const rows = new Map<number, RollRow>();
  for (const pad of sampler.pads) if (pad.sample) rows.set(pad.midiNote, { pitch: pad.midiNote, label: `${padLabel(pad.index)} ${pad.sample.name}`, title: `${midiName(pad.midiNote)} · pad ${padLabel(pad.index)} · ${pad.sample.name}`, black: false });
  for (const note of clip.notes) if (!rows.has(note.pitch)) rows.set(note.pitch, { ...plain(note.pitch), title: `${midiName(note.pitch)} · no pad on this note` });
  return [...rows.values()].sort((a, b) => b.pitch - a.pitch);
}

function PianoRoll({ clip, track }: { clip: MidiClip; track: ProductionTrack }) {
  const { production } = useApp(); const sampler = useSyncExternalStore(production.subscribe, production.getState, production.getState).project.sampler; const [division, setDivision] = useState(16); const [root, setRoot] = useState(0); const [scale, setScale] = useState<ScaleName>("minor"); const [selected, setSelected] = useState<string | null>(null); const beatWidth = 64; const rowHeight = 18; const scaleNotes = scalePitchClasses(root, scale); const width = clip.patternBars * 4 * beatWidth;
  const rows = useMemo(() => rollRows(track, sampler, clip), [track, sampler, clip]); const rowOf = new Map(rows.map((row, i) => [row.pitch, i])); const isSampler = track.instrument?.type === "sampler"; const padRows = (isSampler && (track.instrument?.samplerMode ?? "slices") === "slices") || track.instrument?.type === "drums";
  return <div className="ps-editor"><div className="ps-editor-tools"><b>PIANO ROLL · {clip.name}{isSampler ? ` · SAMPLER ${(track.instrument?.samplerMode ?? "slices").toUpperCase()}` : ""}</b><label>Grid <select value={division} onChange={(e) => setDivision(+e.target.value)}>{[4, 8, 16, 32].map((x) => <option key={x} value={x}>1/{x}</option>)}</select></label>{!padRows && <><label>Root <select value={root} onChange={(e) => setRoot(+e.target.value)}>{["C","C#","D","D#","E","F","F#","G","G#","A","A#","B"].map((x, i) => <option key={x} value={i}>{x}</option>)}</select></label><select value={scale} onChange={(e) => setScale(e.target.value as ScaleName)}>{["major","minor","pentatonic","blues","dorian","mixolydian"].map((x) => <option key={x}>{x}</option>)}</select></>}<button onClick={() => production.quantizeMidi(clip.id, division)}>QUANTIZE</button><button onClick={() => production.humanizeMidi(clip.id)}>HUMANIZE</button>{!padRows && <><button onClick={() => production.transposeMidi(clip.id, -12)}>−12</button><button onClick={() => production.transposeMidi(clip.id, 12)}>+12</button></>}<button disabled={!selected} onClick={() => selected && production.duplicateMidiNote(clip.id, selected)}>COPY NOTE</button>{padRows && !rows.length && <span>Map samples to pads to see their rows here</span>}</div><div className="ps-piano-scroll"><div className={`ps-keys${padRows ? " pad-rows" : ""}`}>{rows.map((row) => <button key={row.pitch} className={`${row.black ? "black" : ""}${row.accent ? " accent" : ""}`} title={row.title} onPointerDown={() => void production.auditionNote(track.id, row.pitch)}>{row.label}</button>)}</div><div className="ps-note-grid" style={{ width, height: rows.length * rowHeight, backgroundSize: `${beatWidth * 4 / division}px ${rowHeight}px` }} onDoubleClick={(e) => { const rect = e.currentTarget.getBoundingClientRect(); const row = rows[Math.floor((e.clientY - rect.top) / rowHeight)]; if (!row) return; const raw = (e.clientX - rect.left) / beatWidth; const step = 4 / division; production.addMidiNote(clip.id, { pitch: row.pitch, start: Math.floor(raw / step) * step, duration: step, velocity: 100, channel: 1 }); }}>
    {rows.map((row, i) => <i key={row.pitch} className={`${!padRows && scaleNotes.has(row.pitch % 12) ? "scale" : ""}${row.accent ? " root" : ""}`} style={{ top: i * rowHeight, height: rowHeight }} />)}{clip.notes.map((n) => { const rowIndex = rowOf.get(n.pitch); if (rowIndex === undefined) return null; return <button key={n.id} className={`ps-note${selected === n.id ? " selected" : ""}`} style={{ left: n.start * beatWidth, top: rowIndex * rowHeight + 2, width: Math.max(5, n.duration * beatWidth), height: rowHeight - 4, opacity: .35 + n.velocity / 196 }} onClick={(e) => { e.stopPropagation(); setSelected(n.id); }} onPointerDown={(e) => { e.stopPropagation(); const target = e.currentTarget; const rect = target.getBoundingClientRect(); const resize = e.clientX > rect.right - 7; const origin = { x: e.clientX, y: e.clientY }; target.setPointerCapture(e.pointerId); const up = (ev: PointerEvent) => { const step = 4 / division; const dx = (ev.clientX - origin.x) / beatWidth; const nextRow = rows[Math.max(0, Math.min(rows.length - 1, rowIndex + Math.round((ev.clientY - origin.y) / rowHeight)))]; if (resize) production.editMidiNote(clip.id, n.id, { duration: Math.max(step, Math.round((n.duration + dx) / step) * step) }); else if (Math.abs(ev.clientX - origin.x) > 2 || Math.abs(ev.clientY - origin.y) > 2) production.editMidiNote(clip.id, n.id, { start: Math.max(0, Math.round((n.start + dx) / step) * step), pitch: nextRow.pitch }); target.removeEventListener("pointerup", up); }; target.addEventListener("pointerup", up); }} onDoubleClick={(e) => { e.stopPropagation(); production.deleteMidiNote(clip.id, n.id); }} title={`${rows[rowIndex].title} · velocity ${n.velocity} · drag to move, right edge to resize, double-click to delete`} />; })}</div></div><div className="ps-velocity">{clip.notes.map((n) => <input key={n.id} type="range" min="1" max="127" value={n.velocity} title={`${midiName(n.pitch)} velocity`} onChange={(e) => production.editMidiNote(clip.id, n.id, { velocity: +e.target.value })} />)}</div></div>;
}

function StepSequencer({ clip, track }: { clip: MidiClip; track: ProductionTrack }) { const { production } = useApp(); return <div className="ps-step"><div className="ps-editor-tools"><b>16-STEP DRUM SEQUENCER</b><button onClick={() => production.duplicateClip(clip.id)}>DUPLICATE PATTERN</button><span>Pattern: {clip.patternBars} bar</span></div>{DRUMS.map((lane) => <div className="ps-step-row" key={lane.pitch}><button onClick={() => void production.auditionNote(track.id, lane.pitch)}>{lane.name}</button>{Array.from({ length: 16 }, (_, step) => { const note = clip.notes.find((n) => n.pitch === lane.pitch && Math.abs(n.start - step * .25) < .01); return <button key={step} className={`${note ? "on" : ""}${step % 4 === 0 ? " beat" : ""}`} title={note ? `Velocity ${note.velocity}` : "Off"} onClick={() => production.toggleStep(clip.id, lane.pitch, step)} onContextMenu={(e) => { e.preventDefault(); if (note) production.editMidiNote(clip.id, note.id, { velocity: note.velocity >= 120 ? 45 : note.velocity + 15 }); }}>{note ? Math.round(note.velocity / 127 * 9) : ""}</button>; })}</div>)}</div>; }

export function ProductionStudioWorkspace() {
  const app = useApp(); const studio = app.production; const state = useSyncExternalStore(studio.subscribe, studio.getState, studio.getState); const [zoom, setZoom] = useState(32); const [browser, setBrowser] = useState(true); const [mixer, setMixer] = useState(true); const [editor, setEditor] = useState(true); const [workspace, setWorkspace] = useState<Workspace>("arrangement"); const browserArea = workspace === "arrangement" || workspace === "sampler"; const [error, setError] = useState(""); useTick(100);
  const status = app.audio.getStatus(); const levels = studio.levels(); const meter = levels.master; const beats = Math.floor(state.position / (60 / state.project.bpm)); const bar = Math.floor(beats / 4) + 1; const beat = beats % 4 + 1; const length = Math.max(studio.duration(), 60 / state.project.bpm * 32); const selected = state.project.tracks.flatMap((t) => t.clips).find((c) => c.id === state.selectedClipId); const selectedTrack = state.project.tracks.find((t) => t.clips.some((c) => c.id === selected?.id)); const canSplit = selected?.type === "audio" && state.position > selected.start + .05 && state.position < selected.start + selected.duration - .05;
  // "Open in Track Tracer" (library right-click) bumps the request counter: switch to the tab.
  const tracerRequest = useSyncExternalStore(app.tracer.subscribe, () => app.tracer.getState().openRequest);
  useEffect(() => { if (tracerRequest > 0) setWorkspace("tracer"); }, [tracerRequest]);
  useEffect(() => app.controllers.on("monitor", (e) => studio.handleMidi(e.message)), [app.controllers, studio]);
  /**
   * Play / pause the arrangement. Starting it from the keyboard while the live DJ decks are playing needs a
   * second Space within 3 s (the decks keep playing); the ▶ button starts it straight away.
   */
  const [notice, setNotice] = useState(""); const spaceArmedAt = useRef(0);
  const toggleArrangement = useCallback((from: "keyboard" | "button") => {
    if (studio.getState().playing) { studio.pause(); return; }
    const live = app.engine.getState().decks.filter((d) => d.playing).length;
    if (from === "keyboard" && live && performance.now() - spaceArmedAt.current > 3000) { spaceArmedAt.current = performance.now(); setNotice(`Your live DJ set is playing on ${live === 1 ? "a deck" : `${live} decks`}. Press Space again to play the arrangement over it — the decks keep playing.`); return; }
    spaceArmedAt.current = 0; setNotice(""); void studio.play().catch((x) => setError(String(x)));
  }, [app.engine, studio]);
  useEffect(() => { if (!notice) return; const timer = setTimeout(() => setNotice(""), 3200); return () => clearTimeout(timer); }, [notice]);
  // Studio keys are handled in the capture phase and not passed on, so they never also reach the DJ shortcuts
  // (Space would otherwise toggle the arrangement *and* deck A).
  useEffect(() => {
    const typing = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || /^(SELECT|TEXTAREA)$/.test(target.tagName) || (target instanceof HTMLInputElement && !["range", "checkbox", "radio", "button"].includes(target.type)));
    const consume = (e: KeyboardEvent) => { e.preventDefault(); e.stopPropagation(); };
    const key = (e: KeyboardEvent) => {
      if (typing(e.target) || workspace === "drums" || workspace === "tracer") return; const armed = state.project.tracks.find((t) => t.kind === "instrument" && t.armed);
      if (armed && KEYS[e.key] !== undefined && !e.ctrlKey && !e.metaKey) { consume(e); if (!e.repeat) studio.handleMidi({ type: "noteon", data1: KEYS[e.key], data2: 105, channel: 1, deviceId: "computer-keyboard" }); return; }
      if (e.code === "Space" && !e.ctrlKey && !e.metaKey && !e.altKey) { consume(e); if (!e.repeat) toggleArrangement("keyboard"); return; }
      if (e.key === "Delete" && state.selectedClipId) { consume(e); studio.deleteClip(state.selectedClipId); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "e" && state.selectedClipId) { consume(e); studio.splitClip(state.selectedClipId, state.position); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { consume(e); e.shiftKey ? studio.redo() : studio.undo(); }
    };
    const up = (e: KeyboardEvent) => {
      if (typing(e.target) || workspace === "drums" || workspace === "tracer") return;
      if (e.code === "Space") { consume(e); return; } // also stops a focused button from being "clicked" by the same Space press
      if (KEYS[e.key] !== undefined && state.project.tracks.some((t) => t.kind === "instrument" && t.armed)) { consume(e); studio.handleMidi({ type: "noteoff", data1: KEYS[e.key], data2: 0, channel: 1, deviceId: "computer-keyboard" }); }
    };
    window.addEventListener("keydown", key, true); window.addEventListener("keyup", up, true);
    return () => { window.removeEventListener("keydown", key, true); window.removeEventListener("keyup", up, true); };
  }, [state.playing, state.selectedClipId, state.position, state.project.tracks, studio, toggleArrangement, workspace]);
  const [reorder, setReorder] = useState<{ id: string; index: number } | null>(null);
  /** Grip drag: the insertion line follows the pointer between tracks; dropping moves the track there. */
  const startReorder = (trackId: string) => (e: React.PointerEvent<HTMLButtonElement>) => {
    const list = trackListRef.current; if (!list || e.button !== 0) return; e.preventDefault(); const target = e.currentTarget; target.setPointerCapture(e.pointerId);
    const count = state.project.tracks.length; const from = state.project.tracks.findIndex((t) => t.id === trackId); let index = from;
    const at = (y: number) => { const r = list.getBoundingClientRect(); return Math.max(0, Math.min(count, Math.round((y - r.top + list.scrollTop) / LANE_HEIGHT))); };
    const move = (ev: PointerEvent) => { index = at(ev.clientY); setReorder({ id: trackId, index }); const r = list.getBoundingClientRect(); if (timelineRef.current) { if (ev.clientY < r.top + 20) timelineRef.current.scrollTop -= 12; else if (ev.clientY > r.bottom - 20) timelineRef.current.scrollTop += 12; } };
    const up = () => { target.removeEventListener("pointermove", move); setReorder(null); const to = index > from ? index - 1 : index; if (to !== from) studio.moveTrack(trackId, to); };
    setReorder({ id: trackId, index }); target.addEventListener("pointermove", move); target.addEventListener("pointerup", up, { once: true });
  };
  const [grid, setGrid] = useState<SnapGrid>(readSnap); const barBeats = state.project.timeSignature[0];
  const gridSeconds = grid === "off" ? 0 : (grid === "bar" ? barBeats : SNAP_BEATS[grid]) * 60 / state.project.bpm;
  const chooseGrid = (next: SnapGrid) => { setGrid(next); try { localStorage.setItem(SNAP_KEY, next); } catch { /* storage unavailable */ } };
  /** Snaps a time to the grid (Shift / OFF = exact). */
  const snapTo = (t: number, exact = false) => exact || !gridSeconds ? Math.max(0, t) : Math.max(0, Math.round(t / gridSeconds) * gridSeconds);
  /** Nearest other clip edge or the playhead within MAGNET_PX, else null. */
  const magnet = (t: number, excludeId?: string): number | null => { let best: number | null = null, dist = MAGNET_PX / zoom; for (const c of state.project.tracks.flatMap((x) => x.clips)) { if (c.id === excludeId) continue; for (const e of [c.start, c.start + c.duration]) if (Math.abs(e - t) < dist) { dist = Math.abs(e - t); best = e; } } if (Math.abs(state.position - t) < dist) best = state.position; return best; };
  /** Clip start while dragging: either edge sticks to a nearby clip edge, otherwise the start snaps to the grid. */
  const snapClipStart = (clip: ProductionClip, raw: number, exact = false) => { if (exact) return Math.max(0, raw); const a = magnet(raw, clip.id), b = magnet(raw + clip.duration, clip.id); const options = [a !== null ? { t: a, d: Math.abs(a - raw) } : null, b !== null ? { t: b - clip.duration, d: Math.abs(b - raw - clip.duration) } : null].filter((x): x is { t: number; d: number } => !!x).sort((x, y) => x.d - y.d); return Math.max(0, options[0]?.t ?? snapTo(raw)); };
  const snapEdge = (edge: number, clipId: string, exact = false) => exact ? Math.max(0, edge) : magnet(edge, clipId) ?? snapTo(edge);
  const add = (trackId: string, track: TrackInfo, start: number) => void studio.addAudio(trackId, track, snapTo(start)).catch((e) => setError(e instanceof Error ? e.message : String(e))); const [menu, setMenu] = useState<{ x: number; y: number; clipId: string; at: number } | null>(null); const closeMenu = useCallback(() => setMenu(null), []);
  const fail = (x: unknown) => setError(x instanceof Error ? x.message : String(x));
  /** Drop after a clip drag: same lane = move/copy in time; another lane = move/copy there; below the last lane = new track. */
  const dropClip = (clip: ProductionClip, from: ProductionTrack, drop: ClipDrop) => {
    const start = snapClipStart(clip, drop.start, drop.exact); const lanes = [...document.querySelectorAll<HTMLElement>(".ps-lane[data-track-id]")];
    const hit = lanes.find((lane) => { const r = lane.getBoundingClientRect(); return drop.clientY >= r.top && drop.clientY < r.bottom; })?.dataset.trackId; const below = !hit && lanes.length > 0 && drop.clientY >= lanes[lanes.length - 1].getBoundingClientRect().bottom;
    try {
      if (below) { studio.cancelClipDrag(); studio.clipToNewTrack(clip.id, { start, copy: drop.copy }); }
      else if (hit && hit !== from.id) { studio.cancelClipDrag(); studio.moveClipToTrack(clip.id, hit, { start, copy: drop.copy }); }
      else if (drop.copy) studio.moveClipToTrack(clip.id, from.id, { start, copy: true });
      else studio.dragClip(clip.id, start, true);
    } catch (x) { studio.cancelClipDrag(); fail(x); }
  };
  const menuItems = (clipId: string, at: number): (MenuItem | "-")[] => {
    const track = state.project.tracks.find((t) => t.clips.some((c) => c.id === clipId)); const clip = track?.clips.find((c) => c.id === clipId); if (!track || !clip) return [];
    const others = state.project.tracks.filter((t) => t.id !== track.id && studio.canHoldClip(t, clip)); const nextPad = studio.nextEmptyPad(); const sel = state.project.sampler.selectedPad; const selSample = state.project.sampler.pads[sel]?.sample;
    const run = (fn: () => unknown) => () => { try { const r = fn(); if (r instanceof Promise) r.catch(fail); } catch (x) { fail(x); } };
    const inside = (t: number) => t > clip.start + .05 && t < clip.start + clip.duration - .05; const splitAt = snapTo(at);
    const items: (MenuItem | "-")[] = [];
    if (clip.type === "audio") items.push({ label: "✂ Split here", hint: clock(splitAt), disabled: !inside(splitAt), run: run(() => studio.splitClip(clip.id, splitAt)) }, { label: "✂ Split at playhead", hint: "Ctrl+E", disabled: !inside(state.position), run: run(() => studio.splitClip(clip.id, state.position)) });
    else items.push({ label: "Open in editor", hint: track.instrument?.type === "drums" ? "Step sequencer" : "Piano roll", run: () => { studio.selectClip(clip.id); setEditor(true); } });
    items.push({ label: "Duplicate", hint: "after the clip", run: run(() => studio.duplicateClip(clip.id)) }, "-",
      { label: "Copy to new track", run: run(() => studio.clipToNewTrack(clip.id, { copy: true })) }, { label: "Move to new track", run: run(() => studio.clipToNewTrack(clip.id)) },
      { label: "Copy to track", sub: others.map((t) => ({ label: t.name, run: run(() => studio.moveClipToTrack(clip.id, t.id, { copy: true })) })) },
      { label: "Move to track", sub: others.map((t) => ({ label: t.name, run: run(() => studio.moveClipToTrack(clip.id, t.id)) })) });
    if (clip.type === "audio") items.push("-",
      { label: "Save as sample", hint: "Sampler · saved samples", run: run(() => studio.saveClipAsSample(clip.id)) },
      { label: nextPad === null ? "Save to next empty pad" : `Save to pad ${padLabel(nextPad)}`, hint: nextPad === null ? "all pads used" : "next empty pad", disabled: nextPad === null, run: run(() => studio.saveClipAsSample(clip.id, { pad: "next" })) },
      { label: `Save to selected pad ${padLabel(sel)}`, hint: selSample ? `replaces ${selSample.name}` : "empty", run: run(() => studio.saveClipAsSample(clip.id, { pad: sel })) },
      { label: "Open in Sampler editor", hint: "trim, slice, map to pads", run: run(async () => { await studio.saveClipAsSample(clip.id, { open: true }); setWorkspace("sampler"); }) },
      { label: "✦ Separate into stems", disabled: !!track.stem || !!state.stemJob || clip.ref.startsWith("production-"), run: run(() => studio.separateClipToStems(clip.id)) });
    items.push("-", { label: clip.muted ? "Unmute" : "Mute", run: run(() => studio.editClip(clip.id, { muted: !clip.muted })) }, { label: "Delete", hint: "Del", danger: true, run: run(() => studio.deleteClip(clip.id)) });
    return items;
  };
    const rulerRef = useRef<HTMLDivElement>(null); const timelineRef = useRef<HTMLDivElement>(null); const trackListRef = useRef<HTMLDivElement>(null);
  // The MIDI editor overlays the bottom of the arrangement (and the mixer row under it): extra scroll room keeps every track reachable.
  const editorOpen = editor && selected?.type === "midi" && !!selectedTrack; const overlap = editorOpen ? Math.max(0, MIDI_EDITOR_HEIGHT - (mixer ? MIXER_HEIGHT : 0)) : 0;
  useEffect(() => {
    // Opening the editor scrolls the selected clip's lane into the part of the arrangement left visible.
    const el = timelineRef.current; if (!el || !editorOpen || !selectedTrack) return; const index = state.project.tracks.findIndex((t) => t.id === selectedTrack.id);
    const top = index * LANE_HEIGHT, visible = el.clientHeight - overlap; if (top < el.scrollTop || top + LANE_HEIGHT > el.scrollTop + visible) el.scrollTop = Math.max(0, top - Math.max(0, visible - LANE_HEIGHT) / 2);
  }, [editorOpen, selectedTrack?.id, overlap]);
  /** Moves the playhead to the pointer (snapped to 1/16 unless Shift is held); ruler and lanes share the timeline's x origin. */
  const seekTo = (e: React.PointerEvent | React.MouseEvent) => { const seconds = (e.clientX - e.currentTarget.getBoundingClientRect().left) / zoom; studio.seek(e.shiftKey ? seconds : snapTo(seconds)); };
  const action = (fn: () => Promise<void>) => void fn().catch((e) => setError(e instanceof Error ? e.message : String(e)));
  // EXPORT ▾: the arrangement mix, or the Sampler editor's sample, as WAV or MP3.
  const [exportMenu, setExportMenu] = useState<{ x: number; y: number } | null>(null); const exportClosedAt = useRef(0);
  const closeExport = useCallback(() => { exportClosedAt.current = performance.now(); setExportMenu(null); }, []);
  const exportItems = (): (MenuItem | "-")[] => {
    const clips = state.project.tracks.reduce((n, t) => n + t.clips.length, 0); const editorSample = state.project.sampler.editor;
    const mixHint = clips ? `${clips} clip${clips === 1 ? "" : "s"} on the timeline` : "arrangement is empty";
    const sampleHint = editorSample ? editorSample.name : "no sample in the Sampler";
    return [
      { label: "Arrangement mix — WAV", hint: mixHint, disabled: !clips, run: () => action(() => studio.exportMix("wav")) },
      { label: "Arrangement mix — MP3", hint: mixHint, disabled: !clips, run: () => action(() => studio.exportMix("mp3")) },
      "-",
      { label: "Sampler sample — WAV", hint: sampleHint, disabled: !editorSample, run: () => action(() => studio.exportSample("wav")) },
      { label: "Sampler sample — MP3", hint: sampleHint, disabled: !editorSample, run: () => action(() => studio.exportSample("mp3")) },
    ];
  };
  const handleFiles = async (trackId: string, files: FileList, start: number) => { const refs = await app.platform.refsFromDrop([...files]); await app.addFiles(refs); for (const ref of refs) { const t = app.library.getByRef(ref.ref); if (t) await studio.addAudio(trackId, t, snapTo(start)); } };
  return <main className={`production-studio${browser ? "" : " browser-off"}${mixer ? "" : " mixer-off"}${editor && selected?.type === "midi" ? " editor-on" : ""}${workspace === "sampler" ? " sampler-open" : workspace === "vocal" ? " sampler-open vocal-open" : workspace === "looper" ? " sampler-open looper-open" : workspace === "drums" ? " sampler-open drums-open" : workspace === "tracer" ? " sampler-open tracer-open" : ""}`}>
    <header className="ps-transport"><div className="ps-project"><input value={state.project.name} onChange={(e) => studio.updateProject({ name: e.target.value })} /><small>PRODUCTION STUDIO</small></div><button className={state.playing ? "active" : ""} title="Play / pause the arrangement (Space)" onClick={() => toggleArrangement("button")}>{state.playing ? "❚❚" : "▶"}</button><button onClick={() => studio.stop()}>■</button><button className={state.recording ? "recording" : ""} onClick={() => action(() => studio.toggleRecording())}>● AUDIO</button><button className={state.midiRecording ? "recording" : ""} onClick={() => { try { studio.toggleMidiRecording(); } catch (e) { setError(String(e)); } }}>● MIDI</button><button className={state.project.loop.enabled ? "active" : ""} onClick={() => studio.updateProject({ loop: { ...state.project.loop, enabled: !state.project.loop.enabled } })}>LOOP</button><button className={state.project.metronome ? "active" : ""} onClick={() => studio.updateProject({ metronome: !state.project.metronome })}>METRO</button><label className="ps-number">BPM <input type="number" min="40" max="240" value={state.project.bpm} onChange={(e) => studio.updateProject({ bpm: Math.max(40, Math.min(240, +e.target.value)) })} /></label><span className="ps-signature">4 / 4</span><label className="ps-snap" title="Snap clips, trims, drops, splits and the playhead to this grid. Clip edges also stick to nearby clip edges and the playhead. Hold Shift for free placement."><span aria-hidden>⧉</span> SNAP <select value={grid} onChange={(e) => chooseGrid(e.target.value as SnapGrid)}>{SNAP_OPTIONS.map(([g, label]) => <option key={g} value={g}>{label}</option>)}</select></label><button disabled={!state.undoAvailable} onClick={() => studio.undo()}>↶</button><button disabled={!state.redoAvailable} onClick={() => studio.redo()}>↷</button><div className="ps-clock"><b>{bar}.{beat}.1</b><span>{clock(state.position)}</span></div><div className="ps-master" title="Production Studio output (arrangement only — DJ decks are not included)"><i style={{ height: meterPct(meter) }} />MASTER {dbText(meter)}</div><div className="ps-system"><span>CPU — <em>not exposed</em></span><span>{Math.round((status.baseLatency + status.outputLatency) * 1000)} ms</span></div></header>
    <div className="ps-subbar">
      <nav className="ps-workspaces" aria-label="Production Studio">{WORKSPACE_TABS.map(([id, label, title]) => <button key={id} className={`ps-tab ps-${id}-tab${workspace === id ? " active" : ""}`} aria-current={workspace === id ? "page" : undefined} title={title} onClick={() => setWorkspace(id)}><svg className="ps-tab-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{WORKSPACE_ICONS[id]}</svg><span className="ps-tab-label">{label}</span></button>)}</nav>
      <div className="ps-panels" role="group" aria-label="Show or hide panels"><span className="ps-panels-label">PANELS</span>
        <button className={`ps-panel-toggle ps-browser-tab${browser && browserArea ? " active" : ""}`} aria-pressed={browser && browserArea} disabled={!browserArea} title={!browserArea ? "The browser is available in Arrangement and Sampler" : workspace === "sampler" ? "Show or hide Sampler sources: your library, samples and recordings" : "Browse your library and drag tracks into the arrangement"} onClick={() => setBrowser((x) => !x)}><i className="ps-switch" aria-hidden />BROWSER</button>
        <button className={`ps-panel-toggle ps-midi-tab${editor && workspace === "arrangement" && selected?.type === "midi" ? " active" : ""}`} aria-pressed={editor && workspace === "arrangement" && selected?.type === "midi"} disabled={workspace !== "arrangement" || selected?.type !== "midi"} title={workspace !== "arrangement" || selected?.type !== "midi" ? "MIDI Editor: select a MIDI clip in the Arrangement first" : "MIDI Editor: piano roll and step sequencer for the selected clip"} onClick={() => setEditor((x) => !x)}><i className="ps-switch" aria-hidden />MIDI EDITOR</button>
        <button className={`ps-panel-toggle ps-mixer-tab${mixer && workspace === "arrangement" ? " active" : ""}`} aria-pressed={mixer && workspace === "arrangement"} disabled={workspace !== "arrangement"} title={workspace !== "arrangement" ? "The mixer is available in Arrangement" : "Mixer: per-track faders, mute and solo"} onClick={() => setMixer((x) => !x)}><i className="ps-switch" aria-hidden />MIXER</button>
      </div>
      <div className="ps-project-actions"><button onClick={() => studio.newProject()}>NEW</button><button onClick={() => studio.exportProject()}>SAVE PROJECT</button><button onClick={() => action(() => studio.importProject())}>OPEN</button><button className={exportMenu ? "active" : ""} aria-haspopup="menu" aria-expanded={!!exportMenu} title="Export the arrangement mix or the Sampler's sample as WAV or MP3" onClick={(e) => { if (performance.now() - exportClosedAt.current < 250) return; const r = e.currentTarget.getBoundingClientRect(); setExportMenu({ x: r.right - 250, y: r.bottom + 4 }); }}>EXPORT ▾</button></div>
    </div>
    {error && <div className="ps-error" onClick={() => setError("")}>⚠ {error} ×</div>}{notice && <div className="ps-notice" role="status" onClick={() => setNotice("")}>🎧 {notice}</div>}
    
    
    {workspace === "tracer" && <TrackTracerWorkspace />}{workspace === "vocal" && <VocalStudioWorkspace />}{workspace === "looper" && <LiveLooperWorkspace />}{workspace === "drums" && <DrumTranscriberWorkspace onOpenArrangement={(clipId) => { setWorkspace("arrangement"); setEditor(true); studio.selectClip(clipId); }} />}{workspace === "sampler" && <SamplerWorkspace onOpenPianoRoll={(clipId) => { setWorkspace("arrangement"); setEditor(true); studio.selectClip(clipId); }} />}
    <ProductionBrowser mode={workspace === "sampler" ? "sampler" : "arrangement"} onError={setError} onOpenSampler={() => setWorkspace("sampler")} />
    <section className="ps-arrangement"><div className="ps-ruler-corner"><button onClick={() => setZoom(Math.max(12, zoom - 8))}>−</button><b>{zoom}px/s</b><button onClick={() => setZoom(Math.min(96, zoom + 8))}>+</button></div><div className="ps-ruler" ref={rulerRef} style={{ width: length * zoom }} title="Click or drag to move the playhead (hold Shift to skip snapping)" onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); seekTo(e); }} onPointerMove={(e) => { if (e.buttons & 1) seekTo(e); }}>{Array.from({ length: Math.ceil(length / (240 / state.project.bpm)) + 1 }, (_, i) => <span key={i} style={{ left: i * 240 / state.project.bpm * zoom }}>{i + 1}</span>)}</div><div className="ps-track-list" ref={trackListRef} onWheel={(e) => { if (timelineRef.current) timelineRef.current.scrollTop += e.deltaY; }}>{state.project.tracks.map((t) => <TrackHeader key={t.id} track={t} moving={reorder?.id === t.id} onGrip={startReorder(t.id)} />)}{reorder && <i className="ps-reorder-line" style={{ top: reorder.index * LANE_HEIGHT }} aria-hidden />}<AddTrackButtons className="ps-add-buttons" onError={setError}/><div style={{ height: overlap + 20 }} aria-hidden/></div><div className="ps-timeline-scroll" ref={timelineRef} onScroll={(e) => { if (rulerRef.current) rulerRef.current.style.transform = `translateX(${-e.currentTarget.scrollLeft}px)`; if (trackListRef.current) trackListRef.current.scrollTop = e.currentTarget.scrollTop; }}><div className="ps-timeline" style={{ width: length * zoom, ...gridBackground(zoom * 60 / state.project.bpm, barBeats, grid === "off" ? 1 : grid === "bar" ? barBeats : SNAP_BEATS[grid]) }}><ArrangementOverlay zoom={zoom} /><i className="ps-playhead" style={{ left: state.position * zoom }} />{reorder && <i className="ps-reorder-line" style={{ top: reorder.index * LANE_HEIGHT }} aria-hidden />}{state.project.tracks.map((track) => <div key={track.id} data-track-id={track.id} className={`ps-lane ${trackClass(track)}`} onClick={(e) => { if (e.target === e.currentTarget) seekTo(e); }} onDoubleClick={(e) => { if (track.kind === "instrument" && e.target === e.currentTarget) studio.createMidiClip(track.id, snapTo((e.clientX - e.currentTarget.getBoundingClientRect().left) / zoom)); }} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const start = (e.clientX - e.currentTarget.getBoundingClientRect().left) / zoom; if (e.dataTransfer.types.includes(PATTERN_MIME)) { try { studio.patternToArrangement({ trackId: track.id, start: snapTo(start) }); } catch (x) { setError(x instanceof Error ? x.message : String(x)); } return; } if (track.instrument?.type === "sampler") { const at = snapTo(start); const sampleData = e.dataTransfer.getData(SAMPLE_MIME), trackData = e.dataTransfer.getData(TRACK_MIME); const fail = (x: unknown) => setError(x instanceof Error ? x.message : String(x)); if (sampleData) void studio.addToSamplerTrack(track.id, { sample: JSON.parse(sampleData) as SamplerSample }, at).catch(fail); else if (trackData) { const item = JSON.parse(trackData) as TrackInfo; void studio.addToSamplerTrack(track.id, { ref: item.ref, title: item.title }, at).catch(fail); } else if (e.dataTransfer.files.length) void (async () => { const refs = await app.platform.refsFromDrop([...e.dataTransfer.files]); await app.addFiles(refs); for (const ref of refs) await studio.addToSamplerTrack(track.id, { ref: ref.ref, title: ref.name.replace(/\.[^.]+$/, "") }, at); })().catch(fail); return; } const sample = e.dataTransfer.getData(SAMPLE_MIME); if (sample) { try { studio.addSampleToArrangement(JSON.parse(sample) as SamplerSample, track.id, snapTo(start)); } catch (x) { setError(x instanceof Error ? x.message : String(x)); } return; } const raw = e.dataTransfer.getData(TRACK_MIME); if (raw) add(track.id, JSON.parse(raw) as TrackInfo, start); else if (e.dataTransfer.files.length) void handleFiles(track.id, e.dataTransfer.files, start); }}>{!track.clips.length && <span className="ps-lane-hint" aria-hidden>{laneHint(track)}</span>}{track.clips.map((clip) => <ClipView key={clip.id} clip={clip} kind={trackKind(track)} stemPart={track.stem?.part} px={zoom} selected={clip.id === state.selectedClipId} onSelect={() => studio.selectClip(clip.id)} onDrag={(start, exact) => studio.dragClip(clip.id, snapClipStart(clip, start, exact))} onDrop={(drop) => dropClip(clip, track, drop)} onMenu={(x, y, at) => setMenu({ x, y, clipId: clip.id, at })} onTrim={(side, edge, final, exact) => studio.trimClip(clip.id, side, snapEdge(edge, clip.id, exact), final)} onSplit={(at, exact) => studio.splitClip(clip.id, exact ? at : snapTo(at))} />)}</div>)}<div className="ps-lane-spacer" style={{ height: ADD_ROW_HEIGHT + overlap }} aria-hidden/></div></div></section>
    <aside className="ps-inspector"><h3>CLIP</h3>{selected ? <><b>{selected.name}</b><label>Type <span>{selected.type.toUpperCase()}</span></label><label>Start <input type="number" step=".01" value={selected.start.toFixed(2)} onChange={(e) => studio.editClip(selected.id, { start: +e.target.value })} /></label><label>Length <input type="number" step=".01" value={selected.duration.toFixed(2)} onChange={(e) => studio.editClip(selected.id, { duration: +e.target.value })} /></label>{selected.type === "audio" && <label>Offset <input type="number" step=".01" value={selected.offset.toFixed(2)} onChange={(e) => studio.editClip(selected.id, { offset: +e.target.value } as Partial<ProductionClip>)} /></label>}{selected.type === "audio" && <button className="ps-split" disabled={!canSplit} title="Split the clip at the playhead (Ctrl+E / ⌘E). Alt+click a clip to split it where you click." onClick={() => studio.splitClip(selected.id, state.position)}>✂ SPLIT AT PLAYHEAD</button>}{selected.type === "audio" && <button title="Save this clip as a Sampler sample on the next empty pad (right-click a clip for more options)" onClick={() => studio.saveClipAsSample(selected.id, { pad: "next" }).catch((x) => setError(String(x)))}>♪ SAVE TO PAD</button>}{selected.type === "audio" && <small className="ps-hint">{canSplit ? "Ctrl+E splits at the playhead · Alt+click a clip to split there" : "Move the playhead inside the clip to split it, or Alt+click the clip where you want the cut"}</small>}<div><button onClick={() => studio.duplicateClip(selected.id)}>DUPLICATE</button><button onClick={() => studio.editClip(selected.id, { muted: !selected.muted })}>{selected.muted ? "UNMUTE" : "MUTE"}</button><button onClick={() => studio.deleteClip(selected.id)}>DELETE</button></div></> : <p>Double-click an instrument lane to create a MIDI clip.</p>}{(selected?.type === "audio" || state.stemJob) && <section className="ps-stems"><h3>STEMS</h3>{state.stemJob ? <div className="ps-stems-progress" role="status"><span className="ps-spinner"/><b>{state.stemJob.stage.toUpperCase()}{state.stemJob.progress !== undefined && <em className="ps-stems-pct"> {Math.floor(state.stemJob.progress * 100)}%</em>}</b>{state.stemJob.progress !== undefined && <div className="ps-stems-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.floor(state.stemJob.progress * 100)}><i style={{ width: `${state.stemJob.progress * 100}%` }}/></div>}<span>{state.stemJob.message}</span><small>Runs locally and may take several minutes; you can keep working.</small></div> : selected?.type === "audio" && (selectedTrack?.stem ? <p>This is the <b>{selectedTrack.stem.part.toUpperCase()}</b> stem of a separated song.</p> : <><p>Split this song into Vocals, Drums, Bass and Instruments on four synchronized tracks.</p><button className="primary" disabled={selected.ref.startsWith("production-")} title={selected.ref.startsWith("production-") ? "Recordings and stems cannot be separated" : undefined} onClick={() => action(() => studio.separateClipToStems(selected.id))}>✦ SEPARATE INTO TRACKS</button></>)}</section>}<PublishToKeys clipId={selected?.id ?? null} clipType={selected?.type ?? null} trackId={selectedTrack?.id ?? null} synth={selectedTrack?.instrument?.type === "synth"} /><h3>INSTRUMENT</h3>{selectedTrack?.instrument?.type === "synth" ? <div className="ps-device"><label>Oscillator <select value={selectedTrack.instrument.synth.oscillator} onChange={(e) => studio.updateTrack(selectedTrack.id, { instrument: { ...selectedTrack.instrument!, synth: { ...selectedTrack.instrument!.synth, oscillator: e.target.value as "sine" } } })}>{["sine","square","sawtooth","triangle"].map((x) => <option key={x}>{x}</option>)}</select></label>{(["attack","decay","sustain","release","cutoff","resonance","detune","glide","volume"] as const).map((key) => <label key={key}>{key.toUpperCase()} <input type="range" min={key === "cutoff" ? 100 : key === "detune" ? -100 : 0} max={key === "cutoff" ? 18000 : key === "detune" ? 100 : key === "resonance" ? 20 : 2} step={key === "cutoff" ? 10 : .01} value={selectedTrack.instrument!.synth[key]} onChange={(e) => studio.updateTrack(selectedTrack.id, { instrument: { ...selectedTrack.instrument!, synth: { ...selectedTrack.instrument!.synth, [key]: +e.target.value } } })} /></label>)}</div> : selectedTrack?.instrument?.type === "sampler" ? <p className="ps-coming">Sampler · {(selectedTrack.instrument.samplerMode ?? "slices") === "chromatic" ? `CHROMATIC — ${state.project.sampler.chromatic.sample?.name ?? "no sample"}, root ${midiName(state.project.sampler.chromatic.rootNote)}` : "SLICES — notes play the pads mapped to them"}. Edit pads and samples in the SAMPLER tab; changes apply to playback.</p> : selectedTrack?.instrument?.type === "drums" ? <p className="ps-coming">Built-in six-voice drum kit · right-click active steps to cycle velocity.</p> : <p className="ps-coming">Select an instrument clip to edit its device.</p>}</aside>
    <footer className="ps-mixer">{state.project.tracks.map((t) => <div className={`ps-strip ${trackClass(t)}`} key={t.id}><b title={t.name}><TrackIcon kind={trackKind(t)}/>{t.stem ? STEM_PART_LABEL[t.stem.part] : t.name}</b><div className="ps-meter" title={dbText(levels.tracks[t.id] ?? 0)}><i style={{ height: meterPct(levels.tracks[t.id] ?? 0) }} /></div><input className="ps-fader" type="range" min="0" max="1.5" step=".01" value={t.gain} onChange={(e) => studio.updateTrack(t.id, { gain: +e.target.value })} /><div><button className={t.muted ? "on" : ""} onClick={() => studio.updateTrack(t.id, { muted: !t.muted })}>M</button><button className={t.solo ? "on" : ""} onClick={() => studio.updateTrack(t.id, { solo: !t.solo })}>S</button></div></div>)}<div className="ps-strip master" title="Production Studio output (arrangement only)"><b>MASTER</b><div className="ps-meter"><i style={{ height: meterPct(meter) }} /></div><span>{dbText(meter)}</span></div></footer>
    {editor && selected?.type === "midi" && selectedTrack && <section className="ps-midi-editor">{selectedTrack.instrument?.type === "drums" && stepPattern(selected) ? <StepSequencer clip={selected} track={selectedTrack} /> : <PianoRoll clip={selected} track={selectedTrack} />}</section>}{menu && <ContextMenu x={menu.x} y={menu.y} items={menuItems(menu.clipId, menu.at)} onClose={closeMenu}/>}{exportMenu && <ContextMenu x={exportMenu.x} y={exportMenu.y} items={exportItems()} onClose={closeExport}/>}<div className="ps-status">{state.message} · {state.project.tracks.length} tracks · {state.project.tracks.reduce((n, t) => n + t.clips.length, 0)} clips · Computer keys A–K play armed instruments</div>
  </main>;
}
