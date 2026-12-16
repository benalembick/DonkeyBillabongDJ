/**
 * Event Sets screens in the Music Library: My Events, Overview, Settings and Requests. (Journey, Tracks and Readiness live in their own files.)
 * Nothing here plays audio, loads decks, changes Auto DJ or touches lighting; "Activate" only selects the planning context.
 */
import { useMemo, useState } from "react";
import { useApp, useLibraryState } from "../context";
import { ExportPackageButton } from "../package/PackageButton";
import { EVENT_TEMPLATES, templateById } from "../../library/events/templates";
import { draftFromDescription } from "../../library/events/proposals";
import { matchRequest } from "../../library/events/readiness";
import { EVENT_STATUSES, EVENT_TYPES, REQUEST_STATUSES, type EventDoc, type EventStatus, type RequestStatus } from "../../library/events/types";
import { totalMinutes, clock } from "../../library/events/journey";
import { useActiveEvent, useEvent, useEventDocs, useEvents, useReadiness, type EventTab } from "./eventHooks";
import { Check, ListInput, Num, Txt, fmtMin } from "./EventWidgets";
import { EventJourney } from "./EventJourney";
import { EventTracks } from "./EventTracks";
import { EventReadiness } from "./EventReadiness";
import { EventPlanWorkspace } from "./EventPlanWorkspace";

export interface EventsRoute { tab: EventTab; eventId: string | null; stageId: string | null; view: string | null }

const STATUS_LABEL = Object.fromEntries(EVENT_STATUSES.map((s) => [s.id, s.label])) as Record<EventStatus, string>;

export function EventsPanel({ route, go }: { route: EventsRoute; go: (r: Partial<EventsRoute>) => void }) {
  const event = useEvent(route.eventId);
  if (route.tab === "events" || !event) return <EventList go={go} />;
  return <div className="ai-panel ev-panel">
    <EventHeader event={event} go={go} />
    {route.tab === "overview" && <Overview event={event} />}
    {route.tab === "plan" && <EventPlanWorkspace event={event} go={go} />}
    {route.tab === "journey" && <EventJourney event={event} />}
    {route.tab === "tracks" && <EventTracks event={event} stageId={route.stageId} view={route.view} onStage={(stageId) => go({ stageId, view: null })} />}
    {route.tab === "requests" && <Requests event={event} />}
    {route.tab === "readiness" && <EventReadiness event={event} go={go} />}
    {route.tab === "settings" && <Settings event={event} go={go} />}
  </div>;
}

function EventHeader({ event, go }: { event: EventDoc; go: (r: Partial<EventsRoute>) => void }) {
  const ev = useEvents(), active = useActiveEvent(), rep = useReadiness(event.id);
  const isActive = active.eventId === event.id;
  return <div className="ev-head">
    <button className="lib-tool" onClick={() => go({ tab: "events" })} title="Back to all events">‹ My Events</button>
    <strong className="ev-title">{event.name}</strong>
    <span className={`ev-badge st-${event.status}`}>{STATUS_LABEL[event.status]}</span>
    {rep && <span className={`ev-badge rd-${rep.status}`} title="Readiness — see the Readiness tab">{{ ready: "Ready", attention: "Needs Attention", incomplete: "Incomplete", blocked: "Blocked" }[rep.status]}</span>}
    <span className="ev-grow" />
    <span className="hint">Activating only selects this event as the planning context. It never starts playback, loads tracks, or changes Auto DJ or lighting.</span>
    {isActive ? <button className="lib-tool" onClick={() => ev.deactivate()}>Deactivate</button> : <button className="lib-tool primary" disabled={event.status === "archived"} onClick={() => ev.activate(event.id)}>Activate event</button>}
  </div>;
}

