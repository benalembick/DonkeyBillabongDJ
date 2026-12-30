// One small line icon per Lighting section, shared by the Overview links.
import type { Workspace } from "./lightingNav";

const PATHS: Record<Workspace, string> = {
  overview: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  live: "M6 4l14 8-14 8z",
  stage: "M3 20h18M5 20V9l7-5 7 5v11M9 20v-6h6v6",
  studio: "M3 6h18M3 12h18M3 18h18M7 4v4M15 10v4M10 16v4",
  dj: "M12 3a9 9 0 100 18 9 9 0 000-18zM12 10a2 2 0 100 4 2 2 0 000-4z",
  pixel: "M4 4h4v4H4zM16 4h4v4h-4zM10 10h4v4h-4zM4 16h4v4H4zM16 16h4v4h-4z",
  laser: "M3 12h6M9 12l12-7M9 12l12 7M9 12h12",
  desk: "M6 3v18M12 3v18M18 3v18M4 15h4M10 7h4M16 12h4",
  fixtures: "M8 3h8l3 8H5zM12 11v5M8 21h8M12 16v5",
  academy: "M2 9l10-5 10 5-10 5zM6 11v5c3 3 9 3 12 0v-5M22 9v6",
};

export function SectionIcon({ ws }: { ws: Workspace }) {
  return (
    <svg className={`lux-icon lux-tab-${ws}`} viewBox="0 0 24 24" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d={PATHS[ws]} />
    </svg>
  );
}
