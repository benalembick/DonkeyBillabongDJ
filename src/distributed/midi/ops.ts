/**
 * WP6 operations: relaying a physical MIDI controller that is plugged into a Desktop Remote to the master.
 *
 * This is MIDI CONTROL data only. It carries no audio and never changes the master's audio routing: a DDJ-SB on the remote
 * PC is a controller there, not the master's sound card (its sound card stays whatever the remote's own Audio tab selects).
 *
 * The remote forwards raw MIDI from a controller the user chose to share; the master runs it through the same mapping /
 * Launchpad driver / deck layers / soft takeover as a local controller, and sends LED bytes back through the per-session
 * "midi.out" topic. Everything is bounded and validated; nothing here can reach a filesystem, IPC or output arming.
 */
import type { Parsed } from "../contracts";
import type { OperationRegistry } from "../registry";
import type { OpMap } from "../service";

export const MAX_MIDI_BATCH = 64;
export const MAX_MIDI_MSG_BYTES = 256;
export const MAX_PORTS_PER_SESSION = 4;
/** The master keeps this many most-recent outgoing frames per remote; a slower remote resynchronises instead of replaying a backlog. */
export const OUT_WINDOW = 400;

export interface MidiControllerView { port: string; name: string; origin: string; kind: "mapping" | "driver"; label: string; mine: boolean; since: number }
export interface MidiStatus { enabled: boolean; mine: MidiControllerView[]; others: MidiControllerView[]; local: { name: string; label: string | null }[]; maxPorts: number }
export interface MidiAttachResult { ok: boolean; code?: "conflict" | "unsupported" | "disabled" | "limit" | "invalid"; reason?: string; kind?: "mapping" | "driver"; label?: string; /** Head of the outgoing frame sequence: apply only frames after it. */ seq: number }
export interface MidiFrame { p: string; b: number[]; d: number; t: number }

export interface MidiOps extends OpMap {
  "midi.attach": { in: { port: string; name: string; hasOutput: boolean; sysex: boolean }; out: MidiAttachResult };
  "midi.detach": { in: { port: string }; out: { ok: boolean } };
  "midi.in": { in: { port: string; msgs: number[][] }; out: { accepted: number; at: number } };
  "midi.status": { in: Record<string, never>; out: MidiStatus };
}

const obj = (raw: unknown): Record<string, unknown> | null => (raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null);
const fail = <T>(reason: string): Parsed<T> => ({ ok: false, reason });
const PORT = /^[A-Za-z0-9:_\-]{1,64}$/;
const NAME = /^[\x20-\x7e\u00a0-\uffff]{1,80}$/u;

/** One MIDI message: a status byte followed by data bytes; SysEx (F0 … F7) allowed up to the cap. Anything else is refused. */
export function validMidi(m: unknown): m is number[] {
  if (!Array.isArray(m) || m.length < 1 || m.length > MAX_MIDI_MSG_BYTES) return false;
  for (const b of m) if (!Number.isInteger(b) || b < 0 || b > 255) return false;
  const s = m[0] as number;
  if (s < 0x80) return false;
  if (s === 0xf0) return m.length >= 2 && m[m.length - 1] === 0xf7 && m.slice(1, -1).every((b) => (b as number) < 0x80);
  if (s >= 0xf1) return s !== 0xf7 && m.length <= 3 && m.slice(1).every((b) => (b as number) < 0x80); // system common / realtime
  const need = s >= 0xc0 && s < 0xe0 ? 1 : 2;
  return m.length === need + 1 && m.slice(1).every((b) => (b as number) < 0x80);
}

export function defineMidiOps(reg: OperationRegistry): OperationRegistry {
  return reg
    // Attach changes who owns a controller: never repeated automatically.
    .define<MidiOps["midi.attach"]["in"]>({
      id: "midi.attach", kind: "command", idempotent: false, cap: "midi.control",
      parse(raw) {
        const o = obj(raw); if (!o) return fail("expected an object");
        if (typeof o.port !== "string" || !PORT.test(o.port)) return fail("bad port id");
        if (typeof o.name !== "string" || !NAME.test(o.name)) return fail("bad port name");
        if (typeof o.hasOutput !== "boolean" || typeof o.sysex !== "boolean") return fail("bad flags");
        return { ok: true, value: { port: o.port, name: o.name, hasOutput: o.hasOutput, sysex: o.sysex } };
      },
    })
    .define<MidiOps["midi.detach"]["in"]>({ id: "midi.detach", kind: "command", idempotent: true, cap: "midi.control", parse(raw) { const o = obj(raw); return o && typeof o.port === "string" && PORT.test(o.port) ? { ok: true, value: { port: o.port } } : fail("bad port id"); } })
    // A batch of MIDI is a stream, not a request: a repeat would press a button twice. Never retried, never queued.
    .define<MidiOps["midi.in"]["in"]>({
      id: "midi.in", kind: "command", idempotent: false, cap: "midi.control",
      parse(raw) {
        const o = obj(raw); if (!o || typeof o.port !== "string" || !PORT.test(o.port)) return fail("bad port id");
        if (!Array.isArray(o.msgs) || o.msgs.length < 1 || o.msgs.length > MAX_MIDI_BATCH) return fail("bad batch");
        for (const m of o.msgs) if (!validMidi(m)) return fail("bad MIDI message");
        return { ok: true, value: { port: o.port, msgs: o.msgs as number[][] } };
      },
    })
    .define<Record<string, never>>({ id: "midi.status", kind: "query", idempotent: true, cap: "midi.control", parse: (raw) => (raw === undefined || obj(raw) ? { ok: true, value: {} } : fail("expected an object")) });
}
