/** Library tab: all tracks, or browse collections (R2.3). The back stack keeps the collection context while you move around. */
import { useState } from "react";
import { useCan } from "./ui";
import { EmptyState } from "./LibraryParts";
import { TrackBrowser } from "./TrackBrowser";
import { CollectionsHome, CollectionView } from "./Collections";

export function Library({ onGoDecks }: { onGoDecks: () => void }) {
  const canBrowse = useCan("library.browse");
  const canCollections = useCan("collections.browse");
  const [mode, setMode] = useState<"tracks" | "collections">("tracks");
  const [stack, setStack] = useState<string[]>([]);
  if (!canBrowse && !canCollections) return <EmptyState title="This device is not allowed to browse the library." />;
  const m = canBrowse ? mode : "collections";
  const cur = stack[stack.length - 1];
  return (
    <div className="library-root">
      {canBrowse && canCollections && (
        <div className="seg" role="tablist" aria-label="Library view">
          <button role="tab" aria-selected={m === "tracks"} className={m === "tracks" ? "on" : ""} onClick={() => setMode("tracks")}>All tracks</button>
          <button role="tab" aria-selected={m === "collections"} className={m === "collections" ? "on" : ""} onClick={() => setMode("collections")}>Collections</button>
        </div>
      )}
      {m === "tracks" && canBrowse && <TrackBrowser onGoDecks={onGoDecks} />}
      {m === "collections" && (cur
        ? <CollectionView key={cur} id={cur} onOpen={(id) => setStack((s) => [...s, id])} onBack={() => setStack((s) => s.slice(0, -1))} onGoDecks={onGoDecks} />
        : <CollectionsHome onOpen={(id) => setStack([id])} />)}
    </div>
  );
}
