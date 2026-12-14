import { NextResponse } from "next/server";
import { z } from "zod";
import { pickTopics, targetDifficulty } from "@/lib/adaptive";
import { loadOutline } from "@/lib/content";
import { aiErrorResponse, generateJSON } from "@/lib/llm";
import { isProjectId } from "@/lib/projects";
import { topicKey } from "@/lib/project-data";
import { CANDIDATE, GROUNDING_RULES, RECRUITER_LENS, projectContext, roleContext } from "@/lib/prompts";
import { masteryFor, recentAttempts, recordAttempt } from "@/lib/store";

const QuizSchema = z.object({
  questions: z.array(
    z.object({
      topicId: z.string(),
      type: z.enum(["mcq", "short"]),
      difficulty: z.number().min(1).max(3),
      q: z.string(),
      options: z.array(z.string()).describe("4 options for mcq; empty for short"),
      correctIndex: z.number().describe("index of the correct option for mcq; -1 for short"),
      explanation: z.string().describe("why the answer is right, 1-3 sentences"),
      rubric: z.array(z.string()).describe("key points for short answers; empty for mcq"),
    }),
  ),
});

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("generate"), project: z.string(), count: z.number().min(3).max(10).default(6) }),
  z.object({
    action: z.literal("mcq"),
    project: z.string(),
    topicKey: z.string(),
    question: z.string(),
    chosen: z.string(),
    correct: z.boolean(),
    explanation: z.string(),
    difficulty: z.number().min(1).max(3),
  }),
]);

export async function POST(request: Request) {
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success || !isProjectId(parsed.data.project)) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  const b = parsed.data;
  const project = b.project as Parameters<typeof projectContext>[0];

  if (b.action === "mcq") {
    const r = await recordAttempt({
      source: "quiz",
      scope: project,
      topicKey: b.topicKey,
      question: b.question,
      answer: b.chosen,
      difficulty: b.difficulty,
      grade: {
        score: b.correct ? 1 : 0,
        verdict: b.correct ? "strong" : "weak",
        strengths: [],
        missing: b.correct ? [] : [b.explanation],
        feedback: b.explanation,
        improvedAnswer: b.correct ? "" : b.explanation,
      },
    });
    return NextResponse.json(r);
  }

  try {
    const outline = await loadOutline(project);
    if (!outline) return NextResponse.json({ error: "No content for this project yet" }, { status: 404 });
    const mastery = await masteryFor(project);
    const states = outline.topics.map((t, i) => {
      const m = mastery.get(topicKey(project, t.id));
      return { key: t.id, score: m?.score ?? 0, attempts: m?.attempts ?? 0, order: i };
    });
    const chosen = pickTopics(states, Math.min(b.count, states.length));
    const plan = chosen.map((id) => {
      const s = states.find((x) => x.key === id)!;
      const t = outline.topics.find((x) => x.id === id)!;
      return `- topicId "${id}" (${t.title}): mastery ${Math.round(s.score * 100)}%, use difficulty ${targetDifficulty(s.score)}`;
    });
    // Recent misses so the quiz targets real gaps instead of repeating itself.
    const recent = await recentAttempts(project, 30);
    const avoid = recent.map((a) => a.question).slice(0, 15);
    const gaps = recent.filter((a) => a.score < 0.65).flatMap((a) => a.missing).slice(0, 8);

    const out = await generateJSON({
      system: `You write adaptive interview-prep quizzes about the candidate's OWN project. ${CANDIDATE} ${GROUNDING_RULES} ${RECRUITER_LENS} Mix multiple-choice (plausible distractors, one clearly correct answer per the knowledge base) and short-answer questions phrased like a real interviewer.`,
      prompt:
        `${await projectContext(project)}${await roleContext()}\n\n` +
        `Write ${b.count} questions, one per topic in this plan (repeat the weakest topics if fewer topics than questions):\n${plan.join("\n")}\n` +
        `Use roughly half mcq, half short. Difficulty 1 = recall a fact, 2 = explain how/why, 3 = trade-offs, what-ifs, or defending a decision.\n` +
        (gaps.length ? `Target these recent gaps:\n- ${gaps.join("\n- ")}\n` : "") +
        (avoid.length ? `Do NOT repeat these recently asked questions:\n- ${avoid.join("\n- ")}\n` : ""),
      schema: QuizSchema,
      tier: "smart",
      temperature: 0.9,
    });
    const valid = new Set(outline.topics.map((t) => t.id));
    const questions = out.questions.map((q, i) => ({
      ...q,
      id: `q${Date.now()}_${i}`,
      topicId: valid.has(q.topicId) ? q.topicId : chosen[i % chosen.length],
      topicKey: topicKey(project, valid.has(q.topicId) ? q.topicId : chosen[i % chosen.length]),
      topicTitle: outline.topics.find((t) => t.id === q.topicId)?.title ?? "",
    }));
    return NextResponse.json({ questions });
  } catch (err) {
    const { body, status } = aiErrorResponse(err);
    return NextResponse.json(body, { status });
  }
}
