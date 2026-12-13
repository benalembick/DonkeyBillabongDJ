/**
 * Virtual Launchpad: an on-screen MK2 (8 round buttons on top, 8 × 8 pads, 8 round buttons down the
 * right) that shows the live LED frame and plays through the SAME LaunchpadPerformance.input() as the
 * hardware — there is no separate action logic here. Works without a Launchpad connected.
 *
 * Play mode: press/hold buttons with the mouse, touch or keyboard (Space/Enter).
 * Edit mode: clicking selects a button for the mapping editor instead of triggering it.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { useApp, useEngineState } from "../context";
import { beatsLabel } from "../../controllers/launchpad/djActions";
import { useLaunchpad, useLaunchpadFrame } from "./hooks";
import { GRID_SIZE, TOP_BUTTON_NAMES, padId, sideId, topId, type ButtonId } from "../../controllers/launchpad/surface";
import { hexToRgb, isOff } from "../../controllers/launchpad/palette";
import type { LedState } from "../../controllers/launchpad/types";

const TOP_GLYPHS = ["▲", "▼", "◀", "▶", "Session", "User 1", "User 2", "Mixer"];

function ledStyle(led: LedState | undefined): { background?: string; color?: string; boxShadow?: string } {
  if (!led || isOff(led.colour)) return {};
  const [r, g, b] = hexToRgb(led.colour);
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return { background: led.colour, color: lum > 140 ? "#0b0b0b" : "#f4f4f4", boxShadow: lum > 40 ? `0 0 10px ${led.colour}66` : undefined };
}

export function VirtualLaunchpad({ mode = "play", selected = null, onSelect, compact = false }: { mode?: "play" | "edit"; selected?: ButtonId | null; onSelect?: (id: ButtonId) => void; compact?: boolean }) {
  const { launchpad } = useApp();
  const snap = useLaunchpad();
  const frame = useLaunchpadFrame();
  const decks = useEngineState().decks;
  const held = useRef(new Set<ButtonId>());
  // Click the profile name to jump straight to any profile.
  const [pickerOpen, setPickerOpen] = useState(false);
  const pickerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!pickerOpen) return;
    const outside = (e: globalThis.PointerEvent) => { if (!pickerRef.current?.contains(e.target as Node)) setPickerOpen(false); };
    const escape = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setPickerOpen(false); } };
    window.addEventListener("pointerdown", outside);
    window.addEventListener("keydown", escape, true);
    return () => { window.removeEventListener("pointerdown", outside); window.removeEventListener("keydown", escape, true); };
  }, [pickerOpen]);

  // Never leave a virtual press hanging: losing the window or unmounting releases everything.
  useEffect(() => {
    const releaseAll = () => {
      held.current.clear();
      launchpad.releaseAll("virtual");
    };
    window.addEventListener("blur", releaseAll);
    return () => {
      window.removeEventListener("blur", releaseAll);
      releaseAll();
    };
  }, [launchpad]);

  const down = (id: ButtonId) => {
    if (held.current.has(id)) return;
    held.current.add(id);
    launchpad.input(id, true, "virtual");
  };
  const up = (id: ButtonId) => {
    if (!held.current.delete(id)) return;
    launchpad.input(id, false, "virtual");
  };

  const bank = snap.profile.banks[snap.bank];
  const device = snap.devices.find((d) => d.active) ?? snap.devices.find((d) => d.connected) ?? null;

  // Single words never split mid-word (L3: "RAINBW" stays one line): long words get a tighter size instead.
  const labelFit = (label: string | undefined) => {
    const longest = Math.max(0, ...(label ?? "").split(/\s+/).map((w) => w.length));
    return longest >= 7 ? " tight2" : longest >= 5 ? " tight" : "";
  };
  const button = (id: ButtonId, shape: "pad" | "round", glyph?: string) => {
    const info = launchpad.describe(id);
    const led = frame[id];
    const classes = [
      "lpad-btn",
      `lpad-${shape}`,
      led?.mode === "flash" ? "lpad-flash" : led?.mode === "pulse" ? "lpad-pulse" : "",
      info.assignment && info.unavailable ? "lpad-unavailable" : "",
      !info.assignment && !snap.diagnostics.active && !snap.selectorOpen ? "lpad-unassigned" : "",
      selected === id ? "lpad-selected" : "",
    ].filter(Boolean).join(" ");
    const handlers =
      mode === "edit"
        ? { onClick: () => onSelect?.(id) }
        : {
            onPointerDown: (e: PointerEvent<HTMLButtonElement>) => {
              if (e.button !== 0) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              down(id);
            },
            onPointerUp: () => up(id),
            onPointerCancel: () => up(id),
            onLostPointerCapture: () => up(id),
            onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => {
              if ((e.key === " " || e.key === "Enter") && !e.repeat) {
                e.preventDefault();
                down(id);
              }
            },
            onKeyUp: (e: KeyboardEvent<HTMLButtonElement>) => {
              if (e.key === " " || e.key === "Enter") up(id);
            },
          };
    return (
      <button key={id} type="button" className={classes} style={ledStyle(led)} title={info.tooltip} aria-label={`${info.name}${info.label ? `: ${info.label}` : ""}${info.unavailable && info.assignment ? " (unavailable)" : ""}`} data-lp={id} {...handlers}>
        <span className={`lpad-label${labelFit(compact ? "" : glyph ?? info.label)}`}>{compact ? "" : glyph ?? info.label}</span>
      </button>
    );
  };

  return (
    <div className={`virtual-launchpad${compact ? " compact" : ""}${mode === "edit" ? " editing" : ""}`}>
      <div className="lpad-head">
        <span className="lpad-profile" style={{ borderColor: snap.profile.colour }}>
          <div className="lpad-picker" ref={pickerRef}>
            <button type="button" className="lpad-picker-trigger" aria-haspopup="listbox" aria-expanded={pickerOpen} onClick={() => setPickerOpen((v) => !v)} title="Choose a profile">
              <b>{snap.profile.name}</b> <span aria-hidden>▾</span>
            </button>
            {pickerOpen && (
              <ul className="lpad-picker-list" role="listbox" aria-label="Profiles">
                {snap.profiles.filter((p) => p.kind === "performance").map((p) => (
                  <li key={p.id} role="option" aria-selected={p.id === snap.profile.id}>
                    <button type="button" className={p.id === snap.profile.id ? "active" : ""} onClick={() => { launchpad.selectProfile(p.id, "ui"); setPickerOpen(false); }} title={snap.prefs.locked && p.id !== snap.profile.id ? "The profile is locked (Settings → Launchpad)" : p.description}>
                      <i style={{ background: p.colour }} aria-hidden /> {p.name}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {snap.profile.banks.length > 1 && <span className="hint"> · Bank {snap.bank + 1}/{snap.profile.banks.length}: {bank?.name}</span>}
          {snap.prefs.locked && <span className="lpad-chip warn" title="Profile locked (Settings → Launchpad)">🔒 LOCKED</span>}
          {snap.selectorOpen && <span className="lpad-chip">PROFILE SELECTOR{snap.profiles.length > GRID_SIZE ? ` · PAGE ${snap.selectorPage + 1}/${Math.ceil(snap.profiles.length / GRID_SIZE)} (▲ ▼)` : ""}</span>}
          {snap.diagnostics.active && <span className="lpad-chip danger">DIAGNOSTICS</span>}
          {decks.map((d) => (d.slip || d.roll !== null) && (
            <span key={d.index} className={`lpad-chip${d.slipping || d.roll !== null ? " ok" : ""}`} title={d.roll !== null ? `Deck ${String.fromCharCode(65 + d.index)}: beat roll held` : d.slipping ? `Deck ${String.fromCharCode(65 + d.index)}: slipping — will return to where the track would be` : `Deck ${String.fromCharCode(65 + d.index)}: SLIP on`}>
              {d.roll !== null ? `ROLL ${String.fromCharCode(65 + d.index)} ${beatsLabel(d.roll)}` : `SLIP ${String.fromCharCode(65 + d.index)}${d.slipping ? " ●" : ""}`}
            </span>
          ))}
        </span>
        <span className={`lpad-chip ${device?.connected ? (device.active ? "ok" : "warn") : ""}`} title={device ? `${device.portName}` : "No Launchpad MK2 connected — the virtual Launchpad still works"}>
          {device?.connected ? (device.active ? "● HARDWARE CONNECTED" : "● HARDWARE IDLE") : "○ NO HARDWARE"}
        </span>
      </div>
      <div className="lpad-body">
        <div className="lpad-grid" role="group" aria-label="Virtual Launchpad">
          {Array.from({ length: GRID_SIZE }, (_, i) => button(topId(i), "round", compact ? "" : TOP_GLYPHS[i]))}
          <span className="lpad-logo" aria-hidden>MK2</span>
          {Array.from({ length: GRID_SIZE }, (_, row) => [
            ...Array.from({ length: GRID_SIZE }, (_, col) => button(padId(row, col), "pad")),
            button(sideId(row), "round", compact ? "" : `${row + 1}`),
          ])}
        </div>
        {/* The caption column is always present (empty when a profile has no captions) so the pads never change size or position as profiles change. */}
        {!compact && (
          <ol className="lpad-rows" aria-label={snap.selectorOpen ? "Profiles, one per row" : "Row captions"}>
            <li className="lpad-rows-spacer" aria-hidden />
            {snap.diagnostics.active
              ? Array.from({ length: GRID_SIZE }, (_, i) => <li key={i} aria-hidden />)
              : snap.selectorOpen
                ? Array.from({ length: GRID_SIZE }, (_, i) => {
                    const p = snap.profiles[snap.selectorPage * GRID_SIZE + i];
                    return <li key={i} className={p?.id === snap.profile.id ? "active" : ""}>{p?.name ?? ""}</li>;
                  })
                : Array.from({ length: GRID_SIZE }, (_, i) => {
                    // The side (scene) buttons are too small to carry a label: name what each one does here, next to its row.
                    const side = launchpad.describe(sideId(i));
                    const caption = bank?.rows?.[i] ?? "";
                    return (
                      <li key={i} title={side.assignment ? side.tooltip : undefined}>
                        {caption && <span className="lpad-row-caption">{caption}</span>}
                        {side.assignment && <span className={`lpad-side-caption${side.unavailable ? " off" : ""}`}>◂ {side.label || side.name}</span>}
                      </li>
                    );
                  })}
          </ol>
        )}
      </div>
      {mode === "play" && (
        <div className="lpad-foot">
          <button type="button" className="lpad-reset" onClick={() => launchpad.resetSurface()} title="Reset the Launchpad: close the profile selector, drop the modifier latch, release held pads, put every profile back on its first bank and return to DJ Performance. Audio, decks, mixer and lights are not touched.">
            ↺ Reset Launchpad
          </button>
          {snap.prefs.modifierButton && !snap.diagnostics.active && <>
          <button type="button" className={snap.modifierLatched ? "lit" : ""} aria-pressed={snap.modifierLatched} onClick={() => launchpad.setModifierLatched(!snap.modifierLatched)} title="For the mouse: the next pad press uses its modifier action (e.g. delete a hot cue). On the hardware, hold the modifier button instead.">
            Modifier ({modifierName(snap.prefs.modifierButton)}) {snap.modifierLatched ? "ON for next press" : "latch"}
          </button>
          <span className="hint">Hold {modifierName(snap.prefs.modifierButton)} on the Launchpad + pad for secondary actions; tap it for the profile selector.</span>
          </>}
        </div>
      )}
    </div>
  );
}

export function modifierName(id: ButtonId | null): string {
  if (!id) return "none";
  const m = /^(top|side):(\d)$/.exec(id);
  if (m?.[1] === "top") return TOP_BUTTON_NAMES[Number(m[2])];
  if (m?.[1] === "side") return `Side ${Number(m[2]) + 1}`;
  return id;
}
