import { isCmdTarget, selectorKeyOf, targetMeta, type KeyboardProfile } from "./profile";

export interface MappingIssue { level: "error" | "warn"; controls: string[]; message: string }

/**
 * Validates one profile's mapping. Conflicts BETWEEN devices cannot happen (each port has its own handler and profile),
 * so only within-profile problems are reported.
 */
export function findConflicts(p: KeyboardProfile, hasCommand: (action: string) => boolean = () => true): MappingIssue[] {
  const issues: MappingIssue[] = [];
  const bySel = new Map<string, string[]>();
  for (const c of p.controls) {
    if (!c.selector) continue;
    const k = selectorKeyOf(c.selector);
    bySel.set(k, [...(bySel.get(k) ?? []), c.id]);
  }
  for (const [k, ids] of bySel) {
    if (ids.length < 2) continue;
    // Same message on specific channels that differ is fine; any-channel (0) overlaps everything.
    const sels = ids.map((id) => p.controls.find((c) => c.id === id)!.selector!);
    const overlap = sels.some((a, i) => sels.some((b, j) => i < j && (a.channel === 0 || b.channel === 0 || a.channel === b.channel)));
    if (overlap) issues.push({ level: "error", controls: ids, message: `${ids.length} controls listen to the same MIDI message (${k}): ${ids.join(", ")}` });
  }
  const byTarget = new Map<string, string[]>();
  for (const c of p.controls) if (c.target) byTarget.set(c.target, [...(byTarget.get(c.target) ?? []), c.id]);
  for (const [t, ids] of byTarget) if (ids.length > 1 && targetMeta(t)?.kind !== "action") issues.push({ level: "warn", controls: ids, message: `${ids.join(", ")} all drive ${t}; the last one moved wins` });
  for (const c of p.controls) {
    if (c.target && !isCmdTarget(c.target) && !targetMeta(c.target)) issues.push({ level: "error", controls: [c.id], message: `${c.label}: unknown target "${c.target}"` });
    if (isCmdTarget(c.target) && !hasCommand(c.target.slice(4))) issues.push({ level: "warn", controls: [c.id], message: `${c.label}: this app action doesn't exist or isn't available (${c.target.slice(4)})` });
    if (c.target && !c.selector && c.kind !== "octave") issues.push({ level: "warn", controls: [c.id], message: `${c.label}: assigned but not learned yet — use MIDI Learn` });
  }
  return issues;
}
