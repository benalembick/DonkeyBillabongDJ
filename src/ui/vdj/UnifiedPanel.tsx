/** Unified Show Control: link the VDJ Program picture to the physical DMX lights (colour sync, regions, combined scenes). Never arms output. */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useApp } from "../context";
import { Sec, SecNav } from "./StudioSection";
import { AcceptanceRegisterPanel } from "./AcceptanceRegisterPanel";
import { HardwareWizard } from "./HardwareWizard";
import { ColourTracePanel } from "./ColourTracePanel";
import type { UnifiedControl } from "../../unified/UnifiedControl";
import type { Region } from "../../unified/regions";
import { MAP_PRESETS } from "../../unified/regions";
import { SYNC_PROFILES, type SyncConfig, type SyncMode, type SyncProfileId } from "../../unified/colourSync";
import { hexToRgb } from "../../unified/colour";

const MODES: { id: SyncMode; label: string; hint: string }[] = [
  { id: "follow", label: "Follow the picture", hint: "Each lamp shows the colour of its screen region." },
  { id: "palette", label: "Snap to a palette", hint: "The picture's brightness and hue pick the nearest colour of your palette." },
  { id: "complement", label: "Complementary", hint: "The opposite hue to the picture." },
  { id: "analogous", label: "Analogous", hint: "A neighbouring hue (+30°)." },
  { id: "triad", label: "Triad", hint: "Hue +120°." },
];

function useU(u: UnifiedControl) { return useSyncExternalStore(u.subscribe, u.getState); }
const Slider = ({ label, value, min, max, step, unit, onChange, testid }: { label: string; value: number; min: number; max: number; step: number; unit?: string; onChange: (v: number) => void; testid?: string }) => (
  <label className="vml-num"><span>{label}</span><input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} aria-label={label} data-testid={testid} /><output>{Number.isInteger(step) ? value : value.toFixed(2)}{unit ?? ""}</output></label>
);

