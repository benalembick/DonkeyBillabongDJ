/** Lighting → Laser Studio: section list, output status and patched lasers on the left; the chosen section beside it. */
import { Suspense, lazy, useCallback, useState } from "react";
import { useApp } from "../context";
import { openHelp } from "../help/helpNav";
import { LaserPatterns, useLaserChange } from "./LaserPatterns";
import { LaserHardware } from "./LaserHardware";
import { LaserOutputBar, LaserTestPanel } from "./LaserTest";
import { LaserPerform } from "./LaserPerform";

// The two heavy workspaces load only when their section is opened (closed-tab cost stays zero).
const LaserEffects = lazy(() => import("./LaserEffects").then((m) => ({ default: m.LaserEffects })));
const LaserDesigner = lazy(() => import("./LaserDesigner").then((m) => ({ default: m.LaserDesigner })));
const ShowLibraryPanel = lazy(() => import("./LaserDesigner").then((m) => ({ default: m.ShowLibraryPanel })));

type Section = "overview" | "patterns" | "effects" | "designer" | "perform" | "library" | "hardware";
const SECTIONS: [Section, string, string][] = [
  ["overview", "Overview", "Test the real lasers"],
  ["patterns", "Patterns", "Browse, name and preview"],
  ["effects", "Effects", "Build movement and colour"],
  ["designer", "Designer", "Arrange shows on a timeline"],
  ["perform", "Perform", "Play shows live"],
  ["library", "Library", "Shows, previews, import / export"],
  ["hardware", "Hardware & records", "Connections and verification"],
];

export function LaserStudioTab() {
  const { laserStudio: studio } = useApp();
  const [section, setSection] = useState<Section>("overview");
  const [openShow, setOpenShow] = useState<string | null>(null);
  const opened = useCallback(() => setOpenShow(null), []);
  useLaserChange(studio);
  const lasers = studio.hardware().fixtures;
  return (
    <div className="ls lux-ls">
      <aside className="lux-ls-side">
        <nav className="lx-panel" aria-label="Laser Studio sections">
          <h4>LASER STUDIO</h4>
          {SECTIONS.map(([id, label, what]) => (
            <button key={id} className={section === id ? "active" : ""} aria-current={section === id ? "page" : undefined} onClick={() => setSection(id)}>
              <b>{label}</b>
              <small>{what}</small>
            </button>
          ))}
        </nav>
        <section className="lx-panel">
          <h4>OUTPUT</h4>
          <LaserOutputBar />
        </section>
        <section className="lx-panel">
          <h4>PATCHED LASERS</h4>
          {lasers.length === 0 ? (
            <p className="hint">None yet. Add one under Fixtures &amp; Patch.</p>
          ) : (
            lasers.map((f) => (
              <p key={f.fixtureId} className="lux-ls-fixture">
                <b>{f.name}</b>
                <small>
                  U{f.universe} · CH {f.address}–{f.address + f.channelCount - 1}
                </small>
                <small>{f.profileName}</small>
              </p>
            ))
          )}
          <button onClick={() => window.dispatchEvent(new CustomEvent("dbdj:lighting-tab", { detail: "fixtures" }))}>Fixtures &amp; Patch…</button>
        </section>
        <button onClick={() => openHelp("laser-getting-started")}>? Getting started</button>
      </aside>
      <div className="lux-ls-main">
        {section === "overview" && <Overview go={setSection} />}
        {section === "patterns" && <LaserPatterns studio={studio} />}
        {section === "effects" && <Suspense fallback={<p className="hint">Loading the Effect Builder…</p>}><LaserEffects /></Suspense>}
        {section === "designer" && <Suspense fallback={<p className="hint">Loading the Show Designer…</p>}><LaserDesigner openId={openShow} onOpened={opened} /></Suspense>}
        {section === "perform" && <LaserPerform openShow={(id) => { setOpenShow(id); setSection("designer"); }} />}
        {section === "library" && <Library openShow={(id) => { setOpenShow(id); setSection("designer"); }} />}
        {section === "hardware" && <LaserHardware studio={studio} />}
      </div>
    </div>
  );
}

function Overview({ go }: { go: (s: Section) => void }) {
  const { laserStudio: studio } = useApp();
  const p = studio.selectedProfile();
  return (
    <div className="ls-overview">
      <LaserTestPanel />
      <div className="ls-cards">
        <div className="ls-tile"><b>Fixture profile</b><span>{p.model} — {p.mode.name} ({p.status})</span></div>
        <button className="ls-tile" onClick={() => go("patterns")}><b>Patterns</b><span>25 documented slots (unnamed) + 14 virtual →</span></button>
        <button className="ls-tile" onClick={() => go("library")}><b>Library</b><span>Saved shows and previews →</span></button>
        <button className="ls-tile" onClick={() => go("hardware")}><b>Hardware &amp; records</b><span>Connections, diagnostics, verification →</span></button>
      </div>
    </div>
  );
}

function Library({ openShow }: { openShow: (id: string) => void }) {
  const { laserStudio: studio } = useApp();
  useLaserChange(studio);
  const previews = studio.previews();
  const [text, setText] = useState("");
  const [msg, setMsg] = useState("");
  return (
    <div className="ls-library">
      <Suspense fallback={null}><ShowLibraryPanel onOpen={openShow} /></Suspense>
      <h3>Saved virtual previews</h3>
      {previews.length === 0 ? <p className="hint">None yet. Save one from Patterns.</p> : (
        <ul>{previews.map((pv) => { const st = studio.previewStatus(pv); return (
          <li key={pv.id}><b>{pv.name}</b> — {pv.patternId} <small>({pv.accuracy})</small>{!st.ok && <span className="ls-warn"> ⚠ {st.problems.join("; ")}</span>} <button onClick={() => void studio.deletePreview(pv.id)}>Delete</button></li>
        ); })}</ul>
      )}
      <h3>Profiles</h3>
      <ul>{studio.profiles().map((p) => <li key={p.id}>{p.model} — {p.mode.name} · {p.status} · rev {p.baseRevision}.{p.stateRevision}</li>)}</ul>
      <h3>Export / import</h3>
      <p className="ls-note">The bundle holds pattern names and notes, profile status changes, saved previews and verification records (file names only). Imported capabilities are downgraded to provisional and imported verification never counts until you re-confirm it.</p>
      <div className="ls-row">
        <button onClick={() => setText(studio.exportBundle())}>Export bundle</button>
        <button disabled={!text.trim()} onClick={() => { const r = studio.importBundle(text); setMsg(r.ok ? `Imported: ${r.profiles} profile(s), ${r.catalogues} catalogue(s), ${r.previews} preview(s); ${r.downgraded} downgraded.` : `Import failed: ${r.error}`); }}>Import pasted bundle</button>
      </div>
      <textarea rows={6} value={text} onChange={(e) => setText(e.target.value)} aria-label="Bundle JSON" />
      {msg && <p role="status">{msg}</p>}
    </div>
  );
}
