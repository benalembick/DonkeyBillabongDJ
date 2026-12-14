import { useApp } from "../context";
import type { EntityRef } from "../../package/format";
import { packageUi } from "./packageUi";

/** "Export as package…" for any exportable item. Renders nothing in the browser build, where packages aren't available. */
export function ExportPackageButton({ items, className, label = "Package…", title = "Save this, with its music and everything the app knows about the tracks, as one file you can import on another Windows or Mac computer" }: { items: EntityRef[]; className?: string; label?: string; title?: string }) {
  const app = useApp();
  if (!app.packages.available) return null;
  return <button className={className} title={title} onClick={() => packageUi.exportItems(items)}>{label}</button>;
}
export function ImportPackageButton({ className, label = "Import package…" }: { className?: string; label?: string }) {
  const app = useApp();
  if (!app.packages.available) return null;
  return <button className={className} title="Import a package made on another computer: its music, crates, playlists, sets and track details" onClick={() => packageUi.importPackage()}>{label}</button>;
}