// ── My Events ───────────────────────────────────────────────────────────────
function EventList({ go }: { go: (r: Partial<EventsRoute>) => void }) {
  const ev = useEvents(), docs = useEventDocs(), active = useActiveEvent();
  const [q, setQ] = useState(""), [status, setStatus] = useState<EventStatus | "all" | "open">("open"), [type, setType] = useState("all"), [onlyFav, setOnlyFav] = useState(false);
  const [name, setName] = useState(""), [tpl, setTpl] = useState("scouts-xmas"), [confirm, setConfirm] = useState<string | null>(null);
  const [text, setText] = useState(""), draft = useMemo(() => (text.trim() ? draftFromDescription(text) : null), [text]);
  const shown = docs.filter((e) => (status === "all" ? true : status === "open" ? e.status !== "archived" : e.status === status) && (type === "all" || e.profile.type === type) && (!onlyFav || e.favorite) && (!q.trim() || `${e.name} ${e.profile.venue} ${e.profile.organiser}`.toLowerCase().includes(q.trim().toLowerCase())))
    .sort((a, b) => Number(b.favorite) - Number(a.favorite) || (a.profile.date || "9").localeCompare(b.profile.date || "9") || b.updatedAt - a.updatedAt);
  const recent = ev.recent(4);
  const open = (e: EventDoc, tab: EventTab = "overview") => { ev.touch(e.id); go({ eventId: e.id, tab, stageId: null, view: null }); };
  const create = (n: string, t: string | null, minutes?: number) => { const e = ev.create(n, t); if (minutes && minutes !== e.targetMinutes) { ev.update(e.id, (x) => ({ ...x, targetMinutes: minutes })); ev.fitToTarget(e.id); } open(e, "journey"); };
  return <div className="ai-panel ev-panel">
    <div className="ev-card"><h3>New event</h3>
      <div className="ev-row">
        <label className="ev-field"><span>Name</span><input aria-label="New event name" value={name} placeholder="e.g. Scouts Christmas Disco" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { create(name, tpl); setName(""); } }} /></label>
        <label className="ev-field"><span>Template</span><select aria-label="Event template" value={tpl} onChange={(e) => setTpl(e.target.value)}>{EVENT_TEMPLATES.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
        <button className="lib-tool primary" onClick={() => { create(name, tpl); setName(""); }}>Create event</button>
      </div>
      <p className="hint">{templateById(tpl)?.description} Templates only suggest a shape and restrictions — no crates are created and no tracks are approved. Everything is editable later.</p>
      <details><summary>Describe your event instead (offline helper)</summary>
        <div className="ev-row"><label className="ev-field wide"><span>In your own words</span><input aria-label="Describe your event" value={text} placeholder="Help me prepare a two-hour family disco" onChange={(e) => setText(e.target.value)} /></label></div>
        {draft && <div className="ev-draft"><b>{templateById(draft.templateId)!.name}</b> · {fmtMin(draft.minutes)}<ul>{draft.assumptions.map((a) => <li key={a}>{a}</li>)}</ul>
          <button className="lib-tool primary" onClick={() => { create(text.length < 60 ? text : draft.name, draft.templateId, draft.minutes); setText(""); }}>Create this event</button></div>}
      </details>
    </div>
    {recent.length > 0 && <div className="ev-recent"><span className="hint">Recently opened:</span>{recent.map((e) => <button key={e.id} className="lib-chip" onClick={() => open(e, "overview")}>{e.name}</button>)}</div>}
    <div className="ev-row ev-filters">
      <input aria-label="Search events" placeholder="Search events…" value={q} onChange={(e) => setQ(e.target.value)} />
      <select aria-label="Filter by status" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}><option value="open">All except archived</option><option value="all">Everything</option>{EVENT_STATUSES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select>
      <select aria-label="Filter by type" value={type} onChange={(e) => setType(e.target.value)}><option value="all">Any type</option>{EVENT_TYPES.map((t) => <option key={t}>{t}</option>)}</select>
      <Check label="Favourites" checked={onlyFav} onChange={setOnlyFav} />
    </div>
    {shown.length === 0 && <div className="ev-empty"><b>{docs.length ? "No events match." : "No events yet."}</b><br />Create one above. An Event Set plans the music for one performance: stages, an energy journey, candidate pools and restrictions. It never changes your tracks, crates or playlists.</div>}
    <ul className="ev-list">{shown.map((e) => <li key={e.id} className={`ev-item${active.eventId === e.id ? " active" : ""}`}>
      <button className={`ev-star${e.favorite ? " on" : ""}`} aria-label={e.favorite ? "Remove favourite" : "Favourite"} aria-pressed={e.favorite} onClick={() => ev.favorite(e.id, !e.favorite)}>★</button>
      <button className="ev-name" onClick={() => open(e)}><b>{e.name}</b><span className="hint">{e.profile.type}{e.profile.date ? ` · ${e.profile.date}` : ""} · {e.stages.length} stage{e.stages.length === 1 ? "" : "s"} · {fmtMin(totalMinutes(e.stages))}</span></button>
      <span className={`ev-badge st-${e.status}`}>{STATUS_LABEL[e.status]}</span>
      <span className="ev-actions">
        {active.eventId === e.id ? <button className="lib-tool" onClick={() => ev.deactivate()}>Deactivate</button> : <button className="lib-tool" disabled={e.status === "archived"} onClick={() => ev.activate(e.id)}>Activate</button>}
        <button className="lib-tool" onClick={() => { const d = ev.duplicate(e.id); if (d) open(d); }}>Duplicate</button>
        <ExportPackageButton className="lib-tool" items={[{ kind: "event", id: e.id }]} />
        {e.status === "archived" ? <button className="lib-tool" onClick={() => ev.restore(e.id)}>Restore</button> : <button className="lib-tool" onClick={() => ev.archive(e.id)}>Archive</button>}
        {confirm === e.id ? <span className="ev-confirm" role="alert">Delete “{e.name}”? Tracks, crates and playlists are kept. <button className="danger" onClick={() => { void ev.remove(e.id); setConfirm(null); }}>Delete event</button><button onClick={() => setConfirm(null)}>Cancel</button></span> : <button className="lib-tool" onClick={() => setConfirm(e.id)}>Delete…</button>}
      </span>
    </li>)}</ul>
  </div>;
}

