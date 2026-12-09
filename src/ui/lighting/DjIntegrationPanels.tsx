/**
 * Lighting → DJ Integration, Phase L5D panels: integrated ownership (§32), audio-visual rehearsal (§44) and
 * combined DJ + lighting recordings with replay (§41–§43).
 *
 * Rehearsal and replay are heard in the isolated lighting PREVIEW only (watch them in the 2D rig view with
 * PREVIEW selected). Nothing here arms output, releases blackout or starts a deck / DJ set.
 */
import { useEffect, useState } from "react";
import { useApp } from "../context";
import { Collapsible } from "./ShowStudioTab";
import { ownershipSummary } from "../../lighting/integration/ownership";
import { READINESS_LABELS, TRIGGER_EVENT_LABELS, type CombinedSession, type TriggerEvent } from "../../lighting/integration/types";
import { SECTION_NAMES } from "../../lighting/intelligence/types";
import type { DjLightingIntegration } from "../../lighting/integration/DjLightingIntegration";

const DECK = (i: number) => String.fromCharCode(65 + i);
const fmt = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** §32: who drives the lighting now, in precedence order (highest first). */
export function OwnershipPanel() {
  const { djLighting: dj, lightingPerformance: lx, intelligentLighting: intel, showStudio: shows } = useApp();
  const rows = ownershipSummary({ lx, shows, intel, dj });
  return (
    <Collapsible id="dj-owner" title="LIGHTING OWNERSHIP (PRECEDENCE)">
      <ol className="lx-owner-list">
        {rows.map((r) => (
          <li key={r.layer} className={r.active ? "on" : ""}>
            <b>{r.label}</b> <span className="hint">{r.detail}</span>
          </li>
        ))}
      </ol>
      <p className="hint">
        Higher rows win on the parameters they drive; lower rows carry on with everything else. Blackout always wins and never stops DJ audio. Manual overrides hold until you release them — no automation overwrites them. DJ triggers own their
        parameters only while their accent runs; transition lighting only the parameters its lanes or preset assign.
      </p>
    </Collapsible>
  );
}

