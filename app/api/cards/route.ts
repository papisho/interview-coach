import { NextResponse } from "next/server";
import { z } from "zod";
import { gradeAnswer } from "@/lib/grading";
import { aiErrorResponse } from "@/lib/llm";
import { isProjectId } from "@/lib/projects";
import { projectContext } from "@/lib/prompts";
import { previewIntervals, ratingFromScore } from "@/lib/srs";
import { addCard, cardCounts, deleteCard, dueCards, recordAttempt, reviewCard } from "@/lib/store";
import { one } from "@/lib/db";

export async function GET(request: Request) {
  const scope = new URL(request.url).searchParams.get("scope") ?? "";
  const cards = await dueCards(scope, 50);
  const counts = await cardCounts(scope);
  return NextResponse.json({
    counts,
    cards: cards.map((c) => ({
      id: c.id,
      front: c.front,
      back: c.back,
      source: c.source,
      topicKey: c.topic_key,
      intervals: previewIntervals(c.fsrs_json),
    })),
  });
}

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("review"), id: z.string(), rating: z.enum(["again", "hard", "good", "easy"]) }),
  z.object({ action: z.literal("add"), scope: z.string(), front: z.string().min(1).max(1000), back: z.string().min(1).max(4000) }),
  z.object({ action: z.literal("delete"), id: z.string() }),
  z.object({ action: z.literal("check"), id: z.string(), answer: z.string().max(4000) }),
]);

export async function POST(request: Request) {
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const b = parsed.data;
  if (b.action === "review") {
    return NextResponse.json({ due: await reviewCard(b.id, b.rating) });
  }
  if (b.action === "add") {
    const created = await addCard(b.scope, `${b.scope}:custom`, b.front, b.back, "manual");
    return NextResponse.json({ created });
  }
  if (b.action === "delete") {
    await deleteCard(b.id);
    return NextResponse.json({ ok: true });
  }
  // AI check of a recalled answer: suggests a rating and feeds topic mastery.
  const card = await one<{ scope: string; topic_key: string; front: string; back: string }>(
    "SELECT scope, topic_key, front, back FROM cards WHERE id = ?",
    [b.id],
  );
  if (!card) return NextResponse.json({ error: "Card not found" }, { status: 404 });
  try {
    const context = isProjectId(card.scope) ? await projectContext(card.scope) : "General AI engineering flashcard.";
    const grade = await gradeAnswer({
      question: card.front,
      answer: b.answer,
      context,
      reference: card.back,
      tier: "fast",
      extra: "This is a flashcard recall check: judge only whether the key idea of the reference was recalled; keep feedback to 1-2 sentences.",
    });
    await recordAttempt({
      source: "flashcard",
      scope: card.scope,
      topicKey: card.topic_key,
      question: card.front,
      answer: b.answer,
      grade,
      difficulty: 1,
    });
    return NextResponse.json({ grade, suggested: ratingFromScore(grade.score) });
  } catch (err) {
    const { body, status } = aiErrorResponse(err);
    return NextResponse.json(body, { status });
  }
}
