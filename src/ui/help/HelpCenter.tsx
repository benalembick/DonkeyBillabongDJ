/**
 * Help (Tools → Help): illustrated how-to articles. Add an article by appending to HELP_ARTICLES — each is a
 * React component, so articles can show live state, link into the app ("Show me") and embed real controls.
 * Articles are listed under the app's main areas (HELP_CATEGORIES). Other screens open one with openHelp(id).
 */
import { useEffect, useState, type ComponentType } from "react";
import { LaunchpadHelpArticle } from "./LaunchpadHelpArticle";
import { LaunchpadProfilesHelpArticle } from "./LaunchpadProfilesHelpArticle";
import { LaunchpadLightingHelpArticle } from "./LaunchpadLightingHelpArticle";
import { VirtualStageHelpArticle } from "./VirtualStageHelpArticle";
import {
  LightingConsoleHelpArticle,
  LightingCreativeHelpArticle,
  LaserStudioHelpArticle,
  LightingDjHelpArticle,
  LightingFixturesHelpArticle,
  LightingPerformanceHelpArticle,
  LightingShowStudioHelpArticle,
  LightingStartHelpArticle,
} from "./LightingHelpArticles";
import { LaserQuickStartHelpArticle, LaserHardwareHelpArticle, LaserEffectsHelpArticle, LaserTimingHelpArticle, LaserDesignerHelpArticle, LaserCompatHelpArticle } from "./LaserStudioGuides";
import { HELP_ARTICLE_KEY, openHelp } from "./helpNav";
import { KaraokeHelpArticle, OnlineMediaHelpArticle } from "./OnlineMediaHelpArticles";
import { CratesHelpArticle } from "./CratesHelpArticle";
import { TrackIntelligenceHelpArticle } from "./TrackIntelligenceHelpArticle";
import { SmartCratesHelpArticle } from "./SmartCratesHelpArticle";
import { AiAssistantHelpArticle } from "./AiAssistantHelpArticle";
import { EventSetsHelpArticle } from "./EventSetsHelpArticle";
import { RemoteHelpArticle } from "./RemoteHelpArticle";
import { LiveBrowserHelpArticle } from "./LiveBrowserHelpArticle";
import { AdvancedSearchHelpArticle } from "./AdvancedSearchHelpArticle";
import { AiSetStudioHelpArticle } from "./AiSetStudioHelpArticle";
import { AutoDjHelpArticle } from "./AutoDjHelpArticle";
import { VdjGettingStartedHelpArticle, VdjMusicalResponseHelpArticle, VdjAudienceOutputHelpArticle } from "./VdjStudioGuides";
import "./help.css";

export { openHelp };

