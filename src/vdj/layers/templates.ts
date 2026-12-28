/**
 * VML-6: built-in, editable scene templates. They use only generated graphics (gradients, text, effects), the live visualiser and EMPTY image
 * slots the operator fills from their own Media Library — no third-party media is bundled.
 */
import { makeLayer, newId, validateComposition, COMPOSITION_VERSION, type Composition, type Layer, type ReactiveMapping } from "./types";

export interface SceneTemplate { id: string; name: string; description: string; build(): Composition }

const react = (source: ReactiveMapping["source"], target: ReactiveMapping["target"], amount: number, min: number, max: number, smoothing = 0.6): ReactiveMapping =>
  ({ source, target, amount, smoothing, sensitivity: 1, min, max });
const text = (t: string, over: Record<string, unknown> = {}) => makeLayer("text", { name: t.split("\n")[0].slice(0, 30), text: t, ...over });
const grad = (from: string, to: string, angle = 90, name = "Background") => makeLayer("gradient", { name, from, to, angle });
const vis = (over: Record<string, unknown> = {}) => makeLayer("visualiser", { name: "Visualiser", ...over });
const logoSlot = (name = "Logo (choose from Media Library)", over: Record<string, unknown> = {}) => makeLayer("image", { name, transform: { x: 0.97, y: 0.04, scale: 0.2, rotation: 0, anchor: "top-right" }, ...over });
const make = (name: string, layers: Layer[]): Composition => { const r = validateComposition({ version: COMPOSITION_VERSION, id: newId("c"), name, aspect: "16:9", background: "#000000", layers }); if (!r.ok) throw new Error(r.error); return r.comp; };

export const TEMPLATES: SceneTemplate[] = [
  { id: "scouts-disco", name: "Scouts Disco", description: "Bright, friendly colours with a gentle visualiser and a welcome banner.", build: () => make("Scouts Disco", [
    grad("#0b3d91", "#1a7a3e", 120), vis({ opacity: 0.85, blend: "screen" }), text("SCOUTS DISCO", { transform: { x: 0.5, y: 0.14, scale: 1, rotation: 0, anchor: "center" }, size: 0.11, color: "#ffd23f" }), logoSlot()]) },
  { id: "christmas-party", name: "Christmas Party", description: "Deep red and green with a festive title and a soft pulse.", build: () => make("Christmas Party", [
    grad("#5a0a12", "#0c3b22", 100), vis({ opacity: 0.7, blend: "screen" }), makeLayer("effect", { name: "Pulse ring", effect: "pulse-ring", color: "#ffd9a0", intensity: 0.6, reactive: [react("beat", "intensity", 1, 0.2, 1)] }),
    text("CHRISTMAS\nPARTY 2026", { transform: { x: 0.5, y: 0.5, scale: 1, rotation: 0, anchor: "center" }, size: 0.12, color: "#ffffff" }), logoSlot()]) },
  { id: "birthday", name: "Birthday Celebration", description: "Warm gradient, confetti-like visualiser and a big name banner.", build: () => make("Birthday Celebration", [
    grad("#ff4fa3", "#ffb347", 70), vis({ opacity: 0.8, blend: "add" }), text("HAPPY BIRTHDAY!", { transform: { x: 0.5, y: 0.5, scale: 1, rotation: -4, anchor: "center" }, size: 0.12, color: "#ffffff", reactive: [react("bass", "scale", 0.5, 0.97, 1.08)] })]) },
  { id: "wedding", name: "Wedding", description: "Soft, elegant and slow: warm tones, ambient visualiser, names slot.", build: () => make("Wedding", [
    grad("#2a1a2e", "#8a5a6a", 90), vis({ opacity: 0.55, blend: "screen" }), makeLayer("effect", { name: "Soft vignette", effect: "vignette", color: "#000000", intensity: 0.55 }),
    text("Alex & Sam\n12 · 06 · 2027", { transform: { x: 0.5, y: 0.5, scale: 1, rotation: 0, anchor: "center" }, size: 0.1, weight: "normal", color: "#fff4e6" })]) },
  { id: "corporate", name: "Corporate Event", description: "Clean dark blue with a calm visualiser, headline and logo slot.", build: () => make("Corporate Event", [
    grad("#0a1b33", "#10345e", 100), vis({ opacity: 0.45, blend: "screen" }), text("Annual Conference", { transform: { x: 0.06, y: 0.9, scale: 1, rotation: 0, anchor: "left" }, size: 0.07, align: "left", color: "#e8f0ff" }), logoSlot("Company logo (choose from Media Library)")]) },
  { id: "neon-nightclub", name: "Neon Nightclub", description: "Black background, additive visualiser, pulsing ring and scanlines.", build: () => make("Neon Nightclub", [
    vis({ opacity: 1, blend: "normal" }), makeLayer("effect", { name: "Scanlines", effect: "scanlines", color: "#000000", intensity: 0.35 }), makeLayer("effect", { name: "Pulse ring", effect: "pulse-ring", color: "#ff2bd6", intensity: 0.7, blend: "add", reactive: [react("beat", "intensity", 1, 0.2, 1)] })]) },
  { id: "ambient", name: "Ambient Background", description: "Slow, dim and calm — good between sets.", build: () => make("Ambient Background", [
    grad("#050816", "#101a3a", 90), vis({ opacity: 0.6, blend: "screen", reactive: [react("level", "opacity", 0.3, 0.35, 0.7, 0.9)] })]) },
  { id: "logo-visualiser", name: "Logo and Visualiser", description: "Your logo centred over the live visualiser.", build: () => make("Logo and Visualiser", [
    vis(), makeLayer("image", { name: "Logo (choose from Media Library)", transform: { x: 0.5, y: 0.5, scale: 0.45, rotation: 0, anchor: "center" } })]) },
  { id: "photo-slideshow", name: "Photo Slideshow", description: "A photo frame slot with a soft visualiser behind it (swap photos with the scene launcher).", build: () => make("Photo Slideshow", [
    grad("#0a0a12", "#1d1d2e", 90), vis({ opacity: 0.4, blend: "screen" }), makeLayer("image", { name: "Photo (choose from Media Library)", fit: "fit", transform: { x: 0.5, y: 0.5, scale: 0.8, rotation: 0, anchor: "center" } })]) },
];
export const templateById = (id: string): SceneTemplate | undefined => TEMPLATES.find((t) => t.id === id);
