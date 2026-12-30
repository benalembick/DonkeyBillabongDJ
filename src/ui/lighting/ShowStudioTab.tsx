/**
 * Lighting → Show Studio (Phase L4D): Library, Sequencer, Arrangement, Clip Launcher and Recorder over the shared
 * ShowStudio controller — the same one the Launchpad profiles, MIDI Learn and keyboard actions use. Presentation
 * only. The lighting show transport never starts, stops or seeks a DJ deck; nothing here arms output, and imported
 * shows are never enabled or played by themselves.
 */
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useApp } from "../context";
import type { ShowStudio } from "../../lighting/show/ShowStudio";
import { ALL_GROUP } from "../../lighting/performance/LightingPerformance";
import { ShowArrangementEditor } from "./ShowArrangementEditor";
import { capabilityLabel, type ImportAnalysis } from "../../lighting/show/library";
import { PATTERN_TEMPLATES } from "../../lighting/show/patterns";
import { RECORD_MODES, RECORD_QUANTISE, SHOW_CATEGORIES, SHOW_CATEGORY_LABELS, type LightingShow, type RecordMode, type RecordQuantise, type ShowCategory } from "../../lighting/show/types";

type Panel = "editor" | "library";
const PANELS: [Panel, string][] = [
  ["editor", "Show editor"],
  ["library", "Library"],
];
const TRANSPORT_NOTE = "The lighting show transport never starts, stops or seeks a DJ deck. Nothing here arms output.";
const MODE_LABEL: Record<RecordMode, string> = { capture: "Live capture (new show)", overdub: "Overdub (new tracks)", replace: "Replace (loop region)", automation: "Automation (armed tracks)" };
const QUANT_LABEL: Record<RecordQuantise, string> = { off: "Original timing", beat: "Nearest beat", bar: "Nearest bar", step: "Nearest step" };
const SLOT_COLOUR: Record<string, string> = { empty: "transparent", available: "#2a3140", queued: "#a07010", playing: "#1f8a3a", recording: "#a02020", stopped: "#3a3a3a", unavailable: "#402020" };

/** Re-render on studio changes and ~10× a second while shown (transport position, launcher states). */
export function useShowStudio(): ShowStudio {
  const { showStudio } = useApp();
  const [, setV] = useState(0);
  useEffect(() => {
    let raf = 0;
    const bump = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        setV((v) => v + 1);
      });
    };
    const off = showStudio.on("change", bump);
    const timer = setInterval(bump, 100);
    return () => {
      off();
      clearInterval(timer);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [showStudio]);
  return showStudio;
}

/** A screen that shows one section at a time holds it open: there is nothing to collapse it in favour of. */
export const FixedOpen = createContext(false);

export function Collapsible({ id, title, children, defaultOpen = true }: { id: string; title: ReactNode; children: ReactNode; defaultOpen?: boolean }) {
  const fixed = useContext(FixedOpen);
  const key = `dbdj.ui.showStudio.${id}`;
  const [open, setOpen] = useState(() => {
    try {
      const v = localStorage.getItem(key);
      return v === null ? defaultOpen : v === "1";
    } catch {
      return defaultOpen;
    }
  });
  const toggle = () =>
    setOpen((o) => {
      try {
        localStorage.setItem(key, o ? "0" : "1");
      } catch {
        /* storage unavailable */
      }
      return !o;
    });
  if (fixed)
    return (
      <section className="lx-panel lss-panel">
        <h4>{title}</h4>
        {children}
      </section>
    );
  return (
    <section className={`lx-panel lss-panel${open ? "" : " closed"}`}>
      <h4>
        <button className="tiny lss-collapse" onClick={toggle} aria-expanded={open}>
          {open ? "▾" : "▸"}
        </button>{" "}
        {title}
      </h4>
      {open && children}
    </section>
  );
}

export function ShowStudioTab() {
  const s = useShowStudio();
  const [panel, setPanel] = useState<Panel>(() => {
    try {
      return localStorage.getItem("dbdj.ui.showStudioPanel") === "library" ? "library" : "editor";
    } catch {
      return "editor";
    }
  });
  const choose = (p: Panel) => {
    setPanel(p);
    try {
      localStorage.setItem("dbdj.ui.showStudioPanel", p);
    } catch {
      /* ignore */
    }
  };
  const nav = (
    <nav className="lux-studio-nav" aria-label="Show Studio">
      {PANELS.map(([id, label]) => (
        <button key={id} className={panel === id ? "lit" : ""} aria-current={panel === id ? "page" : undefined} onClick={() => choose(id)}>
          {label}
        </button>
      ))}
    </nav>
  );
  return (
    <div className="lss">
      <TransportBar s={s} />
      {s.getMessages()[0] && <div className="lss-msg">{s.getMessages()[0]}</div>}
      {panel === "library" && <LibraryPanel s={s} onOpen={() => choose("editor")} nav={nav} />}
      {panel === "editor" && (
        <div className="lux-studio">
          <ShowRail s={s} manage={() => choose("library")} nav={nav} />
          <div className="lux-studio-main">
            <LauncherPanel s={s} />
            <ArrangementPanel s={s} />
            <SequencerPanel s={s} />
            <RecorderPanel s={s} />
          </div>
          <ShowInspector s={s} />
        </div>
      )}
    </div>
  );
}

