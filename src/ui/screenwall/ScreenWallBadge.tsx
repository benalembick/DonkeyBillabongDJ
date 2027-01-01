/** Shown in the header only while screens can join, so an open wall is never forgotten. */
import { useScreenWall } from "./ScreenWallPanel";

export function ScreenWallBadge({ onOpen }: { onOpen: () => void }) {
  const { status } = useScreenWall();
  if (!status?.running) return null;
  const n = status.screens.filter((s) => s.connected && !s.simulated).length;
  return <button type="button" className="status ok" title="Screen Wall is open to devices on your network" onClick={onOpen}>▦ Screen Wall · {n}</button>;
}
