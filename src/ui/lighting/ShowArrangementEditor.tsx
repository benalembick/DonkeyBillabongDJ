/**
 * Lighting Show Studio — software arrangement and automation editors (Phase L5A §8–9).
 *
 * Everything edits the SAME show data as the Launchpad profiles, through the existing ShowStudio editing API
 * (moveClips, resizeClip, splitClipAt, duplicateClips, deleteClips, copy / paste, addTrack, moveTrack, removeTrack,
 * setLoopRegion, addLane, removeLane, setKeyframe, moveKeyframe, deleteKeyframe, copy / paste keyframes…). There is
 * no second model: undo / redo is the studio's shared 100-step history, and one drag gesture = one undo step (the
 * change is committed on release; the drag itself only draws a ghost).
 *
 * Interaction follows Production Studio's arrangement conventions (drag to move, edge handles to trim, snap,
 * Delete / Ctrl+C / Ctrl+V / Ctrl+D / Ctrl+Z / Ctrl+Y / S = split at the playhead), but Production's components are
 * typed to audio / MIDI clips, so they are not reused directly.
 *
 * Restrictions stay authoritative: keyframe values are 0..1 for continuous lanes, documented option NAMES for
 * discrete lanes (from the fixtures' definitions, never guessed), #rrggbb for colour lanes — and the output path
 * still applies blackout, the output / UV limits, movement envelopes and the flash guard to whatever a show asks.
 */
import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import type { ShowStudio, ClipRef } from "../../lighting/show/ShowStudio";
import { AUTO_PARAMS, CLIP_KINDS, INTERPOLATIONS, INTERP_LABELS, autoParamMeta, type AutoParam, type ClipKind, type Interp, type Keyframe, type LightingShow, type LightingTrack } from "../../lighting/show/types";
import { newClip } from "../../lighting/show/model";
import { keyframeGesture, keyframeHeight, keyframeValueAt, LANE_PX, loopGesture, moveGesture, ROW_PX, trimGesture } from "../../lighting/show/editorMath";
import { ALL_GROUP } from "../../lighting/performance/LightingPerformance";
import { useApp } from "../context";

const HEAD = 180;
const SNAPS: [number, string][] = [
  [0, "Off"],
  [0.25, "1/16"],
  [0.5, "1/8"],
  [1, "Beat"],
  [4, "Bar"],
];
const key = (r: ClipRef) => `${r.trackId}|${r.clipId}`;
const unkey = (k: string): ClipRef => {
  const [trackId, clipId] = k.split("|");
  return { trackId, clipId };
};

type Drag =
  | { kind: "move"; x0: number; y0: number; dx: number; dTrack: number }
  | { kind: "left" | "right"; ref: ClipRef; x0: number; dx: number }
  | { kind: "loop-start" | "loop-end" | "loop-new"; x0: number; at: number; from: number }
  | null;