/** §44: rehearse a prepared set / transition's lighting in the isolated preview. */
export function RehearsalPanel({ dj }: { dj: DjLightingIntegration }) {
  const { lightingPerformance: lx, intelligentLighting: intel, showStudio: shows } = useApp();
  const auto = dj.autoDjState();
  const decks = dj.deckStates();
  const set = dj.activeSet();
  const sug = intel.suggestion() ?? intel.currentLook();
  const moving = lx.movingHeads();
  const uncal = moving.filter((f) => !!lx.moveReason(f));
  const maps = intel.mappings().filter((m) => m.enabled);
  const trig = dj.config().triggers.filter((t) => t.enabled);
  const previewShow = (id: string) => {
    shows.load(id, { target: "preview" });
    shows.play(id);
  };
  const refs = [
    { label: "Playing", ref: auto.status !== "OFF" ? auto.current : (decks.find((d) => d.playing)?.ref ?? null), which: "current" as const },
    { label: "Next", ref: auto.status !== "OFF" ? auto.next : null, which: "next" as const },
  ];
  return (
    <Collapsible id="dj-rehearse" title="AUDIO-VISUAL REHEARSAL" defaultOpen={false}>
      <div className="lx-row wrap">
        <label className="lx-check">
          <input type="checkbox" checked={dj.isRehearsal()} onChange={(e) => dj.setRehearsal(e.target.checked)} /> Rehearsal mode — integration lighting (Auto DJ transitions, deck blends, DJ triggers) goes to the lighting PREVIEW only
        </label>
        <span className="hint">Never arms output. Watch it in Lighting → the 2D rig view with PREVIEW selected. Transition Lab previews are always rehearsed in the preview.</span>
      </div>
      <table className="lx-dj-table">
        <tbody>
          {refs.map(({ label, ref, which }) => {
            const rd = dj.readiness(ref);
            return (
              <tr key={label}>
                <td>{label}</td>
                <td>{ref ? (decks.find((d) => d.ref === ref)?.title ?? ref) : "—"}</td>
                <td>
                  <span className={`lx-ready lx-ready-${rd.state}`}>{READINESS_LABELS[rd.state]}</span>
                </td>
                <td className="hint">
                  {rd.plan}
                  {rd.problems.length ? ` · ${rd.problems.join(" · ")}` : ""}
                </td>
                <td>
                  <button type="button" disabled={!ref || !rd.resources.show} onClick={() => {
                      dj.loadTrackShow(which, "preview");
                      const tr = shows.transport;
                      if (tr.target === "preview" && tr.showId) shows.play(tr.showId);
                    }}>
                    Preview its show
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {set && (
        <div className="lx-row wrap">
          <span>Set "{set.setName}":</span>
          {Object.entries(set.shows).map(([ref, id]) => (
            <button key={ref} type="button" onClick={() => previewShow(id)} disabled={!shows.show(id)} title="Plays this track's set show in the lighting preview (no deck is started)">
              {shows.show(id)?.name ?? "missing show"}
            </button>
          ))}
        </div>
      )}
      <ul className="lx-rehearse-list">
        <li>
          <b>Sections</b>{" "}
          {decks.map((d, i) => {
            const s = d.playing ? dj.sectionOf(i) : null;
            return s ? <span key={i}>{`Deck ${DECK(i)}: ${SECTION_NAMES[s.label]} (${Math.round(s.confidence * 100)} %) `}</span> : null;
          })}
          {!decks.some((d, i) => d.playing && dj.sectionOf(i)) && <span className="hint">no playing deck with analysed sections</span>}
        </li>
        <li>
          <b>DJ triggers</b> {dj.config().triggersEnabled ? `${trig.length} enabled` : "off"}
          {trig.length > 0 && <span className="hint"> — {trig.map((t) => `${t.name} (${TRIGGER_EVENT_LABELS[t.event as TriggerEvent]})`).join(", ")}</span>}
        </li>
        <li>
          <b>Reactive mappings</b> {intel.config.reactiveOn ? `${maps.length} enabled` : "reactive lighting off"}
          {maps.length > 0 && <span className="hint"> — {maps.map((m) => m.name).join(", ")}</span>}
        </li>
        <li>
          <b>Director</b> {intel.effectiveMode()}
          {sug && <span className="hint"> — {sug.label}: {sug.reasons.join("; ")}</span>}
        </li>
        <li>
          <b>Movement</b> {moving.length ? `${moving.length} moving head(s)${uncal.length ? `, ${uncal.length} not calibrated (they won't move: ${uncal.map((f) => f.name).join(", ")})` : ", all calibrated"}` : "no moving heads"}
        </li>
      </ul>
    </Collapsible>
  );
}

/** §41–§43: combined DJ + lighting recordings, timeline inspection and preview replay. */
export function CombinedRecordingPanel() {
  const { combinedRecorder: rec, mixRecorder: mix, showStudio: shows } = useApp();
  const [, setV] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const [name, setName] = useState("");
  useEffect(() => {
    const bump = () => setV((v) => v + 1);
    const off = rec.on("change", bump);
    const t = setInterval(bump, 500);
    return () => {
      off();
      clearInterval(t);
    };
  }, [rec]);
  const sessions = rec.sessions();
  const sel = open ? rec.session(open) : null;
  const startCombined = async () => { await mix.start(name); rec.start(name); };
  const stopCombined = async () => { const audio = await mix.stop(); rec.stop(audio); };
  const pauseCombined = () => { rec.pause(); mix.pause(); };
  const resumeCombined = () => { rec.resume(); mix.resume(); };
  return (
    <Collapsible id="dj-record" title="COMBINED DJ + LIGHTING RECORDING" defaultOpen={false}>
      <div className="lx-row wrap">
        {!rec.recording() ? (
          <>
            <input placeholder="Name (optional)" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
            <button type="button" onClick={() => void startCombined()}>
              ● Record performance
            </button>
          </>
        ) : (
          <>
            <span className="lx-chip on">● REC {fmt(rec.elapsedMs())} · {rec.eventCount()} DJ event(s)</span>
            {rec.paused() ? (
              <button type="button" onClick={resumeCombined}>
                Resume
              </button>
            ) : (
              <button type="button" onClick={pauseCombined}>
                Pause
              </button>
            )}
            <button type="button" onClick={() => void stopCombined()}>
              ■ Stop & save
            </button>
          </>
        )}
        {rec.status() && <span className="hint">{rec.status()}</span>}
      </div>
      <p className="hint">
        Records the audience master as a recoverable WAV together with DJ events, audio-sample time references and a semantic lighting take — never headphone cue audio, raw DMX, output arming, blackout release or safety settings. Lighting timestamps are accurate to about one lighting tick (25 ms) plus configured output latency; physical fixtures are not sample-accurate.
      </p>
      {sessions.length > 0 && (
        <table className="lx-dj-table">
          <tbody>
            {sessions.map((s) => (
              <tr key={s.id} className={open === s.id ? "sel" : ""}>
                <td>{s.name}</td>
                <td className="hint">
                  {new Date(s.createdAt).toLocaleString()} · {fmt(s.durationMs)} · {s.events.length} event(s){s.truncated ? " (capped)" : ""}
                </td>
                <td className="hint">{s.audio.kind === "file" ? `WAV · ${s.audio.name}` : "No audio (legacy/event-only)"} · {s.lightingShowId ? (shows.show(s.lightingShowId)?.name ?? "lighting show deleted") : "DJ timeline only"}</td>
                <td>
                  <button type="button" onClick={() => setOpen(open === s.id ? null : s.id)}>
                    {open === s.id ? "Close" : "Timeline"}
                  </button>{" "}
                  <button type="button" disabled={!s.lightingShowId || !shows.show(s.lightingShowId)} onClick={() => rec.replay(s.id)} title="Replays the lighting take in the isolated PREVIEW (seek / pause in Show Studio)">
                    ▶ Replay (preview)
                  </button>{" "}
                  <button type="button" onClick={() => window.confirm(`Delete the combined timeline “${s.name}”? Its WAV and lighting show are kept.`) && rec.remove(s.id)}>
                    Delete
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {sel && <SessionTimeline s={sel} />}
    </Collapsible>
  );
}

function SessionTimeline({ s }: { s: CombinedSession }) {
  const { showStudio: shows } = useApp();
  const show = s.lightingShowId ? shows.show(s.lightingShowId) : null;
  const take = show?.recordings?.[0] ?? null;
  const dur = Math.max(1, s.durationMs);
  return (
    <div className="lx-session">
      <div className="lx-session-lane" title="DJ events">
        {s.events.map((e, i) => (
          <span key={i} className={`lx-session-dot ${e.kind.startsWith("autodj.") ? "auto" : ""}`} style={{ left: `${(e.at / dur) * 100}%` }} title={`${fmt(e.at)} · ${e.kind}${e.deck !== null ? ` · deck ${DECK(e.deck)}` : ""}${e.detail ? ` · ${e.detail}` : ""}`} />
        ))}
        {s.pauses.map((p, i) => (
          <span key={`p${i}`} className="lx-session-gap" style={{ left: `${(p.at / dur) * 100}%`, width: `${(((p.until ?? dur) - p.at) / dur) * 100}%` }} title="Recording paused" />
        ))}
      </div>
      <p className="hint">
        {s.sync.length} time reference(s) · lighting take: {take ? `${take.actions.length} semantic action(s) over ${Math.round(take.to - take.from)} beat(s) — edit it in Show Studio → Recorded performances; export it from there` : "none"}
      </p>
      <ol className="lx-session-events">
        {s.events.slice(0, 200).map((e, i) => (
          <li key={i}>
            <span className="mono">{fmt(e.at)}</span> {e.beat !== null ? <span className="hint">beat {e.beat.toFixed(1)}</span> : null} {e.kind}
            {e.deck !== null ? ` · deck ${DECK(e.deck)}` : ""}
            {e.detail ? ` · ${e.detail}` : ""}
          </li>
        ))}
        {s.events.length > 200 && <li className="hint">… {s.events.length - 200} more</li>}
      </ol>
    </div>
  );
}

/** §46: output latency compensation, timing diagnostics (measured logical delay, jitter, missed frames) and a test pulse. */
export function LatencyPanel({ dj }: { dj: DjLightingIntegration }) {
  const { lighting, lightingPerformance: lx, virtualStage, pixelStudio, mixRecorder } = useApp();
  const [group, setGroup] = useState<string>("");
  const lat = dj.config().latency;
  const comp = dj.compensation();
  const rep = lighting.timing.report();
  const test = dj.testState();
  const unis = lighting.getConfig().universes;
  const ms = (v: number | null) => (v === null ? "—" : `${v.toFixed(1)} ms`);
  const num = (v: string) => Math.max(0, Math.min(250, Math.round(Number(v) || 0)));
  return (
    <Collapsible id="dj-latency" title="LIGHTING LATENCY CALIBRATION" defaultOpen={false}>
      <div className="lx-row wrap">
        {(["artnet", "sacn", "usb"] as const).map((k) => (
          <label key={k}>
            {k === "artnet" ? "Art-Net" : k === "sacn" ? "sACN" : "USB DMX"} delay{" "}
            <input type="number" min={0} max={250} step={1} value={lat[k]} onChange={(e) => dj.setLatency({ [k]: num(e.target.value) })} style={{ width: 60 }} /> ms
          </label>
        ))}
      </div>
      <div className="lx-row wrap">
        {unis.map((u) => (
          <label key={u.universe}>
            Universe {u.universe} extra{" "}
            <input type="number" min={0} max={250} value={lat.universes[String(u.universe)] ?? 0} onChange={(e) => dj.setLatency({ universes: { ...lat.universes, [String(u.universe)]: num(e.target.value) } })} style={{ width: 60 }} /> ms
          </label>
        ))}
      </div>
      <p className="hint">
        Advance applied: <b>{Math.round(comp.ms)} ms</b> — only to content known ahead (shows following a deck, Auto DJ transition lighting, quantised DJ triggers, this test pulse). Live-detected events (sections, reactive levels, Director
        decisions, immediate triggers) can't be sent before they're detected. DJ audio is never delayed.
        {comp.warning && <span className="lss-warn"> {comp.warning}</span>}
      </p>
      <table className="lx-dj-table">
        <tbody>
          <tr><td>Lighting frames</td><td>{rep.ticks} · interval mean {ms(rep.interval.mean)} · p95 {ms(rep.interval.p95)}</td></tr>
          <tr><td>Jitter</td><td>{ms(rep.jitterMs)} (std. dev. of the frame interval)</td></tr>
          <tr><td>Missed / late frames</td><td>{rep.missedFrames} missed · {rep.delayedFrames} late (&gt; 5 ms)</td></tr>
          <tr><td>Frame compute</td><td>mean {ms(rep.compute.mean)} · max {ms(rep.compute.max)}</td></tr>
          <tr><td>Scheduled action delay</td><td>mean {ms(rep.schedulerDelay.mean)} · p95 {ms(rep.schedulerDelay.p95)} (measured logical delay)</td></tr>
          <tr><td>Action → frame</td><td>mean {ms(rep.tickQuantisation.mean)} · immediate actions {ms(rep.immediateLatency.mean)}</td></tr>
          <tr><td>Output submit</td><td>{rep.submit.n ? `mean ${ms(rep.submit.mean)}` : "only measured while output is armed"}</td></tr>
          <tr><td>Virtual stage</td><td>{virtualStage.list().length} layout(s) · {virtualStage.active().fixtures.length} fixture(s) · quality {virtualStage.quality}</td></tr>
          <tr><td>Pixel rendering</td><td>{pixelStudio.snapshot().owner} · capped {pixelStudio.snapshot().fps} fps · 64 cells · incremental MIDI updates</td></tr>
          <tr><td>Mix recorder</td><td>{mixRecorder.status().state} · {(mixRecorder.status().bufferedBytes / 1024).toFixed(0)} KiB queued · {mixRecorder.status().droppedSamples} dropped frame(s)</td></tr>
          <tr><td>External input</td><td>{lighting.externalControl().enabled ? `enabled · ${lighting.externalControl().allowedUniverses.join(", ") || "configured universes"}` : "disabled by ownership gate"}</td></tr>
          <tr><td>Driver / fixture response</td><td>not measured — measure externally (below)</td></tr>
        </tbody>
      </table>
      <div className="lx-row wrap">
        <button type="button" onClick={() => lighting.timing.reset()}>Reset diagnostics</button>
        <select value={group} onChange={(e) => setGroup(e.target.value)}>
          <option value="">All fixtures</option>
          {lx.groups().map((g) => (
            <option key={g.id} value={g.id}>{g.name}</option>
          ))}
        </select>
        {test.running ? (
          <button type="button" onClick={() => dj.stopTestSequence()}>■ Stop test ({test.pulses} pulse(s))</button>
        ) : (
          <button type="button" onClick={() => dj.startTestSequence(group || null)}>Test pulse (16 bars)</button>
        )}
        <span className="hint">{lighting.isArmed() ? "Output armed — the pulse reaches the fixtures." : "Output not armed — the pulse shows in the visualiser only (arming is never changed here)."}</span>
      </div>
      <div className="lx-row wrap">
        <label className="lx-check"><input type="checkbox" checked={lighting.externalControl().enabled} onChange={(e) => lighting.setExternalControl({ enabled: e.target.checked })}/> Allow configured Art-Net input</label>
        <label>Input timeout <input type="number" min={250} max={30000} value={lighting.externalControl().timeoutMs} onChange={(e) => lighting.setExternalControl({ timeoutMs: Number(e.target.value) })} style={{ width: 70 }}/> ms</label>
        <label>On loss <select value={lighting.externalControl().loss} onChange={(e) => lighting.setExternalControl({ loss: e.target.value as "release" | "hold" })}><option value="release">Release input</option><option value="hold">Hold last frame</option></select></label>
        <span className="hint">External DMX can write only the input layer; it cannot arm output or clear blackout.</span>
      </div>
      <p className="hint">
        Measuring: play a track with a clear kick on the master deck, start the test pulse, and film the fixture and a speaker together at 120 fps or more (or use a light sensor and a microphone into one recording). Count the frames between
        the downbeat and the light, then add that to the protocol delay. Results depend on your fixtures and network — the app doesn't guess them.
      </p>
    </Collapsible>
  );
}
