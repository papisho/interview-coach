import "server-only";
import { loadKnowledge } from "./content";
import { projectMeta } from "./projects";
import { resumeGapLines } from "./role";
import { getTargetRole } from "./store";
import type { ProjectId } from "./types";

// Shared prompt building blocks. Every project prompt is grounded in the
// verified knowledge base; the model is told not to invent project facts.

export const CANDIDATE =
  "The candidate is a student applying for AI engineering and AI forward-deployed engineer (FDE) INTERNSHIPS. " +
  "They built all three of their projects solo (using AI coding tools). Pitch everything at internship level: " +
  "clear, practical and honest, not research-level theory.";

export const GROUNDING_RULES =
  "Facts about the candidate's project must come ONLY from the KNOWLEDGE BASE below. " +
  "Never invent metrics, features, libraries or results. If the knowledge base does not cover something, " +
  "say so and coach the candidate to answer honestly (e.g. 'I didn't measure that, but I would…'). " +
  "Items listed under 'claims to verify' must be presented with that caveat.";

export async function projectContext(project: ProjectId): Promise<string> {
  const kb = (await loadKnowledge(project)) ?? "(Knowledge base not written yet. Say so instead of guessing.)";
  const meta = projectMeta(project);
  return `PROJECT: ${meta.name} (${meta.repo})\n\n=== KNOWLEDGE BASE START ===\n${kb}\n=== KNOWLEDGE BASE END ===`;
}

export async function roleContext(): Promise<string> {
  const role = await getTargetRole();
  if (!role?.analysis) return "";
  const a = role.analysis;
  const gaps = resumeGapLines(a);
  return (
    `\nTARGET ROLE: ${a.role} at ${a.company} (${a.roleType}). ` +
    `Key skills: ${a.keySkills.join(", ")}. Emphasis: ${a.emphasis.join("; ")}. ` +
    (gaps.length ? `Resume gaps for this posting: ${gaps.join(" | ")}. ` : "") +
    `Tilt questions and coaching toward this role where it fits naturally.`
  );
}

export const RECRUITER_LENS =
  "Think like an experienced AI/ML engineer who also recruits: what is the interviewer really probing " +
  "(ownership, depth, judgement, trade-offs, honesty about limits, impact), what red flags they watch for, " +
  "and how a strong intern candidate structures the answer.";
