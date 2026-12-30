/**
 * VML: the Layer Composer controller. Owns the working composition (the single authoritative document), undo/redo, the scene library, the
 * prepared ("next") scene, the media library mirror, the preview compositor, and publishes the composition to the audience window.
 * UI components only read `getState()` and call methods; nothing here touches audio.
 *
 *  - Program vs prepared: edits and "Take" act on the PROGRAM (what the audience sees). A scene loaded with "Prepare" goes to `next` (a small
 *    independent preview) and changes nothing on the audience output until "Take" (cut or fade through black).
 *  - Audience: the program document is sent over the existing output link whenever it changes and every 3 s (late windows catch up).
 *  - Safety: the final composite is evaluated by the CompositeGuard in the preview AND, independently, in the audience window.
 */
import type { VdjStudio } from "../studio/VdjStudio";
import type { RenderState } from "../contracts/render";
import { CompositorHost } from "./compositorHost";
import { MediaLibrary, bridge, thumbOf, type SceneRecord } from "./mediaLibrary";
import { TEMPLATES, templateById } from "./templates";
import { FILTERS, NO_FILTER, type FilterId } from "./filters";
import { NO_FX } from "./fx";
import { PLAYLISTS_KEY, playlistLayer, sanitisePlaylists, missingItems, MAX_PLAYLISTS, type Playlist } from "./playlists";
import { LAUNCHER_KEY, emptyLauncher, findSlot, sanitiseLauncher, slotLayerId, type LauncherDoc, type Slot, type SlotState } from "./launcher";
import {
  ASPECTS, addLayer, assetIds, duplicateLayer, emptyComposition, findLayer, groupLayers, isLegacyOnly, makeLayer, moveLayer, newId, placementPatch, removeLayer, ungroup, updateLayer, validateComposition,
  MAX_PINS, type AspectId, type Composition, type Layer, type LayerKind, type PinControl, type Placement,
} from "./types";
import type { GuardStatus } from "./guard";
import { VisualClock, type ClockView, type LayerAnchor as LayerAnchorT } from "./visualClock";
import { slideAtTime } from "./slideshow";
import { quantisePos, type LayerAnim } from "./animation";
import type { Meta } from "./textTemplate";
import { TITLE_TEMPLATES } from "./textTemplate";
import { svgToPoints } from "./shapes";
import { PresetLibrary, applyFxPreset } from "./presets";
import { readProp, writeProp, changedProps } from "./animBind";
import { playhead, propsFor, upsertKey, unitsToMs, emptyAnim, type TrackProp } from "./animation";
import { walk, effectivelyLocked } from "./types";
import { aspectOf, layerBox, alignDeltas, distributeDeltas, moveBy, type AlignMode } from "./geometry";

export const WORKING_KEY = "dbdj.vml.working.v1";
export type { TransitionKind } from "./transitions";
import { encodeTransition, type TransitionKind } from "./transitions";
export interface NextScene { name: string; comp: Composition; sceneId: string | null }
export interface LayerState {
  rev: number;
  comp: Composition;
  selectedId: string | null;
  next: NextScene | null;
  scenes: SceneRecord[];
  message: string | null;
  transition: { kind: TransitionKind; ms: number };
  canUndo: boolean; canRedo: boolean;
  guard: GuardStatus | null;
  /** Human-readable reason the safety guard is limiting right now ("" = not limiting). */
  safetyDetail: string;
  /** Asset ids used by the program that are missing from the library or whose file is missing. */
  missing: string[];
  /** Why the audience must not receive this composition ("" = allowed). */
  audienceBlocked: string;
  compositorActive: boolean;
  launcher: LauncherDoc; selectedIds: string[];
  playlists: Playlist[];
  slotStates: Record<string, SlotState>;
  stats: { layersDrawn: number; mediaMissing: number; frameMs: number; videos: number; videosPlaying: number; overLimit: number; error: string | null } | null;
}

const MAX_UNDO = 40;
export class LayerStudio {
  readonly media = new MediaLibrary();
  /** Authoritative PROGRAM transport (preview, audience and detached previews all follow it). */
  readonly clock = new VisualClock();
  /** The Next preview's own transport: starting, scrubbing or pausing it can never move Program. */
  readonly nextClock = new VisualClock();
  /** Provided by the application: current tempo (bpm 0 = none) for beat-based animation; and text-token values. */
  beatSource: (() => { bpm: number; beatMs: number } | null) | null = null;
  metaSource: (() => Meta) | null = null;
  readonly preview: CompositorHost | null;
  private nextHost: CompositorHost | null = null;
  private comp: Composition;
  private selected: string | null = null;
  private next: NextScene | null = null;
  private undo: string[] = []; private redo: string[] = [];
  private scenes: SceneRecord[] = [];
  private message: string | null = null;
  private tr: { kind: TransitionKind; ms: number } = { kind: "fade", ms: 800 };
  private rev = 0; private docRev = 1;
  private ls = new Set<() => void>();
  private overlay: HTMLCanvasElement | null = null; private nextCanvas: HTMLCanvasElement | null = null;
  private lastEmit = 0; private resend: ReturnType<typeof setInterval> | null = null; private lastNextDraw = 0;
  private cache: LayerState | null = null;

  constructor(private studio: VdjStudio, private storage: Pick<Storage, "getItem" | "setItem"> | null = (() => { try { return localStorage; } catch { return null; } })()) {
    this.comp = this.loadWorking(); this.launcher = this.loadLauncher(); this.playlists = this.loadPlaylists();
    this.selected = this.comp.layers[this.comp.layers.length - 1]?.id ?? null;
    let host: CompositorHost | null = null; try { host = new CompositorHost(); } catch { host = null; }
    this.preview = host;
    // The restored working document must reach the compositor now; otherwise its layers stay invisible until the first edit pushes them.
    try { host?.set(this.comp); } catch { /* the first edit will retry */ }
    this.media.onAssetChanged = (id) => { this.preview?.media.invalidate(id); this.nextHost?.media.invalidate(id); };
    studio.frameHook = (st) => this.onFrame(st);
    this.clock.play(); this.clock.activate();
  }

  // ── state ──────────────────────────────────────────────────────────────────────────────────────────────────────────
  subscribe = (l: () => void) => { this.ls.add(l); this.ensureTimers(); return () => { this.ls.delete(l); }; };
  /** `force=false` coalesces high-rate callers (frame loop, media refresh): the snapshot is invalidated at once, listeners are told at most every 250 ms, with a trailing notification so the last change is never lost. */
  private emit(force = true): void {
    this.cache = null;
    const n = performance.now();
    if (!force && n - this.lastEmit < 250) { if (!this.trail) this.trail = setTimeout(() => { this.trail = null; this.emit(true); }, 260); return; }
    this.lastEmit = n; this.rev++; this.ls.forEach((l) => l());
  }
  private trail: ReturnType<typeof setTimeout> | null = null; private wasActive = false;
  getState = (): LayerState => {
    if (this.cache) return this.cache;
    const ms = this.preview?.stats();
    const lib = this.media.getState();
    const known = new Map(lib.assets.map((a) => [a.id, a]));
    const missing = assetIds(this.comp).filter((id) => { const a = known.get(id); return !a || a.missing; });
    this.cache = {
      rev: this.rev, comp: this.comp, selectedId: this.selected, next: this.next, scenes: this.scenes, message: this.message, transition: this.tr,
      canUndo: this.undo.length > 0, canRedo: this.redo.length > 0, guard: ms ? (ms.regional.gain < ms.guard.gain ? { ...ms.regional } : ms.guard) : null, safetyDetail: ms ? (ms.regional.gain < ms.guard.gain && ms.regional.signal !== "none" ? (ms.regional.signal === "red" ? "saturated red flash" : "regional flash") : ms.guard.limited === "none" ? "" : ms.guard.limited) : "", missing, audienceBlocked: this.blockedReason(), compositorActive: !!this.preview && this.preview.active,
      launcher: this.launcher, playlists: this.playlists, slotStates: this.slotStates(), selectedIds: this.selection,
      stats: ms ? { layersDrawn: ms.layersDrawn, mediaMissing: ms.mediaMissing, frameMs: ms.frameMs, videos: ms.media.videos, videosPlaying: ms.media.playing, overLimit: ms.media.overLimit, error: ms.error } : null,
    };
    return this.cache;
  };
  selectedLayer(): Layer | null { return this.selected ? findLayer(this.comp, this.selected) : null; }
  private say(m: string | null): void { this.message = m; this.emit(); }

