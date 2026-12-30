/** VDJ Live Performance workspace (WP3): Next/Program displays, TAKE, transition, clip & scene launcher, pinned layer controls, master intensity, blackout. */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { LayerStudio } from "../../vdj/layers/LayerStudio";
import { Sec, SecNav } from "./StudioSection";
import type { OutputController, OutputSnapshot } from "../../vdj/output/outputController";
import { FILTERS, FILTER_LABELS, type FilterId } from "../../vdj/layers/filters";
import {
  LAUNCHER_COLS, MAX_BANKS, MODES_BY_KIND, MODE_LABELS, SLOTS_PER_BANK, SLOT_COLOURS, SLOT_KINDS, SLOT_KIND_LABELS, addBank, duplicateSlot, makeSlot, moveSlot, renameBank, setSlotAt,
  type Slot, type SlotKind, type TriggerMode,
} from "../../vdj/layers/launcher";
import { TRANSITIONS, TRANSITION_LABELS } from "../../vdj/layers/transitions";
import type { EventVisuals } from "../../vdj/layers/eventVisuals";
import { findLayer, type Layer, type PinControl } from "../../vdj/layers/types";

function useLS(s: LayerStudio) { return useSyncExternalStore(s.subscribe, s.getState); }
const flat = (ls: Layer[]): Layer[] => ls.flatMap((l) => (l.kind === "group" ? [l, ...flat(l.children)] : [l]));

export interface PerformanceProps { events?: EventVisuals | null; studio: LayerStudio; blackout: boolean; live: boolean; onBlackout: () => void; onRestore: () => void; out: OutputController | null }
const none: OutputSnapshot = null as never;
const useOut = (c: OutputController | null): OutputSnapshot => useSyncExternalStore(c ? c.subscribe : () => () => undefined, c ? c.getState : () => none);

