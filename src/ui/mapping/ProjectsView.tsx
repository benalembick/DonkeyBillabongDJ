/** Projects: saved work as cards to open, rename, duplicate, export and delete, with the demonstrations below. */
import { useMemo, useState } from "react";
import { DEMOS } from "../../mapping/demos";
import type { MappingProject } from "../../mapping/model";
import type { MappingState, MappingStore } from "../../mapping/store";
import { ConfirmButton, NameField } from "./fields";
import { projectThumbs } from "./thumbs";

interface Props {
  st: MappingState; store: MappingStore; withMedia: boolean; onWithMedia: (on: boolean) => void;
  /** Called after something has been opened, to show it in the editor. */
  onOpened: () => void; onExport: (p: MappingProject) => void; onImport: (file: File) => void;
}

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function ProjectsView({ st, store, withMedia, onWithMedia, onOpened, onExport, onImport }: Props) {
  const [find, setFind] = useState("");
  // Re-read only when the saved list changes.
  const projects = useMemo(() => store.savedProjects(), [store, st.saved]);
  const previews = useMemo(() => projectThumbs(projects), [projects]);
  const demos = useMemo(() => { const built = DEMOS.map((d) => ({ ...d.build(), id: d.id })); return projectThumbs(built); }, []);
  const q = find.trim().toLowerCase();
  const shown = projects.filter((p) => p.name.toLowerCase().includes(q));
  const open = (id: string) => { store.open(id); onOpened(); };

  return (
    <div className="pm-projects">
      <section>
        <header>
          <h3>Saved projects <small>{count(projects.length, "project")}</small></h3>
          <input className="pm-find" type="search" placeholder="Search by name" aria-label="Search saved projects" value={find} onChange={(e) => setFind(e.target.value)} />
          <span className="pm-grow" />
          <label className="pm-file">Import<input type="file" accept=".json,application/json" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) { onImport(f); onOpened(); } }} /></label>
          <label title="Include the pictures and videos in exported files (up to 200 MB). The photo guide is never included."><input type="checkbox" checked={withMedia} onChange={(e) => onWithMedia(e.target.checked)} /> Export with media</label>
        </header>
        {st.dirty && <div className="pm-callout">“{st.project.name}” has changes that are not saved.<button type="button" onClick={() => store.save()}>Save now</button></div>}
        {!projects.length && <p className="pm-note">Nothing saved yet. Press Save above to keep the current project, or start from a demonstration below.</p>}
        {!!projects.length && !shown.length && <p className="pm-note">No project name contains “{find}”.</p>}
        <ul className="pm-cards">
          {shown.map((p) => {
            const current = p.id === st.project.id; const when = st.saved.find((s) => s.id === p.id)?.at;
            return (
              <li key={p.id} className={current ? "sel" : ""}>
                <button type="button" className="pm-card-art" title={`Open ${p.name}`} aria-label={`Open ${p.name}`} onClick={() => open(p.id)}>
                  {previews[p.id] ? <img src={previews[p.id]} alt="" /> : <span>No preview</span>}
                  {current && <b>Open now</b>}
                </button>
                <NameField value={p.name} onCommit={(name) => store.renameSaved(p.id, name)} />
                <small>{count(p.surfaces.length, "surface")} · {count(p.scenes.length, "scene")} · {p.output.width} × {p.output.height}{when ? ` · saved ${new Date(when).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}` : ""}</small>
                <div className="pm-row">
                  <button type="button" onClick={() => open(p.id)}>Open</button>
                  <button type="button" onClick={() => store.duplicateSaved(p.id)}>Duplicate</button>
                  <button type="button" onClick={() => onExport(p)}>Export</button>
                  <ConfirmButton label="Delete" confirm="Delete?" onConfirm={() => store.deleteSaved(p.id)} />
                </div>
              </li>
            );
          })}
        </ul>
      </section>
      <section>
        <header><h3>Demonstrations <small>opening one does not change your saved projects</small></h3></header>
        <ul className="pm-cards">
          {DEMOS.map((d) => (
            <li key={d.id}>
              <button type="button" className="pm-card-art" aria-label={`Open demonstration ${d.name}`} onClick={() => { store.openDemo(d.id); onOpened(); }}>
                {demos[d.id] ? <img src={demos[d.id]} alt="" /> : <span>No preview</span>}
              </button>
              <strong>{d.name}</strong>
              <small>{d.hint}</small>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
