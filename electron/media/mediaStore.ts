/**
 * VML-2: the visual Media Library (main process). Metadata and scenes live in their own SQLite file (visual-media.sqlite, node:sqlite — additive
 * schema, never touches library.sqlite); large files stay on disk where the user keeps them ("referenced") or, only when the user asks, in a
 * managed copy under userData/visual-media/files. Thumbnails are small JPEGs under userData/visual-media/thumbs.
 *
 * Security model: the renderer only ever sees asset ids. File paths stay here. Everything the renderer sends is validated; files are accepted
 * only when their extension, size and leading bytes agree; media is served read-only through dbdj-media://<kind>/<id> (ids are 20 hex chars)
 * and SVGs are served with a locked-down CSP so they cannot run script or load anything. Nothing here ever deletes a user's original file.
 */
import { app, dialog, ipcMain, net, protocol, BrowserWindow, type IpcMainInvokeEvent, type Session } from "electron";
import { DatabaseSync } from "node:sqlite";
import { createHash, randomBytes } from "node:crypto";
import { promises as fs, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ASSET_ID_RE, COLLECTION_RE, IMAGE_EXTS, MAX_IMPORT_BATCH, MAX_THUMB_BYTES, MIME, VIDEO_EXTS, checkImport, cleanTags, extOf, type MediaAsset } from "../../src/vdj/layers/mediaTypes";
import { validateComposition } from "../../src/vdj/layers/types";

export const MEDIA_SCHEME = "dbdj-media";
const root = () => path.join(app.getPath("userData"), "visual-media");
const thumbsDir = () => path.join(root(), "thumbs");
const filesDir = () => path.join(root(), "files");
const MAX_PACKAGE_FILE = 200 * 1024 * 1024;

export function registerMediaScheme(): void {
  protocol.registerSchemesAsPrivileged([{ scheme: MEDIA_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }]);
}

