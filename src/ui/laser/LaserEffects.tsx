/**
 * Laser Studio → Effects (LS2): effect library browser, virtual preview with transport and music, inspector, layers and a keyframe/curve editor.
 * Presentation only — every edit goes through EffectLibrary (undoable, versioned). Virtual only: nothing here can reach a fixture.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "../context";
import { PathsSvg } from "./LaserPatterns";
import { usePrompt } from "../library/PromptDialog";
import { EffectThumb, ExportBox, Num, RehearsalBar, showLasersOnStage, setThumbMode, standInResolver, thumbScheduler, useRehearsal, useStudioChange } from "./LaserShared";
import { COMPAT_LABELS, type EffectCompat } from "../../laser/effects/compat";
import { EMPTY_EFFECT_QUERY, type EffectQuery, type EffectSort } from "../../laser/effects/EffectLibrary";
import { durationSeconds, evaluateEffect, sampleLayer, type EvalInput, type EvalState } from "../../laser/effects/evaluator";
import { DURATION_PRESETS, GENERATOR_KINDS, INTERPS, PARAMS, PARAM_IDS, TIMING_LABELS, coerceValue, isDiscrete, migrateLayer, type Combine, type EffectDoc, type Generator, type GeneratorKind, type Key, type Layer, type ParamId, type TimingMode } from "../../laser/effects/model";
import { drawState } from "../../laser/effects/render";
import { StagePreviewDriver } from "../../laser/stagePreview";
import { VIRTUAL_DEFS } from "../../laser/patterns";
import type { LaserStudio } from "../../laser/LaserStudio";
import type { ThumbMode } from "../../laser/thumbnails";

export const LAYER_COLOURS = ["#ff7a59", "#59d2ff", "#9cff59", "#ff59d8", "#ffd259", "#a259ff", "#59ffb5", "#ff5969"];
const uid = (p: string) => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const secondsPerUnit = (e: Pick<EffectDoc, "timing" | "previewBpm">) => (e.timing.mode === "time" ? 1 : e.timing.mode === "beats" ? 60 / e.previewBpm : e.timing.mode === "bars" ? 240 / e.previewBpm : 1920 / e.previewBpm);

/** Evaluated state for the preview position: its own clock, or the rehearsal clock when following music. */
function usePreviewState(effect: EffectDoc | null, playing: boolean, speed: number, follow: boolean) {
  const { r, state: rs } = useRehearsal();
  const [seconds, setSeconds] = useState(0);
  const [, setFrame] = useState(0);
  const last = useRef(0);
  const following = follow && rs.status === "ready";
  useEffect(() => {
    let id = 0;
    last.current = performance.now();
    const loop = (t: number) => {
      const dt = Math.min(0.1, (t - last.current) / 1000); last.current = t;
      if (playing && !following) setSeconds((s) => s + dt * speed);
      setFrame((f) => (f + 1) % 1e9); // re-render each frame so music-following stays live
      id = requestAnimationFrame(loop);
    };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  }, [playing, speed, following]);
  if (!effect) return { state: null as EvalState | null, seconds, setSeconds };
  let input: EvalInput = { seconds, bpm: effect.previewBpm };
  if (following) { const t = r.timing(); input = { seconds: Math.max(0, t.seconds), beat: Math.max(0, t.beat), bpm: t.bpm }; }
  return { state: evaluateEffect(effect, input), seconds, setSeconds };
}

/** Built-in shapes an effect uses (base pattern and pattern layers). */
function virtualsUsed(e: EffectDoc): string[] {
  const found = new Set<string>();
  for (const m of JSON.stringify({ b: e.basePattern, l: e.layers.filter((l) => l.param === "pattern" && l.enabled) }).matchAll(/virtual\/[a-z0-9-]+/g)) found.add(m[0]);
  return [...found];
}

/** Which of the operator's own laser patterns draws each built-in shape on the real laser. */
function PatternMap({ studio, used }: { studio: LaserStudio; used: string[] }) {
  const pid = studio.selectedProfileId();
  const slots = studio.views(pid).filter((v) => v.entry.source === "fixture");
  const taught = slots.filter((v) => v.meta.shapes.length > 0 || v.meta.name);
  return (
    <details className="ls-map" open={used.some((u) => !studio.standInSlot(pid, u))}>
      <summary><b>Your laser’s patterns for the built-in shapes</b></summary>
      <p className="ls-note">Effects are written with built-in shapes (circle, star…). Your laser can only draw its own 25 patterns, so choose which of <b>your taught patterns</b> is used for each shape. A shape with no choice stays dark on the real laser. Teach patterns on the Patterns tab.</p>
      {taught.length === 0 && <p className="ls-warn">You haven’t taught any patterns yet — do that on the Patterns tab first.</p>}
      <div className="ls-map-grid">
        {VIRTUAL_DEFS.map((d) => {
          const id = `virtual/${d.id}`, cur = studio.standInSlot(pid, id);
          return (
            <label key={d.id} className={used.includes(id) ? "used" : ""}>{d.name}{used.includes(id) ? " •" : ""}
              <select value={cur?.entry.id ?? ""} onChange={(e) => studio.setStandIn(pid, id, e.target.value || null)}>
                <option value="">— none (dark) —</option>
                {slots.map((s) => <option key={s.entry.id} value={s.entry.id}>{s.displayName}{s.meta.shapes.length ? "" : " (not taught)"}</option>)}
              </select>
            </label>
          );
        })}
      </div>
      <small className="ls-note">• = used by the selected effect.</small>
    </details>
  );
}

