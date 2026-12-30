/**
 * Lighting → Live Performance (Phase L1 + L2): output & safety and a 2D rig preview on top; sub-sections Looks (groups,
 * colours & palettes, scenes), Effects, Moving heads and Fixture parameters — all through the shared
 * LightingPerformance controller, so what you do here and on the Launchpad is the same thing. Also the compact
 * Launchpad strip shown above every Lighting tab.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useApp } from "../context";
import { useAnimationFrame } from "../hooks";
import { useLaunchpad } from "../launchpad/hooks";
import { openHelp } from "../help/HelpCenter";
import type { LightingPerformance } from "../../lighting/performance/LightingPerformance";
import { ALL_GROUP, FADE_STEPS_MS, LIGHTING_QUANTIZE, MAX_GROUP_SLOTS, MAX_SCENE_SLOTS } from "../../lighting/performance/LightingPerformance";
import { BUILT_IN_COLOURS, BUILT_IN_PALETTES } from "../../lighting/performance/colours";
import { SCENE_CATEGORIES, rgbToHex, type LightingScene, type SceneCategory } from "../../lighting/performance/types";
import { CAPABILITIES } from "../../lighting/performance/registry";
import { PROFILE_IDS, profileCategory } from "../../controllers/launchpad/profiles";
import type { FixtureInfo } from "../../lighting/performance/registry";
import { EffectsPanel, MovingHeadsPanel, ParametersPanel } from "./LightingAdvancedPanels";
import { effectDef } from "../../lighting/performance/effects";
import { DirectorPanel, MusicReactivePanel, ReactiveBadges, ReactiveMappingsPanel } from "./LightingReactivePanels";
import { useShowStudio } from "./ShowStudioTab";

/** Re-render when the lighting performance state changes (at most once a frame). */
export function useLightingPerformance(): LightingPerformance {
  const { lightingPerformance: lx } = useApp();
  const [, setV] = useState(0);
  useEffect(() => {
    let raf = 0;
    const off = lx.on("change", () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        setV((v) => v + 1);
      });
    });
    return () => {
      off();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [lx]);
  return lx;
}

function Report({ msg }: { msg: string | null }) {
  return msg ? <p className="hint warn">{msg}</p> : null;
}

const quantLabel: Record<string, string> = { immediate: "Immediately", "1": "Next beat", "1bar": "Next bar", "2bar": "Next 2 bars", "4bar": "Next 4 bars", "8bar": "Next 8 bars" };

/** BLACKOUT ACTIVE / PREVIEW / ARMED chips for the Lighting bar (always visible). */
export function LightingStateChips() {
  const lx = useLightingPerformance();
  return (
    <span className="lx-state">
      {lx.isBlackout() && <span className="lx-chip blackout">BLACKOUT ACTIVE</span>}
      {lx.isPreview() && <span className="lx-chip preview">PREVIEW — changes don't reach the fixtures</span>}
      {lx.isFrozen() && <span className="lx-chip freeze">FROZEN</span>}
      {lx.manualOverride() && <span className="lx-chip manual">MANUAL</span>}
      <span className={`lx-chip ${lx.isArmed() ? "armed" : "disarmed"}`} title={lx.isArmed() ? "DMX is being transmitted" : "Nothing is transmitted until OUTPUT is armed"}>
        {lx.isArmed() ? "OUTPUT ARMED" : "OUTPUT DISARMED"}
      </span>
    </span>
  );
}

/** Compact, collapsible Launchpad strip shown above every Lighting tab. */
export function LaunchpadLightingStrip({ right }: { right?: ReactNode } = {}) {
  const { launchpad } = useApp();
  const lx = useLightingPerformance();
  const snap = useLaunchpad();
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem("dbdj.ui.lightingLaunchpad") !== "0";
    } catch {
      return true;
    }
  });
  const toggle = () =>
    setOpen((o) => {
      try {
        localStorage.setItem("dbdj.ui.lightingLaunchpad", o ? "0" : "1");
      } catch {
        /* storage unavailable */
      }
      return !o;
    });
  const device = snap.devices.find((d) => d.active) ?? null;
  const lighting = profileCategory(snap.profile) === "lighting";
  const sel = lx.selection();
  const selName = sel.groups.includes(ALL_GROUP) ? "All fixtures" : [...sel.groups.map((g) => lx.groups().find((x) => x.id === g)?.name ?? "?"), ...sel.fixtures.map((f) => lx.fixture(f)?.name ?? "?")].join(", ") || "nothing";
  return (
    <div className={`lx-lp-strip${open ? "" : " closed"}`}>
      <button className="tiny" onClick={toggle} aria-expanded={open} title="Show / hide the Launchpad strip">
        {open ? "▾" : "▸"} LAUNCHPAD
      </button>
      {open && (
        <>
          <span className={`lpad-chip ${device?.connected ? "ok" : "warn"}`}>{device?.connected ? "CONNECTED" : "NO LAUNCHPAD"}</span>
          <span>
            Profile: <b>{snap.profile.name}</b>
          </span>
          {!lighting && (
            <button onClick={() => launchpad.selectProfile(PROFILE_IDS.lightingPerformance, "ui")} disabled={snap.prefs.locked}>
              Use Lighting Performance
            </button>
          )}
          <label title="Lock the current profile (no changes from the Launchpad or studio following)">
            <input type="checkbox" checked={snap.prefs.locked} onChange={(e) => launchpad.updatePrefs({ locked: e.target.checked })} /> lock
          </label>
          <span className="hint">Selected: {selName}</span>
          <ShowMini />
          <button onClick={() => window.dispatchEvent(new CustomEvent("dbdj:open-tool", { detail: "Launchpad" }))}>Virtual Launchpad</button>
          <button onClick={() => openHelp("launchpad-lighting")}>? Help</button>
        </>
      )}
      {right && <div className="lx-lp-right">{right}</div>}
    </div>
  );
}

