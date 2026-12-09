/**
 * Help (Tools → Help): illustrated how-to articles. Add an article by appending to HELP_ARTICLES — each is a
 * React component, so articles can show live state, link into the app ("Show me") and embed real controls.
 * Articles are listed under the app's main areas (HELP_CATEGORIES). Other screens open one with openHelp(id).
 */
import { useEffect, useState, type ComponentType } from "react";
import { LaunchpadHelpArticle } from "./LaunchpadHelpArticle";
import { LaunchpadLightingHelpArticle } from "./LaunchpadLightingHelpArticle";
import { VirtualStageHelpArticle } from "./VirtualStageHelpArticle";
import {
  LightingConsoleHelpArticle,
  LightingCreativeHelpArticle,
  LightingDjHelpArticle,
  LightingFixturesHelpArticle,
  LightingPerformanceHelpArticle,
  LightingShowStudioHelpArticle,
  LightingStartHelpArticle,
} from "./LightingHelpArticles";
import { HELP_ARTICLE_KEY, openHelp } from "./helpNav";
import "./help.css";

export { openHelp };

/** The app's main navigation areas, in menu order. An article lists under the category it belongs to. */
export const HELP_CATEGORIES = [
  { id: "deck", title: "DJ Deck", icon: "◎" },
  { id: "mashups", title: "Mashup Projects", icon: "⚡" },
  { id: "setstudio", title: "AI Set Studio", icon: "↗" },
  { id: "production", title: "Production Studio", icon: "▮" },
  { id: "learn", title: "Learn", icon: "◉" },
  { id: "sources", title: "Audio Sources", icon: "↓" },
  { id: "lighting", title: "Lighting", icon: "☀" },
] as const;
export type HelpCategoryId = (typeof HELP_CATEGORIES)[number]["id"];

export interface HelpArticle {
  id: string;
  category: HelpCategoryId;
  title: string;
  /** One line for the article list. */
  summary: string;
  icon: string;
  /** Shown as a small chip, e.g. "New". */
  badge?: string;
  Component: ComponentType;
}

export const HELP_ARTICLES: readonly HelpArticle[] = [
  {
    id: "launchpad",
    category: "deck",
    title: "Using your Launchpad",
    summary: "Connect a Launchpad MK2, change profiles, play hot cues, samples and stems, and mix on the pads.",
    icon: "▦",
    Component: LaunchpadHelpArticle,
  },
  {
    id: "lighting-start",
    category: "lighting",
    title: "Lighting: start here",
    summary: "Set up in six steps, what each Lighting tab does, the always-visible controls and who is in charge of the lights.",
    icon: "☀",
    badge: "New",
    Component: LightingStartHelpArticle,
  },
  {
    id: "lighting-fixtures-io",
    category: "lighting",
    title: "Fixtures, outputs and the DMX desk",
    summary: "Patch fixtures, import from QLC+, choose Art-Net / sACN / USB output, and test on the desk.",
    icon: "⌗",
    badge: "New",
    Component: LightingFixturesHelpArticle,
  },
  {
    id: "lighting-console",
    category: "lighting",
    title: "Virtual Console: sound-activated lights",
    summary: "Make bass, mids, highs and the beat drive colour, strobe and moving-head movement.",
    icon: "♪",
    badge: "New",
    Component: LightingConsoleHelpArticle,
  },
  {
    id: "lighting-performance",
    category: "lighting",
    title: "Performance: play the lights live",
    summary: "Output arming, groups, colours, scenes, effects, moving heads, music-reactive mappings and the Lighting Director.",
    icon: "▦",
    badge: "New",
    Component: LightingPerformanceHelpArticle,
  },
  {
    id: "lighting-show-studio",
    category: "lighting",
    title: "Show Studio: build and launch shows",
    summary: "Step patterns, arrangements, the clip launcher, the live recorder, templates and the show library.",
    icon: "▤",
    badge: "New",
    Component: LightingShowStudioHelpArticle,
  },
  {
    id: "lighting-dj-integration",
    category: "lighting",
    title: "DJ Integration: lights that follow your mix",
    summary: "Auto DJ lighting, deck focus, performance triggers, set lighting, rehearsal, combined recording and latency.",
    icon: "◉",
    badge: "New",
    Component: LightingDjHelpArticle,
  },
  {
    id: "virtual-stage",
    category: "lighting",
    title: "Getting started with Virtual Stage",
    summary: "Build a 3D venue, place and aim fixtures, add performers and equipment, rehearse looks and use the floating stage window.",
    icon: "△",
    Component: VirtualStageHelpArticle,
  },
  {
    id: "lighting-creative",
    category: "lighting",
    title: "Pixel Studio, Performance Studio and Academy",
    summary: "Draw 8×8 pixel art on the Launchpad, replay recorded performances and practise with virtual lessons.",
    icon: "◈",
    badge: "New",
    Component: LightingCreativeHelpArticle,
  },
  {
    id: "launchpad-lighting",
    category: "lighting",
    title: "Lighting with your Launchpad",
    summary: "Colours, groups, levels, scenes, effects and moving heads; music-reactive lighting and the Lighting Director; blackout, output arming and preview.",
    icon: "✺",
    Component: LaunchpadLightingHelpArticle,
  },
];