export function LaserEffects() {
  const { laserEffects: lib, laserStudio: studio, virtualStage } = useApp();
  const subscribe = useCallback((cb: () => void) => lib.on("change", cb), [lib]);
  useStudioChange(subscribe);
  const resolve = useMemo(() => standInResolver(studio), [studio]);
  const [q, setQ] = useState<EffectQuery>(EMPTY_EFFECT_QUERY);
  const [sort, setSort] = useState<EffectSort>("category");
  const [layout, setLayout] = useState<"grid" | "list">("grid");
  const [sel, setSel] = useState<string | null>(null);
  const [panels, setPanels] = useState({ left: true, right: true, bottom: true });
  const [thumbs, setThumbs] = useState<ThumbMode>(thumbScheduler().getMode());
  const [msg, setMsg] = useState("");
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [follow, setFollow] = useState(false);
  const [layerId, setLayerId] = useState<string | null>(null);
  const [stageOn, setStageOn] = useState(false);
  const [ask, askDialog] = usePrompt();
  const [exported, setExported] = useState<string | null>(null);
  const views = lib.views(q, sort);
  const effect = sel ? lib.get(sel) : null;
  const preset = !!sel && lib.isPreset(sel);
  const { state, setSeconds } = usePreviewState(effect, playing, speed, follow);
  const compat = effect ? lib.compat(effect) : null;
  const driver = useRef<StagePreviewDriver | null>(null);
  const stateRef = useRef<EvalState | null>(null); stateRef.current = state;
  useEffect(() => { driver.current = new StagePreviewDriver(virtualStage, 66, (st) => drawState(st, resolve)); return () => { driver.current?.stop(); }; }, [virtualStage]);
  useEffect(() => { thumbScheduler().setActive(true); return () => thumbScheduler().setActive(false); }, []);
  useEffect(() => { if (stageOn && !effect) { driver.current?.stop(); setStageOn(false); } }, [stageOn, effect]);
  const [liveOn, setLiveOn] = useState(false);
  useEffect(() => () => { studio.liveDriver().stop(); }, [studio]);
  useEffect(() => { if (liveOn && !effect) { studio.liveDriver().stop(); setLiveOn(false); } }, [liveOn, effect, studio]);
  const toggleLive = () => {
    const d = studio.liveDriver();
    if (liveOn) { d.stop(); setLiveOn(false); setMsg("Physical lasers set dark."); return; }
    if (d.fixtures().length === 0) { setMsg("No PES laser is patched. Patch one in Lighting → Fixtures & Patch."); return; }
    d.start(() => stateRef.current); setLiveOn(true);
    const pid = studio.selectedProfileId();
    const missing = effect ? virtualsUsed(effect).filter((u) => !studio.standInSlot(pid, u)) : [];
    if (missing.length) { setMsg(`This effect uses ${missing.map((m) => m.replace("virtual/", "")).join(", ")}, which has no laser pattern chosen — the laser stays dark. Choose one under “Your laser’s patterns for the built-in shapes”.`); return; }
    setMsg(d.armed ? "Sending to the physical lasers (DMX)." : "Live is on, but lighting output is NOT armed — arm it in Lighting to transmit.");
  };
  const toggleStage = () => {
    const d = driver.current; if (!d) return;
    if (stageOn) { d.stop(); setStageOn(false); setMsg("Stage preview cleared."); return; }
    if (d.lasers().length === 0) { setMsg("The Virtual Stage has no laser fixture. Add one on the Virtual Stage tab."); return; }
    d.start(() => stateRef.current); setStageOn(true); setMsg("Virtual beam on the stage — virtual only.");
  };
  const edit = (f: (e: EffectDoc) => void) => { if (!sel) return; const err = lib.update(sel, f); if (err) setMsg(err); };
  const paths = state ? drawState(state, resolve) : [];
  const layerSel = effect?.layers.find((l) => l.id === layerId) ?? effect?.layers[0] ?? null;
  const dur = effect ? durationSeconds(effect, effect.previewBpm) : 0;

  return (
    <div className="ls-fx">
      <div className="ls-toolbar ls-fx-top">
        <button onClick={() => { const e = lib.create(); setSel(e.id); setMsg("New effect created."); }}>New effect</button>
        <button disabled={!sel} onClick={() => { const c = sel ? lib.duplicate(sel) : null; if (c) { setSel(c.id); setMsg(preset ? "Copied the preset into your library — edit the copy." : "Duplicated."); } }}>{preset ? "Edit a copy" : "Duplicate"}</button>
        <button disabled={!sel || preset} onClick={() => void ask("Save as…", effect?.name ?? "").then((n) => { if (n && sel) { const c = lib.duplicate(sel, n); if (c) setSel(c.id); } })}>Save as…</button>
        <button disabled={!lib.canUndo()} onClick={() => lib.undo()}>Undo</button>
        <button disabled={!lib.canRedo()} onClick={() => lib.redo()}>Redo</button>
        <button onClick={() => void ask("Paste an effects bundle (JSON) to import").then((t) => { if (t) { const r = lib.importEffects(t); setMsg(r.ok ? `Imported ${r.imported} effect(s), skipped ${r.skipped}.` : `Import failed: ${r.error}`); } })}>Import…</button>
        <button onClick={() => { const own = !!sel && !preset; const t = lib.exportEffects(own && sel ? [sel] : undefined); setExported(t); setMsg(`Exported ${own ? "this effect" : "all your effects"} (${t.length} characters) — copy it from the box below.`); }}>Export</button>
        <span className="ls-spacer" />
        {compat && <span className={`ls-chip ls-compat-${compat.level}`} title={compat.messages.join("; ") || "No problems found"}>{COMPAT_LABELS[compat.level]}{compat.requiresReview ? " · review" : ""}</span>}
        <label title="How animated thumbnails behave (resource-efficient by default)">Thumbnails <select value={thumbs} onChange={(e) => { const m = e.target.value as ThumbMode; setThumbs(m); setThumbMode(m); }}><option value="static">Static</option><option value="hover">Animate on hover</option><option value="visible">Animate visible</option></select></label>
        <button onClick={() => setPanels({ ...panels, left: !panels.left })}>{panels.left ? "Hide" : "Show"} browser</button>
        <button onClick={() => setPanels({ ...panels, right: !panels.right })}>{panels.right ? "Hide" : "Show"} inspector</button>
        <button onClick={() => setPanels({ ...panels, bottom: !panels.bottom })}>{panels.bottom ? "Hide" : "Show"} animation</button>
      </div>
      {askDialog}
      {msg && <p className="ls-note" role="status">{msg}</p>}
      {exported !== null && <ExportBox title="Effects export" text={exported} onClose={() => setExported(null)} />}
      <div className="ls-fx-body">
        {panels.left && (
          <aside className="ls-fx-left" aria-label="Effect browser">
            <PatternMap studio={studio} used={effect ? virtualsUsed(effect) : []} />
            <input type="search" placeholder="Search effects" value={q.text} aria-label="Search effects" onChange={(e) => setQ({ ...q, text: e.target.value })} />
            <div className="ls-row">
              <select value={q.category} aria-label="Category" onChange={(e) => setQ({ ...q, category: e.target.value })}><option value="">All categories</option>{lib.categories().map((c) => <option key={c}>{c}</option>)}</select>
              <select value={q.source} aria-label="Source" onChange={(e) => setQ({ ...q, source: e.target.value as EffectQuery["source"] })}><option value="all">All</option><option value="preset">Presets</option><option value="user">Mine</option></select>
              <select value={q.compat} aria-label="Compatibility" onChange={(e) => setQ({ ...q, compat: e.target.value as EffectQuery["compat"] })}><option value="all">Any compatibility</option><option value="virtual-only">Virtual only</option><option value="provisional">Provisional</option><option value="verified">Verified</option><option value="review">Needs review</option></select>
              <select value={sort} aria-label="Sort" onChange={(e) => setSort(e.target.value as EffectSort)}><option value="category">Category</option><option value="name">Name</option><option value="recent">Recently used</option><option value="used">Last used</option><option value="updated">Updated</option></select>
              <label><input type="checkbox" checked={q.favouritesOnly} onChange={(e) => setQ({ ...q, favouritesOnly: e.target.checked })} /> ★ only</label>
              <button className={layout === "grid" ? "active" : ""} onClick={() => setLayout("grid")}>Grid</button><button className={layout === "list" ? "active" : ""} onClick={() => setLayout("list")}>List</button>
            </div>
            <div className={`ls-fx-list ls-${layout}`} role="list">
              {views.map((v) => (
                <div key={v.doc.id} role="listitem" tabIndex={0} className={`ls-card${sel === v.doc.id ? " active" : ""}`} onClick={() => { setSel(v.doc.id); setLayerId(null); lib.markUsed(v.doc.id); }} onKeyDown={(e) => { if (e.key === "Enter") setSel(v.doc.id); }}>
                  <EffectThumb effect={v.doc} size={layout === "grid" ? 64 : 40} resolve={resolve} />
                  <div><b>{v.doc.name}</b><small>{v.doc.category || "Uncategorised"} · {v.preset ? "preset" : "mine"}</small>
                    <small className={`ls-compat-${v.compat.level}`}>{COMPAT_LABELS[v.compat.level]}{v.compat.missingPattern ? " · missing pattern" : ""}{v.compat.staleProfile ? " · stale profile" : ""}{v.compat.unsupported.length ? " · unsupported" : ""}</small></div>
                  {!v.preset && <button className="ls-fav" aria-label={v.doc.favourite ? "Remove favourite" : "Add favourite"} onClick={(e) => { e.stopPropagation(); lib.setFavourite(v.doc.id, !v.doc.favourite); }}>{v.doc.favourite ? "★" : "☆"}</button>}
                </div>
              ))}
              {views.length === 0 && <p className="hint">No effects match.</p>}
            </div>
          </aside>
        )}
        <section className="ls-fx-centre" aria-label="Preview">
          <RehearsalBar compact />
          <p className="ls-banner" role="note">ON-SCREEN PREVIEW — shapes you have mapped show your traced pattern; the rest are generic graphics. Press “Send to physical lasers” to output this effect to the real lasers.{effect?.basePattern && !effect.basePattern.startsWith("virtual/") && paths.length === 0 ? " This fixture pattern's geometry is unknown, so no shape is drawn." : ""}</p>
          {effect ? (
            <>
              <PathsSvg paths={paths} colour={typeof state?.params.colour === "string" ? state.params.colour : "#40ff70"} size={260} />
              <div className="ls-row">
                <button onClick={() => setPlaying(!playing)}>{playing ? "Pause preview" : "Play preview"}</button>
                <button onClick={() => setSeconds(0)}>Restart</button>
                <label>Speed <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>{[0.25, 0.5, 1, 2].map((s) => <option key={s} value={s}>{s}×</option>)}</select></label>
                <label><input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} /> Follow rehearsal music</label>
                <button onClick={toggleStage} aria-pressed={stageOn}>{stageOn ? "Clear stage preview" : "Preview on Virtual Stage"}</button>
                <button title="Open the floating 3D stage: patched lasers are drawn from their real DMX output (scan envelope, beams, shape where known)" onClick={() => setMsg(showLasersOnStage(virtualStage, studio))}>Open stage window</button>
        <button onClick={toggleLive} aria-pressed={liveOn}>{liveOn ? "Stop physical lasers" : "Send to physical lasers"}</button>
              </div>
              <small className="ls-note">Effect length ≈ {dur.toFixed(2)} s at {effect.previewBpm} BPM · position {state ? state.local.toFixed(2) : "0"} {effect.timing.mode} · {state?.activeLayers.length ?? 0} active layer(s){state && state.warnings.length ? ` · ${state.warnings[0]}` : ""}</small>
            </>
          ) : <p className="hint">Choose an effect, or create a new one. Built-in presets are read-only; use “Edit a copy”.</p>}
        </section>
        {panels.right && (
          <aside className="ls-fx-right" aria-label="Effect inspector">
            {effect && compat ? <Inspector effect={effect} preset={preset} edit={edit} compat={compat} layerSel={layerSel} setLayerId={setLayerId} onDelete={() => { if (sel && confirm(`Delete “${effect.name}”?`)) { lib.remove(sel); setSel(null); } }} /> : <p className="hint">Select an effect to inspect it.</p>}
          </aside>
        )}
      </div>
      {panels.bottom && effect && (
        <div className="ls-fx-bottom">
          <AnimationEditor effect={effect} readOnly={preset} edit={edit} layerId={layerSel?.id ?? null} setLayerId={setLayerId} playhead={state?.local ?? 0} onScrub={(u) => { setPlaying(false); setFollow(false); setSeconds(u * secondsPerUnit(effect)); }} />
        </div>
      )}
    </div>
  );
}

