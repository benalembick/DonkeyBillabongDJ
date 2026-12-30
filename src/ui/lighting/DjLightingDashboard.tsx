/**
 * Integrated DJ + lighting dashboard (L5 §45): a compact, collapsible strip in the DJ workspace.
 * Shown only while DJ lighting integration is ON; collapsed it is one slim line (status + owner + arming), so the
 * decks, waveforms and library keep their space. Read-only apart from the collapse / hide toggle and the
 * lighting-only transition controls — nothing here arms output, releases blackout or touches DJ audio.
 */
import { useEffect, useState } from "react";
import { useApp } from "../context";
import { AUTO_DJ_LIGHTING_MODE_LABELS, READINESS_LABELS } from "../../lighting/integration/types";
import { ownershipSummary, topOwner } from "../../lighting/integration/ownership";
import { SECTION_NAMES } from "../../lighting/intelligence/types";

type DashMode = "collapsed" | "expanded" | "hidden";
const KEY = "dbdj.djLightingDashboard";
const DECK = (i: number) => String.fromCharCode(65 + i);
const RUNNING = new Set<string>(["started", "progressing", "resumed", "held"]);

function loadMode(): DashMode {
  try {
    const v = localStorage.getItem(KEY);
    return v === "expanded" || v === "hidden" ? v : "collapsed";
  } catch {
    return "collapsed";
  }
}

