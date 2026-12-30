/**
 * Lighting → DJ Integration (Phase L5B). Configuration and status of the DJ ↔ lighting integration: Auto DJ
 * lighting modes, cross-deck / four-deck blending, transition presets, readiness of the loaded tracks, DJ
 * performance triggers (hot cue / loop / roll / stem / …) and their history.
 *
 * Nothing on this page arms output: integration lighting is heard only when the performer has armed the output
 * (or in the lighting preview). Switching any of it off never stops DJ audio.
 */
import { useEffect, useState } from "react";
import { useApp, useEngineState } from "../context";
import { Collapsible, FixedOpen } from "./ShowStudioTab";
import { LatencyPanel, OwnershipPanel, RehearsalPanel } from "./DjIntegrationPanels";
import { ALL_GROUP } from "../../lighting/performance/LightingPerformance";
import { BUILT_IN_PALETTES } from "../../lighting/performance/colours";
import { SECTION_LABELS } from "../../lighting/intelligence/types";
import { AUTO_DJ_DECKS } from "../../autodj/AutoDJ";
import {
  AUTO_DJ_LIGHTING_MODE_HELP,
  AUTO_DJ_LIGHTING_MODE_LABELS,
  AUTO_DJ_LIGHTING_MODES,
  BLEND_CURVES,
  BLEND_SOURCE_LABELS,
  BLEND_SOURCES,
  DECK_FOCUS,
  DECK_FOCUS_LABELS,
  FALLBACK_LABELS,
  FALLBACKS,
  READINESS_LABELS,
  TRIGGER_ACTION_LABELS,
  TRIGGER_ACTIONS,
  TRIGGER_EVENT_LABELS,
  TRIGGER_EVENTS,
  type LightingTrigger,
  type TriggerEvent,
} from "../../lighting/integration/types";
import type { DjLightingIntegration } from "../../lighting/integration/DjLightingIntegration";

const DECK = (i: number) => String.fromCharCode(65 + i);
type Section = "autodj" | "decks" | "ready" | "rehearse" | "triggers" | "latency";
const SECTION_KEY = "dbdj.ui.djLightingSection";
const STEMS = ["Vocals", "Drums", "Bass", "Instruments"];

function useIntegration(): DjLightingIntegration {
  const { djLighting } = useApp();
  const [, setV] = useState(0);
  useEffect(() => {
    const bump = () => setV((v) => v + 1);
    const off = djLighting.on("change", bump);
    const timer = setInterval(bump, 250);
    return () => {
      off();
      clearInterval(timer);
    };
  }, [djLighting]);
  return djLighting;
}

/** Starting points for common triggers (all created DISABLED; conservative fades). */
const TEMPLATES: { label: string; t: Partial<LightingTrigger> }[] = [
  { label: "Hot cue → scene", t: { name: "Drop cue scene", event: "hotcue", action: "scene", durationBeats: 16 } },
  { label: "Loop → colour look", t: { name: "Loop colour", event: "loop.on", action: "look", value: "#00a0ff", durationBeats: 0 } },
  { label: "Beat roll → softer effects", t: { name: "Roll eases effects", event: "roll.on", action: "fxIntensity", intensity: 0.6, durationBeats: 0, fadeInMs: 250, fadeOutMs: 400 } },
  { label: "Vocal isolation → vocal wash", t: { name: "Vocal wash", event: "stem.mute", stem: 1, action: "look", value: "#ffb070", intensity: 0.8, durationBeats: 0 } },
  { label: "Bass swap → palette", t: { name: "Bass swap palette", event: "stem.swap", action: "look", value: "warm", durationBeats: 16 } },
  { label: "Drop section → brightness", t: { name: "Drop lift", event: "section", section: "drop", action: "dim", intensity: 1, durationBeats: 8, minConfidence: 0.7 } },
];

