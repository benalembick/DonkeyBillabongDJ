import { useEffect, useReducer, useState } from "react";
import { useApp } from "./context";
import { FX_KEYS, FX_TARGETS, zoneOverlaps, type FxTargetKind, type Zone, type ZoneRole } from "../performance-keys/fx/zones";
import type { Curve, Macro, MacroTarget, ReleaseMode } from "../performance-keys/fx/macros";
import { noteName } from "../performance-keys";

const box: React.CSSProperties = { border: "1px solid var(--border, #444)", borderRadius: 6, padding: 10, marginBottom: 10 };
function useTick(sub: (cb: () => void) => () => void): void {
  const [, tick] = useReducer((x: number) => x + 1, 0);
  useEffect(() => { const id = setInterval(tick, 300); const off = sub(() => tick()); return () => { clearInterval(id); off(); }; }, [sub]);
}

/** Split profiles: divide the keys into zones that play, stay silent, or become DJ effect keys. */
export function ZonesPanel() {
  const { zones: z } = useApp();
  useTick(() => () => undefined);
  const [name, setName] = useState("");
  const act = z.active(); const cur = z.current();
  const editable = !act.factory;
  const patch = (i: number, p: Partial<Zone>) => { z.update(cur.map((x, j) => (j === i ? { ...x, ...p } : x))); };
  return (
    <div style={box} aria-label="Keyboard zones">
      <div style={{ display: "flex", gap: 10, alignItems: "baseline", flexWrap: "wrap" }}>
        <b>Keyboard zones and DJ FX keys</b>
        <select value={z.activeId()} onChange={(e) => z.select(e.target.value)} aria-label="Split profile">{z.all().map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        {editable && <button onClick={() => z.remove(act.id)}>Delete</button>}
      </div>
      <p className="hint" style={{ margin: "4px 0" }}>FX keys press the existing deck effect buttons while held and let go when you do. Panic releases them all. Effects act on the deck chosen for the zone.</p>
      {cur.length === 0 && <p className="hint">The whole keyboard plays notes. Pick a split above, or save one below to edit.</p>}
      {cur.map((c, i) => (
        <div key={c.id + i} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", padding: "4px 0", borderTop: "1px solid rgba(128,128,128,.25)" }}>
          <b style={{ minWidth: 90 }}>{c.name}</b><span className="hint">{noteName(c.lo)}–{noteName(c.hi)}</span>
          <select disabled={!editable} value={c.role} onChange={(e) => patch(i, { role: e.target.value as ZoneRole })}><option value="play">Plays notes</option><option value="fx">DJ effects</option><option value="off">Silent</option></select>
          {c.role === "play" && <><label>Octave <input type="number" min={-3} max={3} disabled={!editable} value={c.octave} onChange={(e) => patch(i, { octave: Number(e.target.value) })} style={{ width: 50 }} /></label>
            <label><input type="checkbox" disabled={!editable} checked={c.smart} onChange={(e) => patch(i, { smart: e.target.checked })} /> Use Smart Play</label></>}
          {c.role === "fx" && <><select disabled={!editable} value={c.fxTarget} onChange={(e) => patch(i, { fxTarget: e.target.value as FxTargetKind })} aria-label="Effect target">{FX_TARGETS.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</select>
            <span className="hint">{c.fx.map((f) => FX_KEYS.find((k) => k.id === f)?.label ?? f).join(" · ")}</span></>}
        </div>
      ))}
      {zoneOverlaps(cur).map((m, i) => <p key={i} role="alert" style={{ color: "#e0b050", margin: "4px 0" }}>⚠ {m}</p>)}
      <div style={{ display: "flex", gap: 6, marginTop: 6 }}><input placeholder="Name for a copy to edit" value={name} onChange={(e) => setName(e.target.value)} /><button onClick={() => { z.saveAs(name || `${act.name} (mine)`, cur); setName(""); }}>Save a copy</button></div>
    </div>
  );
}

const CURVES: Curve[] = ["linear", "ease-in", "ease-out", "s"];
const PK_PARAMS = ["pk.filter.cutoff", "pk.filter.resonance", "pk.attack", "pk.release", "pk.reverb", "pk.delay", "pk.fx.mix", "pk.arp.rate", "pk.volume"];

/** Macros: one control moves several things together, with ranges, curves, smoothing and staged actions. */
export function MacrosPanel() {
  const { macros: m, wheelMacro: wheel, performanceKeys: pk } = useApp();
  useTick((cb) => m.on(cb));
  const [open, setOpen] = useState<string | null>(null);
  const wheelId = wheel.get();
  const edit = (mac: Macro, fn: (x: Macro) => void) => { const c = JSON.parse(JSON.stringify(mac)) as Macro; fn(c); m.save(c); };
  return (
    <div style={box} aria-label="Performance macros">
      <div style={{ display: "flex", gap: 10, alignItems: "baseline", flexWrap: "wrap" }}>
        <b>Performance macros</b>
        <label>Modulation wheel drives{" "}<select value={wheelId ?? ""} onChange={(e) => wheel.set(e.target.value || null)}><option value="">Nothing</option>{m.list().map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
        <button onClick={() => { for (const x of m.list()) m.release(x.id); }}>Release all</button>
      </div>
      <p className="hint" style={{ margin: "4px 0" }}>A macro only acts while its slider is up. When it comes back to zero (or on Panic) everything it moved goes back to where it was.{wheelId ? ` The mod wheel (${Math.round((pk.getParam("pk.mod") ?? 0) * 100)}%) drives “${m.get(wheelId)?.name}”.` : ""}</p>
      {m.conflicts().length > 0 && <p role="status" className="hint">{m.conflicts().slice(-1)[0]}</p>}
      {m.list().map((x) => (
        <div key={x.id} style={{ borderTop: "1px solid rgba(128,128,128,.25)", padding: "6px 0" }}>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <b style={{ minWidth: 100 }}>{x.name}</b>
            <input type="range" min={0} max={1} step={0.01} value={m.amountOf(x.id)} onChange={(e) => m.set(x.id, Number(e.target.value))} aria-label={`${x.name} amount`} style={{ width: 200 }} />
            <button onClick={() => m.trigger(x.id)} title="Fire every stage now">Fire stages</button>
            <button onClick={() => setOpen(open === x.id ? null : x.id)}>{open === x.id ? "Close" : "Edit"}</button>
            {m.isActive(x.id) && <span className="hint">● active</span>}
          </div>
          <div className="hint">{x.description}</div>
          {open === x.id && (
            <div style={{ marginTop: 6 }}>
              {x.factory && <p className="hint">Built-in macros are copied before they are edited. <button onClick={() => { const d = m.duplicate(x.id); if (d) setOpen(d.id); }}>Make an editable copy</button></p>}
              {!x.factory && <>
                <label>Name <input value={x.name} onChange={(e) => edit(x, (c) => { c.name = e.target.value; })} /></label>{" "}
                <label>When released <select value={x.release} onChange={(e) => edit(x, (c) => { c.release = e.target.value as ReleaseMode; })}><option value="restore">Restore what it moved</option><option value="hold">Leave where it is</option></select></label>{" "}
                <label>Dead zone <input type="range" min={0} max={0.3} step={0.01} value={x.activateAbove} onChange={(e) => edit(x, (c) => { c.activateAbove = Number(e.target.value); })} /></label>
                {x.targets.map((t, i) => (
                  <div key={i} style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", marginTop: 4 }}>
                    <select value={t.target} onChange={(e) => edit(x, (c) => { c.targets[i]!.target = e.target.value; })}>{PK_PARAMS.map((p) => <option key={p} value={p}>{p}</option>)}{!PK_PARAMS.includes(t.target) && <option value={t.target}>{t.target}</option>}</select>
                    <label>from <input type="number" min={0} max={1} step={0.05} value={t.min} onChange={(e) => edit(x, (c) => { c.targets[i]!.min = Number(e.target.value); })} style={{ width: 60 }} /></label>
                    <label>to <input type="number" min={0} max={1} step={0.05} value={t.max} onChange={(e) => edit(x, (c) => { c.targets[i]!.max = Number(e.target.value); })} style={{ width: 60 }} /></label>
                    <select value={t.curve} onChange={(e) => edit(x, (c) => { c.targets[i]!.curve = e.target.value as MacroTarget["curve"]; })}>{CURVES.map((cv) => <option key={cv}>{cv}</option>)}</select>
                    <label><input type="checkbox" checked={t.invert} onChange={(e) => edit(x, (c) => { c.targets[i]!.invert = e.target.checked; })} /> invert</label>
                    <label>smooth {t.smoothing} ms <input type="range" min={0} max={1000} step={10} value={t.smoothing} onChange={(e) => edit(x, (c) => { c.targets[i]!.smoothing = Number(e.target.value); })} /></label>
                    <button onClick={() => edit(x, (c) => { c.targets.splice(i, 1); })}>Remove</button>
                  </div>
                ))}
                <button style={{ marginTop: 4 }} onClick={() => edit(x, (c) => { c.targets.push({ target: "pk.reverb", min: 0, max: 1, curve: "linear", invert: false, smoothing: 80, rest: 0 }); })}>Add a parameter</button>
                {x.stages.map((s) => <div key={s.id} className="hint">At {Math.round(s.at * 100)}%: {s.label}{s.quant !== "none" ? ` (next ${s.quant})` : ""}</div>)}
                <div><button onClick={() => m.remove(x.id)}>Delete this macro</button></div>
              </>}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
