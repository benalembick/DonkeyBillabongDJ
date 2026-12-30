/** Optional "choose your DJ mode" dialog at startup (Settings → Remote & network → "Remember my choice and skip this screen next time"). Shown by default until ticked.
 *  Choosing Desktop Remote shows the master list in this same dialog; only pressing Connect reloads the window into the remote console. */
import { useEffect, useState } from "react";
import { useApp } from "../context";
import type { DistStatusDto } from "../../distributed/bridge";
import type { OperatingMode } from "../../distributed/mode";
import { MODES, ModeCards, RemoteConnectSection } from "./DistributedSettings";
import "./dist-ui.css";
import { consumeSkipChooser, reloadForMode } from "./modeReload";

let answered = false; // once per app launch

export function StartupModeChooser() {
  const { platform } = useApp();
  const bridge = platform.kind === "desktop" ? (window.dbdjDesktop?.distributed ?? null) : null;
  const [st, setSt] = useState<DistStatusDto | null>(null);
  const [sel, setSel] = useState<OperatingMode>("standalone");
  const [applied, setApplied] = useState<OperatingMode>("standalone"); // the mode the main process is in right now
  const [home, setHome] = useState<OperatingMode>("standalone");       // the mode to fall back to if Desktop Remote is un-picked
  const [remember, setRemember] = useState(false);
  useEffect(() => {
    if (consumeSkipChooser()) answered = true; // the person just chose a mode in-app: do not ask again
    if (bridge && !answered) void bridge.status().then((s) => { setSt(s); setSel(s.settings.mode); setApplied(s.settings.mode); setHome(s.settings.mode === "remote" ? "standalone" : s.settings.mode); }).catch(() => undefined);
  }, [bridge]);
  if (!bridge || !st || answered || !st.settings.askAtStartup) return null;

  // Only Desktop Remote is applied while the dialog is open (it needs network discovery to list masters). Master/Standalone wait for the button.
  const pick = async (m: OperatingMode) => {
    setSel(m);
    if (m === "remote" && applied !== "remote") { await bridge.setMode("remote"); setApplied("remote"); }
    else if (m !== "remote" && applied === "remote") { await bridge.setMode(home); setApplied(home); }
  };
  const finish = async (reload: boolean) => {
    answered = true;
    setSt(null);
    if (remember) await bridge.configure({ askAtStartup: false });
    if (reload) reloadForMode();
  };
  const go = async () => {
    if (sel !== applied) await bridge.setMode(sel);
    await finish(false);
  };
  const start = MODES.find((m) => m.id === sel)?.start ?? "Start";
  return (
    <div className="dx dx-startup" role="dialog" aria-modal="true" aria-label="Choose your DJ mode">
      <div className="dx-startup-panel">
        <h2>Choose your DJ mode</h2>
        <p className="sub">How would you like to use DonkeyBillabongDJ today? You can change this any time in Settings → Remote &amp; network.</p>
        <ModeCards value={sel} onPick={(m) => void pick(m)} />
        <label className="dx-check" title="Next time the app starts it opens straight into the mode you choose now. You can turn the question back on in Settings → Remote & network."><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Remember my choice and skip this screen next time</label>
        {sel === "remote"
          ? <RemoteConnectSection continueButton onConnected={() => void finish(true)} />
          : <button className="dx-startup-go dx-primary" onClick={() => void go()} title={`Continue in ${MODES.find((m) => m.id === sel)?.label} mode`}>{start} <span aria-hidden="true">→</span></button>}
      </div>
    </div>
  );
}
