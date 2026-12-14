import { NextResponse } from "next/server";
import { z } from "zod";
import { isoDay } from "@/lib/adaptive";
import { aiErrorResponse, generateJSON } from "@/lib/llm";
import { CANDIDATE, RECRUITER_LENS } from "@/lib/prompts";
import { extractResumeText } from "@/lib/resume-pdf";
import { MAX_RESUME_BYTES, ResumeLinkError, downloadResumePdf } from "@/lib/resume-link";
import { groundAnalysis, type RoleAnalysis } from "@/lib/role";
import { cacheDelete, clearTargetRole, getTargetRole, setTargetRole } from "@/lib/store";

const AnalysisSchema = z.object({
  company: z.string(),
  role: z.string(),
  roleType: z.string().describe("e.g. AI engineering intern, forward-deployed engineer intern, ML engineer intern"),
  keySkills: z.array(z.string()).describe("5-10 skills the posting cares most about"),
  emphasis: z.array(z.string()).describe("3-5 things this team will probe in interviews"),
  likelyQuestionThemes: z.array(z.string()).describe("5-8 question themes to prepare"),
  projectAngles: z
    .array(z.object({ project: z.string(), angle: z.string() }))
    .describe("For each of Siftline, Premier League Predictor, BuildWise: how to pitch it for THIS role, only where the resume supports it"),
  matchScore: z.number().min(0).max(100).describe("0-100 fit of this resume to this posting"),
  matchReason: z.string().describe("One or two sentences on why the score is what it is"),
  covered: z
    .array(z.object({ requirement: z.string(), resumeLine: z.string() }))
    .describe("Requirements the resume already covers. resumeLine must be copied from the resume, not paraphrased"),
  weakSpots: z
    .array(
      z.object({
        kind: z.enum(["missing_skill", "thin_evidence", "change"]),
        summary: z.string(),
        change: z.string().describe("What to change in the resume or how to prepare"),
      }),
    )
    .describe("Missing skills, thin evidence, and what to change"),
  rewrittenBullets: z
    .array(z.string())
    .min(3)
    .max(5)
    .describe("3-5 resume bullets rewritten for this posting. Every employer, metric, and tool must already appear in the resume"),
  likelyQuestions: z.array(z.string()).min(3).max(8).describe("Likely interview questions for this posting"),
});

const PROJECTS_BRIEF =
  "The candidate also has three projects, which you may mention only when the resume already describes them. " +
  "Siftline: Next.js news reader with grounded AI briefings, archive chat across multiple LLM providers, prompt-injection defenses with red-team evals, CVE Threat Radar. " +
  "Premier League Predictor: Python ML system, walk-forward backtests, logistic/LightGBM/Dixon-Coles ensemble near bookmaker accuracy, daily GitHub Actions MLOps with promotion gate. " +
  "BuildWise: hackathon tool screening Pittsburgh parcels from public GIS data, deterministic scoring, Claude writes a grounded explanation and chat, never guesses on ambiguous data.";

function analysisPrompt(jd: string, resume: string, correction?: string) {
  return (
    `Compare this resume to this job posting. Use both. Do not score the three projects on their own.\n\n` +
    `${PROJECTS_BRIEF}\n\n` +
    `RESUME (the only source of employers, metrics, tools, and outcomes):\n"""${resume}"""\n\n` +
    `JOB POSTING:\n"""${jd}"""\n\n` +
    `Rules:\n` +
    `- matchScore is 0-100 for how well this resume matches this posting, with a short matchReason.\n` +
    `- covered: each requirement the resume already supports, with resumeLine copied from the resume.\n` +
    `- weakSpots: missing skills, thin evidence, and what to change.\n` +
    `- rewrittenBullets: 3 to 5 bullets aimed at this posting. Do not invent employers, metrics, or tools.\n` +
    `- likelyQuestions: questions an interviewer for this posting would ask.\n` +
    (correction ? `\nFix the previous attempt: ${correction}\n` : "")
  );
}

async function analyseRole(jd: string, resume: string): Promise<RoleAnalysis> {
  const run = (correction?: string) =>
    generateJSON({
      system: `You are an experienced AI engineer and technical recruiter. ${CANDIDATE} ${RECRUITER_LENS} Facts about the candidate must come from the resume. Never invent employers, metrics, or tools.`,
      prompt: analysisPrompt(jd, resume, correction),
      schema: AnalysisSchema,
      tier: "smart",
      temperature: 0.3,
    });
  let grounded = groundAnalysis(await run(), resume);
  if (!grounded.ok) grounded = groundAnalysis(await run(grounded.problems.join("; ")), resume);
  if ((grounded.analysis.rewrittenBullets ?? []).length < 3) {
    throw new Error("The analysis could not stay within the facts on the resume. Try again.");
  }
  return grounded.analysis;
}

async function readIntake(request: Request): Promise<{ jd: string; resumeUrl: string; file: File | null }> {
  const contentType = request.headers.get("content-type") ?? "";
  if (contentType.includes("multipart/form-data")) {
    const form = await request.formData();
    const file = form.get("resume");
    return {
      jd: String(form.get("jd") ?? ""),
      resumeUrl: String(form.get("resumeUrl") ?? ""),
      file: file instanceof File && file.size > 0 ? file : null,
    };
  }
  const body = z
    .object({ jd: z.string().optional(), resumeUrl: z.string().optional() })
    .safeParse(await request.json().catch(() => null));
  return { jd: body.success ? (body.data.jd ?? "") : "", resumeUrl: body.success ? (body.data.resumeUrl ?? "") : "", file: null };
}

async function resumeFromIntake(intake: { resumeUrl: string; file: File | null }, stored: string | null): Promise<string> {
  if (intake.file) {
    if (intake.file.size > MAX_RESUME_BYTES) {
      throw new ResumeLinkError(`That file is too large. The limit is ${Math.round(MAX_RESUME_BYTES / (1024 * 1024))} MB.`);
    }
    return extractResumeText(new Uint8Array(await intake.file.arrayBuffer()));
  }
  const url = intake.resumeUrl.trim();
  if (url) return extractResumeText(await downloadResumePdf(url));
  if (stored && stored.trim().length >= 40) return stored;
  throw new ResumeLinkError("Add a PDF resume or a public link, including a Google Drive file set to anyone with the link.");
}

export async function GET() {
  return NextResponse.json({ role: await getTargetRole() });
}

export async function POST(request: Request) {
  try {
    const intake = await readIntake(request);
    const jd = intake.jd.trim();
    if (jd.length < 50 || jd.length > 20000) {
      return NextResponse.json({ error: "Paste the full job description (at least a few sentences)." }, { status: 400 });
    }
    const stored = await getTargetRole();
    const resumeText = await resumeFromIntake(intake, stored?.resumeText ?? null);
    const analysis = await analyseRole(jd, resumeText);
    await setTargetRole(jd, analysis, resumeText);
    await cacheDelete(`coach:${isoDay(Date.now())}`);
    return NextResponse.json({ role: { jd, resumeText, analysis } });
  } catch (err) {
    if (err instanceof ResumeLinkError) return NextResponse.json({ error: err.message }, { status: 400 });
    const { body, status } = aiErrorResponse(err);
    return NextResponse.json(body, { status });
  }
}

export async function DELETE() {
  await clearTargetRole();
  await cacheDelete(`coach:${isoDay(Date.now())}`);
  return NextResponse.json({ ok: true });
}
