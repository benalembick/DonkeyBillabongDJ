/** Open Tools → Help at an article from any screen (kept apart from HelpCenter so articles can link to each other). */
export const HELP_ARTICLE_KEY = "dbdj.ui.helpArticle";

export function openHelp(articleId: string): void {
  try {
    localStorage.setItem(HELP_ARTICLE_KEY, articleId);
  } catch {
    /* storage unavailable */
  }
  window.dispatchEvent(new CustomEvent("dbdj:help-article", { detail: articleId }));
  window.dispatchEvent(new CustomEvent("dbdj:open-tool", { detail: "Help" }));
}

/** Launchpad profile guides: which profile's guide the article shows (also remembered between visits). */
export const HELP_LAUNCHPAD_PROFILE_KEY = "dbdj.ui.helpLaunchpadProfile";
export const HELP_LAUNCHPAD_PROFILES_ARTICLE = "launchpad-profiles";

/** Open Tools → Help at the guide for one Launchpad profile (from the Launchpad page, its popup or the general guide). */
export function openProfileHelp(profileId: string): void {
  try {
    localStorage.setItem(HELP_LAUNCHPAD_PROFILE_KEY, profileId);
  } catch {
    /* storage unavailable */
  }
  window.dispatchEvent(new CustomEvent("dbdj:help-launchpad-profile", { detail: profileId }));
  openHelp(HELP_LAUNCHPAD_PROFILES_ARTICLE);
}