/** The shows, always to hand: click one to load it. Managing them (tags, export, import, templates) is in Library. */
function ShowRail({ s, manage, nav }: { s: ShowStudio; manage: () => void; nav: ReactNode }) {
  const [text, setText] = useState("");
  const loaded = s.transport.showId;
  const shows = s.findShows({ text, category: null, tag: null });
  return (
    <aside className="lx-panel lux-studio-rail">
      {nav}
      <h4>SHOWS</h4>
      <input type="search" placeholder="Search shows…" aria-label="Search shows" value={text} onChange={(e) => setText(e.target.value)} />
      <div className="lux-showlist">
        {shows.map((x) => (
          <button key={x.id} className={loaded === x.id ? "active" : ""} aria-pressed={loaded === x.id} onClick={() => s.load(x.id, { target: s.transport.target })}>
            <span>
              <b>{x.name}</b>
              <small>{SHOW_CATEGORY_LABELS[x.category]}</small>
            </span>
            {loaded === x.id && <em>LOADED</em>}
          </button>
        ))}
        {!shows.length && <p className="hint">{text ? "No shows match." : "No shows yet."}</p>}
      </div>
      <button onClick={() => s.createShow({ name: "New show" }, 4)}>+ New show</button>
      <button className="lux-link" onClick={manage}>Templates, import and export →</button>
      <p className="hint">{TRANSPORT_NOTE}</p>
    </aside>
  );
}

/** Settings and checks for the loaded show. */
function ShowInspector({ s }: { s: ShowStudio }) {
  const { lightingPerformance: lx } = useApp();
  const show = s.show(s.transport.showId);
  if (!show) return <aside className="lx-panel lux-studio-side"><h4>LOADED SHOW</h4><p className="hint">Pick a show on the left.</p></aside>;
  const owned = lx.fixtures().map((f) => ({ f, owners: s.ownersOf(f.id) })).filter((x) => x.owners.length);
  return (
    <aside className="lux-studio-side">
      <section className="lx-panel">
        <h4>LOADED SHOW</h4>
        <b>{show.name}</b>
        <label className="lux-field" title="Scales every brightness contribution of this show">
          Show intensity {Math.round(show.intensity * 100)}%
          <input type="range" min={0} max={1} step={0.05} value={show.intensity} onChange={(e) => s.setShowProps(show.id, { intensity: Number(e.target.value) })} />
        </label>
        <p className="hint">The Master at the top then scales all output.</p>
      </section>
      <Collapsible id="compat" title="FIXTURE COMPATIBILITY" defaultOpen={false}>
        {show.tracks.map((t) => (
          <div key={t.id} className="lx-row wrap">
            <span className="lss-role">{t.name}</span>
            <Compat s={s} showId={show.id} trackId={t.id} />
          </div>
        ))}
      </Collapsible>
      <Collapsible id="owners" title="WHAT DRIVES EACH FIXTURE">
        {owned.length ? (
          <div className="lss-owners">
            {owned.map(({ f, owners }) => (
              <span key={f.id} className="lss-owner">
                {f.name}: {owners.map((o) => show.tracks.find((t) => t.id === o)?.name ?? (o.startsWith("live:clip:") ? "launched clip" : o)).join(", ")}
              </span>
            ))}
          </div>
        ) : (
          <p className="hint">No show tracks drive fixtures right now. Manual overrides and the Director are shown under Live Performance.</p>
        )}
      </Collapsible>
    </aside>
  );
}

// ───────────── transport ─────────────

