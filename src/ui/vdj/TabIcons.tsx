/** Small line icons for the VDJ Studio main tabs. Decorative (the label carries the meaning), so aria-hidden. */
const P: Record<string, string[]> = {
  visuals: ["M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z", "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z"],
  controls: ["M4 6h10", "M18 6h2", "M4 12h2", "M10 12h10", "M4 18h12", "M20 18h0", "M16 3v6", "M8 9v6", "M18 15v6"],
  library: ["M5 4v16", "M10 4v16", "M15 5l4 14", "M3 20h18"],
  layers: ["M12 3l9 5-9 5-9-5 9-5z", "M3 13l9 5 9-5", "M3 17.5l9 5 9-5"],
  show: ["M3 5h18v14H3z", "M3 9h18", "M8 5v4", "M13 5v4", "M7 14h4", "M13 14h4"],
  unified: ["M12 3v4", "M12 17v4", "M3 12h4", "M17 12h4", "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z", "M5.6 5.6l2.8 2.8", "M15.6 15.6l2.8 2.8", "M18.4 5.6l-2.8 2.8", "M8.4 15.6l-2.8 2.8"],
  perform: ["M13 2L4 14h7l-1 8 9-12h-7l1-8z"],
  media: ["M3 5h18v14H3z", "M10 9l5 3-5 3V9z"],
  karaoke: ["M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z", "M5 11a7 7 0 0 0 14 0", "M12 18v3", "M8 21h8"],
  output: ["M3 4h18v12H3z", "M8 20h8", "M12 16v4"],
};
export function TabIcon({ id }: { id: string }) {
  const d = P[id]; if (!d) return null;
  return <svg className="vdj-tabico" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{d.map((x, i) => <path key={i} d={x} />)}</svg>;
}
