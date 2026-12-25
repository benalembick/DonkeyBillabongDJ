/** Optional "choose a mode" dialog at startup (Settings → Distributed DJ → "Show the mode choice every time the app starts"). Off by default. */
import { useEffect, useState } from "react";
import { useApp } from "../context";
import type { DistStatusDto } from "../../distributed/bridge";
import type { OperatingMode } from "../../distributed/mode";

let answered = false; // once per app launch

export function StartupModeChooser() {
  const { platform } = useApp();
  const bridge = platform.kind === "desktop" ? (window.dbdjDesktop?.distributed ?? null) : null;
  const [st, setSt] = useState<DistStatusDto | null>(null);
  useEffect(() => { if (bridge && !answered) void bridge.status().then(setSt).catch(() => undefined); }, [bridge]);
  if (!bridge || !st || answered || !st.settings.askAtStartup) return null;
  const choose = (mode: OperatingMode) => { answered = true; setSt(null); if (mode !== st.settings.mode) void bridge.setMode(mode).then(() => { /* the window is built for one mode at boot: entering or leaving Desktop Remote needs a reload */ if (mode === "remote" || st.settings.mode === "remote") window.location.reload(); }); };
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Choose how to start" style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.6)", display: "grid", placeItems: "center", zIndex: 9999 }}>
      <div className="remote-block" style={{ background: "var(--panel, #1b1d22)", padding: 20, borderRadius: 10, maxWidth: 460 }}>
        <h3>How do you want to use this computer?</h3>
        <p className="hint">Currently: <b>{st.settings.mode}</b>. You can change this any time in Settings → Distributed DJ. Nothing is playing yet, so switching is safe.</p>
        <div className="remote-row"><button onClick={() => choose("standalone")}>Standalone</button><button onClick={() => choose("master")}>Master (host a session)</button><button onClick={() => choose("remote")}>Desktop Remote</button></div>
        <p className="hint"><button onClick={() => choose(st.settings.mode)}>Keep “{st.settings.mode}”</button></p>
      </div>
    </div>
  );
}
