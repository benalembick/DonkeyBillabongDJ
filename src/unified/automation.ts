/**
 * Intelligent scene selection (pure, explainable). Ranks the operator's own combined scenes against the current music
 * (energy, trend, detected section) and recent history, and says WHY. It only ever chooses among scenes the operator
 * saved; it invents no looks, and every scene must still be usable (its visual / lighting scene must exist).
 */
export type AutomationMode = "off" | "suggest" | "assisted" | "automatic";
export type Boundary = "bar" | "phrase" | "section";
export interface AutomationConfig { mode: AutomationMode; boundary: Boundary; /** Seconds a manual action pauses automation (0 = until you resume). */ overrideS: number; /** Scenes not repeated until this many others have played. */ avoid: number; /** Scenes must score at least this to be chosen. */ minScore: number }
export const DEFAULT_AUTOMATION: AutomationConfig = { mode: "off", boundary: "phrase", overrideS: 30, avoid: 3, minScore: 0.35 };

export interface MusicContext { energy: number; trend: "building" | "steady" | "falling"; section: string | null; confidence: number }
export interface Candidate { id: string; name: string; energy: number | null; tags: string[]; favourite: boolean; usable: string | null }
export interface Ranked { id: string; name: string; score: number; reasons: string[]; excluded: string | null }

const clamp01 = (v: number): number => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));
const SECTION_TAGS: Record<string, string[]> = { drop: ["drop", "peak", "high"], build: ["build", "rise"], breakdown: ["breakdown", "calm", "low"], chorus: ["chorus", "high"], verse: ["verse", "mid"], intro: ["intro", "calm"], outro: ["outro", "calm"], bridge: ["bridge"] };
const TREND_TAGS: Record<MusicContext["trend"], string[]> = { building: ["build", "rise"], falling: ["calm", "fall"], steady: [] };

export function sanitiseAutomation(x: unknown): AutomationConfig {
  const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>; const n = (v: unknown, d: number, lo: number, hi: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
  return {
    mode: o.mode === "suggest" || o.mode === "assisted" || o.mode === "automatic" ? o.mode : "off",   // a restart never resumes automatic mode: see UnifiedControl.load
    boundary: o.boundary === "bar" || o.boundary === "section" ? o.boundary : "phrase", overrideS: Math.round(n(o.overrideS, 30, 0, 600)), avoid: Math.round(n(o.avoid, 3, 0, 20)), minScore: n(o.minScore, 0.35, 0, 1),
  };
}

export function rank(cands: readonly Candidate[], ctx: MusicContext, recent: readonly string[], cfg: Pick<AutomationConfig, "avoid">): Ranked[] {
  const out: Ranked[] = [];
  for (const c of cands) {
    if (c.usable) { out.push({ id: c.id, name: c.name, score: 0, reasons: [], excluded: c.usable }); continue; }
    const reasons: string[] = []; let score = 0.5;
    if (c.energy !== null) {
      const d = Math.abs(c.energy - ctx.energy); score = 0.75 * (1 - d); reasons.push(`energy ${Math.round(c.energy * 100)}% vs music ${Math.round(ctx.energy * 100)}% (${d < 0.15 ? "close match" : d < 0.35 ? "near" : "far"})`);
    } else { score = 0.4; reasons.push("no energy set on the scene (neutral)"); }
    const tags = c.tags.map((t) => t.toLowerCase());
    const st = ctx.section ? SECTION_TAGS[ctx.section.toLowerCase()] ?? [ctx.section.toLowerCase()] : [];
    const sh = st.filter((t) => tags.includes(t)); if (sh.length) { score += 0.25; reasons.push(`tagged “${sh[0]}” for the ${ctx.section} section`); }
    const th = TREND_TAGS[ctx.trend].filter((t) => tags.includes(t)); if (th.length) { score += 0.12; reasons.push(`tagged “${th[0]}” while energy is ${ctx.trend}`); }
    if (c.favourite) { score += 0.05; reasons.push("favourite"); }
    const idx = recent.lastIndexOf(c.id);
    if (idx >= 0) { const since = recent.length - 1 - idx; if (since < cfg.avoid) { score -= 0.6; reasons.push(`played ${since === 0 ? "last" : since + 1 + " scenes ago"}: avoided to prevent repeats`); } }
    score *= 0.6 + 0.4 * clamp01(ctx.confidence); if (ctx.confidence < 0.5) reasons.push("music analysis confidence is low");
    out.push({ id: c.id, name: c.name, score: Math.round(clamp01(score) * 1000) / 1000, reasons, excluded: null });
  }
  return out.sort((a, b) => Number(a.excluded !== null) - Number(b.excluded !== null) || b.score - a.score);
}

export function explain(r: Ranked | undefined, ctx: MusicContext): string {
  if (!r) return "No scene is usable for automation.";
  return `${r.name}: score ${Math.round(r.score * 100)}%. Music: ${Math.round(ctx.energy * 100)}% energy, ${ctx.trend}${ctx.section ? ", " + ctx.section : ""}. ${r.reasons.join("; ")}.`;
}
