import { NextResponse } from "next/server";
import { z } from "zod";
import { aiErrorResponse, generateText } from "@/lib/llm";
import { CANDIDATE } from "@/lib/prompts";
import { getTargetRole } from "@/lib/store";

const Body = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().trim().min(1).max(4000),
      }),
    )
    .max(24),
});

export async function POST(request: Request) {
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Send the conversation so far." }, { status: 400 });
  const role = await getTargetRole();
  if (!role?.resumeText || !role.analysis) {
    return NextResponse.json({ error: "Analyse a job description and a resume before chatting." }, { status: 400 });
  }
  const messages = parsed.data.messages.slice(-16);
  const transcript = messages.map((message) => `${message.role === "user" ? "Candidate" : "Coach"}: ${message.content}`).join("\n\n");
  const analysis = {
    matchScore: role.analysis.matchScore,
    matchReason: role.analysis.matchReason,
    covered: role.analysis.covered,
    weakSpots: role.analysis.weakSpots,
    rewrittenBullets: role.analysis.rewrittenBullets,
    likelyQuestions: role.analysis.likelyQuestions,
    keySkills: role.analysis.keySkills,
  };
  try {
    const reply = await generateText({
      system:
        `You are the candidate's interview coach for one target role. ${CANDIDATE} ` +
        `You can see the job description, the resume, and the match analysis. ` +
        `Ask specific follow-ups about a missing skill, a thin bullet, or a requirement from the posting, and answer the candidate. ` +
        `Do not invent employers, metrics, tools, or outcomes. If the resume does not support a claim, say so.`,
      prompt:
        `JOB DESCRIPTION:\n"""${role.jd}"""\n\n` +
        `RESUME:\n"""${role.resumeText}"""\n\n` +
        `ANALYSIS:\n${JSON.stringify(analysis)}\n\n` +
        (messages.length
          ? `CONVERSATION:\n${transcript}\n\nReply to the candidate's latest message. You may ask one specific follow-up.`
          : `Start the conversation. Ask one specific follow-up about the most important gap (a missing skill, a thin bullet, or a posting requirement). Quote the resume when you refer to a fact.`),
      tier: "fast",
    });
    return NextResponse.json({ reply: reply.trim() });
  } catch (err) {
    const { body, status } = aiErrorResponse(err);
    return NextResponse.json(body, { status });
  }
}
