/** Tiny open/close channel for the package dialogs, so any panel can start an export or import without owning the dialog. */
import type { EntityRef } from "../../package/format";

export type PackageRequest = { mode: "export"; items: EntityRef[] } | { mode: "import"; path?: string } | null;
type Listener = (r: PackageRequest) => void;
const listeners = new Set<Listener>();
export const packageUi = {
  exportItems(items: EntityRef[]) { listeners.forEach((l) => l({ mode: "export", items })); },
  importPackage(path?: string) { listeners.forEach((l) => l({ mode: "import", path })); },
  close() { listeners.forEach((l) => l(null)); },
  subscribe(l: Listener) { listeners.add(l); return () => { listeners.delete(l); }; },
};