export function PerformancePanel({ events, studio, blackout, live, onBlackout, onRestore, out }: PerformanceProps) {
  const st = useLS(studio);
  const os = useOut(out);
  const nextRef = useRef<HTMLCanvasElement>(null);
  const progRef = useRef<HTMLCanvasElement>(null);
  const [bank, setBank] = useState(0);
  const [edit, setEdit] = useState<number | null>(null);
  useEffect(() => { void studio.init(); }, [studio]);
  useEffect(() => { studio.bindNext(nextRef.current); return () => studio.bindNext(null); }, [studio, st.next]);
  // Program display: a bounded mirror (≈15 fps) of the final composite; hidden/unmounted = no drawing at all.
  useEffect(() => {
    let last = 0;
    const off = studio.addTap((_s, final) => {
      const cv = progRef.current; const n = performance.now();
      if (!cv || !final || n - last < 66) return; last = n;
      const c = cv.getContext("2d"); if (!c) return;
      if (cv.width !== 480 || cv.height !== 270) { cv.width = 480; cv.height = 270; }
      c.drawImage(final, 0, 0, cv.width, cv.height);
    });
    return off;
  }, [studio]);
  const b = st.launcher.banks[Math.min(bank, st.launcher.banks.length - 1)];
  const bi = st.launcher.banks.indexOf(b);
  const layers = flat(st.comp.layers);
  const pinned = st.comp.pins.map((p) => ({ p, l: findLayer(st.comp, p.layerId) })).filter((x): x is { p: { layerId: string; control: PinControl }; l: Layer } => !!x.l);
  const drop = (e: React.DragEvent, idx: number) => {
    e.preventDefault();
    const slot = e.dataTransfer.getData("text/x-dbdj-slot");
    if (slot) { const from = Number(slot); if (Number.isInteger(from)) studio.editLauncher((d) => moveSlot(d, bi, from, idx)); return; }
    const asset = e.dataTransfer.getData("text/x-vml-asset"), scene = e.dataTransfer.getData("text/x-vml-scene");
    if (asset) { const a = studio.media.byId(asset); if (a) studio.editLauncher((d) => setSlotAt(d, bi, idx, makeSlot(a.kind === "video" ? "video" : "image", a.id, a.name))); }
    else if (scene) { const sc = st.scenes.find((x) => x.id === scene); if (sc) studio.editLauncher((d) => setSlotAt(d, bi, idx, makeSlot("scene", sc.id, sc.name, SLOT_COLOURS[1]))); }
  };
  return (
    <div className="perf" data-testid="perf-root">
      <SecNav items={[{ id: "p-air", icon: "◉", label: "On air" }, { id: "p-pins", icon: "⚑", label: "Pinned" }, ...(events ? [{ id: "p-events", icon: "◷", label: "Event stages" }] : []), { id: "p-launch", icon: "▦", label: "Launch pads" }]} />
      <Sec id="p-air" icon="◉" title="On air" hint="Next → Program">
      <div className="perf-top">
        <section className="perf-view" data-testid="perf-next">
          <h4>NEXT {st.next ? <b>{st.next.name}</b> : <small>nothing prepared</small>}</h4>
          {st.next ? <canvas ref={nextRef} width={320} height={180} aria-label={`Preview of ${st.next.name}`} /> : <div className="perf-empty">Prepare a scene or clip.<br />The audience sees nothing change until TAKE.</div>}
          <div className="row">
            <select value={st.transition.kind} onChange={(e) => studio.setTransition({ kind: e.target.value as never })} aria-label="Transition">{TRANSITIONS.map((k) => <option key={k} value={k}>{TRANSITION_LABELS[k]}</option>)}</select>
            <label className="perf-ms">{st.transition.ms} ms<input type="range" min={200} max={3000} step={100} value={st.transition.ms} onChange={(e) => studio.setTransition({ ms: Number(e.target.value) })} aria-label="Transition duration" disabled={st.transition.kind === "cut"} /></label>
            <button className="take perf-take" onClick={() => studio.take()} disabled={!st.next} data-testid="perf-take">TAKE</button>
            <button onClick={() => studio.clearNext()} disabled={!st.next}>Clear</button>
          </div>
        </section>
        <section className="perf-view" data-testid="perf-program">
          <h4>PROGRAM <b>{st.comp.name}</b></h4>
          <canvas ref={progRef} width={480} height={270} aria-label="Program (what the audience sees, after safety)" className={blackout ? "bo" : ""} />
          <div className="row perf-status" role="status">
            <span className={`pill ${os && (os.status === "active" || os.status === "blackout") ? "ok" : ""}`} data-testid="perf-audience">{os ? os.statusText : "No audience output in this build"}</span>
            <span className={`pill ${st.guard && st.guard.limited !== "none" ? "warn" : "ok"}`} data-testid="perf-safety">{!st.compositorActive ? "Visualiser only" : st.guard && st.guard.limited !== "none" ? `Safety limiting (${st.safetyDetail || st.guard.limited})` : "Safety OK"}</span>
            {st.stats && <span className="pill" title="Compositor frame time">{st.stats.frameMs.toFixed(1)} ms · {st.stats.videosPlaying}/{st.stats.videos} video</span>}
            {st.audienceBlocked && <span className="pill warn">{st.audienceBlocked}</span>}
            {st.missing.length > 0 && <span className="pill warn">{st.missing.length} missing media</span>}
            {blackout ? <button className="perf-bo on" onClick={onRestore} data-testid="perf-restore">Restore visuals</button> : <button className="perf-bo" onClick={onBlackout} disabled={!live} data-testid="perf-blackout">BLACKOUT</button>}
          </div>
          <label className="vml-num perf-master"><span>Master intensity</span>
            <input type="range" min={0} max={1} step={0.01} value={st.comp.master} onChange={(e) => studio.setMaster(Number(e.target.value))} aria-label="Master intensity" data-testid="perf-master" />
            <output>{Math.round(st.comp.master * 100)}%</output></label>
          <div className="row"><label>Look <select value={st.comp.grade.id} onChange={(e) => studio.setGrade(e.target.value as FilterId)} aria-label="Overall look" data-testid="perf-grade">{FILTERS.map((f) => <option key={f} value={f}>{FILTER_LABELS[f]}</option>)}</select></label></div>
        </section>
      </div>
      {st.message && <p className="vml-msg" role="status">{st.message}</p>}
      </Sec>
      <Sec id="p-pins" icon="⚑" title="Pinned controls" count={pinned.length} hint="saved with the scene">
      <section className="perf-pins" data-testid="perf-pins">
        {pinned.length === 0 && <p className="vml-hint">Pin a layer control below to keep it here.</p>}
        <div className="pin-row">
          {pinned.map(({ p, l }) => <PinControlView key={`${p.layerId}:${p.control}`} studio={studio} layer={l} control={p.control} />)}
        </div>
        <details><summary>Layer controls ({layers.length})</summary>
          <ul className="perf-layers">
            {layers.map((l) => (
              <li key={l.id}>
                <span className="nm">{l.name}</span>
                <button className={l.visible ? "on" : ""} onClick={() => studio.toggleVisible(l.id)} aria-pressed={l.visible} title="Show / hide">{l.visible ? "👁" : "—"}</button>
                <input type="range" min={0} max={1} step={0.01} value={l.opacity} onChange={(e) => studio.update(l.id, { opacity: Number(e.target.value) }, false)} aria-label={`${l.name} opacity`} />
                {l.kind === "video" && <><button onClick={() => studio.videoCommand(l.id, "restart")} title="Restart">⏮</button><button onClick={() => studio.videoCommand(l.id, l.playing ? "pause" : "play")} title="Play / pause">{l.playing ? "⏸" : "▶"}</button></>}
                {(["visible", "opacity", ...(l.kind === "video" ? ["restart", "play"] : [])] as PinControl[]).map((c) => <button key={c} className={`pinb ${studio.isPinned(l.id, c) ? "on" : ""}`} onClick={() => studio.togglePin(l.id, c)} title={`Pin ${c} to this page`} aria-label={`Pin ${c} of ${l.name}`}>📌{c[0]}</button>)}
              </li>
            ))}
          </ul>
        </details>
      </section>
      </Sec>
      {events && <EventStages studio={studio} ev={events} />}
      <Sec id="p-launch" icon="▦" title="Launch pads" hint={b.name}>
      <section className="perf-launch" data-testid="perf-launcher">
        <div className="row">
          {st.launcher.banks.map((x, i) => <button key={i} className={i === bi ? "on" : ""} onClick={() => setBank(i)} data-testid={`perf-bank-${i}`}>{x.name}</button>)}
          {st.launcher.banks.length < MAX_BANKS && <button onClick={() => { studio.editLauncher(addBank); setBank(st.launcher.banks.length); }} title="Add bank">＋</button>}
          <input className="perf-bankname" value={b.name} onChange={(e) => studio.editLauncher((d) => renameBank(d, bi, e.target.value))} aria-label="Bank name" />
        </div>
        <div className="perf-grid" style={{ gridTemplateColumns: `repeat(${LAUNCHER_COLS}, 1fr)` }}>
          {b.slots.map((s, i) => {
            const state = s ? st.slotStates[s.id] ?? "available" : "empty";
            return (
              <div key={i} className={`slot ${state}`} data-state={state} data-testid={`slot-${i}`} style={s ? { borderColor: s.color } : undefined}
                draggable={!!s} onDragStart={(e) => e.dataTransfer.setData("text/x-dbdj-slot", String(i))} onDragOver={(e) => e.preventDefault()} onDrop={(e) => drop(e, i)}
                onContextMenu={(e) => { e.preventDefault(); setEdit(i); }}>
                {s ? (
                  <button className="slot-btn" style={{ background: state === "active" ? s.color : undefined }} title={`${SLOT_KIND_LABELS[s.kind]} · ${MODE_LABELS[s.mode]}${state === "unavailable" ? " · unavailable" : ""}`}
                    onPointerDown={(e) => { if (e.button === 0) { (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); studio.launch(s.id, "down"); } }}
                    onPointerUp={() => studio.launch(s.id, "up")} onPointerCancel={() => studio.launch(s.id, "up")}
                    onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); studio.launch(s.id, "down"); } }} onKeyUp={(e) => { if (e.key === "Enter" || e.key === " ") studio.launch(s.id, "up"); }}>
                    <span className="sn">{s.name}</span><small>{MODE_LABELS[s.mode]}</small>
                  </button>
                ) : <button className="slot-add" onClick={() => setEdit(i)} aria-label={`Assign slot ${i + 1}`}>＋</button>}
                {s && <button className="slot-cfg" onClick={() => setEdit(i)} aria-label={`Edit ${s.name}`}>⋯</button>}
              </div>
            );
          })}
        </div>
        <p className="vml-hint">Drag media from the Media tab or scenes from the Scenes tab onto a slot. Right-click or ⋯ to edit. Slots are persistent; triggers still go through the safety guard and blackout.</p>
        {edit !== null && <SlotEditor studio={studio} bank={bi} index={edit} slot={b.slots[edit] ?? null} onClose={() => setEdit(null)} />}
      </section>
      </Sec>
    </div>
  );
}

