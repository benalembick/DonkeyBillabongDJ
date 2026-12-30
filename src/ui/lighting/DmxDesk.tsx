// DMX Desk (LUX): fixtures and group levels on the left, the channel faders in the middle, the chosen channel on the right.
import { useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useAnimationFrame } from "../hooks";
import type { LightingConfig, LightingService } from "../../lighting/LightingService";
import { LAYER_DESK, LAYER_IDENTIFY, LAYER_INPUT, LAYER_LASER, LAYER_PERFORM, LAYER_SOUND } from "../../lighting/DmxEngine";
import { addressRange, capabilityAt, channelMap, findDef } from "../../lighting/fixtures";
import { LINK_MODES, LINK_SOURCES, linkSteps, type ChannelLink, type LinkMode, type LinkSource } from "../../lighting/SoundToLight";
import { LevelPresets, useLightingPerformance } from "./LightingPerformanceTab";
import { fixtureColours } from "./patchColours";
import { channelTint } from "./channelTint";

function useLightingConfig(l: LightingService): LightingConfig {
  return useSyncExternalStore(
    (cb) => l.on("config", cb),
    () => l.getConfig(),
  );
}

const PAGE = 32;
const LAYER_NAMES: Record<string, string> = {
  [LAYER_SOUND]: "Sound-to-light",
  [LAYER_INPUT]: "Art-Net input",
  [LAYER_PERFORM]: "Performance (looks, effects, shows, DJ lighting)",
  [LAYER_IDENTIFY]: "Identify",
  [LAYER_LASER]: "Laser Studio",
};

/** What the desk is showing: every channel, only the ones in use, or one fixture. */
type View = "all" | "active" | { fixture: string };

/** Why the output differs from the desk fader, if it does. */
function heldBy(l: LightingService, universe: number, ch: number): { layer: string; claimed: boolean } | null {
  const desk = l.engine.getLayerValue(LAYER_DESK, universe, ch);
  const claim = [LAYER_IDENTIFY, LAYER_LASER, LAYER_PERFORM, LAYER_INPUT, LAYER_SOUND].find((id) => l.engine.claimedChannels(id, universe).includes(ch));
  if (claim) return { layer: LAYER_NAMES[claim], claimed: true };
  let top: { layer: string; v: number } | null = null;
  for (const id of l.engine.layerIds()) {
    const v = id === LAYER_DESK ? 0 : l.engine.getLayerValue(id, universe, ch);
    if (v > desk && v > (top?.v ?? 0)) top = { layer: LAYER_NAMES[id] ?? id, v };
  }
  return top ? { layer: top.layer, claimed: false } : null;
}

/** Re-render at most ~30×/s while DMX values change (desk faders follow other sources live). */
function useDmxVersion(l: LightingService): number {
  const [v, setV] = useState(l.engine.version);
  const last = useRef(0);
  useAnimationFrame((t) => {
    if (t - last.current < 33) return;
    last.current = t;
    if (l.engine.version !== v) setV(l.engine.version);
  });
  return v;
}