export function DjLightingDashboard() {
  const { djLighting: dj, lightingPerformance: lx, intelligentLighting: intel, showStudio: shows } = useApp();
  const [mode, setModeState] = useState<DashMode>(loadMode);
  const [, setTick] = useState(0);
  useEffect(() => {
    const bump = () => setTick((v) => v + 1);
    const offs = [dj.on("change", bump), lx.on("change", bump), shows.on("change", bump)];
    const t = setInterval(bump, 500);
    return () => {
      offs.forEach((o) => o());
      clearInterval(t);
    };
  }, [dj, lx, shows]);
  const setMode = (m: DashMode) => {
    setModeState(m);
    try {
      localStorage.setItem(KEY, m);
    } catch {
      /* preference only */
    }
  };
  const cfg = dj.config();
  if (!cfg.enabled) return null;
  if (mode === "hidden")
    return (
      <button type="button" className="lx-dash-reveal" onClick={() => setMode("collapsed")} title="Show the DJ lighting dashboard">
        ◆ Lighting
      </button>
    );

  const t = dj.transition();
  const auto = dj.autoDjState();
  const decks = dj.deckStates();
  const rows = ownershipSummary({ lx, shows, intel, dj });
  const owner = topOwner(rows);
  const armed = lx.isArmed();
  const blackout = lx.isBlackout();
  const running = RUNNING.has(t.state);
  const ctl = dj.lightingControlState();
  const curDeck = auto.status !== "OFF" ? auto.deck : decks.findIndex((d) => d.playing);
  const cur = curDeck >= 0 ? decks[curDeck] : null;
  const nextRef = auto.status !== "OFF" ? auto.next : null;
  const section = curDeck >= 0 ? dj.sectionOf(curDeck) : null;
  const nextReady = nextRef ? dj.readiness(nextRef) : null;
  const look = intel.currentLook();
  const showName = shows.transport.showId ? (shows.show(shows.transport.showId)?.name ?? null) : null;
  const maps = intel.config.reactiveOn ? intel.mappings().filter((m) => m.enabled).length : 0;
  const overrides = lx.overriddenFixtures().length;
  const warnings: string[] = [];
  const h = dj.health();
  if (h.lastError) warnings.push(`Integration error: ${h.lastError}`);
  if (lx.outputError()) warnings.push("Lighting output error — check Lighting → Fixtures & Patch → Inputs & Outputs");
  if (nextReady && (nextReady.state === "missing" || nextReady.state === "unsupported")) warnings.push(`Next track lighting: ${READINESS_LABELS[nextReady.state]}`);
  if (dj.isRehearsal()) warnings.push("Rehearsal — integration lighting is in the preview only");

  const status = (
    <>
      <span className={`lx-dash-pill${armed ? " armed" : ""}`}>{armed ? "OUTPUT ARMED" : "Output off"}</span>
      {blackout && <span className="lx-dash-pill bad">BLACKOUT</span>}
      <span className="lx-dash-item" title="Highest active lighting owner">
        {owner ? `${owner.label}: ${owner.detail}` : "Lighting: base look"}
      </span>
      {running && (
        <span className="lx-dash-item">
          Transition {Math.round(t.progress * 100)} %{ctl ? ` · lighting ${ctl}` : ""}
          <span className="lx-dash-bar">
            <span style={{ width: `${Math.round(t.progress * 100)}%` }} />
          </span>
        </span>
      )}
      {warnings.length > 0 && <span className="lx-dash-pill warn" title={warnings.join("\n")}>⚠ {warnings.length}</span>}
    </>
  );

  return (
    <section className={`lx-dash ${mode}`} aria-label="DJ lighting dashboard">
      <div className="lx-dash-head">
        <button type="button" className="lx-dash-toggle" onClick={() => setMode(mode === "expanded" ? "collapsed" : "expanded")} aria-expanded={mode === "expanded"}>
          {mode === "expanded" ? "▾" : "▸"} Lighting
        </button>
        {status}
        <button type="button" className="lx-dash-hide" onClick={() => setMode("hidden")} title="Hide the dashboard (the ◆ Lighting button brings it back)">
          ✕
        </button>
      </div>
      {mode === "expanded" && (
        <div className="lx-dash-grid">
          <div>
            <b>Now</b> {cur ? `${cur.title ?? cur.ref ?? "—"} (deck ${DECK(curDeck)})` : "—"}
            {section && <span className="muted"> · {SECTION_NAMES[section.label] ?? section.label}</span>}
          </div>
          <div>
            <b>Next</b> {nextRef ? (decks.find((d) => d.ref === nextRef)?.title ?? nextRef) : "—"}
            {nextReady && <span className={`lx-ready lx-ready-${nextReady.state}`}> {READINESS_LABELS[nextReady.state]}</span>}
          </div>
          <div>
            <b>Look</b> {look?.label ?? (lx.activeSceneId() ? "Scene" : "Desk")}
            {nextReady?.resources.show && <span className="muted"> → next: {shows.show(nextReady.resources.show)?.name ?? "prepared show"}</span>}
          </div>
          <div>
            <b>Auto DJ lighting</b> {AUTO_DJ_LIGHTING_MODE_LABELS[cfg.autoDj.mode]} · {t.message || t.state}
          </div>
          <div>
            <b>Show</b> {showName ? `${showName} — ${shows.transport.playing ? "playing" : "stopped"}${shows.transport.target === "preview" ? " (preview)" : ""}` : "none"}
          </div>
          <div>
            <b>Reactive</b> {intel.config.reactiveOn ? `${maps} mapping(s)` : "off"} · Director {intel.effectiveMode()}
          </div>
          <div>
            <b>Manual</b> {lx.manualOverride() ? "MANUAL mode" : "—"}
            {overrides ? ` · ${overrides} fixture(s) held` : ""}
          </div>
          {running && (
            <div className="lx-dash-actions">
              <b>Transition lighting</b>{" "}
              {(["hold", "resume", "release", "finish"] as const).map((k) => (
                <button key={k} type="button" className={ctl === k ? "on" : ""} onClick={() => dj.lightingControl(k)} title="Lighting only — the audio transition is unaffected">
                  {k}
                </button>
              ))}
            </div>
          )}
          <ul className="lx-dash-owners">
            {rows.map((r) => (
              <li key={r.layer} className={r.active ? "on" : ""}>
                {r.label}: <span className="muted">{r.detail}</span>
              </li>
            ))}
          </ul>
          {warnings.length > 0 && (
            <ul className="lx-dash-warn">
              {warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
