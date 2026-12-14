/** Small shared pieces for the assistant panels. */
import { useMemo } from "react";
import { STRENGTH_LABEL, type Strength } from "../../library/assistant/types";
import { useApp, useLibraryState } from "../context";
import { ArtTile } from "../ArtTile";
import { formatDuration } from "./PreparationQueue";

export function StrengthBadge({ strength }: { strength: Strength }) {
  return <span className={`ai-strength ai-strength-${strength}`} title="How well the evidence supports this. It is not a probability.">{STRENGTH_LABEL[strength]}</span>;
}

/** Compact, capped track list used by dashboard drill-downs and search results. Rows are plain DOM; the cap keeps it fast on huge libraries. */
export function TrackList({ refs, limit = 200, extra }: { refs: readonly string[]; limit?: number; extra?: (ref: string) => React.ReactNode }) {
  const app = useApp(), { tracks } = useLibraryState();
  const rows = useMemo(() => refs.slice(0, limit).map((r) => app.library.getByRef(r)).filter((t): t is NonNullable<typeof t> => !!t), [refs, limit, tracks, app.library]); // eslint-disable-line react-hooks/exhaustive-deps
  const intel = app.trackIntelligence.getState().records;
  return (
    <div className="ai-tracklist" role="table" aria-label="Tracks">
      {rows.map((t) => { const r = intel[t.ref]; return (
        <div className="ai-trow" role="row" key={t.ref}>
          <ArtTile track={t} size={20} />
          <span className="ai-tt" title={t.title}>{t.title}</span><span className="ai-ta" title={t.artist}>{t.artist}</span>
          <span className="ai-tg">{r?.genre ?? t.genre ?? "—"}</span><span className="ai-ty">{r?.year ?? t.year ?? "—"}</span>
          <span className="ai-te" title="DJ energy (your rating, else the audio estimate)">{r?.energy ?? (typeof t.energy === "number" ? `~${Math.round(t.energy)}` : "—")}</span>
          <span className="ai-tb">{t.bpm ? Math.round(t.bpm) : "—"}</span><span className="ai-td">{t.durationMs ? formatDuration(t.durationMs) : ""}</span>
          {extra?.(t.ref)}
        </div>
      ); })}
      {refs.length > limit && <div className="hint ai-more">Showing the first {limit.toLocaleString()} of {refs.length.toLocaleString()} tracks.</div>}
      {!refs.length && <div className="hint ai-more">No tracks.</div>}
    </div>
  );
}

export const pct = (n: number, total: number) => (total ? Math.round((n / total) * 100) : 0);