export function ShowArrangementEditor({ s, show }: { s: ShowStudio; show: LightingShow }) {
  const { lightingPerformance: lx } = useApp();
  const [ppb, setPpb] = useState(12); // pixels per beat (zoom)
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [trackSel, setTrackSel] = useState<string | null>(show.tracks[0]?.id ?? null);
  const [drag, setDrag] = useState<Drag>(null);
  const [newKind, setNewKind] = useState<ClipKind>("colour");
  const root = useRef<HTMLDivElement>(null);
  const width = Math.max(4, show.duration) * ppb;
  const snap = (b: number) => s.snap(b);
  const refs = useMemo(() => [...sel].map(unkey).filter((r) => !!s.clipOf(show.id, r)), [sel, s, show]);
  const playhead = s.transport.showId === show.id ? s.transport.position : 0;
  const groupName = (id: string) => (id === ALL_GROUP ? "All fixtures" : lx.groups().find((g) => g.id === id)?.name ?? "missing group");

  // Drop selections of clips that no longer exist (undo, delete, other editors).
  useEffect(() => {
    setSel((cur) => {
      const next = new Set([...cur].filter((k) => !!s.clipOf(show.id, unkey(k))));
      return next.size === cur.size ? cur : next;
    });
  }, [s, show]);

  const beatAt = (clientX: number) => {
    const r = root.current?.querySelector(".lss-ed-lanes")?.getBoundingClientRect();
    return r ? Math.max(0, (clientX - r.left) / ppb) : 0;
  };

  const act = {
    split: () => refs.forEach((r) => s.splitClipAt(show.id, r, playhead)),
    duplicate: () => refs.length && s.duplicateClips(show.id, refs),
    remove: () => {
      if (!refs.length) return;
      s.deleteClips(show.id, refs);
      setSel(new Set());
    },
    copy: () => refs.length && s.copyClips(show.id, refs),
    paste: () => trackSel && s.pasteClips(show.id, trackSel, playhead),
    loop: () => {
      for (const r of refs) {
        const c = s.clipOf(show.id, r);
        if (c) s.setClip(show.id, r.trackId, r.clipId, { loop: c.loop === null ? Math.max(1, c.length / 2) : null });
      }
    },
    mute: () => {
      for (const r of refs) {
        const c = s.clipOf(show.id, r);
        if (c) s.setClip(show.id, r.trackId, r.clipId, { muted: !c.muted });
      }
    },
    add: () => {
      if (!trackSel) return;
      const at = snap(playhead);
      const len = Math.min(8, Math.max(1, show.duration - at));
      if (at >= show.duration) return s.say("The playhead is at the end of the show");
      s.addClip(show.id, trackSel, newClip(newKind, at, len));
    },
  };

  const onKey = (e: React.KeyboardEvent) => {
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === "Delete" || e.key === "Backspace") act.remove();
    else if (mod && e.key.toLowerCase() === "c") act.copy();
    else if (mod && e.key.toLowerCase() === "v") act.paste();
    else if (mod && e.key.toLowerCase() === "d") act.duplicate();
    else if (mod && e.key.toLowerCase() === "z") (e.shiftKey ? s.redo() : s.undo());
    else if (mod && e.key.toLowerCase() === "y") s.redo();
    else if (!mod && e.key.toLowerCase() === "s") act.split();
    else return;
    e.preventDefault();
  };

  const onClipDown = (e: RPointerEvent, r: ClipRef) => {
    e.stopPropagation();
    const k = key(r);
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      const next = new Set(sel);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      setSel(next);
      return;
    }
    if (!sel.has(k)) setSel(new Set([k]));
    setTrackSel(r.trackId);
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    setDrag({ kind: "move", x0: e.clientX, y0: e.clientY, dx: 0, dTrack: 0 });
  };
  const onEdgeDown = (e: RPointerEvent, r: ClipRef, side: "left" | "right") => {
    e.stopPropagation();
    setSel(new Set([key(r)]));
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    setDrag({ kind: side, ref: r, x0: e.clientX, dx: 0 });
  };
  const onMove = (e: RPointerEvent) => {
    if (!drag) return;
    if (drag.kind === "move") setDrag({ ...drag, dx: e.clientX - drag.x0, dTrack: moveGesture(0, e.clientY - drag.y0, ppb, snap).tracks });
    else if (drag.kind === "left" || drag.kind === "right") setDrag({ ...drag, dx: e.clientX - drag.x0 });
    else setDrag({ ...drag, at: beatAt(e.clientX) } as Drag);
  };
  const onUp = () => {
    const d = drag;
    setDrag(null);
    if (!d) return;
    if (d.kind === "move") {
      const g = { beats: snap(d.dx / ppb), tracks: d.dTrack };
      if ((Math.abs(g.beats) > 1e-9 || g.tracks) && refs.length) s.moveClips(show.id, refs, g.beats, g.tracks);
    } else if (d.kind === "left" || d.kind === "right") {
      const c = s.clipOf(show.id, d.ref);
      const g = c ? trimGesture(c, d.kind, d.dx, ppb) : null;
      if (g) s.resizeClip(show.id, d.ref, g);
    } else if (d.kind === "loop-new" || d.kind === "loop-start" || d.kind === "loop-end") {
      const g = loopGesture(d.kind, d.from, d.at, show.loop, snap);
      if (g) s.setLoopRegion(show.id, g);
    }
  };

  /** Ghost geometry while dragging (nothing is committed until release). */
  const ghost = (t: LightingTrack, c: LightingShow["tracks"][number]["clips"][number]) => {
    const k = `${t.id}|${c.id}`;
    let left = c.start * ppb;
    let w = c.length * ppb;
    if (drag?.kind === "move" && sel.has(k)) left += snap(drag.dx / ppb) * ppb;
    if ((drag?.kind === "left" || drag?.kind === "right") && drag.ref.clipId === c.id) {
      if (drag.kind === "left") {
        left += drag.dx;
        w -= drag.dx;
      } else w += drag.dx;
    }
    return { left, w: Math.max(4, w), lift: drag?.kind === "move" && sel.has(k) ? drag.dTrack * ROW_PX : 0 };
  };

  const bars = Math.ceil(show.duration / 4);
  const loopBox = drag && (drag.kind === "loop-new" || drag.kind === "loop-start" || drag.kind === "loop-end") ? (drag.kind === "loop-new" ? { a: Math.min(drag.from, drag.at), b: Math.max(drag.from, drag.at) } : drag.kind === "loop-start" ? { a: drag.at, b: show.loop.end } : { a: show.loop.start, b: drag.at }) : show.loop.enabled ? { a: show.loop.start, b: show.loop.end } : null;

  return (
    <div className="lss-ed" ref={root} tabIndex={0} onKeyDown={onKey} aria-label="Lighting arrangement editor">
      <div className="lx-row wrap lss-ed-tools">
        <button onClick={() => s.undo()} disabled={!s.canUndo()} title="Undo (Ctrl+Z) — shared with the Launchpad profiles">
          ↶ Undo
        </button>
        <button onClick={() => s.redo()} disabled={!s.canRedo()} title="Redo (Ctrl+Y)">
          ↷ Redo
        </button>
        <label>
          Snap{" "}
          <select value={s.snapBeats} onChange={(e) => (s.snapBeats = Number(e.target.value))} aria-label="Snap to grid">
            {SNAPS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label>
          Zoom <input type="range" min={3} max={64} value={ppb} onChange={(e) => setPpb(Number(e.target.value))} aria-label="Timeline zoom" />
        </label>
        <span className="lss-ed-sep" />
        <select value={newKind} onChange={(e) => setNewKind(e.target.value as ClipKind)} aria-label="New clip kind">
          {CLIP_KINDS.map((k) => (
            <option key={k} value={k}>
              {k}
            </option>
          ))}
        </select>
        <button onClick={act.add} disabled={!trackSel} title="Add a clip at the playhead on the selected track">
          + Clip
        </button>
        <button onClick={act.split} disabled={!refs.length} title="Split the selected clips at the playhead (S)">
          Split
        </button>
        <button onClick={act.duplicate} disabled={!refs.length} title="Duplicate after the selection (Ctrl+D)">
          Duplicate
        </button>
        <button onClick={act.copy} disabled={!refs.length} title="Copy (Ctrl+C)">
          Copy
        </button>
        <button onClick={act.paste} disabled={!s.canPaste() || !trackSel} title="Paste at the playhead on the selected track (Ctrl+V)">
          Paste
        </button>
        <button onClick={act.loop} disabled={!refs.length} title="Loop the clip content (every half clip) / stop looping">
          Loop
        </button>
        <button onClick={act.mute} disabled={!refs.length}>
          Mute clip
        </button>
        <button onClick={act.remove} disabled={!refs.length} title="Delete (Del) — undoable">
          Delete
        </button>
        <span className="lss-ed-sep" />
        <button onClick={() => s.setLoopRegion(show.id, { enabled: !show.loop.enabled })} className={show.loop.enabled ? "lit" : ""} title="Loop region on / off — drag on the ruler to draw it, drag its ends to move them">
          Loop region
        </button>
        <span className="hint">{refs.length ? `${refs.length} clip(s) selected` : "Click a clip; Shift-click adds; drag to move (also to another track), drag the edges to trim."}</span>
      </div>
      <div className="lss-ed-scroll" onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => setDrag(null)}>
        <div className="lss-ed-grid" style={{ width: HEAD + width }}>
          <div className="lss-ed-row lss-ed-rulerrow">
            <div className="lss-ed-head">
              Bars · loop
            </div>
            <div
              className="lss-ed-lanes lss-ed-ruler"
              style={{ width }}
              onPointerDown={(e) => {
                const at = beatAt(e.clientX);
                if (e.altKey || e.shiftKey) {
                  (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
                  setDrag({ kind: "loop-new", x0: e.clientX, at, from: at });
                } else s.seek(snap(at));
              }}
              title="Click to move the playhead · Shift-drag to draw the loop region"
            >
              {Array.from({ length: bars }, (_, b) => (
                <span key={b} className="lss-ed-bar" style={{ left: b * 4 * ppb }}>
                  {b + 1}
                </span>
              ))}
              {show.markers.map((m) => (
                <span key={m.id} className="lss-ed-marker" style={{ left: m.t * ppb }} title={`${m.label} — click to rehearse this section in the preview`} onPointerDown={(e) => e.stopPropagation()} onClick={() => s.previewSection(show.id, m.id)}>
                  {m.label}
                </span>
              ))}
              {loopBox && (
                <span className="lss-ed-loop" style={{ left: loopBox.a * ppb, width: Math.max(2, (loopBox.b - loopBox.a) * ppb) }}>
                  <i className="lss-ed-loopedge l" onPointerDown={(e) => { e.stopPropagation(); (e.target as HTMLElement).setPointerCapture?.(e.pointerId); setDrag({ kind: "loop-start", x0: e.clientX, at: show.loop.start, from: show.loop.start }); }} />
                  <i className="lss-ed-loopedge r" onPointerDown={(e) => { e.stopPropagation(); (e.target as HTMLElement).setPointerCapture?.(e.pointerId); setDrag({ kind: "loop-end", x0: e.clientX, at: show.loop.end, from: show.loop.end }); }} />
                </span>
              )}
              <span className="lss-ed-playhead" style={{ left: playhead * ppb }} />
            </div>
          </div>
          {show.tracks.map((t, i) => (
            <div key={t.id} className={`lss-ed-row${t.mute ? " muted" : ""}${trackSel === t.id ? " picked" : ""}`}>
              <div className="lss-ed-head" style={{ borderColor: t.colour }} onClick={() => setTrackSel(t.id)}>
                <input value={t.name} aria-label="Track name" onChange={(e) => s.setTrack(show.id, t.id, { name: e.target.value })} />
                <span className="hint">{[...t.target.groups.map(groupName), ...t.target.fixtures.map((f) => lx.fixture(f)?.name ?? "missing fixture")].join(", ") || (t.role ? `role: ${t.role}` : "no fixtures")}</span>
                <span className="lss-track-btns">
                  <button className={`tiny${t.mute ? " lit" : ""}`} onClick={() => s.setTrack(show.id, t.id, { mute: !t.mute })} title="Mute">
                    M
                  </button>
                  <button className={`tiny${t.solo ? " lit" : ""}`} onClick={() => s.setTrack(show.id, t.id, { solo: !t.solo })} title="Solo">
                    S
                  </button>
                  <button className={`tiny${t.armed ? " lit rec" : ""}`} title="Record-arm (overdub / automation recording)" onClick={() => s.toggleTrackArm(show.id, t.id)}>
                    ●
                  </button>
                  <button className="tiny" disabled={i === 0} onClick={() => s.moveTrack(show.id, t.id, i - 1)} title="Move track up">
                    ▲
                  </button>
                  <button className="tiny" disabled={i === show.tracks.length - 1} onClick={() => s.moveTrack(show.id, t.id, i + 1)} title="Move track down">
                    ▼
                  </button>
                  <button className="tiny" onClick={() => s.removeTrack(show.id, t.id)} title="Delete track (undoable)">
                    ✕
                  </button>
                </span>
              </div>
              <div
                className="lss-ed-lanes"
                style={{ width }}
                onPointerDown={() => {
                  setTrackSel(t.id);
                  setSel(new Set());
                }}
              >
                {t.clips.map((c) => {
                  const g = ghost(t, c);
                  const k = `${t.id}|${c.id}`;
                  const ref = { trackId: t.id, clipId: c.id };
                  return (
                    <div key={c.id} className={`lss-ed-clip${sel.has(k) ? " sel" : ""}${c.muted ? " muted" : ""}${c.loop !== null ? " looped" : ""}`} style={{ left: g.left, width: g.w, top: g.lift, background: c.colour }} onPointerDown={(e) => onClipDown(e, ref)} onDoubleClick={() => s.previewClip(show.id, ref)} title={`${c.name} · ${c.data.kind} · beat ${c.start}–${c.start + c.length}${c.loop !== null ? ` · loops every ${c.loop}` : ""} — double-click to preview`}>
                      <i className="lss-ed-edge l" onPointerDown={(e) => onEdgeDown(e, ref, "left")} />
                      <span>{c.name}</span>
                      <i className="lss-ed-edge r" onPointerDown={(e) => onEdgeDown(e, ref, "right")} />
                    </div>
                  );
                })}
                <span className="lss-ed-playhead" style={{ left: playhead * ppb }} />
              </div>
            </div>
          ))}
        </div>
      </div>
      <div className="lx-row wrap">
        <button onClick={() => s.addTrack(show.id, { target: { groups: [ALL_GROUP], fixtures: [] } })}>+ Track</button>
        <button onClick={() => s.addMarker(show.id, playhead, "Marker")}>+ Marker at playhead</button>
        <label>
          Show length (bars){" "}
          <input type="number" min={1} max={1024} value={Math.round(show.duration / 4)} onChange={(e) => s.setShowProps(show.id, { duration: Math.max(4, Number(e.target.value) * 4) })} style={{ width: 70 }} />
        </label>
      </div>
      {trackSel && show.tracks.some((t) => t.id === trackSel) && <ShowAutomationEditor s={s} show={show} trackId={trackSel} clip={refs.length === 1 && refs[0].trackId === trackSel ? refs[0] : null} ppb={ppb} />}
    </div>
  );
}