/** Phase L4D: the lighting show / clip / recorder state, compactly, beside the Launchpad strip. */
function ShowMini() {
  const s = useShowStudio();
  const show = s.show(s.transport.showId);
  const clips = s.playingSlots().length;
  const rec = s.recorder;
  if (!show && !clips && !rec.recording && !rec.armed) return null;
  return (
    <span className="lss-mini" title="Lighting Show Studio (Lighting → Show Studio)">
      {show && (
        <>
          SHOW <b>{show.name}</b> {s.transport.playing ? "▶" : "■"} {s.transport.target === "preview" ? "(preview)" : ""}
          <button className="tiny" onClick={() => (s.transport.playing ? s.pause() : s.play())}>
            {s.transport.playing ? "❚❚" : "▶"}
          </button>
        </>
      )}
      {clips > 0 && <span className="lx-chip">{clips} CLIP(S)</span>}
      {rec.recording && <span className="lx-chip blackout">● REC {rec.count}</span>}
      {!rec.recording && rec.armed && <span className="lx-chip">REC ARMED</span>}
    </span>
  );
}

/** Disarm is one click; arming is an explicit, labelled and confirmed action. Also in the Lighting header (D-06). */
export function ArmOutputButton() {
  const lx = useLightingPerformance();
  return lx.isArmed() ? (
    <button className="lx-arm on" onClick={() => lx.control("output.disarm")} title="Stop transmitting (exit behaviour decides: dark frame or hold)">
      ■ DISARM OUTPUT
    </button>
  ) : (
    <button className="lx-arm" onClick={() => window.confirm("Arm the lighting output? DMX will be transmitted to the connected fixtures.") && lx.control("output.arm")}>
      ▶ ARM OUTPUT
    </button>
  );
}

