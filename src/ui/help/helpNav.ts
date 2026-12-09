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
