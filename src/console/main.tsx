/**
 * Detached Mini DJ Console window entry. Sandboxed page: it waits for the MessagePort the main process created for this session and renders the
 * console through a RemoteHost. It never owns audio, MIDI, the library or any playback state; everything it shows comes from the operator window.
 */
import { createRoot } from "react-dom/client";
import { useEffect, useState } from "react";
import { ConsoleContent, useConsolePrefs } from "../ui/minidj/MiniConsole";
import { ConsoleHostContext, type ConsoleHost } from "../ui/minidj/consoleHost";
import { RemoteHost } from "../ui/minidj/remoteHost";
import { validateConsoleView } from "../ui/minidj/consoleContract";
import type { PortLike } from "../vdj/engine/transport";

const win = (window as unknown as { dbdjConsoleWin?: { dock(): Promise<void>; setAlwaysOnTop(on: boolean): Promise<void> } }).dbdjConsoleWin;

function ConsoleApp({ host }: { host: ConsoleHost }) {
  const [prefs, update] = useConsolePrefs();
  const [lost, setLost] = useState(false);
  useEffect(() => host.view.subscribe(() => setLost(host.view.get().connection !== "live")), [host]);
  return (
    <ConsoleHostContext.Provider value={host}>
      {lost && <div role="alert" style={{ background: "#5a2a10", color: "#ffd9b0", padding: "4px 10px" }}>Not connected to the main window — controls are paused. They resume automatically when it responds.</div>}
      <ConsoleContent prefs={{ ...prefs, open: true }} update={update} detached />
    </ConsoleHostContext.Provider>
  );
}

const root = createRoot(document.getElementById("root")!);
root.render(<p style={{ padding: 12 }}>Connecting to the main window…</p>);
let started = false;
window.addEventListener("message", (ev: MessageEvent) => {
  const d = ev.data as { kind?: string; session?: string } | null;
  if (started || ev.source !== window || !d || d.kind !== "dbdj-console-port" || typeof d.session !== "string" || !ev.ports[0]) return;
  started = true;
  const host = new RemoteHost(ev.ports[0] as unknown as PortLike, { validateView: validateConsoleView, dock: () => void win?.dock(), setOnTop: (on) => void win?.setAlwaysOnTop(on) });
  root.render(<ConsoleApp host={host} />);
  window.addEventListener("pagehide", () => host.dispose());
});