// ── Overview (profile) ──────────────────────────────────────────────────────
function Overview({ event }: { event: EventDoc }) {
  const ev = useEvents(); const p = event.profile;
  const set = (patch: Partial<EventDoc["profile"]>) => ev.update(event.id, (e) => ({ ...e, profile: { ...e.profile, ...patch } }));
  const finish = p.startTime ? clock(p.startTime, event.targetMinutes) : "";
  return <div className="ev-cols">
    <section className="ev-card"><h3>General</h3>
      <Txt label="Event name" value={event.name} onCommit={(v) => ev.update(event.id, (e) => ({ ...e, name: v.trim() || e.name }))} />
      <label className="ev-field"><span>Event type</span><select value={p.type} onChange={(e) => set({ type: e.target.value })}>{EVENT_TYPES.map((t) => <option key={t}>{t}</option>)}</select></label>
      <Txt label="Description" value={p.description} multi onCommit={(v) => set({ description: v })} />
      <div className="ev-row"><label className="ev-field"><span>Date</span><input type="date" value={p.date} onChange={(e) => set({ date: e.target.value })} /></label>
        <label className="ev-field"><span>Start</span><input type="time" value={p.startTime} onChange={(e) => set({ startTime: e.target.value })} /></label>
        <label className="ev-field"><span>Finish</span><input type="time" value={p.endTime} onChange={(e) => set({ endTime: e.target.value })} /></label>
        <Num label="Target duration" suffix="min" min={5} max={1440} value={event.targetMinutes} onCommit={(v) => ev.update(event.id, (e) => ({ ...e, targetMinutes: v ?? e.targetMinutes }))} /></div>
      {finish && <p className="hint">At the target length the performance would finish around {finish}{p.endTime && p.endTime !== finish ? ` (your finish time is ${p.endTime})` : ""}.</p>}
      <Txt label="Venue" value={p.venue} onCommit={(v) => set({ venue: v })} /><Txt label="Organiser / client" value={p.organiser} onCommit={(v) => set({ organiser: v })} />
      <Txt label="Event notes" value={p.notes} multi onCommit={(v) => set({ notes: v })} />
    </section>
    <section className="ev-card"><h3>Audience</h3>
      <Txt label="Audience type" value={p.audienceType} onCommit={(v) => set({ audienceType: v })} />
      <div className="ev-row"><Num label="Audience size" nullable min={1} value={p.audienceSize} onCommit={(v) => set({ audienceSize: v })} /><Num label="Minimum age" nullable min={0} max={110} value={p.minAge} onCommit={(v) => set({ minAge: v })} /><Num label="Maximum age" nullable min={0} max={110} value={p.maxAge} onCommit={(v) => set({ maxAge: v })} /></div>
      <Check label="Mixed-age audience" checked={p.mixedAge} onChange={(v) => set({ mixedAge: v })} />
      <Txt label="Age groups" value={p.ageGroups} onCommit={(v) => set({ ageGroups: v })} />
      <Txt label="Musical preferences" value={p.musicalPreferences} multi onCommit={(v) => set({ musicalPreferences: v })} />
      <ListInput label="Preferred genres" value={p.preferredGenres} onCommit={(v) => set({ preferredGenres: v })} /><ListInput label="Preferred decades" value={p.preferredDecades} placeholder="e.g. 1980s, 1990s" onCommit={(v) => set({ preferredDecades: v })} />
      <Txt label="Familiarity expectations" value={p.familiarity} onCommit={(v) => set({ familiarity: v })} /><Txt label="Special considerations" value={p.audienceNotes} multi onCommit={(v) => set({ audienceNotes: v })} />
    </section>
    <section className="ev-card"><h3>Musical requirements</h3>
      <Txt label="Preferred styles" value={p.preferredStyles} onCommit={(v) => set({ preferredStyles: v })} />
      <ListInput label="Genres to avoid" value={p.avoidGenres} onCommit={(v) => set({ avoidGenres: v })} />
      <p className="hint">Listing a genre to avoid here is a note. To <b>enforce</b> it, add it under Event Settings → Excluded genres, or the do-not-play list.</p>
      <Txt label="Preferred versions" value={p.preferredVersions} onCommit={(v) => set({ preferredVersions: v })} /><Txt label="Special songs" value={p.specialSongs} onCommit={(v) => set({ specialSongs: v })} />
      <Txt label="Closing song" value={p.closingSong} onCommit={(v) => set({ closingSong: v })} /><Txt label="DJ instructions" value={p.djInstructions} multi onCommit={(v) => set({ djInstructions: v })} />
      <p className="hint">Content and family restrictions, coverage targets and status are in <b>Event Settings</b>. Must-play and do-not-play lists are in <b>Event Tracks</b>.</p>
    </section>
  </div>;
}

