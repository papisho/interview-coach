import { NextResponse } from "next/server";
import { z } from "zod";
import { isoDay } from "@/lib/adaptive";
import { aiErrorResponse, generateJSON, LLMQuotaError, LLMUnavailableError } from "@/lib/llm";
import { CANDIDATE, RECRUITER_LENS } from "@/lib/prompts";
import { resumeGapLines } from "@/lib/role";
import { progressSnapshot, type Snapshot } from "@/lib/progress";
import { cacheDelete, cacheGet, cacheSet, recentAttempts } from "@/lib/store";

const PlanSchema = z.object({
  headline: z.string().describe("One sentence: where they stand right now"),
  focusAreas: z
    .array(z.object({ title: z.string(), why: z.string(), action: z.string(), href: z.string() }))
    .describe("2-4 areas, most important first"),
  todayPlan: z.array(z.object({ task: z.string(), minutes: z.number(), href: z.string() })).describe("3-5 tasks totalling 30-60 minutes"),
  encouragement: z.string(),
});
type Plan = z.infer<typeof PlanSchema>;

function links(s: Snapshot): string[] {
  const out = ["/ai-engineering", "/target-role"];
  for (const p of s.projects) {
    out.push(`/p/${p.id}/lessons`, `/p/${p.id}/quiz`, `/p/${p.id}/mock?mode=mini`, `/p/${p.id}/mock?mode=fde`);
    if (p.nextUnitId) out.push(`/p/${p.id}/lessons/${p.nextUnitId}`);
    if (p.units && p.completed === p.units) out.push(`/p/${p.id}/mock?mode=cumulative`);
  }
  return out;
}

/** Deterministic plan used when AI is unavailable. */
function rulePlan(s: Snapshot): Plan {
  const plan: Plan["todayPlan"] = [];
  if (s.dueTotal > 0) {
    const p = s.projects.find((x) => x.cards.due > 0);
    plan.push({ task: `Clear ${s.dueTotal} due flashcards`, minutes: Math.min(20, Math.ceil(s.dueTotal / 2)), href: p ? `/p/${p.id}/quiz` : "/ai-engineering" });
  }
  const next = s.projects.find((p) => p.nextUnitId);
  if (next) plan.push({ task: `Continue ${next.name} lessons`, minutes: 20, href: `/p/${next.id}/lessons/${next.nextUnitId}` });
  if (s.weakest[0]) plan.push({ task: `Drill your weakest topic: ${s.weakest[0].title} (${s.weakest[0].area})`, minutes: 10, href: s.weakest[0].href });
  const gap = s.role?.weakSpots?.[0];
  if (gap?.summary) plan.push({ task: `Target role gap: ${gap.summary}`, minutes: 10, href: "/target-role" });
  plan.push({ task: "Answer 3 AI Engineering questions out loud", minutes: 10, href: "/ai-engineering" });
  return {
    headline: s.weekAttempts ? `${s.weekAttempts} answers practised this week. Keep the streak going.` : "Fresh start: begin with the first lesson.",
    focusAreas: s.weakest.slice(0, 3).map((w) => ({
      title: `${w.title} (${w.area})`,
      why: `Mastery is ${Math.round(w.score * 100)}%.`,
      action: "Run an adaptive quiz and review the missed flashcards.",
      href: w.href,
    })),
    todayPlan: plan,
    encouragement: "Short daily practice beats cramming. Say your answers out loud.",
  };
}

export async function POST(request: Request) {
  const { regenerate } = (await request.json().catch(() => ({}))) as { regenerate?: boolean };
  const key = `coach:${isoDay(Date.now())}`;
  if (regenerate) await cacheDelete(key);
  const cached = await cacheGet<Plan>(key);
  if (cached) return NextResponse.json({ plan: cached, source: "ai" });

  const s = await progressSnapshot();
  try {
    const misses = (await recentAttempts(null, 25)).filter((a) => a.score < 0.65).map((a) => `${a.topicKey}: ${a.missing.slice(0, 2).join("; ")}`);
    const allowed = links(s);
    const summary = {
      projects: s.projects.map((p) => ({ name: p.name, id: p.id, unitsDone: `${p.completed}/${p.units}`, avgMastery: Math.round(p.mastery * 100), dueCards: p.cards.due })),
      aiEngineering: s.aiLevels.map((l) => ({ level: l.id, title: l.title, avgMastery: Math.round(l.mastery * 100), topicsPractised: `${l.practiced}/${l.topics}` })),
      fdeSkills: s.fde.map((f) => ({ skill: f.label, mastery: Math.round(f.score * 100), attempts: f.attempts })),
      weakestTopics: s.weakest.map((w) => ({ topic: w.title, area: w.area, mastery: Math.round(w.score * 100) })),
      unpractisedTopics: s.unpracticed,
      recentMisses: misses,
      interviews: s.interviews.map((i) => ({ project: i.project, mode: i.mode, score: Math.round(i.overall * 100), biggestGap: i.gap })),
      streakDays: s.streak,
      answersThisWeek: s.weekAttempts,
      targetRole: s.role
        ? {
            title: `${s.role.role} at ${s.role.company}`,
            keySkills: s.role.keySkills,
            matchScore: s.role.matchScore ?? null,
            resumeGaps: resumeGapLines(s.role),
          }
        : "none set",
    };
    const plan = await generateJSON({
      system: `You are the candidate's AI interview coach: an experienced AI engineer and recruiter. ${CANDIDATE} ${RECRUITER_LENS} Be specific, direct and motivating. Base everything on the data; do not invent progress.`,
      prompt:
        `PROGRESS DATA:\n${JSON.stringify(summary, null, 1)}\n\n` +
        `Write today's focus. Prioritise: overdue flashcards, weakest topics, unfinished lessons, mock-interview gaps, and anything the target role emphasises. ` +
        `If resumeGaps is a non-empty list, one todayPlan task must name a specific gap from that list (a missing skill, thin evidence, or a change for this posting) and use href /target-role. ` +
        `Every href MUST be one of: ${allowed.join(", ")}`,
      schema: PlanSchema,
      tier: "smart",
      temperature: 0.5,
    });
    const ok = new Set(allowed);
    plan.focusAreas = plan.focusAreas.map((f) => ({ ...f, href: ok.has(f.href) ? f.href : "/" }));
    plan.todayPlan = plan.todayPlan.map((t) => ({ ...t, href: ok.has(t.href) ? t.href : "/" }));
    await cacheSet(key, plan);
    return NextResponse.json({ plan, source: "ai" });
  } catch (err) {
    if (err instanceof LLMUnavailableError || err instanceof LLMQuotaError) {
      return NextResponse.json({ plan: rulePlan(s), source: "rules", note: err.message });
    }
    const { body, status } = aiErrorResponse(err);
    return NextResponse.json(body, { status });
  }
}
