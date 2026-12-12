import type { StagePhotoAsset } from "./types";

const DB_NAME = "dbdj-stage-assets"; const STORE = "images"; const VERSION = 1;
interface StoredStageImage { id: string; hash: string; mimeType: string; name: string; bytes: Blob; createdAt: number }
let database: Promise<IDBDatabase> | undefined;

function open(): Promise<IDBDatabase> {
  return database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, VERSION);
    request.onupgradeneeded = () => { const db = request.result; if (!db.objectStoreNames.contains(STORE)) { const store = db.createObjectStore(STORE, { keyPath: "id" }); store.createIndex("hash", "hash", { unique: true }); } };
    request.onsuccess = () => resolve(request.result); request.onerror = () => { database = undefined; reject(request.error); };
  });
}

export async function hashStageImage(bytes: ArrayBuffer): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)); return [...digest].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const requestResult = <T,>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });

export async function saveStageImage(file: Blob, name: string): Promise<{ assetId: string; hash: string; deduplicated: boolean }> {
  const bytes = await file.arrayBuffer(); const hash = await hashStageImage(bytes); const db = await open(); const existing = await requestResult(db.transaction(STORE).objectStore(STORE).index("hash").get(hash)) as StoredStageImage | undefined;
  if (existing) return { assetId: existing.id, hash, deduplicated: true };
  const id = `stage-image://${hash}`; const row: StoredStageImage = { id, hash, mimeType: file.type, name, bytes: new Blob([bytes], { type: file.type }), createdAt: Date.now() };
  await new Promise<void>((resolve, reject) => { const tx = db.transaction(STORE, "readwrite"); tx.objectStore(STORE).put(row); tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error); });
  return { assetId: id, hash, deduplicated: false };
}

export async function loadStageImage(assetId: string): Promise<Blob | null> {
  try { const db = await open(); const row = await requestResult(db.transaction(STORE).objectStore(STORE).get(assetId)) as StoredStageImage | undefined; return row?.bytes ?? null; } catch { return null; }
}

export async function stageImageObjectUrl(asset: Pick<StagePhotoAsset, "assetId" | "dataUrl" | "previewDataUrl">, original = false): Promise<string | null> {
  if (!original && asset.previewDataUrl) return asset.previewDataUrl; if (asset.assetId) { const blob = await loadStageImage(asset.assetId); if (blob) return URL.createObjectURL(blob); } return asset.dataUrl ?? asset.previewDataUrl ?? null;
}

export async function migrateLegacyStageImage(asset: StagePhotoAsset): Promise<StagePhotoAsset> {
  if (asset.assetId || !asset.dataUrl) return asset;
  try { const blob = await (await fetch(asset.dataUrl)).blob(); const saved = await saveStageImage(blob, asset.name); return { ...asset, assetId: saved.assetId, contentHash: saved.hash, byteSize: blob.size, storage: "indexeddb", previewDataUrl: asset.previewDataUrl ?? asset.dataUrl, dataUrl: undefined }; } catch { return { ...asset, storage: "legacy-data-url" }; }
}

export async function createStageImagePreview(file: Blob, maxDimension = 1600): Promise<{ dataUrl: string; width: number; height: number }> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" }); const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height)); const canvas = document.createElement("canvas"); canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale)); const context = canvas.getContext("2d"); if (!context) { bitmap.close(); throw new Error("Canvas preview unavailable"); } context.drawImage(bitmap, 0, 0, canvas.width, canvas.height); bitmap.close(); return { dataUrl: canvas.toDataURL("image/jpeg", .82), width: canvas.width, height: canvas.height };
}

/** Remove a stored asset. Only for an asset this session created and nothing references (cancelled import). */
export async function discardStageAsset(assetId: string): Promise<void> {
  try { const db = await open(); await new Promise<void>((resolve) => { const tx = db.transaction(STORE, "readwrite"); tx.objectStore(STORE).delete(assetId); tx.oncomplete = () => resolve(); tx.onerror = () => resolve(); tx.onabort = () => resolve(); }); } catch { /* storage unavailable */ }
}

/** Validate, store the original once by hash, and return scene metadata with a bounded preview. */
export async function importStagePhoto(file: File, maxPreview = 1280): Promise<StagePhotoAsset> {
  if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) throw new Error("PDF floor plans are not supported yet. Export the page as PNG or JPEG and import that.");
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error("Choose a JPEG, PNG or WebP image.");
  const [stored, preview] = await Promise.all([saveStageImage(file, file.name || "Clipboard image"), createStageImagePreview(file, maxPreview)]);
  return { id: `photo-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, name: file.name || "Clipboard image", mimeType: file.type, assetId: stored.assetId, contentHash: stored.hash, previewDataUrl: preview.dataUrl, byteSize: file.size, storage: "indexeddb", width: preview.width, height: preview.height, rotation: 0, crop: { x: 0, y: 0, width: 1, height: 1 }, zoom: 1, pan: { x: 0, y: 0 } };
}
