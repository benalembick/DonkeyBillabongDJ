/**
 * Lighting → Overview (LUX-03): a read-only summary of the existing lighting services. Every figure comes from the
 * patch, the outputs or a service's own state; nothing claims a fixture is working (DMX has no reply). Its buttons only
 * navigate: nothing here arms output, starts a show or changes a value.
 */
import { useEffect, useState, type ReactNode } from "react";
import { useApp } from "../context";
import type { LightingTarget } from "./lightingNav";

const TYPE_LABEL: Record<string, string> = { par: "PAR / wash", bar: "LED bar", "moving-head": "Moving head", strobe: "Strobe", dimmer: "Dimmer", laser: "Laser", other: "Other" };
const OUTPUT_TEXT: Record<string, string> = { none: "No output", artnet: "Art-Net", sacn: "sACN", usb: "USB DMX" };
const STATE_TEXT: Record<string, string> = { disabled: "Disabled", connected: "Connected", disconnected: "Disconnected", sending: "Sending", error: "Error", unavailable: "Unavailable" };

/** Once a second while mounted; a hidden workspace is unmounted, so it costs nothing. */
function useTick(): void {
  const [, set] = useState(0);
  useEffect(() => {
    const t = setInterval(() => set((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
}

function Card({ title, value, note, tone }: { title: string; value: ReactNode; note?: ReactNode; tone?: "ok" | "warn" | "bad" }) {
  return (
    <div className={`lux-card lux-stat${tone ? ` ${tone}` : ""}`}>
      <small>{title}</small>
      <b>{value}</b>
      {note && <span>{note}</span>}
    </div>
  );
}

function Panel({ title, sub, open, openLabel = "View all →", children }: { title: string; sub?: string; open?: () => void; openLabel?: string; children: ReactNode }) {
  return (
    <section className="lux-card lux-panel" aria-label={title}>
      <header>
        <div>
          <h3>{title}</h3>
          {sub && <small>{sub}</small>}
        </div>
        {open && <button className="lux-link" onClick={open}>{openLabel}</button>}
      </header>
      <div className="lux-panel-body">{children}</div>
    </section>
  );
}

export function LightingOverview({ go }: { go: (t: LightingTarget) => void }) {
  const app = useApp();
  const { lighting, lightingPerformance: lx, showStudio, djLighting, unified, log } = app;
  useTick();

  const armed = lighting.isArmed();
  const blackout = lighting.engine.isBlackout();
  const cfg = lighting.getConfig();
  const fixtures = lx.fixtures();
  const groups = lx.groups();
  const universes = cfg.universes.map((u) => ({ ...u, status: lighting.statusOf(u.universe).output }));
  const withOutput = universes.filter((u) => u.output !== "none");
  const failing = withOutput.filter((u) => u.status === "error" || u.status === "disconnected" || u.status === "unavailable");
  const shows = showStudio.shows();
  const show = showStudio.show(showStudio.transport.showId);
  const playing = !!show && showStudio.transport.playing;
  const byType = [...fixtures.reduce((m, f) => m.set(f.type, (m.get(f.type) ?? 0) + 1), new Map<string, number>())].sort((a, b) => b[1] - a[1]);
  const notice = lighting.safetyNotice();
  // One line per distinct warning, not one per fixture.
  const sharedWarnings = new Map<string, string[]>();
  for (const f of fixtures) for (const w of f.warnings) sharedWarnings.set(w, [...(sharedWarnings.get(w) ?? []), f.name]);
  const attention = [
    ...failing.map((u) => `Universe ${u.universe}: output ${STATE_TEXT[u.status].toLowerCase()}`),
    ...[...sharedWarnings].map(([w, names]) => (names.length > 2 ? `${names.length} fixtures: ${w}` : `${names.join(", ")}: ${w}`)),
    ...(notice ? [notice] : []),
  ];
  const activity = log.all().filter((e) => e.source === "lighting" || e.source === "laser").slice(-8).reverse();

  return (
    <div className="lux-overview">
      <nav className="lux-rail" aria-label="Overview shortcuts">
        <button onClick={() => go({ ws: "live", sub: "console" })}>Live console</button>
        <button onClick={() => go({ ws: "live", sub: "looks" })}>Groups &amp; looks</button>
        <button onClick={() => go({ ws: "fixtures", sub: "patch" })}>Fixtures &amp; patch</button>
        <button onClick={() => go({ ws: "studio", sub: "" })}>Scenes &amp; shows</button>
        <button onClick={() => go({ ws: "stage", sub: "" })}>Virtual stage</button>
        <button onClick={() => go({ ws: "dj", sub: "integration" })}>DJ integration</button>
        <button onClick={() => window.dispatchEvent(new CustomEvent("dbdj:lighting-tab", { detail: "fixtures/io" }))}>Inputs &amp; outputs</button>
        <div className="lux-rail-status">
          <b>{armed ? "Output armed" : "Output disarmed"}</b>
          <span>{cfg.universes.length} universe(s) · {fixtures.length} fixture(s)</span>
        </div>
      </nav>
      <div className="lux-main">
        <div className="lux-stats">
          <Card title="Lighting status" value={blackout ? "BLACKOUT" : armed ? "Armed" : "Disarmed"} note={armed ? "DMX is being transmitted" : "Nothing is transmitted"} tone={blackout ? "bad" : armed ? "ok" : undefined} />
          <Card title="Running show" value={playing ? show.name : "None"} note={playing ? (showStudio.transport.target === "preview" ? "Preview only" : "Live") : `${shows.length} saved show(s)`} />
          <Card title="Patched fixtures" value={fixtures.length} note="Patched, not verified" />
          <Card title="DMX universes" value={cfg.universes.length} note={`${withOutput.length} with an output`} tone={failing.length ? "warn" : undefined} />
          <Card title="Grand master" value={`${Math.round(cfg.master * 100)}%`} />
          <Card title="Groups · scenes" value={`${groups.length} · ${lx.scenes().length}`} />
        </div>
        <div className="lux-grid">
          <Panel title="Groups" sub={`${groups.length} group(s)`} open={() => go({ ws: "live", sub: "looks" })}>
            {groups.length === 0 && <p className="hint">No groups yet.</p>}
            {groups.map((g) => (
              <div key={g.id} className="lux-row">
                <span className="lux-swatch" style={{ background: g.colour }} />
                <b>{g.name}</b>
                <small>{g.fixtureIds.length} fixture(s)</small>
              </div>
            ))}
          </Panel>
          <Panel title="Fixtures by type" sub="From the patch" open={() => go({ ws: "fixtures", sub: "patch" })}>
            {byType.length === 0 && <p className="hint">Nothing is patched. Add fixtures under Fixtures &amp; Patch.</p>}
            {byType.map(([type, n]) => (
              <div key={type} className="lux-row">
                <b>{TYPE_LABEL[type] ?? type}</b>
                <span className="lux-bar"><i style={{ width: `${(n / fixtures.length) * 100}%` }} /></span>
                <small>{n}</small>
              </div>
            ))}
          </Panel>
          <Panel title="Connections" sub="Sharing this rig" open={() => go({ ws: "dj", sub: "integration" })} openLabel="Manage →">
            <div className="lux-row"><b>DJ → lighting</b><small>{djLighting.config().enabled ? "On" : "Off"}</small></div>
            <div className="lux-row"><b>VDJ colour sync</b><small>{unified.sync.config.enabled ? "On" : "Off"}</small></div>
            <div className="lux-row"><b>Allow lasers (sound-to-light)</b><small>{lighting.sound.settings.allowLasers ? "On" : "Off"}</small></div>
          </Panel>
          <Panel title="Outputs" sub="“Sending” does not prove a fixture received it" open={() => window.dispatchEvent(new CustomEvent("dbdj:lighting-tab", { detail: "fixtures/io" }))}>
            {universes.length === 0 && <p className="hint">No universes configured.</p>}
            {universes.map((u) => (
              <div key={u.universe} className="lux-row">
                <b>Universe {u.universe}</b>
                <span>{OUTPUT_TEXT[u.output] ?? u.output}</span>
                <small>{u.output === "none" ? "—" : STATE_TEXT[u.status]}</small>
              </div>
            ))}
          </Panel>
          <Panel title="Needs attention" sub={`${attention.length} item(s) the app can detect`}>
            {attention.length === 0 && <p className="hint">Nothing detected. The app cannot sense fixture faults.</p>}
            {attention.slice(0, 8).map((a, i) => <div key={i} className="lux-row warn">{a}</div>)}
          </Panel>
          <Panel title="Recent activity" sub="From the application log">
            {activity.length === 0 && <p className="hint">No lighting events yet.</p>}
            {activity.map((e) => (
              <div key={e.id} className="lux-row">
                <span>{e.message}</span>
                <small>{new Date(e.time).toLocaleTimeString()}</small>
              </div>
            ))}
          </Panel>
        </div>
      </div>
    </div>
  );
}
