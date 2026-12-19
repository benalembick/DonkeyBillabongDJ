/**
 * Optional AI-assisted explanations for the coach. Strictly opt-in and text-only: the payload is built here, shown to
 * you in full, and sent only when you press the button. It contains section names, lengths, layer names and the coach's
 * own suggestion text — never audio, file names, track titles, artists or your clip contents. The reply is shown for
 * review; it cannot change your project.
 */
import type { ArrangementPlan } from "../arrangement/types";
import { roleInfo } from "../arrangement/types";
import { productionSections } from "../arrangement/compare";
import type { ProductionProject } from "../../production/types";
import type { Suggestion } from "./rules";
import type { Level } from "./types";

export const AI_SYSTEM = [
  "You are a friendly music-production teacher for dance music.",
  "You are given a text summary of the arrangement of a reference track and of a student's own production, plus checks a rule-based coach has already found.",
  "Explain the checks in plain language at the student's level and suggest concrete ORIGINAL things to try (their own sounds, melodies and rhythms).",
  "Never suggest copying a melody, bassline, vocal or sample from the reference. Do not claim anything about copyright or originality.",
  "Be concise: at most 200 words. You cannot change the project; you only explain.",
].join(" ");

export interface AiPayload { system: string; user: string; chars: number; includes: string[]; excludes: string[] }
export function buildAiPayload(level: Level, plan: ArrangementPlan | null, project: ProductionProject, suggestions: Suggestion[], question: string): AiPayload {
  const ref = plan ? plan.sections.map((s) => `- ${s.name} (${s.type}): ${s.bars} bars, layers: ${s.roles.map((r) => roleInfo(r).label).join(", ") || "none"}`).join("\n") : "(no reference structure)";
  const mine = productionSections(project).map((s) => `- ${s.label}: ${Math.round(s.bars * 10) / 10} bars, layers: ${s.roles.map((r) => roleInfo(r).label).join(", ") || "none"}`).join("\n") || "(no sections yet)";
  const checks = suggestions.slice(0, 8).map((s) => `- ${s.title}. ${s.evidence}`).join("\n") || "(none)";
  const user = [`Student level: ${level}.`, `Tempo: ${project.bpm} BPM.`, "", "Reference arrangement:", ref, "", "Student's arrangement:", mine, "", "Coach checks:", checks, "", `Question: ${question.trim().slice(0, 300) || "Explain these checks and what I should try next."}`].join("\n");
  return { system: AI_SYSTEM, user, chars: AI_SYSTEM.length + user.length, includes: ["Section names, types, lengths in bars and layer names", "The coach's check titles and evidence", "Your question and your level"], excludes: ["Any audio or stems", "File names, track titles and artists", "Clip contents and notes", "Your library"] };
}