export function DjIntegrationTab() {
  const dj = useIntegration();
  const { lightingPerformance: lx, intelligentLighting: intel, autoDJ, unified, show } = useApp();
  const eng = useEngineState();
  const c = dj.config();
  const groups = [{ id: ALL_GROUP, name: "All fixtures" }, ...lx.groups().map((g) => ({ id: g.id, name: g.name }))];
  const t = dj.transition();
  const preset = dj.preset(c.autoDj.presetId);
  const health = dj.health();
  const auto = autoDJ.getState();
  const [section, setSection] = useState<Section>(() => {
    try {
      return (localStorage.getItem(SECTION_KEY) as Section) || "autodj";
    } catch {
      return "autodj";
    }
  });
  const choose = (next: Section) => {
    setSection(next);
    try {
      localStorage.setItem(SECTION_KEY, next);
    } catch {
      /* preference only */
    }
  };
  const loaded = eng.decks.filter((d) => d.status === "ready" && d.track?.ref);
  const prepared = loaded.filter((d) => dj.readiness(d.track!.ref!).state !== "none").length;
  const triggersOn = c.triggers.filter((x) => x.enabled).length;
  /** Each section with its current state, so the list answers "what is set?" without opening anything. */
  const sections: [Section, string, string][] = [
    ["autodj", "Auto DJ lighting", AUTO_DJ_LIGHTING_MODE_LABELS[c.autoDj.mode]],
    ["decks", "Decks & blending", `Follows: ${DECK_FOCUS_LABELS[c.decks.focus]}`],
    ["ready", "Track readiness", loaded.length ? `${prepared} of ${loaded.length} loaded tracks prepared` : "No tracks loaded"],
    ["rehearse", "Rehearsal", "Try it in the preview"],
    ["triggers", "DJ triggers", c.triggers.length ? `${triggersOn} of ${c.triggers.length} on` : "None yet"],
    ["latency", "Latency", "Timing calibration"],
  ];

  return (
    <div className="lux-dj">
      <aside className="lx-panel lux-dj-nav">
        <label className="lux-dj-enable">
          <input type="checkbox" checked={c.enabled} onChange={(e) => dj.update({ enabled: e.target.checked })} />
          <span>
            <b>DJ lighting {c.enabled ? "ON" : "OFF"}</b>
            <small>Never arms output; switching it off never stops audio.</small>
          </span>
        </label>
        <nav aria-label="DJ Integration sections">
          {sections.map(([id, label, state]) => (
            <button key={id} className={section === id ? "active" : ""} aria-current={section === id ? "page" : undefined} onClick={() => choose(id)}>
              <b>{label}</b>
              <small>{state}</small>
            </button>
          ))}
        </nav>
      </aside>
      <div className="lux-dj-col">
      <FixedOpen.Provider value>
      {!c.enabled && (
        <p className="lux-dj-off">
          DJ lighting is off, so nothing here takes effect yet. <button onClick={() => dj.update({ enabled: true })}>Turn it on</button>
        </p>
      )}
      {section === "autodj" && (
      <Collapsible id="dj-autodj" title="AUTO DJ LIGHTING">
        <div className="lx-row wrap">
          <label>
            Mode{" "}
            <select value={c.autoDj.mode} onChange={(e) => dj.setAutoDj({ mode: e.target.value as typeof c.autoDj.mode })} disabled={!c.enabled}>
              {AUTO_DJ_LIGHTING_MODES.map((m) => (
                <option key={m} value={m}>
                  {AUTO_DJ_LIGHTING_MODE_LABELS[m]}
                </option>
              ))}
            </select>
          </label>
          <span className="hint">{AUTO_DJ_LIGHTING_MODE_HELP[c.autoDj.mode]}</span>
        </div>
        <div className="lx-row wrap">
          <label>
            Transition preset{" "}
            <select value={c.autoDj.presetId} onChange={(e) => dj.setAutoDj({ presetId: e.target.value })}>
              {dj.presets().map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <span className="hint">{preset.description} A saved Transition Lab transition with its own lighting overrides this.</span>
        </div>
        <div className="lx-row wrap">
          <label>
            No prepared lighting →{" "}
            <select value={c.autoDj.fallback} onChange={(e) => dj.setAutoDj({ fallback: e.target.value as typeof c.autoDj.fallback })}>
              {FALLBACKS.map((f) => (
                <option key={f} value={f}>
                  {FALLBACK_LABELS[f]}
                </option>
              ))}
            </select>
          </label>
          <label>
            When Auto DJ stops{" "}
            <select value={c.autoDj.stopBehaviour} onChange={(e) => dj.setAutoDj({ stopBehaviour: e.target.value as typeof c.autoDj.stopBehaviour })}>
              <option value="hold">Hold the current lighting</option>
              <option value="release">Release Auto DJ's lighting</option>
            </select>
          </label>
        </div>
        <div className="lx-row wrap">
          <label className="lx-check">
            <input type="checkbox" checked={c.autoDj.allowMovement} onChange={(e) => dj.setAutoDj({ allowMovement: e.target.checked })} /> Transitions may hand over movement (calibrated heads only)
          </label>
          {c.autoDj.mode === "hybrid" && (
            <>
              <label className="lx-check">
                <input type="checkbox" checked={c.autoDj.allowIntelligent} onChange={(e) => dj.setAutoDj({ allowIntelligent: e.target.checked })} /> Hybrid may use the Lighting Director
              </label>
              <label className="lx-check">
                <input type="checkbox" checked={c.autoDj.allowReactive} onChange={(e) => dj.setAutoDj({ allowReactive: e.target.checked })} /> Hybrid may use reactive mappings
              </label>
            </>
          )}
        </div>
        <p className="hint">
          Auto DJ mixes decks {AUTO_DJ_DECKS.map(DECK).join(" and ")} only — its lighting follows those two decks. Precedence (highest first): blackout / safety → your manual changes → DJ-triggered accents → the Auto DJ transition blend → the playing show → Director / reactive lighting.
        </p>
      </Collapsible>

      )}
      {section === "decks" && (
      <Collapsible id="dj-decks" title="DECKS & BLENDING" defaultOpen={false}>
        <div className="lx-row wrap">
          <label>
            Lighting follows{" "}
            <select value={c.decks.focus} onChange={(e) => dj.setDecks({ focus: e.target.value as typeof c.decks.focus })}>
              {DECK_FOCUS.map((f) => (
                <option key={f} value={f}>
                  {DECK_FOCUS_LABELS[f]}
                </option>
              ))}
            </select>
          </label>
          {c.decks.focus === "pair" && (
            <>
              {[0, 1].map((k) => (
                <select key={k} value={c.decks.pair[k]} aria-label={`Pair deck ${k + 1}`} onChange={(e) => dj.setDecks({ pair: (k === 0 ? [Number(e.target.value), c.decks.pair[1]] : [c.decks.pair[0], Number(e.target.value)]) as [number, number] })}>
                  {eng.decks.map((_, i) => (
                    <option key={i} value={i}>
                      Deck {DECK(i)}
                    </option>
                  ))}
                </select>
              ))}
            </>
          )}
          <label>
            Blend by{" "}
            <select value={c.blend.source} onChange={(e) => dj.setBlend({ source: e.target.value as typeof c.blend.source })}>
              {BLEND_SOURCES.map((s) => (
                <option key={s} value={s}>
                  {BLEND_SOURCE_LABELS[s]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Curve{" "}
            <select value={c.blend.curve} onChange={(e) => dj.setBlend({ curve: e.target.value as typeof c.blend.curve })}>
              {BLEND_CURVES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
        </div>
        {c.decks.focus === "groups" && (
          <div className="lx-dj-deckgroups">
            {eng.decks.map((_, i) => (
              <div key={i} className="lx-row wrap">
                <b>Deck {DECK(i)}</b>
                {lx.groups().map((g) => (
                  <label key={g.id} className="lx-check">
                    <input
                      type="checkbox"
                      checked={(c.decks.deckGroups[i] ?? []).includes(g.id)}
                      onChange={(e) => {
                        const next = c.decks.deckGroups.map((x) => [...x]);
                        next[i] = e.target.checked ? [...(next[i] ?? []), g.id] : (next[i] ?? []).filter((x) => x !== g.id);
                        dj.setDecks({ deckGroups: next });
                      }}
                    />{" "}
                    {g.name}
                  </label>
                ))}
              </div>
            ))}
          </div>
        )}
        <div className="lx-row wrap">
          <span>Integration may touch:</span>
          {lx.groups().map((g) => (
            <label key={g.id} className="lx-check">
              <input type="checkbox" checked={c.groups.includes(g.id)} onChange={(e) => dj.update({ groups: e.target.checked ? [...c.groups, g.id] : c.groups.filter((x) => x !== g.id) })} /> {g.name}
            </label>
          ))}
          <span className="hint">{c.groups.length ? "" : "Nothing ticked = all fixtures."} Continuous parameters blend; wheel slots, gobos, effects and scenes switch once; movement is handed over, never mixed.</span>
        </div>
      </Collapsible>

      )}
      {section === "ready" && (
      <Collapsible id="dj-ready" title="TRACK LIGHTING READINESS">
        <table className="lx-dj-table">
          <tbody>
            {eng.decks.map((d, i) => {
              const rd = dj.readiness(d.status === "ready" ? (d.track?.ref ?? null) : null);
              return (
                <tr key={i}>
                  <td>Deck {DECK(i)}</td>
                  <td>{d.track?.title ?? "—"}</td>
                  <td>
                    <span className={`lx-ready lx-ready-${rd.state}`}>{READINESS_LABELS[rd.state]}</span>
                  </td>
                  <td className="hint">
                    {rd.plan}
                    {rd.problems.length ? ` · ${rd.problems.join(" · ")}` : ""}
                  </td>
                </tr>
              );
            })}
            {auto.upcoming[0] && (
              <tr>
                <td>Next (Auto DJ)</td>
                <td>{auto.upcoming[0]}</td>
                <td>
                  <span className={`lx-ready lx-ready-${dj.readiness(auto.upcoming[0]).state}`}>{READINESS_LABELS[dj.readiness(auto.upcoming[0]).state]}</span>
                </td>
                <td className="hint">{dj.readiness(auto.upcoming[0]).plan}</td>
              </tr>
            )}
          </tbody>
        </table>
        <p className="hint">Missing lighting never stops a track from playing — the configured fallback is used instead.</p>
      </Collapsible>

      )}
      {section === "rehearse" && <RehearsalPanel dj={dj} />}
      {section === "triggers" && <TriggersPanel dj={dj} groups={groups} scenes={lx.scenes().map((s) => ({ id: s.id, name: s.name }))} palettes={[...BUILT_IN_PALETTES, ...lx.config.palettes].map((p) => ({ id: p.id, name: p.name }))} styles={intel.styles().map((s) => ({ id: s.id, name: s.name }))} mappings={intel.config.mappings.map((m) => ({ id: m.id, name: m.name }))} />}
      {section === "latency" && <LatencyPanel dj={dj} />}
      </FixedOpen.Provider>
      </div>
      <aside className="lux-dj-col">
        <section className="lx-panel">
          <h4>STATUS</h4>
          <div className="lx-row wrap">
            <span className={`lx-chip${t.state === "idle" ? "" : " on"}`}>Transition: {t.state}</span>
            {t.state !== "idle" && <span className="hint">{t.message} · {Math.round(t.progress * 100)} % · {dj.preset(t.presetId).name}{t.lighting ? " (saved transition lighting)" : ""}</span>}
            {dj.labPreviewActive() && <span className="lx-chip on">Transition Lab lighting preview (lighting preview only)</span>}
            {health.errors > 0 && <span className="lss-warn">Integration errors caught: {health.errors} — last: {health.lastError}. DJ audio was not affected.</span>}
          </div>
          {dj.recentMessages()[0] && <p className="hint">{dj.recentMessages()[0]}</p>}
        </section>

        <section className="lx-panel">
          <h4>CONNECTIONS</h4>
          <label className="lx-check">
            <input type="checkbox" checked={unified.sync.config.enabled} onChange={(e) => unified.setSync({ enabled: e.target.checked })} /> Follow VDJ screen colours
          </label>
          <p className="hint">{unified.sync.config.enabled ? unified.sync.status().message : "Off."} Screen regions are set up in VDJ Studio → Unified.</p>
          <p className="hint">Performance Keys show control: <b>{show.isEnabled() ? "on" : "off"}</b>. It is set up under Performance Keys.</p>
        </section>
        <OwnershipPanel />
        <button disabled={!lx.overriddenFixtures().length} onClick={() => lx.releaseOverrides(null)}>
          Release all manual overrides{lx.overriddenFixtures().length ? ` (${lx.overriddenFixtures().length})` : ""}
        </button>
      </aside>
    </div>
  );
}

type Opt = { id: string; name: string };

function TriggersPanel({ dj, groups, scenes, palettes, styles, mappings }: { dj: DjLightingIntegration; groups: Opt[]; scenes: Opt[]; palettes: Opt[]; styles: Opt[]; mappings: Opt[] }) {
  const c = dj.config();
  const [edit, setEdit] = useState<string | null>(null);
  const hist = dj.triggers.recent();
  const add = (t: Partial<LightingTrigger>) => {
    dj.saveTrigger({ enabled: false, ...t });
    const last = dj.config().triggers[dj.config().triggers.length - 1];
    if (last) setEdit(last.id);
  };
  return (
    <>
      <Collapsible id="dj-triggers" title={`DJ PERFORMANCE TRIGGERS (${c.triggers.filter((t) => t.enabled).length} on)`}>
        <div className="lx-row wrap">
          <label className="lx-check">
            <input type="checkbox" checked={c.triggersEnabled} disabled={!c.enabled} onChange={(e) => dj.update({ triggersEnabled: e.target.checked })} /> Triggers on
          </label>
          <span className="hint">Only DJ actions that actually happened trigger lighting (rejected or cancelled ones never do). Fades ≥ 120 ms and a cooldown: rapid pads and rolls can't make lights flash.</span>
        </div>
        <div className="lx-row wrap">
          {TEMPLATES.map((x) => (
            <button key={x.label} onClick={() => add(x.t)}>
              + {x.label}
            </button>
          ))}
          <button onClick={() => add({ name: "Trigger", event: "hotcue" })}>+ Blank</button>
        </div>
        {c.triggers.length === 0 && <p className="hint">No triggers yet. New triggers start switched off.</p>}
        {c.triggers.map((t) => (
          <div key={t.id} className="lx-dj-trigger">
            <div className="lx-row wrap">
              <input type="checkbox" checked={t.enabled} onChange={(e) => dj.saveTrigger({ id: t.id, enabled: e.target.checked })} aria-label="Trigger on" />
              <b>{t.name}</b>
              <span className="hint">
                {TRIGGER_EVENT_LABELS[t.event]}
                {t.deck !== null ? ` · deck ${DECK(t.deck)}` : ""} → {TRIGGER_ACTION_LABELS[t.action]}
              </span>
              <button className="tiny" onClick={() => setEdit(edit === t.id ? null : t.id)}>
                {edit === t.id ? "Done" : "Edit"}
              </button>
              <button className="tiny" onClick={() => dj.deleteTrigger(t.id)}>
                ✕
              </button>
            </div>
            {edit === t.id && <TriggerEditor dj={dj} t={t} groups={groups} scenes={scenes} palettes={palettes} styles={styles} mappings={mappings} />}
          </div>
        ))}
      </Collapsible>
      <Collapsible id="dj-history" title="TRIGGER HISTORY" defaultOpen={false}>
        {hist.length ? (
          <ol className="lx-dj-history">
            {hist.slice(0, 30).map((h, i) => (
              <li key={i} className={`r-${h.result}`}>
                {new Date(performance.timeOrigin + h.at).toLocaleTimeString()} · {h.name} · {TRIGGER_EVENT_LABELS[h.event]}
                {h.deck !== null ? ` (${DECK(h.deck)})` : ""} · <b>{h.result}</b> {h.detail}
              </li>
            ))}
          </ol>
        ) : (
          <p className="hint">Nothing yet.</p>
        )}
      </Collapsible>
    </>
  );
}

function TriggerEditor({ dj, t, groups, scenes, palettes, styles, mappings }: { dj: DjLightingIntegration; t: LightingTrigger; groups: Opt[]; scenes: Opt[]; palettes: Opt[]; styles: Opt[]; mappings: Opt[] }) {
  const set = (p: Partial<LightingTrigger>) => dj.saveTrigger({ id: t.id, ...p });
  const eng = useEngineState();
  // Track scope uses the library's stable ref (hot cue associations: ref + cue slot — cue positions are never touched).
  const tracks = eng.decks.flatMap((d, deck) => (d.status === "ready" && d.track?.ref ? [{ ref: d.track.ref, title: d.track.title ?? d.track.ref, deck }] : []));
  const num = (v: string) => Number(v);
  const valueInput = () => {
    if (t.action === "look")
      return (
        <>
          <select value={palettes.some((p) => p.id === t.value) ? t.value! : "colour"} onChange={(e) => set({ value: e.target.value === "colour" ? "#ffffff" : e.target.value })}>
            <option value="colour">Single colour</option>
            {palettes.map((p) => (
              <option key={p.id} value={p.id}>
                Palette: {p.name}
              </option>
            ))}
          </select>
          {!palettes.some((p) => p.id === t.value) && <input type="color" value={/^#[0-9a-f]{6}$/i.test(t.value ?? "") ? t.value! : "#ffffff"} onChange={(e) => set({ value: e.target.value })} />}
        </>
      );
    const list = t.action === "scene" ? scenes : t.action === "directorStyle" ? styles : t.action === "reactiveDepth" ? mappings : null;
    if (!list) return null;
    return (
      <select value={t.value ?? ""} onChange={(e) => set({ value: e.target.value || null })}>
        <option value="">Choose…</option>
        {list.map((x) => (
          <option key={x.id} value={x.id}>
            {x.name}
          </option>
        ))}
      </select>
    );
  };
  return (
    <div className="lx-dj-editor">
      <div className="lx-row wrap">
        <label>
          Name <input value={t.name} onChange={(e) => set({ name: e.target.value })} />
        </label>
        <label>
          When{" "}
          <select value={t.event} onChange={(e) => set({ event: e.target.value as TriggerEvent })}>
            {TRIGGER_EVENTS.map((e) => (
              <option key={e} value={e}>
                {TRIGGER_EVENT_LABELS[e]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Deck{" "}
          <select value={t.deck ?? ""} onChange={(e) => set({ deck: e.target.value === "" ? null : num(e.target.value) })}>
            <option value="">Any</option>
            {[0, 1, 2, 3].map((i) => (
              <option key={i} value={i}>
                {DECK(i)}
              </option>
            ))}
          </select>
        </label>
        {t.event === "hotcue" && (
          <label>
            Cue{" "}
            <select value={t.cue ?? ""} onChange={(e) => set({ cue: e.target.value === "" ? null : num(e.target.value) })}>
              <option value="">Any</option>
              {Array.from({ length: 8 }, (_, i) => (
                <option key={i} value={i}>
                  {i + 1}
                </option>
              ))}
            </select>
          </label>
        )}
        {(t.event === "stem.mute" || t.event === "stem.restore" || t.event === "stem.swap") && (
          <label>
            Stem{" "}
            <select value={t.stem ?? ""} onChange={(e) => set({ stem: e.target.value === "" ? null : num(e.target.value) })}>
              <option value="">Any</option>
              {STEMS.map((s, i) => (
                <option key={i} value={i}>
                  {s}
                </option>
              ))}
            </select>
          </label>
        )}
        {t.event === "section" && (
          <>
            <label>
              Section{" "}
              <select value={t.section ?? ""} onChange={(e) => set({ section: (e.target.value || null) as LightingTrigger["section"] })}>
                <option value="">Any</option>
                {SECTION_LABELS.filter((s) => s !== "unknown").map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Min. confidence <input type="number" min={0} max={1} step={0.05} value={t.minConfidence} onChange={(e) => set({ minConfidence: num(e.target.value) })} style={{ width: 60 }} />
            </label>
          </>
        )}
        <label>
          Track{" "}
          <select value={t.trackRef ?? ""} onChange={(e) => set({ trackRef: e.target.value || null })}>
            <option value="">Any track</option>
            {t.trackRef && !tracks.some((x) => x.ref === t.trackRef) && <option value={t.trackRef}>(saved track)</option>}
            {tracks.map((x) => (
              <option key={x.ref} value={x.ref}>
                {x.title} (deck {DECK(x.deck)})
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="lx-row wrap">
        <label>
          Do{" "}
          <select value={t.action} onChange={(e) => set({ action: e.target.value as LightingTrigger["action"] })}>
            {TRIGGER_ACTIONS.map((a) => (
              <option key={a} value={a}>
                {TRIGGER_ACTION_LABELS[a]}
              </option>
            ))}
          </select>
        </label>
        {valueInput()}
        <label>
          On{" "}
          <select value={t.groupId ?? ALL_GROUP} onChange={(e) => set({ groupId: e.target.value === ALL_GROUP ? null : e.target.value })}>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Intensity <input type="range" min={0} max={1} step={0.05} value={t.intensity} onChange={(e) => set({ intensity: num(e.target.value) })} />
        </label>
      </div>
      <div className="lx-row wrap">
        <label>
          Quantise{" "}
          <select value={t.quantiseBeats} onChange={(e) => set({ quantiseBeats: num(e.target.value) })}>
            {[0, 0.25, 0.5, 1, 2, 4, 8, 16].map((q) => (
              <option key={q} value={q}>
                {q === 0 ? "Immediate" : q < 1 ? `1/${1 / q} beat` : `${q} beat${q > 1 ? "s" : ""}`}
              </option>
            ))}
          </select>
        </label>
        <label>
          Duration (beats; 0 = while active) <input type="number" min={0} max={256} value={t.durationBeats} onChange={(e) => set({ durationBeats: num(e.target.value) })} style={{ width: 60 }} />
        </label>
        <label>
          Fade in ms <input type="number" min={120} max={10000} step={10} value={t.fadeInMs} onChange={(e) => set({ fadeInMs: num(e.target.value) })} style={{ width: 70 }} />
        </label>
        <label>
          Fade out ms <input type="number" min={120} max={20000} step={10} value={t.fadeOutMs} onChange={(e) => set({ fadeOutMs: num(e.target.value) })} style={{ width: 70 }} />
        </label>
        <label>
          Cooldown ms <input type="number" min={250} max={60000} step={50} value={t.cooldownMs} onChange={(e) => set({ cooldownMs: num(e.target.value) })} style={{ width: 70 }} />
        </label>
        <label>
          Priority <input type="number" min={0} max={100} value={t.priority} onChange={(e) => set({ priority: num(e.target.value) })} style={{ width: 55 }} />
        </label>
        <label>
          Afterwards{" "}
          <select value={t.release} onChange={(e) => set({ release: e.target.value as LightingTrigger["release"] })}>
            <option value="release">Fade back to what was underneath</option>
            <option value="hold">Hold until released</option>
          </select>
        </label>
      </div>
    </div>
  );
}
