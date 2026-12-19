/**
 * Help → "Launchpad profile guides": a dropdown of every factory profile, with a written guide and the real pad map for each.
 * Pad maps are drawn from the profile definitions themselves, so they cannot drift from the layouts.
 */
import { useEffect, useMemo, useState } from "react";
import { useApp } from "../context";
import { useLaunchpad } from "../launchpad/hooks";
import { LaunchpadDiagram } from "./LaunchpadDiagram";
import { DEFAULT_COLOURS } from "../../controllers/launchpad/registry";
import { LIVE_COLOURS } from "../../controllers/launchpad/liveFxActions";
import { CATEGORY_LABELS, factoryProfileList, profileCategory } from "../../controllers/launchpad/profiles";
import type { LaunchpadProfile, PadAssignment } from "../../controllers/launchpad/types";
import { PROFILE_GUIDES } from "./launchpadProfileGuides";
import { HELP_LAUNCHPAD_PROFILE_KEY, openHelp } from "./helpNav";

const FAMILY: [string, string][] = [
  ["livefx.", LIVE_COLOURS.effect],
  ["hotcue", DEFAULT_COLOURS.hotcues[4]],
  ["loop", "#30d060"],
  ["roll", "#00c0d0"],
  ["fx", "#3a6bff"],
  ["effect", "#3a6bff"],
  ["stem", DEFAULT_COLOURS.stems[2]],
  ["sampler", "#ffa030"],
  ["lighting", "#b070ff"],
  ["mixer", "#00c8ff"],
];

function colourOf(a: PadAssignment): string {
  if (a.colour) return a.colour;
  if (a.action.startsWith("livefx.")) {
    const kind = a.action.slice(7).split(".")[0];
    return (LIVE_COLOURS as Record<string, string>)[kind] ?? LIVE_COLOURS.control;
  }
  return FAMILY.find(([k]) => a.action.includes(k))?.[1] ?? "#8a93a6";
}

function labelOf(a: PadAssignment): string {
  if (a.label) return a.label.slice(0, 5);
  const tail = a.action.split(".").pop() ?? "";
  return tail.slice(0, 5).toUpperCase();
}

function PadMap({ profile }: { profile: LaunchpadProfile }) {
  const banks = profile.banks;
  return (
    <div className="help-lp-maps">
      {banks.map((bank, i) => (
        <LaunchpadDiagram
          key={i}
          title={`${profile.name} — ${bank.name}`}
          width={460}
          pads={bank.pads.map((p) => (p ? colourOf(p) : null))}
          padLabels={bank.pads.map((p) => (p ? labelOf(p) : null))}
          rowLabels={bank.rows ?? []}
          sideColours={bank.side.map((p) => (p ? colourOf(p) : null))}
          sideLabels={bank.side.map((p) => (p ? labelOf(p) : null))}
        />
      ))}
    </div>
  );
}

function initialId(profiles: readonly LaunchpadProfile[]): string {
  try {
    const saved = localStorage.getItem(HELP_LAUNCHPAD_PROFILE_KEY);
    if (saved && profiles.some((p) => p.id === saved)) return saved;
  } catch {
    /* storage unavailable */
  }
  return profiles[0]?.id ?? "";
}

export function LaunchpadProfilesHelpArticle() {
  const { launchpad } = useApp();
  const snap = useLaunchpad();
  const profiles = useMemo(() => factoryProfileList(), []);
  const [id, setId] = useState(() => initialId(profiles));
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    const on = (e: Event) => {
      const next = (e as CustomEvent<string>).detail;
      if (profiles.some((p) => p.id === next)) setId(next);
    };
    window.addEventListener("dbdj:help-launchpad-profile", on);
    return () => window.removeEventListener("dbdj:help-launchpad-profile", on);
  }, [profiles]);

  const choose = (next: string) => {
    setId(next);
    setNote(null);
    try {
      localStorage.setItem(HELP_LAUNCHPAD_PROFILE_KEY, next);
    } catch {
      /* storage unavailable */
    }
  };

  const groups = new Map<string, LaunchpadProfile[]>();
  for (const p of profiles) {
    const cat = CATEGORY_LABELS[profileCategory(p)];
    groups.set(cat, [...(groups.get(cat) ?? []), p]);
  }
  const index = profiles.findIndex((p) => p.id === id);
  const profile = profiles[index] ?? profiles[0];
  if (!profile) return null;
  const guide = PROFILE_GUIDES[profile.id];
  const active = snap.profile.id === profile.id;

  const show = () => {
    if (!active && !launchpad.selectProfile(profile.id, "ui")) {
      setNote("The profile is locked — unlock it in Settings → MIDI & Controllers — Launchpad.");
      return;
    }
    setNote(null);
    window.dispatchEvent(new CustomEvent("dbdj:open-tool", { detail: "Launchpad" }));
  };

  return (
    <article className="help-article">
      <header className="help-hero">
        <div className="help-hero-art" aria-hidden>
          ▦
        </div>
        <div>
          <h2>Launchpad profile guides</h2>
          <p>
            Every Launchpad profile explained: what it is for, how to play it and what to set up first. Choose a profile from the list, or press <b>? Profile help</b> on the Launchpad page to land on the one you are using.
          </p>
          <p>
            <label>
              Profile{" "}
              <select value={profile.id} onChange={(e) => choose(e.target.value)} aria-label="Choose a Launchpad profile guide">
                {[...groups].map(([cat, list]) => (
                  <optgroup key={cat} label={cat}>
                    {list.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>{" "}
            <button disabled={index <= 0} onClick={() => choose(profiles[index - 1].id)}>
              ◀ Previous
            </button>{" "}
            <button disabled={index >= profiles.length - 1} onClick={() => choose(profiles[index + 1].id)}>
              Next ▶
            </button>
          </p>
        </div>
      </header>

      <section>
        <h3>{profile.name}</h3>
        <p className="hint">
          {CATEGORY_LABELS[profileCategory(profile)]} profile{active ? " · currently on your Launchpad" : ""}
        </p>
        <p>{guide?.summary ?? profile.description}</p>
        {guide?.needs && (
          <div className="help-callout warn">
            <b>⚠ Needs</b> {guide.needs}
          </div>
        )}
        <PadMap profile={profile} />
        {guide && (
          <>
            <h4>How to use it</h4>
            <ul className="help-list">
              {guide.use.map((u, i) => (
                <li key={i}>{u}</li>
              ))}
            </ul>
            {guide.tips?.map((t, i) => (
              <div key={i} className="help-callout tip">
                <b>💡 Tip</b> {t}
              </div>
            ))}
          </>
        )}
        {guide?.summary && profile.description && (
          <>
            <h4>Full reference</h4>
            <p>{profile.description}</p>
          </>
        )}
        <p>
          <button className="primary" onClick={show}>
            Show on the Launchpad
          </button>{" "}
          {guide?.see && <button onClick={() => openHelp(guide.see!.id)}>{guide.see.label}</button>}{" "}
          <button onClick={() => openHelp("launchpad")}>General Launchpad guide</button>
        </p>
        {note && <span className="hint warn">{note}</span>}
      </section>
    </article>
  );
}