let db: DatabaseSync | null = null;
function open(): DatabaseSync {
  if (db) return db;
  db = new DatabaseSync(path.join(app.getPath("userData"), "visual-media.sqlite"));
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS media_assets (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, ext TEXT NOT NULL, path TEXT NOT NULL, managed INTEGER NOT NULL DEFAULT 0,
      size INTEGER NOT NULL, hash TEXT NOT NULL, width INTEGER, height INTEGER, duration REAL, format TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending', status_note TEXT, missing INTEGER NOT NULL DEFAULT 0, tags TEXT NOT NULL DEFAULT '[]',
      favourite INTEGER NOT NULL DEFAULT 0, collection TEXT, has_thumb INTEGER NOT NULL DEFAULT 0, added_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_media_hash ON media_assets(hash);
    CREATE TABLE IF NOT EXISTS media_collections (name TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS visual_scenes (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, data TEXT NOT NULL, tags TEXT NOT NULL DEFAULT '[]', favourite INTEGER NOT NULL DEFAULT 0,
      collection TEXT, has_thumb INTEGER NOT NULL DEFAULT 0, template TEXT, updated_at INTEGER NOT NULL
    );
  `);
  return db;
}

type Row = Record<string, unknown>;
const rowToAsset = (r: Row, usedBy: string[]): MediaAsset => ({
  id: String(r.id), kind: r.kind === "video" ? "video" : "image", name: String(r.name), ext: String(r.ext), fileName: path.basename(String(r.path)), managed: r.managed === 1,
  size: Number(r.size), hash: String(r.hash), width: r.width === null ? null : Number(r.width), height: r.height === null ? null : Number(r.height), duration: r.duration === null ? null : Number(r.duration),
  format: String(r.format ?? ""), status: r.status === "ok" ? "ok" : r.status === "unsupported" ? "unsupported" : "pending", statusNote: r.status_note === null ? null : String(r.status_note), missing: r.missing === 1,
  tags: (() => { try { return cleanTags(JSON.parse(String(r.tags))); } catch { return []; } })(), favourite: r.favourite === 1, collection: r.collection === null ? null : String(r.collection),
  hasThumb: r.has_thumb === 1, addedAt: Number(r.added_at), usedBy,
});

/** scene id -> asset ids it references (computed from the stored composition documents). */
function sceneUsage(): Map<string, string[]> {
  const m = new Map<string, string[]>();
  for (const s of open().prepare("SELECT id, data FROM visual_scenes").all() as { id: string; data: string }[]) {
    const ids = new Set<string>(); const re = /"assetId":"([a-f0-9]{20})"/g; let x: RegExpExecArray | null;
    while ((x = re.exec(s.data))) ids.add(x[1]);
    for (const a of ids) m.set(a, [...(m.get(a) ?? []), s.id]);
  }
  return m;
}
const pathOf = (id: string): { path: string; ext: string } | null => { const r = open().prepare("SELECT path, ext FROM media_assets WHERE id=?").get(id) as { path: string; ext: string } | undefined; return r ? { path: r.path, ext: r.ext } : null; };

export async function listAssets(): Promise<MediaAsset[]> {
  const d = open(); const usage = sceneUsage();
  const rows = d.prepare("SELECT * FROM media_assets").all() as Row[];
  // missing-file detection (cheap: one stat per asset)
  await Promise.all(rows.map(async (r) => {
    let missing = 0; try { await fs.access(String(r.path)); } catch { missing = 1; }
    if (missing !== r.missing) { d.prepare("UPDATE media_assets SET missing=? WHERE id=?").run(missing, String(r.id)); r.missing = missing; }
  }));
  return rows.map((r) => rowToAsset(r, usage.get(String(r.id)) ?? []));
}
function assetById(id: string): MediaAsset | null { const r = open().prepare("SELECT * FROM media_assets WHERE id=?").get(id) as Row | undefined; return r ? rowToAsset(r, sceneUsage().get(id) ?? []) : null; }

async function quickHash(file: string, size: number): Promise<string> {
  const fh = await fs.open(file, "r");
  try {
    const h = createHash("sha1").update(String(size)); const n = 4 * 1024 * 1024; const buf = Buffer.alloc(Math.min(n, size));
    let r = await fh.read(buf, 0, buf.length, 0); h.update(buf.subarray(0, r.bytesRead));
    if (size > 2 * n) { r = await fh.read(buf, 0, buf.length, size - buf.length); h.update(buf.subarray(0, r.bytesRead)); }
    return h.digest("hex");
  } finally { await fh.close(); }
}
const newAssetId = () => randomBytes(10).toString("hex");

export interface ImportResult { added: MediaAsset[]; duplicates: MediaAsset[]; rejected: { name: string; reason: string }[] }
export async function importPaths(paths: string[], opts: { managed: boolean; collection: string | null }): Promise<ImportResult> {
  const d = open(); const res: ImportResult = { added: [], duplicates: [], rejected: [] };
  for (const p of paths.slice(0, MAX_IMPORT_BATCH)) {
    const name = path.basename(p);
    try {
      if (!path.isAbsolute(p)) { res.rejected.push({ name, reason: "Not an absolute path" }); continue; }
      const st = await fs.stat(p);
      if (!st.isFile()) { res.rejected.push({ name, reason: "Not a file" }); continue; }
      const fh = await fs.open(p, "r"); const head = Buffer.alloc(2048); let n = 0;
      try { n = (await fh.read(head, 0, 2048, 0)).bytesRead; } finally { await fh.close(); }
      const chk = checkImport(name, st.size, head.subarray(0, n));
      if (!chk.ok) { res.rejected.push({ name, reason: chk.reason }); continue; }
      const hash = await quickHash(p, st.size);
      const dup = d.prepare("SELECT id FROM media_assets WHERE hash=?").get(hash) as { id: string } | undefined;
      if (dup) { const a = assetById(dup.id); if (a) res.duplicates.push(a); continue; }
      const id = newAssetId(); const ext = extOf(name); let store = p;
      if (opts.managed) { await fs.mkdir(filesDir(), { recursive: true }); store = path.join(filesDir(), `${id}${ext}`); await fs.copyFile(p, store); }
      d.prepare("INSERT INTO media_assets (id,kind,name,ext,path,managed,size,hash,format,collection,added_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
        .run(id, chk.kind, name.slice(0, ext ? name.length - ext.length : name.length).slice(0, 80), ext, store, opts.managed ? 1 : 0, st.size, hash, ext.slice(1), opts.collection, Date.now());
      const a = assetById(id); if (a) res.added.push(a);
    } catch (e) { res.rejected.push({ name, reason: e instanceof Error ? e.message.replace(/[A-Za-z]:\\[^\s'"]*/g, "…") : "Could not read the file" }); }
  }
  return res;
}
async function walk(dir: string, depth: number, out: string[]): Promise<void> {
  if (out.length >= MAX_IMPORT_BATCH) return;
  let ents; try { ents = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
  for (const e of ents) {
    if (out.length >= MAX_IMPORT_BATCH) return;
    const full = path.join(dir, e.name);
    if (e.isFile() && ([...IMAGE_EXTS, ...VIDEO_EXTS] as string[]).includes(extOf(e.name))) out.push(full);
    else if (e.isDirectory() && depth < 2 && !e.name.startsWith(".")) await walk(full, depth + 1, out);
  }
}

const SETMETA_KEYS = new Set(["width", "height", "duration", "status", "statusNote", "format"]);
async function setMeta(id: string, meta: Record<string, unknown>, thumb: Uint8Array | null): Promise<boolean> {
  if (!ASSET_ID_RE.test(id) || !assetById(id)) return false;
  const num = (v: unknown, lo: number, hi: number) => (typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi ? v : null);
  for (const k of Object.keys(meta)) if (!SETMETA_KEYS.has(k)) return false;
  const status = meta.status === "unsupported" ? "unsupported" : "ok";
  open().prepare("UPDATE media_assets SET width=?, height=?, duration=?, status=?, status_note=?, format=COALESCE(NULLIF(?, ''), format) WHERE id=?")
    .run(num(meta.width, 1, 100000), num(meta.height, 1, 100000), num(meta.duration, 0, 86400 * 4), status, typeof meta.statusNote === "string" ? meta.statusNote.replace(/[A-Za-z]:\\[^\s'"]*/g, "…").slice(0, 160) : null, typeof meta.format === "string" ? meta.format.slice(0, 20) : "", id);
  if (thumb && thumb.byteLength > 0 && thumb.byteLength <= MAX_THUMB_BYTES && thumb[0] === 0xff && thumb[1] === 0xd8) {
    await fs.mkdir(thumbsDir(), { recursive: true }); await fs.writeFile(path.join(thumbsDir(), `${id}.jpg`), thumb);
    open().prepare("UPDATE media_assets SET has_thumb=1 WHERE id=?").run(id);
  }
  return true;
}

// ── scenes ───────────────────────────────────────────────────────────────────────────────────────────────────────
export interface SceneRecord { id: string; name: string; composition: unknown; tags: string[]; favourite: boolean; collection: string | null; template: string | null; updatedAt: number; hasThumb: boolean; missingAssets: string[] }
function sceneList(): SceneRecord[] {
  const assets = new Map((open().prepare("SELECT id, missing FROM media_assets").all() as { id: string; missing: number }[]).map((a) => [a.id, a.missing === 1]));
  return (open().prepare("SELECT * FROM visual_scenes ORDER BY updated_at DESC").all() as Row[]).map((r) => {
    let comp: unknown = null; try { comp = JSON.parse(String(r.data)); } catch { comp = null; }
    const ids: string[] = []; const re = /"assetId":"([a-f0-9]{20})"/g; let x: RegExpExecArray | null; while ((x = re.exec(String(r.data)))) if (!ids.includes(x[1])) ids.push(x[1]);
    return { id: String(r.id), name: String(r.name), composition: comp, tags: (() => { try { return cleanTags(JSON.parse(String(r.tags))); } catch { return []; } })(), favourite: r.favourite === 1, collection: r.collection === null ? null : String(r.collection),
      template: r.template === null ? null : String(r.template), updatedAt: Number(r.updated_at), hasThumb: r.has_thumb === 1, missingAssets: ids.filter((i) => !assets.has(i) || assets.get(i) === true) };
  });
}
function sceneSave(x: unknown): { ok: boolean; id?: string; error?: string } {
  if (typeof x !== "object" || x === null) return { ok: false, error: "bad scene" };
  const o = x as Record<string, unknown>;
  const v = validateComposition(o.composition); if (!v.ok) return { ok: false, error: v.error };
  const id = typeof o.id === "string" && /^[A-Za-z0-9._:-]{1,64}$/.test(o.id) ? o.id : v.comp.id;
  const name = (typeof o.name === "string" ? o.name : v.comp.name).trim().slice(0, 60) || "Scene";
  const col = typeof o.collection === "string" && COLLECTION_RE.test(o.collection) ? o.collection : null;
  open().prepare(`INSERT INTO visual_scenes (id,name,data,tags,favourite,collection,template,updated_at) VALUES (?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET name=excluded.name, data=excluded.data, tags=excluded.tags, favourite=excluded.favourite, collection=excluded.collection, template=excluded.template, updated_at=excluded.updated_at`)
    .run(id, name, JSON.stringify({ ...v.comp, id }), JSON.stringify(cleanTags(o.tags)), o.favourite === true ? 1 : 0, col, typeof o.template === "string" ? o.template.slice(0, 40) : null, Date.now());
  return { ok: true, id };
}

// ── protocol ──────────────────────────────────────────────────────────────────────────────────────────────────────
export function attachMediaProtocol(ses: Session): void {
  ses.protocol.handle(MEDIA_SCHEME, async (req) => {
    const u = new URL(req.url);
    const kind = u.hostname, id = u.pathname.replace(/^\/+/, "");
    const cors = { "access-control-allow-origin": "*", "cross-origin-resource-policy": "cross-origin" };
    if (kind === "s" ? !/^[A-Za-z0-9._:-]{1,64}$/.test(id) : !ASSET_ID_RE.test(id)) return new Response("bad request", { status: 400, headers: cors });
    try {
      if (kind === "s") {
        const data = await fs.readFile(path.join(thumbsDir(), `s-${id}.jpg`));
        return new Response(data, { headers: { ...cors, "content-type": "image/jpeg", "cache-control": "no-cache" } });
      }
      if (kind === "t") {
        const data = await fs.readFile(path.join(thumbsDir(), `${id}.jpg`));
        return new Response(data, { headers: { ...cors, "content-type": "image/jpeg", "cache-control": "max-age=3600" } });
      }
      if (kind !== "m") return new Response("not found", { status: 404, headers: cors });
      const a = pathOf(id);
      if (!a) return new Response("not found", { status: 404, headers: cors });
      const r = await net.fetch(pathToFileURL(a.path).toString(), { headers: req.headers.get("range") ? { range: req.headers.get("range")! } : {} });
      const h = new Headers(r.headers);
      h.set("content-type", MIME[a.ext] ?? "application/octet-stream"); h.set("access-control-allow-origin", "*"); h.set("cross-origin-resource-policy", "cross-origin"); h.set("x-content-type-options", "nosniff");
      if (a.ext === ".svg") h.set("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox");
      return new Response(r.body, { status: r.status, headers: h });
    } catch { return new Response("not found", { status: 404, headers: cors }); }
  });
}

// ── IPC ───────────────────────────────────────────────────────────────────────────────────────────────────────────
const IMAGE_FILTER = { name: "Images and videos", extensions: [...IMAGE_EXTS, ...VIDEO_EXTS].map((e) => e.slice(1)) };
/** Test seam for automated live validation only: native file dialogs cannot be driven, so under DBDJ_SMOKE_TEST a JSON file of paths stands in for the dialog result. Inert in normal runs. */
const testPick = (): string[] | null => {
  const f = process.env.DBDJ_SMOKE_TEST ? process.env.DBDJ_MEDIA_TEST_PICK : undefined; if (!f) return null;
  try { const v = JSON.parse(readFileSync(f, "utf8")); return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : null; } catch { return null; }
};
export function registerMediaIpc(getMain: () => BrowserWindow | null): void {
  const fromMain = (e: IpcMainInvokeEvent) => { const m = getMain(); return !!m && !m.isDestroyed() && e.sender === m.webContents; };
  const guard = <T,>(fallback: T, f: (e: IpcMainInvokeEvent, ...a: unknown[]) => Promise<T> | T) => async (e: IpcMainInvokeEvent, ...a: unknown[]): Promise<T> => { if (!fromMain(e)) return fallback; try { return await f(e, ...a); } catch { return fallback; } };
  const win = (e: IpcMainInvokeEvent) => BrowserWindow.fromWebContents(e.sender);
  const optsOf = (x: unknown) => { const o = (typeof x === "object" && x !== null ? x : {}) as Record<string, unknown>; return { managed: o.managed === true, collection: typeof o.collection === "string" && COLLECTION_RE.test(o.collection) ? o.collection : null }; };
  const EMPTY: ImportResult = { added: [], duplicates: [], rejected: [] };
  ipcMain.handle("dbdj:media:list", guard<{ assets: MediaAsset[]; collections: string[] }>({ assets: [], collections: [] }, async () => {
    const assets = await listAssets();
    const names = new Set<string>((open().prepare("SELECT name FROM media_collections").all() as { name: string }[]).map((r) => r.name));
    for (const a of assets) if (a.collection) names.add(a.collection);
    for (const s of sceneList()) if (s.collection) names.add(s.collection);
    return { assets, collections: [...names].sort() };
  }));
  ipcMain.handle("dbdj:media:importFiles", guard<ImportResult>(EMPTY, async (e, o) => {
    const tp = testPick(); if (tp) return importPaths(tp, optsOf(o));
    const w = win(e); const r = await (w ? dialog.showOpenDialog(w, { properties: ["openFile", "multiSelections"], filters: [IMAGE_FILTER] }) : dialog.showOpenDialog({ properties: ["openFile", "multiSelections"], filters: [IMAGE_FILTER] }));
    return r.canceled ? EMPTY : importPaths(r.filePaths, optsOf(o));
  }));
  ipcMain.handle("dbdj:media:importFolder", guard<ImportResult>(EMPTY, async (e, o) => {
    const tf = testPick(); if (tf) { const found: string[] = []; await walk(tf[0], 0, found); return importPaths(found, optsOf(o)); }
    const w = win(e); const r = await (w ? dialog.showOpenDialog(w, { properties: ["openDirectory"] }) : dialog.showOpenDialog({ properties: ["openDirectory"] }));
    if (r.canceled || !r.filePaths[0]) return EMPTY;
    const found: string[] = []; await walk(r.filePaths[0], 0, found);
    return importPaths(found, optsOf(o));
  }));
  ipcMain.handle("dbdj:media:setMeta", guard(false, async (_e, id, meta, thumb) => typeof id === "string" && typeof meta === "object" && meta !== null && await setMeta(id, meta as Record<string, unknown>, thumb instanceof Uint8Array ? thumb : null)));
  ipcMain.handle("dbdj:media:update", guard(false, (_e, id, patch) => {
    if (typeof id !== "string" || !ASSET_ID_RE.test(id) || typeof patch !== "object" || patch === null) return false;
    const p = patch as Record<string, unknown>; const d = open();
    if (typeof p.name === "string") d.prepare("UPDATE media_assets SET name=? WHERE id=?").run(p.name.trim().slice(0, 80) || "Untitled", id);
    if (p.tags !== undefined) d.prepare("UPDATE media_assets SET tags=? WHERE id=?").run(JSON.stringify(cleanTags(p.tags)), id);
    if (typeof p.favourite === "boolean") d.prepare("UPDATE media_assets SET favourite=? WHERE id=?").run(p.favourite ? 1 : 0, id);
    if (p.collection === null || (typeof p.collection === "string" && COLLECTION_RE.test(p.collection))) { d.prepare("UPDATE media_assets SET collection=? WHERE id=?").run(p.collection, id); if (p.collection) d.prepare("INSERT OR IGNORE INTO media_collections(name) VALUES (?)").run(p.collection); }
    return true;
  }));
  ipcMain.handle("dbdj:media:remove", guard<{ ok: boolean; usedBy?: string[] }>({ ok: false }, async (_e, id, force) => {
    if (typeof id !== "string" || !ASSET_ID_RE.test(id)) return { ok: false };
    const a = assetById(id); if (!a) return { ok: false };
    if (a.usedBy.length && force !== true) return { ok: false, usedBy: a.usedBy };
    const r = pathOf(id);
    open().prepare("DELETE FROM media_assets WHERE id=?").run(id);
    try { await fs.rm(path.join(thumbsDir(), `${id}.jpg`), { force: true }); } catch { /* best effort */ }
    if (a.managed && r) { try { await fs.rm(r.path, { force: true }); } catch { /* best effort */ } }   // only OUR managed copy; an original is never touched
    return { ok: true };
  }));
  /** OS drag-and-drop: the renderer gives the dropped paths (webUtils.getPathForFile). Files go through the same checks as the picker (extension, magic bytes, size); folders are walked (no symlinks, depth-limited). */
  ipcMain.handle("dbdj:media:importPaths", guard<ImportResult>(EMPTY, async (_e, paths, o) => {
    if (!Array.isArray(paths)) return EMPTY;
    const files: string[] = [];
    for (const p of paths.slice(0, 500)) {
      if (typeof p !== "string" || !path.isAbsolute(p) || p.length > 1024) continue;
      try { const st = await fs.lstat(p); if (st.isSymbolicLink()) continue; if (st.isDirectory()) await walk(p, 0, files); else if (st.isFile()) files.push(p); } catch { /* skip unreadable */ }
    }
    return importPaths(files, optsOf(o));
  }));
  /**
   * A file carried inside a portable mapping package: the renderer sends its name and bytes (never a path). It is written under the
   * media folder with a fresh name, goes through the same extension, content and size checks as any import, and is kept as a managed copy.
   */
  ipcMain.handle("dbdj:media:importData", guard<ImportResult>(EMPTY, async (_e, name, bytes) => {
    if (typeof name !== "string" || !(bytes instanceof Uint8Array) || !bytes.byteLength || bytes.byteLength > MAX_PACKAGE_FILE) return EMPTY;
    const clean = path.basename(name.replace(/\\/g, "/")).replace(/[^\w .()-]+/g, "_").slice(-90);
    if (!extOf(clean)) return EMPTY;
    const dir = await fs.mkdtemp(path.join(app.getPath("temp"), "dbdj-pack-"));
    try { const tmp = path.join(dir, clean); await fs.writeFile(tmp, bytes); return await importPaths([tmp], { managed: true, collection: null }); }
    finally { await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined); }
  }));
  /** Bulk relink: pick the folder where the files moved to; every MISSING asset whose original file name is found there (and passes the same content checks, same kind) is relinked. Nothing is copied, moved or deleted. */
  ipcMain.handle("dbdj:media:relinkFolder", guard<{ ok: boolean; relinked: number; stillMissing: number; error?: string }>({ ok: false, relinked: 0, stillMissing: 0 }, async (e) => {
    const tf = testPick(); let dir: string | null = tf?.[0] ?? null;
    if (!dir) { const w = win(e); const r = await (w ? dialog.showOpenDialog(w, { properties: ["openDirectory"] }) : dialog.showOpenDialog({ properties: ["openDirectory"] })); dir = r.canceled ? null : r.filePaths[0] ?? null; }
    if (!dir) return { ok: false, relinked: 0, stillMissing: 0 };
    const found: string[] = []; await walk(dir, 0, found);
    const byName = new Map<string, string>(); for (const f of found) { const k = path.basename(f).toLowerCase(); if (!byName.has(k)) byName.set(k, f); }
    const d = open(); const missing = d.prepare("SELECT id, path, kind FROM media_assets WHERE missing=1").all() as { id: string; path: string; kind: string }[];
    let relinked = 0;
    for (const m of missing) {
      const cand = byName.get(path.basename(String(m.path)).toLowerCase()); if (!cand) continue;
      try {
        const st = await fs.stat(cand); const fh = await fs.open(cand, "r"); const head = Buffer.alloc(2048); let n = 0; try { n = (await fh.read(head, 0, 2048, 0)).bytesRead; } finally { await fh.close(); }
        const chk = checkImport(path.basename(cand), st.size, head.subarray(0, n)); if (!chk.ok || chk.kind !== m.kind) continue;
        d.prepare("UPDATE media_assets SET path=?, ext=?, size=?, missing=0, managed=0, status='pending' WHERE id=?").run(cand, extOf(cand), st.size, m.id); relinked++;
      } catch { /* leave it missing */ }
    }
    return { ok: true, relinked, stillMissing: missing.length - relinked };
  }));
  ipcMain.handle("dbdj:media:relink", guard<{ ok: boolean; error?: string }>({ ok: false }, async (e, id) => {
    if (typeof id !== "string" || !ASSET_ID_RE.test(id)) return { ok: false };
    const a = assetById(id); if (!a) return { ok: false };
    const w = win(e); const exts = (a.kind === "image" ? IMAGE_EXTS : VIDEO_EXTS).map((x) => x.slice(1));
    const tr = testPick();
    const r = tr ? { canceled: !tr[0], filePaths: tr } : await (w ? dialog.showOpenDialog(w, { properties: ["openFile"], filters: [{ name: a.kind, extensions: exts }] }) : dialog.showOpenDialog({ properties: ["openFile"], filters: [{ name: a.kind, extensions: exts }] }));
    if (r.canceled || !r.filePaths[0]) return { ok: false };
    const p = r.filePaths[0]; const st = await fs.stat(p); const fh = await fs.open(p, "r"); const head = Buffer.alloc(2048); let n = 0; try { n = (await fh.read(head, 0, 2048, 0)).bytesRead; } finally { await fh.close(); }
    const chk = checkImport(path.basename(p), st.size, head.subarray(0, n));
    if (!chk.ok || chk.kind !== a.kind) return { ok: false, error: chk.ok ? `That is a ${chk.kind}, not a ${a.kind}` : chk.reason };
    open().prepare("UPDATE media_assets SET path=?, ext=?, size=?, missing=0, managed=0, status='pending' WHERE id=?").run(p, extOf(p), st.size, id);
    return { ok: true };
  }));
  ipcMain.handle("dbdj:media:collection", guard(false, (_e, op, name, to) => {
    const d = open(); if (typeof name !== "string" || !COLLECTION_RE.test(name)) return false;
    if (op === "create") { d.prepare("INSERT OR IGNORE INTO media_collections(name) VALUES (?)").run(name); return true; }
    if (op === "rename" && typeof to === "string" && COLLECTION_RE.test(to)) { d.prepare("UPDATE media_assets SET collection=? WHERE collection=?").run(to, name); d.prepare("UPDATE visual_scenes SET collection=? WHERE collection=?").run(to, name); d.prepare("DELETE FROM media_collections WHERE name=?").run(name); d.prepare("INSERT OR IGNORE INTO media_collections(name) VALUES (?)").run(to); return true; }
    if (op === "delete") { d.prepare("UPDATE media_assets SET collection=NULL WHERE collection=?").run(name); d.prepare("UPDATE visual_scenes SET collection=NULL WHERE collection=?").run(name); d.prepare("DELETE FROM media_collections WHERE name=?").run(name); return true; }
    return false;
  }));
  // scenes
  ipcMain.handle("dbdj:scenes:list", guard<SceneRecord[]>([], () => sceneList()));
  ipcMain.handle("dbdj:scenes:save", guard<{ ok: boolean; id?: string; error?: string }>({ ok: false }, (_e, s) => sceneSave(s)));
  ipcMain.handle("dbdj:scenes:remove", guard(false, async (_e, id) => { if (typeof id !== "string" || !/^[A-Za-z0-9._:-]{1,64}$/.test(id)) return false; open().prepare("DELETE FROM visual_scenes WHERE id=?").run(id); try { await fs.rm(path.join(thumbsDir(), `s-${id}.jpg`), { force: true }); } catch { /* */ } return true; }));
  ipcMain.handle("dbdj:scenes:thumb", guard(false, async (_e, id, thumb) => {
    if (typeof id !== "string" || !/^[A-Za-z0-9._:-]{1,64}$/.test(id) || !(thumb instanceof Uint8Array) || thumb.byteLength > MAX_THUMB_BYTES || thumb[0] !== 0xff || thumb[1] !== 0xd8) return false;
    await fs.mkdir(thumbsDir(), { recursive: true }); await fs.writeFile(path.join(thumbsDir(), `s-${id}.jpg`), thumb); open().prepare("UPDATE visual_scenes SET has_thumb=1 WHERE id=?").run(id); return true;
  }));
  ipcMain.handle("dbdj:scenes:export", guard<boolean>(false, async (e, id) => {
    if (typeof id !== "string") return false; const r = open().prepare("SELECT name, data FROM visual_scenes WHERE id=?").get(id) as { name: string; data: string } | undefined; if (!r) return false;
    const w = win(e); const o = { defaultPath: `${r.name.replace(/[^\w .-]/g, "_")}.dbdjscene.json`, filters: [{ name: "Scene", extensions: ["json"] }] };
    const s = await (w ? dialog.showSaveDialog(w, o) : dialog.showSaveDialog(o)); if (s.canceled || !s.filePath) return false;
    // Export is portable: asset ids stay (the receiver maps them to its own library or sees them as missing); no paths are written.
    await fs.writeFile(s.filePath, JSON.stringify({ format: "dbdj-scene", version: 1, name: r.name, composition: JSON.parse(r.data) }, null, 1), "utf8"); return true;
  }));
  ipcMain.handle("dbdj:scenes:import", guard<{ ok: boolean; id?: string; error?: string }>({ ok: false }, async (e) => {
    const w = win(e); const o = { properties: ["openFile" as const], filters: [{ name: "Scene", extensions: ["json"] }] };
    const r = await (w ? dialog.showOpenDialog(w, o) : dialog.showOpenDialog(o)); if (r.canceled || !r.filePaths[0]) return { ok: false };
    const st = await fs.stat(r.filePaths[0]); if (st.size > 200 * 1024) return { ok: false, error: "File is too large for a scene" };
    let j: unknown; try { j = JSON.parse(await fs.readFile(r.filePaths[0], "utf8")); } catch { return { ok: false, error: "Not a valid scene file" }; }
    const o2 = j as { format?: unknown; name?: unknown; composition?: unknown };
    if (o2?.format !== "dbdj-scene") return { ok: false, error: "Not a scene file" };
    const c = validateComposition(o2.composition); if (!c.ok) return { ok: false, error: c.error };
    return sceneSave({ id: `imp-${randomBytes(5).toString("hex")}`, name: typeof o2.name === "string" ? o2.name : c.comp.name, composition: c.comp, tags: [], favourite: false });
  }));
}

/** For show-package export (main process only): where an asset's file lives. Never sent to the renderer. */
export function assetFileInfo(id: string): { path: string; ext: string; name: string; kind: "image" | "video"; size: number } | null {
  if (!ASSET_ID_RE.test(id)) return null;
  const r = open().prepare("SELECT path, ext, name, kind, size, missing FROM media_assets WHERE id=?").get(id) as { path: string; ext: string; name: string; kind: string; size: number; missing: number } | undefined;
  if (!r || r.missing === 1) return null;
  return { path: r.path, ext: r.ext, name: r.name, kind: r.kind === "video" ? "video" : "image", size: Number(r.size) };
}