function TransportBar({ s }: { s: ShowStudio }) {
  const t = s.transport;
  const show = s.show(t.showId);
  const bar = Math.floor(t.position / 4) + 1;
  const beat = Math.floor(t.position % 4) + 1;
  return (
    <div className="lss-transport">
      <b className="lux-loaded">{show ? show.name : "No show loaded"}</b>
      <button className={t.playing ? "lit" : ""} disabled={!show} onClick={() => (t.playing ? s.pause() : s.play())}>
        {t.playing ? "❚❚ Pause" : "▶ Play"}
      </button>
      <button disabled={!show} onClick={() => s.stop()}>
        ■ Stop
      </button>
      <button disabled={!show} onClick={() => s.restartShow()}>
        ⏮ Restart
      </button>
      <button disabled={!show?.markers.length} onClick={() => s.stepSection(-1)}>
        ◀ Section
      </button>
      <button disabled={!show?.markers.length} onClick={() => s.stepSection(1)}>
        Section ▶
      </button>
      <span className="lss-pos" title="Bar . beat of the lighting show">
        {show ? `${bar}.${beat}` : "—"}
        {show && <progress max={Math.max(1, show.duration)} value={Math.min(t.position, show.duration)} />}
      </span>
      {(() => {
        const rehearsing = t.target === "preview" || s.launcherTarget === "preview";
        return (
          <span className="lux-target" role="group" aria-label="Output of the show">
            <button className={rehearsing ? "preview" : ""} aria-pressed={rehearsing} onClick={() => s.setTarget("preview")} title="Hear the show only in the isolated lighting preview">
              Preview
            </button>
            <button className={rehearsing ? "go" : "live"} aria-pressed={!rehearsing} onClick={() => rehearsing && s.goLive()} title="The explicit step from rehearsal to the live output">
              {rehearsing ? "GO LIVE" : "● LIVE"}
            </button>
          </span>
        );
      })()}
      {t.waiting && <span className="hint">{t.waiting}</span>}
      <button disabled={!s.canUndo()} title={s.canUndo() ? `Undo: ${s.canUndo()}` : "Nothing to undo"} onClick={() => s.undo()}>
        Undo
      </button>
      <button disabled={!s.canRedo()} title={s.canRedo() ? `Redo: ${s.canRedo()}` : "Nothing to redo"} onClick={() => s.redo()}>
        Redo
      </button>
    </div>
  );
}

// ───────────── library ─────────────

