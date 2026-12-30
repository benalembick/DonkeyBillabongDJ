// Art-Net connection monitor: is the node answering, what is being sent and received. Read-only.
import { useEffect, useState, type ReactNode } from "react";
import type { LightingService } from "../../lighting/LightingService";
import { channelMap } from "../../lighting/fixtures";
import type { NetInfo, UniverseIo } from "../../lighting/io";

const ago = (at: number) => {
  const s = Math.max(0, Math.round((Date.now() - at) / 1000));
  return s < 2 ? "just now" : s < 120 ? `${s} s ago` : `${Math.round(s / 60)} min ago`;
};

/** The checks that got an answer, by name. ARP is left out: its entry can outlive the device. */
export const reached = (net: NetInfo): string => {
  const by = [net.nodes.some((n) => n.online) && "Art-Net reply", net.reach?.ping.ok && "ping", net.reach?.web.answered && "web page"];
  return by.filter(Boolean).join(", ");
};

/** A node's address as a link to its settings page (opens in the default browser). Broadcast addresses have no page. */
function NodeAddress({ host }: { host: string }) {
  if (host.endsWith(".255")) return <>{host}</>;
  return (
    <a className="lux-nodelink" href={`http://${host}/`} title="Open this node's settings page in your web browser">
      {host} ↗
    </a>
  );
}

function NodeChecks({ net }: { net: NetInfo }) {
  const r = net.reach;
  const node = net.nodes.find((n) => n.online);
  const by = reached(net);
  const rows: [name: string, ok: boolean | null, result: string][] = [
    ["Art-Net discovery (ArtPoll)", node ? true : false, node ? `${node.name} replied` : "No reply (many nodes never do)"],
  ];
  if (r) {
    rows.push(
      ["Ping (ICMP)", r.ping.ok, r.ping.ok ? `Replied in ${r.ping.ms} ms` : "No reply"],
      ["Web page (HTTP)", r.web.answered, r.web.ok ? `Answered${r.web.status ? ` ${r.web.status}` : ""} in ${r.web.ms} ms` : r.web.answered ? "Refused: no web page, but a device is there" : "No answer"],
      ["MAC address (ARP table)", r.mac ? true : null, r.mac ?? "Not listed"],
    );
  }
  return (
    <>
      {(r || node) && (
        <p className={`lux-art-state ${by ? "ok" : "bad"}`}>
          <i /> {by ? "Online" : "Not reachable"}
          <small>{by ? `confirmed by ${by}` : "Check it is powered, on the same network, and that the address is right."}</small>
        </p>
      )}
      <ul className="lux-art-checks">
        {rows.map(([name, ok, result]) => (
          <li key={name} className={ok === null ? "none" : ok ? "ok" : "bad"}>
            <i aria-hidden>{ok === null ? "–" : ok ? "✓" : "✕"}</i>
            <span>{name}</span>
            <small>{result}</small>
          </li>
        ))}
      </ul>
      <p className="hint">{r ? `Last checked ${ago(r.at)}, repeated every 10 seconds.` : net.host.endsWith(".255") ? "Sending to everyone on the network. Enter the node's own IP address to run ping, web page and ARP checks." : "Running the ping, web page and ARP checks…"}</p>
    </>
  );
}

function Traffic({ l, io, children }: { l: LightingService; io: UniverseIo; children?: ReactNode }) {
  const net = l.statusOf(io.universe).net!;
  const above = l.monitorFrames(io.universe).sent?.reduce((n, v) => n + (v > 0 ? 1 : 0), 0) ?? 0;
  return (
    <section>
      <h5>Traffic</h5>
      <dl>
        {io.output === "artnet" && (
          <>
            <dt>Sending</dt>
            <dd>
              <b>{net.sentPerSec}</b> packets a second{net.lastSentAt ? ` · last ${ago(net.lastSentAt)}` : " · nothing sent yet"}
            </dd>
            <dt>Channels above zero</dt>
            <dd>{above}</dd>
          </>
        )}
        <dt>Receiving</dt>
        <dd>{io.input !== "artnet" ? "Input is off" : net.receivedPerSec ? `${net.receivedPerSec} packets a second from ${net.receivedFrom}` : "Nothing arriving"}</dd>
      </dl>
      {!l.isArmed() && io.output === "artnet" && <p className="hint">Output is disarmed: no new lighting data is sent.</p>}
      {net.sendError && <p className="warn">Send failed: {net.sendError}</p>}
      {children}
    </section>
  );
}