// ───────────── automation / keyframes ─────────────

const LANE_H = LANE_PX;

export function ShowAutomationEditor({ s, show, trackId, clip, ppb }: { s: ShowStudio; show: LightingShow; trackId: string; clip: ClipRef | null; ppb: number }) {
  const track = show.tracks.find((t) => t.id === trackId)!;
  const c = clip ? s.clipOf(show.id, clip) : null;
  const clipId = c ? c.id : null;
  const lanes = c ? c.lanes : track.lanes;
  const span = c ? c.length : show.duration;
  const origin = c ? c.start : 0;
  const [laneId, setLaneId] = useState<string | null>(lanes[0]?.id ?? null);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [drag, setDrag] = useState<{ t0: number; v0: number; x0: number; y0: number; dx: number; dy: number } | null>(null);
  const [addParam, setAddParam] = useState<AutoParam | "">("");
  const lane = lanes.find((l) => l.id === laneId) ?? lanes[0] ?? null;
  const meta = lane ? autoParamMeta(lane.param) : undefined;
  const params = s.availableParams(track.target);
  const options = lane && meta?.kind === "option" ? s.optionsFor(track.target, lane.param) : [];
  const width = Math.max(4, span) * ppb;
  const svg = useRef<SVGSVGElement>(null);
  useEffect(() => setPicked(new Set()), [laneId, clipId]);

  const toBeat = (clientX: number) => {
    const r = svg.current!.getBoundingClientRect();
    return Math.max(0, Math.min(span, (clientX - r.left) / ppb));
  };
  const toVal = (clientY: number) => {
    const r = svg.current!.getBoundingClientRect();
    return Math.max(0, Math.min(1, 1 - (clientY - r.top) / LANE_H));
  };
  const numeric = (k: Keyframe) => keyframeHeight(k.v, meta?.kind, options);
  const pickedKeys = lane ? lane.keyframes.filter((k) => picked.has(k.t)) : [];
  const one = pickedKeys.length === 1 ? pickedKeys[0] : null;

  const add = (e: React.MouseEvent) => {
    if (!lane || drag) return;
    const v = keyframeValueAt(toVal(e.clientY), meta?.kind, options);
    if (v === null) return s.say("No documented options for this parameter on the track's fixtures");
    const t = s.snap(toBeat(e.clientX));
    s.setKeyframe(show.id, trackId, lane.id, { t, v }, clipId);
    setPicked(new Set([t]));
  };
  const onUp = () => {
    const d = drag;
    setDrag(null);
    if (!d || !lane) return;
    const g = keyframeGesture(d.t0, d.v0, d.dx, d.dy, ppb, span, (b) => s.snap(b), meta?.kind === "continuous");
    if (!g) return;
    const t = g.t;
    const interp = lane.keyframes.find((x) => Math.abs(x.t - d.t0) < 1e-9)?.interp;
    if (Math.abs(t - d.t0) > 1e-9) s.moveKeyframe(show.id, trackId, lane.id, d.t0, t, clipId);
    if (g.v !== null) s.setKeyframe(show.id, trackId, lane.id, { t, v: g.v, interp }, clipId);
    setPicked(new Set([t]));
  };

  const path = lane
    ? lane.keyframes
        .map((k, i) => {
          const x = k.t * ppb;
          const y = (1 - numeric(k)) * LANE_H;
          return `${i ? "L" : "M"}${x},${y}`;
        })
        .join(" ")
    : "";

  return (
    <div className="lss-auto">
      <div className="lx-row wrap">
        <b>AUTOMATION — {c ? `clip “${c.name}” (times from the clip start)` : `track “${track.name}”`}</b>
        <select value={lane?.id ?? ""} onChange={(e) => setLaneId(e.target.value)} aria-label="Automation lane">
          {lanes.map((l) => (
            <option key={l.id} value={l.id}>
              {autoParamMeta(l.param)?.label ?? l.param}
            </option>
          ))}
        </select>
        <select value={addParam} onChange={(e) => setAddParam(e.target.value as AutoParam | "")} aria-label="Parameter for a new lane">
          <option value="">Add lane…</option>
          {params.map((p) => (
            <option key={p} value={p}>
              {AUTO_PARAMS.find((x) => x.id === p)?.label ?? p}
            </option>
          ))}
        </select>
        <button
          disabled={!addParam}
          onClick={() => {
            const l = addParam ? s.addLane(show.id, trackId, addParam, { clipId }) : null;
            if (l) setLaneId(l.id);
            setAddParam("");
          }}
        >
          + Lane
        </button>
        <button disabled={!lane} onClick={() => lane && s.removeLane(show.id, trackId, lane.id, clipId)} title="Remove this lane (undoable)">
          Remove lane
        </button>
        <span className="lss-ed-sep" />
        <button disabled={!pickedKeys.length} onClick={() => lane && pickedKeys.forEach((k) => s.deleteKeyframe(show.id, trackId, lane.id, k.t, clipId))}>
          Delete key
        </button>
        <button
          disabled={!pickedKeys.length}
          onClick={() => {
            if (!lane) return;
            const from = Math.min(...pickedKeys.map((k) => k.t));
            const to = Math.max(...pickedKeys.map((k) => k.t));
            s.copyKeyframes(show.id, trackId, lane.id, from, to, clipId);
            s.pasteKeyframes(show.id, trackId, lane.id, Math.min(span, to + Math.max(s.snapBeats || 1, 1)), clipId);
          }}
          title="Duplicate the selected keyframes right after them"
        >
          Duplicate
        </button>
        <button disabled={!pickedKeys.length} onClick={() => lane && s.copyKeyframes(show.id, trackId, lane.id, Math.min(...pickedKeys.map((k) => k.t)), Math.max(...pickedKeys.map((k) => k.t)), clipId)}>
          Copy
        </button>
        <button disabled={!lane} onClick={() => lane && s.pasteKeyframes(show.id, trackId, lane.id, Math.max(0, Math.min(span, (s.transport.showId === show.id ? s.transport.position : 0) - origin)), clipId)} title="Paste at the playhead">
          Paste
        </button>
        {lane && !lanes.length ? null : <span className="hint">Click the lane to add a keyframe · drag to move (time, and value for continuous lanes) · Shift-click selects several.</span>}
      </div>
      {!lane ? (
        <p className="hint">No automation lane yet. Choose a parameter (only what this track's fixtures document) and press + Lane.</p>
      ) : (
        <>
          <div className="lss-auto-scroll">
            <svg
              ref={svg}
              className="lss-auto-svg"
              width={width}
              height={LANE_H}
              onClick={add}
              onPointerMove={(e) => drag && setDrag({ ...drag, dx: e.clientX - drag.x0, dy: e.clientY - drag.y0 })}
              onPointerUp={onUp}
              role="img"
              aria-label={`${meta?.label ?? lane.param} keyframes`}
            >
              {Array.from({ length: Math.ceil(span / 4) }, (_, b) => (
                <line key={b} x1={b * 4 * ppb} x2={b * 4 * ppb} y1={0} y2={LANE_H} className="lss-auto-bar" />
              ))}
              {meta?.kind === "continuous" && <path d={path} className="lss-auto-path" />}
              {lane.keyframes.map((k) => {
                const isPicked = picked.has(k.t);
                const dx = drag && isPicked && one ? drag.dx : 0;
                const dy = drag && isPicked && one && meta?.kind === "continuous" ? drag.dy : 0;
                const x = k.t * ppb + dx;
                const y = (1 - numeric(k)) * LANE_H + dy;
                return (
                  <g key={k.t}>
                    <circle
                      cx={x}
                      cy={Math.max(4, Math.min(LANE_H - 4, y))}
                      r={6}
                      className={`lss-auto-key${isPicked ? " sel" : ""}`}
                      style={meta?.kind === "colour" ? { fill: String(k.v) } : undefined}
                      onClick={(e) => e.stopPropagation()}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        if (e.shiftKey) {
                          const n = new Set(picked);
                          if (n.has(k.t)) n.delete(k.t);
                          else n.add(k.t);
                          setPicked(n);
                          return;
                        }
                        setPicked(new Set([k.t]));
                        (e.target as Element).setPointerCapture?.(e.pointerId);
                        setDrag({ t0: k.t, v0: numeric(k), x0: e.clientX, y0: e.clientY, dx: 0, dy: 0 });
                      }}
                    />
                    {meta?.kind === "option" && (
                      <text x={x + 8} y={Math.max(12, y)} className="lss-auto-label">
                        {String(k.v)}
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>
          </div>
          {one && (
            <div className="lx-row wrap lss-auto-edit">
              <label>
                Beat{" "}
                <input type="number" step={0.25} min={0} max={span} value={one.t} onChange={(e) => {
                  const t = Math.max(0, Math.min(span, Number(e.target.value)));
                  s.moveKeyframe(show.id, trackId, lane.id, one.t, t, clipId);
                  setPicked(new Set([t]));
                }} style={{ width: 80 }} />
              </label>
              <label>
                Value{" "}
                {meta?.kind === "colour" ? (
                  <input type="color" value={String(one.v)} onChange={(e) => s.setKeyframe(show.id, trackId, lane.id, { t: one.t, v: e.target.value, interp: one.interp }, clipId)} />
                ) : meta?.kind === "option" ? (
                  <select value={String(one.v)} onChange={(e) => s.setKeyframe(show.id, trackId, lane.id, { t: one.t, v: e.target.value, interp: "hold" }, clipId)}>
                    {options.map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input type="number" step={0.01} min={0} max={1} value={Number(one.v)} onChange={(e) => s.setKeyframe(show.id, trackId, lane.id, { t: one.t, v: Math.max(0, Math.min(1, Number(e.target.value))), interp: one.interp }, clipId)} style={{ width: 70 }} />
                )}
              </label>
              <label>
                Interpolation{" "}
                <select value={one.interp} disabled={meta?.kind === "option"} onChange={(e) => s.setKeyframeInterp(show.id, trackId, lane.id, one.t, e.target.value as Interp, clipId)} title={meta?.kind === "option" ? "Discrete parameters always hold (step) — they are never interpolated" : ""}>
                  {INTERPOLATIONS.map((i) => (
                    <option key={i} value={i}>
                      {INTERP_LABELS[i]}
                    </option>
                  ))}
                </select>
              </label>
              {meta?.kind === "option" && <span className="hint">Discrete: documented option names only, switched (held), never interpolated.</span>}
            </div>
          )}
        </>
      )}
    </div>
  );
}