// ───────────── inspector ─────────────
function Inspector({ effect, preset, edit, compat, layerSel, setLayerId, onDelete }: { effect: EffectDoc; preset: boolean; edit: (f: (e: EffectDoc) => void) => void; compat: EffectCompat; layerSel: Layer | null; setLayerId: (id: string) => void; onDelete: () => void }) {
  const { laserStudio: studio } = useApp();
  const [tags, setTags] = useState(effect.tags.join(", "));
  useEffect(() => setTags(effect.tags.join(", ")), [effect.id, effect.tags]);
  const ro = preset;
  const pid = studio.selectedProfileId();
  const slots = studio.views(pid).filter((v) => v.entry.source !== "virtual");
  return (
    <div>
      {ro && <p className="ls-banner">Built-in preset — read-only. Use <b>Edit a copy</b>.</p>}
      <label>Name<input value={effect.name} maxLength={80} disabled={ro} onChange={(e) => edit((d) => { d.name = e.target.value; })} /></label>
      <label>Description<textarea value={effect.description} disabled={ro} maxLength={1000} onChange={(e) => edit((d) => { d.description = e.target.value; })} /></label>
      <label>Category<input value={effect.category} maxLength={40} disabled={ro} onChange={(e) => edit((d) => { d.category = e.target.value; })} /></label>
      <label>Tags<input value={tags} disabled={ro} onChange={(e) => setTags(e.target.value)} onBlur={() => edit((d) => { d.tags = tags.split(",").map((t) => t.trim()).filter(Boolean); })} /></label>
      <label>Base pattern<select value={effect.basePattern ?? ""} disabled={ro} onChange={(e) => edit((d) => { d.basePattern = e.target.value || null; })}>
        <option value="">None (colour / blackout only)</option>
        <optgroup label="Virtual (illustrative)">{VIRTUAL_DEFS.map((v) => <option key={v.id} value={`virtual/${v.id}`}>{v.name}</option>)}</optgroup>
        <optgroup label="Your laser patterns (taught slots)">{slots.map((s) => <option key={s.entry.id} value={s.entry.id}>{s.displayName}</option>)}</optgroup>
      </select></label>
      <h4>Timing</h4>
      <div className="ls-row">
        <label>Mode<select value={effect.timing.mode} disabled={ro} onChange={(e) => edit((d) => { d.timing.mode = e.target.value as TimingMode; })}>{(Object.keys(TIMING_LABELS) as TimingMode[]).map((m) => <option key={m} value={m}>{TIMING_LABELS[m]}</option>)}</select></label>
        <Num label="Length" value={effect.timing.duration} min={0.01} max={4096} step={0.25} disabled={ro} onCommit={(v) => edit((d) => { d.timing.duration = v; })} />
        <label>Loop<select value={effect.timing.loop} disabled={ro} onChange={(e) => edit((d) => { d.timing.loop = e.target.value as typeof d.timing.loop; })}><option value="loop">Loop</option><option value="once">Once</option><option value="pingpong">Ping-pong</option></select></label>
      </div>
      <div className="ls-row">{DURATION_PRESETS.map((p) => <button key={p.label} disabled={ro || effect.timing.mode === "time"} title={effect.timing.mode === "time" ? "Preset lengths are musical — switch to beats, bars or phrases" : ""} onClick={() => edit((d) => { d.timing.duration = d.timing.mode === "beats" ? p.beats : d.timing.mode === "bars" ? p.beats / 4 : p.beats / 32; })}>{p.label}</button>)}</div>
      <Num label="Preview BPM" value={effect.previewBpm} min={40} max={240} step={1} disabled={ro} onCommit={(v) => edit((d) => { d.previewBpm = v; })} />
      <small className="ls-note">Musical timing assumes a constant tempo and 4/4. It uses the shared beat grid when music is followed, otherwise the preview BPM.</small>
      <h4>Static values</h4>
      <div className="ls-grid-2">
        {PARAM_IDS.filter((p) => p !== "pattern").map((p) => {
          const m = PARAMS[p]; const cur = effect.base[p] ?? m.def;
          return <label key={p} title={m.illustrative ? "Illustrative — not a fixture capability" : ""}>{m.label}{m.illustrative ? " ✦" : ""}
            {m.kind === "bool" ? <input type="checkbox" checked={cur === true} disabled={ro} onChange={(e) => edit((d) => { d.base[p] = e.target.checked; })} /> : p === "colour" ? <input type="color" value={String(cur)} disabled={ro} onChange={(e) => edit((d) => { d.base[p] = e.target.value; })} /> : <Num value={Number(cur)} min={m.min} max={m.max} step={0.05} disabled={ro} onCommit={(v) => edit((d) => { d.base[p] = v; })} />}
          </label>;
        })}
      </div>
      <h4>Compatibility — {COMPAT_LABELS[compat.level]}</h4>
      <ul className="ls-checks">{compat.params.map((p) => <li key={p.param} className={`ls-check-${p.state === "unsupported" ? "blocked" : p.state === "verified" ? "done" : "missing"}`}><b>{p.state === "verified" ? "✓" : p.state === "unsupported" ? "⛔" : "○"}</b> {p.label}: {p.state} <small>— {p.reason}</small></li>)}{compat.params.length === 0 && <li>Uses no adjustable parameters.</li>}</ul>
      {compat.messages.length > 0 && <p className="ls-warn">{compat.messages.join("; ")}</p>}
      <p className="ls-note">Compatibility describes capability knowledge only — not safety, authorisation or physical acceptance.</p>
      <LayerList effect={effect} ro={ro} edit={edit} layerSel={layerSel} setLayerId={setLayerId} />
      {!ro && <button onClick={onDelete}>Delete effect</button>}
      <small className="ls-note"> r{effect.revision} · {effect.source.kind}{effect.source.presetId ? ` (${effect.source.presetId})` : ""}</small>
    </div>
  );
}