function LibraryPanel({ s, onOpen, nav }: { s: ShowStudio; onOpen: () => void; nav: ReactNode }) {
  const [text, setText] = useState("");
  const [category, setCategory] = useState<ShowCategory | "">("");
  const [tag, setTag] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [remapFor, setRemapFor] = useState<string | null>(null);
  const shows = s.findShows({ text, category: category || null, tag: tag || null });
  const togglePick = (id: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const doExport = (includeResources: boolean) => {
    const json = s.exportShows([...picked], { includeResources });
    if (!json) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([json], { type: "application/json" }));
    a.download = `lighting-shows-${new Date().toISOString().slice(0, 10)}.dbdj-show.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  return (
    <div className="lux-studio lux-lib">
      <aside className="lx-panel lux-studio-rail">
        {nav}
        <h4>FIND AND MANAGE</h4>
        <input type="search" placeholder="Search name, description, tag, track…" value={text} onChange={(e) => setText(e.target.value)} />
        <select value={category} onChange={(e) => setCategory(e.target.value as ShowCategory | "")}>
          <option value="">All categories</option>
          {SHOW_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {SHOW_CATEGORY_LABELS[c]}
            </option>
          ))}
        </select>
        <select value={tag} onChange={(e) => setTag(e.target.value)}>
          <option value="">Any tag</option>
          {s.allTags().map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
        <button onClick={() => s.createShow({ name: "New show" }, 4)}>+ New show</button>
        <button disabled={!picked.size} onClick={() => doExport(false)} title="Portable versioned JSON (shows + the patterns they use)">
          Export {picked.size || ""}
        </button>
        <button disabled={!picked.size} onClick={() => doExport(true)} title="Also include copies of the scenes and effect presets the shows use">
          Export with scenes / presets
        </button>
        <p className="hint">Tick shows in the list to export them.</p>
        <p className="hint">{TRANSPORT_NOTE}</p>
      </aside>
      <div className="lux-studio-main">
      <Collapsible id="library" title="SHOW LIBRARY">
        <table className="lss-table">
          <thead>
            <tr>
              <th />
              <th>Show</th>
              <th>Category</th>
              <th>Tags</th>
              <th>Track</th>
              <th>Warnings</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {shows.map((x) => (
              <ShowRow key={x.id} s={s} show={x} picked={picked.has(x.id)} onPick={() => togglePick(x.id)} onOpen={onOpen} onRemap={() => setRemapFor(x.id)} />
            ))}
            {!shows.length && (
              <tr>
                <td colSpan={7} className="hint">
                  No shows {text || category || tag ? "match" : "yet — create one, start from a template or import a show"}.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </Collapsible>
      {remapFor && <RemapPanel s={s} showId={remapFor} onClose={() => setRemapFor(null)} />}
      <TemplatesPanel s={s} />
      <ImportPanel s={s} />
      </div>
    </div>
  );
}

function ShowRow({ s, show, picked, onPick, onOpen, onRemap }: { s: ShowStudio; show: LightingShow; picked: boolean; onPick: () => void; onOpen: () => void; onRemap: () => void }) {
  const missing = s.missingResources(show.id).filter((m) => m.kind !== "group" && m.kind !== "fixture");
  // Director tracks drive the Lighting Director, not fixtures.
  const noTarget = show.tracks.filter((t) => t.kind !== "director" && !t.target.groups.length && !t.target.fixtures.length).length;
  return (
    <tr>
      <td>
        <input type="checkbox" checked={picked} onChange={onPick} aria-label={`Select ${show.name} for export`} />
      </td>
      <td>
        <b>{show.name}</b>
        {show.description && <div className="hint">{show.description}</div>}
      </td>
      <td>{SHOW_CATEGORY_LABELS[show.category]}</td>
      <td>
        <input className="lss-tags" defaultValue={show.tags.join(", ")} onBlur={(e) => s.setTags(show.id, e.target.value.split(","))} aria-label="Tags (comma separated)" />
      </td>
      <td>
        <TrackLink s={s} show={show} />
      </td>
      <td>
        {missing.length > 0 && (
          <span className="lss-warn" title={missing.map((m) => `${m.kind} ${m.name ?? m.id}: ${m.where.join("; ")}`).join("\n")}>
            ⚠ {missing.length} missing
          </span>
        )}
        {noTarget > 0 && (
          <span className="lss-warn" title="Tracks without fixtures drive nothing — map their roles (Remap)">
            {" "}
            ⚠ {noTarget} unmapped track(s)
          </span>
        )}
      </td>
      <td className="lss-actions">
        <button
          onClick={() => {
            s.load(show.id, { target: s.transport.target });
            onOpen();
          }}
        >
          Open
        </button>
        <button
          onClick={() => {
            s.load(show.id, { target: "preview" });
            s.play();
          }}
          title="Hear it in the isolated preview"
        >
          Preview
        </button>
        <button onClick={onRemap}>Remap</button>
        <button
          onClick={() => {
            const n = window.prompt("Rename show", show.name);
            if (n) s.renameShow(show.id, n);
          }}
        >
          Rename
        </button>
        <button
          onClick={() => {
            const n = window.prompt("Save as", `${show.name} copy`);
            if (n) s.saveShowAs(show.id, n);
          }}
        >
          Save as
        </button>
        <button onClick={() => s.saveAsTemplate(show.id)}>As template</button>
        <button onClick={() => window.confirm(`Delete "${show.name}"? (Undo restores it.)`) && s.deleteShow(show.id)}>Delete</button>
      </td>
    </tr>
  );
}

/** Associate a show with the track loaded on a deck (by its stable library ref), or remove the association. */
function TrackLink({ s, show }: { s: ShowStudio; show: LightingShow }) {
  const { engine } = useApp();
  const decks = engine.getState().decks.map((d, i) => ({ i, track: d.track })).filter((d) => d.track?.ref);
  return (
    <span className="lss-track-link">
      {show.trackTitle ?? <span className="hint">—</span>}
      <select
        value=""
        aria-label="Associate with a track"
        onChange={(e) => {
          const v = e.target.value;
          if (v === "none") s.associateTrack(show.id, null);
          else if (v) {
            const t = engine.getState().decks[Number(v)]?.track;
            if (t?.ref) s.associateTrack(show.id, { ref: t.ref, title: t.title ?? null });
          }
        }}
      >
        <option value="">Link…</option>
        {decks.map((d) => (
          <option key={d.i} value={d.i}>
            Track on deck {"ABCD"[d.i]}: {d.track!.title ?? "untitled"}
          </option>
        ))}
        {show.trackRef && <option value="none">Remove the track link</option>}
      </select>
    </span>
  );
}

function RemapPanel({ s, showId, onClose }: { s: ShowStudio; showId: string; onClose: () => void }) {
  const { lightingPerformance: lx } = useApp();
  const show = s.show(showId);
  const groups = [{ id: ALL_GROUP, name: "All fixtures" }, ...lx.groups().map((g) => ({ id: g.id, name: g.name }))];
  const [issues, setIssues] = useState<string[] | null>(null);
  if (!show) return null;
  const roles = [...new Set(show.tracks.map((t) => t.role).filter((r): r is string => !!r))];
  return (
    <Collapsible id="remap" title={`REMAP "${show.name}" TO THIS RIG`}>
      <p className="hint">Map each logical role to your fixture groups. Nothing is invented: tracks whose fixtures can't do what the clips ask are reported, and simply drive nothing there.</p>
      {roles.map((r) => {
        const t = show.tracks.find((x) => x.role === r)!;
        return (
          <div key={r} className="lx-row wrap">
            <span className="lss-role">{r}</span>
            <select
              value={t.target.groups[0] ?? ""}
              onChange={(e) => {
                const res = s.remapShow(showId, { roles: { [r]: e.target.value ? [e.target.value] : [] } });
                setIssues(res.issues);
              }}
            >
              <option value="">— no fixtures —</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
            <Compat s={s} showId={showId} trackId={t.id} />
          </div>
        );
      })}
      {!roles.length && <p className="hint">This show's tracks have no roles — set each track's fixtures in the Arrangement.</p>}
      {issues && issues.length > 0 && (
        <ul className="lss-issues">
          {issues.map((i) => (
            <li key={i}>⚠ {i}</li>
          ))}
        </ul>
      )}
      <button onClick={onClose}>Done</button>
    </Collapsible>
  );
}

function Compat({ s, showId, trackId }: { s: ShowStudio; showId: string; trackId: string }) {
  const c = s.trackCompatibility(showId, trackId);
  return (
    <span className="lss-compat">
      {c.map((x) => (
        <span key={x.cap} className={`lss-cap ${x.status}`} title={`${x.supported} of ${x.total} fixtures support ${capabilityLabel(x.cap)}`}>
          {capabilityLabel(x.cap)}: {x.status === "ok" ? "✓" : x.status === "partial" ? `partial (${x.supported}/${x.total})` : "incompatible"}
        </span>
      ))}
    </span>
  );
}

function TemplatesPanel({ s }: { s: ShowStudio }) {
  return (
    <Collapsible id="templates" title="TEMPLATES" defaultOpen={false}>
      <p className="hint">Generic starting points: tracks carry roles and no fixtures until you remap them. Conservative defaults (80 % intensity, gentle fades, no strobe, no laser); safety limits still apply.</p>
      <div className="lss-templates">
        {s.templates().map((t) => (
          <div key={t.id} className="lss-template">
            <b>{t.name}</b>
            {!t.builtIn && <span className="hint"> (yours)</span>}
            <div className="hint">{t.description}</div>
            {t.shows.length > 0 && <div className="hint">Shows: {t.shows.join(" · ")}</div>}
            <button onClick={() => s.createFromTemplate(t.id)}>Create show</button>
          </div>
        ))}
      </div>
    </Collapsible>
  );
}

function ImportPanel({ s }: { s: ShowStudio }) {
  const { lightingPerformance: lx } = useApp();
  const [a, setA] = useState<ImportAnalysis | null>(null);
  const [groupMap, setGroupMap] = useState<Record<string, string>>({});
  const [replacements, setReplacements] = useState<Record<string, string>>({});
  const [onConflict, setOnConflict] = useState<"copy" | "skip">("copy");
  const [includeResources, setIncludeResources] = useState(true);
  const [result, setResult] = useState<string | null>(null);
  const env = useMemo(() => s.resourceEnv(), [s, a]);
  const groups = [{ id: ALL_GROUP, name: "All fixtures" }, ...lx.groups().map((g) => ({ id: g.id, name: g.name }))];
  const read = async (f: File | undefined) => {
    if (!f) return;
    const text = await f.text();
    const an = s.analyseImport(text);
    setA(an);
    setResult(null);
    setGroupMap(Object.fromEntries(an.groups.map((g) => [g.id, g.suggestion ?? ""])));
    setReplacements({});
  };
  const doImport = () => {
    if (!a) return;
    const res = s.importShows(a, { groupMap: Object.fromEntries(Object.entries(groupMap).map(([k, v]) => [k, v ? [v] : []])), replacements: Object.fromEntries(Object.entries(replacements).filter(([, v]) => v)), onConflict }, { includeResources });
    setResult(res.error ?? `Imported ${res.imported.length} show(s)${res.skipped.length ? ` · skipped: ${res.skipped.join(", ")}` : ""}. Nothing plays until you play it; output is not armed.`);
    if (!res.error) setA(null);
  };
  const optionsFor = (kind: string): [string, string][] => {
    const m = kind === "scene" ? env.scenes : kind === "effectPreset" ? env.effectPresets : kind === "positionPreset" ? env.positionPresets : kind === "pattern" ? env.patterns : kind === "mapping" ? env.mappings : kind === "style" ? env.styles : null;
    return m ? [...m] : [];
  };
  return (
    <Collapsible id="import" title="IMPORT" defaultOpen={false}>
      <div className="lx-row wrap">
        <input type="file" accept=".json,application/json" onChange={(e) => void read(e.target.files?.[0])} />
        <span className="hint">Imported shows are validated first; existing shows, scenes and presets are never overwritten; fixture patch addresses are never changed.</span>
      </div>
      {result && <p className="lss-msg">{result}</p>}
      {a && (
        <div className="lss-import">
          {a.errors.map((e) => (
            <p key={e} className="lss-warn">
              ✖ {e}
            </p>
          ))}
          {a.warnings.map((w) => (
            <p key={w} className="hint">
              {w}
            </p>
          ))}
          {a.pkg && !a.errors.length && (
            <>
              <h5>Shows</h5>
              <ul>
                {a.shows.map((x) => (
                  <li key={x.id}>
                    {x.name} {x.conflict === "id" ? <span className="lss-warn">(already here — {onConflict === "copy" ? "imported as a copy" : "skipped"})</span> : x.conflict === "name" ? <span className="hint">(same name as one of yours — imported as "{x.name} (imported)")</span> : null}
                  </li>
                ))}
              </ul>
              <label>
                Shows already here:{" "}
                <select value={onConflict} onChange={(e) => setOnConflict(e.target.value as "copy" | "skip")}>
                  <option value="copy">Import as a copy</option>
                  <option value="skip">Skip</option>
                </select>
              </label>
              <h5>Fixture groups</h5>
              {a.groups.map((g) => (
                <div key={g.id} className="lx-row wrap">
                  <span className="lss-role">
                    {g.name ?? g.id}
                    {g.roles.length > 0 && <span className="hint"> ({g.roles.join(", ")})</span>}
                  </span>
                  →
                  <select value={groupMap[g.id] ?? ""} onChange={(e) => setGroupMap({ ...groupMap, [g.id]: e.target.value })}>
                    <option value="">— no fixtures (drives nothing) —</option>
                    {groups.map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name}
                      </option>
                    ))}
                  </select>
                  <span className="hint">needs: {g.capabilities.map(capabilityLabel).join(", ") || "—"}</span>
                </div>
              ))}
              {a.fixtures.some((f) => !f.present) && <p className="hint">Fixtures not on this rig ({a.fixtures.filter((f) => !f.present).map((f) => f.name ?? f.id).join(", ")}) drive nothing until you edit those tracks.</p>}
              {a.missing.length > 0 && (
                <>
                  <h5>Missing resources</h5>
                  {a.missing.map((m) => (
                    <div key={`${m.kind}:${m.id}`} className="lx-row wrap">
                      <span>
                        {m.kind} "{m.name ?? m.id}" {m.included ? <span className="hint">(copy included)</span> : <span className="lss-warn">(missing)</span>}
                      </span>
                      {!m.included && optionsFor(m.kind).length > 0 && (
                        <select value={replacements[`${m.kind}:${m.id}`] ?? ""} onChange={(e) => setReplacements({ ...replacements, [`${m.kind}:${m.id}`]: e.target.value })}>
                          <option value="">Keep and flag (clip kept, drives nothing)</option>
                          {optionsFor(m.kind).map(([id, name]) => (
                            <option key={id} value={id}>
                              Use "{name}"
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  ))}
                </>
              )}
              <label>
                <input type="checkbox" checked={includeResources} onChange={(e) => setIncludeResources(e.target.checked)} /> Add included scenes / effect presets that aren't here (on free pads)
              </label>
              <div className="lx-row">
                <button className="lit" onClick={doImport}>
                  Import
                </button>
                <button onClick={() => setA(null)}>Cancel</button>
              </div>
            </>
          )}
        </div>
      )}
    </Collapsible>
  );
}

// ───────────── sequencer ─────────────

function SequencerPanel({ s }: { s: ShowStudio }) {
  const p = s.focused();
  const page = s.seq.page;
  const first = page * 8;
  return (
    <>
      <Collapsible id="patterns" title="STEP SEQUENCER — PATTERNS" defaultOpen={false}>
        <div className="lx-row wrap">
          <select value={p?.id ?? ""} onChange={(e) => s.focusPattern(e.target.value || null)} aria-label="Focused pattern">
            {s.patterns().map((x) => (
              <option key={x.id} value={x.id}>
                {x.slot ? `${x.slot}. ` : ""}
                {x.name}
              </option>
            ))}
          </select>
          <select value="" onChange={(e) => e.target.value && s.focusPattern(s.createPattern(e.target.value === "blank" ? null : e.target.value)?.id ?? null)} aria-label="New pattern">
            <option value="">+ New pattern…</option>
            {PATTERN_TEMPLATES.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          {p && (
            <>
              <button className={s.isLive(p.id) ? "lit" : ""} onClick={() => s.launchPattern(p.id)}>
                {s.isLive(p.id) ? "■ Stop" : s.queuedLaunch(p.id) ? "Queued…" : "▶ Launch"}
              </button>
              <button onClick={() => s.previewPattern(p.id)} title="Hear it in the isolated preview">
                Preview
              </button>
            </>
          )}
          <button disabled={!s.livePatterns().length} onClick={() => s.stopPatterns()}>
            Stop all patterns
          </button>
        </div>
      </Collapsible>
      {p && (
        <Collapsible id="steps" title={`STEPS — ${p.name} (${p.length} steps, ${p.resolution})`}>
          <div className="lx-row">
            <button disabled={page <= 0} onClick={() => s.stepPage(-1)}>
              ◀
            </button>
            <span>
              Page {page + 1} / {s.pageCount()}
            </span>
            <button disabled={page >= s.pageCount() - 1} onClick={() => s.stepPage(1)}>
              ▶
            </button>
          </div>
          <div className="lss-steps" role="grid">
            {p.lanes.map((lane, li) => (
              <div key={lane.id} className="lss-lane" role="row">
                <span className="lss-lane-name" style={{ borderColor: lane.colour }}>
                  {lane.name}
                  {!lane.target.groups.length && !lane.target.fixtures.length && <span className="lss-warn" title="This lane has no fixtures"> ⚠</span>}
                </span>
                {Array.from({ length: 8 }, (_, i) => first + i)
                  .filter((i) => i < p.length)
                  .map((i) => {
                    const st = lane.steps[i];
                    return <button key={i} role="gridcell" className={`lss-step${st.on ? " on" : ""}`} style={st.on ? { background: lane.colour, opacity: 0.4 + 0.6 * st.intensity } : undefined} aria-pressed={st.on} title={`Step ${i + 1}${st.on ? ` · ${Math.round(st.intensity * 100)}%` : ""}`} onClick={() => s.toggleStep(p.id, li, i)} />;
                  })}
              </div>
            ))}
          </div>
        </Collapsible>
      )}
    </>
  );
}

// ───────────── arrangement ─────────────

function ArrangementPanel({ s }: { s: ShowStudio }) {
  const show = s.show(s.transport.showId);
  return (
    <Collapsible id="arrangement" title={show ? `TIMELINE — ${show.name}` : "TIMELINE"}>
      {show ? <ShowArrangementEditor s={s} show={show} /> : <p className="hint lss-empty">Pick a show on the left to see its timeline.</p>}
    </Collapsible>
  );
}

// ───────────── clip launcher ─────────────

function LauncherPanel({ s }: { s: ShowStudio }) {
  const show = s.launcherShow();
  return (
    <Collapsible id="launcher" title={`CLIP LAUNCHER${show ? ` — ${show.name}` : ""}`}>
      <div className="lx-row wrap">
        <select value={show?.id ?? ""} onChange={(e) => s.focusLauncher({ showId: e.target.value || null })} aria-label="Launcher show">
          {s.shows().map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
        <button onClick={() => s.stepLauncherBank("row", -1)}>Rows ▲</button>
        <button onClick={() => s.stepLauncherBank("row", 1)}>Rows ▼</button>
        <button onClick={() => s.stepLauncherBank("col", -1)}>◀ Tracks</button>
        <button onClick={() => s.stepLauncherBank("col", 1)}>Tracks ▶</button>
        <button disabled={!s.playingSlots().length} onClick={() => s.stopAllClips()}>
          Stop all clips
        </button>
        <label title="Rehearse clip launching in the isolated preview; GO LIVE switches it to the live output">
          <input type="checkbox" checked={s.launcherTarget === "preview"} onChange={(e) => s.setLauncherTarget(e.target.checked ? "preview" : "live")} /> Rehearse in preview
        </label>
      </div>
      {!show ? (
        <p className="hint">Create a show first (+ New show).</p>
      ) : (
        <div className="lss-launcher" role="grid">
          <div className="lss-lrow lss-lhead" role="row">
            {Array.from({ length: 8 }, (_, col) => (
              <span key={col} role="columnheader" className="lss-colhead" title={s.launcherCell(0, col)?.track.name ?? ""}>
                {s.launcherCell(0, col)?.track.name ?? ""}
              </span>
            ))}
          </div>
          {Array.from({ length: 8 }, (_, row) => (
            <div key={row} className="lss-lrow" role="row">
              {Array.from({ length: 8 }, (_, col) => {
                const cell = s.launcherCell(row, col);
                const state = s.slotState(row, col);
                const problem = cell?.slot ? s.slotProblem(cell.show, cell.slot) : null;
                return (
                  <button key={col} role="gridcell" className={`lss-slot ${state}`} disabled={!cell?.slot} style={{ borderColor: cell?.slot?.clip.colour, background: SLOT_COLOUR[state] }} title={cell ? `${cell.track.name} · row ${cell.row + 1}${cell.slot ? ` · ${cell.slot.clip.name} (${cell.slot.mode}, ${cell.slot.quantize})` : " · empty"}${problem ? ` — ${problem}` : ""}` : ""} onClick={() => s.launchSlot(row, col)}>
                    {cell?.slot ? cell.slot.clip.name.slice(0, 10) : ""}
                    {problem && " ⚠"}
                  </button>
                );
              })}
              <button className={`lss-rowbtn ${s.rowState(row)}`} onClick={() => s.launchRow(row)} title="Launch every clip on this row">
                ▶
              </button>
            </div>
          ))}
        </div>
      )}
      <p className="hint">Grey = stored · amber = queued (press again to cancel) · green = playing. Launches follow each slot's timing on the master deck's beat grid. Assign clips from the Clip Launcher Launchpad profile or by duplicating arrangement clips.</p>
    </Collapsible>
  );
}

// ───────────── recorder ─────────────

function RecorderPanel({ s }: { s: ShowStudio }) {
  const r = s.recorder;
  const [quantise, setQuantise] = useState<RecordQuantise>("off");
  const take = r.take;
  return (
    <>
      <Collapsible id="recorder" title="LIGHTING PERFORMANCE RECORDER">
        <p className="hint">Records what you do as lighting actions (looks, scenes, effects, FX moves, reactive / Director changes, markers) — never DMX values, output arming, blackout release or safety settings. Independent of DJ audio recording.</p>
        <div className="lx-row wrap">
          <select value={r.mode} disabled={r.recording} onChange={(e) => s.setRecordMode(e.target.value as RecordMode)} aria-label="Recording mode">
            {RECORD_MODES.map((m) => (
              <option key={m} value={m}>
                {MODE_LABEL[m]}
              </option>
            ))}
          </select>
          <button className={r.armed ? "lit rec" : ""} disabled={r.recording} onClick={() => s.armRecord()} title="Start recording when the show plays">
            ARM
          </button>
          {r.recording ? (
            <button className="lit rec" onClick={() => s.stopRecording()}>
              ■ Stop ({r.count})
            </button>
          ) : (
            <button className={s.replaceArmed() ? "lit rec" : ""} onClick={() => s.startRecording(r.mode)}>
              ● Record{r.mode === "replace" && s.replaceArmed() ? " — press again to replace" : ""}
            </button>
          )}
          <button disabled={!s.retroCount()} onClick={() => s.captureRecent(60)} title="Keep the last minute of what you did, even though you weren't recording">
            Capture last minute ({s.retroCount()})
          </button>
          <button onClick={() => s.insertMarker()}>Marker</button>
          <label>
            <input type="checkbox" checked={r.resolved} onChange={(e) => s.setRecordOptions({ resolved: e.target.checked })} /> Also capture resolved looks
          </label>
          <label title="Record what you do in the lighting preview instead of the live output">
            <input type="checkbox" checked={r.rehearsal} disabled={r.recording} onChange={(e) => s.setRehearsal(e.target.checked)} /> Rehearsal
          </label>
        </div>
        {r.recording && <p>Recording · {r.clock === "show" ? "show time" : "free time"} · beat {r.position.toFixed(1)} · {r.count} action(s)</p>}
      </Collapsible>
      {take && (
        <Collapsible id="take" title={`TAKE — ${take.name}`}>
          <p>
            {take.actions.length} action(s) · {(take.to - take.from).toFixed(1)} beats
          </p>
          <div className="lx-row wrap">
            <label>
              Placement
              <select value={quantise} onChange={(e) => setQuantise(e.target.value as RecordQuantise)}>
                {RECORD_QUANTISE.map((q) => (
                  <option key={q} value={q}>
                    {QUANT_LABEL[q]}
                  </option>
                ))}
              </select>
            </label>
            <button className="lit" onClick={() => s.saveTake({ quantise })}>
              Save
            </button>
            <button className={s.discardArmed() ? "lit rec" : ""} onClick={() => s.discardTake()}>
              {s.discardArmed() ? "Press again to discard" : "Discard"}
            </button>
          </div>
          <p className="hint">Quantising is non-destructive: the original recording is kept with the show.</p>
        </Collapsible>
      )}
    </>
  );
}
