import { NextResponse } from "next/server";
import { z } from "zod";
import { aiErrorResponse, generateJSON } from "@/lib/llm";
import { CANDIDATE, RECRUITER_LENS } from "@/lib/prompts";
import { cacheDelete, clearTargetRole, getTargetRole, setTargetRole } from "@/lib/store";
import { isoDay } from "@/lib/adaptive";

const AnalysisSchema = z.object({
  company: z.string(),
  role: z.string(),
  roleType: z.string().describe("e.g. AI engineering intern, forward-deployed engineer intern, ML engineer intern"),
  keySkills: z.array(z.string()).describe("5-10 skills the posting cares most about"),
  emphasis: z.array(z.string()).describe("3-5 things this team will probe in interviews"),
  likelyQuestionThemes: z.array(z.string()).describe("5-8 question themes to prepare"),
  projectAngles: z
    .array(z.object({ project: z.string(), angle: z.string() }))
    .describe("For each of Siftline, Premier League Predictor, BuildWise: how to pitch it for THIS role"),
});

const PROJECTS_BRIEF =
  "Siftline: Next.js news reader with grounded AI briefings, archive chat across multiple LLM providers, prompt-injection defenses with red-team evals, CVE Threat Radar. " +
  "Premier League Predictor: Python ML system, walk-forward backtests, logistic/LightGBM/Dixon-Coles ensemble near bookmaker accuracy, daily GitHub Actions MLOps with promotion gate. " +
  "BuildWise: hackathon tool screening Pittsburgh parcels from public GIS data, deterministic scoring, Claude writes a grounded explanation and chat, never guesses on ambiguous data.";

export async function GET() {
  return NextResponse.json({ role: await getTargetRole() });
}

export async function POST(request: Request) {
  const parsed = z.object({ jd: z.string().min(50).max(20000) }).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Paste the full job description (at least a few sentences)." }, { status: 400 });
  try {
    const analysis = await generateJSON({
      system: `You are an experienced AI engineer and technical recruiter. ${CANDIDATE} ${RECRUITER_LENS}`,
      prompt: `Analyse this job posting so the candidate can tailor interview prep.\n\nCANDIDATE PROJECTS: ${PROJECTS_BRIEF}\n\nJOB POSTING:\n"""${parsed.data.jd}"""`,
      schema: AnalysisSchema,
      tier: "smart",
      temperature: 0.3,
    });
    await setTargetRole(parsed.data.jd, analysis);
    await cacheDelete(`coach:${isoDay(Date.now())}`);
    return NextResponse.json({ role: { jd: parsed.data.jd, analysis } });
  } catch (err) {
    const { body, status } = aiErrorResponse(err);
    return NextResponse.json(body, { status });
  }
}

export async function DELETE() {
  await clearTargetRole();
  await cacheDelete(`coach:${isoDay(Date.now())}`);
  return NextResponse.json({ ok: true });
}