// ── Settings ────────────────────────────────────────────────────────────────
function Settings({ event, go }: { event: EventDoc; go: (r: Partial<EventsRoute>) => void }) {
  const ev = useEvents(); const r = event.restrictions;
  const set = (patch: Partial<EventDoc["restrictions"]>) => ev.update(event.id, (e) => ({ ...e, restrictions: { ...e.restrictions, ...patch } }));
  return <div className="ev-cols">
    <section className="ev-card"><h3>Mandatory restrictions</h3>
      <p className="hint">These decide whether a track is <b>eligible</b>. They are never relaxed when music is short, and Smart Crate overrides, must-play, locks and manual selection cannot bypass them. Unknown metadata fails a requirement.</p>
      <Check label="Family-approved tracks only" checked={r.familyApprovedOnly} onChange={(v) => set({ familyApprovedOnly: v })} title="Only tracks you have explicitly approved for family events" />
      <Check label="Verified clean content only" checked={r.cleanOnly} onChange={(v) => set({ cleanOnly: v })} title="Unverified content is excluded" />
      <Check label="Exclude explicit tracks" checked={r.excludeExplicit} onChange={(v) => set({ excludeExplicit: v })} />
      <Check label="Exclude unavailable files" checked={r.excludeUnavailable} onChange={(v) => set({ excludeUnavailable: v })} />
      <ListInput label="Excluded artists" value={r.excludedArtists} onCommit={(v) => set({ excludedArtists: v })} /><ListInput label="Excluded genres" value={r.excludedGenres} onCommit={(v) => set({ excludedGenres: v })} />
      <p className="hint">{r.custom ? "A custom restriction rule is set on this event." : "Custom rule: none. (A rule saved from the library’s Advanced search can be attached in a later release; the engine already supports it.)"}</p>
    </section>
    <section className="ev-card"><h3>Preparation targets</h3>
      <Num label="Candidate coverage (× planned music)" min={1} max={10} step={0.5} value={event.coverageMultiplier} onCommit={(v) => ev.update(event.id, (e) => ({ ...e, coverageMultiplier: v ?? 2.5 }))} />
      <p className="hint">A preparation preference: with a 120-minute event and 2.5× you aim for about {Math.round(event.targetMinutes * event.coverageMultiplier)} minutes of eligible candidate music, so there is room to choose live. It is not a guarantee of readiness.</p>
      <Txt label="Preparation notes" value={event.prepNotes} multi onCommit={(v) => ev.update(event.id, (e) => ({ ...e, prepNotes: v }))} />
    </section>
    <section className="ev-card"><h3>Status and lifecycle</h3>
      <label className="ev-field"><span>Status</span><select value={event.status} onChange={(e) => { const s = e.target.value as EventStatus; if (s === "active") ev.activate(event.id); else ev.setStatus(event.id, s); }}>{EVENT_STATUSES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select></label>
      <div className="ev-row">
        <button className="lib-tool" onClick={() => { ev.complete(event.id); }}>Mark completed</button>
        <button className="lib-tool" onClick={() => { const d = ev.duplicate(event.id); if (d) go({ eventId: d.id, tab: "overview" }); }}>Duplicate</button>
        <button className="lib-tool" title="Copy the structure, restrictions and pools; clear requests, must-play and the date" onClick={() => { const d = ev.duplicateAsTemplate(event.id, `${event.name} (template)`); if (d) go({ eventId: d.id, tab: "overview" }); }}>Reuse as a new event…</button>
        <button className="lib-tool" onClick={() => { ev.archive(event.id); go({ tab: "events" }); }}>Archive</button>
      </div>
      <p className="hint">Completing or archiving never deletes music, crates, playlists or the event’s own data.</p>
    </section>
  </div>;
}

// ── Requests ────────────────────────────────────────────────────────────────
function Requests({ event }: { event: EventDoc }) {
  const ev = useEvents(), app = useApp(), { tracks } = useLibraryState();
  const [song, setSong] = useState(""), [artist, setArtist] = useState(""), [who, setWho] = useState("");
  const byRef = useMemo(() => new Map(tracks.map((t) => [t.ref, t])), [tracks]);
  const add = () => { if (!song.trim()) return; const m = matchRequest({ song, artist }, tracks, 1); ev.addRequest(event.id, { song: song.trim(), artist: artist.trim(), requester: who.trim(), ref: m.length === 1 && matchRequest({ song, artist }, tracks, 2).length === 1 ? m[0]!.ref : null }); setSong(""); setArtist(""); setWho(""); };
  return <div className="ev-card">
    <h3>Requests</h3>
    <p className="hint">Record a request before or during preparation and match it to your library. Nothing is downloaded, loaded or played automatically; a request is only a note until you accept it and place it in a stage.</p>
    <div className="ev-row"><label className="ev-field"><span>Song</span><input aria-label="Requested song" value={song} onChange={(e) => setSong(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") add(); }} /></label>
      <label className="ev-field"><span>Artist</span><input aria-label="Requested artist" value={artist} onChange={(e) => setArtist(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") add(); }} /></label>
      <label className="ev-field"><span>Requested by (optional)</span><input value={who} onChange={(e) => setWho(e.target.value)} /></label><button className="lib-tool primary" onClick={add}>Add request</button></div>
    {event.requests.length === 0 ? <p className="ev-empty">No requests yet.</p> : <table className="ev-table"><thead><tr><th>Request</th><th>Library match</th><th>Eligibility</th><th>Stage</th><th>Priority</th><th>Status</th><th /></tr></thead><tbody>
      {event.requests.map((r) => {
        const t = r.ref ? byRef.get(r.ref) : null, cands = t ? [] : matchRequest(r, tracks, 4);
        const why = t ? ev.eligibility(event.id, t.ref) : [];
        return <tr key={r.id}>
          <td><b>{r.song}</b><br /><span className="hint">{r.artist}{r.requester ? ` · from ${r.requester}` : ""} · {new Date(r.receivedAt).toLocaleString()}</span></td>
          <td>{t ? <>{t.title} <span className="hint">— {t.artist}</span> <button className="tiny" onClick={() => ev.patchRequest(event.id, r.id, { ref: null, status: "pending" })}>Unmatch</button></>
            : cands.length ? <select aria-label="Match request" value="" onChange={(e) => e.target.value && ev.patchRequest(event.id, r.id, { ref: e.target.value })}><option value="">{cands.length} possible match{cands.length > 1 ? "es" : ""}…</option>{cands.map((c) => <option key={c.ref} value={c.ref}>{c.title} — {c.artist}</option>)}</select> : <span className="hint">No match in your library</span>}</td>
          <td>{!t ? "—" : why.length ? <span className="ev-bad" title={why.join("; ")}>✕ {why[0]}</span> : <span className="ev-ok">✓ Eligible</span>}</td>
          <td><select aria-label="Preferred stage" value={r.stageId ?? ""} onChange={(e) => ev.patchRequest(event.id, r.id, { stageId: e.target.value || null })}><option value="">—</option>{event.stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></td>
          <td><select aria-label="Priority" value={r.priority} onChange={(e) => ev.patchRequest(event.id, r.id, { priority: Number(e.target.value) as 1 | 2 | 3 })}><option value={1}>High</option><option value={2}>Normal</option><option value={3}>Low</option></select></td>
          <td><select aria-label="Status" value={r.status} onChange={(e) => ev.patchRequest(event.id, r.id, { status: e.target.value as RequestStatus })}>{REQUEST_STATUSES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select></td>
          <td><button className="tiny" onClick={() => ev.removeRequest(event.id, r.id)} aria-label="Delete request">×</button></td></tr>;
      })}</tbody></table>}
    <p className="hint">{app.platform.kind === "browser" ? "Browser mode: " : ""}Eligibility uses this event’s mandatory restrictions against current metadata.</p>
  </div>;
}