export function UnifiedPanel() {
  const app = useApp(); const u = app.unified; const st = useU(u);
  const lx = app.lightingPerformance;
  const fixtures = lx.fixtures(); const groups = lx.groups();
  const colourFx = fixtures.filter((f) => f.canColour && f.type !== "laser");
  const cfg = st.doc.sync; const live = u.sync.config;
  const set = (p: Partial<SyncConfig>) => u.setSync(p);
  const map = st.activeMap;
  const regionOf = useMemo(() => { const m = new Map<string, string>(); for (const r of map?.regions ?? []) for (const t of r.targets) { if (t.kind === "fixture") m.set(t.id, r.name); else for (const id of groups.find((g) => g.id === t.id)?.fixtureIds ?? []) if (!m.has(id)) m.set(id, r.name); } return m; }, [map, groups]);
  const s = st.status;
  const chip = (cls: string, text: string, title?: string) => <span className={`un-chip ${cls}`} title={title}>{text}</span>;
  return (
    <div className="un" data-testid="unified-root">
      <SecNav items={[{ id: "u-status", icon: "⛨", label: "Status" }, { id: "u-sync", icon: "◐", label: "Colour sync" }, { id: "u-regions", icon: "▦", label: "Regions" }, { id: "u-fixtures", icon: "◉", label: "Fixtures" }, { id: "u-stage", icon: "⌂", label: "Stage preview" }, { id: "u-scenes", icon: "★", label: "Scenes" }, { id: "u-hw", icon: "⚡", label: "Hardware" }]} />

      <Sec id="u-status" icon="⛨" title="Status & safety" hint={st.armed ? "output ARMED" : "simulation only"} testid="un-status">
        <div className="un-chips">
          {st.armed ? chip("warn", "DMX output ARMED", "Lighting is transmitting to your interfaces. Arming is done in Lighting → Fixtures & Patch → Inputs & Outputs, never here.") : chip("ok", "DMX output DISARMED — simulation", "Nothing is transmitted. The Virtual Stage and fixtures below show what would be sent.")}
          {st.visualBlackout || st.lightingBlackout ? chip("bad", `BLACKOUT${st.visualBlackout ? " visuals" : ""}${st.lightingBlackout ? " lighting" : ""}`) : chip("ok", "No blackout")}
          {chip(live.enabled ? "on" : "off", live.enabled ? "Colour sync ON" : "Colour sync off")}
        </div>
        <div className="row">
          <button className="vdj-blackout" onClick={() => u.blackoutAll()} data-testid="un-blackout" title="Blackout visuals and lighting together. Always wins over colour sync.">BLACKOUT ALL</button>
          {(() => { const on = st.visualBlackout || st.lightingBlackout; return <span className={`un-bo-state ${on ? "on" : "off"}`} role="status" data-testid="un-bo-state" title={on ? "Blackout is active. Press Restore to bring the output back." : "No blackout active"}><i aria-hidden />{on ? `BLACKOUT ON${st.visualBlackout && st.lightingBlackout ? "" : st.visualBlackout ? " · visuals" : " · lighting"}` : "BLACKOUT OFF"}</span>; })()}
          <button onClick={() => { const r = u.restoreAll(); if (!r.ok && r.reason) alert(r.reason); }} disabled={!st.visualBlackout && !st.lightingBlackout} data-testid="un-restore" title="Restore visuals. Lighting is restored only if this link blacked it out.">Restore</button>
          <label className="vml-chk"><input type="checkbox" checked={st.doc.linkBlackout} onChange={(e) => u.setLinkBlackout(e.target.checked)} data-testid="un-link-bo" /> Link blackout (either side blacks out both)</label>
        </div>
        <p className="vml-hint">Colour sync only changes lighting <b>looks</b>. It never arms the output, never clears a blackout, and every lighting guard (rapid-flash limit, maximum output, grand master) still applies. Lasers are never driven.</p>
        {st.message && <p className="vml-msg" role="status" data-testid="un-message">{st.message}</p>}
      </Sec>

      <Sec id="u-sync" icon="◐" title="Automatic colour matching" hint={live.enabled ? s.message : "visual → lighting"} testid="un-sync">
        <div className="row">
          <button className={`un-sync-btn ${live.enabled ? "on live" : "off"}`} onClick={() => set({ enabled: !live.enabled })} aria-pressed={live.enabled} data-testid="un-sync-toggle">{live.enabled ? "■ Stop colour sync" : "▶ Start colour sync"}</button>
          <span className={`un-sync-state ${live.enabled ? "on" : "off"}`} role="status" data-testid="un-sync-state"><i aria-hidden />{live.enabled ? "SYNC ON" : "SYNC OFF"}</span>
          <span className="vml-hint" data-testid="un-sync-msg">{s.message}</span>
        </div>
        <label className="vml-sel"><span>Mode</span><select value={cfg.mode} onChange={(e) => set({ mode: e.target.value as SyncMode })} data-testid="un-mode">{MODES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select></label>
        <p className="vml-hint">{MODES.find((m) => m.id === cfg.mode)?.hint}</p>
        <label className="vml-sel"><span>Sampling</span><select value={cfg.sampling} onChange={(e) => set({ sampling: e.target.value as SyncConfig["sampling"] })} data-testid="un-sampling"><option value="average">Average colour</option><option value="dominant">Dominant colour</option><option value="vibrant">Most colourful</option></select></label>
        <label className="vml-sel"><span>Response profile</span><select value={cfg.profile} onChange={(e) => set({ profile: e.target.value as SyncProfileId })} data-testid="un-profile">{(Object.keys(SYNC_PROFILES) as (keyof typeof SYNC_PROFILES)[]).map((k) => <option key={k} value={k}>{SYNC_PROFILES[k].label}</option>)}<option value="custom">Custom</option></select></label>
        <p className="vml-hint">{cfg.profile === "custom" ? "Custom: you changed one of the response values below." : SYNC_PROFILES[cfg.profile as keyof typeof SYNC_PROFILES]?.hint}</p>
        <p className="vml-hint" data-testid="un-timing">{(() => { const tm = u.sync.timing(); return `Measured: sample age ${tm.sampleAgeMs ?? "—"} ms · interval ${tm.intervalMs} ms · processing ${tm.processMs} ms. Estimated software response (model, not the lights): ~${tm.estimatedMs} ms. Beat and bar triggers use the musical event bus, not these samples.`; })()}</p>
        <Slider label="Response" value={cfg.responseHz} min={1} max={20} step={1} unit=" Hz" onChange={(v) => set({ responseHz: v })} testid="un-hz" />
        <Slider label="Attack" value={cfg.attackMs} min={20} max={2000} step={10} unit=" ms" onChange={(v) => set({ attackMs: v })} testid="un-attack" />
        <Slider label="Release" value={cfg.releaseMs} min={20} max={4000} step={10} unit=" ms" onChange={(v) => set({ releaseMs: v })} testid="un-release" />
        <Slider label="Ignore changes smaller than" value={cfg.minChange} min={0} max={30} step={1} onChange={(v) => set({ minChange: v })} testid="un-minchange" />
        <Slider label="Hold each colour for" value={cfg.holdMs} min={0} max={3000} step={50} unit=" ms" onChange={(v) => set({ holdMs: v })} testid="un-hold" />
        <Slider label="Intensity" value={cfg.intensity} min={0} max={1} step={0.01} onChange={(v) => set({ intensity: v })} testid="un-intensity" />
        <Slider label="Saturation" value={cfg.saturation} min={0} max={2} step={0.05} onChange={(v) => set({ saturation: v })} testid="un-sat" />
        <Slider label="Minimum level" value={cfg.minLevel} min={0} max={1} step={0.01} onChange={(v) => set({ minLevel: v })} />
        <Slider label="Maximum level" value={cfg.maxLevel} min={0} max={1} step={0.01} onChange={(v) => set({ maxLevel: v })} />
        <label className="vml-chk" title="Lights under sound-to-light normally ignore the picture. Tick this to take only their colour from the VDJ picture; sound-to-light keeps their intensity, strobe and on/off. Works for lights that have their own dimmer channel."><input type="checkbox" checked={cfg.colourOnSound} onChange={(e) => set({ colourOnSound: e.target.checked })} data-testid="un-colour-on-sound" /> VDJ controls colour only on sound-to-light lights (sound keeps intensity, strobe and on/off)</label>
        <label className="vml-chk"><input type="checkbox" checked={cfg.gentle} onChange={(e) => set({ gentle: e.target.checked })} data-testid="un-gentle" /> Gentle (never faster than ~120 ms, so lights can’t flash with a hard cut)</label>
        <PaletteBox u={u} st={st} />
      </Sec>

      <Sec id="u-regions" icon="▦" title="Screen regions → fixtures" hint={map ? `${map.name} · ${map.regions.length}` : "none yet"} testid="un-regions">
        <div className="row un-presets">
          {MAP_PRESETS.map((p) => <button key={p.id} onClick={() => u.addPreset(p.id, true)} title={u.presetResetsActive(p.id) ? `Reset the areas to ${p.label}. Your assigned lights stay.` : `New map: ${p.label}, fixtures spread in rig order`} data-testid={`un-preset-${p.id}`}>{p.label}</button>)}
        </div>
        {st.doc.maps.length > 0 && (
          <div className="row">
            <select value={st.doc.activeMapId ?? ""} onChange={(e) => u.selectMap(e.target.value || null)} aria-label="Region map" data-testid="un-map-select">{st.doc.maps.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
            {map && <><button onClick={() => u.reassignMap(map.id)} title="Spread all colour fixtures over the regions again, in rig order">Auto-assign</button><button onClick={() => u.addRegion(map.id)}>+ Region</button><button onClick={() => u.deleteMap(map.id)}>Delete map</button></>}
          </div>
        )}
        {colourFx.length === 0 && <p className="vml-msg warn">No colour-capable fixtures are patched yet. Patch fixtures in Lighting → Fixtures & Patch.</p>}
        {map ? <RegionEditor u={u} /> : <p className="vml-hint">Pick a layout above. Fixtures are spread over the regions in rig order (universe, address); then drag the boxes over the picture and tick which lights each region drives.</p>}
      </Sec>

      <Sec id="u-fixtures" icon="◉" title="Fixtures" count={colourFx.length} hint={`${s.driven} driven`} testid="un-fixtures">
        <table className="un-table"><tbody>
          {fixtures.map((f) => {
            const hex = st.fixtureColours[f.id]; const skipped = s.skipped.find((x) => x.id === f.id);
            return (<tr key={f.id} data-testid="un-fixture"><td><span className="un-sw" style={{ background: hex ?? "#1b2330" }} /></td><td>{f.name}<small> {f.type} · U{f.universe}.{f.address}</small></td><td>{regionOf.get(f.id) ?? <em>—</em>}</td><td>{f.type === "laser" ? "never driven" : skipped ? skipped.reason : !f.canColour ? "no colour channels" : hex ? (s.soundColour.includes(f.id) ? "colour from VDJ · intensity from sound" : "synced") : ""}</td></tr>);
          })}
          {fixtures.length === 0 && <tr><td className="vml-hint">No fixtures patched. Open Lighting → Fixtures & Patch to patch your lights.</td></tr>}
        </tbody></table>
      </Sec>

      <Sec id="u-stage" icon="⌂" title="Combined preview (Virtual Stage)" hint="what would be sent" testid="un-stage">
        <StagePreview u={u} />
        <p className="vml-hint">The same colours appear on the 3D Virtual Stage (Lighting → Virtual Stage), because it reads the lighting engine’s output. This works with the output disarmed.</p>
      </Sec>

      <Sec id="u-scenes" icon="★" title="Combined scenes" count={st.doc.scenes.length} testid="un-scenes"><Scenes u={u} /></Sec>

      <Sec id="u-dir" icon="⇄" title="Direction: lighting ↔ visual" defaultOpen={false} testid="un-dir-sec"><Direction u={u} /></Sec>

      <Sec id="u-auto" icon="✦" title="Intelligent automation" defaultOpen={false} testid="un-auto-sec"><Automation u={u} /></Sec>

      <Sec id="u-rules" icon="♪" title="Musical rules" count={st.doc.rules.length} defaultOpen={false} testid="un-rules-sec"><Rules u={u} /></Sec>

      <Sec id="u-ready" icon="✔" title="Setup wizard & readiness" count={u.readinessChecks().filter((c) => c.level !== "ok").length} defaultOpen={false} testid="un-ready-sec"><Readiness u={u} /></Sec>

      <Sec id="u-hw" icon="⚡" title="Physical output readiness" defaultOpen={false} testid="un-hw"><Hardware u={u} /></Sec>

      <Sec id="u-wiz" icon="✚" title="Physical DMX test wizard" hint="supervised · never arms" defaultOpen={false} testid="un-wiz"><HardwareWizard u={u} /></Sec>

      <Sec id="u-trace" icon="◈" title="Colour trace & colour tests" hint="find where a wrong colour comes from · never arms" defaultOpen={false} testid="un-trace-sec"><ColourTracePanel u={u} /></Sec>

      <Sec id="u-acc" icon="☑" title="Hardware acceptance register" defaultOpen={false} testid="un-acc"><AcceptanceRegisterPanel /></Sec>
    </div>
  );
}

function PaletteBox({ u, st }: { u: UnifiedControl; st: ReturnType<UnifiedControl["getState"]> }) {
  const [name, setName] = useState("");
  useEffect(() => u.watch(true), [u]);
  return (
    <div className="un-pal" data-testid="un-palettes">
      <div className="un-sws">{st.doc.sync.palette.map((h, i) => <span key={i} className="un-sw" style={{ background: h }} title={h} />)}{!st.doc.sync.palette.length && <small className="vml-hint">No palette set (used by “Snap to a palette”).</small>}</div>
      <div className="row">
        <button onClick={() => u.setSync({ palette: u.paletteFromPicture(5) })} title="Take the dominant colours of the current Program picture" data-testid="un-pal-capture">Palette from picture</button>
        <input placeholder="Palette name" value={name} onChange={(e) => setName(e.target.value)} aria-label="Palette name" />
        <button disabled={!st.doc.sync.palette.length} onClick={() => { u.savePalette(name || "Palette", st.doc.sync.palette); setName(""); }} data-testid="un-pal-save">Save</button>
        {st.doc.palettes.length > 0 && <select value="" onChange={(e) => e.target.value && u.usePalette(e.target.value)} aria-label="Shared palettes" data-testid="un-pal-use"><option value="">Shared palettes…</option>{st.doc.palettes.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.colours.length})</option>)}</select>}
      </div>
    </div>
  );
}

