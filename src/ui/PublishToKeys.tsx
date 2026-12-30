import { useState } from "react";
import { useApp } from "./context";
import { PUBLISH_KINDS, type PublishKind } from "../performance-keys/record/production";

/** Studio → Live: send the selected clip or synth track to Performance Keys. */
export function PublishToKeys({ clipId, clipType, trackId, synth }: { clipId: string | null; clipType: "audio" | "midi" | null; trackId: string | null; synth: boolean }) {
  const { publishToKeys } = useApp();
  const kinds = PUBLISH_KINDS.filter((k) => (k.from === "midi" && clipType === "midi") || (k.from === "audio" && clipType === "audio") || (k.from === "synth" && synth));
  const [kind, setKind] = useState<PublishKind | "">(""); const [msg, setMsg] = useState(""); const [busy, setBusy] = useState(false);
  if (!kinds.length) return null;
  const chosen = kinds.find((k) => k.id === kind) ?? kinds[0]!;
  return (
    <section className="ps-publish" aria-label="Publish to Performance Keys">
      <h3>PERFORMANCE KEYS</h3>
      <label>Publish as <select value={chosen.id} onChange={(e) => setKind(e.target.value as PublishKind)}>{kinds.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}</select></label>
      <button disabled={busy} onClick={async () => { setBusy(true); const r = await publishToKeys({ kind: chosen.id, clipId: clipId ?? undefined, trackId: trackId ?? undefined }); setMsg(r.message); setBusy(false); }}>PUBLISH TO PERFORMANCE KEYS</button>
      {msg && <small role="status" className="ps-hint">{msg}</small>}
    </section>
  );
}