/** The same facts in a few lines, for the Outputs box on the Overview. */
export function ArtNetCompact({ l, io }: { l: LightingService; io: UniverseIo }) {
  const net = l.statusOf(io.universe).net;
  if (!net) return <p className="hint">Waiting for the connection monitor. If this stays here, restart the app.</p>;
  const r = net.reach;
  const node = net.nodes.find((n) => n.online);
  const by = reached(net);
  const above = l.monitorFrames(io.universe).sent?.reduce((n, v) => n + (v > 0 ? 1 : 0), 0) ?? 0;
  const checks: [name: string, ok: boolean, value: string][] = [["ArtPoll", !!node, node ? "replied" : "no reply"]];
  if (r)
    checks.push(
      ["Ping", r.ping.ok, r.ping.ok ? `${r.ping.ms} ms` : "no reply"],
      ["Web page", r.web.answered, r.web.ok ? `${r.web.ms} ms` : r.web.answered ? "refused" : "no answer"],
    );
  return (
    <div className="lux-artc">
      <p className={`lux-art-state ${by ? "ok" : r ? "bad" : "wait"}`}>
        <i /> {by ? "Online" : r ? "Not reachable" : "No reply yet"}
        <small><NodeAddress host={net.host} /></small>
      </p>
      <ul>
        {checks.map(([name, ok, value]) => (
          <li key={name} className={ok ? "ok" : "bad"}>
            <b aria-hidden>{ok ? "✓" : "✕"}</b> {name} <small>{value}</small>
          </li>
        ))}
      </ul>
      <dl>
        {r?.mac && (
          <>
            <dt>MAC</dt>
            <dd>{r.mac}</dd>
          </>
        )}
        <dt>Sending</dt>
        <dd>{l.isArmed() ? `${net.sentPerSec} packets/s · ${above} channel(s) above zero` : "Nothing (disarmed)"}</dd>
        <dt>Receiving</dt>
        <dd>{io.input !== "artnet" ? "Input is off" : net.receivedPerSec ? `${net.receivedPerSec} packets/s from ${net.receivedFrom}` : "Nothing arriving"}</dd>
        {r && (
          <>
            <dt>Checked</dt>
            <dd>{ago(r.at)}</dd>
          </>
        )}
      </dl>
      {net.sendError && <p className="warn">Send failed: {net.sendError}</p>}
    </div>
  );
}

export function ArtNetMonitor({ l, io }: { l: LightingService; io: UniverseIo }) {
  const [open, setOpen] = useState(false);
  const [side, setSide] = useState<"sent" | "received">("sent");
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), open ? 200 : 1000);
    return () => clearInterval(t);
  }, [open]);
  const net = l.statusOf(io.universe).net;
  if (!net) return <p className="hint">Waiting for the connection monitor. If this stays here, restart the app.</p>;
  const frames = l.monitorFrames(io.universe);
  const data = side === "sent" ? frames.sent : frames.received;
  const map = open ? channelMap(l.defs, l.getConfig().fixtures, io.universe) : [];

  return (
    <div className="lux-art">
      <div className="lux-art-cols">
        {io.output === "artnet" && (
          <section>
            <h5>Node at <NodeAddress host={net.host} /></h5>
            <NodeChecks net={net} />
            {reached(net) && <p className="hint">These checks show the device is on the network; they do not prove your lights received anything.</p>}
            {net.nodes.map((n) => {
              const ports = n.outputs?.map((o) => o.portAddress) ?? [];
              return (
                <div key={n.ip}>
                  <p className={`lux-art-state ${n.online ? "ok" : "bad"}`}>
                    <i /> {n.online ? "Online" : "Stopped answering"} <b>{n.name}</b>
                  </p>
                  <dl>
                    <dt>IP address</dt>
                    <dd>{n.ip}</dd>
                    {n.mac && (
                      <>
                        <dt>MAC address</dt>
                        <dd>{n.mac}</dd>
                      </>
                    )}
                    <dt>Last reply</dt>
                    <dd>
                      {ago(n.lastReplyAt)}
                      {n.online && n.replyMs !== undefined ? ` (${n.replyMs} ms)` : ""}
                    </dd>
                    {ports.length > 0 && (
                      <>
                        <dt>Listens to</dt>
                        <dd>
                          Art-Net universe {ports.join(", ")}
                          {n.outputs!.some((o) => o.active) ? " · reports DMX output active" : ""}
                        </dd>
                      </>
                    )}
                    {n.report && (
                      <>
                        <dt>Node report</dt>
                        <dd>{n.report}</dd>
                      </>
                    )}
                  </dl>
                  {ports.length > 0 && !ports.includes(io.artnet.portAddress) && (
                    <p className="warn">
                      You are sending to universe {io.artnet.portAddress}, but this node listens to {ports.join(", ")}.
                    </p>
                  )}
                </div>
              );
            })}
          </section>
        )}
        <Traffic l={l} io={io}>
          <button onClick={() => setOpen((o) => !o)} aria-expanded={open}>
            {open ? "Hide channel values" : "Show channel values"}
          </button>
        </Traffic>
      </div>
      {open && (
        <div className="lux-art-data">
          <div className="lux-art-side" role="group" aria-label="Which data">
            <button className={side === "sent" ? "active" : ""} onClick={() => setSide("sent")}>Sent</button>
            <button className={side === "received" ? "active" : ""} onClick={() => setSide("received")}>Received</button>
            <span className="hint">512 channels, 32 to a row. Point at one to see what it is.</span>
          </div>
          {!data ? (
            <p className="hint">{side === "sent" ? "Nothing has been sent yet. Data appears once output is armed." : "Nothing has been received."}</p>
          ) : (
            <div className="lux-art-grid">
              {Array.from(data, (v, i) => (
                <span key={i} className={v ? "on" : ""} style={v ? { ["--v" as string]: v / 255 } : undefined} title={`CH ${i + 1} = ${v}${map[i + 1] ? ` · ${map[i + 1]!.fixture.name}, ${map[i + 1]!.channel.name}` : ""}`}>
                  {v || ""}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
