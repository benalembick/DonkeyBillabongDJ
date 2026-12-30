/**
 * The shared target model for macros, show mappings and the Launchpad PK layout: one searchable list of everything a control may
 * move, with an owner/conflict check. It reads the app's own action catalogue, the Performance Keys parameters and the VDJ global
 * parameters, so nothing is listed that the app cannot actually do. Lighting outputs are never listed.
 */
import { isForbiddenAction } from "./show/bridge";

export type TargetGroup = "Keys sound" | "Beat engine" | "Sampler & drums" | "Deck" | "Deck FX" | "Mixer" | "Looper" | "Visuals" | "Lighting" | "Show control" | "Other";
export const TARGET_GROUPS: TargetGroup[] = ["Keys sound", "Beat engine", "Sampler & drums", "Deck", "Deck FX", "Mixer", "Looper", "Visuals", "Lighting", "Show control", "Other"];
export interface TargetInfo { /** "pk.<param>", "cmd:<action id>" or "vdj:<param id>". */ target: string; label: string; group: TargetGroup; kind: "continuous" | "button" }

export const PK_TARGETS: TargetInfo[] = [
  ["pk.volume", "Keys volume", "Keys sound"], ["pk.filter.cutoff", "Filter cutoff", "Keys sound"], ["pk.filter.resonance", "Filter resonance", "Keys sound"], ["pk.attack", "Attack", "Keys sound"], ["pk.release", "Release", "Keys sound"],
  ["pk.reverb", "Reverb", "Keys sound"], ["pk.delay", "Delay", "Keys sound"], ["pk.fx.mix", "Effects mix", "Keys sound"], ["pk.arp.rate", "Arpeggiator rate", "Beat engine"],
].map(([target, label, group]) => ({ target: target!, label: label!, group: group as TargetGroup, kind: "continuous" as const }));

export function groupOfAction(id: string, fallback = ""): TargetGroup {
  if (/^deck\d?\.(fx|echo|filter|reverb)/.test(id) || /^fx\./.test(id)) return "Deck FX";
  if (/^deck\d?\./.test(id)) return "Deck";
  if (/^(mixer|master|crossfader|cue|booth)\b/.test(id)) return "Mixer";
  if (/^looper\./.test(id)) return "Looper";
  if (/^(sampler|drums|pads)\./.test(id)) return "Sampler & drums";
  if (/^lighting\./.test(id)) return "Lighting";
  if (/^(unified|show|usc)\./.test(id)) return "Show control";
  if (/^(vdj|visual|layer|laser)\./.test(id)) return "Visuals";
  return /deck/i.test(fallback) ? "Deck" : "Other";
}
export interface ActionLike { id: string; label: string; valueType: "button" | "absolute" | "relative"; group?: string; implemented: boolean }
export function buildTargets(actions: Iterable<ActionLike>, vdj: { id: string; label: string }[] = []): TargetInfo[] {
  const out: TargetInfo[] = [...PK_TARGETS];
  for (const a of actions) { if (!a.implemented || isForbiddenAction(a.id)) continue; out.push({ target: `cmd:${a.id}`, label: a.label, group: groupOfAction(a.id, a.group), kind: a.valueType === "absolute" ? "continuous" : "button" }); }
  for (const v of vdj) out.push({ target: `vdj:${v.id}`, label: v.label, group: "Visuals", kind: "continuous" });
  return out;
}
export interface SearchOpts { group?: TargetGroup | "all"; kind?: "continuous" | "button" | "any"; limit?: number }
/** Case-insensitive match over label, id and group; every word must match. Continuous-only is the usual choice for macros. */
export function searchTargets(all: TargetInfo[], query: string, o: SearchOpts = {}): TargetInfo[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const r = all.filter((t) => (!o.group || o.group === "all" || t.group === o.group) && (!o.kind || o.kind === "any" || t.kind === o.kind) && words.every((w) => `${t.label} ${t.target} ${t.group}`.toLowerCase().includes(w)));
  return r.slice(0, o.limit ?? 60);
}

export interface Claimant { kind: "macro" | "mapping"; id: string; name: string }
/** Who else already drives this target. Used before assigning, so two controls never fight unnoticed. */
export function claimantsOf(target: string, macros: { id: string; name: string; targets: { target: string }[] }[], mappings: { id: string; name: string; target: string; enabled: boolean }[], self?: { kind: "macro" | "mapping"; id: string }): Claimant[] {
  const out: Claimant[] = [];
  for (const m of macros) if (!(self?.kind === "macro" && self.id === m.id) && m.targets.some((t) => t.target === target)) out.push({ kind: "macro", id: m.id, name: m.name });
  for (const m of mappings) if (m.enabled && m.target === target && !(self?.kind === "mapping" && self.id === m.id)) out.push({ kind: "mapping", id: m.id, name: m.name });
  return out;
}
export const targetLabel = (all: TargetInfo[], target: string): string => all.find((t) => t.target === target)?.label ?? target.replace(/^(cmd|vdj):/, "");
