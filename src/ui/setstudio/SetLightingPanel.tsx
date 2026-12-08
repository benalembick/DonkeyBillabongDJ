/**
 * AI Set Studio → Lighting Preparation (Phase L5C §26–30). Generates editable Show Studio lighting for the set
 * being edited — locally, from its order, prepared sections, beat grids, energy and track lighting preferences.
 * Generate shows a preview + summary first; Save stores it (never silently replacing an earlier set lighting);
 * the DJ set itself is never changed. Readiness is reported separately for audio, lighting and hardware.
 */
import { useMemo, useState } from "react";
import { useApp } from "../context";
import type { DJSet } from "../../setstudio/types";
import { ALL_GROUP } from "../../lighting/performance/LightingPerformance";
import { BUILT_IN_PALETTES } from "../../lighting/performance/colours";
import { trackSections } from "../../lighting/intelligence/structure";
import { DEFAULT_SET_LIGHTING, generateSetLighting, SAFE_SET_EFFECTS, SET_LIGHTING_MODE_HELP, SET_LIGHTING_MODE_LABELS, SET_LIGHTING_MODES, setLightingReadiness, setTrackInputs, transitionKey, type SetLightingPlan, type SetLightingSettings } from "../../lighting/integration/setLighting";
import type { UserSection } from "../../lighting/intelligence/types";