/** The app's main navigation areas, in menu order. An article lists under the category it belongs to. */
export const HELP_CATEGORIES = [
  { id: "library", title: "Music Library", icon: "▣" },
  { id: "deck", title: "DJ Deck", icon: "◎" },
  { id: "mashups", title: "Mashup Projects", icon: "⚡" },
  { id: "setstudio", title: "AI Set Studio", icon: "↗" },
  { id: "production", title: "Production Studio", icon: "▮" },
  { id: "learn", title: "Learn", icon: "◉" },
  { id: "sources", title: "Audio Sources", icon: "↓" },
  { id: "lighting", title: "Lighting", icon: "☀" },
  { id: "vdj", title: "VDJ Studio", icon: "◈" },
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
  { id:"auto-dj-prepared",category:"deck",title:"Auto DJ and Prepared Stage Sets",summary:"Run normal playlists or an explicitly validated event-stage sequence with queue locking and current restriction checks.",icon:"↝",badge:"New",Component:AutoDjHelpArticle },
  {
    id: "ai-set-studio",
    category: "setstudio",
    title: "Using AI Set Studio",
    summary: "Plan and improve sets, generate hot cues, prepare transitions and Blend Groups, analyse your library, and hand off to Auto DJ or lighting.",
    icon: "∿",
    badge: "New",
    Component: AiSetStudioHelpArticle,
  },
  {
    id: "remote",
    category: "library",
    title: "Remote: control from a phone",
    summary: "Pair an iPhone, iPad or Android over your local network to run decks, mixer, library and Auto DJ. Off by default.",
    icon: "📱",
    badge: "New",
    Component: RemoteHelpArticle,
  },
  {
    id: "event-sets",
    category: "library",
    title: "Event Sets and Energy Journeys",
    summary: "Plan a performance: stages, an editable energy journey, pools, restrictions, requests and readiness — nothing plays automatically.",
    icon: "∿",
    badge: "New",
    Component: EventSetsHelpArticle,
  },
  {
    id: "live-performance",
    category: "library",
    title: "Live Performance Browser",
    summary: "Find the right next track fast: quick actions, reference deck, explained recommendations, played tracking and live requests — advisory only.",
    icon: "◉",
    badge: "New",
    Component: LiveBrowserHelpArticle,
  },
  {
    id: "ai-assistant",
    category: "library",
    title: "AI Library Assistant",
    summary: "Find gaps, review suggestions, ask in plain English and plan crates — you approve everything, and it works offline.",
    icon: "✦",
    badge: "New",
    Component: AiAssistantHelpArticle,
  },
  {
    id: "smart-crates",
    category: "library",
    title: "Understanding Smart Crates",
    summary: "Rule-based crates that keep themselves up to date: templates, AND/OR rules, energy filters, overrides and dependencies.",
    icon: "⚡",
    badge: "New",
    Component: SmartCratesHelpArticle,
  },
  {
    id: "advanced-search",
    category: "library",
    title: "Advanced search and saved searches",
    summary: "Filters, chips, search scope, saved searches and finding tracks that match a deck’s BPM and key.",
    icon: "⌕",
    badge: "New",
    Component: AdvancedSearchHelpArticle,
  },
  {
    id: "track-intelligence",
    category: "library",
    title: "Track intelligence and review",
    summary: "Rate energy, apply category tags, bulk edit metadata, and work through review queues without changing audio files.",
    icon: "◇",
    badge: "New",
    Component: TrackIntelligenceHelpArticle,
  },
  {
    id: "crates-start",
    category: "library",
    title: "Getting started with crates",
    summary: "Create nested folders and virtual crates, add tracks safely, prepare a queue, and convert crates to playlists.",
    icon: "▣",
    badge: "New",
    Component: CratesHelpArticle,
  },
  {
    id: "launchpad",
    category: "deck",
    title: "Using your Launchpad",
    summary: "Connect a Launchpad MK2, change profiles, play hot cues, samples and stems, and mix on the pads.",
    icon: "▦",
    Component: LaunchpadHelpArticle,
  },
  {
    id: "launchpad-profiles",
    category: "deck",
    title: "Launchpad profile guides",
    summary: "A guide and pad map for every Launchpad profile — DJ, stems, mixers, Live Performance FX, lighting — chosen from a list.",
    icon: "▦",
    badge: "New",
    Component: LaunchpadProfilesHelpArticle,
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
    id: "laser-getting-started",
    category: "lighting",
    title: "Getting Started with Laser Studio",
    summary: "Virtual-only laser pattern library, preview and connectivity diagnostics — and why no laser is ever switched on by this release.",
    icon: "✦",
    badge: "New",
    Component: LaserStudioHelpArticle,
  },
  { id: "laser-quick-start", category: "lighting", title: "Laser Studio quick start", summary: "Make an effect, animate it, rehearse it to music and build a first show — all virtual.", icon: "✦", badge: "New", Component: LaserQuickStartHelpArticle },
  { id: "laser-hardware", category: "lighting", title: "Laser hardware, readiness and verification", summary: "What connected means, the four readiness tracks, verification records and diagnostics.", icon: "⌁", Component: LaserHardwareHelpArticle },
  { id: "laser-effects", category: "lighting", title: "Building laser effects", summary: "Presets, animation layers, keyframes and curves, the effect library and animated thumbnails.", icon: "◎", badge: "New", Component: LaserEffectsHelpArticle },
  { id: "laser-timing-music", category: "lighting", title: "Musical timing and rehearsal", summary: "Beats, bars and phrases, tempo sources, speakers-only rehearsal and Virtual Stage preview.", icon: "♪", badge: "New", Component: LaserTimingHelpArticle },
  { id: "laser-designer", category: "lighting", title: "The Laser Show Designer", summary: "Timeline editing, songs by content identity, blackouts, saving and reusing shows.", icon: "▤", badge: "New", Component: LaserDesignerHelpArticle },
  { id: "laser-compat", category: "lighting", title: "Laser compatibility and troubleshooting", summary: "What the compatibility chip means, the five-part show report and common fixes.", icon: "✓", Component: LaserCompatHelpArticle },
  {
    id: "launchpad-lighting",
    category: "lighting",
    title: "Lighting with your Launchpad",
    summary: "Colours, groups, levels, scenes, effects and moving heads; music-reactive lighting and the Lighting Director; blackout, output arming and preview.",
    icon: "✺",
    Component: LaunchpadLightingHelpArticle,
  },
  { id: "online-media", category: "sources", title: "Online Media Studio", summary: "Import online audio and video you may use, manage downloads, cut clips and samples, record live streams and watch channels.", icon: "☁", badge: "New", Component: OnlineMediaHelpArticle },
  { id: "karaoke", category: "vdj", title: "Karaoke with timed lyrics", summary: "Get lyrics from subtitles or a file and show them over the visuals on the audience screen.", icon: "♪", badge: "New", Component: KaraokeHelpArticle },
  { id: "vdj-start", category: "vdj", title: "Getting started with VDJ Studio", summary: "Open it, restore visuals, pick a look, quality and safety, and read the status line.", icon: "◈", badge: "New", Component: VdjGettingStartedHelpArticle },
  { id: "vdj-response", category: "vdj", title: "Musical response and sensitivity", summary: "Automatic sensitivity, response styles, quiet music versus silence, and older saved presets.", icon: "♫", Component: VdjMusicalResponseHelpArticle },
  { id: "vdj-audience", category: "vdj", title: "Audience output: TV or projector", summary: "Connect, choose and identify a display, fit and quality, blackout and Restore, and what to do if it disconnects.", icon: "▭", badge: "New", Component: VdjAudienceOutputHelpArticle },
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
