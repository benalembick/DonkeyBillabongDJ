/**
 * Desktop Remote: share a DJ controller plugged into THIS computer with the master. Only MIDI control data is sent; sound
 * still comes from wherever you choose on the Audio tab. A controller can drive only one place at a time.
 */
import { useEffect, useState } from "react";
import { useApp } from "../context";
import type { RemoteLive } from "../../distributed/live/client";
import type { MidiState, PortView } from "../../distributed/midi/client";

const useLive = (): RemoteLive => (useApp() as unknown as { remote: { live: RemoteLive } }).remote.live;
const STATUS: Record<PortView["status"], string> = { idle: "Not shared", attaching: "Connecting…", active: "ACTIVE", refused: "REFUSED", lost: "Stopped", unplugged: "Unplugged" };

export function RemoteControllersPanel() {
  const live = useLive(); const midi = live.midi;
  const [s, setS] = useState<MidiState>(midi.state());
  useEffect(() => midi.on("change", setS), [midi]);
  useEffect(() => { void midi.start(); void midi.refresh(); const t = setInterval(() => void midi.refresh(), 4000); return () => clearInterval(t); }, [midi]);
  const st = s.stats; const f = (v: number | null) => (v === null ? "–" : `${v} ms`);
  return (
    <div className="ra">
      <p className="ra-note"><b>Controllers plugged into this computer</b> can drive the master. Only MIDI is sent. <b>Audio is not routed</b> — a DDJ-SB's sound card here is never used as the master's output; pick your monitoring device on the Audio tab. If this computer disconnects, the master keeps playing and releases anything this controller was holding.</p>
      {s.availability === "unsupported" && <p className="remote-warn">MIDI is not available in this window.</p>}
      {s.availability === "denied" && <p className="remote-warn">MIDI access was refused by this computer.</p>}
      {s.allowed === false && <p className="remote-warn">The master has remote controllers switched off (its Settings → Distributed DJ → "Allow Desktop Remotes to connect controllers").</p>}
      {!live.link.isLive() && <p className="remote-warn">Not connected to the master: controllers are not controlling anything.</p>}
      {s.ports.length === 0 && s.availability === "available" && <p className="hint">No MIDI controllers found on this computer.</p>}
      {s.ports.map((p) => (
        <section key={p.key} className={`ra-stream st-${p.status === "active" ? "live" : p.status === "refused" || p.status === "lost" ? "error" : "idle"}`}>
          <h4>{p.name} <span className={`link-chip ${p.status === "active" ? "ok" : p.status === "refused" || p.status === "lost" ? "bad" : "warn"}`}>{STATUS[p.status]}</span></h4>
          <label className="check"><input type="checkbox" checked={p.shared} disabled={!p.present} onChange={(e) => midi.share(p.key, e.target.checked)} /> Share with the master{!p.hasOutput && p.present ? " (no LED output found)" : ""}</label>
          {p.label && p.status === "active" && <p className="hint">Handled by the master as <b>{p.label}</b> ({p.kind === "driver" ? "device profile" : "mapping"}). {p.sent} messages sent.</p>}
          {p.reason && <p className="remote-warn">{p.reason}</p>}
        </section>
      ))}
      {s.others.length > 0 && <p className="hint">Also connected through other remotes: {s.others.map((o) => `${o.label} (${o.origin})`).join(", ")}.</p>}
      {s.local.length > 0 && <p className="hint">Plugged into the master itself: {s.local.map((o) => o.label ?? o.name).join(", ")}. Only one source can drive a given controller type; a second one is refused.</p>}
      <div className="ms-grid">
        <div className="ms-stat"><span>Command round trip</span><b>{f(st.rttMs)} (avg {f(st.avgRttMs)}, max {f(st.maxRttMs)})</b></div>
        <div className="ms-stat"><span>LED feedback delay (est.)</span><b>{f(st.ledMs)} (avg {f(st.avgLedMs)})</b></div>
        <div className="ms-stat"><span>Messages sent</span><b>{st.sent} in {st.batches} batches</b></div>
        <div className={`ms-stat${st.dropped ? " warn" : ""}`}><span>Dropped (offline / error)</span><b>{st.dropped}</b></div>
        <div className="ms-stat"><span>LED frames received</span><b>{st.ledFrames}</b></div>
        <div className={`ms-stat${st.resyncs ? " warn" : ""}`}><span>LED resyncs</span><b>{st.resyncs}</b></div>
      </div>
      <p className="hint">Not suitable over a remote link: precise scratching on the jog wheel (network jitter), loading or ejecting under Auto DJ's control, and anything that arms lighting or laser output (always refused). Soft takeover applies: after a reconnect move each fader past its on-screen position to pick it up.</p>
    </div>
  );
}
