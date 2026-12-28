/** In-process ConsoleHost over the app (main window). Owns only caches; every action goes through the existing services. */
import type { App } from "../../app/createApp";
import { faderToGain } from "../../core/engine/mixerMath";
import { FACTORY_PRESETS } from "../../vdj/presets/registry";
import { FACTORY_PALETTES } from "../../vdj/palette/palette";
import { ConsoleStore } from "./ConsoleStore";
import { PreviewTap } from "./previewTap";
import { CONSOLE_ACTION_RE, type PreviewFrame, type AutoDjInfo, type ConsoleHost, type VdjInfo, type WaveInfo } from "./consoleHost";

const hosts = new WeakMap<object, ConsoleHost>();
const swatchOf = (p: { colors?: unknown; stops?: unknown }): string[] => {
  const arr = (Array.isArray(p.colors) ? p.colors : Array.isArray(p.stops) ? p.stops : []) as unknown[];
  return arr.filter((c): c is string => typeof c === "string" && /^#[0-9a-fA-F]{6}$/.test(c)).slice(0, 6);
};

/** In-window preview: the same tap the detached window uses, acked as soon as the canvas has drawn the frame. */
function embeddedPreview(app: App): ConsoleHost["preview"] {
  const ls = new Set<(f: PreviewFrame) => void>();
  const tap = new PreviewTap(app.layerStudio, (f) => { if (!ls.size) { f.bitmap?.close(); tap.ack(); return; } for (const l of ls) l(f); tap.ack(); });
  return { subscribe: (l) => { ls.add(l); return () => { ls.delete(l); }; }, configure: (c) => tap.configure(c) };
}

/** `fresh` builds an independent host (own view store) for the detached-window bridge, so showing/hiding one console never affects the other. */
export function createEmbeddedHost(app: App, opts: { fresh?: boolean } = {}): ConsoleHost {
  const existing = opts.fresh ? undefined : hosts.get(app); if (existing) return existing;
  const store = new ConsoleStore({ engine: app.engine, deckMode: () => app.workspace.get().deckMode, watchDeckMode: (cb) => app.workspace.on("change", cb), masterGain: (e) => faderToGain(e.mixer.masterLevel), levelOf: (i) => app.audio.getLevels().channels[i] ?? null });
  const looks = FACTORY_PRESETS.flatMap((p) => p.variations.map((v) => ({ id: v.id, label: `${p.name} — ${v.name}` })));

  // Auto DJ
  const ad = app.autoDJ;
  let adCache: { s: unknown; v: AutoDjInfo } | null = null;
  const adGet = (): AutoDjInfo => {
    const s = ad.getState();
    if (adCache && adCache.s === s) return adCache.v;
    const title = (ref: string | null) => (ref ? app.library.getState().tracks.find((t) => t.ref === ref)?.title ?? "—" : null);
    const v: AutoDjInfo = { status: s.status, current: title(s.current), next: title(s.upcoming[0] ?? null), nextSeconds: s.nextSeconds };
    adCache = { s, v }; return v;
  };

  // VDJ
  const studio = app.vdjStudio;
  let vCache: { rev: number; v: VdjInfo } | null = null;
  const vGet = (): VdjInfo => {
    const st = studio.getState();
    if (vCache && vCache.rev === st.rev) return vCache.v;
    const preset = FACTORY_PRESETS.find((p) => p.id === st.presetId) ?? null;
    const v: VdjInfo = {
      blackout: st.blackout, lifecycle: st.lifecycle, fps: st.fps, presetId: st.presetId, variationId: st.variationId, paletteId: st.paletteId,
      palettes: [...FACTORY_PALETTES, ...st.customPalettes].map((p) => ({ id: p.id, name: p.name, swatch: swatchOf(p as never) })),
      looks: looks.map((l) => ({ ...l, restricted: studio.availability(l.id).state === "restricted" })),
      camera: st.camera ? { mode: Math.round(st.params.camMode ?? 2), modes: [...st.camera.capabilities.modes], override: st.camera.override, label: st.camera.label } : null,
      accents: (preset?.params ?? []).filter((p) => p.group === "Musical accents").slice(0, 8).map((p) => ({ id: p.id, label: p.label, min: p.min, max: p.max, step: p.step, value: Number(st.params[p.id] ?? p.def) })),
    };
    vCache = { rev: st.rev, v }; return v;
  };

  const host: ConsoleHost = {
    kind: "embedded",
    send: (action, value) => { if (CONSOLE_ACTION_RE.test(action) && Number.isFinite(value)) app.bus.send(action, value, "ui"); },
    view: { get: store.getView, subscribe: store.subscribe, setVisible: (v) => store.setVisible(v), clock: () => store.clock() },
    levels: () => { try { return app.audio.getLevels(); } catch { return null; } },
    wave: (deck): WaveInfo | null => {
      const d = app.engine.getState().decks[deck];
      if (!d || d.status !== "ready" || d.duration <= 0) return null;
      const ov = app.analysis.get(deck);
      return { key: `${d.track?.ref ?? ""}:${ov ? ov.peaks.length : 0}`, peaks: ov ? ov.peaks : null, duration: d.duration, pos: app.engine.getPosition(deck), cue: d.cuePoint ?? 0, bpm: d.beatGrid?.bpm ?? null, firstBeat: d.beatGrid?.firstBeat ?? null, ready: true };
    },
    autoDj: { get: adGet, subscribe: (l) => ad.on("change", l), pause: () => ad.pause(), resume: () => ad.resume(), skip: () => ad.skip() },
    vdj: {
      get: vGet, subscribe: studio.subscribe,
      blackout: () => studio.blackout(),
      restore: async () => { const r = studio.restore(); return { ok: r.ok, reason: r.reason ?? undefined }; },
      selectLook: async (id) => { const r = studio.selectVariation(id); return { ok: r.ok, reason: r.reason ?? undefined }; },
      setPalette: (id) => studio.setPalette(id), cameraReset: () => studio.cameraReset(),
      setParam: (id, v) => studio.setParam(id, v), cameraNudge: (d) => studio.cameraNudge(d),
    },
    preview: embeddedPreview(app),
    library: {
      search: async (q) => {
        const dq = q.trim().toLowerCase(); if (dq.length < 2) return [];
        const out: { ref: string; title: string; artist: string | null }[] = [];
        for (const t of app.library.getState().tracks) { if (`${t.title} ${t.artist ?? ""}`.toLowerCase().includes(dq)) { out.push({ ref: t.ref, title: t.title, artist: t.artist ?? null }); if (out.length >= 8) break; } }
        return out;
      },
      load: async (deck, ref, confirmed) => {
        const t = app.library.getState().tracks.find((x) => x.ref === ref); if (!t) return { ok: false, reason: "That track is no longer in the library." };
        const v = app.engine.deckLoadVerdict(deck, "manual");
        if (!v.allow && !(confirmed && v.overridable)) return { ok: false, reason: v.reason, overridable: v.overridable };
        if (!v.allow) { void app.engine.loadTrack(deck, t, "manual", { confirmed: true }); return { ok: true }; }
        void app.matching.loadToDeck(deck, t); return { ok: true };
      },
    },
  };
  if (!opts.fresh) hosts.set(app, host);
  return host;
}