function PinControlView({ studio, layer, control }: { studio: LayerStudio; layer: Layer; control: PinControl }) {
  const unpin = <button className="pinb on" onClick={() => studio.togglePin(layer.id, control)} title="Unpin" aria-label={`Unpin ${control} of ${layer.name}`}>✕</button>;
  if (control === "opacity") return <label className="pin"><span>{layer.name}</span><input type="range" min={0} max={1} step={0.01} value={layer.opacity} onChange={(e) => studio.update(layer.id, { opacity: Number(e.target.value) }, false)} aria-label={`${layer.name} opacity`} />{unpin}</label>;
  if (control === "visible") return <span className="pin"><button className={layer.visible ? "on" : ""} aria-pressed={layer.visible} onClick={() => studio.toggleVisible(layer.id)}>{layer.name}: {layer.visible ? "shown" : "hidden"}</button>{unpin}</span>;
  if (layer.kind !== "video") return null;
  if (control === "restart") return <span className="pin"><button onClick={() => studio.videoCommand(layer.id, "restart")}>⏮ {layer.name}</button>{unpin}</span>;
  return <span className="pin"><button onClick={() => studio.videoCommand(layer.id, layer.playing ? "pause" : "play")}>{layer.playing ? "⏸" : "▶"} {layer.name}</button>{unpin}</span>;
}

