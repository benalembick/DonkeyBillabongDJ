/**
 * Spreadsheet tab: download every track and its metadata as a CSV, fill in the gaps in any spreadsheet tool, then upload the file
 * to preview and apply the differences. Nothing is applied until the user confirms the preview; audio files are never modified.
 */
import { useMemo, useRef, useState } from "react";
import { applyImport, buildCsv, CSV_COLUMNS, currentValues, missingColumns, planImport, type ImportPlan } from "../../library/csv/trackCsv";
import { useApp, useLibraryState } from "../context";
import { useTrackIntelligenceState } from "../TrackIntelligence";

const SHOWN_ROWS = 60;

export function AssistantSpreadsheet() {
  const app = useApp(), { tracks } = useLibraryState(), intel = app.trackIntelligence, state = useTrackIntelligenceState();
  const [onlyMissing, setOnlyMissing] = useState(true), [msg, setMsg] = useState(""), [plan, setPlan] = useState<ImportPlan | null>(null), [fileName, setFileName] = useState("");
  const [busy, setBusy] = useState(false), [progress, setProgress] = useState<[number, number] | null>(null), [done, setDone] = useState("");
  const input = useRef<HTMLInputElement>(null);

  const counts = useMemo(() => {
    const tags = new Map(state.tags.map((t) => [t.id, t]));
    let missing = 0;
    for (const t of tracks) if (missingColumns(currentValues(t, intel.get(t.ref), tags)).length) missing++;
    return { missing, total: tracks.length };
  }, [tracks, state]); // eslint-disable-line react-hooks/exhaustive-deps

  const download = () => {
    const out = buildCsv(tracks, intel, { onlyMissing });
    const url = URL.createObjectURL(new Blob([out.text], { type: "text/csv;charset=utf-8" })), a = document.createElement("a");
    a.href = url; a.download = `track-metadata-${new Date().toISOString().slice(0, 10)}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    setMsg(`Downloaded ${out.rows.toLocaleString()} of ${out.total.toLocaleString()} tracks. Look in your Downloads folder.`);
  };

  const choose = async (file: File | undefined) => {
    setDone(""); setPlan(null); if (!file) return;
    setFileName(file.name);
    try { setPlan(planImport(await file.text(), tracks, intel)); } catch (e) { setPlan({ rows: [], unchanged: 0, unmatched: [], rejected: [], ignoredColumns: [], missingColumns: [], newTags: [], changedCells: 0, fatal: `The file could not be read: ${String(e)}` }); }
    if (input.current) input.current.value = "";
  };

  const apply = async () => {
    if (!plan || busy || !plan.rows.length) return;
    setBusy(true); setProgress([0, plan.rows.length]);
    try {
      const r = await applyImport(plan, { intel, onProgress: (d, t) => setProgress([d, t]), yieldFn: () => new Promise((res) => setTimeout(res, 0)) });
      setDone(`Updated ${r.updated.toLocaleString()} tracks${r.tagsCreated ? ` and created ${r.tagsCreated} new tag${r.tagsCreated === 1 ? "" : "s"}` : ""}. Library health and Smart Crates are already refreshed.`);
      setPlan(null);
    } catch (e) { setDone(`Nothing more was applied: ${String(e)}`); } finally { setBusy(false); setProgress(null); }
  };

  return (
    <div className="ai-sheet">
      <section className="ai-card">
        <h3>1 · Download your tracks as a spreadsheet</h3>
        <p className="hint">One row per track, with the details the app already knows and an empty cell wherever something is still needed. Open it in Excel, Numbers, Google Sheets or any CSV tool, fill in the gaps, then upload it again below.</p>
        <div className="ai-btnrow">
          <label className="ai-check"><input type="radio" name="sheet-scope" checked={onlyMissing} onChange={() => setOnlyMissing(true)} /> Only tracks with something missing ({counts.missing.toLocaleString()})</label>
          <label className="ai-check"><input type="radio" name="sheet-scope" checked={!onlyMissing} onChange={() => setOnlyMissing(false)} /> All tracks ({counts.total.toLocaleString()})</label>
        </div>
        <div className="ai-btnrow"><button className="primary lib-tool" disabled={!tracks.length || (onlyMissing && !counts.missing)} onClick={download}>Download CSV</button>{msg && <span className="hint" role="status">{msg}</span>}</div>
        <details open className="ai-guide"><summary>What each column means</summary>
          <p className="hint">Grey columns are for your information and are ignored when you upload. <b>Needed</b> columns are the ones the AI Library Assistant counts as missing. Leave <b>ref</b> exactly as it is — it is how each row finds its track.</p>
          <table className="ai-fieldtable"><thead><tr><th>Column</th><th>Editable</th><th>What it is</th><th>Example</th></tr></thead><tbody>
            {CSV_COLUMNS.map((c) => <tr key={c.id} className={c.editable ? "" : "ro"}>
              <td><code>{c.label}</code></td>
              <td>{c.editable ? (c.needed ? <b>Needed</b> : "Optional") : "No (reference)"}</td>
              <td>{c.explain}{c.allowed && <> Allowed: <i>{c.allowed.join(", ")}</i>.</>}</td>
              <td><code>{c.example}</code></td></tr>)}
          </tbody></table>
          <ul className="hint">
            <li>Blank cells are always left as they are — uploading never erases anything. To change a value, type the new one over it.</li>
            <li>For the tag columns (mood, set suitability, audience, occasion, subgenre, characteristic), the cell lists <i>all</i> the tags the track should have in that column, separated by semicolons. Tags that do not exist yet are created for you.</li>
            <li>Keep the file as CSV (UTF-8). Accented characters survive; if Excel asks, choose “CSV UTF-8”.</li>
          </ul>
        </details>
      </section>

      <section className="ai-card">
        <h3>2 · Upload your completed spreadsheet</h3>
        <p className="hint">You will see exactly what would change and can cancel before anything is saved. Your audio files and their embedded tags are never modified — values are stored in the app's library, marked as entered by you.</p>
        <div className="ai-btnrow"><input ref={input} type="file" accept=".csv,text/csv" onChange={(e) => void choose(e.target.files?.[0])} aria-label="Choose a completed CSV file" />{fileName && plan && <span className="hint">{fileName}</span>}</div>
        {done && <p className="hint ai-ok" role="status">{done}</p>}
        {plan?.fatal && <p className="hint warn" role="alert">{plan.fatal}</p>}
        {plan && !plan.fatal && <Preview plan={plan} busy={busy} progress={progress} onApply={() => void apply()} onCancel={() => setPlan(null)} />}
      </section>
    </div>
  );
}

function Preview({ plan, busy, progress, onApply, onCancel }: { plan: ImportPlan; busy: boolean; progress: [number, number] | null; onApply: () => void; onCancel: () => void }) {
  const nothing = plan.rows.length === 0;
  return (
    <div className="ai-preview">
      <div className="ai-stats">
        <span><b>{plan.rows.length.toLocaleString()}</b> tracks will change</span><span><b>{plan.changedCells.toLocaleString()}</b> values</span>
        <span><b>{plan.unchanged.toLocaleString()}</b> unchanged</span>
        <span className={plan.rejected.length ? "warn" : ""}><b>{plan.rejected.length.toLocaleString()}</b> values rejected</span>
        <span className={plan.unmatched.length ? "warn" : ""}><b>{plan.unmatched.length.toLocaleString()}</b> rows not matched</span>
        <span><b>{plan.newTags.length.toLocaleString()}</b> new tags</span>
      </div>
      {plan.missingColumns.length > 0 && <p className="hint">This file has no {plan.missingColumns.join(", ")} column{plan.missingColumns.length === 1 ? "" : "s"}, so those are left alone.</p>}
      {plan.ignoredColumns.length > 0 && <p className="hint">Ignored columns (not used by the app): {plan.ignoredColumns.join(", ")}.</p>}
      {plan.newTags.length > 0 && <p className="hint">New tags that will be created: {plan.newTags.slice(0, 30).map((t) => t.name).join(", ")}{plan.newTags.length > 30 ? `, and ${plan.newTags.length - 30} more` : ""}.</p>}
      {nothing && <p className="hint">No differences found — every value in the file already matches the library.</p>}
      {!nothing && <div className="ai-changes"><table className="ai-fieldtable"><thead><tr><th>Track</th><th>Column</th><th>Now</th><th>New</th></tr></thead><tbody>
        {plan.rows.slice(0, SHOWN_ROWS).flatMap((r) => r.changes.map((c, i) => <tr key={r.ref + c.column}><td>{i === 0 ? r.label : ""}</td><td>{c.column}</td><td>{c.from || <i>empty</i>}</td><td><b>{c.to}</b>{c.note && <span className="hint"> ({c.note})</span>}</td></tr>))}
      </tbody></table>{plan.rows.length > SHOWN_ROWS && <p className="hint">Showing the first {SHOWN_ROWS} of {plan.rows.length.toLocaleString()} changed tracks. All of them will be applied.</p>}</div>}
      {plan.rejected.length > 0 && <details><summary className="warn">{plan.rejected.length} value{plan.rejected.length === 1 ? "" : "s"} rejected (everything else on those rows is still applied)</summary><ul className="hint">{plan.rejected.slice(0, 50).map((x, i) => <li key={i}>Line {x.line} · {x.label} · {x.column}: {x.message}</li>)}{plan.rejected.length > 50 && <li>…and {plan.rejected.length - 50} more.</li>}</ul></details>}
      {plan.unmatched.length > 0 && <details><summary className="warn">{plan.unmatched.length} row{plan.unmatched.length === 1 ? "" : "s"} skipped</summary><ul className="hint">{plan.unmatched.slice(0, 50).map((x, i) => <li key={i}>Line {x.line} · {x.label}: {x.message}</li>)}{plan.unmatched.length > 50 && <li>…and {plan.unmatched.length - 50} more.</li>}</ul></details>}
      <div className="ai-btnrow">
        <button className="primary lib-tool" disabled={nothing || busy} onClick={onApply}>{busy ? "Applying…" : `Apply ${plan.rows.length.toLocaleString()} track${plan.rows.length === 1 ? "" : "s"}`}</button>
        <button className="lib-tool" disabled={busy} onClick={onCancel}>Cancel</button>
        {progress && <span className="hint" role="status">{progress[0].toLocaleString()} / {progress[1].toLocaleString()}</span>}
      </div>
    </div>
  );
}
