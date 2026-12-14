import { useCallback, useEffect, useMemo, useState } from "react";
import { referencedTags } from "../library/query/smart";
import type { TrackInfo } from "../core/engine/types";
import { GENRES, TAG_CATEGORIES, TRACK_VERSIONS, type IntelligencePatch, type TagCategory, type TrackIntelligence } from "../library/TrackIntelligenceStore";
import { useApp } from "./context";
import { useFrameStore } from "./hooks";
import { usePrompt } from "./library/PromptDialog";
import { openAssistant } from "./library/assistantHooks";

export function useTrackIntelligenceState() {
  const { trackIntelligence } = useApp();
  return useFrameStore(useCallback((cb) => trackIntelligence.on("change", cb), [trackIntelligence]), () => trackIntelligence.getState());
}

const scoreColour = (score: number) => score <= 3 ? "#52a7ff" : score <= 6 ? "#42c98b" : score <= 8 ? "#ffb347" : "#ff5570";
export function EnergyIndicator({ value, estimated, confidence, compact = false }: { value: number | null | undefined; estimated?: boolean; confidence?: number; compact?: boolean }) {
  if (value == null) return <span className="energy-indicator unknown" aria-label="Energy unknown">—</span>;
  const label = `${estimated ? "Estimated" : "User"} energy ${value} out of 10${confidence == null ? "" : `, ${Math.round(confidence * 100)} percent confidence`}`;
  return <span className={`energy-indicator${estimated ? " estimated" : " manual"}${compact ? " compact" : ""}`} title={label} aria-label={label}>
    <i style={{ background: scoreColour(value) }} /> <b>{value}</b>{!compact && <small>{estimated ? " est." : ""}</small>}
  </span>;
}

function ScoreSelect({ label, value, onChange }: { label: string; value: number | null; onChange: (v: number | null) => void }) {
  return <label>{label}<select value={value ?? ""} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}><option value="">Unknown</option>{Array.from({ length: 10 }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}</select></label>;
}

function TagPicker({ value, onChange }: { value: string[]; onChange: (ids: string[]) => void }) {
  const app = useApp(), state = useTrackIntelligenceState();
  const [query, setQuery] = useState("");
  const selected = new Set(value);
  const toggle = (id: string) => onChange(selected.has(id) ? value.filter((x) => x !== id) : [...value, id]);
  const q = query.trim().toLocaleLowerCase();
  const [ask, askDialog] = usePrompt();
  return <div className="intelligence-tags">{askDialog}
    <div className="tag-search"><input aria-label="Search intelligence tags" placeholder="Search tags…" value={query} onChange={(e) => setQuery(e.target.value)} /><button type="button" onClick={async () => { const name = await ask("New custom tag"); if (name) { const tag = await app.trackIntelligence.createTag("custom", name); onChange([...new Set([...value, tag.id])]); } }}>+ Custom tag</button></div>
    {TAG_CATEGORIES.map((category) => {
      const tags = state.tags.filter((t) => t.category === category.id && (!q || t.name.toLocaleLowerCase().includes(q)));
      if (q && !tags.length) return null;
      return <fieldset key={category.id}><legend>{category.label}</legend><div className="tag-chip-list">
        {tags.map((tag) => <button type="button" key={tag.id} className={`tag-chip${selected.has(tag.id) ? " selected" : ""}`} aria-pressed={selected.has(tag.id)} onClick={() => toggle(tag.id)}>{tag.name}</button>)}
        {!q && !tags.length && category.starter.length > 0 && <button type="button" className="tag-seed" onClick={async () => { for (const name of category.starter) await app.trackIntelligence.createTag(category.id, name); }}>Add starter tags</button>}
      </div></fieldset>;
    })}
  </div>;
}

