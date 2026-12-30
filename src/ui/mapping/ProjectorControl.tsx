import { useEffect, useState, useSyncExternalStore } from "react";
import { projector } from "../../mapping/projector";
import { describeDisplay, normaliseDisplays, type DisplayInfo, type RawDisplay } from "../../vdj/output/displays";

/** Header control: choose a display and send the mapped output to it. */
export function ProjectorControl({ onError }: { onError: (message: string) => void }) {
  const open = useSyncExternalStore(projector.subscribe, projector.isOpen);
  const [displays, setDisplays] = useState<DisplayInfo[]>([]);
  const [chosen, setChosen] = useState<number | null>(null);
  useEffect(() => {
    const bridge = window.dbdjDesktop?.audience; if (!bridge) return;
    let live = true;
    const load = () => void bridge.displays().then((l) => { if (live) setDisplays(normaliseDisplays((l as { displays: RawDisplay[] }).displays, (l as { primaryId: number | null }).primaryId)); });
    load();
    const off = bridge.onEvent((e) => { if ((e as { type?: string }).type === "displays") load(); });
    return () => { live = false; off(); };
  }, []);
  // Prefer a second display (the projector) over the screen the app is on.
  const target = displays.find((d) => d.id === chosen) ?? displays.find((d) => !d.primary) ?? displays[0] ?? null;
  const send = () => { if (!projector.open(target)) onError("The projector window could not be opened."); };
  return (
    <>
      {displays.length > 1 && <select aria-label="Projector display" value={target?.id ?? ""} onChange={(e) => { setChosen(Number(e.target.value)); if (open) projector.open(displays.find((d) => d.id === Number(e.target.value)) ?? null); }}>
        {displays.map((d, i) => <option key={d.id} value={d.id}>{describeDisplay(d, i)}</option>)}
      </select>}
      <button type="button" className={`lx-arm ${open ? "on" : ""}`} aria-pressed={open} onClick={() => (open ? projector.close() : send())}
        title={displays.length > 1 ? "Full screen on the chosen display. Esc in that window stops it." : "No second display is connected, so this opens a window you can move. Esc in it stops it."}>
        {open ? "Stop projector" : "Send to projector"}
      </button>
    </>
  );
}
