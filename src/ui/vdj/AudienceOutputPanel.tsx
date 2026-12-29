/**
 * Audience Output UI (S01): a compact quick bar under the preview (always visible) and a full "Output" tab. Every displayed value is read from the
 * OutputController's snapshot — nothing is invented: frame rate and size come from what the audience renderer measured and reported.
 */
import { useSyncExternalStore } from "react";
import type { OutputController, OutputSnapshot } from "../../vdj/output/outputController";
import { AUDIENCE_PROFILES, AUDIENCE_PROFILE_IDS, PREVIEW_QUALITY_IDS, type AudienceProfileId, type PreviewQualityId } from "../../vdj/output/displays";
import { ASPECT_IDS, TEST_PATTERN_IDS, type AspectId, type FitMode, type TestPatternId } from "../../vdj/contracts/render";

const none: OutputSnapshot = null as never;
const STATUS_CLASS: Record<string, string> = { active: "vdj-badge-live", blackout: "vdj-badge-simulated", unavailable: "vdj-badge-bad", suspended: "vdj-badge-simulated", recovering: "vdj-badge-simulated", starting: "vdj-badge-simulated", stopped: "" };
const PATTERN_LABEL: Record<TestPatternId, string> = { identify: "Identify (display number)", grid: "Grid and circle", bars: "Colour bars", gradient: "Grey ramp", frame: "Frame and corners" };
const PREVIEW_LABEL: Record<PreviewQualityId, string> = { auto: "Auto — reduced while the audience output is live", minimal: "Minimal", low: "Low", standard: "Standard", high: "High" };
const FIT_LABEL: Record<FitMode, string> = { fit: "Fit (whole picture, bars if needed)", fill: "Fill (cover the screen, crop edges)", stretch: "Stretch (distorts to the screen)" };
const useOut = (c: OutputController | null): OutputSnapshot => useSyncExternalStore(c ? c.subscribe : () => () => undefined, c ? c.getState : () => none);

/** Buttons that must always be reachable while performing. */
export function AudienceQuickBar({ out }: { out: OutputController | null }) {
  const s = useOut(out);
  if (!out || !s) return null;
  const live = s.status === "active" || s.status === "blackout";
  return (
    <div className="vdj-aud-bar" data-testid="vdj-aud-quick" role="group" aria-label="Audience output quick controls">
      <span className={`vdj-badge ${STATUS_CLASS[s.status] ?? ""}`} data-testid="vdj-aud-status" role="status" aria-live="polite">{s.statusText}</span>
      <select aria-label="Audience display" value={s.settings.displayId ?? ""} disabled={live || s.status === "starting"} onChange={(e) => out.selectDisplay(Number(e.target.value))}>
        <option value="" disabled>Choose audience display…</option>
        {s.displays.map((d, i) => <option key={d.id} value={d.id}>{s.displayLabels[i]}</option>)}
      </select>
      {!live && s.status !== "starting" && <button onClick={() => void out.start()} disabled={s.settings.displayId === null && s.displays.length === 0} data-testid="vdj-aud-start" title="Open the audience display on the chosen screen. Nothing is shown to the audience until you press this.">{s.canResume ? "Resume output" : "Start audience output"}</button>}
      {(live || s.status === "starting") && <button onClick={() => void out.stop()} data-testid="vdj-aud-stop">Stop audience output</button>}
      <button onClick={() => void out.blackout()} disabled={!live} className="vdj-blackout" data-testid="vdj-aud-blackout" title="Black out the audience display only; the preview stays available.">Audience blackout</button>
      <button onClick={() => void out.restore()} disabled={!live || s.status !== "blackout"} data-testid="vdj-aud-restore" title="Show the picture on the audience display again.">Restore audience</button>
      <label className="vdj-aud-mode">
        <select aria-label="Audience window mode" value={s.settings.mode} onChange={(e) => out.setMode(e.target.value as "fullscreen" | "windowed")}>
          <option value="fullscreen">Fullscreen</option><option value="windowed">Windowed</option>
        </select>
      </label>
      {s.globalBlackout && live && <span className="vdj-badge vdj-badge-simulated" title="The operator blackout (B) also blacks out the audience display and always takes precedence.">Global blackout active</span>}
      {s.notice && <span className="vdj-aud-notice" role="status" data-testid="vdj-aud-notice">{s.notice}</span>}
    </div>
  );
}

