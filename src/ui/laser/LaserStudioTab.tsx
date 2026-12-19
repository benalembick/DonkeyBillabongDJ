/** Lighting → Laser Studio (LS1B): Overview, Patterns, Effects*, Designer*, Perform*, Library. (*future workspaces.) */
import { useState } from "react";
import { useApp } from "../context";
import { openHelp } from "../help/helpNav";
import { LaserPatterns, useLaserChange } from "./LaserPatterns";
import { LaserHardware } from "./LaserHardware";

type Section = "overview" | "patterns" | "effects" | "designer" | "perform" | "library";
const SECTIONS: [Section, string, boolean][] = [
  ["overview", "Overview", true],
  ["patterns", "Patterns", true],
  ["effects", "Effects", false],
  ["designer", "Designer", false],
  ["perform", "Perform", false],
  ["library", "Library", true],
];

const FUTURE: Record<string, { phase: string; text: string }> = {
  effects: { phase: "LS2", text: "Build reusable laser effects from verified fixture capabilities (rotation, flips, size, colour sequences)." },
  designer: { phase: "LS3", text: "Arrange laser cues on a timeline alongside lighting and the music." },
  perform: { phase: "LS6", text: "Trigger laser looks live from the Launchpad and DJ controls." },
};

export function LaserStudioTab() {
  const { laserStudio: studio } = useApp();
  const [section, setSection] = useState<Section>("overview");
  useLaserChange(studio);
  return (
    <div className="ls">
      <header className="ls-head">
        <div>
          <h2>Laser Studio</h2>
          <p>Plan, name and preview laser patterns safely. <b>Virtual only in this release</b> — no laser light is emitted by this software.</p>
        </div>
        <button onClick={() => openHelp("laser-getting-started")}>Getting Started with Laser Studio</button>
      </header>
      <nav className="ls-nav" aria-label="Laser Studio sections">
        {SECTIONS.map(([id, label, ready]) => (
          <button key={id} className={section === id ? "active" : ""} aria-current={section === id ? "page" : undefined} onClick={() => setSection(id)}>
            {label}{!ready && <small> · soon</small>}
          </button>
        ))}
      </nav>
      {section === "overview" && <Overview go={setSection} />}
      {section === "patterns" && <LaserPatterns studio={studio} />}
      {(section === "effects" || section === "designer" || section === "perform") && (
        <div className="ls-future" role="status">
          <h3>{SECTIONS.find((s) => s[0] === section)![1]} — future workspace ({FUTURE[section].phase})</h3>
          <p>{FUTURE[section].text}</p>
          <p className="ls-note">Not available yet. Nothing here can be used and nothing is hidden behind it.</p>
        </div>
      )}
      {section === "library" && <Library />}
    </div>
  );
}

function Overview({ go }: { go: (s: Section) => void }) {
  const { laserStudio: studio } = useApp();
  const hw = studio.hardware();
  const p = studio.selectedProfile();
  return (
    <div className="ls-overview">
      <div className="ls-cards">
        <div className="ls-tile"><b>Mode</b><span>Virtual preview only</span></div>
        <div className="ls-tile"><b>Fixture profile</b><span>{p.model} — {p.mode.name} ({p.status})</span></div>
        <div className="ls-tile"><b>Patterns</b><span>25 documented slots (unnamed) + 14 virtual</span></div>
        <div className="ls-tile"><b>Laser fixtures patched</b><span>{hw.fixtures.length}</span></div>
      </div>
      <div className="ls-row"><button onClick={() => go("patterns")}>Open Patterns</button><button onClick={() => go("library")}>Open Library</button></div>
      <LaserHardware studio={studio} />
    </div>
  );
}

function Library() {
  const { laserStudio: studio } = useApp();
  useLaserChange(studio);
  const previews = studio.previews();
  const [text, setText] = useState("");
  const [msg, setMsg] = useState("");
  return (
    <div className="ls-library">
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
