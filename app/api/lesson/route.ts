import { NextResponse } from "next/server";
import { z } from "zod";
import { lessonDepth } from "@/lib/adaptive";
import { loadOutline } from "@/lib/content";
import { aiErrorResponse, generateText } from "@/lib/llm";
import { isProjectId } from "@/lib/projects";
import { topicKey } from "@/lib/project-data";
import { CANDIDATE, GROUNDING_RULES, RECRUITER_LENS, projectContext, roleContext } from "@/lib/prompts";
import { cacheDelete, cacheGet, cacheSet, masteryFor, recentAttempts, setLessonStatus } from "@/lib/store";

const Body = z.object({
  project: z.string(),
  unitId: z.string(),
  action: z.enum(["body", "explain", "complete"]),
  mode: z.enum(["simpler", "analogy", "deeper", "examples"]).optional(),
  regenerate: z.boolean().optional(),
});

const EXPLAIN: Record<string, string> = {
  simpler: "Re-explain the core ideas of this unit in plain language, as if to a smart non-engineer. Short paragraphs.",
  analogy: "Explain the key mechanisms of this unit through 2-3 vivid everyday analogies, then map each analogy back to the real system.",
  deeper: "Go one level deeper on the technical details of this unit: the 'why' behind design choices, edge cases, and what a senior engineer might probe next. Stay grounded in the knowledge base.",
  examples: "Give 3 concrete worked examples or mini-scenarios from this project that make the unit's ideas tangible.",
};

export async function POST(request: Request) {
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success || !isProjectId(parsed.data.project)) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  const { project, unitId, action, mode, regenerate } = parsed.data;
  const outline = await loadOutline(project);
  const unit = outline?.units.find((u) => u.id === unitId);
  if (!outline || !unit) return NextResponse.json({ error: "Unit not found" }, { status: 404 });

  if (action === "complete") {
    await setLessonStatus(project, unitId, "completed");
    return NextResponse.json({ ok: true });
  }

  // Adapt depth to current mastery of this unit's topics.
  const mastery = await masteryFor(project);
  const rows = unit.topicIds.map((t) => mastery.get(topicKey(project, t)));
  const attempts = rows.reduce((a, r) => a + (r?.attempts ?? 0), 0);
  const avg = rows.length ? rows.reduce((a, r) => a + (r?.score ?? 0), 0) / rows.length : 0;
  const depth = lessonDepth(avg, attempts);

  const cacheKey =
    action === "body" ? `lesson:${project}:${unitId}:${depth}` : `explain:${project}:${unitId}:${mode ?? "simpler"}`;
  if (regenerate) await cacheDelete(cacheKey);
  const cached = await cacheGet<{ markdown: string }>(cacheKey);
  if (cached) {
    if (action === "body") await setLessonStatus(project, unitId, "started");
    return NextResponse.json({ markdown: cached.markdown, depth, cached: true });
  }

  try {
    const keys = new Set(unit.topicIds.map((t) => topicKey(project, t)));
    const misses = (await recentAttempts(project, 40))
      .filter((a) => keys.has(a.topicKey) && a.score < 0.65)
      .flatMap((a) => a.missing)
      .slice(0, 8);
    const unitBrief =
      `UNIT: ${unit.title}\nObjectives:\n- ${unit.objectives.join("\n- ")}\n` +
      `Topics: ${unit.topicIds.map((t) => outline.topics.find((x) => x.id === t)?.title ?? t).join(", ")}\n` +
      `What interviewers probe here: ${unit.recruiterLens}`;
    const depthNote =
      depth === "remedial"
        ? `The candidate is STRUGGLING with this unit (mastery ${Math.round(avg * 100)}%). Slow down, use simpler language, more examples, and explicitly fix these recent gaps:\n- ${misses.join("\n- ") || "(none recorded)"}`
        : depth === "condensed"
          ? `The candidate has nearly MASTERED this unit (mastery ${Math.round(avg * 100)}%). Write a tight refresher (≈250 words) plus 2 harder "senior-level" angles they could be pushed on.`
          : misses.length
            ? `Recent gaps to address:\n- ${misses.join("\n- ")}`
            : "";

    const system =
      action === "body"
        ? `You are an experienced AI/ML engineer and technical recruiter writing a lesson that teaches a candidate their OWN project so they can explain it confidently in interviews. ${CANDIDATE} ${GROUNDING_RULES} ${RECRUITER_LENS}`
        : `You are a patient expert tutor helping a candidate understand their OWN project. ${CANDIDATE} ${GROUNDING_RULES}`;
    const task =
      action === "body"
        ? `Write the TECHNICAL DEEP-DIVE for this unit in Markdown (≈500-800 words unless told otherwise). Structure:\n` +
          `## How it works: the mechanics, in the order data flows; cite specific files/modules from the knowledge base in backticks.\n` +
          `## Why it was built this way: decisions and trade-offs, alternatives considered.\n` +
          `## Say it in an interview: 3-5 crisp sentences the candidate could say out loud, first person.\n` +
          `## Watch out: common mistakes or over-claims to avoid (include any 'claims to verify').\n` +
          `Do not include a title heading. ${depthNote}`
        : `${EXPLAIN[mode ?? "simpler"]} Markdown, ≈300-500 words, no title heading.`;
    const markdown = await generateText({
      system,
      prompt: `${await projectContext(project)}${await roleContext()}\n\n${unitBrief}\n\nTASK: ${task}`,
      tier: "smart",
      temperature: 0.5,
    });
    await cacheSet(cacheKey, { markdown });
    if (action === "body") await setLessonStatus(project, unitId, "started");
    return NextResponse.json({ markdown, depth, cached: false });
  } catch (err) {
    const { body, status } = aiErrorResponse(err);
    return NextResponse.json(body, { status });
  }
}
