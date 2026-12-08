/**
 * Help (Tools → Help): illustrated how-to articles. Add an article by appending to HELP_ARTICLES — each is a
 * React component, so articles can show live state, link into the app ("Show me") and embed real controls.
 * Other screens open an article with openHelp(id).
 */
import { useEffect, useState, type ComponentType } from "react";
import { LaunchpadHelpArticle } from "./LaunchpadHelpArticle";
import { LaunchpadLightingHelpArticle } from "./LaunchpadLightingHelpArticle";
import "./help.css";

export interface HelpArticle {
  id: string;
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
    title: "Using your Launchpad",
    summary: "Connect a Launchpad MK2, change profiles, play hot cues, samples and stems, and mix on the pads.",
    icon: "▦",
    Component: LaunchpadHelpArticle,
  },
  {
    id: "launchpad-lighting",
    title: "Lighting with your Launchpad",
    summary: "Colours, groups, levels, scenes, effects and moving heads; music-reactive lighting and the Lighting Director; blackout, output arming and preview.",
    icon: "✺",
    badge: "New",
    Component: LaunchpadLightingHelpArticle,
  },
];

const ARTICLE_KEY = "dbdj.ui.helpArticle";

/** Open Tools → Help at an article (from any screen). */
export function openHelp(articleId: string): void {
  try {
    localStorage.setItem(ARTICLE_KEY, articleId);
  } catch {
    /* storage unavailable */
  }
  window.dispatchEvent(new CustomEvent("dbdj:help-article", { detail: articleId }));
  window.dispatchEvent(new CustomEvent("dbdj:open-tool", { detail: "Help" }));
}

export function HelpCenter() {
  const [id, setId] = useState(() => {
    try {
      const saved = localStorage.getItem(ARTICLE_KEY);
      return HELP_ARTICLES.some((a) => a.id === saved) ? saved! : HELP_ARTICLES[0].id;
    } catch {
      return HELP_ARTICLES[0].id;
    }
  });
  const pick = (next: string) => {
    setId(next);
    try {
      localStorage.setItem(ARTICLE_KEY, next);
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
  return (
    <div className="help-center">
      <aside className="help-index" aria-label="Help articles">
        <h3>Help</h3>
        <p className="hint">Step-by-step guides with pictures.</p>
        <ul>
          {HELP_ARTICLES.map((a) => (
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
        <p className="hint">More guides will appear here.</p>
      </aside>
      <div className="help-reader">
        <Component />
      </div>
    </div>
  );
}
