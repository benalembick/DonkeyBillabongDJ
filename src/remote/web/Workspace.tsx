/** Multi-panel performance workspace for tablets and desktop browsers (Phase R2.2). Panels are collapsible and remembered. */
import type { ReactNode } from "react";
import { AutoDj } from "./AutoDj";
import { Decks } from "./Decks";
import { Library } from "./Library";
import { Mixer } from "./Mixer";
import type { Prefs } from "./prefs";
import { usePrefs } from "./ui";

type PanelId = keyof Prefs["panels"];

function Panel({ id, title, children }: { id: PanelId; title: string; children: ReactNode }) {
  const [prefs, setPrefs] = usePrefs();
  const open = prefs.panels[id];
  return (
    <section className={`wspanel ${open ? "open" : ""}`} aria-label={title}>
      <h4><button className="ghost wsp-head" aria-expanded={open} aria-controls={`wsp-${id}`} onClick={() => setPrefs({ panels: { ...prefs.panels, [id]: !open } })}><span aria-hidden>{open ? "▾" : "▸"}</span> {title}</button></h4>
      {open && <div className="wsp-body" id={`wsp-${id}`}>{children}</div>}
    </section>
  );
}

/** Library, Mixer and Auto DJ as collapsible panels. Bodies are mounted only while open, so a closed panel costs nothing. */
export function WorkspacePanels() {
  return (
    <>
      <Panel id="library" title="Library"><Library onGoDecks={() => undefined} /></Panel>
      <Panel id="mixer" title="Mixer"><Mixer compact /></Panel>
      <Panel id="autodj" title="Auto DJ"><AutoDj /></Panel>
    </>
  );
}

export function Workspace() {
  const [prefs] = usePrefs();
  // The Performance layout wants the whole width (platters, two waveforms, pads); Library, Mixer and Auto DJ stay one tap away in the rail.
  if (prefs.layout === "performance") return <div className="workspace perf-full"><div className="ws-main"><Decks /></div></div>;
  return (
    <div className="workspace">
      <div className="ws-main"><Decks /></div>
      <aside className="ws-side" aria-label="Library, mixer and Auto DJ"><WorkspacePanels /></aside>
    </div>
  );
}