function LayerList({ effect, ro, edit, layerSel, setLayerId }: { effect: EffectDoc; ro: boolean; edit: (f: (e: EffectDoc) => void) => void; layerSel: Layer | null; setLayerId: (id: string) => void }) {
  const [param, setParam] = useState<ParamId>("rotation");
  const move = (i: number, d: -1 | 1) => edit((e) => { const j = i + d; if (j < 0 || j >= e.layers.length) return; [e.layers[i], e.layers[j]] = [e.layers[j], e.layers[i]]; e.layers.forEach((l, k) => { l.order = k; }); });
  return (
    <div>
      <h4>Animation layers ({effect.layers.length})</h4>
      <ol className="ls-layers">
        {effect.layers.map((l, i) => (
          <li key={l.id} className={layerSel?.id === l.id ? "active" : ""}>
            <input type="checkbox" checked={l.enabled} disabled={ro} aria-label={`Enable ${l.name}`} onChange={(e) => edit((d) => { d.layers[i].enabled = e.target.checked; })} />
            <button className="ls-layer-name" onClick={() => setLayerId(l.id)} style={{ borderLeft: `4px solid ${LAYER_COLOURS[i % LAYER_COLOURS.length]}` }}>{l.name} <small>→ {PARAMS[l.param].label} · {l.generator.kind}</small></button>
            <button disabled={ro || i === 0} aria-label="Move up" onClick={() => move(i, -1)}>↑</button><button disabled={ro || i === effect.layers.length - 1} aria-label="Move down" onClick={() => move(i, 1)}>↓</button>
            <button disabled={ro} aria-label="Duplicate layer" onClick={() => edit((d) => { const c = structuredClone(d.layers[i]); c.id = uid("l"); c.name = `${c.name} copy`; d.layers.splice(i + 1, 0, c); d.layers.forEach((x, k) => { x.order = k; }); })}>⧉</button>
            <button disabled={ro} aria-label="Delete layer" onClick={() => edit((d) => { d.layers.splice(i, 1); })}>✕</button>
          </li>
        ))}
      </ol>
      {!ro && <div className="ls-row"><select value={param} aria-label="New layer parameter" onChange={(e) => setParam(e.target.value as ParamId)}>{PARAM_IDS.map((p) => <option key={p} value={p}>{PARAMS[p].label}</option>)}</select>
        <button onClick={() => edit((d) => {
          const m = PARAMS[param];
          const gen: Generator = isDiscrete(param) ? { kind: "steps", values: param === "colour" ? ["#ff3050", "#4070ff"] : param === "pattern" ? ["virtual/circle", "virtual/star"] : [false, true] } : { kind: "sine", min: m.min, max: m.max, cycles: 1, phase: 0 };
          const l = migrateLayer({ id: uid("l"), param, name: m.label, order: d.layers.length, generator: gen }, d.layers.length);
          if (l) d.layers.push(l);
        })}>Add layer</button></div>}
      {layerSel && <LayerEditor layer={layerSel} ro={ro} edit={(f) => edit((d) => { const l = d.layers.find((x) => x.id === layerSel.id); if (l) f(l); })} />}
    </div>
  );
}