function SlotEditor({ studio, bank, index, slot, onClose }: { studio: LayerStudio; bank: number; index: number; slot: Slot | null; onClose: () => void }) {
  const st = useLS(studio);
  const [kind, setKind] = useState<SlotKind>(slot?.kind ?? "scene");
  const [ref, setRef] = useState(slot?.ref ?? "");
  const [name, setName] = useState(slot?.name ?? "");
  const [mode, setMode] = useState<TriggerMode>(slot?.mode ?? MODES_BY_KIND[kind][0]);
  const [color, setColor] = useState(slot?.color ?? SLOT_COLOURS[0]);
  const assets = studio.media.getState().assets.filter((a) => (kind === "video" ? a.kind === "video" : a.kind === "image"));
  const options: { id: string; name: string }[] = kind === "scene" ? st.scenes.map((s) => ({ id: s.id, name: s.name })) : kind === "effect" ? FILTERS.filter((f) => f !== "none").map((f) => ({ id: f, name: FILTER_LABELS[f] })) : kind === "playlist" ? st.playlists.map((p) => ({ id: p.id, name: p.name })) : assets.map((a) => ({ id: a.id, name: a.name }));
  const modes = MODES_BY_KIND[kind];
  const save = () => { if (!ref) return; const s = { ...makeSlot(kind, ref, name || options.find((o) => o.id === ref)?.name || "Clip", color, modes.includes(mode) ? mode : modes[0]), id: slot?.id ?? makeSlot(kind, ref, "x").id }; studio.editLauncher((d) => setSlotAt(d, bank, index, s)); onClose(); };
  return (
    <div className="slot-edit" role="dialog" aria-label="Edit slot" data-testid="slot-editor">
      <label>Type <select value={kind} onChange={(e) => { const k = e.target.value as SlotKind; setKind(k); setRef(""); setMode(MODES_BY_KIND[k][0]); }} data-testid="slot-kind">{SLOT_KINDS.map((k) => <option key={k} value={k}>{SLOT_KIND_LABELS[k]}</option>)}</select></label>
      <label>Content <select value={ref} onChange={(e) => { setRef(e.target.value); if (!name) setName(options.find((o) => o.id === e.target.value)?.name ?? ""); }} data-testid="slot-ref"><option value="">— choose —</option>{options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
      <label>Name <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} data-testid="slot-name" /></label>
      <label>Trigger <select value={modes.includes(mode) ? mode : modes[0]} onChange={(e) => setMode(e.target.value as TriggerMode)} data-testid="slot-mode">{modes.map((m) => <option key={m} value={m}>{MODE_LABELS[m]}</option>)}</select></label>
      <span className="swatches">{SLOT_COLOURS.map((c) => <button key={c} className={c === color ? "on" : ""} style={{ background: c }} onClick={() => setColor(c)} aria-label={`Colour ${c}`} />)}</span>
      <div className="row">
        <button onClick={save} disabled={!ref} data-testid="slot-save">Save</button>
        {slot && <button onClick={() => { studio.editLauncher((d) => duplicateSlot(d, bank, index)); onClose(); }}>Duplicate</button>}
        {slot && <button onClick={() => { studio.editLauncher((d) => setSlotAt(d, bank, index, null)); onClose(); }} data-testid="slot-clear">Clear</button>}
        <button onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}
export { SLOTS_PER_BANK };

/** Event Set stages → visuals (WP7). Read-only on the plans; assignments are stored separately. Stage changes are operator-approved. */
function EventStages({ studio, ev }: { studio: LayerStudio; ev: EventVisuals }) {
  const st = useSyncExternalStore(ev.subscribe, ev.getState);
  const ls = useLS(studio);
  const plans = ev.listPlans();
  const plan = plans.find((p) => p.id === st.planId) ?? null;
  const stages = plan ? [...plan.stages].sort((a, b) => a.order - b.order) : [];
  const label = (v: { kind: string; ref: string } | null) => (v ? `${v.kind}:${v.ref}` : "");
  return (
    <Sec id="p-events" icon="◷" title="Event stages" hint={plan ? plan.eventName : "no plan chosen"} testid="perf-events" className="perf-events">
      <div className="row">
        <select value={st.planId ?? ""} onChange={(e) => ev.selectPlan(e.target.value || null)} aria-label="Event plan" data-testid="ev-plan"><option value="">— choose an event plan —</option>{plans.map((p) => <option key={p.id} value={p.id}>{p.eventName} v{p.version} ({p.status})</option>)}</select>
        {plan && <><button onClick={() => ev.step(-1)} data-testid="ev-prev">◀ Stage</button><button onClick={() => ev.step(1)} data-testid="ev-next">Stage ▶</button>
          <label className="vml-chk">Follow stage clock <select value={st.follow} onChange={(e) => ev.setFollow(e.target.value as "off" | "prepare" | "take")} data-testid="ev-follow" aria-label="Follow the event stage clock"><option value="off">Off (buttons only)</option><option value="prepare">Prepare next visual</option><option value="take">Take on stage change</option></select></label>
          <label className="vml-chk"><input type="checkbox" checked={st.override} onChange={(e) => ev.setOverride(e.target.checked)} data-testid="ev-override" /> Manual override</label>
          {st.override && <button onClick={() => ev.returnToAutomation()} data-testid="ev-return">Return to automation</button>}</>}
      </div>
      {st.message && <p className="vml-msg" role="status">{st.message}</p>}
      {plans.length === 0 && <p className="vml-hint">No event plans yet — create one in Event Sets. Visuals are only prepared or taken when you press the stage buttons; plans are never changed, and no lighting or laser output is touched.</p>}
      <ul className="ev-stages">
        {stages.map((s, i) => {
          const v = ev.assignment(plan!.id, s.stageId); const bad = ev.check(v);
          return (
            <li key={s.stageId} className={`${st.active?.stageId === s.stageId ? "on" : ""} ${i === st.stageIndex ? "cur" : ""}`}>
              <span className="nm">{i + 1}. {s.name}</span>
              <select value={label(v)} onChange={(e) => { const [k, ...r] = e.target.value.split(":"); ev.assign(plan!.id, s.stageId, e.target.value ? { kind: k as "scene" | "playlist", ref: r.join(":") } : null); }} aria-label={`Visual for ${s.name}`} data-testid={`ev-assign-${i}`}>
                <option value="">— none —</option>
                <optgroup label="Scenes">{ls.scenes.map((x) => <option key={x.id} value={`scene:${x.id}`}>{x.name}</option>)}</optgroup>
                <optgroup label="Playlists">{ls.playlists.map((x) => <option key={x.id} value={`playlist:${x.id}`}>{x.name}</option>)}</optgroup>
              </select>
              {bad && <em className="warn">{bad}</em>}
              <button onClick={() => { ev.setStage(i); ev.activate(s.stageId, "prepare"); }} disabled={!v} data-testid={`ev-prepare-${i}`}>Prepare</button>
              <button onClick={() => { ev.setStage(i); ev.activate(s.stageId, "take"); }} disabled={!v}>Take</button>
            </li>
          );
        })}
      </ul>
    </Sec>
  );
}
