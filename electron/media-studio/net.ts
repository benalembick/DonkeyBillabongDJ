/**
 * The only network paths the Online Media Studio uses. Every host is resolved here and refused if any of its
 * addresses is private; the connection is then made to the checked address, so a redirect or a rebinding
 * name can't reach this computer or the local network. yt-dlp is pointed at the loopback proxy.
 */
import { randomBytes } from "node:crypto";
import { lookup as dnsLookup } from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import type { Duplex } from "node:stream";
import type { IncomingMessage } from "node:http";
import { isPrivateAddress } from "../../src/media-studio/policy";

export type Resolve = (host: string) => Promise<{ address: string; family: number }>;

export const publicResolve: Resolve = (host) =>
  new Promise((resolve, reject) => {
    const bare = host.replace(/^\[|\]$/g, "");
    dnsLookup(bare, { all: true }, (err, found) => {
      if (err) return reject(err);
      if (!found.length || found.some((a) => isPrivateAddress(a.address))) return reject(new Error(`Refused to connect to a private address (${bare})`));
      resolve(found[0]);
    });
  });

const ALLOWED_PORTS = new Set([80, 443]);
const CHALLENGE = ["Proxy-Authenticate", 'Basic realm="dbdj"'] as const;

export class GuardProxy {
  private server: http.Server | null = null;
  private sockets = new Set<Duplex>();
  private port = 0;
  /** Only the tool we started knows this: other programs on the computer can't use the proxy. */
  private secret = randomBytes(18).toString("hex");
  constructor(private resolve: Resolve = publicResolve, private ports: Set<number> = ALLOWED_PORTS) {}

  async url(): Promise<string> {
    if (!this.server) await this.start();
    return `http://dbdj:${this.secret}@127.0.0.1:${this.port}`;
  }

  private async start(): Promise<void> {
    const server = http.createServer((req, res) => void this.forward(req, res));
    server.on("connect", (req, socket, head) => void this.tunnel(req, socket, head));
    server.on("connection", (s) => {
      this.sockets.add(s);
      s.on("close", () => this.sockets.delete(s));
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    this.server = server;
    this.port = (server.address() as net.AddressInfo).port;
    server.unref();
  }

  private async tunnel(req: IncomingMessage, client: Duplex, head: Buffer): Promise<void> {
    client.on("error", () => client.destroy());
    if (!this.authorised(req)) return void client.end(`HTTP/1.1 407 Proxy Authentication Required\r\n${CHALLENGE[0]}: ${CHALLENGE[1]}\r\nConnection: close\r\n\r\n`);
    try {
      const u = new URL(`http://${req.url}`);
      const port = Number(u.port || 80);
      if (!this.ports.has(port)) throw new Error("port");
      const { address } = await this.resolve(u.hostname);
      const upstream = net.connect(port, address, () => {
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head.length) upstream.write(head);
        upstream.pipe(client);
        client.pipe(upstream);
      });
      this.sockets.add(upstream);
      upstream.setTimeout(120_000, () => upstream.destroy());
      upstream.on("error", () => client.destroy());
      upstream.on("close", () => { this.sockets.delete(upstream); client.destroy(); });
      client.on("close", () => upstream.destroy());
    } catch {
      client.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
    }
  }

  private async forward(req: IncomingMessage, res: http.ServerResponse): Promise<void> {
    if (!this.authorised(req)) return void res.writeHead(407, { [CHALLENGE[0]]: CHALLENGE[1] }).end();
    try {
      const u = new URL(req.url ?? "");
      const port = Number(u.port || 80);
      if (u.protocol !== "http:" || !this.ports.has(port)) throw new Error("scheme");
      const { address } = await this.resolve(u.hostname);
      const headers = { ...req.headers };
      delete headers["proxy-connection"];
      delete headers["proxy-authorization"];
      const out = http.request({ host: address, port, path: `${u.pathname}${u.search}`, method: req.method, headers }, (r) => {
        res.writeHead(r.statusCode ?? 502, r.headers);
        r.pipe(res);
      });
      out.on("error", () => res.destroy());
      req.pipe(out);
    } catch {
      res.writeHead(403).end();
    }
  }

  private authorised(req: IncomingMessage): boolean {
    return req.headers["proxy-authorization"] === `Basic ${Buffer.from(`dbdj:${this.secret}`).toString("base64")}`;
  }

  close(): void {
    for (const s of this.sockets) s.destroy();
    this.sockets.clear();
    this.server?.close();
    this.server = null;
  }
}

export interface GetOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  maxRedirects?: number;
  headers?: Record<string, string>;
  resolve?: Resolve;
}

/** HTTPS GET with every redirect hop checked. Resolves with the final 200 response stream. */
export async function guardedGet(url: string, o: GetOptions = {}): Promise<IncomingMessage> {
  const resolve = o.resolve ?? publicResolve;
  let next = url;
  for (let hop = 0; hop <= (o.maxRedirects ?? 6); hop++) {
    const u = new URL(next);
    if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) throw new Error("Only plain https addresses are fetched.");
    const found = await resolve(u.hostname);
    const res = await new Promise<IncomingMessage>((done, reject) => {
      const req = https.get(u, {
        signal: o.signal,
        headers: { "User-Agent": "DonkeyBillabongDJ", ...o.headers },
        // Connect to the address just checked.
        lookup: (_h, opts, cb) => ((opts as { all?: boolean }).all ? (cb as (e: null, a: unknown) => void)(null, [found]) : (cb as (e: null, a: string, f: number) => void)(null, found.address, found.family)),
      }, done);
      req.setTimeout(o.timeoutMs ?? 30_000, () => req.destroy(new Error("The server stopped responding.")));
      req.on("error", reject);
    });
    const status = res.statusCode ?? 0;
    if (status >= 300 && status < 400 && res.headers.location) {
      res.resume();
      next = new URL(res.headers.location, u).toString();
      continue;
    }
    if (status !== 200) {
      res.resume();
      throw new Error(`The server answered ${status} for ${u.hostname}.`);
    }
    return res;
  }
  throw new Error("Too many redirects.");
}

export async function guardedBuffer(url: string, maxBytes: number, o: GetOptions = {}): Promise<{ data: Buffer; contentType: string }> {
  const res = await guardedGet(url, o);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of res) {
    size += (chunk as Buffer).length;
    if (size > maxBytes) {
      res.destroy();
      throw new Error("The server sent more data than allowed.");
    }
    chunks.push(chunk as Buffer);
  }
  return { data: Buffer.concat(chunks), contentType: String(res.headers["content-type"] ?? "") };
}

export async function guardedJson<T>(url: string, o: GetOptions = {}): Promise<T> {
  return JSON.parse((await guardedBuffer(url, 20 * 1024 * 1024, o)).data.toString("utf8")) as T;
}
