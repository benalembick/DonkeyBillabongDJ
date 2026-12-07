/**
 * Hardware Diagnostics profile state: button coverage, per-LED colour stepping and LED test patterns.
 * Pure (time is passed in) so it is testable; it never dispatches application actions.
 *
 * On the hardware, while in diagnostics:
 *  - press any pad/button: it lights white while held; each press steps its LED red → green → blue → white;
 *  - side 1–4: full-grid colour test, RGB colour cycle, flashing test, pulsing test; side 8: clear all;
 *  - hold any top button for 1 s: leave diagnostics (the previous profile comes back).
 */
import { ALL_BUTTONS, parseButtonId, type ButtonId } from "./surface";
import { LED_OFF, type LedFrame, type LedState } from "./types";
import { rgbToHex } from "./palette";

export type DiagnosticTest = "grid" | "cycle" | "flash" | "pulse";
export const DIAGNOSTIC_TESTS: readonly { id: DiagnosticTest; label: string; ms: number }[] = [
  { id: "grid", label: "Full-grid colour test", ms: 4000 },
  { id: "cycle", label: "RGB colour cycle", ms: 6000 },
  { id: "flash", label: "Flashing test (hardware flash)", ms: 4000 },
  { id: "pulse", label: "Pulsing test (hardware pulse)", ms: 4000 },
];
/** Side buttons that start tests on the hardware (index → test). Side 8 (index 7) clears. */
export const SIDE_TEST: Record<number, DiagnosticTest | "clear"> = { 0: "grid", 1: "cycle", 2: "flash", 3: "pulse", 7: "clear" };
export const EXIT_HOLD_MS = 1000;

const STEP_COLOURS = ["#ff0000", "#00ff00", "#0000ff", "#ffffff"];
const GRID_SEQUENCE = ["#ff0000", "#00ff00", "#0000ff", "#ffffff"];

export class DiagnosticsSession {
  /** Presses per button (for colour stepping and coverage). */
  private presses = new Map<ButtonId, number>();
  /** Buttons seen pressed AND released (coverage survives "clear all LEDs"). */
  private tested = new Set<ButtonId>();
  private held = new Set<ButtonId>();
  test: { kind: DiagnosticTest; startedAt: number; endsAt: number } | null = null;

  press(id: ButtonId): void {
    this.held.add(id);
    this.presses.set(id, (this.presses.get(id) ?? 0) + 1);
  }

  release(id: ButtonId): void {
    if (this.held.delete(id)) this.tested.add(id);
  }

  /** Buttons seen both pressed and released. */
  coverage(): { tested: number; total: number } {
    return { tested: this.tested.size, total: ALL_BUTTONS.length };
  }

  testedButtons(): ReadonlySet<ButtonId> {
    return this.tested;
  }

  start(kind: DiagnosticTest, now: number): void {
    const t = DIAGNOSTIC_TESTS.find((x) => x.id === kind)!;
    this.test = { kind, startedAt: now, endsAt: now + t.ms };
  }

  /** All LEDs off (colour steps and any running test). Coverage is kept. */
  clear(): void {
    this.presses.clear();
    this.test = null;
  }

  /** True while the frame changes over time (a running animated test). */
  animating(now: number): boolean {
    this.expire(now);
    return !!this.test && (this.test.kind === "grid" || this.test.kind === "cycle");
  }

  private expire(now: number): void {
    if (this.test && now >= this.test.endsAt) this.test = null;
  }

  frame(now: number): LedFrame {
    this.expire(now);
    const out: Record<ButtonId, LedState> = {};
    const t = this.test;
    for (const id of ALL_BUTTONS) {
      if (t) {
        out[id] = testLed(t.kind, id, now - t.startedAt);
        continue;
      }
      if (this.held.has(id)) out[id] = { colour: "#ffffff", mode: "static" };
      else {
        const n = this.presses.get(id) ?? 0;
        out[id] = n > 0 ? { colour: STEP_COLOURS[(n - 1) % STEP_COLOURS.length], mode: "static" } : LED_OFF;
      }
    }
    return out;
  }
}

function testLed(kind: DiagnosticTest, id: ButtonId, elapsed: number): LedState {
  switch (kind) {
    case "grid":
      return { colour: GRID_SEQUENCE[Math.floor(elapsed / 1000) % GRID_SEQUENCE.length], mode: "static" };
    case "cycle": {
      const ref = parseButtonId(id);
      const offset = ref ? (ref.row + ref.col) / 16 : 0;
      return { colour: hue((elapsed / 3000 + offset) % 1), mode: "static" };
    }
    case "flash":
      return { colour: "#ff0000", mode: "flash" };
    case "pulse":
      return { colour: "#0040ff", mode: "pulse" };
  }
}

/** Fully saturated hue (0..1) → #rrggbb. */
export function hue(h: number): string {
  const f = (n: number) => {
    const k = (n + h * 6) % 6;
    return 255 * (1 - Math.max(0, Math.min(k, 4 - k, 1)));
  };
  return rgbToHex([f(5), f(3), f(1)]);
}