export function SetLightingPanel({ set }: { set: DJSet }) {
  const app = useApp();
  const { djLighting: dj, lightingPerformance: lx, intelligentLighting: intel, showStudio, preparation, library, preparedTransitions } = app;
  const saved = dj.setLighting(set.id);
  const [open, setOpen] = useState(false);
  const [settings, setSettings] = useState<SetLightingSettings>(() => saved?.settings ?? DEFAULT_SET_LIGHTING);
  const [plan, setPlan] = useState<SetLightingPlan | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [, bump] = useState(0);
  const inputs = useMemo(() => setTrackInputs(set.slots, (ref) => preparation.forRef(ref) as never, (user, analysed) => trackSections(user as UserSection[] | undefined, analysed)), [set, preparation]);
  const palettes = [...BUILT_IN_PALETTES, ...lx.config.palettes];
  const moving = lx.movingHeads();
  const movementGroups = lx.groups().filter((g) => lx.membersOf(g.id).some((f) => moving.some((m) => m.id === f.id) && !lx.moveReason(f))).map((g) => g.id);
  const patch = (p: Partial<SetLightingSettings>) => setSettings((s) => ({ ...s, ...p }));

  const generate = () => {
    setPlan(
      generateSetLighting(inputs, settings, {
        palette: (id) => lx.paletteColours(id),
        styleExists: (id) => showStudio.styleExists(id),
        sceneExists: (id) => lx.scenes().some((s) => s.id === id),
        movementGroups,
        allGroup: ALL_GROUP,
      }),
    );
    setMsg(null);
  };
  const save = (replace: boolean) => {
    if (!plan) return;
    const err = dj.saveSetLighting(set.id, set.name, plan, settings, { replace });
    setMsg(err ?? "Saved. Open any track's show in Lighting → Show Studio to edit it.");
    if (!err) setPlan(null);
    bump((v) => v + 1);
  };

  const ready = setLightingReadiness(
    inputs.map((t) => ({ ...t, audioOk: !!library.getByRef(t.ref) })),
    {
      showFor: (ref) => {
        const id = saved?.shows[ref];
        return (id ? showStudio.show(id) : null) ?? showStudio.preferredFor(ref);
      },
      missing: (id) => showStudio.missingResources(id).map((m) => `${m.kind} "${m.name ?? m.id}"`),
      unsupported: (id) => {
        const s = showStudio.show(id);
        return s ? s.tracks.flatMap((t) => showStudio.trackCompatibility(id, t.id).filter((c) => c.status === "none").map((c) => `${t.name}: ${c.cap} unsupported by its fixtures`)) : [];
      },
      hasTransitionLighting: (a, b) => !!saved?.transitions[transitionKey(a, b)] || preparedTransitions.all().some((t) => t.outRef === a && t.inRef === b && t.lighting?.enabled),
      movingHeadsUncalibrated: moving.filter((f) => !!lx.moveReason(f)).length,
    },
  );
  const lightingOk = ready.rows.filter((r) => r.lighting === "ready").length;

  return (
    <section className="ss-panel lx-setlight">
      <h3>
        <button className="tiny" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? "▾" : "▸"}
        </button>{" "}
        LIGHTING PREPARATION <span className="hint">{saved ? `saved ${new Date(saved.generatedAt).toLocaleDateString()} · ` : ""}lighting ready {lightingOk}/{ready.rows.length}</span>
      </h3>
      {open && (
        <div className="lx-setlight-body">
          <div className="lx-row wrap">
            {SET_LIGHTING_MODES.map((m) => (
              <label key={m} className="lx-check" title={SET_LIGHTING_MODE_HELP[m]}>
                <input type="checkbox" checked={settings.modes.includes(m)} onChange={(e) => patch({ modes: e.target.checked ? [...settings.modes, m] : settings.modes.filter((x) => x !== m) })} /> {SET_LIGHTING_MODE_LABELS[m]}
              </label>
            ))}
            <span className="hint">Combine approaches; at least one is used (Energy Journey if none).</span>
          </div>
          <div className="lx-row wrap">
            <label>
              Style{" "}
              <select value={settings.style ?? ""} onChange={(e) => patch({ style: e.target.value || null })}>
                <option value="">Tracks' own / Director's</option>
                {intel.styles().map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Palettes (low → high energy){" "}
              <select multiple value={settings.palettes} onChange={(e) => patch({ palettes: [...e.target.selectedOptions].map((o) => o.value) })} size={3}>
                {palettes.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Effects{" "}
              <select multiple value={settings.effects} onChange={(e) => patch({ effects: [...e.target.selectedOptions].map((o) => o.value) as SetLightingSettings["effects"] })} size={3}>
                {SAFE_SET_EFFECTS.map((x) => (
                  <option key={x} value={x}>
                    {x}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="lx-row wrap">
            <span>Groups:</span>
            {lx.groups().map((g) => (
              <label key={g.id} className="lx-check">
                <input type="checkbox" checked={settings.groups.includes(g.id)} onChange={(e) => patch({ groups: e.target.checked ? [...settings.groups, g.id] : settings.groups.filter((x) => x !== g.id) })} /> {g.name}
              </label>
            ))}
            <span className="hint">{settings.groups.length ? "" : "none ticked = all fixtures"}</span>
          </div>
          <div className="lx-row wrap">
            <label>
              Brightness {Math.round(settings.brightness.min * 100)}–{Math.round(settings.brightness.max * 100)} %{" "}
              <input type="range" min={0} max={1} step={0.05} value={settings.brightness.min} onChange={(e) => patch({ brightness: { ...settings.brightness, min: Math.min(Number(e.target.value), settings.brightness.max) } })} aria-label="Minimum brightness" />
              <input type="range" min={0.05} max={1} step={0.05} value={settings.brightness.max} onChange={(e) => patch({ brightness: { ...settings.brightness, max: Math.max(Number(e.target.value), settings.brightness.min) } })} aria-label="Maximum brightness" />
            </label>
            <label className="lx-check">
              <input type="checkbox" checked={settings.movement} onChange={(e) => patch({ movement: e.target.checked })} disabled={!movementGroups.length} /> Movement {movementGroups.length ? "(calibrated heads only)" : "(no calibrated moving-head group)"}
            </label>
            <label>
              Transitions{" "}
              <select value={settings.transitionPreset} onChange={(e) => patch({ transitionPreset: e.target.value })}>
                <option value="auto">Automatic (from the energy change)</option>
                {dj.presets().map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="lx-row wrap">
            <label>
              Drops: scene{" "}
              <select value={settings.drop.sceneId ?? ""} onChange={(e) => patch({ drop: { ...settings.drop, sceneId: e.target.value || null } })}>
                <option value="">None (brighter)</option>
                {lx.scenes().map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Breakdowns: scene{" "}
              <select value={settings.breakdown.sceneId ?? ""} onChange={(e) => patch({ breakdown: { ...settings.breakdown, sceneId: e.target.value || null } })}>
                <option value="">None (dimmer)</option>
                {lx.scenes().map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <button onClick={generate} disabled={!inputs.length}>
              Generate preview
            </button>
            {saved && (
              <button onClick={() => dj.removeSetLighting(set.id)} title="Forget the mapping (the shows stay in Show Studio)">
                Unlink saved lighting
              </button>
            )}
          </div>
          {plan && (
            <div className="lx-setlight-plan">
              <b>Preview</b>
              <ul>
                {plan.summary.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ul>
              <ol>
                {plan.tracks.map((t) => (
                  <li key={t.slotId}>
                    <b>{t.title}</b> — {t.show ? `${t.show.tracks.length} lighting tracks, ${t.show.markers.length} sections` : "no show"} <span className="hint">{t.notes.join(" ")}</span>
                  </li>
                ))}
              </ol>
              <p className="hint">Transitions: {plan.transitions.map((x) => `${dj.preset(x.lighting.presetId).name} (${x.why})`).join(" · ") || "none"}</p>
              <div className="lx-row wrap">
                {saved ? (
                  <button className="danger" onClick={() => save(true)}>
                    Replace saved set lighting
                  </button>
                ) : (
                  <button onClick={() => save(false)}>Save set lighting</button>
                )}
                <button onClick={() => setPlan(null)}>Discard</button>
              </div>
            </div>
          )}
          {msg && <p className="ss-msg">{msg}</p>}
          <table className="lx-dj-table">
            <thead>
              <tr>
                <th>Track</th>
                <th>Audio</th>
                <th>Lighting</th>
                <th>Notes</th>
              </tr>
            </thead>
            <tbody>
              {ready.rows.map((r) => (
                <tr key={r.slotId}>
                  <td>{r.title}</td>
                  <td>{r.audio === "ready" ? "Ready" : "Not in library"}</td>
                  <td>
                    <span className={`lx-ready lx-ready-${r.lighting === "none" ? "none" : r.lighting}`}>{r.lighting}</span>
                  </td>
                  <td className="hint">{r.issues.join(" · ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="hint">{ready.hardware} A lighting gap never stops a track from playing.</p>
        </div>
      )}
    </section>
  );
}