function LayerEditor({ layer, ro, edit }: { layer: Layer; ro: boolean; edit: (f: (l: Layer) => void) => void }) {
  const g = layer.generator; const m = PARAMS[layer.param]; const disc = isDiscrete(layer.param);
  const kinds = GENERATOR_KINDS.filter((k) => !disc || k === "constant" || k === "steps" || k === "keyframes");
  const setKind = (k: GeneratorKind) => edit((l) => {
    const lo = m.kind === "continuous" ? m.min : 0, hi = m.kind === "continuous" ? m.max : 1;
    const gens: Record<GeneratorKind, Generator> = {
      constant: { kind: "constant", value: m.def }, linear: { kind: "linear", from: lo, to: hi, easing: "linear" }, ramp: { kind: "ramp", from: lo, to: hi, cycles: 1, easing: "linear" },
      sine: { kind: "sine", min: lo, max: hi, cycles: 1, phase: 0 }, triangle: { kind: "triangle", min: lo, max: hi, cycles: 1, phase: 0 }, sawtooth: { kind: "sawtooth", min: lo, max: hi, cycles: 1, phase: 0 },
      square: { kind: "square", min: lo, max: hi, cycles: 1, phase: 0, duty: 0.5 }, pulse: { kind: "pulse", min: lo, max: hi, cycles: 1, phase: 0, duty: 0.25 },
      steps: { kind: "steps", values: [m.def, m.def] }, keyframes: { kind: "keyframes", keys: [{ id: "k0", t: 0, v: m.def, interp: "linear" }, { id: "k1", t: 1, v: m.def, interp: "linear" }] },
    };
    l.generator = gens[k];
  });
  const num = (label: string, get: number, set: (x: number) => void, lo: number, hi: number, step = 0.05) => <Num label={label} value={get} min={lo} max={hi} step={step} disabled={ro} onCommit={set} />;
  const setG = (f: (x: Record<string, unknown>) => void) => edit((l) => { f(l.generator as unknown as Record<string, unknown>); });
  const gg = g as unknown as Record<string, number>;
  const wave = g.kind === "sine" || g.kind === "triangle" || g.kind === "sawtooth" || g.kind === "square" || g.kind === "pulse";
  return (
    <fieldset className="ls-layer-editor" disabled={ro}>
      <legend>Layer: {layer.name}</legend>
      <label>Name<input value={layer.name} maxLength={60} onChange={(e) => edit((l) => { l.name = e.target.value; })} /></label>
      <label>Generator<select value={g.kind} onChange={(e) => setKind(e.target.value as GeneratorKind)}>{kinds.map((k) => <option key={k}>{k}</option>)}</select></label>
      {g.kind === "constant" && (m.kind === "bool"
        ? <label><input type="checkbox" checked={g.value === true} onChange={(e) => edit((l) => { l.generator = { kind: "constant", value: e.target.checked }; })} /> On</label>
        : disc ? <label>Value<input value={String(g.value)} onChange={(e) => edit((l) => { const v = coerceValue(layer.param, e.target.value); if (v !== null) l.generator = { kind: "constant", value: v }; })} /></label>
          : num("Value", Number(g.value), (v) => edit((l) => { l.generator = { kind: "constant", value: v }; }), m.min, m.max))}
      {(g.kind === "linear" || g.kind === "ramp") && <>
        {num("From", g.from, (v) => setG((x) => { x.from = v; }), m.min, m.max)}{num("To", g.to, (v) => setG((x) => { x.to = v; }), m.min, m.max)}
        <label>Easing<select value={g.easing} onChange={(e) => setG((x) => { x.easing = e.target.value; })}>{INTERPS.filter((i) => i !== "hold").map((i) => <option key={i}>{i}</option>)}</select></label></>}
      {g.kind === "ramp" && num("Cycles", g.cycles, (v) => setG((x) => { x.cycles = v; }), 0.01, 256)}
      {wave && <>{num("Min", gg.min, (v) => setG((x) => { x.min = v; }), m.min, m.max)}{num("Max", gg.max, (v) => setG((x) => { x.max = v; }), m.min, m.max)}{num("Cycles", gg.cycles, (v) => setG((x) => { x.cycles = v; }), 0.01, 256)}{num("Phase", gg.phase, (v) => setG((x) => { x.phase = v; }), -1, 1)}</>}
      {(g.kind === "square" || g.kind === "pulse") && num("Duty", g.duty, (v) => setG((x) => { x.duty = v; }), 0.01, 0.99)}
      {g.kind === "steps" && <label>Steps (comma separated)<input defaultValue={g.values.join(", ")} key={g.values.join()} onBlur={(e) => edit((l) => {
        const vals = e.target.value.split(",").map((x) => x.trim()).map((x) => coerceValue(layer.param, m.kind === "bool" ? x === "true" : m.kind === "continuous" ? Number(x) : x)).filter((x): x is number | string | boolean => x !== null);
        if (vals.length) l.generator = { kind: "steps", values: vals };
      })} /></label>}
      {g.kind === "keyframes" && <small className="ls-note">Edit keyframes in the animation panel below.</small>}
      <div className="ls-grid-2">
        {num("Start offset", layer.startOffset, (v) => edit((l) => { l.startOffset = v; }), 0, 4096, 0.25)}
        <label>Duration<input type="number" step={0.25} min={0.01} placeholder="effect" defaultValue={layer.duration ?? ""} key={String(layer.duration)} onBlur={(e) => edit((l) => { l.duration = e.target.value === "" ? null : Math.max(0.01, Number(e.target.value)); })} /></label>
        <label>Loop<select value={layer.loop} onChange={(e) => edit((l) => { l.loop = e.target.value as Layer["loop"]; })}><option value="loop">Loop</option><option value="once">Once (hold)</option><option value="pingpong">Ping-pong</option></select></label>
        {num("Loop count (0 = ∞)", layer.loopCount, (v) => edit((l) => { l.loopCount = Math.round(v); }), 0, 1000, 1)}
        <label>Combine<select value={layer.combine} disabled={disc} onChange={(e) => edit((l) => { l.combine = e.target.value as Combine; })}>{(["replace", "add", "multiply", "max", "min"] as Combine[]).map((c) => <option key={c}>{c}</option>)}</select></label>
      </div>
      {disc && <small className="ls-note">Discrete parameters switch between values — they never blend or interpolate.</small>}
    </fieldset>
  );
}

