/** Profile management: select, duplicate (save as), rename, delete, restore defaults, import and export. */
import { useState } from "react";
import { useApp } from "../context";
import { useLaunchpad } from "./hooks";
import { CATEGORY_LABELS, profileCategory } from "../../controllers/launchpad/profiles";

export function downloadText(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

export async function importProfileFile(app: ReturnType<typeof useApp>): Promise<string> {
  const file = await app.platform.pickTextFile(".json");
  if (!file) return "";
  const res = app.launchpad.importProfile(file.text);
  if (res.ok) {
    app.log.info("controllers", `Imported Launchpad profile "${res.profile.name}"`);
    return `Imported "${res.profile.name}"`;
  }
  app.log.warn("controllers", `Launchpad profile import failed: ${res.errors[0]}`);
  return `Import failed: ${res.errors.slice(0, 3).join(" · ")}${res.errors.length > 3 ? ` (+${res.errors.length - 3} more)` : ""}`;
}

export function LaunchpadProfiles() {
  const app = useApp();
  const { launchpad } = app;
  const snap = useLaunchpad();
  const [renaming, setRenaming] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const locked = snap.prefs.locked;
  const categories = [...new Set(snap.profiles.map((p) => profileCategory(p)))];
  const ordered = [...snap.profiles].sort((a, b) => Number(snap.prefs.pinnedProfileIds.includes(b.id)) - Number(snap.prefs.pinnedProfileIds.includes(a.id)) || a.name.localeCompare(b.name));
  const filtered = ordered.filter((p) => (category === "all" || profileCategory(p) === category) && `${p.name} ${p.description ?? ""}`.toLowerCase().includes(query.trim().toLowerCase()));
  const toggle = (key: "favouriteProfileIds" | "pinnedProfileIds" | "shortcutProfileIds", id: string, cap = 128) => {
    const old = snap.prefs[key], next = old.includes(id) ? old.filter((x) => x !== id) : [...old, id].slice(-cap);
    launchpad.updatePrefs({ [key]: next });
  };

  return (
    <div className="lpad-profiles">
      <div className="lpad-profile-filter">
        <input type="search" placeholder="Search profiles…" value={query} onChange={(e) => setQuery(e.target.value)} />
        <select value={category} onChange={(e) => setCategory(e.target.value)}><option value="all">All categories</option>{categories.map((c) => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}</select>
        <span className="hint">Recent: {snap.prefs.recentProfileIds.slice(0, 4).map((id) => snap.profiles.find((p) => p.id === id)?.name).filter(Boolean).join(" · ") || "none"}</span>
      </div>
      <table>
        <thead>
          <tr>
            <th>Profile</th>
            <th>Type</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {filtered.map((p) => {
            const factory = launchpad.isFactory(p.id);
            const active = p.id === snap.profile.id;
            return (
              <tr key={p.id} className={active ? "active" : ""}>
                <td>
                  <span className="lpad-swatch" style={{ background: p.colour }} />
                  {renaming === p.id ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (launchpad.renameProfile(p.id, name)) setRenaming(null);
                      }}
                    >
                      <input autoFocus value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
                      <button type="submit">Save</button>
                      <button type="button" onClick={() => setRenaming(null)}>Cancel</button>
                    </form>
                  ) : (
                    <>
                      <b>{p.name}</b> {active && <span className="lpad-chip ok">ACTIVE</span>} {p.id === snap.prefs.defaultProfileId && <span className="lpad-chip">DEFAULT</span>} {snap.prefs.favouriteProfileIds.includes(p.id) && <span className="lpad-chip">★ FAVOURITE</span>} {snap.prefs.pinnedProfileIds.includes(p.id) && <span className="lpad-chip">PINNED</span>}
                      {p.description && <div className="hint">{p.description}</div>}
                    </>
                  )}
                </td>
                <td className="hint">
                  {CATEGORY_LABELS[profileCategory(p)]} · {factory ? (launchpad.isModified(p.id) ? "Factory (edited)" : "Factory") : "Custom"}
                </td>
                <td className="lpad-profile-actions">
                  <button title="Favourite" className={snap.prefs.favouriteProfileIds.includes(p.id) ? "lit" : ""} onClick={() => toggle("favouriteProfileIds", p.id)}>★</button>
                  <button title="Pin to the top" className={snap.prefs.pinnedProfileIds.includes(p.id) ? "lit" : ""} onClick={() => toggle("pinnedProfileIds", p.id, 32)}>⌖</button>
                  <button title="Add to the eight-profile quick-access bank" className={snap.prefs.shortcutProfileIds.includes(p.id) ? "lit" : ""} onClick={() => toggle("shortcutProfileIds", p.id, 8)}>1–8</button>
                  {!active && (
                    <button disabled={locked && p.kind !== "diagnostics"} title={locked ? "Unlock the profile to switch" : undefined} onClick={() => (p.kind === "diagnostics" ? launchpad.enterDiagnostics() : launchpad.selectProfile(p.id, "ui"))}>
                      {p.kind === "diagnostics" ? "Start" : "Select"}
                    </button>
                  )}
                  {p.kind === "performance" && (
                    <button onClick={() => { const c = launchpad.duplicateProfile(p.id); setMessage(c ? `Created "${c.name}"` : "Couldn't duplicate"); }} title="Save a copy as a custom profile">
                      Duplicate
                    </button>
                  )}
                  {!factory && (
                    <button onClick={() => { setRenaming(p.id); setName(p.name); }}>Rename</button>
                  )}
                  {(launchpad.isModified(p.id) || (!factory && p.factory)) && (
                    <button onClick={() => window.confirm(`Restore "${p.name}" to its default mappings? Your changes to it will be lost.`) && launchpad.restoreProfileDefaults(p.id)}>Restore defaults</button>
                  )}
                  {p.kind === "performance" && (
                    <button onClick={() => { const json = launchpad.exportProfile(p.id); if (json) downloadText(`${p.id}.launchpad.json`, json); }}>Export</button>
                  )}
                  {!factory && (
                    <button className="danger" onClick={() => window.confirm(`Delete the profile "${p.name}"? This can't be undone (export it first to keep a copy).`) && launchpad.deleteProfile(p.id)}>Delete</button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="row">
        <button onClick={() => void importProfileFile(app).then((m) => m && setMessage(m))}>Import profile (.json)…</button>
      </div>
      {message && <p className="hint">{message}</p>}
    </div>
  );
}
