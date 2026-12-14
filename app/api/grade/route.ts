import { NextResponse } from "next/server";
import { z } from "zod";
import { gradeAnswer } from "@/lib/grading";
import { aiErrorResponse } from "@/lib/llm";
import { isProjectId } from "@/lib/projects";
import { projectContext, roleContext } from "@/lib/prompts";
import { recordAttempt } from "@/lib/store";

const Body = z.object({
  scope: z.string(), // project id or "ai-eng"
  topicKey: z.string(),
  question: z.string().min(1).max(2000),
  answer: z.string().max(8000),
  rubric: z.array(z.string()).optional(),
  reference: z.string().max(6000).optional(),
  difficulty: z.number().min(1).max(3).default(2),
  source: z.enum(["lesson", "quiz", "ai-eng", "flashcard", "pitch"]),
  style: z.enum(["technical", "star"]).default("technical"),
});

export async function POST(request: Request) {
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const b = parsed.data;
  try {
    const context = isProjectId(b.scope)
      ? (await projectContext(b.scope)) + (await roleContext())
      : "CONTEXT: General AI engineering interview question for an internship candidate." + (await roleContext());
    const extra =
      b.style === "star"
        ? "This is a BEHAVIORAL question: also grade STAR structure (Situation, Task, Action, Result), a clear personal role, and a concrete result or lesson."
        : "";
    const grade = await gradeAnswer({
      question: b.question,
      answer: b.answer,
      context,
      rubric: b.rubric,
      reference: b.reference,
      extra,
      tier: b.source === "flashcard" ? "fast" : "smart",
    });
    const result = await recordAttempt({
      source: b.source,
      scope: b.scope,
      topicKey: b.topicKey,
      question: b.question,
      answer: b.answer,
      grade,
      difficulty: b.difficulty,
    });
    return NextResponse.json({ grade, ...result });
  } catch (err) {
    const { body, status } = aiErrorResponse(err);
    return NextResponse.json(body, { status });
  }
}
