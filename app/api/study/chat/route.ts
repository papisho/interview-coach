import { NextResponse } from "next/server";
import { z } from "zod";
import { aiErrorResponse, getStudyProvider } from "@/lib/llm";
import { classifyStudyQuestion, loadStudyKnowledge, studySystemPrompt, studyUserPrompt } from "@/lib/study";
import { listStudyDocumentTexts } from "@/lib/study-docs";

export const maxDuration = 60;

const Body = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().trim().min(1).max(4000),
      }),
    )
    .min(1)
    .max(24),
});

export async function POST(request: Request) {
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Send the question and the recent turns." }, { status: 400 });
  const turns = parsed.data.messages.slice(-12);
  const latest = turns[turns.length - 1];
  if (latest.role !== "user") return NextResponse.json({ error: "Send a question." }, { status: 400 });

  try {
    const [knowledge, documents] = await Promise.all([loadStudyKnowledge(), listStudyDocumentTexts()]);
    const kind = classifyStudyQuestion(
      latest.content,
      documents.map((document) => document.name),
    );
    const reply = await getStudyProvider().generate({
      system: studySystemPrompt(kind),
      prompt: studyUserPrompt({ knowledge, documents, turns }),
      tier: "smart",
      webSearch: kind === "general",
    });
    return NextResponse.json({ reply: reply.trim(), kind });
  } catch (err) {
    const { body, status } = aiErrorResponse(err);
    return NextResponse.json(body, { status });
  }
}
