/**
 * Lighting → Fixtures & Patch → Patch (LUX-11), laid out as approved mockup 07: add-fixture wizard and groups on the
 * left; address map, patched list, calibration and inputs/outputs in the middle; hardware status on the right.
 * Same service calls as before. The mockup's quantity add, export, remap, test pattern and ping are in the backlog.
 */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useApp } from "../context";
import { addressRange, findDef, type PatchedFixture } from "../../lighting/fixtures";
import { CalibrationPanel } from "./LightingAdvancedPanels";
import { FixtureGroups, useLightingPerformance } from "./LightingPerformanceTab";
import { fixtureColours } from "./patchColours";

const OUTPUT_STATE: Record<string, string> = { disabled: "No output", connected: "Connected", disconnected: "Disconnected", sending: "Sending", error: "Error", unavailable: "Unavailable" };
const go = (view: string) => window.dispatchEvent(new CustomEvent("dbdj:lighting-tab", { detail: view }));

function Box({ title, children, className = "" }: { title: string; children: ReactNode; className?: string }) {
  return (
    <details className={`lx-panel lux-box ${className}`} open>
      <summary>{title}</summary>
      {children}
    </details>
  );
}

export function PatchView({ io }: { io: ReactNode }) {
  const app = useApp();
  const l = app.lighting;
  const lx = useLightingPerformance();
  const [, redraw] = useState(0);
  useEffect(() => {
    const offs = [l.on("config", () => redraw((n) => n + 1)), l.on("status", () => redraw((n) => n + 1))];
    return () => offs.forEach((off) => off());
  }, [l]);
  const cfg = l.getConfig();
  const universes = cfg.universes.map((u) => u.universe);
  const [defId, setDefId] = useState(l.defs[0].id);
  const def = l.defs.find((d) => d.id === defId)!;
  const [mode, setMode] = useState(def.modes[0].name);
  const modeDef = def.modes.find((m) => m.name === mode) ?? def.modes[0];
  const [universe, setUniverse] = useState(universes[0] ?? 1);
  const [name, setName] = useState("");
  const [address, setAddress] = useState<number>(1);
  const [editing, setEditing] = useState<string | null>(null);
  const [problem, setProblem] = useState<{ text: string; overlap?: PatchedFixture } | null>(null);
  const [mapU, setMapU] = useState(universes[0] ?? 1);
  const [highlight, setHighlight] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [identifyNote, setIdentifyNote] = useState<string | null>(null);

  // Suggest the next free address whenever the fixture type/mode/universe changes (not while editing).
  useEffect(() => {
    if (editing) return;
    setAddress(l.suggestAddress(universe, modeDef.channels.length) ?? 1);
  }, [l, universe, modeDef.channels.length, editing, cfg.fixtures.length]);

  const colours = fixtureColours(cfg.fixtures, (id) => !!findDef(l.defs, id)?.laser);
  const colour = (f: PatchedFixture) => colours.get(f.defId)!;
  const manufacturers = [...new Set(l.defs.map((d) => d.manufacturer))].sort((a, b) => a.localeCompare(b));
  const groups = lx.groups();
  const lit = groups.find((g) => g.id === highlight);
  const dim = (id: string) => (lit && !lit.fixtureIds.includes(id) ? " dim" : "");

  const pickDef = (id: string) => {
    setDefId(id);
    setMode(l.defs.find((d) => d.id === id)!.modes[0].name);
  };
  const reset = () => {
    setEditing(null);
    setName("");
    setProblem(null);
  };
  const save = (allowOverlap = false) => {
    const f: PatchedFixture = {
      id: editing ?? `fx-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      name: name.trim() || `${def.model} ${cfg.fixtures.filter((x) => x.defId === def.id).length + 1}`,
      defId: def.id,
      mode: modeDef.name,
      universe,
      address,
      channelCount: modeDef.channels.length,
    };
    const r = l.saveFixture(f, allowOverlap);
    if (r.ok) reset();
    else if (r.overlaps) setProblem({ text: `Addresses ${address}–${address + f.channelCount - 1} overlap ${r.overlaps.map((o) => `${o.name} (${addressRange(o).join("–")})`).join(", ")}.`, overlap: f });
    else setProblem({ text: r.error ?? "Can't save this fixture" });
  };
  const edit = (f: PatchedFixture) => {
    setEditing(f.id);
    setDefId(f.defId);
    setMode(f.mode);
    setUniverse(f.universe);
    setAddress(f.address);
    setName(f.name);
    setProblem(null);
    requestAnimationFrame(() => document.querySelector(".lux-patch3 .lux-side")?.scrollIntoView({ block: "nearest" }));
  };

  const mapUniverse = universes.includes(mapU) ? mapU : universes[0];
  const occ = useMemo(() => {
    const cells: PatchedFixture[][] = Array.from({ length: 513 }, () => []);
    for (const f of cfg.fixtures) if (f.universe === mapUniverse) for (let a = f.address; a < f.address + f.channelCount && a <= 512; a++) cells[a].push(f);
    return cells;
  }, [cfg.fixtures, mapUniverse]);
  const patched = occ.filter((c) => c.length > 0).length;
  const overlapping = occ.filter((c) => c.length > 1).length;

  /** One row of 32 addresses, split into runs that belong to the same fixture (or are free / overlapping). */
  const rows = Array.from({ length: 16 }, (_, r) => {
    const start = r * 32 + 1;
    const runs: { from: number; to: number; f: PatchedFixture | null; clash: boolean }[] = [];
    for (let a = start; a < start + 32; a++) {
      const c = occ[a];
      const f = c.length === 1 ? c[0] : null;
      const clash = c.length > 1;
      const last = runs[runs.length - 1];
      if (last && last.f === f && last.clash === clash && f) last.to = a;
      else runs.push({ from: a, to: a, f, clash });
    }
    return runs;
  });

  return (
    <div className="lux-patch3">
      <div className="lux-side">
        <Box title={editing ? "Edit fixture" : "Add fixture wizard"} className={editing ? "lux-editing" : ""}>
          {editing && (
            <div className="lux-edit-banner" role="status">
              <small>You are editing</small>
              <b>{cfg.fixtures.find((f) => f.id === editing)?.name}</b>
            </div>
          )}
          <h5>Manufacturer</h5>
          <div className="lux-pick" role="radiogroup" aria-label="Manufacturer">
            {manufacturers.map((m) => (
              <label key={m}><input type="radio" name="lux-maker" checked={def.manufacturer === m} onChange={() => pickDef(l.defs.find((d) => d.manufacturer === m)!.id)} /> {m}</label>
            ))}
          </div>
          <h5>Model</h5>
          <div className="lux-pick" role="radiogroup" aria-label="Model">
            {l.defs.filter((d) => d.manufacturer === def.manufacturer).map((d) => (
              <label key={d.id}><input type="radio" name="lux-model" checked={d.id === def.id} onChange={() => pickDef(d.id)} /> {d.model}</label>
            ))}
          </div>
          <h5>Mode</h5>
          <div className="lux-pick" role="radiogroup" aria-label="Mode">
            {def.modes.map((m) => (
              <label key={m.name}><input type="radio" name="lux-mode" checked={m.name === modeDef.name} onChange={() => setMode(m.name)} /> {m.name} <small>({m.channels.length} ch)</small></label>
            ))}
          </div>
          <label className="lux-field">Name<input value={name} placeholder={`${def.model} ${cfg.fixtures.filter((x) => x.defId === def.id).length + 1}`} onChange={(e) => setName(e.target.value)} /></label>
          <div className="lux-fields">
            <label className="lux-field">Start address<input type="number" min={1} max={512} value={address} onChange={(e) => setAddress(Math.max(1, Math.min(512, Number(e.target.value) || 1)))} /></label>
            <label className="lux-field">Universe<select value={universe} onChange={(e) => setUniverse(Number(e.target.value))}>{universes.map((u) => <option key={u} value={u}>{u}</option>)}</select></label>
          </div>
          <p className="hint">DMX {address}–{address + modeDef.channels.length - 1} · {modeDef.channels.map((c, i) => `${i + 1} ${c.name}`).join(" · ")}</p>
          {problem && (
            <div className="lx-warn">
              ⚠ {problem.text}
              {problem.overlap && <button className="tiny" onClick={() => save(true)}>Overlap anyway</button>}
            </div>
          )}
          <button className="lux-go" onClick={() => save(false)}>{editing ? "✓ Save changes" : "Add fixture to rig"}</button>
          {editing && <button className="lux-cancel" onClick={reset}>✕ Cancel editing</button>}
          <h5>Profile inspector</h5>
          <p className="hint">{l.defs.length} fixture profiles available. Import your own QLC+ definitions (.qxf).</p>
          <button onClick={() => go("fixtures/profiles")}>Profiles &amp; QLC+ import…</button>
        </Box>
        <Box title="Fixture groups">
          <div className="lux-groups">
            <button className={lit ? "" : "active"} onClick={() => setHighlight(null)}>All fixtures ({cfg.fixtures.length})</button>
            {groups.map((g) => (
              <button key={g.id} className={highlight === g.id ? "active" : ""} title="Highlight this group in the map and list" onClick={() => setHighlight(g.id)}>
                <span className="lux-swatch" style={{ background: g.colour }} /> {g.name} ({g.fixtureIds.length})
              </button>
            ))}
            <button className="lux-link" onClick={() => go("fixtures/groups")}>Manage groups ↓</button>
          </div>
        </Box>
      </div>

      <div className="lux-center">
        <section className="lx-panel">
          <h4>
            DMX ADDRESS MAP
            <span className="lux-universes">
              {universes.map((u) => (
                <button key={u} className={u === mapUniverse ? "active" : ""} aria-pressed={u === mapUniverse} onClick={() => setMapU(u)}>Universe {u}</button>
              ))}
            </span>
          </h4>
          <div className="lux-map" role="grid" aria-label={`DMX address map, universe ${mapUniverse}`}>
            {rows.map((runs, r) => (
              <div key={r} className="lux-map-row" role="row">
                {runs.map((run) => {
                  const span = run.to - run.from + 1;
                  const at = { gridColumn: `span ${span}` };
                  if (!run.f) return <div key={run.from} className={`lux-free${run.clash ? " clash" : ""}`} style={at} title={run.clash ? `${run.from}: ${occ[run.from].map((x) => x.name).join(" + ")} (overlap!)` : `${run.from}: free`}>{run.from}</div>;
                  const f = run.f;
                  return (
                    <button key={run.from} className={`lux-fx${dim(f.id)}${editing === f.id ? " sel" : ""}`} style={{ ...at, ["--c" as string]: colour(f) }} title={`${f.name}: DMX ${addressRange(f).join("–")} (click to edit)`} onClick={() => edit(f)}>
                      <span className="lux-nums" style={{ gridTemplateColumns: `repeat(${span}, 1fr)` }}>{Array.from({ length: span }, (_, i) => <i key={i}>{run.from + i}</i>)}</span>
                      <b>{f.name}</b>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
          <p className="hint">{patched} of 512 channels patched · {overlapping} overlapping · {512 - patched} available</p>
        </section>

        {identifyNote && <p className="lx-warn" role="status">{identifyNote}</p>}
        <section className="lx-panel lux-list">
          <h4>PATCHED FIXTURES ({cfg.fixtures.length})</h4>
          <table className="lx-table">
            <thead><tr><th>ID</th><th>Status</th><th>Fixture name</th><th>Model</th><th>Universe</th><th>DMX range</th><th>Ch</th><th>Pan / tilt invert</th><th>Actions</th></tr></thead>
            <tbody>
              {cfg.fixtures.map((f, i) => {
                const d = findDef(l.defs, f.defId);
                const cal = lx.config.movement?.[f.id];
                const head = lx.movingHeads().some((h) => h.id === f.id);
                const out = cfg.universes.find((u) => u.universe === f.universe);
                return (
                  <tr key={f.id} className={`${editing === f.id ? "sel" : ""}${dim(f.id)}`}>
                    <td className="mono">{String(i + 1).padStart(2, "0")}</td>
                    <td title="Patched in the app. DMX has no reply, so the app cannot tell whether the fixture is working.">{!out || out.output === "none" ? "No output" : OUTPUT_STATE[l.statusOf(f.universe).output]}</td>
                    <td>
                      <span className="lx-swatch" style={{ background: colour(f) }} /> <b>{f.name}</b>
                      {d?.laser && <span className="lx-badge laser">LASER</span>}
                      {d?.placeholder && <span className="lx-badge todo">NEEDS DEFINITION</span>}
                      {f.modifiers?.some((m) => m.curve === "invert") && <span className="lx-badge" title="Inverted channel(s), as in QLC+">INV</span>}
                      {lx.fixture(f.id)?.warnings.filter((w) => !w.includes("has no output")).map((w) => <small key={w} className="lux-row-warn">⚠ {w}</small>)}
                    </td>
                    <td>{d?.model ?? f.defId}<small className="lux-sub">{d?.manufacturer ?? "?"} · {f.mode}</small></td>
                    <td>{f.universe}</td>
                    <td className="mono">{addressRange(f).join("–")}</td>
                    <td>{f.channelCount}</td>
                    <td className="hint">{head ? `Pan ${cal?.invertPan ? "inverted" : "normal"} / Tilt ${cal?.invertTilt ? "inverted" : "normal"}` : "—"}</td>
                    <td className="row-actions">
                      <button className={`tiny${lx.identifying() === f.id ? " lit" : ""}`} title="Highlight this fixture (reaches the real light only while output is armed)" onClick={() => setIdentifyNote(lx.identify(lx.identifying() === f.id ? null : f.id))}>{lx.identifying() === f.id ? "Stop" : "Identify"}</button>
                      <button className="tiny" onClick={() => edit(f)}>Edit</button>
                      <button className="tiny" onClick={() => l.removeFixture(f.id)}>Remove</button>
                    </td>
                  </tr>
                );
              })}
              {cfg.fixtures.length === 0 && <tr><td colSpan={9} className="hint">No fixtures yet. Pick one in the wizard and add it.</td></tr>}
            </tbody>
          </table>
        </section>

        <div className="lux-section lux-groups-section" data-lux-section="groups"><FixtureGroups lx={lx} /></div>
        <div className="lux-section" data-lux-section="calibration"><CalibrationPanel lx={lx} /></div>
        <div className="lux-section" data-lux-section="io"><Box title="Inputs &amp; outputs">{io}</Box></div>
      </div>

      <div className="lux-side lux-right">
        <Box title="Hardware diagnostics &amp; status">
          <h5>Master blackout</h5>
          <button className={`lx-blackout ${l.engine.isBlackout() ? "on" : ""}`} onClick={() => app.bus.send("lighting.blackout")}>BLACKOUT</button>
          <h5>Master reset</h5>
          <button className="lx-reset-all" onClick={() => setNote(app.resetLighting())}>RESET ALL</button>
          {note && <p className="hint" role="status">{note}</p>}
          <h5>Diagnostic status</h5>
          {cfg.universes.map((u) => {
            const count = new Set(cfg.fixtures.filter((f) => f.universe === u.universe).flatMap((f) => Array.from({ length: f.channelCount }, (_, i) => f.address + i))).size;
            return (
              <p key={u.universe} className="lux-diag">
                <b>Universe {u.universe}</b>
                <span>{count}/512 channels</span>
                <span>{u.output === "none" ? "No output" : `${u.output} · ${OUTPUT_STATE[l.statusOf(u.universe).output]}`}</span>
              </p>
            );
          })}
          <p className="hint">“Sending” does not prove a fixture received anything.</p>
          <button onClick={() => go("fixtures/diagnostics")}>Diagnostics…</button>
        </Box>
      </div>
    </div>
  );
}