// ───────────── animation editor (curves + keyframes) ─────────────
const W = 720, H = 150, PADL = 38, PADB = 18;
function AnimationEditor({ effect, readOnly, edit, layerId, setLayerId, playhead, onScrub }: { effect: EffectDoc; readOnly: boolean; edit: (f: (e: EffectDoc) => void) => void; layerId: string | null; setLayerId: (id: string) => void; playhead: number; onScrub: (unitPos: number) => void }) {
  const [zoom, setZoom] = useState(1);
  const [snap, setSnap] = useState(0.25);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [selKeys, setSelKeys] = useState<Set<string>>(new Set());
  const [draft, setDraft] = useState<{ layerId: string; keys: Key[] } | null>(null);
  const [clip, setClip] = useState<Key[]>([]);
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<{ id: string; moved: boolean } | null>(null);
  const D = effect.timing.duration;
  const layer = effect.layers.find((l) => l.id === layerId) ?? effect.layers[0] ?? null;
  const width = (W - PADL) * zoom;
  const x2px = (u: number) => PADL + (u / D) * width;
  const px2x = (px: number) => ((px - PADL) / width) * D;
  const rangeOf = (p: ParamId) => (isDiscrete(p) ? { lo: 0, hi: 1 } : { lo: PARAMS[p].min, hi: PARAMS[p].max });
  const y = (p: ParamId, v: number) => { const { lo, hi } = rangeOf(p); return 8 + (1 - (v - lo) / (hi - lo || 1)) * (H - PADB - 16); };
  const val = (p: ParamId, py: number) => { const { lo, hi } = rangeOf(p); const f = 1 - (py - 8) / (H - PADB - 16); return Math.max(lo, Math.min(hi, lo + f * (hi - lo))); };
  const discIndex = (l: Layer, v: unknown): number => {
    const vals = l.generator.kind === "steps" ? l.generator.values : l.generator.kind === "keyframes" ? [...new Set(l.generator.keys.map((k) => k.v))] : [];
    const i = vals.findIndex((x) => x === v);
    return vals.length > 1 ? Math.max(0, i) / (vals.length - 1) : 0.5;
  };
  const numeric = (l: Layer, v: number | string | boolean): number => (typeof v === "number" ? v : typeof v === "boolean" ? (v ? 1 : 0) : discIndex(l, v));
  const curve = (l: Layer, i: number) => {
    const pts: string[] = [];
    const n = Math.min(600, Math.round(width / 2));
    for (let k = 0; k <= n; k++) {
      const x = (k / n) * D; const v = sampleLayer(l, D, x);
      if (v === null) continue;
      pts.push(`${pts.length ? "L" : "M"}${x2px(x).toFixed(1)} ${y(l.param, numeric(l, v)).toFixed(1)}`);
    }
    return <path key={l.id} d={pts.join("")} fill="none" stroke={LAYER_COLOURS[i % LAYER_COLOURS.length]} strokeWidth={l.id === layer?.id ? 2.4 : 1.2} opacity={l.id === layer?.id ? 1 : 0.6} />;
  };
  const kfLayer = layer && layer.generator.kind === "keyframes" ? layer : null;
  const discreteKeys = kfLayer ? isDiscrete(kfLayer.param) : false;
  const keys: Key[] = kfLayer ? (draft && draft.layerId === kfLayer.id ? draft.keys : (kfLayer.generator as Extract<Generator, { kind: "keyframes" }>).keys) : [];
  const len = layer ? layer.duration ?? D : D;
  const kx = (k: Key) => x2px(Math.min(D, (layer?.startOffset ?? 0) + k.t * len));
  const ky = (k: Key) => (kfLayer ? (discreteKeys ? H / 2 - 12 : y(kfLayer.param, Number(k.v))) : 0);
  const snapX = (x: number) => (snap > 0 ? Math.round(x / snap) * snap : x);
  const tOf = (x: number) => Math.max(0, Math.min(1, (x - (layer?.startOffset ?? 0)) / len));
  const commitKeys = (ks: Key[]) => {
    if (!layer || readOnly) return;
    edit((d) => { const l = d.layers.find((q) => q.id === layer.id); if (l) l.generator = { kind: "keyframes", keys: [...ks].sort((a, b) => a.t - b.t) }; });
    setDraft(null);
  };
  const pointer = (e: React.PointerEvent | React.MouseEvent) => { const r = svgRef.current!.getBoundingClientRect(); return { px: ((e.clientX - r.left) / r.width) * (PADL + width), py: ((e.clientY - r.top) / r.height) * H }; };
  const single = selKeys.size === 1 ? keys.find((k) => selKeys.has(k.id)) ?? null : null;
  const ticks: number[] = []; for (let u = 0; u <= D + 1e-9; u += D > 64 ? 8 : D > 16 ? 2 : 1) ticks.push(u);
  const unitLabel = effect.timing.mode === "time" ? "s" : effect.timing.mode === "beats" ? "beat" : effect.timing.mode === "bars" ? "bar" : "phrase";
  const ph = D > 0 ? playhead % D : 0;
  const curVal = layer ? sampleLayer(layer, D, ph) : null;
  const keyVal = (): number | string | boolean => (kfLayer ? sampleLayer(kfLayer, D, ph) ?? PARAMS[kfLayer.param].def : false);

  return (
    <div className="ls-anim">
      <div className="ls-row">
        <b>Animation</b>
        <label>Zoom <input type="range" min={1} max={16} step={0.5} value={zoom} aria-label="Timeline zoom" onChange={(e) => setZoom(Number(e.target.value))} /></label>
        <label>Snap <select value={snap} onChange={(e) => setSnap(Number(e.target.value))}><option value={0}>Off</option><option value={0.0625}>1/16</option><option value={0.125}>1/8</option><option value={0.25}>1/4</option><option value={0.5}>1/2</option><option value={1}>1 {unitLabel}</option></select></label>
        <span className="ls-time">{layer ? `${PARAMS[layer.param].label}: ${curVal === null ? "—" : typeof curVal === "number" ? curVal.toFixed(3) : String(curVal)}` : "No layer"}</span>
        {kfLayer && !readOnly && <>
          <button onClick={() => commitKeys([...keys, { id: uid("k"), t: tOf(ph), v: keyVal(), interp: discreteKeys ? "hold" : "linear" }])}>Add key at playhead</button>
          <button disabled={!selKeys.size} onClick={() => { commitKeys(keys.filter((k) => !selKeys.has(k.id))); setSelKeys(new Set()); }}>Delete key</button>
          <button disabled={!selKeys.size} onClick={() => setClip(keys.filter((k) => selKeys.has(k.id)))}>Copy keys</button>
          <button disabled={!clip.length} onClick={() => { const base = Math.min(...clip.map((k) => k.t)); const at = tOf(ph); commitKeys([...keys, ...clip.map((k, i) => ({ ...k, id: uid(`k${i}`), t: Math.min(1, at + (k.t - base)) }))]); }}>Paste keys</button>
          <button disabled={!selKeys.size} onClick={() => commitKeys([...keys, ...keys.filter((k) => selKeys.has(k.id)).map((k, i) => ({ ...k, id: uid(`d${i}`), t: Math.min(1, k.t + 0.05) }))])}>Duplicate keys</button>
          {!discreteKeys && <select disabled={!selKeys.size} aria-label="Interpolation" value={single?.interp ?? ""} onChange={(e) => commitKeys(keys.map((k) => (selKeys.has(k.id) ? { ...k, interp: e.target.value as Key["interp"] } : k)))}><option value="" disabled>Interpolation</option>{INTERPS.map((i) => <option key={i}>{i}</option>)}</select>}
          {single && <><Num label="t" value={single.t} min={0} max={1} step={0.01} width={56} onCommit={(v) => commitKeys(keys.map((k) => (k.id === single.id ? { ...k, t: v } : k)))} />
            {discreteKeys
              ? <input aria-label="Key value" defaultValue={String(single.v)} key={single.id} onBlur={(e) => { const v = coerceValue(kfLayer.param, PARAMS[kfLayer.param].kind === "bool" ? e.target.value === "true" : e.target.value); if (v !== null) commitKeys(keys.map((k) => (k.id === single.id ? { ...k, v } : k))); }} />
              : <Num label="value" value={Number(single.v)} step={0.05} width={64} onCommit={(v) => { const c = coerceValue(kfLayer.param, v); if (c !== null) commitKeys(keys.map((k) => (k.id === single.id ? { ...k, v: c } : k))); }} />}</>}
        </>}
      </div>
      <div className="ls-anim-body">
        <ul className="ls-anim-layers">{effect.layers.map((l, i) => <li key={l.id} className={l.id === layer?.id ? "active" : ""}><input type="checkbox" aria-label={`Show curve ${l.name}`} checked={!hidden.has(l.id)} onChange={(e) => setHidden((h) => { const n = new Set(h); if (e.target.checked) n.delete(l.id); else n.add(l.id); return n; })} /><button onClick={() => setLayerId(l.id)} style={{ color: LAYER_COLOURS[i % LAYER_COLOURS.length] }}>{l.name}</button></li>)}{effect.layers.length === 0 && <li className="hint">No layers yet — add one in the inspector.</li>}</ul>
        <div className="ls-anim-scroll">
          <svg ref={svgRef} viewBox={`0 0 ${PADL + width} ${H}`} width={PADL + width} height={H} role="img" aria-label="Animation curves"
            onPointerMove={(e) => { const d = drag.current; if (!d || !kfLayer || readOnly) return; const { px, py } = pointer(e); d.moved = true; setDraft({ layerId: kfLayer.id, keys: keys.map((k) => (k.id === d.id ? { ...k, t: tOf(snapX(px2x(px))), v: discreteKeys ? k.v : (coerceValue(kfLayer.param, val(kfLayer.param, py)) ?? k.v) } : k)) }); }}
            onPointerUp={() => { const d = drag.current; drag.current = null; if (d?.moved && draft) commitKeys(draft.keys); else setDraft(null); }}
            onDoubleClick={(e) => { if (!kfLayer || readOnly) return; const { px, py } = pointer(e); commitKeys([...keys, { id: uid("k"), t: tOf(snapX(px2x(px))), v: discreteKeys ? ((sampleLayer(kfLayer, D, px2x(px)) as number | string | boolean | null) ?? PARAMS[kfLayer.param].def) : (coerceValue(kfLayer.param, val(kfLayer.param, py)) ?? PARAMS[kfLayer.param].def), interp: discreteKeys ? "hold" : "linear" }]); }}>
            <rect x={PADL} y={0} width={width} height={H - PADB} fill="#0b0d12" onClick={(e) => { const { px } = pointer(e); onScrub(Math.max(0, Math.min(D, px2x(px)))); }} />
            {ticks.map((u) => <g key={u}><line x1={x2px(u)} x2={x2px(u)} y1={0} y2={H - PADB} stroke="#ffffff" strokeOpacity={0.12} /><text x={x2px(u) + 2} y={H - 5} fontSize={9} fill="#9aa">{u}</text></g>)}
            {layer && !isDiscrete(layer.param) && [0, 0.5, 1].map((f) => { const { lo, hi } = rangeOf(layer.param); const v = lo + f * (hi - lo); return <text key={f} x={2} y={y(layer.param, v) + 3} fontSize={9} fill="#9aa">{Math.round(v * 100) / 100}</text>; })}
            {effect.layers.map((l, i) => (hidden.has(l.id) || !l.enabled ? null : curve(l, i)))}
            {keys.map((k) => <rect key={k.id} data-key={k.id} x={kx(k) - 5} y={ky(k) - 5} width={10} height={10} transform={`rotate(45 ${kx(k)} ${ky(k)})`} fill={selKeys.has(k.id) ? "#fff" : "#ffd259"} stroke="#000" style={{ cursor: readOnly ? "default" : "grab" }}
              onPointerDown={(e) => { e.stopPropagation(); (e.target as Element).setPointerCapture?.(e.pointerId); drag.current = { id: k.id, moved: false }; setSelKeys((s) => { const n = new Set(e.shiftKey ? s : []); if (e.shiftKey && n.has(k.id)) n.delete(k.id); else n.add(k.id); return n; }); }}><title>{`t=${k.t.toFixed(3)} value=${String(k.v)} (${k.interp})`}</title></rect>)}
            <line x1={x2px(ph)} x2={x2px(ph)} y1={0} y2={H - PADB} stroke="#ff4d6d" strokeWidth={1.5} />
          </svg>
        </div>
      </div>
      <small className="ls-note">{kfLayer ? "Double-click the curve to add a key; drag keys; Shift-click selects several." : "Select a layer that uses the Keyframes generator to edit keys; other generators are edited numerically in the inspector."} Click the ruler area to scrub.</small>
    </div>
  );
}
