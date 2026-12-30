/** The performance desk: scenes, effects, transitions, automatic mode and master controls. Geometry cannot be edited here. */
import { useMemo, useState, type ReactNode, type RefObject } from "react";
import { effectById } from "../../mapping/effects";
import { BEATS_PER_BAR } from "../../mapping/music";
import { THEMES } from "../../mapping/director";
import type { MappingProject, Quantise, Scene, ShowSettings, Surface, TransitionKind } from "../../mapping/model";
import { addScene, captureScene, duplicateScene, lookOf, scopeOf } from "../../mapping/scenes";
import type { RunnerStatus, ShowRunner } from "../../mapping/showRunner";
import type { MappingState, MappingStore } from "../../mapping/store";
import { EffectLibrary } from "./EffectLibrary";
import { withVisual } from "./VisualPicker";
import { ConfirmButton, NameField, Slider } from "./fields";
import { ColourControls, EffectControls, ReactControls } from "./Music";
import { sceneThumbs } from "./thumbs";

interface Props {
  st: MappingState; store: MappingStore; runner: ShowRunner; status: RunnerStatus; screen: RefObject<HTMLCanvasElement | null>;
  music: { track: string; level: number; bass: number; mid: number; treble: number }; thumbnail: () => string | null; children?: ReactNode;
}
/** What a clip or effect control acts on: every paintable surface, one group, or one surface. */
export function targetIds(p: MappingProject, target: string): string[] {
  const open = p.surfaces.filter((s) => !s.locked && s.source.type !== "cutout");
  if (target === "all") return open.filter((s) => !["media", "vdj", "grid", "checker", "bars", "number"].includes(s.source.type)).map((s) => s.id);
  if (target.startsWith("g:")) return open.filter((s) => s.group === target.slice(2)).map((s) => s.id);
  return open.filter((s) => s.id === target).map((s) => s.id);
}

