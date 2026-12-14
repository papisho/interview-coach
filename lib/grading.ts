import "server-only";
import { z } from "zod";
import { generateJSON, type Tier } from "./llm";
import { CANDIDATE, GROUNDING_RULES } from "./prompts";
import type { Grade } from "./types";

export const GradeSchema = z.object({
  score: z.number().min(0).max(1).describe("0 = wrong/empty, 0.5 = partially correct, 1 = interview-ready"),
  verdict: z.enum(["strong", "partial", "weak"]),
  strengths: z.array(z.string()).describe("What the answer did well, short bullets"),
  missing: z.array(z.string()).describe("Key points missing or wrong, short bullets"),
  feedback: z.string().describe("2-3 sentences of direct, encouraging coaching"),
  improvedAnswer: z.string().describe("A concise, interview-ready answer in the candidate's first person"),
});

/**
 * Grade a free-text answer. context is the knowledge base (project questions)
 * or a model answer (AI engineering questions).
 */
export async function gradeAnswer(opts: {
  question: string;
  answer: string;
  context: string;
  rubric?: string[];
  reference?: string;
  tier?: Tier;
  extra?: string;
}): Promise<Grade> {
  if (!opts.answer.trim()) {
    return {
      score: 0,
      verdict: "weak",
      strengths: [],
      missing: ["No answer given"],
      feedback: "No answer recorded. Try saying something, even a rough outline; partial answers still help you learn.",
      improvedAnswer: opts.reference ?? "",
    };
  }
  const system =
    `You are a fair but demanding technical interviewer grading a spoken/typed interview answer. ${CANDIDATE} ` +
    `${GROUNDING_RULES} Grade on: factual accuracy, depth, clarity/structure, and whether it shows ownership and impact. ` +
    `Speech-to-text may contain transcription errors; do not penalise obvious mis-transcriptions. ${opts.extra ?? ""}`;
  const prompt =
    `${opts.context}\n\nQUESTION: ${opts.question}\n` +
    (opts.rubric?.length ? `RUBRIC (key points a strong answer covers):\n- ${opts.rubric.join("\n- ")}\n` : "") +
    (opts.reference ? `REFERENCE ANSWER:\n${opts.reference}\n` : "") +
    `\nCANDIDATE ANSWER:\n"""${opts.answer.slice(0, 6000)}"""`;
  return generateJSON({ system, prompt, schema: GradeSchema, tier: opts.tier ?? "fast", temperature: 0.2 });
}