export function AudienceOutputTab({ out }: { out: OutputController | null }) {
  const s = useOut(out);
  if (!out || !s) return <p className="vdj-note" data-testid="vdj-aud-unavailable">Audience output needs the desktop app. In a browser there is only the preview.</p>;
  const live = s.status === "active" || s.status === "blackout";
  const m = s.measured;
  const e = s.effective, r = s.requested;
  const prof = AUDIENCE_PROFILES[s.settings.profile];
  return (
    <div className="vdj-aud" data-testid="vdj-aud-tab">
      <details className="vdj-group" open>
        <summary><span className="vdj-ico" aria-hidden>▣</span><span className="vdj-sum-t">Audience display</span></summary>
        <p className="vdj-hint">Connect the television, projector or monitor, then choose it here. The audience picture is shown only on the display you choose and only after you press Start; it never opens on its own and never falls back to your main screen. The operating system does not tell us whether a screen is a monitor, TV or projector, so displays are listed by name, size and position.</p>
        <div className="vdj-row">
          <button onClick={() => void out.refreshDisplays()} data-testid="vdj-aud-refresh">Refresh displays</button>
          <button onClick={() => void out.identifyDisplays()} data-testid="vdj-aud-identify" title="Shows a large number on every connected display for three seconds.">Identify displays</button>
        </div>
        <ul className="vdj-aud-list" data-testid="vdj-aud-displays">
          {s.displays.map((d, i) => (
            <li key={d.id} className={d.id === s.settings.displayId ? "on" : ""}>
              <label><input type="radio" name="aud-display" checked={d.id === s.settings.displayId} disabled={live} onChange={() => out.selectDisplay(d.id)} aria-label={`Use display ${i + 1} for the audience`} /> {s.displayLabels[i]}</label>
              <small> position {d.x},{d.y}</small>
            </li>
          ))}
          {s.displays.length === 0 && <li>No displays reported.</li>}
        </ul>
        {s.settings.displayId !== null && !s.preferredAvailable && <p className="vdj-note" role="alert">The chosen display{s.settings.displayLabel ? ` “${s.settings.displayLabel}”` : ""} is not connected. Reconnect it, or choose another display.</p>}
        {s.display?.primary && s.displays.length > 1 && <p className="vdj-note">This is your primary display. The audience picture would cover the screen you are operating on.</p>}
        <div className="vdj-row">
          <label>Window mode <select aria-label="Window mode" value={s.settings.mode} onChange={(ev) => out.setMode(ev.target.value as "fullscreen" | "windowed")}><option value="fullscreen">Fullscreen on the audience display</option><option value="windowed">Windowed (movable)</option></select></label>
        </div>
      </details>

      <details className="vdj-group" open>
        <summary><span className="vdj-ico" aria-hidden>◐</span><span className="vdj-sum-t">Picture and quality</span></summary>
        <div className="vdj-row">
          <label>Fit <select aria-label="Picture fit" value={s.settings.fit} onChange={(ev) => out.setFit(ev.target.value as FitMode)}>{(["fit", "fill", "stretch"] as FitMode[]).map((f) => <option key={f} value={f}>{FIT_LABEL[f]}</option>)}</select></label>
          <label>Aspect ratio <select aria-label="Aspect ratio" value={s.settings.aspect} onChange={(ev) => out.setAspect(ev.target.value as AspectId)}>{ASPECT_IDS.map((a) => <option key={a} value={a}>{a === "auto" ? "Automatic (16:9)" : a}</option>)}</select></label>
        </div>
        <div className="vdj-row">
          <label>Audience quality <select aria-label="Audience quality" value={s.settings.profile} onChange={(ev) => out.setProfile(ev.target.value as AudienceProfileId)}>{AUDIENCE_PROFILE_IDS.map((p) => <option key={p} value={p}>{AUDIENCE_PROFILES[p].label}</option>)}</select></label>
          <label>Preview quality <select aria-label="Preview quality while live" value={s.settings.previewQuality} onChange={(ev) => out.setPreviewQuality(ev.target.value as PreviewQualityId)}>{PREVIEW_QUALITY_IDS.map((q) => <option key={q} value={q}>{PREVIEW_LABEL[q]}</option>)}</select></label>
        </div>
        <p className="vdj-hint">{prof.label}: {prof.note}. These are targets, not guarantees; the real size and frame rate are shown below. 4K is not offered.</p>
      </details>

      <details className="vdj-group" open>
        <summary><span className="vdj-ico" aria-hidden>▦</span><span className="vdj-sum-t">Output test patterns</span></summary>
        <p className="vdj-hint">Static patterns for checking placement. They are never shown while a blackout is active, and they are dim and never flash.</p>
        <div className="vdj-row" data-testid="vdj-aud-patterns">
          {TEST_PATTERN_IDS.map((p) => <button key={p} onClick={() => void out.showTestPattern(s.testPattern === p ? null : p)} aria-pressed={s.testPattern === p} disabled={!live}>{PATTERN_LABEL[p]}</button>)}
          <button onClick={() => void out.showTestPattern(null)} disabled={!live || s.testPattern === null}>Back to visuals</button>
        </div>
        {!live && <p className="vdj-hint">Start the audience output to use a test pattern.</p>}
        {live && s.status === "blackout" && s.testPattern && <p className="vdj-hint">The audience is blacked out, so the pattern stays hidden until you restore.</p>}
      </details>

      <details className="vdj-group" open data-testid="vdj-aud-health">
        <summary><span className="vdj-ico" aria-hidden>♥</span><span className="vdj-sum-t">Status and health</span></summary>
        <dl className="vdj-aud-facts">
          <dt>State</dt><dd>{s.statusText}{s.latched && live ? " (blackout latched)" : ""}</dd>
          <dt>Display</dt><dd>{s.display ? s.displayLabels[s.displays.findIndex((d) => d.id === s.display?.id)] : s.settings.displayLabel || "none chosen"}</dd>
          <dt>Resolution</dt><dd>requested {r.width}×{r.height} · effective {live && m ? `${e.width}×${e.height}` : `${e.width}×${e.height} (not running)`}{s.reduced ? ` · reduced: ${s.reduced}` : ""}</dd>
          <dt>Frame rate</dt><dd>requested {r.fps} FPS{s.settings.profile === "automatic" ? ` (Automatic now ${AUDIENCE_PROFILES[e.profile].label}, ${e.fps} FPS)` : ""} · achieved {live && m ? `${m.fps.toFixed(0)} FPS, p95 ${m.p95Ms.toFixed(0)} ms${m.stale ? " (no recent report)" : ""}` : "—"}</dd>
          <dt>Picture delay</dt><dd data-testid="vdj-aud-delay">{live && s.pictureDelay ? `measured ${s.pictureDelay.lastMs} ms behind the operator (p95 ${s.pictureDelay.p95Ms} ms, ${s.pictureDelay.samples} reports)` : "—"}</dd>
          <dt>Renderer</dt><dd>{m ? ({ live: "drawing", black: "black (blackout)", pattern: "test pattern", failsafe: "link lost — black", recovering: "recovering — black", waiting: "waiting for the first frame" } as Record<string, string>)[m.view] : "—"}{m?.firstFrameMs != null ? ` · first picture after ${(m.firstFrameMs / 1000).toFixed(1)} s` : ""}</dd>
          <dt>Preview</dt><dd>{s.previewCap ? `limited to ${s.previewCap} while live` : "full quality"}</dd>
        </dl>
        <details className="vdj-group" data-testid="vdj-aud-engineering">
          <summary><span className="vdj-ico" aria-hidden>⚙</span><span className="vdj-sum-t">Engineering diagnostics</span></summary>
          {s.transport ? <dl className="vdj-aud-facts"><dt>States sent</dt><dd>{s.transport.sent} (replaced while busy {s.transport.replaced}, in flight {s.transport.inFlight})</dd><dt>Link round trip</dt><dd>{s.transport.rttMs === null ? "—" : `${s.transport.rttMs.toFixed(1)} ms`}</dd><dt>Command retransmits</dt><dd>{s.transport.retransmits}</dd><dt>Rejected messages</dt><dd>{s.transport.rejectedInbound}</dd></dl> : <p className="vdj-hint">No link (output stopped).</p>}
          <p className="vdj-hint">Slow frames counted by the audience renderer: {m ? m.slowFrames : "—"}. Last refused message: {m?.lastReject || "none"}. Output start-up: {s.startupMs === null ? "—" : `${s.startupMs} ms`}.</p>
        </details>
      </details>

      <details className="vdj-group" data-testid="vdj-aud-help">
        <summary><span className="vdj-ico" aria-hidden>?</span><span className="vdj-sum-t">How to connect a television or projector</span></summary>
        <ol className="vdj-hint">
          <li>Connect the screen (HDMI, DisplayPort or USB-C) and set the computer to <b>Extend</b> these displays (not Duplicate/Mirror).</li>
          <li>Press <b>Refresh displays</b>, then <b>Identify displays</b>, and pick the audience screen in the list.</li>
          <li>Press <b>Start audience output</b>. Use the test patterns to check the picture, then pick Fit, Fill or Stretch.</li>
          <li>If the screen is unplugged, output stops and nothing moves to your main screen. Reconnect it and press <b>Resume output</b>.</li>
          <li>Audience blackout hides the audience picture only; the preview and the music carry on. The blackout (B) in the header blacks out both.</li>
        </ol>
      </details>
    </div>
  );
}