  /** Static gate for the audience. The runtime guard is always on; this blocks only what cannot be shown at all. */
  private blockedReason(): string {
    if (!this.preview) return "The layer compositor is unavailable in this window.";
    return "";
  }

  // ── persistence of the working document ────────────────────────────────────────────────────────────────────────────
  private loadWorking(): Composition {
    try { const raw = this.storage?.getItem(WORKING_KEY); if (raw) { const v = validateComposition(JSON.parse(raw)); if (v.ok) return v.comp; } } catch { /* fall through */ }
    return emptyComposition("Working composition");
  }
  private saveWorking(): void { try { this.storage?.setItem(WORKING_KEY, JSON.stringify(this.comp)); } catch { /* storage full: the document is still live */ } }

  // ── editing (program) ──────────────────────────────────────────────────────────────────────────────────────────────
  /** Apply a new program document. `record` pushes undo; the audience gets it on the next publish. */
  private commit(next: Composition, record = true, tMs = 0, kind: TransitionKind = "fade"): void {
    if (this.recordId && !this.gesture) next = this.autoKey(this.comp, next);
    if (next === this.comp) return;
    if (record) { this.undo.push(JSON.stringify(this.comp)); if (this.undo.length > MAX_UNDO) this.undo.shift(); this.redo = []; }
    this.syncAnchors(this.comp, next);
    this.comp = next; this.docRev++; if (!this.launching) this.progScene = this.nextProgScene; this.nextProgScene = null;
    const startMono = this.clock.mono();
    this.preview?.set(next, tMs, kind, startMono); this.saveWorking(); this.publish(tMs > 0 ? encodeTransition(kind, tMs) : 0, tMs > 0 ? { kind, ms: tMs, at: startMono } : undefined); this.message = null; this.emit();
  }
  undoEdit(): void { const j = this.undo.pop(); if (!j) return; this.redo.push(JSON.stringify(this.comp)); const v = validateComposition(JSON.parse(j)); if (v.ok) { this.commit(v.comp, false); } }
  redoEdit(): void { const j = this.redo.pop(); if (!j) return; this.undo.push(JSON.stringify(this.comp)); const v = validateComposition(JSON.parse(j)); if (v.ok) this.commit(v.comp, false); }
  select(id: string | null): void { this.selected = id; this.emit(); }
  addLayer(kind: LayerKind, over: Record<string, unknown> = {}): string | null {
    const l = makeLayer(kind, over);
    const sel = this.selectedLayer();
    const n = addLayer(this.comp, l, sel && sel.kind === "group" && kind !== "group" ? sel.id : undefined);
    if (n === this.comp) { this.say(kind === "visualiser" ? "Up to 4 visualiser layers are allowed. They all show the same live visual (there is one renderer), each with its own position, blend and opacity." : "No more layers can be added (limit reached)."); return null; }
    this.commit(n); this.selected = l.id; this.emit(); return l.id;
  }
  /** Add an image or video layer for a library asset, full-screen for backgrounds or centred for logos/photos. */
  addAsset(assetId: string, placement: Placement = "centre"): string | null {
    const a = this.media.byId(assetId); if (!a) { this.say("That media item is not in the library."); return null; }
    const p = placementPatch(a.kind === "video" ? "full" : placement);
    return this.addLayer(a.kind, { name: a.name.slice(0, 40), assetId, fit: p.fit, transform: p.transform });
  }
  removeLayer(id: string): void { const l = findLayer(this.comp, id); if (l?.locked) { this.say("Unlock the layer before deleting it."); return; } const n = removeLayer(this.comp, id); if (this.selected === id) this.selected = null; this.commit(n); }
  duplicateLayer(id: string): void { const before = this.comp; const n = duplicateLayer(before, id); if (n !== before) { this.commit(n); } }
  moveLayer(id: string, toIndex: number): void { this.commit(moveLayer(this.comp, id, toIndex)); }
  update(id: string, patch: Partial<Layer> | ((l: Layer) => Layer), record = true): void {
    const l = findLayer(this.comp, id); if (!l) return;
    if (l.locked && !(typeof patch === "object" && Object.keys(patch).every((k) => k === "locked" || k === "name" || k === "visible"))) { this.say("This layer is locked."); return; }
    this.commit(updateLayer(this.comp, id, patch), record);
  }
  rename(id: string, name: string): void { this.update(id, { name: name.trim().slice(0, 60) || "Layer" }); }
  toggleVisible(id: string): void { const l = findLayer(this.comp, id); if (l) this.update(id, { visible: !l.visible }); }
  toggleLock(id: string): void { const l = findLayer(this.comp, id); if (l) this.update(id, { locked: !l.locked }); }
  placeLayer(id: string, p: Placement): void { const pp = placementPatch(p); this.update(id, (l) => ({ ...l, transform: pp.transform, ...(l.kind === "image" || l.kind === "video" ? { fit: pp.fit } : {}) } as Layer)); }
  assignAsset(id: string, assetId: string | null): void { this.update(id, (l) => ((l.kind === "image" || l.kind === "video") ? { ...l, assetId } : l) as Layer); }
  videoCommand(id: string, c: "restart" | "play" | "pause" | "stop"): void {
    this.update(id, (l) => { if (l.kind !== "video") return l; return c === "restart" ? { ...l, restart: l.restart + 1, playing: true } : c === "play" ? { ...l, playing: true } : c === "pause" ? { ...l, playing: false } : { ...l, playing: false, restart: l.restart + 1 }; });
  }
  group(ids: string[]): void { this.commit(groupLayers(this.comp, ids)); }
  ungroup(id: string): void { this.commit(ungroup(this.comp, id)); }
  setAspect(a: AspectId): void { if (a in ASPECTS) this.commit({ ...this.comp, aspect: a }); }
  setBackground(c: string): void { if (/^#[0-9a-fA-F]{6}$/.test(c)) this.commit({ ...this.comp, background: c.toLowerCase() }, false); this.saveWorking(); }
  setCompName(n: string): void { this.commit({ ...this.comp, name: n.trim().slice(0, 60) || "Composition" }, false); }
  setTransition(p: Partial<{ kind: TransitionKind; ms: number }>): void { this.tr = { kind: p.kind ?? this.tr.kind, ms: Math.max(200, Math.min(3000, p.ms ?? this.tr.ms)) }; this.emit(); }
  /** Replace the program with a fresh composition (templates, "new"). Uses the configured transition when the audience is live. */
  loadComposition(c: Composition, viaTransition = true): void { this.clock.activate(); this.selected = c.layers[c.layers.length - 1]?.id ?? null; this.commit(c, true, viaTransition && this.tr.kind !== "cut" ? this.tr.ms : 0, this.tr.kind); }
  newFromTemplate(id: string): void { const t = templateById(id); if (!t) return; const c = t.build(); this.loadComposition(c); this.say(`Template “${t.name}” loaded. Edit anything; save it as a scene to keep it.`); }
  resetToVisualiserOnly(): void { this.loadComposition(emptyComposition("Working composition")); }


  // ── editing helpers (WP2): copy/paste, align, snap, nudge, reset ──
  private clipLayer: Layer | null = null; private clipStyle: Pick<Layer, "opacity" | "blend" | "filter" | "fx"> | null = null;
  copyLayer(id: string): void { const l = findLayer(this.comp, id); if (!l) return; if (l.kind === "group") { this.say("Groups can’t be copied yet — duplicate the group instead."); return; } this.clipLayer = JSON.parse(JSON.stringify(l)); this.say(`Copied “${l.name}”.`); }
  pasteLayer(): string | null {
    const c = this.clipLayer; if (!c) { this.say("Nothing copied."); return null; }
    const l = { ...JSON.parse(JSON.stringify(c)), id: newId(), name: `${c.name} copy`.slice(0, 60), transform: { ...c.transform, x: Math.min(1.2, c.transform.x + 0.03), y: Math.min(1.2, c.transform.y + 0.03) } } as Layer;
    const n = addLayer(this.comp, l); if (n === this.comp) { this.say("No more layers can be added (limit reached)."); return null; }
    this.commit(n); this.selected = l.id; this.emit(); return l.id;
  }
  copyStyle(id: string): void { const l = findLayer(this.comp, id); if (!l) return; this.clipStyle = JSON.parse(JSON.stringify({ opacity: l.opacity, blend: l.blend, filter: l.filter, fx: l.fx })); this.say("Style copied."); }
  pasteStyle(id: string): void { const s = this.clipStyle; if (!s) { this.say("No style copied."); return; } this.update(id, JSON.parse(JSON.stringify(s)) as Partial<Layer>); }
  resetFx(id: string): void { this.update(id, { fx: { ...NO_FX, mask: { ...NO_FX.mask } }, filter: { ...NO_FILTER } } as Partial<Layer>); }
  resetTransform(id: string): void { this.update(id, (l) => ({ ...l, transform: { x: 0.5, y: 0.5, scale: 1, rotation: 0, anchor: "center" } }) as Layer); }
  /** Align the layer’s box to an edge/centre of the frame (rotation ignored). */
  alignLayer(id: string, to: "left" | "hcenter" | "right" | "top" | "vmiddle" | "bottom"): void {
    this.update(id, (l) => {
      const a = { center: [0.5, 0.5], "top-left": [0, 0], top: [0.5, 0], "top-right": [1, 0], left: [0, 0.5], right: [1, 0.5], "bottom-left": [0, 1], bottom: [0.5, 1], "bottom-right": [1, 1] }[l.transform.anchor] ?? [0.5, 0.5]; const s = l.transform.scale, t = { ...l.transform };
      if (to === "left") t.x = a[0] * s; else if (to === "right") t.x = 1 - (1 - a[0]) * s; else if (to === "hcenter") t.x = 0.5 - (0.5 - a[0]) * s;
      else if (to === "top") t.y = a[1] * s; else if (to === "bottom") t.y = 1 - (1 - a[1]) * s; else t.y = 0.5 - (0.5 - a[1]) * s;
      return { ...l, transform: t } as Layer;
    });
  }
  /** Snap position to a grid (1/20 of the frame) and optionally to the centre lines. */
  snapLayer(id: string, grid = 0.05): void { this.update(id, (l) => { const q = (v: number) => { const r = Math.round(v / grid) * grid; return Math.abs(v - 0.5) < grid / 2 ? 0.5 : Math.round(r * 1e4) / 1e4; }; return { ...l, transform: { ...l.transform, x: q(l.transform.x), y: q(l.transform.y) } } as Layer; }); }
  nudge(id: string, dx: number, dy: number): void { this.update(id, (l) => ({ ...l, transform: { ...l.transform, x: Math.max(-1, Math.min(2, l.transform.x + dx)), y: Math.max(-1, Math.min(2, l.transform.y + dy)) } }) as Layer, false); }

  // ── Creative Studio: selection, gestures, multi-layer edits ───────────────────────────────────────────────────────────
  private multi: string[] = [];
  get selection(): string[] { const ids = this.multi.filter((id) => !!findLayer(this.comp, id)); return ids.length ? ids : this.selected ? [this.selected] : []; }
  /** Replace the selection (primary = last). Hidden layers can be selected from the list; locked layers can be selected but never transformed. */
  selectMany(ids: string[], primary?: string): void { const ok = ids.filter((id) => !!findLayer(this.comp, id)); this.multi = ok; this.selected = primary && ok.includes(primary) ? primary : ok[ok.length - 1] ?? null; this.emit(); }
  toggleSelect(id: string): void { const cur = this.selection; this.selectMany(cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id], cur.includes(id) ? undefined : id); }
  selectAll(): void { const ids: string[] = []; walk(this.comp.layers, (l, p) => { if (!p) ids.push(l.id); }); this.selectMany(ids); }
  /** Natural size of a layer's decoded media (selection bounds). */
  dimsOf(l: Layer): { w: number; h: number } | null { return this.preview?.media.dims(l as { kind: string; id: string; assetId?: string | null }) ?? null; }
  isLocked(id: string): boolean { return effectivelyLocked(this.comp, id); }
  private gesture: { before: string } | null = null; private liveTimer: ReturnType<typeof setTimeout> | null = null; private liveDirty = false;
  /** Start a drag/resize/rotate: ONE undo step for the whole gesture. */
  beginGesture(): void { if (this.gesture) return; this.gesture = { before: JSON.stringify(this.comp) }; }
  /** Apply an in-gesture change: the local preview updates at once; save and audience publish are throttled (~30 Hz). */
  liveEdit(fn: (c: Composition) => Composition): void {
    let next = fn(this.comp); if (next === this.comp) return;
    if (this.recordId) next = this.autoKey(this.comp, next);
    this.comp = next; this.docRev++; this.preview?.set(next, 0); this.liveDirty = true; this.emit(false);
    if (!this.liveTimer) this.liveTimer = setTimeout(() => { this.liveTimer = null; if (this.liveDirty) { this.liveDirty = false; this.publish(0); } }, 33);
  }
  endGesture(): void {
    const g = this.gesture; this.gesture = null; if (this.liveTimer) { clearTimeout(this.liveTimer); this.liveTimer = null; }
    if (!g) return; this.saveWorking(); this.publish(0);
    if (g.before !== JSON.stringify(this.comp)) { this.undo.push(g.before); if (this.undo.length > MAX_UNDO) this.undo.shift(); this.redo = []; }
    this.emit();
  }
  /** One undo step for an edit that touches several layers. Locked layers (or layers in locked groups) are skipped. */
  updateMany(ids: string[], fn: (l: Layer) => Layer, record = true): number {
    let c = this.comp, n = 0;
    for (const id of ids) { const l = findLayer(c, id); if (!l || effectivelyLocked(c, id)) continue; const m = updateLayer(c, id, fn(l)); if (m !== c) { c = m; n++; } }
    if (n) this.commit(c, record); else if (ids.length) this.say("The selected layers are locked.");
    return n;
  }
  alignSelection(mode: AlignMode, to: "selection" | "canvas"): void {
    const ids = this.selection.filter((id) => !effectivelyLocked(this.comp, id)); const asp = aspectOf(this.comp.aspect);
    const boxes = new Map(ids.flatMap((id) => { const l = findLayer(this.comp, id); return l ? [[id, layerBox(l, asp, this.dimsOf(l))] as const] : []; }));
    const d = alignDeltas(boxes, asp, mode, ids.length < 2 ? "canvas" : to);
    this.updateMany([...d.keys()], (l) => { const v = d.get(l.id)!; return { ...l, transform: moveBy(l, asp, v.x, v.y) } as Layer; });
  }
  distributeSelection(axis: "h" | "v"): void {
    const asp = aspectOf(this.comp.aspect); const ids = this.selection.filter((id) => !effectivelyLocked(this.comp, id));
    const boxes = new Map(ids.flatMap((id) => { const l = findLayer(this.comp, id); return l ? [[id, layerBox(l, asp, this.dimsOf(l))] as const] : []; }));
    const d = distributeDeltas(boxes, axis); if (!d.size) { this.say("Select three or more layers to distribute."); return; }
    this.updateMany([...d.keys()], (l) => { const v = d.get(l.id)!; return { ...l, transform: moveBy(l, asp, v.x, v.y) } as Layer; });
  }
  groupSelection(): void { const ids = this.selection; if (!ids.length) return; const before = this.comp; const n = groupLayers(before, ids); if (n === before) { this.say("Those layers can’t be grouped (locked, visualiser, or group full)."); return; } this.commit(n); const g = n.layers.find((l) => l.kind === "group" && l.children.some((k) => ids.includes(k.id))); if (g) this.selectMany([g.id]); }
  ungroupSelection(): void { let c = this.comp; const out: string[] = []; for (const id of this.selection) { const l = findLayer(c, id); if (l?.kind === "group" && !l.locked) { out.push(...l.children.map((k) => k.id)); c = ungroup(c, id); } } if (c !== this.comp) { this.commit(c); this.selectMany(out); } }
  /** Z-order for the selection (top-level and group-local). */
  reorder(ids: string[], how: "front" | "back" | "forward" | "backward"): void {
    let c = this.comp;
    const order = how === "front" || how === "forward" ? ids : [...ids].reverse();
    for (const id of order) {
      const parent = (() => { let p: Layer[] = c.layers; walk(c.layers, (l) => { if (l.kind === "group" && l.children.some((k) => k.id === id)) p = l.children; }); return p; })();
      const i = parent.findIndex((l) => l.id === id); if (i < 0) continue;
      c = moveLayer(c, id, how === "front" ? parent.length - 1 : how === "back" ? 0 : how === "forward" ? Math.min(parent.length - 1, i + 1) : Math.max(0, i - 1));
    }
    if (c !== this.comp) this.commit(c);
  }
  setLockMany(ids: string[], locked: boolean): void { let c = this.comp; for (const id of ids) c = updateLayer(c, id, { locked } as Partial<Layer>); if (c !== this.comp) this.commit(c); }
  setVisibleMany(ids: string[], visible: boolean): void { let c = this.comp; for (const id of ids) c = updateLayer(c, id, { visible } as Partial<Layer>); if (c !== this.comp) this.commit(c); }
  deleteSelection(): void { let c = this.comp; let n = 0; for (const id of this.selection) { const m = removeLayer(c, id); if (m !== c) { c = m; n++; } } if (n) { this.multi = []; this.selected = null; this.commit(c); } else if (this.selection.length) this.say("Unlock the layer(s) before deleting."); }
  duplicateSelection(): void { let c = this.comp; const out: string[] = []; for (const id of this.selection) { const m = duplicateLayer(c, id); if (m !== c) { c = m; } } if (c !== this.comp) { this.commit(c); void out; } }
  /** Paste a layer's animation/effects to every selected layer. */
  pasteStyleToSelection(): void { for (const id of this.selection) this.pasteStyle(id); }

  // ── performance: master, grade, pins ──────────────────────────────────────────────────────────────────────────────
  private mTimer: ReturnType<typeof setTimeout> | null = null; private mLast = 0; private mPending: number | null = null;
  /** Master visual intensity (0..1). Only ever dims the final picture; rate-limited so a slider drag is cheap. */
  setMaster(v: number): void {
    const x = Math.max(0, Math.min(1, Number.isFinite(v) ? v : 1)); this.mPending = x;
    const apply = () => { this.mTimer = null; this.mLast = performance.now(); const p = this.mPending; this.mPending = null; if (p !== null && p !== this.comp.master) this.commit({ ...this.comp, master: p }, false); };
    if (performance.now() - this.mLast >= 80) apply(); else if (!this.mTimer) this.mTimer = setTimeout(apply, 80);
  }
  setGrade(id: FilterId, amount = 1): void { this.commit({ ...this.comp, grade: { id, amount: Math.max(0, Math.min(1, amount)) } }, false); }
  isPinned(layerId: string, control: PinControl): boolean { return this.comp.pins.some((p) => p.layerId === layerId && p.control === control); }
  togglePin(layerId: string, control: PinControl): void {
    if (!findLayer(this.comp, layerId)) return;
    if (this.isPinned(layerId, control)) { this.commit({ ...this.comp, pins: this.comp.pins.filter((p) => !(p.layerId === layerId && p.control === control)) }, false); return; }
    if (this.comp.pins.length >= MAX_PINS) { this.say(`Up to ${MAX_PINS} controls can be pinned.`); return; }
    this.commit({ ...this.comp, pins: [...this.comp.pins, { layerId, control }] }, false);
  }

  // ── launcher (clip / scene grid) ──────────────────────────────────────────────────────────────────────────────────
  private launcher: LauncherDoc; private preparedSlot: string | null = null; private progScene: string | null = null; private launching = false;
  private oneShots = new Map<string, ReturnType<typeof setTimeout>>();
  private loadLauncher(): LauncherDoc { try { const raw = this.storage?.getItem(LAUNCHER_KEY); if (raw) return sanitiseLauncher(JSON.parse(raw)); } catch { /* default */ } return emptyLauncher(); }
  editLauncher(fn: (d: LauncherDoc) => LauncherDoc): void { this.launcher = sanitiseLauncher(fn(this.launcher)); try { this.storage?.setItem(LAUNCHER_KEY, JSON.stringify(this.launcher)); } catch { /* still live */ } this.emit(); }
  /** Why a slot cannot be launched right now ("" = fine). */
  slotUnavailable(s: Slot): string {
    if (s.kind === "scene") return this.scenes.some((x) => x.id === s.ref) ? "" : "That scene no longer exists.";
    if (s.kind === "effect") return (FILTERS as readonly string[]).includes(s.ref) ? "" : "Unknown look.";
    if (s.kind === "playlist") return this.playlistUnavailable(s.ref);
    const a = this.media.byId(s.ref);
    if (!a) return "That media item is not in the library."; if (a.missing) return "That media file is missing — relink it in the Media Library.";
    if (s.kind === "video" && a.kind !== "video") return "That item is not a video."; if (s.kind !== "video" && a.kind !== "image") return "That item is not an image.";
    return "";
  }
  private playlistUnavailable(ref: string): string {
    const p = this.playlists.find((x) => x.id === ref); if (!p) return "That playlist no longer exists.";
    if (p.items.length === 0) return "That playlist is empty.";
    return missingItems(p, (id) => this.media.byId(id)) >= p.items.length ? "All media in that playlist is missing — relink it in the Media Library." : "";
  }

  // ── playlists / slideshows (WP5) ──
  private playlists: Playlist[];
  private loadPlaylists(): Playlist[] { try { const raw = this.storage?.getItem(PLAYLISTS_KEY); if (raw) return sanitisePlaylists(JSON.parse(raw)); } catch { /* none */ } return []; }
  savePlaylist(p: Playlist): void {
    const next = this.playlists.some((x) => x.id === p.id) ? this.playlists.map((x) => (x.id === p.id ? p : x)) : [...this.playlists, p].slice(0, MAX_PLAYLISTS);
    this.playlists = sanitisePlaylists(next); try { this.storage?.setItem(PLAYLISTS_KEY, JSON.stringify(this.playlists)); } catch { /* still live */ } this.emit();
  }
  deletePlaylist(id: string): void { this.playlists = this.playlists.filter((x) => x.id !== id); try { this.storage?.setItem(PLAYLISTS_KEY, JSON.stringify(this.playlists)); } catch { /* */ } this.emit(); }
  /** Add a slideshow layer showing a saved playlist (full-screen). */
  addPlaylistLayer(id: string): string | null {
    const p = this.playlists.find((x) => x.id === id); if (!p) return null; if (p.items.length === 0) { this.say("Add some media to the playlist first."); return null; }
    const l = playlistLayer(p); const n = addLayer(this.comp, l); if (n === this.comp) { this.say("No more layers can be added (limit reached)."); return null; }
    this.commit(n); this.selected = l.id; this.emit(); return l.id;
  }
  /** Put a saved playlist into NEXT (program unchanged until TAKE). */
  preparePlaylist(id: string): void {
    const p = this.playlists.find((x) => x.id === id); if (!p || p.items.length === 0) { this.say("That playlist is empty or missing."); return; }
    const c = addLayer(this.comp, playlistLayer(p)); this.setNext({ name: p.name, comp: { ...c, id: newId("c") }, sceneId: null });
  }
  /** The saved scene currently on the program (null when the program was edited or never recalled). */
  programSceneId(): string | null { return this.progScene; }
  hasScene(id: string): boolean { return this.scenes.some((x) => x.id === id); }
  hasPlaylist(id: string): boolean { return this.playlists.some((x) => x.id === id); }
  slideCommand(id: string, c: "next" | "prev" | "restart" | "play" | "pause"): void {
    this.update(id, (l) => { if (l.kind !== "slideshow") return l; return c === "next" ? { ...l, skip: l.skip + 1 } : c === "prev" ? { ...l, skip: l.skip - 1 } : c === "restart" ? { ...l, restart: l.restart + 1, playing: true } : { ...l, playing: c === "play" }; }, false);
  }
  private slotActive(s: Slot): boolean {
    if (s.kind === "scene") return this.progScene === s.ref;
    if (s.kind === "effect") return this.comp.grade.id === s.ref && this.comp.grade.id !== "none";
    return !!findLayer(this.comp, slotLayerId(s));
  }
  slotStates(): Record<string, SlotState> {
    const out: Record<string, SlotState> = {};
    for (const b of this.launcher.banks) for (const s of b.slots) {
      if (!s) continue;
      out[s.id] = this.slotUnavailable(s) ? "unavailable" : this.slotActive(s) ? "active" : (this.preparedSlot === s.id || (s.kind === "scene" && this.next?.sceneId === s.ref)) ? "prepared" : "available";
    }
    return out;
  }
  /** Put a slot's content into (or take it out of) a composition. Pure with respect to the studio state. */
  private applySlot(c: Composition, s: Slot, on: boolean): Composition {
    if (s.kind === "effect") return { ...c, grade: on ? { id: s.ref as FilterId, amount: 1 } : { ...NO_FILTER } };
    const lid = slotLayerId(s); const ex = findLayer(c, lid);
    if (!on) return ex ? removeLayer(c, lid) : c;
    if (ex) return ex.kind === "video" ? updateLayer(c, lid, (l) => (l.kind === "video" ? { ...l, restart: l.restart + 1, playing: true, loop: s.mode !== "oneshot" } : l)) : c;
    if (s.kind === "playlist") { const pl = this.playlists.find((x) => x.id === s.ref); return pl ? addLayer(c, playlistLayer(pl, { id: lid, name: s.name, repeat: s.mode === "loop" ? true : pl.repeat })) : c; }
    const a = this.media.byId(s.ref); if (!a) return c;
    const p = placementPatch(s.kind === "video" || s.kind === "image" ? "full" : "centre");
    const layer = a.kind === "video"
      ? makeLayer("video", { id: lid, name: s.name, assetId: s.ref, fit: p.fit, transform: p.transform, loop: s.mode !== "oneshot", restart: 1, playing: true })
      : makeLayer("image", { id: lid, name: s.name, assetId: s.ref, fit: p.fit, transform: p.transform });
    return addLayer(c, layer);
  }
  private setSlot(s: Slot, on: boolean): void {
    const n = this.applySlot(this.comp, s, on);
    if (n === this.comp) { if (on && s.kind !== "effect" && !findLayer(this.comp, slotLayerId(s))) this.say("No more layers can be added (limit reached)."); return; }
    this.launching = true; try { this.commit(n); } finally { this.launching = false; }
    const t = this.oneShots.get(s.id); if (t) { clearTimeout(t); this.oneShots.delete(s.id); }
    if (on && s.mode === "oneshot" && s.kind === "video") {
      const d = this.media.byId(s.ref)?.duration; const ms = Math.max(1000, Math.min(600000, (d && d > 0 ? d : 5) * 1000 + 300));
      this.oneShots.set(s.id, setTimeout(() => { this.oneShots.delete(s.id); this.setSlot(s, false); }, ms));
    }
  }
  /** Trigger a slot. "down" is the press (or click), "up" the release (only Hold mode reacts to it). Never bypasses the guard or blackout. */
  launch(slotId: string, phase: "down" | "up" = "down"): void {
    const s = findSlot(this.launcher, slotId); if (!s) return;
    if (phase === "up") { if (s.mode === "hold" && s.kind !== "scene") this.setSlot(s, false); return; }
    const why = this.slotUnavailable(s); if (why) { this.say(why); return; }
    if (s.kind === "scene") { this.prepare(s.ref); if (s.mode === "take") this.take(); return; }
    if (s.mode === "prepare") {
      const c = this.applySlot(this.comp, s, true);
      this.preparedSlot = s.id; this.setNext({ name: s.name, comp: { ...c, id: newId("c") }, sceneId: null }); return;
    }
    if (s.mode === "toggle" || s.mode === "loop") { this.setSlot(s, !this.slotActive(s)); return; }
    this.setSlot(s, true);
  }

  // ── scenes ──────────────────────────────────────────────────────────────────────────────────────────────────────────
  async refreshScenes(): Promise<void> { const b = bridge(); if (!b) return; try { this.scenes = await b.scenes.list(); } catch { this.scenes = []; } this.emit(); }
  private inited = false;
  async init(): Promise<void> { await this.media.refresh(); await this.refreshScenes(); if (!this.inited) { this.inited = true; this.media.subscribe(() => this.emit(false)); } }
  async saveScene(name: string, id?: string): Promise<string | null> {
    const b = bridge(); if (!b) { this.say("Saving scenes needs the desktop app."); return null; }
    const prev = id ? this.scenes.find((s) => s.id === id) : undefined;
    const sid = id ?? newId("s");
    const r = await b.scenes.save({ id: sid, name: name.trim() || this.comp.name, composition: { ...this.comp, id: sid }, tags: prev?.tags ?? [], favourite: prev?.favourite ?? false, collection: prev?.collection ?? null, template: prev?.template ?? null });
    if (!r.ok) { this.say(`Could not save: ${r.error ?? "error"}`); return null; }
    await this.captureThumb(r.id!);
    await this.refreshScenes(); await this.media.refresh(); this.say(`Saved “${name.trim() || this.comp.name}”.`); return r.id ?? null;
  }
  private async captureThumb(sceneId: string): Promise<void> {
    try {
      const src = this.preview && this.preview.active ? this.preview.canvas : this.studio.previewCanvas();
      if (!src || !src.width) return;
      // The preview canvas is only readable in the frame task for WebGL; the composite 2D canvas always is. For a plain visualiser scene use a one-shot draw.
      const t = await thumbOf(src, src.width, src.height); if (t) await bridge()?.scenes.setThumb(sceneId, t);
    } catch { /* thumbnails are optional */ }
  }
  private sceneComp(s: SceneRecord): Composition | null { const v = validateComposition(s.composition); return v.ok ? v.comp : null; }
  /** Recall onto the PROGRAM (audience sees it, with the chosen transition). */
  recall(id: string): void { const s = this.scenes.find((x) => x.id === id); const c = s && this.sceneComp(s); if (!s || !c) { this.say("That scene could not be loaded."); return; } this.nextProgScene = s.id; this.loadComposition({ ...c, id: newId("c") }); this.say(s.missingAssets.length ? `Scene “${s.name}” loaded. ${s.missingAssets.length} media file(s) are missing — relink them in the Media Library.` : `Scene “${s.name}” loaded.`); }
  /** Prepare: load into the NEXT slot only. The audience output does not change. */
  prepare(id: string): void { const s = this.scenes.find((x) => x.id === id); const c = s && this.sceneComp(s); if (!s || !c) { this.say("That scene could not be loaded."); return; } this.setNext({ name: s.name, comp: { ...c, id: newId("c") }, sceneId: s.id }); }
  prepareTemplate(id: string): void { const t = templateById(id); if (t) this.setNext({ name: t.name, comp: t.build(), sceneId: null }); }
  private nextProgScene: string | null = null;
  private setNext(n: NextScene | null): void {
    this.next = n; if (!n) this.preparedSlot = null;
    if (n) { this.nextClock.restart(); this.nextClock.play(); }
    if (n) { try { this.nextHost ??= new CompositorHost(); this.nextHost.resize(320, 180); this.nextHost.set(n.comp); } catch { this.nextHost = null; } } else { this.nextHost?.dispose(); this.nextHost = null; }
    this.emit();
  }
  clearNext(): void { this.setNext(null); }
  /** TAKE: the prepared scene becomes the program, using the selected transition. */
  take(): void { const n = this.next; if (!n) return; this.nextProgScene = n.sceneId; this.preparedSlot = null; this.loadComposition(n.comp, true); this.setNext(null); this.say(`On air: “${n.name}”.`); }
  async renameScene(id: string, name: string): Promise<void> { const s = this.scenes.find((x) => x.id === id); const c = s && this.sceneComp(s); if (!s || !c) return; await bridge()?.scenes.save({ ...s, name, composition: c }); await this.refreshScenes(); }
  async patchScene(id: string, p: Partial<Pick<SceneRecord, "tags" | "favourite" | "collection">>): Promise<void> { const s = this.scenes.find((x) => x.id === id); const c = s && this.sceneComp(s); if (!s || !c) return; await bridge()?.scenes.save({ ...s, ...p, composition: c }); await this.refreshScenes(); }
  async duplicateScene(id: string): Promise<void> { const s = this.scenes.find((x) => x.id === id); const c = s && this.sceneComp(s); if (!s || !c) return; const sid = newId("s"); await bridge()?.scenes.save({ ...s, id: sid, name: `${s.name} copy`.slice(0, 60), composition: { ...c, id: sid } }); await this.refreshScenes(); }
  async deleteScene(id: string): Promise<void> { await bridge()?.scenes.remove(id); await this.refreshScenes(); await this.media.refresh(); }
  async exportScene(id: string): Promise<void> { const ok = await bridge()?.scenes.export(id); this.say(ok ? "Scene exported (media files are referenced by id, not included)." : null); }
  /** Save an imported scene composition as a NEW scene record (used by show-package import; never overwrites). */
  async saveImportedScene(name: string, comp: Composition): Promise<string | null> {
    const b = bridge(); if (!b) return null; const r = await b.scenes.save({ id: comp.id, name, composition: comp, tags: ["imported"], favourite: false, collection: null, template: null }); await this.refreshScenes(); return r.ok ? comp.id : null;
  }
  async importScene(): Promise<void> { const r = await bridge()?.scenes.import(); if (r?.ok) { await this.refreshScenes(); this.say("Scene imported. Media it references shows as missing until you relink or import it."); } else if (r?.error) this.say(r.error); }
  templates = TEMPLATES;

  // ── audience publishing ────────────────────────────────────────────────────────────────────────────────────────────
  private publish(tMs = 0, tr?: { kind: string; ms: number; at: number }): void {
    const out = this.studio.output; if (!out) return;
    try { out.sendComposition(this.docRev, JSON.stringify(this.comp), tMs, tr); this.publishClock(); } catch { /* the audience keeps its previous picture */ }
  }
  /** Send the program transport state (cheap; repeated every 100 ms so late or reconnecting windows resynchronise within a tick). */
  publishClock(): void { try { this.updateTempo(); } catch { /* next tick */ } const out = this.studio.output; if (!out) return; try { out.sendClock(this.clock.state()); } catch { /* next tick */ } }
  private ensureTimers(): void {
    if (this.resend) return;
    this.resend = setInterval(() => { if (this.studio.output?.hasPeerPort()) this.publish(0); }, 3000);
    this.clockTimer = setInterval(() => { if (this.studio.output?.hasPeerPort()) this.publishClock(); else try { this.updateTempo(); } catch { /* next tick */ } }, 100);
  }

  // ── frame hook ─────────────────────────────────────────────────────────────────────────────────────────────────────
  bindPreview(overlay: HTMLCanvasElement | null): void { this.overlay = overlay; if (overlay && this.preview) { /* the host draws into its own canvas; the overlay is a mirror target */ } }
  bindNext(c: HTMLCanvasElement | null): void { this.nextCanvas = c; }
  private onFrame(st: RenderState): void {
    const host = this.preview; if (!host) return;
    const vis = this.studio.previewCanvas();
    if (host.active && (this.overlay || this.taps.size)) {
      const [aw, ah] = ASPECTS[this.comp.aspect];
      host.resize(960, Math.round((960 * ah) / aw));
      host.frame({ visualiser: vis, audio: st.audio, safety: st.safety, blackout: st.blackout, clock: this.clock.view(), meta: this.metaSource?.() });
      const c = host.canvas;
      if (this.overlay) {
        const o = this.overlay;
        if (o.width !== c.width || o.height !== c.height) { o.width = c.width; o.height = c.height; }
        o.getContext("2d")?.drawImage(c, 0, 0);
        if (o.style.display === "none") o.style.display = "block";
      }
      if (host.active !== this.wasActive) { this.wasActive = host.active; this.emit(true); } else this.emit(false);
    } else if (this.overlay && this.overlay.style.display !== "none") { this.overlay.style.display = "none"; host.media.pauseAll(); this.wasActive = false; this.emit(true); }
    // Taps (Mini DJ preview, Performance workspace) get the FINAL picture, in the same task as the draw (the WebGL canvas is not preserved).
    if (this.taps.size) { const final = host.active ? host.canvas : vis; for (const t of [...this.taps]) { try { t(st, final); } catch { /* a tap never affects output */ } } }
    if (this.next && this.nextHost && this.nextCanvas && st.quality && performance.now() - this.lastNextDraw > 66) {
      this.lastNextDraw = performance.now();
      this.nextHost.frame({ visualiser: vis, audio: st.audio, safety: st.safety, blackout: st.blackout, clock: this.nextClock.view(), meta: this.metaSource?.() });
      const c = this.nextHost.canvas, o = this.nextCanvas;
      if (o.width !== c.width) { o.width = c.width; o.height = c.height; }
      o.getContext("2d")?.drawImage(c, 0, 0);
    }
  }

  private clockTimer: ReturnType<typeof setInterval> | null = null;
  // ── shared visual transport (Creative Studio WP1) ──────────────────────────────────────────────────────────────────
  /** Keep per-layer timelines (slideshow position, video position, animation start) in step with edits made through ANY path (composer, Perform, Launchpad, show). */
  private syncAnchors(prev: Composition, next: Composition): void {
    const pos = this.clock.pos(); const view = this.clock.view(); const before = new Map<string, Layer>(); walk(prev.layers, (l) => before.set(l.id, l));
    const live = new Set<string>();
    const animAnchor = (l: Layer) => { if (l.anim) this.clock.anchor(`${l.id}#a`, { at: l.anim.quant !== "off" ? quantisePos(this.clock.tempo, pos, l.anim.quant) : pos }); };
    walk(next.layers, (l) => {
      live.add(l.id); if (l.anim) live.add(`${l.id}#a`);
      const p = before.get(l.id);
      if (!p) { if (l.kind === "video" || l.kind === "slideshow") this.clock.anchor(l.id, { at: pos }); if (l.anim) animAnchor(l); return; }
      if (l.kind === "video" && p.kind === "video") {
        const a = this.clock.anchorOf(l.id); const cur = p.playing ? (a?.tIn ?? 0) + Math.max(0, pos - (a?.at ?? view.on)) * p.speed : (a?.tIn ?? 0);
        if (l.restart !== p.restart) this.clock.anchor(l.id, { at: pos, idx: 0, tIn: 0 });
        else if (l.playing !== p.playing || l.speed !== p.speed) this.clock.anchor(l.id, { at: pos, idx: 0, tIn: cur });
      } else if (l.kind === "slideshow" && p.kind === "slideshow") {
        const a = this.clock.anchorOf(l.id); const st = slideAtTime(p, a?.idx ?? 0, a?.tIn ?? 0, pos - (a?.at ?? view.on)); const n = l.items.length;
        if (l.restart !== p.restart) this.clock.anchor(l.id, { at: pos, idx: 0, tIn: 0 });
        else if (l.skip !== p.skip && n > 0) { const d = l.skip - p.skip; const idx = l.repeat ? (((st.idx + d) % n) + n) % n : Math.max(0, Math.min(n - 1, st.idx + d)); this.clock.anchor(l.id, { at: pos, idx, tIn: 0 }); }
        else if (l.playing !== p.playing) this.clock.anchor(l.id, { at: pos, idx: st.idx, tIn: st.tIn });
      }
      if (l.anim && !p.anim) animAnchor(l);
    });
    this.clock.keepOnly(live);
  }
  /** Start (or restart) a layer's animation now (or on the next beat/bar when the animation is quantised). */
  triggerAnim(layerId: string): void { const l = findLayer(this.comp, layerId); if (!l?.anim) return; const pos = this.clock.pos(); this.clock.anchor(`${layerId}#a`, { at: l.anim.quant !== "off" ? quantisePos(this.clock.tempo, pos, l.anim.quant) : pos }); this.publishClock(); }
  /** Fire every animation whose trigger matches (clip launch, show cue, event stage change…). */
  triggerAnims(trigger: LayerAnim["trigger"]): number { let n = 0; walk(this.comp.layers, (l) => { if (l.anim && l.anim.trigger === trigger) { this.triggerAnim(l.id); n++; } }); return n; }
  transport = {
    play: () => { this.clock.play(); this.publishClock(); this.emit(); }, pause: () => { this.clock.pause(); this.publishClock(); this.emit(); },
    stop: () => { this.clock.stop(); this.clock.play(); this.clock.activate(); this.publishClock(); this.emit(); },
    seek: (ms: number) => { this.clock.seek(ms); this.publishClock(); }, setRate: (r: number) => { this.clock.setRate(r); this.publishClock(); this.emit(); },
    restart: () => { this.clock.restart(); this.clock.play(); this.clock.activate(); this.publishClock(); this.emit(); },
  };
  /** Beat clock: tempo and a beat boundary from the DJ engine's existing beat information (never a second detector). Changes are applied only at beat boundaries so animation timing never jumps. */
  /** Tempo source for beat-unit animations: the master deck's grid (default), a manual BPM, or free-running (each animation's own fallback BPM). Never touches the DJ audio. */
  tempoMode: "master" | "manual" | "free" = "master"; manualBpm = 120;
  setTempoSource(mode: "master" | "manual" | "free", bpm?: number): void {
    this.tempoMode = mode; if (bpm !== undefined && Number.isFinite(bpm)) this.manualBpm = Math.max(30, Math.min(300, bpm));
    this.retempo(0); this.publishClock(); this.emit(false);
  }
  /** What the beat clock is actually following right now (for the UI): falls back honestly when the master deck has no usable grid. */
  tempoStatus(): { source: "master" | "manual" | "free" | "fallback"; bpm: number } {
    if (this.tempoMode === "manual") return { source: "manual", bpm: this.manualBpm };
    if (this.tempoMode === "master" && this.clock.tempo.bpm > 0) return { source: "master", bpm: this.clock.tempo.bpm };
    return { source: this.tempoMode === "master" ? "fallback" : "free", bpm: 0 };
  }
  private updateTempo(): void {
    if (this.tempoMode === "free") { if (this.clock.tempo.bpm !== 0) this.retempo(0); return; }
    if (this.tempoMode === "manual") { if (Math.abs(this.clock.tempo.bpm - this.manualBpm) > 0.01) this.retempo(this.manualBpm, this.clock.pos()); return; }
    const b = this.beatSource?.(); if (!b || !(b.bpm > 0)) { if (this.clock.tempo.bpm !== 0) this.retempo(0); return; }
    const cur = this.clock.tempo; if (Math.abs(cur.bpm - b.bpm) < 0.05 && cur.bpm > 0) return;
    this.retempo(b.bpm, this.clock.pos() - b.beatMs);
  }
  /** Change tempo WITHOUT making beat-unit animations jump: each running animation's anchor is moved so its beat-time is unchanged. */
  private retempo(bpm: number, beatZero?: number): void {
    const v = this.clock.view(); const oldBpm = v.bpm; const moves: [string, LayerAnchorT, number][] = [];
    for (const [key, a] of Object.entries(v.anchors)) {
      if (!key.endsWith("#a") || a.idx === 1) continue; const l = findLayer(this.comp, key.slice(0, -2)); const an = l?.anim; if (!an || an.units !== "beats") continue;
      const o = oldBpm > 0 ? oldBpm : an.fallbackBpm, n = bpm > 0 ? bpm : an.fallbackBpm; if (o === n) continue;
      moves.push([key, a, v.pos - ((v.pos - a.at) * o) / n]);
    }
    this.clock.setTempo(bpm, beatZero); for (const [key, a, at] of moves) this.clock.anchor(key, { ...a, at });
  }
  // ── animation editing (Creative Studio WP5/6) ──────────────────────────────────────────────────────────────────────────
  readonly presets = new PresetLibrary();
  /** Layer being recorded (auto-keyframe): property edits become keyframes at the held playhead instead of changing the static value. */
  recordId: string | null = null;
  setAnim(id: string, anim: LayerAnim | null, record = true): void { this.update(id, (l) => { const n = { ...l } as Layer; if (anim) n.anim = anim; else delete n.anim; return n; }, record); if (anim) this.clock.anchor(`${id}#a`, { at: this.clock.pos() }); }
  /** A layer may carry an animation with no tracks yet (so the editor has something to add keys to); it renders as static. */
  startAnim(id: string): void { const l = findLayer(this.comp, id); if (l && !l.anim) this.setAnim(id, emptyAnim()); }
  animPlayhead(id: string): number { const l = findLayer(this.comp, id); if (!l?.anim) return 0; return playhead(l.anim, this.clock.view(), this.clock.anchorOf(`${id}#a`)); }
  /** Pin the playhead of a layer's animation at time t (animation units). The pin is part of the shared transport, so the audience shows the same frame. */
  scrubAnim(id: string, t: number): void { const l = findLayer(this.comp, id); if (!l?.anim) return; this.clock.anchor(`${id}#a`, { at: this.clock.pos(), idx: 1, tIn: Math.max(0, Math.min(l.anim.dur, t)) }); this.publishClock(); this.emit(false); }
  /** Release a pinned playhead and let the animation run on from that time. */
  playAnimFrom(id: string, t?: number): void { const l = findLayer(this.comp, id); if (!l?.anim) return; const cur = t ?? this.animPlayhead(id); const ms = unitsToMs(l.anim, cur, this.clock.tempo.bpm || l.anim.fallbackBpm); this.clock.anchor(`${id}#a`, { at: this.clock.pos() - ms / Math.max(0.1, l.anim.speed), idx: 0, tIn: 0 }); this.publishClock(); this.emit(false); }
  setRecording(on: boolean): void {
    const id = this.selected; const l = id ? findLayer(this.comp, id) : null;
    if (!on || !l) { if (this.recordId) { const rid = this.recordId; this.recordId = null; this.playAnimFrom(rid); } this.emit(); return; }
    if (!l.anim) this.startAnim(l.id);
    this.recordId = l.id; this.scrubAnim(l.id, this.animPlayhead(l.id)); this.say("Recording: changes to this layer become keyframes at the playhead. Switch Record off to edit static values again.");
  }
  /** Turn property changes on the recorded layer into keyframes (and keep the static values as they were). */
  private autoKey(prev: Composition, next: Composition): Composition {
    const id = this.recordId; if (!id) return next; const a = findLayer(prev, id), b = findLayer(next, id); if (!a || !b || !b.anim) return next;
    const props = propsFor(b.kind).filter((p) => p !== "hue" && p !== "reveal"); const ch = changedProps(a, b, props); if (!ch.length) return next;
    let anim = b.anim; const t = this.animPlayhead(id); let layer: Layer = b;
    for (const c of ch) { anim = upsertKey(anim, c.prop as TrackProp, c.value === undefined ? { t, v: 0, ease: "linear" } : typeof c.value === "string" ? { t, v: 0, c: c.value, ease: "linear" } : { t, v: c.value, ease: "linear" }); const old = readProp(a, c.prop); if (old !== undefined) layer = writeProp(layer, c.prop, old); }
    return updateLayer(next, id, { ...layer, anim } as Layer);
  }
  applyAnimPreset(layerIds: string[], presetId: string): string {
    let n = 0, dropped = 0; let c = this.comp;
    for (const id of layerIds) { const l = findLayer(c, id); if (!l || effectivelyLocked(c, id)) continue; const r = this.presets.resolveAnim(presetId, l); if (!r || !r.anim.tracks.length) { dropped++; continue; } c = updateLayer(c, id, { ...l, anim: r.anim } as Layer); n++; }
    if (n) { this.commit(c); for (const id of layerIds) this.triggerAnim(id); }
    const m = n ? `Animation applied to ${n} layer(s)${dropped ? ` (${dropped} not compatible)` : ""}.` : "That animation doesn’t fit the selected layer."; this.say(m); return m;
  }
  applyFxPresetTo(layerIds: string[], presetId: string): string {
    const p = this.presets.allFx().find((x) => x.id === presetId); if (!p) return "Preset not found."; let c = this.comp, n = 0, why = "";
    for (const id of layerIds) { const l = findLayer(c, id); if (!l || effectivelyLocked(c, id)) continue; const r = applyFxPreset(l, p); if (!r.ok) { why = r.reason ?? ""; continue; } c = updateLayer(c, id, r.layer); n++; }
    if (n) this.commit(c); const m = n ? `Effect “${p.name}” applied to ${n} layer(s).` : why || "Nothing to apply the effect to."; this.say(m); return m;
  }
  // ── video scrubbing, titles, SVG ───────────────────────────────────────────────────────────────────────────────────────
  videoState(id: string): { currentSec: number | null; durationSec: number | null } {
    const l = findLayer(this.comp, id); const m = this.preview?.media;
    if (!l || l.kind !== "video") return { currentSec: null, durationSec: null };
    const t = m?.videoTimeMs(id); const d = m?.videoDurationMs(id);
    return { currentSec: t === null || t === undefined ? null : t / 1000, durationSec: d === null || d === undefined ? null : d / 1000 };
  }
  /** Seek a video layer to an absolute time (seconds) on the shared transport: preview and audience show the same frame. */
  videoSeek(id: string, absSec: number): void {
    const l = findLayer(this.comp, id); if (!l || l.kind !== "video") return;
    this.clock.anchor(id, { at: this.clock.pos(), idx: 0, tIn: Math.max(0, (absSec - l.inPoint) * 1000 / Math.max(0.25, l.speed) * l.speed) });
    this.publishClock(); this.emit(false);
  }
  addTitle(templateId: string): string | null {
    const t = TITLE_TEMPLATES.find((x) => x.id === templateId); if (!t) return null;
    return this.addLayer("text", { name: t.name, text: t.text, ...(t.layer as Record<string, unknown>) });
  }
  importSvgShape(svg: string, name: string): string {
    const r = svgToPoints(svg); if (!r.ok) { this.say(r.error); return r.error; }
    this.addLayer("shape", { name: (name || "SVG shape").slice(0, 40), shape: "path", pts: r.pts, fill: "#ffffff", w: 0.3, h: 0.3 }); return `Imported ${r.pts.length} points as an editable shape.`;
  }
  /** The clock view the preview is drawing with (tests and the Show timeline read this). */
  clockView(): ClockView { return this.clock.view(); }

  private taps = new Set<(st: RenderState, final: HTMLCanvasElement | null) => void>();
  /** Register a consumer of the final composited picture (called once per rendered frame while registered). Returns the unregister function. */
  addTap(fn: (st: RenderState, final: HTMLCanvasElement | null) => void): () => void { this.taps.add(fn); return () => { this.taps.delete(fn); }; }

  dispose(): void { for (const t of this.oneShots.values()) clearTimeout(t); this.oneShots.clear(); if (this.mTimer) clearTimeout(this.mTimer); this.studio.frameHook = null; if (this.resend) clearInterval(this.resend); this.resend = null; if (this.clockTimer) clearInterval(this.clockTimer); this.clockTimer = null; if (this.trail) clearTimeout(this.trail); this.trail = null; this.preview?.dispose(); this.nextHost?.dispose(); }
}
void isLegacyOnly;
