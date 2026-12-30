import { useState } from "react";
import { ContextBar } from "./pk/ContextBar";
import { KeyboardDock } from "./pk/KeyboardDock";
import { KeysMixer } from "./pk/KeysMixer";
import { DND_TYPE, ResourceBrowser, usePickResource } from "./pk/ResourceBrowser";
import { PK_TABS, usePkLayout } from "./pk/layout";
import { Resizer, startDrag, watchSize } from "./pk/widgets";
import { PopoutHost } from "./pk/popout";
import { Workspace } from "./pk/Workspaces";
import "./pk/pk.css";

/**
 * Performance Keys workspace shell (WP16): a persistent musical-context bar, ten workspace tabs, a context-sensitive resource browser,
 * the Keys mixer and an always-available keyboard around a central area that changes with the tab. The engines live in the app, not in these
 * components, so switching tabs never interrupts sound, patterns or recording.
 */
export function PerformanceKeysWorkspace() {
  const [lay, store] = usePkLayout();
  const pick = usePickResource();
  const [over, setOver] = useState(false);
  const onDrop = (e: React.DragEvent) => {
    setOver(false);
    const t = e.dataTransfer.getData(DND_TYPE); if (!t) return;
    const i = t.indexOf(":"); pick(t.slice(0, i) as "instrument", t.slice(i + 1));
    e.preventDefault();
  };
  const tone = PK_TABS.find((t) => t.id === lay.tab)?.tone ?? "blue";
  return (
    <div className="pkx" style={{ ["--pk-scale" as string]: lay.scale }} data-tab={lay.tab}>
      <ContextBar />
      <PopoutHost startDrag={startDrag} watchSize={watchSize} />
      <div role="tablist" aria-label="Performance Keys workspaces" className="pkx-tabs">
        {PK_TABS.map((t) => <button key={t.id} role="tab" id={`pkx-tab-${t.id}`} aria-selected={lay.tab === t.id} aria-controls="pkx-center" className={`tone-${t.tone} ${lay.tab === t.id ? "on" : ""}`} onClick={() => store.patch({ tab: t.id })}
          onKeyDown={(e) => { const i = PK_TABS.findIndex((x) => x.id === t.id); const n = e.key === "ArrowRight" ? PK_TABS[(i + 1) % PK_TABS.length] : e.key === "ArrowLeft" ? PK_TABS[(i + PK_TABS.length - 1) % PK_TABS.length] : null; if (n) { store.patch({ tab: n.id }); document.getElementById(`pkx-tab-${n.id}`)?.focus(); e.preventDefault(); } }}>{t.label}</button>)}
        <span className="pkx-grow" />
        <button className="pkx-toggle" aria-pressed={lay.browserOpen} onClick={() => store.patch({ browserOpen: !lay.browserOpen })} title="Show or hide the resource browser">Browser</button>
        <button className="pkx-toggle" aria-pressed={lay.mixerOpen} onClick={() => store.patch({ mixerOpen: !lay.mixerOpen })} title="Show or hide the Keys mixer">Mixer</button>
        <button className="pkx-toggle" aria-pressed={lay.keysOpen} onClick={() => store.patch({ keysOpen: !lay.keysOpen })} title="Show or hide the keyboard">Keyboard</button>
      </div>
      <div className="pkx-body">
        {lay.browserOpen && <><aside className="pkx-side left" style={{ width: lay.browserW }}><ResourceBrowser tab={lay.tab} /></aside>
          <Resizer axis="x" label="Resize resource browser" onDelta={(d) => store.patch({ browserW: lay.browserW + d })} /></>}
        <main id="pkx-center" role="tabpanel" aria-labelledby={`pkx-tab-${lay.tab}`} className={`pkx-center tone-${tone} ${over ? "drop" : ""}`}
          onDragOver={(e) => { if (e.dataTransfer.types.includes(DND_TYPE)) { e.preventDefault(); setOver(true); } }} onDragLeave={() => setOver(false)} onDrop={onDrop}>
          <Workspace tab={lay.tab} />
        </main>
        {lay.mixerOpen && <><Resizer axis="x" label="Resize Keys mixer" onDelta={(d) => store.patch({ mixerW: lay.mixerW - d })} />
          <aside className="pkx-side right" style={{ width: lay.mixerW }}><KeysMixer /></aside></>}
      </div>
      {lay.keysOpen && <><Resizer axis="y" label="Resize keyboard" onDelta={(d) => store.patch({ keysH: lay.keysH - d })} /><KeyboardDock /></>}
    </div>
  );
}
