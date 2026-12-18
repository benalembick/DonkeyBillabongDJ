/**
 * Physical-device acceptance checklist (Phase R2.1). One list, used by the phone (More → Acceptance checklist, which
 * records Pass / Fail / Not tested / N/A) and by docs/remote/PHYSICAL_DEVICE_ACCEPTANCE_TEST.md (a test asserts every
 * id appears in the document). Automated browsers are NOT physical devices: these stay "Not tested" until a person
 * ticks them on a real phone.
 */
export type CheckResult = "pass" | "fail" | "nt" | "na";
export const CHECK_RESULTS: { id: CheckResult; label: string }[] = [{ id: "pass", label: "Pass" }, { id: "fail", label: "Fail" }, { id: "nt", label: "Not tested" }, { id: "na", label: "N/A" }];

export interface CheckItem { id: string; text: string }
export interface CheckSection { title: string; items: CheckItem[] }

export const CHECKLIST: CheckSection[] = [
  { title: "Pairing", items: [
    { id: "PAIR-1", text: "Scan the QR code with the camera, enter the PIN, and reach the Decks screen." },
    { id: "PAIR-2", text: "Press “Pair a new device…” twice on the host, scan the OLD QR: the page says it is from an older code (not “Wrong PIN”)." },
    { id: "PAIR-3", text: "Close and reopen the page: it reconnects without asking for a PIN again." },
  ] },
  { title: "Deck control", items: [
    { id: "DECK-1", text: "Load a track onto Deck A from the Library; artwork, BPM and key appear." },
    { id: "DECK-2", text: "Play and pause from the phone; the host deck follows." },
    { id: "DECK-3", text: "Hold CUE: it plays while held and stops on release. Lock the phone while holding: the host releases it." },
    { id: "DECK-4", text: "Tap hot cues 1–8; each jumps to the right place." },
    { id: "DECK-5", text: "Drag the tempo slider and use SYNC; the host tempo follows and the page does not scroll while dragging." },
  ] },
  { title: "Mixer", items: [
    { id: "MIX-1", text: "Move a channel fader, EQ and filter smoothly with one finger; the page does not scroll." },
    { id: "MIX-2", text: "Move the crossfader while also moving a channel fader with another finger (two-finger use)." },
    { id: "MIX-3", text: "Move a control on the host or a DDJ-SB: the phone follows within a second." },
  ] },
  { title: "Library and Auto DJ", items: [
    { id: "LIB-1", text: "Search for a track by typing; the keyboard does not hide the results or the navigation bar." },
    { id: "AUTO-1", text: "Start Auto DJ from the phone; the current track and queue are shown." },
    { id: "AUTO-2", text: "Add a track to the queue from the Library; it appears in “Up next”." },
  ] },
  { title: "Remote audio", items: [
    { id: "AUD-1", text: "Audio tab → Start listening (one tap): the status reaches Live and you hear the master mix." },
    { id: "AUD-2", text: "Switch the source to the Headphone / CUE mix, PFL a deck on the host: you hear it while the room does not." },
    { id: "AUD-3", text: "Move the local volume slider and press Mute: only this phone changes (the host master does not)." },
    { id: "AUD-4", text: "Host output mode Remote only: the host speakers mute while you listen, and come back when you stop." },
    { id: "AUD-5", text: "Bluetooth headphones: audio plays through them (note the extra delay)." },
    { id: "AUD-6", text: "AirPlay (iPhone/iPad only): the AirPlay button opens the picker and audio moves to the speaker." },
    { id: "AUD-7", text: "Switch quality (Low latency / Balanced / High): listening resumes within a few seconds." },
  ] },
  { title: "Layout", items: [
    { id: "LAY-1", text: "Portrait: the bottom navigation stays at the bottom at the same size on every screen." },
    { id: "LAY-2", text: "Landscape: layout is usable and the navigation stays at the bottom; rotate back without a reload." },
    { id: "LAY-3", text: "In Safari, scrolling hides the address bar (or Add to Home Screen opens full screen with no address bar)." },
    { id: "LAY-4", text: "Nothing is hidden behind the notch, Dynamic Island or home indicator." },
  ] },
  { title: "Interruptions and reconnection", items: [
    { id: "INT-1", text: "Lock the screen for 30 seconds, unlock: controls come back and the music on the host never stopped." },
    { id: "INT-2", text: "Switch to another app for 30 seconds and return: if sound stopped, “Resume audio” restores it." },
    { id: "INT-3", text: "Turn Wi-Fi off for 15 seconds, then on: the page reconnects; controls are disabled while disconnected." },
    { id: "INT-4", text: "Refresh the page while listening: you can start listening again with one tap." },
    { id: "INT-5", text: "Keep screen awake: with it on, the screen stays lit while the page is open." },
  ] },
  { title: "Safety and permissions", items: [
    { id: "SAFE-1", text: "Host: Lock remote control. The phone shows “locked”, controls refuse, listening continues." },
    { id: "SAFE-2", text: "Host: set this device's audio to “off”: listening stops at once." },
    { id: "SAFE-3", text: "Host: Revoke this device: the phone is disconnected and must pair again." },
  ] },
  { title: "Diagnostics", items: [
    { id: "DIAG-1", text: "More → Diagnostics shows control and audio measurements and “Copy diagnostics” works." },
    { id: "DIAG-2", text: "Host: Diagnostics export contains no PINs, tokens or file paths." },
  ] },
];

export const CHECK_IDS: string[] = CHECKLIST.flatMap((s) => s.items.map((i) => i.id));

export type CheckState = Record<string, CheckResult>;
export function loadChecks(raw: string | null): CheckState {
  const out: CheckState = {};
  try {
    const o = raw ? JSON.parse(raw) as Record<string, unknown> : {};
    for (const id of CHECK_IDS) { const v = o[id]; out[id] = v === "pass" || v === "fail" || v === "na" ? v : "nt"; }
  } catch { for (const id of CHECK_IDS) out[id] = "nt"; }
  return out;
}
export function summarise(c: CheckState): Record<CheckResult, number> {
  const r: Record<CheckResult, number> = { pass: 0, fail: 0, nt: 0, na: 0 };
  for (const id of CHECK_IDS) r[c[id] ?? "nt"]++;
  return r;
}