export function LiveView({ st, store, runner, status, screen, music, thumbnail, children }: Props) {
  const { project } = st; const show = project.show;
  const [target, setTarget] = useState("all");
  const [palette, setPalette] = useState("custom");
  const [selectionOnly, setSelectionOnly] = useState(false);
  // Redrawn only when the set of scenes changes, not on every live edit.
  const sceneKey = `${project.id}:${project.scenes.map((s) => (s.thumb ? "" : s.id)).join()}`;
  const previews = useMemo(() => sceneThumbs(project), [sceneKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const ids = targetIds(project, target); const lead = project.surfaces.find((s) => s.id === ids[0]) ?? null;
  const groups = [...new Set(project.surfaces.map((s) => s.group).filter((g): g is string => !!g))];
  const setShow = (patch: Partial<ShowSettings>) => store.perform((p) => ({ ...p, show: { ...p.show, ...patch } }));
  const setAutoCfg = (patch: Partial<ShowSettings["auto"]>) => setShow({ auto: { ...show.auto, ...patch } });
  /** Live edits: applied to the target and counted as the operator taking over. */
  const set = (change: (s: Surface) => Surface) => { runner.intervene(); store.update(ids, change); };
  const pick = (effect: string) => {
    const by = new Set(ids);
    runner.perform((p) => ({ ...p, surfaces: p.surfaces.map((s) => (by.has(s.id) ? { ...s, visible: true, source: { ...s.source, type: "effect", effect, palette } } : s)) }));
  };
  const pickVisual = (visual: string | null) => {
    const by = new Set(ids);
    runner.perform((p) => ({ ...p, surfaces: p.surfaces.map((s) => (by.has(s.id) ? withVisual(s, visual) : s)) }));
  };
  const saveScene = () => {
    const scene = captureScene(project, `Scene ${project.scenes.length + 1}`, selectionOnly ? ids : undefined);
    scene.thumb = thumbnail();
    store.edit((p) => addScene(p, scene));
  };
  const editScene = (id: string, change: (s: Scene) => Scene) => store.edit((p) => ({ ...p, scenes: p.scenes.map((s) => (s.id === id ? change(s) : s)) }));
  const update = (scene: Scene) => editScene(scene.id, (sc) => ({ ...sc, thumb: thumbnail(), looks: Object.fromEntries(Object.keys(sc.looks).map((id) => { const s = project.surfaces.find((x) => x.id === id); return [id, s ? lookOf(s) : sc.looks[id]!]; })) }));
  const clock = status.clock;
  const meter = (label: string, v: number) => <span className="pm-meter" title={label}><i style={{ height: `${Math.round(Math.min(1, v) * 100)}%` }} />{label[0]}</span>;

  return (
    <>
      <aside className="pm-left pm-scenes" aria-label="Scenes">
        <h3>Scenes <small>keys 1–9</small></h3>
        <div className="pm-row"><button type="button" onClick={saveScene} disabled={!project.surfaces.length || (selectionOnly && !ids.length)}>＋ Save current look</button></div>
        <label title="Otherwise the scene covers every surface"><input type="checkbox" checked={selectionOnly} onChange={(e) => setSelectionOnly(e.target.checked)} /> Only the effect target's surfaces</label>
        <ol className="pm-scene-list">
          {project.scenes.map((scene, i) => {
            const scope = scopeOf(project, scene);
            return (
              <li key={scene.id} className={`${status.active === scene.id ? "live" : ""} ${status.pending === scene.id ? "pending" : ""}`}>
                <button type="button" className="pm-scene-go" onClick={(e) => runner.launch(scene.id, e.shiftKey)} title="Launch on the next boundary (Shift: now)">
                  {scene.thumb || previews[scene.id] ? <img src={scene.thumb ?? previews[scene.id]} alt="" /> : <span className="pm-scene-blank">No preview</span>}
                  <b>{i < 9 ? `${i + 1} · ` : ""}{scene.name}</b>
                  <small>{status.pending === scene.id ? `in ${Math.ceil(status.pendingBeats)} beats` : status.active === scene.id ? "live" : scope === "whole" ? "whole installation" : `${scope} surface${scope === 1 ? "" : "s"}`}</small>
                </button>
                <div className="pm-row">
                  <NameField value={scene.name} onCommit={(name) => editScene(scene.id, (s) => ({ ...s, name }))} />
                </div>
                <div className="pm-row">
                  <button type="button" onClick={() => update(scene)} title="Store what these surfaces show now">Update</button>
                  <button type="button" onClick={() => store.edit((p) => duplicateScene(p, scene.id))}>Duplicate</button>
                  <ConfirmButton label="Delete" confirm="Sure?" onConfirm={() => store.edit((p) => ({ ...p, scenes: p.scenes.filter((s) => s.id !== scene.id) }))} />
                </div>
              </li>
            );
          })}
          {!project.scenes.length && <li className="pm-note">No scenes yet. Set up a look, then save it here.</li>}
        </ol>
      </aside>

      <main className="pm-centre pm-live">
        <div className="pm-deck" role="status">
          <span className={`pm-sync ${clock.synced ? "on" : ""}`}>{clock.synced ? `${Math.round(clock.bpm)} BPM` : "No beat grid playing"}</span>
          <span className="pm-beats">{Array.from({ length: BEATS_PER_BAR }, (_, i) => <i key={i} className={clock.synced && clock.beatInBar === i ? "on" : ""} />)}</span>
          <span title="Counted from the phrase anchor, not detected song structure">{clock.synced ? `bar ${clock.barInPhrase + 1}/4 of phrase` : "—"}</span>
          <span className="pm-track">{music.track}</span>
          <span className="pm-grow" />
          {meter("Bass", music.bass)}{meter("Mid", music.mid)}{meter("Treble", music.treble)}{meter("Level", music.level)}
        </div>
        <div className="pm-screen"><canvas ref={screen} style={{ aspectRatio: `${project.output.width} / ${project.output.height}` }} aria-label="Output" /></div>
        <div className="pm-transport">
          <label>Transition<select value={show.transition} onChange={(e) => setShow({ transition: e.target.value as TransitionKind })}><option value="cut">Cut</option><option value="fade">Cross-fade</option><option value="dip">Through black</option><option value="wipe">Wipe</option></select></label>
          <Slider label="Length" value={show.seconds} min={0.2} max={6} step={0.1} show={`${show.seconds.toFixed(1)} s`} onChange={(seconds) => setShow({ seconds })} />
          <label>Trigger<select value={show.quantise} onChange={(e) => setShow({ quantise: e.target.value as Quantise })}><option value="off">Immediately</option><option value="beat">Next beat</option><option value="bar">Next bar</option><option value="phrase">Next phrase</option></select></label>
          {status.pending && <button type="button" onClick={() => runner.cancel()}>Cancel queued</button>}
        </div>
      </main>

      <aside className="pm-right" aria-label="Effects and automatic visuals">
        {children}
        <section>
          <h3>Automatic visuals</h3>
          <button type="button" className={status.auto ? "on" : ""} aria-pressed={status.auto} onClick={() => runner.setAuto(!status.auto)}>{status.auto ? "Auto is ON" : "Turn auto on"}</button>
          {status.auto && status.heldBars > 0 && <div className="pm-callout">You're in control. Auto resumes in {status.heldBars} bar{status.heldBars === 1 ? "" : "s"}.<button type="button" onClick={() => runner.resumeAuto()}>Resume now</button></div>}
          {status.auto && status.lastAuto && <p className="pm-note">Now: {status.lastAuto} · energy {Math.round(status.energy * 100)}%</p>}
          <label className="pm-field">Theme<select value={show.auto.theme} onChange={(e) => setAutoCfg({ theme: e.target.value })}>{THEMES.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
          <label className="pm-field">Changes<select value={show.auto.content} onChange={(e) => setAutoCfg({ content: e.target.value as "effects" | "scenes" })}><option value="effects">Effects</option><option value="scenes" disabled={project.scenes.length < 2}>My scenes</option></select></label>
          <label className="pm-field">Every<select value={show.auto.bars} onChange={(e) => setAutoCfg({ bars: Number(e.target.value) })}>{[4, 8, 16, 32].map((b) => <option key={b} value={b}>{b} bars</option>)}</select></label>
          <Slider label="Auto intensity" value={show.auto.intensity} min={0} max={1} step={0.05} show={`${Math.round(show.auto.intensity * 100)}%`} onChange={(intensity) => setAutoCfg({ intensity })} />
        </section>
        <section>
          <h3>Music response</h3>
          <Slider label="Sensitivity" value={show.sensitivity} min={0} max={2} step={0.05} show={`${Math.round(show.sensitivity * 100)}%`} onChange={(sensitivity) => setShow({ sensitivity })} />
          <Slider label="Smoothing" value={show.smoothing} min={0} max={1} step={0.05} show={`${Math.round(show.smoothing * 100)}%`} onChange={(smoothing) => setShow({ smoothing })} />
          <Slider label="Reaction intensity" value={show.intensity} min={0} max={1} step={0.05} show={`${Math.round(show.intensity * 100)}%`} onChange={(intensity) => setShow({ intensity })} />
        </section>
        <section>
          <h3>Effects</h3>
          <label className="pm-field">Target
            <select value={target} onChange={(e) => setTarget(e.target.value)}>
              <option value="all">All effect surfaces</option>
              {groups.map((g, i) => <option key={g} value={`g:${g}`}>Group {i + 1} ({project.surfaces.filter((s) => s.group === g).length})</option>)}
              {project.surfaces.filter((s) => s.source.type !== "cutout").map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
          <EffectLibrary compact current={lead?.source.type === "effect" ? lead.source.effect : null} palette={palette} onPalette={(p) => { setPalette(p); if (lead) set((s) => (s.source.type === "effect" ? { ...s, source: { ...s.source, palette: p } } : s)); }} onPick={pick}
            visual={lead?.source.type === "vdj" ? lead.source.visual ?? "" : null} onVisual={pickVisual} />
          {lead && <details><summary>Adjust {ids.length > 1 ? `${ids.length} surfaces` : lead.name}{lead.source.type === "effect" ? ` · ${effectById(lead.source.effect).name}` : ""}</summary>
            <div className="pm-stack"><EffectControls s={lead} set={set} /><ReactControls s={lead} set={set} /><details><summary>Colour</summary><div className="pm-stack"><ColourControls s={lead} set={set} /></div></details></div>
          </details>}
        </section>
      </aside>
    </>
  );
}
