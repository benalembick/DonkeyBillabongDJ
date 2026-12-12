/** Cached textures cut from reference photos: plain crops (legacy) or perspective-correct rectangles. */
import * as THREE from "three";
import { quadOutputSize, rectifyPixels } from "./homography";
import type { StageSurfaceMaterial } from "./types";

const MAX_ENTRIES = 64;
const cache = new Map<string, Promise<THREE.Texture | null>>();
const images = new Map<string, Promise<HTMLImageElement>>();

function loadImage(url: string): Promise<HTMLImageElement> {
  let found = images.get(url);
  if (!found) {
    found = new Promise((resolve, reject) => { const image = new Image(); image.onload = () => resolve(image); image.onerror = () => reject(new Error("Photo could not be decoded")); image.src = url; });
    images.set(url, found);
    if (images.size > 12) images.delete(images.keys().next().value!);
  }
  return found;
}

function canvasOf(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement("canvas"); canvas.width = width; canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Canvas unavailable");
  return [canvas, context];
}

/** The rectified (or cropped) pixels of one surface; null when the selection is degenerate. */
export async function extractSurface(url: string, material: Pick<StageSurfaceMaterial, "crop" | "quad">, max = 1024): Promise<HTMLCanvasElement | null> {
  const image = await loadImage(url);
  const width = Math.max(1, image.width); const height = Math.max(1, image.height);
  if (material.quad) {
    const k = Math.min(1, 2048 / Math.max(width, height));
    const [, sourceContext] = canvasOf(Math.round(width * k), Math.round(height * k));
    sourceContext.drawImage(image, 0, 0, sourceContext.canvas.width, sourceContext.canvas.height);
    const source = sourceContext.getImageData(0, 0, sourceContext.canvas.width, sourceContext.canvas.height);
    const size = quadOutputSize(material.quad, source.width, source.height, max);
    const pixels = rectifyPixels(source, material.quad, size.width, size.height);
    if (!pixels) return null;
    const [canvas, context] = canvasOf(size.width, size.height);
    context.putImageData(new ImageData(pixels, size.width, size.height), 0, 0);
    return canvas;
  }
  const crop = material.crop ?? { x: 0, y: 0, width: 1, height: 1 };
  const x = THREE.MathUtils.clamp(crop.x, 0, 1); const y = THREE.MathUtils.clamp(crop.y, 0, 1);
  const cropWidth = THREE.MathUtils.clamp(crop.width, 1 / width, Math.max(1 / width, 1 - x)); const cropHeight = THREE.MathUtils.clamp(crop.height, 1 / height, Math.max(1 / height, 1 - y));
  const pixelWidth = Math.max(1, Math.round(cropWidth * width)); const pixelHeight = Math.max(1, Math.round(cropHeight * height));
  const scale = Math.min(1, max / Math.max(pixelWidth, pixelHeight));
  const [canvas, context] = canvasOf(Math.max(1, Math.round(pixelWidth * scale)), Math.max(1, Math.round(pixelHeight * scale)));
  context.drawImage(image, Math.round(x * width), Math.round(y * height), pixelWidth, pixelHeight, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/**
 * Resolve a texture once per distinct source/selection. The same Texture object is shared by every
 * rebuild, so repeated scene updates neither re-decode the photo nor leak GPU memory.
 */
export function photoTexture(url: string, material: Pick<StageSurfaceMaterial, "crop" | "quad" | "rotation"> = {}): Promise<THREE.Texture | null> {
  const key = JSON.stringify([url.length, url.slice(-64), material.crop ?? null, material.quad ?? null, material.rotation ?? 0]);
  let found = cache.get(key);
  if (found) { cache.delete(key); cache.set(key, found); return found; }
  found = extractSurface(url, material).then((canvas) => {
    if (!canvas) return null;
    const texture = new THREE.CanvasTexture(canvas); texture.colorSpace = THREE.SRGBColorSpace; texture.center.set(.5, .5); texture.rotation = THREE.MathUtils.degToRad(material.rotation ?? 0); texture.needsUpdate = true;
    return texture;
  }).catch(() => null);
  cache.set(key, found);
  if (cache.size > MAX_ENTRIES) {
    const [oldest, promise] = cache.entries().next().value!;
    cache.delete(oldest); void promise.then((t) => t?.dispose());
  }
  return found;
}
