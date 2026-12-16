/** Top-bar Remote Access indicator: shown only while Remote Access is on (or has an error). Click opens the panel. */
import { useRemoteStatus } from "./useRemote";

export function RemoteStatusBadge({ onOpen }: { onOpen: () => void }) {
  const st = useRemoteStatus();
  if (!st || (!st.running && !st.error)) return null;
  const n = st.clients.length;
  const title = `Remote Access${st.url ? ` — ${st.url}` : ""}\n${n} device${n === 1 ? "" : "s"} connected${st.locked ? "\nRemote control is LOCKED" : ""}\nClick to manage`;
  if (st.error && !st.running) return <button className="status warn" title={title + "\n" + st.error} onClick={onOpen}>▲ Remote — not running</button>;
  if (st.locked) return <button className="status warn" title={title} onClick={onOpen}>● Remote — locked · {n}</button>;
  if (st.approvals.length) return <button className="status warn" title={title} onClick={onOpen}>▲ Remote — {st.approvals.length} waiting</button>;
  return <button className="status remote-on" title={title} onClick={onOpen}>● Remote — {n} device{n === 1 ? "" : "s"}</button>;
}