type Drag = { id: string; kind: "move" | "size"; sx: number; sy: number; r0: Region };
function RegionEditor({ u }: { u: UnifiedControl }) {
  const app = useApp(); const st = useU(u); const map = st.activeMap!;
  const cv = useRef<HTMLCanvasElement>(null); const box = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null); const [local, setLocal] = useState<Record<string, Region>>({});
  const lx = app.lightingPerformance; const groups = lx.groups(); const fixtures = lx.fixtures().filter((f) => f.canColour && f.type !== "laser");
  useEffect(() => u.watch(true), [u]);
  useEffect(() => { const f = u.lastFrame, c = cv.current; if (!f || !c) return; const g = c.getContext("2d"); if (!g) return; const img = g.createImageData(f.w, f.h); img.data.set(f.data); g.putImageData(img, 0, 0); });
  const live = new Map(st.regionColours.map((r) => [r.regionId, r.hex]));
  const regions = map.regions.map((r) => local[r.id] ?? r);
  const move = (e: React.PointerEvent) => { if (!drag || !box.current) return; const b = box.current.getBoundingClientRect(); const dx = (e.clientX - drag.sx) / b.width, dy = (e.clientY - drag.sy) / b.height; const r0 = drag.r0; const next = drag.kind === "move" ? { ...r0, x: Math.max(0, Math.min(1 - r0.w, r0.x + dx)), y: Math.max(0, Math.min(1 - r0.h, r0.y + dy)) } : { ...r0, w: Math.max(0.05, Math.min(1 - r0.x, r0.w + dx)), h: Math.max(0.05, Math.min(1 - r0.y, r0.h + dy)) }; setLocal({ ...local, [drag.id]: next }); };
  const up = () => { if (drag) { const r = local[drag.id]; if (r) u.updateRegion(map.id, drag.id, { x: r.x, y: r.y, w: r.w, h: r.h }); } setDrag(null); setLocal({}); };
  const toggle = (r: Region, kind: "fixture" | "group", id: string) => {
    const has = r.targets.some((t) => t.kind === kind && t.id === id);
    if (!has) for (const o of map.regions) if (o.id !== r.id && o.targets.some((t) => t.kind === kind && t.id === id)) u.updateRegion(map.id, o.id, { targets: o.targets.filter((t) => !(t.kind === kind && t.id === id)) });
    u.updateRegion(map.id, r.id, { targets: has ? r.targets.filter((t) => !(t.kind === kind && t.id === id)) : [...r.targets, { kind, id }] });
  };
  return (
    <div className="un-regions">
      <div className="un-pic" ref={box} onPointerMove={move} onPointerUp={up} onPointerLeave={up} data-testid="un-pic">
        <canvas ref={cv} width={64} height={36} aria-label="Program picture used for colour sampling" />
        {regions.map((r) => (
          <div key={r.id} className="un-rg" data-testid="un-region" style={{ left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%`, borderColor: live.get(r.id) ?? "#5aa9ff" }}
            onPointerDown={(e) => { e.preventDefault(); (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); setDrag({ id: r.id, kind: "move", sx: e.clientX, sy: e.clientY, r0: r }); }}>
            <span className="un-rg-l">{r.name}</span><span className="un-sw un-rg-c" style={{ background: live.get(r.id) ?? "#000" }} />
            <i className="un-rg-h" onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); setDrag({ id: r.id, kind: "size", sx: e.clientX, sy: e.clientY, r0: r }); }} />
          </div>
        ))}
      </div>
      <ul className="un-rlist">
        {map.regions.map((r) => (
          <li key={r.id} data-testid="un-region-row">
            <div className="row"><span className="un-sw" style={{ background: live.get(r.id) ?? "#000" }} /><input value={r.name} onChange={(e) => u.updateRegion(map.id, r.id, { name: e.target.value })} aria-label="Region name" />
              <small>{r.targets.length} target(s)</small>{map.regions.length > 1 && <button onClick={() => u.removeRegion(map.id, r.id)} title="Remove region">×</button>}</div>
            <details><summary>Lights for this region</summary>
              <div className="un-targets">
                {groups.map((g) => <label key={g.id} className="vml-chk"><input type="checkbox" checked={r.targets.some((t) => t.kind === "group" && t.id === g.id)} onChange={() => toggle(r, "group", g.id)} data-testid={`un-tg-${g.id}`} /> ▦ {g.name}</label>)}
                {fixtures.map((f) => <label key={f.id} className="vml-chk"><input type="checkbox" checked={r.targets.some((t) => t.kind === "fixture" && t.id === f.id)} onChange={() => toggle(r, "fixture", f.id)} data-testid={`un-tf-${f.id}`} /> {f.name}</label>)}
              </div>
            </details>
          </li>
        ))}
      </ul>
    </div>
  );
}

function StagePreview({ u }: { u: UnifiedControl }) {
  const app = useApp(); const st = useU(u); const cv = useRef<HTMLCanvasElement>(null);
  useEffect(() => u.watch(true), [u]);
  useEffect(() => {
    const c = cv.current; const g = c?.getContext("2d"); if (!c || !g) return;
    const W = c.width, H = c.height; g.fillStyle = "#0b0f16"; g.fillRect(0, 0, W, H);
    const f = u.lastFrame; const sw = Math.round(W * 0.5), sh = Math.round(sw * 9 / 16), sx = (W - sw) / 2;
    if (f) { const t = document.createElement("canvas"); t.width = f.w; t.height = f.h; const tg = t.getContext("2d"); if (tg) { const img = tg.createImageData(f.w, f.h); img.data.set(f.data); tg.putImageData(img, 0, 0); g.imageSmoothingEnabled = true; g.drawImage(t, sx, 6, sw, sh); } }
    g.strokeStyle = "#3a4a63"; g.strokeRect(sx, 6, sw, sh);
    const fx = app.virtualStage.renderState();
    const items: { name: string; x: number; y: number; colour: string; level: number }[] = [];
    if (fx.length) { const xs = fx.map((x) => x.position.x), zs = fx.map((x) => x.position.z); const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs); for (const x of fx) items.push({ name: x.name, colour: x.colour, level: x.brightness, x: 30 + ((x.position.x - x0) / Math.max(0.001, x1 - x0)) * (W - 60), y: sh + 44 + ((x.position.z - z0) / Math.max(0.001, z1 - z0)) * (H - sh - 74) }); }
    for (const it of items) {
      const c = hexToRgb(it.colour) ?? { r: 1, g: 1, b: 1 }; const k = Math.max(0.08, Math.min(1, it.level));
      const hex = `rgb(${Math.round(c.r * 255 * k)},${Math.round(c.g * 255 * k)},${Math.round(c.b * 255 * k)})`;
      const grad = g.createRadialGradient(it.x, it.y, 2, it.x, it.y, 26); grad.addColorStop(0, hex); grad.addColorStop(1, "rgba(0,0,0,0)"); g.fillStyle = grad; g.beginPath(); g.arc(it.x, it.y, 26, 0, Math.PI * 2); g.fill();
      g.fillStyle = hex; g.strokeStyle = "#8aa0c0"; g.beginPath(); g.arc(it.x, it.y, 7, 0, Math.PI * 2); g.fill(); g.stroke();
      g.fillStyle = "#9fb2cc"; g.font = "10px sans-serif"; g.textAlign = "center"; g.fillText(it.name.slice(0, 14), it.x, it.y + 20);
    }
    if (!items.length) { g.fillStyle = "#6f819c"; g.font = "12px sans-serif"; g.textAlign = "center"; g.fillText("No stage fixtures yet — build the stage from your patched lights below.", W / 2, sh + 80); }
    if (st.lightingBlackout || st.visualBlackout) { g.fillStyle = "rgba(0,0,0,.6)"; g.fillRect(0, 0, W, H); g.fillStyle = "#ff6b6b"; g.font = "bold 14px sans-serif"; g.textAlign = "center"; g.fillText("BLACKOUT", W / 2, H / 2); }
  });
  const patched = app.lightingPerformance.fixtures().filter((f) => f.type !== "laser").map((f) => f.id);
  const linked = new Set(app.virtualStage.active().fixtures.map((x) => x.fixtureId));
  const missing = patched.filter((id) => !linked.has(id));
  return (<>
    <canvas ref={cv} width={520} height={300} className="un-stage" aria-label="Combined visual and lighting preview" data-testid="un-stage-canvas" />
    <div className="row" data-testid="un-screens">
      <button onClick={() => { const vs = app.virtualStage; const screens = vs.active().objects.filter((o) => o.type === "screen"); if (!screens.length) { const o = vs.addObject("screen", "Program screen"); vs.updateObject(o.id, { screen: { source: "program", fit: "contain", aspect: null, crop: { x: 0, y: 0, w: 1, h: 1 }, brightness: 1 } }); } else for (const o of screens) vs.updateObject(o.id, { screen: { source: "program", fit: o.screen?.fit ?? "contain", aspect: o.screen?.aspect ?? null, crop: o.screen?.crop ?? { x: 0, y: 0, w: 1, h: 1 }, brightness: o.screen?.brightness ?? 1 } }); }} data-testid="un-screens-on" title="Shows what the audience sees on every screen in the Virtual Stage (adds one if there is none). Set fit, aspect and crop by selecting the screen in Lighting → Virtual Stage.">Show the Program on the Virtual Stage screens</button>
      <button onClick={() => { const vs = app.virtualStage; for (const o of vs.active().objects.filter((x) => x.type === "screen" && x.screen?.source === "program")) vs.updateObject(o.id, { screen: { ...o.screen!, source: "off" } }); }} data-testid="un-screens-off">Turn screens off</button>
    </div>
    {missing.length > 0 && <div className="row"><button onClick={() => { app.virtualStage.createFromPatched(patched, "Unified rig"); }} data-testid="un-stage-build" title="Creates a Virtual Stage layout containing every patched light (laser fixtures are left out)">Build Virtual Stage from my {missing.length} patched light(s)</button></div>}
  </>);
}

function Scenes({ u }: { u: UnifiedControl }) {
  const app = useApp(); const st = useU(u); const [name, setName] = useState(""); const [vis, setVis] = useState<string>("__current"); const [lit, setLit] = useState<string>("__active");
  const ls = app.layerStudio.getState(); const scenes = app.lightingPerformance.scenes();
  const nameOf = (id: string | null, list: { id: string; name: string }[]) => (id ? list.find((x) => x.id === id)?.name ?? "missing" : "—");
  return (
    <div className="un-scenes">
      <div className="row">
        <input placeholder="Combined scene name" value={name} onChange={(e) => setName(e.target.value)} aria-label="Combined scene name" data-testid="un-scene-name" />
      </div>
      <label className="vml-sel"><span>Visual</span><select value={vis} onChange={(e) => setVis(e.target.value)} data-testid="un-scene-vis"><option value="__current">Current program (save as scene)</option><option value="">None</option>{ls.scenes.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      <label className="vml-sel"><span>Lighting</span><select value={lit} onChange={(e) => setLit(e.target.value)} data-testid="un-scene-lit"><option value="__active">Active lighting scene</option><option value="">None</option>{scenes.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      <div className="row"><button onClick={async () => { await u.captureScene(name, { visualSceneId: vis === "__current" ? undefined : vis || null, lightingSceneId: lit === "__active" ? undefined : lit || null, saveVisual: vis === "__current" }); setName(""); }} data-testid="un-scene-save">Save combined scene</button></div>
      <p className="vml-hint">A combined scene stores a visual scene, a lighting scene, the region map and the colour-sync settings. Colour sync is stored as a setting, not as frozen colours.</p>
      <ul className="vml-scenelist" data-testid="un-scene-list">
        {st.doc.scenes.map((s) => (
          <li key={s.id} data-testid="un-scene">
            <span className="nm">{s.name}<small> · visual {nameOf(s.visualSceneId, ls.scenes)} · lighting {nameOf(s.lightingSceneId, scenes)} · sync {s.syncOn ? "on" : "off"}</small></span>
            <button onClick={() => u.takeCoordinated(s.id)} title="Lighting launches slightly before the picture (your measured lighting latency) so both land together" data-testid="un-scene-take">Take</button>
            <button onClick={() => u.recallScene(s.id, "prepare")} title="Visual to Next only; lighting and sync unchanged" data-testid="un-scene-prepare">Prepare</button>
            <label title="How energetic this look is, so automation can match it to the music"><small>energy</small><input type="range" min={0} max={100} value={s.energy === null ? 50 : Math.round(s.energy * 100)} onChange={(e) => u.setSceneMeta(s.id, { energy: Number(e.target.value) / 100 })} style={{ width: 70 }} data-testid="un-scene-energy" /></label>
            <input placeholder="tags" defaultValue={s.tags.join(",")} onBlur={(e) => u.setSceneMeta(s.id, { tags: e.target.value.split(",").map((t) => t.trim()).filter(Boolean) })} style={{ width: 90 }} aria-label="Tags (drop, build, calm…)" title="Tags such as drop, build, breakdown, calm" />
            {u.d_movePresets().length > 0 && <select value={s.movePreset ?? ""} onChange={(e) => u.setSceneMeta(s.id, { movePreset: e.target.value || null })} aria-label="Movement preset" title="Started on calibrated moving heads when taken" data-testid="un-scene-move"><option value="">no movement</option>{u.d_movePresets().map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>}
            <button onClick={() => u.favouriteScene(s.id)} aria-pressed={s.favourite}>{s.favourite ? "★" : "☆"}</button>
            <button onClick={() => { const n = prompt("Rename combined scene", s.name); if (n) u.renameScene(s.id, n); }}>Rename</button>
            <button onClick={() => u.duplicateScene(s.id)}>Duplicate</button>
            <button onClick={() => { if (confirm(`Delete “${s.name}”? The visual and lighting scenes it refers to are not deleted.`)) u.deleteScene(s.id); }}>Delete</button>
          </li>
        ))}
        {st.doc.scenes.length === 0 && <li className="empty">No combined scenes yet.</li>}
      </ul>
    </div>
  );
}

function Readiness({ u }: { u: UnifiedControl }) {
  const st = useU(u); const [msg, setMsg] = useState("");
  const checks = u.readinessChecks(); const f = checks.filter((c) => c.level === "fail").length, w = checks.filter((c) => c.level === "warn").length; const lat = u.latencyReport();
  const L = u.d_latency();
  return (
    <div className="un-ready" data-testid="un-ready">
      <p className="vml-hint">Setup wizard: 1 patch your lights, 2 choose an output, 3 map screen regions (quick start), 4 build the Virtual Stage, 5 run the test pattern, 6 enter your measured latency, 7 follow the supervised checklist. This list reads your setup and never changes it.</p>
      <div className="row"><span className={"un-chip " + (f ? "bad" : w ? "warn" : "ok")} data-testid="un-ready-summary">{f ? `${f} problem(s) to fix` : w ? `Ready with ${w} warning(s)` : "Ready for a supervised test"}</span><span className="un-chip">{st.armed ? "ARMED" : "DISARMED"}</span></div>
      <ul className="un-checks-list" data-testid="un-ready-list">{checks.map((c) => <li key={c.id} className={"un-ck " + c.level}><b>{c.level === "ok" ? "✔" : c.level === "warn" ? "⚠" : "✖"}</b> {c.message}{c.fix ? <small> → {c.fix}</small> : null}</li>)}</ul>
      <h4>Region test pattern</h4>
      <div className="row"><button onClick={() => setMsg(u.testPattern())} data-testid="un-test-pattern" title="Gives each region's lights a different colour for 8 seconds so you can see the assignment (Virtual Stage; real lights only if YOU armed output)">Show region test pattern (8 s)</button><button onClick={() => { u.endTestPattern(); setMsg("Test pattern ended."); }} disabled={!u.testActive}>End now</button><small>{msg}</small></div>
      <h4>Latency</h4>
      <div className="row">{(["artnet", "sacn", "usb"] as const).map((k) => <label key={k} className="vml-sel"><span>{k === "artnet" ? "Art-Net" : k === "sacn" ? "sACN" : "USB"} ms</span><input type="number" min={0} max={250} value={L?.[k] ?? 0} onChange={(e) => u.setOutputLatency({ [k]: Number(e.target.value) })} style={{ width: 64 }} data-testid={`un-lat-${k}`} /></label>)}<small>Measured with a camera or light sensor against the audio (checklist §F). Bounded to 250 ms.</small></div>
      <table className="un-table" data-testid="un-lat-report"><tbody>
        <tr><td>Colour sync sampling</td><td>{lat.sampleMs} ms</td></tr><tr><td>Colour smoothing</td><td>{lat.smoothingMs} ms</td></tr><tr><td>Lighting engine</td><td>~{lat.engineMs} ms</td></tr><tr><td>Your lighting output latency</td><td>{lat.outputMs} ms</td></tr>
        <tr><td><b>Picture → light, estimated</b></td><td><b>{lat.totalMs} ms</b></td></tr><tr><td>Combined take: lights lead the picture by</td><td>{lat.leadMs} ms (max {lat.capMs})</td></tr>
      </tbody></table>
    </div>
  );
}

function Hardware({ u }: { u: UnifiedControl }) {
  const app = useApp(); const st = useU(u); const l = app.lighting;
  const cfg = l.getConfig();
  return (
    <div className="un-hw">
      <p className="vml-hint">Unified Show Control reuses the existing DMX output. To test real lights, patch them in Lighting → Fixtures & Patch, configure the universe output in Lighting → Fixtures & Patch → Inputs & Outputs, and then — with you present — press <b>Arm</b> there. This panel can never arm output.</p>
      <table className="un-table"><tbody>
        <tr><td>Output state</td><td>{st.armed ? "ARMED (transmitting)" : "DISARMED (nothing is sent)"}</td></tr>
        {l.engine.getUniverses().map((n) => { const io = cfg.universes?.find?.((x: { universe: number }) => x.universe === n); const s = l.statusOf(n); return (<tr key={n}><td>Universe {n}</td><td>{io?.output ?? "none"} · {s.output}{s.detail ? ` — ${s.detail}` : ""}</td></tr>); })}
      </tbody></table>
      <p className="vml-hint">Supervised test procedure: docs/testing/usc/HARDWARE_VALIDATION_CHECKLIST.md (every step needs you present; not performed by the software).</p>
    </div>
  );
}

void hexToRgb;

function Rules({ u }: { u: UnifiedControl }) {
  const st = useU(u); const [sc, setSc] = useState(""); const [on, setOn] = useState<"bar" | "phrase" | "section">("phrase"); const [every, setEvery] = useState(1); const [mode, setMode] = useState<"take" | "prepare">("prepare");
  const nm = (id: string) => st.doc.scenes.find((s) => s.id === id)?.name ?? "missing scene";
  return (
    <div className="un-rules" data-testid="un-rules">
      <p className="vml-hint">Fire a combined scene on the music grid from the visual clock (a bar is 4 beats, a phrase 4 bars). At most one action per second; a blackout always wins. Off every time the app starts.</p>
      <label className="un-check"><input type="checkbox" checked={u.rulesOn} onChange={(e) => u.setRulesOn(e.target.checked)} data-testid="un-rules-on" /> Musical rules active{u.lastFired ? " (last fired: " + (st.doc.rules.find((r) => r.id === u.lastFired) ? "rule " + (st.doc.rules.findIndex((r) => r.id === u.lastFired) + 1) : "—") + ")" : ""}</label>
      <div className="row" data-testid="un-grid"><span>Counted grid:</span>
        <label className="vml-sel"><span>beats per bar</span><input type="number" min={2} max={12} value={st.doc.grid.beatsPerBar} onChange={(e) => u.setGrid({ beatsPerBar: Number(e.target.value) })} style={{ width: 52 }} /></label>
        <label className="vml-sel"><span>bars per phrase</span><input type="number" min={1} max={16} value={st.doc.grid.barsPerPhrase} onChange={(e) => u.setGrid({ barsPerPhrase: Number(e.target.value) })} style={{ width: 52 }} /></label>
        <small>Bars and phrases are counted from the clock. “Detected section” uses the music analysis instead.</small></div>
      <p className="vml-hint" data-testid="un-rule-status">{u.ruleStatus}</p>
      <div className="row">
        <select value={sc} onChange={(e) => setSc(e.target.value)} aria-label="Scene" data-testid="un-rule-scene"><option value="">Choose a combined scene…</option>{st.doc.scenes.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        <span>every</span><input type="number" min={1} max={64} value={every} onChange={(e) => setEvery(Math.max(1, Math.min(64, Number(e.target.value) || 1)))} aria-label="Every" style={{ width: 56 }} />
        <select value={on} onChange={(e) => setOn(e.target.value as "bar" | "phrase" | "section")} aria-label="Grid"><option value="bar">bar(s)</option><option value="phrase">counted phrase(s)</option><option value="section">detected section(s)</option></select>
        <select value={mode} onChange={(e) => setMode(e.target.value as "take" | "prepare")} aria-label="Action" title="Prepare sends the visual to Next only"><option value="prepare">Prepare</option><option value="take">Take</option></select>
        <button disabled={!sc} onClick={() => u.addRule({ sceneId: sc, on, every, mode })} data-testid="un-rule-add">Add rule</button>
      </div>
      <ul className="vml-scenelist">
        {st.doc.rules.map((r) => (<li key={r.id} data-testid="un-rule"><span className="nm">{r.mode === "take" ? "Take" : "Prepare"} “{nm(r.sceneId)}” every {r.every} {r.on === "phrase" ? "counted phrase" : r.on === "section" ? "detected section" : "bar"}{r.every > 1 ? "s" : ""}</span>
          <button onClick={() => u.updateRule(r.id, { enabled: !r.enabled })} aria-pressed={r.enabled}>{r.enabled ? "On" : "Off"}</button><button onClick={() => u.removeRule(r.id)}>Delete</button></li>))}
        {st.doc.rules.length === 0 && <li className="empty">No rules yet.</li>}
      </ul>
    </div>
  );
}

function Automation({ u }: { u: UnifiedControl }) {
  const app = useApp(); const st = useU(u); const a = st.doc.automation; const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t); }, []);
  const rk = a.mode !== "off" ? u.ranking() : null; const plans = app.eventVisuals.listPlans();
  const paused = u.automationPaused();
  return (
    <div className="un-auto" data-testid="un-auto">
      <p className="vml-hint">Chooses among YOUR combined scenes using the music&rsquo;s energy, trend and detected section, and explains every choice. Set each scene&rsquo;s energy in Combined scenes. Starts Off every time the app opens; Assisted and Automatic never resume after a restart. Blackout always wins.</p>
      <div className="row">
        {(["off", "suggest", "assisted", "automatic"] as const).map((m) => <button key={m} aria-pressed={a.mode === m} onClick={() => u.setAutomation({ mode: m })} data-testid={`un-auto-${m}`}>{m === "off" ? "Off" : m === "suggest" ? "Suggest" : m === "assisted" ? "Assisted (prepare)" : "Automatic (take)"}</button>)}
      </div>
      {a.mode !== "off" && (<>
        <div className="row">
          <label className="vml-sel"><span>Change on</span><select value={a.boundary} onChange={(e) => u.setAutomation({ boundary: e.target.value as "bar" | "phrase" | "section" })}><option value="bar">every bar (counted)</option><option value="phrase">every counted phrase</option><option value="section">detected section change</option></select></label>
          <label className="vml-sel"><span>Manual pause (s, 0 = until resumed)</span><input type="number" min={0} max={600} value={a.overrideS} onChange={(e) => u.setAutomation({ overrideS: Number(e.target.value) })} style={{ width: 64 }} /></label>
          <label className="vml-sel"><span>Avoid repeats of last</span><input type="number" min={0} max={20} value={a.avoid} onChange={(e) => u.setAutomation({ avoid: Number(e.target.value) })} style={{ width: 52 }} /></label>
          <label className="vml-sel"><span>Minimum score %</span><input type="number" min={0} max={100} value={Math.round(a.minScore * 100)} onChange={(e) => u.setAutomation({ minScore: Number(e.target.value) / 100 })} style={{ width: 56 }} /></label>
        </div>
        <div className="row"><span className={"un-chip " + (paused ? "warn" : "ok")} data-testid="un-auto-state">{paused ? "Paused (manual)" : "Running"}</span>
          <button onClick={() => (paused ? u.resumeAutomation() : u.holdAutomation())} data-testid="un-auto-hold">{paused ? "Resume automation" : "Hold automation"}</button></div>
        <p className="vml-hint" data-testid="un-auto-decision">{u.autoDecision ?? "Waiting for the next boundary."}</p>
        <p className="vml-hint">{u.ruleStatus}</p>
        {rk ? (<ul className="vml-scenelist" data-testid="un-auto-rank">{rk.ranked.map((r) => <li key={r.id}><span className="nm">{r.name}<small> · {r.excluded ? "unusable: " + r.excluded : Math.round(r.score * 100) + "% · " + r.reasons.join("; ")}</small></span></li>)}</ul>) : <p className="vml-hint">No fresh music analysis yet (play a track): nothing will change.</p>}
      </>)}
      <h4>Event Set stages</h4>
      <div className="row">{(["off", "prepare", "take"] as const).map((m) => <button key={m} aria-pressed={st.doc.stageFollow === m} onClick={() => u.setStageFollow(m)} data-testid={`un-stage-${m}`}>{m === "off" ? "Stage follow off" : m === "prepare" ? "Prepare on stage change" : "Take on stage change"}</button>)}</div>
      {plans.length === 0 ? <p className="vml-hint">No Event Set plans yet. Assign a combined scene per stage once you have one.</p> : plans.slice(0, 8).map((p) => (
        <div key={p.id} className="un-stagemap"><b>{p.eventName}</b>{p.stages.slice(0, 30).map((s) => { const k = `${p.eventId ?? p.id}:${s.stageId}`; return (
          <label key={s.stageId} className="vml-sel"><span>{s.name}</span><select value={st.doc.stageMap[k] ?? ""} onChange={(e) => u.setStageScene(p.eventId ?? p.id, s.stageId, e.target.value || null)}><option value="">—</option>{st.doc.scenes.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>); })}</div>))}
    </div>
  );
}

function Direction({ u }: { u: UnifiedControl }) {
  const app = useApp(); const st = useU(u); const f = st.doc.follow; const s = u.follow.status(); const dir = u.direction();
  const layers = app.layerStudio.getState().comp.layers; const flat: { id: string; name: string; kind: string }[] = [];
  const walkL = (ls: typeof layers): void => { for (const l of ls) { flat.push({ id: l.id, name: l.name, kind: l.kind }); if (l.kind === "group") walkL(l.children); } }; walkL(layers);
  const colourKinds = ["solid", "shape", "text", "effect", "gradient"]; const toggle = (key: "layers" | "opacityLayers", id: string) => u.setFollow({ [key]: f[key].includes(id) ? f[key].filter((x) => x !== id) : [...f[key], id] });
  const movePresets = u.d_movePresets();
  return (
    <div className="un-dir" data-testid="un-dir">
      <p className="vml-hint">Choose ONE direction. The two never run together, so the lights and the picture cannot chase each other. Switching direction turns the other off. Manual edits always win.</p>
      <div className="row">
        <button aria-pressed={dir === "off"} onClick={() => { u.setSync({ enabled: false }); u.setFollow({ enabled: false }); }} data-testid="un-dir-off">Independent</button>
        <button aria-pressed={dir === "visual-to-lighting"} onClick={() => u.setSync({ enabled: true })} data-testid="un-dir-v2l">Visual → Lighting</button>
        <button aria-pressed={dir === "lighting-to-visual"} onClick={() => u.setFollow({ enabled: true })} data-testid="un-dir-l2v">Lighting → Visual</button>
      </div>
      <div className="row"><span className={"un-chip " + (dir === "lighting-to-visual" ? "ok" : "")} data-testid="un-follow-state">{s.running ? s.message : "Lighting → Visual is off"}</span>{s.colour && <span className="un-swatch" style={{ background: s.colour }} title={s.colour} />}</div>
      <h4>Visual layers that follow the lights&rsquo; colour</h4>
      <div className="un-checks" data-testid="un-follow-layers">{flat.filter((l) => colourKinds.includes(l.kind)).map((l) => <label key={l.id}><input type="checkbox" checked={f.layers.includes(l.id)} onChange={() => toggle("layers", l.id)} /> {l.name} <small>({l.kind}){s.overridden.includes(l.id) ? " · released: you changed it" : ""}</small>{s.overridden.includes(l.id) && <button onClick={() => u.follow.relink(l.id)}>Re-link</button>}</label>)}{!flat.some((l) => colourKinds.includes(l.kind)) && <small>Add a solid, shape, text, gradient or effect layer in Creative Studio to link it.</small>}</div>
      <h4>Visual layers whose brightness follows the lights&rsquo; level</h4>
      <div className="un-checks">{flat.map((l) => <label key={l.id}><input type="checkbox" checked={f.opacityLayers.includes(l.id)} onChange={() => toggle("opacityLayers", l.id)} /> {l.name} <small>({l.kind})</small></label>)}</div>
      <div className="row"><label className="vml-sel"><span>Lowest brightness %</span><input type="range" min={0} max={100} value={Math.round(f.minOpacity * 100)} onChange={(e) => u.setFollow({ minOpacity: Number(e.target.value) / 100 })} /></label><small>Layers are only ever dimmed from their own opacity, never brightened.</small></div>
      <h4>Shared palette</h4>
      <div className="row"><select aria-label="Palette" id="un-pal-pick" data-testid="un-pal-pick" defaultValue="">{<option value="">Choose a palette…</option>}{st.doc.palettes.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        <button onClick={() => { const v = (document.getElementById("un-pal-pick") as HTMLSelectElement | null)?.value; if (v) u.applyPaletteToBoth(v); }} data-testid="un-pal-both">Apply to lights and linked layers</button></div>
      {movePresets.length > 0 && <p className="vml-hint">Movement presets ({movePresets.map((m) => m.name).join(", ")}) can be attached to a combined scene; they run only on calibrated moving heads.</p>}
    </div>
  );
}