function OutputControls({ lx }: { lx: LightingPerformance }) {
  const { lighting } = useApp();
  const cfg = lighting.getConfig();
  return (
    <section className="lx-panel">
      <h4>OUTPUT &amp; SAFETY</h4>
      <div className="lx-row wrap">
        <ArmOutputButton />
        <label title="Off (recommended): the app starts with output disarmed. Setups saved before this option existed start armed, as they always did.">
          <input type="checkbox" checked={cfg.armAtStart} onChange={(e) => lighting.setArmAtStart(e.target.checked)} /> Arm at start
        </label>
        <button className={lx.isPreview() ? "lit" : ""} onClick={() => lx.setPreview(!lx.isPreview())}>
          {lx.isPreview() ? "Leave preview (discard)" : "Preview mode"}
        </button>
        {lx.isPreview() && <button onClick={() => lx.applyPreview()}>Go live with the preview</button>}
        <button className={lx.manualOverride() ? "lit" : ""} onClick={() => lx.setManualOverride(!lx.manualOverride())} title="Take fixtures from sound-to-light (off: give them back)">
          MANUAL {lx.manualOverride() ? "ON" : "off"}
        </button>
        <button className={lx.isFrozen() ? "lit" : ""} onClick={() => lx.control("freeze")}>
          FREEZE {lx.isFrozen() ? "ON" : "off"}
        </button>
        <button onClick={() => lx.release("all")}>Release all (back to desk / sound)</button>
        <button onClick={() => lx.restorePrevious()}>Restore previous look</button>
      </div>
      <div className="lx-row wrap">
        <label title="The grand master can never go above this (scenes, effects and the Launchpad included)">
          Maximum output
          <input type="range" min={0.1} max={1} step={0.05} value={cfg.safety.maxOutput} onChange={(e) => lighting.setSafety({ maxOutput: Number(e.target.value) })} />
          <output>{Math.round(cfg.safety.maxOutput * 100)}%</output>
        </label>
        <label title="No strobe of any kind (manual or on drops); effects slowed to at most 2 brightness changes per second; and an output guard so no light channel can swing from off to full faster than a quarter of a second, whatever the source. Recommended in public spaces. Not a certified photosensitivity safeguard.">
          <input type="checkbox" checked={cfg.safety.noRapidFlashing} onChange={(e) => lighting.setSafety({ noRapidFlashing: e.target.checked })} /> Disable rapid flashing
        </label>
        <label title="The highest UV level the performance controls can set">
          UV limit
          <input type="range" min={0} max={1} step={0.05} value={cfg.safety.uvMax ?? 1} onChange={(e) => lighting.setSafety({ uvMax: Number(e.target.value) })} />
          <output>{Math.round((cfg.safety.uvMax ?? 1) * 100)}%</output>
        </label>
        <label>
          Launch timing
          <select value={lx.quantize()} onChange={(e) => lx.setSettings({ quantize: e.target.value as never })}>
            {LIGHTING_QUANTIZE.map((q) => (
              <option key={q} value={q}>
                {quantLabel[q]}
              </option>
            ))}
          </select>
        </label>
        <label title="Without a beat grid on the master deck a timed change is refused — unless this is on">
          <input type="checkbox" checked={lx.config.settings.fallbackImmediate} onChange={(e) => lx.setSettings({ fallbackImmediate: e.target.checked })} /> no grid → now
        </label>
        <label>
          Fade
          <select value={lx.config.settings.fadeMs} onChange={(e) => lx.setSettings({ fadeMs: Number(e.target.value) })}>
            {FADE_STEPS_MS.map((ms) => (
              <option key={ms} value={ms}>
                {ms === 0 ? "Cut" : `${ms / 1000} s`}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="hint">
        This is an entertainment lighting controller, not an emergency or safety lighting system. BLACKOUT stops entertainment light output; it never controls emergency or exit
        lighting and never stops the music.
      </p>
    </section>
  );
}

/** 2D rig preview: each fixture's live output colour, and its preview colour while previewing. */
function RigPreview({ lx }: { lx: LightingPerformance }) {
  const { lighting, virtualStage: stage } = useApp();
  /** Patched ids the virtual stage should show: the explicit selection plus selected groups' members (all lights when nothing is selected). */
  const rigTargets = () => [...new Set([...lx.selection().fixtures, ...lx.targets().map((f) => f.id)])];
  const [frames, setFrames] = useState(new Map<number, Uint8Array>());
  const last = useRef(0);
  useAnimationFrame((t) => {
    if (t - last.current < 100) return;
    last.current = t;
    const m = new Map<number, Uint8Array>();
    for (const u of lighting.engine.getUniverses()) m.set(u, lighting.engine.compute(u));
    setFrames(m);
  });
  const sel = new Set(lx.targets().map((f) => f.id));
  // Recent target positions per moving head (a short path), sampled with the swatches.
  const paths = useRef(new Map<string, { u: number; v: number }[]>());
  const fxOf = new Map<string, string[]>();
  for (const e of lx.runningEffects()) for (const id of e.targets) fxOf.set(id, [...(fxOf.get(id) ?? []), effectDef(e.type)?.short ?? e.type]);
  const beam = (f: FixtureInfo) => {
    if (lx.moveReason(f) !== null) return null;
    const which = lx.isPreview() ? "preview" : "live";
    const p = lx.positionOf(f.id, which);
    const list = paths.current.get(f.id) ?? [];
    if (p) {
      const lastP = list[list.length - 1];
      if (!lastP || Math.abs(lastP.u - p.u) + Math.abs(lastP.v - p.v) > 0.002) list.push({ ...p });
      if (list.length > 40) list.shift();
      paths.current.set(f.id, list);
    }
    const c = lx.displayColour(f, frames, which);
    const colour = c ? rgbToHex(c.rgb) : "#ffffff";
    const zoom = lx.resolvedLook(f.id, which)?.params?.zoom;
    const r = 2 + (zoom ?? 0.3) * 4;
    return (
      <svg className="lx-beam" viewBox="0 0 40 40" aria-label="Pan / tilt target inside the calibrated envelope">
        <rect x={0.5} y={0.5} width={39} height={39} className="lx-beam-env" />
        {list.length > 1 && <polyline className="lx-beam-path" points={list.map((q) => `${q.u * 40},${(1 - q.v) * 40}`).join(" ")} />}
        {p && <circle cx={p.u * 40} cy={(1 - p.v) * 40} r={r} fill={colour} opacity={c ? Math.max(0.25, c.level) : 0.5} className={lx.isConstrained(f.id) ? "held" : ""} />}
      </svg>
    );
  };
  const swatch = (f: FixtureInfo, which: "live" | "preview") => {
    const c = lx.displayColour(f, frames, which);
    if (!c) return <span className="lx-rig-swatch none" title="No light-output channels" />;
    const k = Math.max(0.08, c.level);
    return <span className="lx-rig-swatch" style={{ background: rgbToHex({ r: c.rgb.r * k, g: c.rgb.g * k, b: c.rgb.b * k }) }} title={`${Math.round(c.level * 100)}%`} />;
  };
  return (
    <section className="lx-panel">
      <h4>
        RIG {lx.isPreview() ? "— live | preview" : "— live output"}
        <span className="lx-spacer" />
        <button className="tiny" title="Create a new virtual stage containing the selected lights (or all lights when none are selected) and open it in a floating window" onClick={() => {
          const d = new Date(); const pad = (n: number) => String(n).padStart(2, "0");
          const made = stage.createFromPatched(rigTargets(), `Rig demo ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`);
          if (made) stage.setDemoOpen(true);
        }}>◎ New virtual stage from selection</button>
        <button className="tiny" title="Add the selected lights to the virtual stage that is currently open" onClick={() => {
          stage.addPatchedToActive(rigTargets());
          stage.setDemoOpen(true);
        }}>＋ Add selection to stage</button>
        <button className="tiny" title={stage.demoOpen ? "Close the floating stage window" : "Re-open the floating stage window"} onClick={() => stage.setDemoOpen(!stage.demoOpen)}>{stage.demoOpen ? "Hide stage window" : "Show stage window"}</button>
      </h4>
      {lx.fixtures().length === 0 && <p className="hint">No fixtures patched yet — add them under Fixtures & Patch.</p>}
      <div className="lx-rig">
        {lx.fixtures().map((f) => (
          <button key={f.id} onMouseEnter={() => stage.setHover(f.id)} onMouseLeave={() => stage.setHover(null)} onFocus={() => stage.setHover(f.id)} onBlur={() => stage.setHover(null)} className={`lx-rig-fixture${sel.has(f.id) ? " sel" : ""}${f.excluded ? " excluded" : ""}`} onClick={(e) => lx.selectFixture(f.id, e.ctrlKey || e.metaKey || e.shiftKey ? "toggle" : "only")} title={[f.name, `${f.manufacturer} ${f.model}`, `U${f.universe} · DMX ${f.address}`, ...f.warnings, lx.ownedBy(f.id) ?? ""].filter(Boolean).join("\n")}>
            <span className="lx-rig-swatches">
              {swatch(f, "live")}
              {lx.isPreview() && swatch(f, "preview")}
            </span>
            <span className="lx-rig-name">{f.name}</span>
            {beam(f)}
            {fxOf.has(f.id) && <span className="lx-badge fx" title="Running effects">{fxOf.get(f.id)!.join(" · ")}</span>}
            {lx.ownedBy(f.id) && !lx.manualOverride() && <span className="lx-badge auto">SOUND</span>}
            <ReactiveBadges fixtureId={f.id} />
            {f.excluded && <span className="lx-badge todo">{f.excluded.startsWith("Laser") ? "LASER" : "NO DEF"}</span>}
          </button>
        ))}
      </div>
      <p className="hint">Swatches show the DMX the app is computing (effects included) — the transmitted output when ARMED, not what the fixture actually shows (DMX gives no feedback). Calibrated moving heads show their pan / tilt target inside the envelope with a short path (dot size ≈ zoom; amber = held at an edge or restricted area). Click to select; Ctrl-click adds.</p>
    </section>
  );
}

export function FixtureGroups({ lx }: { lx: LightingPerformance }) {
  const [msg, setMsg] = useState<string | null>(null);
  const [edit, setEdit] = useState<string | null>(null);
  const groups = lx.groups();
  const all = lx.fixtures();
  return (
    <section className="lx-panel">
      <h4>
        FIXTURE GROUPS <span className="lx-spacer" />
        <button className="tiny" onClick={() => {
          const g = lx.createGroup(`Group ${groups.length + 1}`, lx.targets().map((f) => f.id));
          setMsg(typeof g === "string" ? g : null);
          if (typeof g !== "string") setEdit(g.id);
        }} title="New group from the current selection">
          + Group
        </button>
      </h4>
      <Report msg={msg} />
      <table className="lx-table">
        <thead>
          <tr>
            <th>Pad</th>
            <th>Name</th>
            <th>Fixtures</th>
            <th>Level</th>
            <th />
          </tr>
        </thead>
        <tbody>
          <tr className={lx.selection().groups.includes(ALL_GROUP) ? "sel" : ""}>
            <td>All</td>
            <td>All fixtures</td>
            <td>{all.filter((f) => !f.excluded).length}</td>
            <td />
            <td>
              <button className="tiny" onClick={() => lx.selectAll()}>Select</button>
            </td>
          </tr>
          {groups.map((g) => {
            const lvl = lx.groupLevel(g.id);
            return (
              <tr key={g.id} className={lx.selection().groups.includes(g.id) ? "sel" : ""}>
                <td>
                  <input type="number" min={1} max={MAX_GROUP_SLOTS} value={g.slot} className="lx-num" onChange={(e) => setMsg(lx.updateGroup(g.id, { slot: Number(e.target.value) }))} title="Launchpad group pad" />
                </td>
                <td>
                  <input type="color" value={g.colour} onChange={(e) => lx.updateGroup(g.id, { colour: e.target.value })} title="Pad colour" />
                  <input value={g.name} onChange={(e) => lx.updateGroup(g.id, { name: e.target.value })} className="lx-name" />
                </td>
                <td>
                  {edit === g.id ? (
                    <div className="lx-members">
                      {all.map((f) => (
                        <label key={f.id} className={f.excluded ? "excluded" : ""}>
                          <input type="checkbox" checked={g.fixtureIds.includes(f.id)} onChange={(e) => lx.updateGroup(g.id, { fixtureIds: e.target.checked ? [...g.fixtureIds, f.id] : g.fixtureIds.filter((x) => x !== f.id) })} />
                          {f.name}
                        </label>
                      ))}
                      <button className="tiny" onClick={() => setEdit(null)}>Done</button>
                    </div>
                  ) : (
                    <button className="tiny" onClick={() => setEdit(g.id)} title={g.fixtureIds.map((id) => lx.fixture(id)?.name ?? "(removed)").join(", ")}>
                      {g.fixtureIds.length} ✎
                    </button>
                  )}
                </td>
                <td>
                  <input type="range" min={0} max={1} step={0.01} value={lvl.value ?? 1} onChange={(e) => setMsg(lx.setGroupLevel(g.id, Number(e.target.value)))} title={lvl.value === null ? "Not set (desk / sound decide)" : lvl.mixed ? "Members differ" : `${Math.round(lvl.value * 100)}%`} />
                  {lvl.mixed && <span className="lx-badge todo">MIXED</span>}
                </td>
                <td className="lx-actions">
                  <button className="tiny" onClick={() => setMsg(lx.selectGroup(g.id))}>Select</button>
                  <button className={`tiny${lx.isMuted(g.id) ? " lit" : ""}`} onClick={() => setMsg(lx.toggleGroupMute(g.id))} title="Hold the group dark (its levels are kept)">
                    Dark
                  </button>
                  <button className="tiny" onClick={() => window.confirm(`Delete group "${g.name}"? The fixtures and their looks are not changed.`) && lx.deleteGroup(g.id)}>
                    ×
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="hint">A fixture can be in several groups. The pad number is the Launchpad group pad (1–7 on row 3, ▶ GRP for 8–14…) and stays with the group when others are added or deleted.</p>
    </section>
  );
}

function Colours({ lx }: { lx: LightingPerformance }) {
  const [msg, setMsg] = useState<string | null>(null);
  const [hex, setHex] = useState("#ff00aa");
  const [name, setName] = useState("");
  const palettes = [...BUILT_IN_PALETTES, ...lx.config.palettes];
  return (
    <section className="lx-panel">
      <h4>COLOURS &amp; PALETTES</h4>
      <Report msg={msg} />
      <div className="lx-colours">
        {BUILT_IN_COLOURS.map((c) => (
          <button key={c.id} className={`lx-colour${lx.lastColourId() === c.id ? " sel" : ""}`} style={{ background: c.hex }} title={c.name} onClick={() => setMsg(lx.setColour(c.id))} />
        ))}
        {lx.config.colours.map((c, i) => (
          <span key={c.id} className="lx-colour-wrap">
            <button className={`lx-colour${lx.lastColourId() === c.id ? " sel" : ""}`} style={{ background: c.hex }} title={`${c.name} (saved colour ${i + 1})`} onClick={() => setMsg(lx.setColour(c.id))} />
            <button className="tiny" onClick={() => lx.deleteColour(c.id)} title="Delete">×</button>
          </span>
        ))}
      </div>
      <div className="lx-row">
        <input type="color" value={hex} onChange={(e) => setHex(e.target.value)} />
        <input placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} className="lx-name" />
        <button onClick={() => {
          const r = lx.saveColour(name || hex, hex);
          setMsg(typeof r === "string" ? r : null);
          setName("");
        }}>
          Save colour
        </button>
        <span className="hint">Saved colours 1–6 are on the Lighting Colours side buttons.</span>
      </div>
      <table className="lx-table">
        <tbody>
          {palettes.map((p) => {
            const builtIn = BUILT_IN_PALETTES.some((b) => b.id === p.id);
            return (
              <tr key={p.id} className={lx.lastPaletteId() === p.id ? "sel" : ""}>
                <td>
                  {builtIn ? p.name : <input value={p.name} onChange={(e) => setMsg(lx.savePalette({ ...p, name: e.target.value }))} className="lx-name" />}
                </td>
                <td>
                  {p.colours.map((c, i) =>
                    builtIn ? (
                      <span key={i} className="lx-colour small" style={{ background: c }} />
                    ) : (
                      <input key={i} type="color" value={c} onChange={(e) => setMsg(lx.savePalette({ ...p, colours: p.colours.map((x, j) => (j === i ? e.target.value : x)) }))} />
                    ),
                  )}
                  {!builtIn && p.colours.length < 8 && <button className="tiny" onClick={() => setMsg(lx.savePalette({ ...p, colours: [...p.colours, "#ffffff"] }))}>+</button>}
                </td>
                <td className="lx-actions">
                  <button className="tiny" onClick={() => setMsg(lx.setPalette(p.id))}>Apply</button>
                  <button className="tiny" onClick={() => {
                    const r = lx.duplicatePalette(p.id);
                    setMsg(typeof r === "string" ? r : null);
                  }}>Duplicate</button>
                  {!builtIn && <button className="tiny" onClick={() => window.confirm(`Delete palette "${p.name}"?`) && lx.deletePalette(p.id)}>×</button>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="hint">A palette goes over the selected fixtures in patch order (universe, then DMX address): fixture 1 gets colour 1, fixture 2 colour 2, then it repeats. Only colours change. Whites also light an RGBW fixture's white channel; fixtures with only a colour wheel take the nearest documented slot (reported as approximate when it isn't close).</p>
    </section>
  );
}

function Scenes({ lx }: { lx: LightingPerformance }) {
  const [msg, setMsg] = useState<string | null>(null);
  const [filter, setFilter] = useState<SceneCategory | "All">("All");
  const fileRef = useRef<HTMLInputElement>(null);
  const scenes = lx.scenes().filter((s) => filter === "All" || s.category === filter);
  const save = (s: LightingScene) => setMsg(lx.saveScene(s));
  const nextSlot = useMemo(() => {
    const used = new Set(lx.scenes().map((s) => s.slot));
    for (let i = 1; i <= MAX_SCENE_SLOTS; i++) if (!used.has(i)) return i;
    return null;
  }, [lx, lx.getVersion()]); // eslint-disable-line react-hooks/exhaustive-deps
  const download = () => {
    const url = URL.createObjectURL(new Blob([lx.exportScenes()], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "lighting-scenes.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <section className="lx-panel">
      <h4>
        SCENES <span className="lx-spacer" />
        <select value={filter} onChange={(e) => setFilter(e.target.value as never)}>
          <option value="All">All categories</option>
          {SCENE_CATEGORIES.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <button className="tiny" disabled={!nextSlot} onClick={() => nextSlot && setMsg(lx.captureScene(nextSlot))} title="Capture the current performance look into the next free pad">
          + Capture
        </button>
        <button className="tiny" onClick={download}>Export</button>
        <button className="tiny" onClick={() => fileRef.current?.click()}>Import…</button>
        <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          const res = lx.importScenes(await f.text());
          setMsg(`${res.added} scene(s) imported${res.errors.length ? ` · ${res.errors.join(" · ")}` : ""}`);
          e.target.value = "";
        }} />
      </h4>
      <Report msg={msg} />
      {lx.scenes().length === 0 && <p className="hint">No scenes yet. Set colours and levels (here or on the Launchpad), then + Capture — or hold Mixer and press an empty scene pad on the Launchpad.</p>}
      <table className="lx-table">
        <tbody>
          {scenes.map((s) => {
            const problems = lx.sceneProblems(s);
            const queued = lx.queuedAction(`light:scene:${s.id}`);
            return (
              <tr key={s.id} className={lx.activeSceneId() === s.id ? "sel" : ""}>
                <td>
                  <input type="number" min={1} max={MAX_SCENE_SLOTS} value={s.slot} className="lx-num" onChange={(e) => save({ ...s, slot: Number(e.target.value) })} title="Scene pad" />
                </td>
                <td>
                  <input type="color" value={s.colour} onChange={(e) => save({ ...s, colour: e.target.value })} />
                  <input value={s.name} onChange={(e) => save({ ...s, name: e.target.value })} className="lx-name" />
                  {problems.length > 0 && <span className="lx-badge todo" title={`Refers to fixtures that no longer exist: ${problems.join(", ")}`}>{problems.length} MISSING</span>}
                  {queued && <span className="lx-badge auto">QUEUED</span>}
                </td>
                <td>
                  <select value={s.category} onChange={(e) => save({ ...s, category: e.target.value as SceneCategory })}>
                    {SCENE_CATEGORIES.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                </td>
                <td>
                  <select value={s.kind} onChange={(e) => save({ ...s, kind: e.target.value as "full" | "partial" })} title="Full: the whole look (fixtures it doesn't mention go back to the desk / sound). Partial: only what it stores changes.">
                    <option value="full">Full</option>
                    <option value="partial">Partial</option>
                  </select>
                </td>
                <td>
                  <select value={s.fadeMs} onChange={(e) => save({ ...s, fadeMs: Number(e.target.value) })}>
                    {FADE_STEPS_MS.map((ms) => (
                      <option key={ms} value={ms}>
                        {ms === 0 ? "Cut" : `${ms / 1000} s`}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="lx-actions">
                  <button className="tiny" onClick={() => setMsg(lx.launchScene(s.slot, { source: "ui" }))}>Launch</button>
                  <button className="tiny" onClick={() => setMsg(lx.previewScene(s.slot))}>Preview</button>
                  <button className="tiny" onClick={() => window.confirm(`Replace "${s.name}" with the current look?`) && setMsg(lx.captureScene(s.slot, { replace: true, name: s.name, category: s.category, kind: s.kind }))}>Re-capture</button>
                  <button className="tiny" onClick={() => setMsg(lx.duplicateScene(s.id))}>Duplicate</button>
                  <button className="tiny" onClick={() => window.confirm(`Delete scene "${s.name}"?`) && lx.deleteScene(s.id)}>×</button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="hint">Scenes store the performance look (colours, levels, darkened groups, fixture parameters and moving-head positions) and the running latched effects, plus optionally which sound-to-light effects are on. A full scene replaces the running latched effects. Positions are only recalled on calibrated heads. The DMX Desk and sound-to-light settings are not part of a scene.</p>
    </section>
  );
}

function Capabilities({ lx }: { lx: LightingPerformance }) {
  const unsupported = CAPABILITIES.filter((c) => !c.controlled);
  const used = new Set(lx.fixtures().flatMap((f) => f.capabilities));
  return (
    <details className="lx-panel">
      <summary>What the Launchpad can and can't control yet</summary>
      <p className="hint">
        Controlled when the fixture's definition documents them: dimmer, colours (incl. amber, UV, colour temperature), colour-wheel and gobo slots, prism, rotation ranges, pan/tilt, zoom, focus, iris, frost. Present on your fixtures but never driven by the performance controls:{" "}
        {unsupported.filter((c) => used.has(c.id)).map((c) => c.label).join(", ") || "none"}. Not expressible in fixture definitions yet: {CAPABILITIES.filter((c) => !c.modelled).map((c) => c.label).join(", ")}.
      </p>
    </details>
  );
}

const SECTIONS = [
  { id: "looks", label: "Looks" },
  { id: "effects", label: "Effects" },
  { id: "moving", label: "Moving heads" },
  { id: "params", label: "Fixture parameters" },
  { id: "music", label: "Music reactive" },
  { id: "mappings", label: "Reactive mappings" },
  { id: "director", label: "Director" },
] as const;
type Section = (typeof SECTIONS)[number]["id"];

export function LightingPerformanceTab(): ReactNode {
  const lx = useLightingPerformance();
  const [section, setSection] = useState<Section>(() => {
    try {
      const s = localStorage.getItem("dbdj.ui.lightingSection");
      return SECTIONS.some((x) => x.id === s) ? (s as Section) : "looks";
    } catch {
      return "looks";
    }
  });
  const pick = (s: Section) => {
    setSection(s);
    try {
      localStorage.setItem("dbdj.ui.lightingSection", s);
    } catch {
      /* storage unavailable */
    }
  };
  return (
    <div className="lx-perf">
      <OutputControls lx={lx} />
      <RigPreview lx={lx} />
      {lx.recentMessages().length > 0 && <p className="hint">{lx.recentMessages()[0]}</p>}
      <nav className="lx-subnav" role="tablist">
        {SECTIONS.map((s) => (
          <button key={s.id} role="tab" aria-selected={section === s.id} className={section === s.id ? "on" : ""} onClick={() => pick(s.id)}>
            {s.label}
            {s.id === "effects" && lx.runningEffects().length > 0 && <span className="lx-badge fx">{lx.runningEffects().length}</span>}
          </button>
        ))}
      </nav>
      {section === "looks" && (
        <>
          <FixtureGroups lx={lx} />
          <Colours lx={lx} />
          <Scenes lx={lx} />
        </>
      )}
      {section === "effects" && <EffectsPanel lx={lx} />}
      {section === "moving" && <MovingHeadsPanel lx={lx} />}
      {section === "params" && <ParametersPanel lx={lx} />}
      {section === "music" && <MusicReactivePanel lx={lx} />}
      {section === "mappings" && <ReactiveMappingsPanel lx={lx} />}
      {section === "director" && <DirectorPanel lx={lx} />}
      <Capabilities lx={lx} />
    </div>
  );
}