export function TrackIntelligenceEditor({ track }: { track: TrackInfo }) {
  const app = useApp();
  const state = useTrackIntelligenceState();
  const stored = state.records[track.ref];
  const record = useMemo(() => stored ?? app.trackIntelligence.get(track.ref), [stored, app.trackIntelligence, track.ref]);
  const [draft, setDraft] = useState<TrackIntelligence>(record);
  const [saving, setSaving] = useState(false);
  useEffect(() => setDraft(record), [record, state.revision, track.ref]);
  const set = <K extends keyof TrackIntelligence>(key: K, value: TrackIntelligence[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const estimated = track.energy ?? null;
  const save = async () => {
    setSaving(true);
    await app.trackIntelligence.update(track.ref, {
      genre:draft.genre, year:draft.year, energy:draft.energy, danceability:draft.danceability, familiarity:draft.familiarity, singalong:draft.singalong,
      contentStatus:draft.contentStatus, familySuitability:draft.familySuitability, trackVersion:draft.trackVersion, color:draft.color, notes:draft.notes,
      reviewNotes:draft.reviewNotes, reviewStatus:draft.reviewStatus, lastReviewed:draft.reviewStatus === "reviewed" ? Date.now() : draft.lastReviewed,
      replaceTagIds:draft.tagIds, verified:draft.reviewStatus === "reviewed",
    });
    setSaving(false);
  };
  return <details className="track-intelligence" open><summary><b>Track intelligence</b><span>descriptive metadata stored in Donkey Billabong DJ</span></summary>
    <div className="intelligence-estimate"><span>Analysis estimate</span><EnergyIndicator value={estimated} estimated confidence={track.analysisConfidence} /><small>Analysis is evidence only. Your rating below wins in library views and is never overwritten by reanalysis.</small></div>
    <div className="intelligence-grid">
      <ScoreSelect label="Energy" value={draft.energy} onChange={(v) => set("energy", v)} />
      <ScoreSelect label="Danceability" value={draft.danceability} onChange={(v) => set("danceability", v)} />
      <ScoreSelect label="Familiarity" value={draft.familiarity} onChange={(v) => set("familiarity", v)} />
      <ScoreSelect label="Sing-along" value={draft.singalong} onChange={(v) => set("singalong", v)} />
      <label>Genre<select value={draft.genre ?? ""} onChange={(e) => set("genre", e.target.value || null)}><option value="">Unknown</option>{GENRES.map((x) => <option key={x}>{x}</option>)}</select></label>
      <label>Release year<input type="number" min="1000" max="9999" value={draft.year ?? ""} onChange={(e) => set("year", e.target.value ? Number(e.target.value) : null)} /></label>
      <label>Version<select value={draft.trackVersion ?? ""} onChange={(e) => set("trackVersion", e.target.value || null)}><option value="">Unknown</option>{TRACK_VERSIONS.map((x) => <option key={x}>{x}</option>)}</select></label>
      <label>Content<select value={draft.contentStatus} onChange={(e) => set("contentStatus", e.target.value as TrackIntelligence["contentStatus"])}><option value="unverified">Unverified</option><option value="clean">Clean</option><option value="explicit">Explicit</option></select></label>
      <label>Family suitability<select value={draft.familySuitability} onChange={(e) => set("familySuitability", e.target.value as TrackIntelligence["familySuitability"])}><option value="unreviewed">Unreviewed</option><option value="approved">Approved</option><option value="unsuitable">Unsuitable</option></select></label>
      <label>Review status<select value={draft.reviewStatus} onChange={(e) => set("reviewStatus", e.target.value as TrackIntelligence["reviewStatus"])}><option value="unreviewed">Unreviewed</option><option value="needs-review">Needs review</option><option value="reviewed">Reviewed</option></select></label>
      <label>Colour<input type="color" value={draft.color ?? "#527dff"} onChange={(e) => set("color", e.target.value)} /></label>
    </div>
    <TagPicker value={draft.tagIds} onChange={(ids) => set("tagIds", ids)} />
    <div className="intelligence-notes"><label>Notes<textarea value={draft.notes} onChange={(e) => set("notes", e.target.value)} /></label><label>Review notes<textarea value={draft.reviewNotes} onChange={(e) => set("reviewNotes", e.target.value)} /></label></div>
    <div className="intelligence-actions"><button className="primary" disabled={saving} onClick={() => void save()}>{saving ? "Saving…" : "Save intelligence"}</button><button onClick={() => setDraft(record)}>Reset changes</button><button title="Suggest missing metadata from file tags and audio analysis. Nothing changes until you review it." onClick={() => openAssistant({ tab: "analyse", refs: [track.ref], label: track.title })}>Suggest metadata…</button>{record.lastReviewed && <span className="hint">Last reviewed {new Date(record.lastReviewed).toLocaleDateString()}</span>}</div>
  </details>;
}

export function QuickIntelligenceActions({ refs }: { refs: string[] }) {
  const app = useApp();
  return <div className="quick-intelligence" onClick={(e) => e.stopPropagation()}>
    <label>Energy <select aria-label="Set energy for selection" value="" onChange={(e) => { if (e.target.value) void app.trackIntelligence.bulkUpdate(refs, { energy:Number(e.target.value) }); }}><option value="">Set…</option>{Array.from({ length:10 }, (_,i)=><option key={i+1}>{i+1}</option>)}</select></label>
    <button onClick={() => void app.trackIntelligence.bulkUpdate(refs, { reviewStatus:"reviewed", lastReviewed:Date.now(), verified:true })}>Mark reviewed</button>
    <button onClick={() => void app.trackIntelligence.bulkUpdate(refs, { contentStatus:"clean", verified:true })}>Mark clean</button>
  </div>;
}

export function BulkIntelligenceEditor({ refs, onClose }: { refs: string[]; onClose: () => void }) {
  const app = useApp(), state = useTrackIntelligenceState();
  const [energy, setEnergy] = useState(""), [danceability,setDanceability]=useState(""),[familiarity,setFamiliarity]=useState(""),[singalong,setSingalong]=useState(""),[year,setYear]=useState(""),[version,setVersion]=useState(""),[content,setContent]=useState(""),[family,setFamily]=useState(""), [genre, setGenre] = useState(""), [review, setReview] = useState(""), [tagId, setTagId] = useState(""), [tagMode, setTagMode] = useState<"add"|"remove"|"replace">("add");
  const scoreFields:[string,string,(value:string)=>void][]=[["Danceability",danceability,setDanceability],["Familiarity",familiarity,setFamiliarity],["Sing-along",singalong,setSingalong]];
  const apply = async () => {
    if (tagMode === "replace" && tagId && !window.confirm(`Replace every tag on ${refs.length} tracks with the selected tag?`)) return;
    const patch:IntelligencePatch = {};
    if (energy) patch.energy=Number(energy);if(danceability)patch.danceability=Number(danceability);if(familiarity)patch.familiarity=Number(familiarity);if(singalong)patch.singalong=Number(singalong);if(year)patch.year=Number(year);if(version)patch.trackVersion=version;if(content)patch.contentStatus=content as TrackIntelligence["contentStatus"];if(family)patch.familySuitability=family as TrackIntelligence["familySuitability"]; if (genre) patch.genre=genre; if (review) { patch.reviewStatus=review as TrackIntelligence["reviewStatus"]; if(review==="reviewed")patch.lastReviewed=Date.now(); }
    if(tagId) { if(tagMode==="add")patch.addTagIds=[tagId]; else if(tagMode==="remove")patch.removeTagIds=[tagId]; else patch.replaceTagIds=[tagId]; }
    await app.trackIntelligence.bulkUpdate(refs,patch); onClose();
  };
  return <div className="modal-backdrop"><section className="modal bulk-intelligence" role="dialog" aria-modal="true" aria-label="Bulk edit track intelligence"><h3>Edit intelligence for {refs.length} tracks</h3><p className="hint">Blank fields stay unchanged.</p>
    <div className="intelligence-grid"><label>Energy<select value={energy} onChange={e=>setEnergy(e.target.value)}><option value="">Unchanged</option>{Array.from({length:10},(_,i)=><option key={i+1}>{i+1}</option>)}</select></label>{scoreFields.map(([label,value,setValue])=><label key={label}>{label}<select value={value} onChange={e=>setValue(e.target.value)}><option value="">Unchanged</option>{Array.from({length:10},(_,i)=><option key={i+1}>{i+1}</option>)}</select></label>)}<label>Genre<select value={genre} onChange={e=>setGenre(e.target.value)}><option value="">Unchanged</option>{GENRES.map(x=><option key={x}>{x}</option>)}</select></label><label>Year<input type="number" value={year} placeholder="Unchanged" onChange={e=>setYear(e.target.value)}/></label><label>Version<select value={version} onChange={e=>setVersion(e.target.value)}><option value="">Unchanged</option>{TRACK_VERSIONS.map(x=><option key={x}>{x}</option>)}</select></label><label>Content<select value={content} onChange={e=>setContent(e.target.value)}><option value="">Unchanged</option><option value="unverified">Unverified</option><option value="clean">Clean</option><option value="explicit">Explicit</option></select></label><label>Family<select value={family} onChange={e=>setFamily(e.target.value)}><option value="">Unchanged</option><option value="unreviewed">Unreviewed</option><option value="approved">Approved</option><option value="unsuitable">Unsuitable</option></select></label><label>Review<select value={review} onChange={e=>setReview(e.target.value)}><option value="">Unchanged</option><option value="unreviewed">Unreviewed</option><option value="needs-review">Needs review</option><option value="reviewed">Reviewed</option></select></label></div>
    <div className="bulk-tag-row"><select value={tagMode} onChange={e=>setTagMode(e.target.value as typeof tagMode)}><option value="add">Add tag</option><option value="remove">Remove tag</option><option value="replace">Replace all tags</option></select><select value={tagId} onChange={e=>setTagId(e.target.value)}><option value="">No tag change</option>{state.tags.map(t=><option key={t.id} value={t.id}>{t.category}: {t.name}</option>)}</select></div>
    <div className="modal-actions"><button className="primary" onClick={()=>void apply()}>Apply to {refs.length} tracks</button><button onClick={onClose}>Cancel</button></div></section></div>;
}

export function TagManager({ forceOpen = false }: { forceOpen?: boolean } = {}) {
  const app=useApp(),state=useTrackIntelligenceState();
  const byCategory=useMemo(()=>TAG_CATEGORIES.map(c=>({...c,tags:state.tags.filter(t=>t.category===c.id).sort((a,b)=>a.position-b.position||a.name.localeCompare(b.name))})),[state.tags]);
  const [ask,askDialog]=usePrompt();
  const usedBy=(id:string)=>app.collections.getState().collections.filter(c=>c.smart&&referencedTags(c.smart.query).includes(id));
  const create=async(category:TagCategory)=>{const name=await ask("Tag name");if(name)await app.trackIntelligence.createTag(category,name);};
  return <details className="tag-manager" open={forceOpen || undefined}><summary>Manage tags</summary>{byCategory.map(c=><section key={c.id}><h4>{c.label} <button onClick={()=>void create(c.id)}>+ Add</button></h4>{c.tags.map((t,index)=><div key={t.id}><input aria-label={`${t.name} colour`} type="color" value={t.color??"#527dff"} onChange={e=>void app.trackIntelligence.updateTag(t.id,{color:e.target.value})}/><span>{t.favorite?"★ ":""}{t.name} <small>{t.count} tracks</small>{usedBy(t.id).length>0&&<small title={usedBy(t.id).map(c=>c.name).join(", ")}> · used by {usedBy(t.id).length} Smart Crate{usedBy(t.id).length===1?"":"s"}</small>}</span><button disabled={index===0} title="Move up" onClick={()=>void app.trackIntelligence.updateTag(t.id,{position:c.tags[index-1].position-1})}>↑</button><button disabled={index===c.tags.length-1} title="Move down" onClick={()=>void app.trackIntelligence.updateTag(t.id,{position:c.tags[index+1].position+1})}>↓</button><button onClick={()=>void app.trackIntelligence.updateTag(t.id,{favorite:!t.favorite})}>{t.favorite?"Unfavourite":"Favourite"}</button><button onClick={()=>void ask("Tag description",t.description).then(description=>{if(description!=null)void app.trackIntelligence.updateTag(t.id,{description})})}>Describe</button><button onClick={()=>void ask("Rename tag",t.name).then(name=>{if(name)void app.trackIntelligence.renameTag(t.id,name)})}>Rename</button><button onClick={()=>void ask(`Merge “${t.name}” into which tag? (type its exact name)`,c.tags.find(x=>x.id!==t.id)?.name??"").then(target=>{const to=c.tags.find(x=>x.id!==t.id&&x.name===target);if(to&&window.confirm(`Merge “${t.name}” into “${to.name}”?${usedBy(t.id).length?` ${usedBy(t.id).length} Smart Crate rule${usedBy(t.id).length===1?"":"s"} that use it will be updated to “${to.name}”.`:""}`))void app.trackIntelligence.mergeTags(t.id,to.id).then(()=>app.collections.rewriteTagRefs(t.id,to.id))})}>Merge</button><button className="danger" onClick={()=>{if(window.confirm(`Delete tag “${t.name}”? Track files are not changed.${usedBy(t.id).length?`\n\nUsed by Smart Crates: ${usedBy(t.id).map(c=>c.name).join(", ")}. Their rules keep a warning and the missing tag matches nothing until you edit them.`:""}`))void app.trackIntelligence.removeTag(t.id)}}>Delete</button></div>)}</section>)}{askDialog}</details>;
}
