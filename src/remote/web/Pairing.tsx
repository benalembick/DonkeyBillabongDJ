import { useState } from "react";
import { useClient, useRemote } from "./ui";

function guessName(): string {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "iPad";
  if (/Android/.test(ua)) return "Android";
  if (/Windows/.test(ua)) return "Windows PC";
  if (/Macintosh/.test(ua)) return "Mac";
  return "Remote";
}

export function Pairing() {
  const c = useClient();
  const s = useRemote();
  const challenge = new URLSearchParams(location.search).get("c") ?? undefined;
  const [pin, setPin] = useState("");
  const [name, setName] = useState(guessName());
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState(false);

  const submit = async () => {
    setBusy(true); setErr(null);
    const r = await c.pair(pin.replace(/\s/g, ""), name, challenge);
    setBusy(false);
    if (!r.ok) setErr(r.error ?? "Pairing failed");
    else history.replaceState(null, "", location.pathname);
  };
  const ask = async () => { setWaiting(true); setErr(null); const r = await c.requestApproval(name); setWaiting(false); if (!r.ok) setErr(r.error ?? "Not approved"); };

  return (
    <main className="pair">
      <img src="./icon-256.png" alt="" width={72} height={72} className="logo" />
      <h1>DonkeyBillabongDJ Remote</h1>
      {s.notice && <p className="notice" role="alert">{s.notice}</p>}
      <p className="muted">Enter the 6-digit PIN shown on the DJ computer (Settings → Remote & network → Mobile remote → Pair a new device).</p>
      <label>This device
        <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} autoComplete="off" />
      </label>
      <label>Pairing PIN
        <input className="pin" inputMode="numeric" pattern="[0-9]*" autoComplete="one-time-code" maxLength={7} placeholder="000 000" value={pin}
          onChange={(e) => setPin(e.target.value.replace(/[^\d ]/g, ""))} onKeyDown={(e) => { if (e.key === "Enter" && pin.replace(/\s/g, "").length === 6) void submit(); }} />
      </label>
      {err && <p className="error" role="alert">{err}</p>}
      <button className="primary" disabled={busy || pin.replace(/\s/g, "").length !== 6} onClick={() => void submit()}>{busy ? "Pairing…" : "Pair"}</button>
      <button className="ghost" disabled={waiting} onClick={() => void ask()}>{waiting ? "Waiting for the host to approve…" : "No PIN? Ask the host to approve"}</button>
      <p className="muted small">This connection is plain HTTP on your local network. Only pair on a network you trust.</p>
    </main>
  );
}
