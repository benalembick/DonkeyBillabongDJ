/**
 * Tools → Launchpad → Lighting: what the lighting pads are acting on right now — selection, colour, palette,
 * group and master levels, scenes (active / queued), existing effects, blackout, manual override, preview,
 * output arming and connections, unsupported capabilities. Read from the shared LightingPerformance controller.
 */
import { useApp } from "../context";
import { useLightingPerformance, LightingStateChips } from "../lighting/LightingPerformanceTab";
import { ALL_GROUP } from "../../lighting/performance/LightingPerformance";
import { BUILT_IN_COLOURS, BUILT_IN_PALETTES } from "../../lighting/performance/colours";
import { CAPABILITIES } from "../../lighting/performance/registry";
import { OUTPUT_LABELS } from "../../lighting/io";
import { effectDef } from "../../lighting/performance/effects";
import { PARAMS } from "../../lighting/performance/parameters";

export function LaunchpadLightingPanel() {
  const { lighting, intelligentLighting: intel } = useApp();
  const focusedMapping = intel.focused();
  const lx = useLightingPerformance();
  const cfg = lighting.getConfig();
  const sel = lx.selection();
  const targets = lx.targets();
  const colour = BUILT_IN_COLOURS.find((c) => c.id === lx.lastColourId()) ?? lx.config.colours.find((c) => c.id === lx.lastColourId());
  const palette = BUILT_IN_PALETTES.find((p) => p.id === lx.lastPaletteId()) ?? lx.config.palettes.find((p) => p.id === lx.lastPaletteId());
  const active = lx.scenes().find((s) => s.id === lx.activeSceneId());
  const queued = lx.scenes().filter((s) => lx.queuedAction(`light:scene:${s.id}`));
  const lvl = lx.selectionLevel();
  const caps = new Set(lx.fixtures().flatMap((f) => f.capabilities));
  const unsupported = CAPABILITIES.filter((c) => !c.controlled && caps.has(c.id));
  return (
    <div className="lpad-mixer-panel">
      <p>
        <LightingStateChips />
      </p>
      <table className="lpad-mx-table">
        <tbody>
          <tr>
            <th>Selection</th>
            <td>
              {sel.groups.includes(ALL_GROUP) ? "All fixtures" : [...sel.groups.map((g) => lx.groups().find((x) => x.id === g)?.name ?? "?"), ...sel.fixtures.map((f) => lx.fixture(f)?.name ?? "?")].join(", ") || "nothing"}{" "}
              <span className="hint">({targets.length} fixture{targets.length === 1 ? "" : "s"})</span>
            </td>
          </tr>
          <tr>
            <th>Music reactive</th>
            <td>
              Mappings {intel.config.reactiveOn ? "ON" : "off"} ({intel.mappings().filter((m) => m.enabled).length} enabled, master {Math.round(intel.config.masterAmount * 100)}%) · source {intel.config.source}
              {focusedMapping ? <> · focused: {focusedMapping.name}</> : null}
            </td>
          </tr>
          <tr>
            <th>Director</th>
            <td>
              {intel.config.director.mode} · {intel.style().name}
              {intel.isHeld() ? " · HOLD" : ""}
              {intel.currentLook() ? <> · now: {intel.currentLook()!.label}</> : null}
              {intel.suggestion() ? <> · suggests: {intel.suggestion()!.label}</> : null}
              {" · "}section to assign: {intel.selectedSection}
            </td>
          </tr>
          <tr>
            <th>Colour · palette</th>
            <td>
              {colour ? <><span className="lx-colour small" style={{ background: colour.hex }} /> {colour.name}</> : "—"} · {palette ? palette.name : "—"}
            </td>
          </tr>
          <tr>
            <th>Level (selection) · master</th>
            <td className="mono">
              {lvl === null ? "not set" : `${Math.round(lvl * 100)}%`} · {Math.round(lx.master() * 100)}% (max {Math.round(lx.maxOutput() * 100)}%)
            </td>
          </tr>
          <tr>
            <th>Groups</th>
            <td>
              {lx.groups().length === 0
                ? "none yet (Lighting → Live Performance)"
                : lx.groups().map((g) => {
                    const l = lx.groupLevel(g.id);
                    return (
                      <span key={g.id} className={`lpad-chip${sel.groups.includes(g.id) ? " on" : ""}`} title={`Pad ${g.slot}`}>
                        {g.slot}: {g.name} {lx.isMuted(g.id) ? "DARK" : l.value === null ? "—" : `${Math.round(l.value * 100)}%${l.mixed ? " mixed" : ""}`}
                      </span>
                    );
                  })}
            </td>
          </tr>
          <tr>
            <th>Scene</th>
            <td>
              {active ? active.name : "—"}
              {queued.length > 0 && <span className="lpad-chip auto">QUEUED: {queued.map((s) => s.name).join(", ")}</span>} · launch timing {lx.quantizeLabel()}
            </td>
          </tr>
          <tr>
            <th>Effects</th>
            <td>
              Sound-to-light {lx.effectActive("sound") ? "ON" : "off"} · beat pulse {cfg.sound.beatFlash ? "on" : "off"} · moving heads {cfg.sound.movement.enabled ? "on" : "off"}
              {lx.flashingDisabled() && " · rapid flashing disabled"}
            </td>
          </tr>
          <tr>
            <th>Effects (L2)</th>
            <td>
              {lx.runningEffects().length === 0
                ? "none running"
                : lx.runningEffects().map((e) => (
                    <span key={e.id} className={`lpad-chip${lx.focusedFx()?.id === e.id ? " on" : ""}`} title={`${e.targets.length} fixture(s)`}>
                      {effectDef(e.type)?.short ?? e.type}
                      {e.mode === "momentary" ? " HELD" : ""}
                    </span>
                  ))}{" "}
              <span className="hint">(bright = focused — the FX Mixer edits it)</span>
            </td>
          </tr>
          <tr>
            <th>Moving heads</th>
            <td>
              {lx.movingHeads().length === 0
                ? "none patched"
                : `${lx.movingHeads().filter((f) => lx.moveReason(f) === null).length} of ${lx.movingHeads().length} calibrated and enabled`}
              {lx.movingHeads().some((f) => lx.isConstrained(f.id)) && " · some held at an envelope edge / restricted area"}
            </td>
          </tr>
          <tr>
            <th>Selection parameters</th>
            <td className="hint">
              {PARAMS.filter((p) => lx.paramStatus(p.id).supported.length > 0)
                .map((p) => p.label)
                .join(", ") || "—"}
            </td>
          </tr>
          <tr>
            <th>Outputs</th>
            <td>
              {cfg.universes.map((u) => {
                const s = lighting.statusOf(u.universe);
                return (
                  <span key={u.universe} className={`lpad-chip${s.output === "error" ? " auto" : ""}`} title={s.detail}>
                    U{u.universe}: {OUTPUT_LABELS[u.output]} — {s.output}
                  </span>
                );
              })}
            </td>
          </tr>
          <tr>
            <th>Never driven</th>
            <td className="hint">{unsupported.length ? unsupported.map((c) => c.label).join(", ") : "—"} (never driven by the Launchpad)</td>
          </tr>
        </tbody>
      </table>
      {lx.recentMessages().length > 0 && <p className="hint">Last message: {lx.recentMessages()[0]}</p>}
    </div>
  );
}