export function DmxDesk({ l }: { l: LightingService }) {
  const cfg = useLightingConfig(l);
  const lx = useLightingPerformance();
  useDmxVersion(l);
  const universes = cfg.universes.map((u) => u.universe);
  const [u, setU] = useState(universes[0] ?? 1);
  const [page, setPage] = useState(0);
  const [view, setView] = useState<View>("all");
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [focus, setFocus] = useState<number | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const universe = universes.includes(u) ? u : universes[0];
  const map = useMemo(() => channelMap(l.defs, cfg.fixtures, universe), [l, cfg.fixtures, universe]);
  const colours = fixtureColours(cfg.fixtures, (id) => !!findDef(l.defs, id)?.laser);
  const fixtures = cfg.fixtures.filter((f) => f.universe === universe).sort((a, b) => a.address - b.address);
  const out = l.engine.compute(universe);
  const one = typeof view === "object" ? fixtures.find((f) => f.id === view.fixture) : undefined;
  const mode = typeof view === "object" && !one ? "all" : view;
  const first = page * PAGE + 1;
  const every = Array.from({ length: 512 }, (_, i) => i + 1);
  const inUse = every.filter((c) => out[c - 1] > 0 || l.engine.getLayerValue(LAYER_DESK, universe, c) > 0);
  const channels = one ? every.filter((c) => c >= one.address && c < one.address + one.channelCount) : mode === "active" ? inUse.slice(0, 64) : every.slice(first - 1, first - 1 + PAGE);
  // Page buttons: every page with something patched on it, plus the one being looked at.
  const pages = [...new Set([0, page, ...fixtures.flatMap((f) => addressRange(f).map((c) => Math.floor((Math.min(512, c) - 1) / PAGE)))])].sort((a, b) => a - b);
  const move = (ch: number, v: number) => {
    const group = sel.has(ch) && sel.size > 1 ? [...sel] : [ch];
    const delta = v - l.engine.getLayerValue(LAYER_DESK, universe, ch);
    l.setDeskMany(universe, group.map((c) => [c, c === ch ? v : l.engine.getLayerValue(LAYER_DESK, universe, c) + delta]));
  };
  const toggleSel = (ch: number, e: React.MouseEvent) => {
    setFocus(ch);
    setSel((s) => {
      const n = new Set(e.ctrlKey || e.metaKey || e.shiftKey ? s : []);
      if (s.has(ch) && (e.ctrlKey || e.metaKey || e.shiftKey)) n.delete(ch);
      else n.add(ch);
      return n;
    });
  };
  const reset = () => {
    setSel(new Set());
    setFocus(null);
  };
  const info = focus !== null ? map[focus] : undefined;
  const desk = focus !== null ? l.engine.getLayerValue(LAYER_DESK, universe, focus) : 0;
  const live = focus !== null ? out[focus - 1] : 0;
  const holder = focus !== null ? heldBy(l, universe, focus) : null;
  const groups = lx.groups();

  return (
    <div className="lux-desk">
      <aside className="lux-desk-nav">
        <section className="lx-panel">
          <h4>SHOW FADERS FOR</h4>
          <nav>
            <button className={mode === "all" ? "active" : ""} onClick={() => setView("all")}>
              <b>All channels</b>
              <small>32 to a page</small>
            </button>
            <button className={mode === "active" ? "active" : ""} onClick={() => setView("active")}>
              <b>Channels in use</b>
              <small>{inUse.length ? `${inUse.length} above zero` : "Nothing is on"}</small>
            </button>
            {fixtures.map((f) => {
              const [a, b] = addressRange(f);
              const lit = inUse.some((c) => c >= a && c <= b);
              return (
                <button
                  key={f.id}
                  className={one?.id === f.id ? "active" : ""}
                  style={{ ["--fx" as string]: colours.get(f.defId) }}
                  onClick={() => {
                    setView({ fixture: f.id });
                    setSel(new Set());
                    setFocus(a);
                  }}
                >
                  <b>
                    <i />
                    {f.name}
                    {lit && <em>ON</em>}
                  </b>
                  <small>
                    CH {a}–{b}
                  </small>
                </button>
              );
            })}
          </nav>
          {!fixtures.length && <p className="hint">No fixtures patched in this universe yet.</p>}
        </section>
        {groups.length > 0 && (
          <section className="lx-panel">
            <h4>GROUP LEVELS</h4>
            {groups.map((g) => (
              <div key={g.id} className="lux-desk-group">
                <span>{g.name}</span>
                <LevelPresets lx={lx} id={g.id} name={g.name} say={setMsg} />
              </div>
            ))}
            {msg && <p className="warn">{msg}</p>}
          </section>
        )}
      </aside>

      <div className="lux-desk-main">
        <div className="lx-toolbar">
          {universes.length > 1 && (
            <label>
              Universe{" "}
              <select value={universe} onChange={(e) => (setU(Number(e.target.value)), setView("all"), reset())}>
                {universes.map((x) => (
                  <option key={x} value={x}>
                    {x}
                  </option>
                ))}
              </select>
            </label>
          )}
          {mode === "all" ? (
            <div className="lux-pager" role="group" aria-label="Channel page">
              <button disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
                ‹ Previous
              </button>
              {pages.map((p) => (
                <button key={p} className={`page${p === page ? " active" : ""}`} aria-current={p === page ? "page" : undefined} onClick={() => setPage(p)}>
                  {p * PAGE + 1}–{Math.min(512, (p + 1) * PAGE)}
                </button>
              ))}
              <button disabled={first + PAGE > 512} onClick={() => setPage((p) => p + 1)}>
                Next ›
              </button>
            </div>
          ) : (
            <b>{one ? one.name : `Channels in use${inUse.length > 64 ? " (first 64)" : ""}`}</b>
          )}
          <span className="hint">{sel.size > 1 ? `${sel.size} channels selected — they move together` : "Click a channel number to inspect it; Ctrl/Shift-click selects several"}</span>
          <span className="lx-spacer" />
          <button onClick={() => l.deskFullOn(universe)} title="All light-output channels to full (not pan/tilt/strobe)">
            FULL ON
          </button>
          <button onClick={() => l.deskClear(universe)} title="Clears the desk faders only. Something else (a show, the Director, reactive mappings, DJ integration, sound lights) can still be controlling the lights — use RESET ALL (top of the Lighting page) to stop everything.">
            ZERO DESK
          </button>
        </div>
        {!channels.length && <p className="hint">Nothing is above zero. Choose “All channels” or a fixture on the left.</p>}
        <div className="lx-faders">
          {channels.map((ch) => {
            const c = map[ch];
            const d = l.engine.getLayerValue(LAYER_DESK, universe, ch);
            const v = out[ch - 1];
            const link = cfg.sound.channelLinks.find((x) => x.universe === universe && x.channel === ch);
            const tint = channelTint(c?.channel, v);
            return (
              <div key={ch} className={`lx-fader ${v > 0 ? "lit" : ""} ${tint.brightness ? "bright" : ""} ${sel.has(ch) ? "selected" : ""} ${focus === ch ? "focus" : ""} ${c ? "patched" : ""} ${link ? "linked" : ""}`} style={{ ["--fx" as string]: c ? colours.get(c.fixture.defId) : undefined, ["--c" as string]: tint.colour, ["--v" as string]: v / 255 }}>
                <button className="lx-ch" onClick={(e) => toggleSel(ch, e)} title={c ? `${c.fixture.name} — ${c.channel.name}${capabilityAt(c.channel, v) ? `\nNow: ${capabilityAt(c.channel, v)}` : ""}` : "Unpatched"}>
                  {String(ch).padStart(3, "0")}
                </button>
                <span className="lx-fix">{c?.fixture.name ?? ""}</span>
                <span className="lx-fn">{c?.channel.name ?? ""}</span>
                <div className="lx-fader-body">
                  <div className="lx-live" title={`Output ${v}`} />
                  <input className="vfader" type="range" min={0} max={255} step={1} value={d} onPointerDown={() => setFocus(ch)} onChange={(e) => move(ch, Number(e.target.value))} aria-label={`Channel ${ch}`} />
                </div>
                <output title="Desk fader value">{d}</output>
                <small className="lx-out" title="The coloured bar shows what is actually being sent">{v !== d ? `out ${v}` : "\u00a0"}</small>
                <button className={`lx-link ${link ? "on" : ""} ${focus === ch ? "editing" : ""}`} onClick={() => setFocus(ch)} title={link ? `Driven by sound: ${LINK_SOURCES.find(([x]) => x === link.source)?.[1]} · ${LINK_MODES.find(([x]) => x === link.mode)?.[1]}` : "Allocate this channel to part of the music"}>
                  ♪{link ? ` ${LINK_SHORT[link.source]}` : ""}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      <aside className="lux-desk-inspect">
        <section className="lx-panel">
          <h4>CHANNEL</h4>
          {focus === null ? (
            <p className="hint">Click a channel number, a fader or ♪ to see what it does, what is controlling it and to link it to the music.</p>
          ) : (
            <>
              <p className="lux-desk-title">
                <b>CH {String(focus).padStart(3, "0")}</b> {info ? `${info.fixture.name} — ${info.channel.name}` : "Unpatched"}
              </p>
              <dl>
                <dt>Desk fader</dt>
                <dd>
                  <input type="number" min={0} max={255} value={desk} aria-label="Desk value" onChange={(e) => move(focus, Math.max(0, Math.min(255, Number(e.target.value) || 0)))} />
                </dd>
                <dt>Output</dt>
                <dd>{live}</dd>
                {info && capabilityAt(info.channel, live) && (
                  <>
                    <dt>Doing</dt>
                    <dd>{capabilityAt(info.channel, live)}</dd>
                  </>
                )}
              </dl>
              <p className={holder ? "warn" : "hint"}>
                {l.engine.isBlackout()
                  ? "Blackout is on, so every output is zero."
                  : l.engine.isFrozen()
                    ? "Output is frozen: fader moves will not show until it is released."
                    : holder
                      ? holder.claimed
                        ? `${holder.layer} has taken this channel, so the desk fader has no effect.`
                        : `${holder.layer} is holding it higher than the desk fader.`
                      : "The desk fader is in control."}
              </p>
            </>
          )}
        </section>
        {focus !== null && <SoundLinkEditor l={l} universe={universe} channel={focus} info={map[focus]} />}
      </aside>
    </div>
  );
}

const LINK_SHORT: Record<LinkSource, string> = { low: "BASS", mid: "MID", high: "HIGH", amplitude: "LVL", beat: "BEAT", downbeat: "BAR" };

/** Allocate one desk channel to part of the music (Sound Activated Light Control). */
function SoundLinkEditor({ l, universe, channel, info }: { l: LightingService; universe: number; channel: number; info: ReturnType<typeof channelMap>[number] }) {
  const cfg = useLightingConfig(l);
  const existing = cfg.sound.channelLinks.find((x) => x.universe === universe && x.channel === channel);
  const caps = info?.channel.capabilities;
  const laser = !!(info && findDef(l.defs, info.fixture.defId)?.laser);
  const fresh: Omit<ChannelLink, "universe" | "channel"> = {
    source: info?.channel.type === "laser" || caps?.length ? "beat" : "high",
    mode: caps?.length ? "step" : "follow",
    min: 0,
    max: 255,
    steps: 8,
    useRanges: !!caps?.length,
  };
  const link = existing ?? null;
  const v = link ?? fresh;
  const save = (patch: Partial<ChannelLink>) => l.setChannelLink(universe, channel, { ...v, ...patch });
  const steps = v.mode === "follow" ? [] : linkSteps(v, caps);
  return (
    <div className="lx-link-editor">
      <div className="lx-row">
        <b>
          ♪ CH {String(channel).padStart(3, "0")}
          {info ? ` · ${info.fixture.name} — ${info.channel.name}` : " · unpatched"}
        </b>
      </div>
      {!link ? (
        <div className="lx-row">
          <span className="hint">Drive this channel from the music instead of its fader, e.g. a laser's pattern changing on every beat, or a gobo following the highs.</span>
          <button className="primary" onClick={() => l.setChannelLink(universe, channel, fresh)}>
            Link to sound
          </button>
        </div>
      ) : (
        <>
          <div className="lx-row">
            <label>
              Follows{" "}
              <select value={link.source} onChange={(e) => save({ source: e.target.value as LinkSource })}>
                {LINK_SOURCES.map(([x, t]) => (
                  <option key={x} value={x}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Mode{" "}
              <select value={link.mode} onChange={(e) => save({ mode: e.target.value as LinkMode })}>
                {LINK_MODES.map(([x, t]) => (
                  <option key={x} value={x}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Min <input type="number" min={0} max={255} value={link.min} onChange={(e) => save({ min: Math.max(0, Math.min(255, Number(e.target.value) || 0)) })} />
            </label>
            <label>
              Max <input type="number" min={0} max={255} value={link.max} onChange={(e) => save({ max: Math.max(0, Math.min(255, Number(e.target.value) || 0)) })} />
            </label>
            {link.mode !== "follow" && caps?.length ? (
              <label title="Step through the channel's named ranges from its fixture definition">
                <input type="checkbox" checked={link.useRanges} onChange={(e) => save({ useRanges: e.target.checked })} /> Use the channel's ranges ({caps.length})
              </label>
            ) : null}
            {link.mode !== "follow" && !(link.useRanges && caps?.length) && (
              <label>
                Steps <input type="number" min={2} max={64} value={link.steps} onChange={(e) => save({ steps: Math.max(2, Math.min(64, Number(e.target.value) || 2)) })} />
              </label>
            )}
            <span className="lx-spacer" />
            <button onClick={() => l.setChannelLink(universe, channel, null)}>Remove link</button>
          </div>
          <p className="hint">
            {link.mode === "follow"
              ? `Value moves between ${Math.min(link.min, link.max)} and ${Math.max(link.min, link.max)} with the ${LINK_SOURCES.find(([x]) => x === link.source)?.[1].toLowerCase()}.`
              : `On each ${link.source === "low" ? "bass hit" : link.source === "mid" ? "mid hit" : link.source === "high" ? "high hit" : link.source === "downbeat" ? "bar" : "beat"} → ${link.mode === "step" ? "next" : "a random"} value of: ${steps.map((x) => (caps?.length && link.useRanges ? `${x} (${capabilityAt(info?.channel, x) ?? ""})` : x)).join(", ")}`}
            {". "}Active while sound control is on; the fader takes over when it's off.
          </p>
          {!cfg.sound.enabled && <p className="warn">Sound control is off — switch it on (Virtual Console) for linked channels to follow the music.</p>}
          {laser && !cfg.sound.allowLasers && <p className="warn">This is a laser fixture: it only follows the music once “Allow lasers” is switched on in sound control.</p>}
        </>
      )}
    </div>
  );
}