const OPEN_KEY = "dbdj.ui.helpOpenCategories";

function loadOpen(): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem(OPEN_KEY) ?? "{}") as Record<string, boolean>;
  } catch {
    return {};
  }
}

export function HelpCenter() {
  const [id, setId] = useState(() => {
    try {
      const saved = localStorage.getItem(HELP_ARTICLE_KEY);
      return HELP_ARTICLES.some((a) => a.id === saved) ? saved! : HELP_ARTICLES[0].id;
    } catch {
      return HELP_ARTICLES[0].id;
    }
  });
  const [query, setQuery] = useState("");
  /** Explicit expand/collapse choices; categories without a choice are open when they hold the current article or have articles. */
  const [open, setOpen] = useState<Record<string, boolean>>(loadOpen);
  const pick = (next: string) => {
    setId(next);
    try {
      localStorage.setItem(HELP_ARTICLE_KEY, next);
    } catch {
      /* storage unavailable */
    }
  };
  // openHelp(id) while Help is already open.
  useEffect(() => {
    const on = (e: Event) => {
      const next = (e as CustomEvent<string>).detail;
      if (HELP_ARTICLES.some((a) => a.id === next)) setId(next);
    };
    window.addEventListener("dbdj:help-article", on);
    return () => window.removeEventListener("dbdj:help-article", on);
  }, []);
  const article = HELP_ARTICLES.find((a) => a.id === id) ?? HELP_ARTICLES[0];
  const { Component } = article;
  const q = query.trim().toLowerCase();
  const matches = (a: HelpArticle) => !q || `${a.title} ${a.summary}`.toLowerCase().includes(q);
  const toggle = (cat: string, now: boolean) => {
    const next = { ...open, [cat]: !now };
    setOpen(next);
    try {
      localStorage.setItem(OPEN_KEY, JSON.stringify(next));
    } catch {
      /* storage unavailable */
    }
  };
  const shown = HELP_ARTICLES.filter(matches).length;
  return (
    <div className="help-center">
      <aside className="help-index" aria-label="Help articles">
        <h3>Help</h3>
        <p className="hint">Step-by-step guides, listed under each part of the app.</p>
        <input type="search" className="help-search" placeholder="Search guides…" aria-label="Search guides" value={query} onChange={(e) => setQuery(e.target.value)} />
        {HELP_CATEGORIES.map((cat) => {
          const all = HELP_ARTICLES.filter((a) => a.category === cat.id);
          const list = all.filter(matches);
          if (q && !list.length) return null;
          const isOpen = q ? true : (open[cat.id] ?? (all.length > 0 && (all.some((a) => a.id === article.id) || cat.id === article.category)));
          return (
            <section key={cat.id} className="help-cat">
              <button className="help-cat-head" aria-expanded={isOpen} onClick={() => toggle(cat.id, isOpen)}>
                <span className="help-cat-caret" aria-hidden>
                  {isOpen ? "▾" : "▸"}
                </span>
                <span className="help-index-icon" aria-hidden>
                  {cat.icon}
                </span>
                <b>{cat.title}</b>
                <span className="help-cat-count">{all.length}</span>
              </button>
              {isOpen &&
                (list.length ? (
                  <ul>
                    {list.map((a) => (
                      <li key={a.id}>
                        <button className={a.id === article.id ? "active" : ""} onClick={() => pick(a.id)}>
                          <span className="help-index-icon" aria-hidden>
                            {a.icon}
                          </span>
                          <span>
                            <b>
                              {a.title} {a.badge && <span className="lpad-chip ok">{a.badge}</span>}
                            </b>
                            <small>{a.summary}</small>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="hint help-cat-empty">No guides here yet.</p>
                ))}
            </section>
          );
        })}
        {q && !shown && <p className="hint">No guides match “{query}”.</p>}
      </aside>
      <div className="help-reader">
        <Component />
      </div>
    </div>
  );
}
