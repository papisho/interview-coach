import { NextResponse } from "next/server";
import { z } from "zod";
import { pickTopics } from "@/lib/adaptive";
import { loadOutline } from "@/lib/content";
import { all, one, run } from "@/lib/db";
import {
  FDE_PHASES,
  QUESTION_COUNT,
  applyTurn,
  averageScore,
  startState,
  type InterviewState,
} from "@/lib/interviewer";
import { aiErrorResponse, generateJSON } from "@/lib/llm";
import { INTERVIEWER_NAME, isProjectId, projectMeta } from "@/lib/projects";
import { topicKey } from "@/lib/project-data";
import { CANDIDATE, GROUNDING_RULES, RECRUITER_LENS, projectContext, roleContext } from "@/lib/prompts";
import { masteryFor, recentAttempts, recordAttempt } from "@/lib/store";
import type { InterviewMode, Outline, ProjectId } from "@/lib/types";

const PERSONA =
  `You are ${INTERVIEWER_NAME}, a senior AI engineer who interviews candidates for AI engineering and forward-deployed engineer internships. ` +
  `You are warm but sharp: you listen closely, notice vague claims, and dig deeper like a real interviewer. ` +
  `Everything you say is spoken aloud, so write natural conversational sentences: no markdown, no bullet points, no emojis, keep each turn short.`;

const FDE_PERSONA =
  `You are ${INTERVIEWER_NAME}, running a forward-deployed engineer CUSTOMER SCENARIO interview. You role-play a non-technical-ish client ` +
  `with a vague business problem that might be solved with AI. Stay in character as the client when asking; step out briefly only to give coaching feedback. ` +
  `Reward good discovery questions, scoping, clear solution design, risk/data awareness, handling pushback, and plain-English communication. ` +
  `Everything you say is spoken aloud: natural sentences, no markdown, short turns.`;

const FDE_TITLES: Record<string, string> = {
  "fde:discovery": "Discovery: understand the client's real problem and goals",
  "fde:requirements": "Requirements and constraints: users, data, success metrics, budget, timeline",
  "fde:solution-design": "Propose a solution design, explained in plain English",
  "fde:data-and-risks": "Data quality, privacy, failure modes, hallucination and evaluation",
  "fde:pushback": "Client pushback (cost, timeline, 'can't we just use ChatGPT?', accuracy worries)",
  "fde:rollout-and-success": "Rollout plan, measuring success, and what you'd do in week one",
};

const OpeningSchema = z.object({
  intro: z.string().describe("1-3 spoken sentences: greet, introduce yourself, set expectations"),
  firstQuestion: z.string(),
  scenario: z.string().describe("FDE only: 2-4 sentence client brief; empty otherwise"),
});

const TurnSchema = z.object({
  decision: z.enum(["follow_up", "next"]),
  followUp: z.string().describe("If follow_up: one probing question that digs into what they just said; else empty"),
  feedback: z.string().describe("If next: 1-3 spoken sentences of honest coaching on the answer to this question (what was strong, what to add); else empty"),
  score: z.number().min(0).max(1).describe("Quality of the candidate's full answer to this question so far"),
  missing: z.array(z.string()).describe("Key points they missed or got wrong"),
  nextQuestion: z.string().describe("If next and not the last question: the next main question with a brief natural transition; else empty"),
});

const ScorecardSchema = z.object({
  overall: z.number().min(0).max(1),
  hireSignal: z.enum(["strong yes", "lean yes", "lean no", "no"]),
  dimensions: z.object({
    accuracy: z.number().min(0).max(1),
    depth: z.number().min(0).max(1),
    clarity: z.number().min(0).max(1),
    structure: z.number().min(0).max(1),
    impact: z.number().min(0).max(1),
  }),
  summary: z.string(),
  bestMoment: z.string(),
  biggestGap: z.string(),
  nextSteps: z.array(z.string()).describe("3 specific things to practise next"),
});
export type Scorecard = z.infer<typeof ScorecardSchema>;

const Body = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("start"),
    project: z.string(),
    mode: z.enum(["mini", "cumulative", "fde"]),
    units: z.array(z.string()).optional(),
  }),
  z.object({ action: z.literal("turn"), id: z.string(), answer: z.string().max(8000) }),
  z.object({ action: z.literal("end"), id: z.string() }),
]);

function topicTitle(outline: Outline | null, key: string): string {
  if (key.startsWith("fde:")) return FDE_TITLES[key] ?? key;
  const id = key.split(":").slice(1).join(":");
  return outline?.topics.find((t) => t.id === id)?.title ?? id;
}

async function planTopics(project: ProjectId, mode: InterviewMode, outline: Outline, units?: string[]) {
  if (mode === "fde") return FDE_PHASES;
  const n = QUESTION_COUNT[mode];
  let pool = outline.topics;
  if (mode === "mini" && units?.length) {
    const ids = new Set(outline.units.filter((u) => units.includes(u.id)).flatMap((u) => u.topicIds));
    if (ids.size) pool = outline.topics.filter((t) => ids.has(t.id));
  }
  const mastery = await masteryFor(project);
  const states = pool.map((t, i) => {
    const m = mastery.get(topicKey(project, t.id));
    return { key: t.id, score: m?.score ?? 0, attempts: m?.attempts ?? 0, order: i };
  });
  const picked = pickTopics(states, Math.min(n, states.length));
  // Fill up to n by cycling the weakest topics again; keep a behavioral question in cumulative mode.
  while (picked.length < n && picked.length) picked.push(picked[picked.length % Math.max(1, picked.length)]);
  const keys = picked.map((id) => topicKey(project, id));
  if (mode === "cumulative") keys[keys.length - 2] = `${project}:behavioral`;
  return keys;
}

async function context(project: ProjectId, mode: InterviewMode) {
  return mode === "fde"
    ? `The candidate's own projects (they may draw on these as evidence):\n${await projectContext(project)}${await roleContext()}`
    : `${await projectContext(project)}${await roleContext()}`;
}

async function save(id: string, state: InterviewState, status = "active", scorecard?: Scorecard) {
  await run("UPDATE interviews SET state_json = ?, status = ?, scorecard_json = COALESCE(?, scorecard_json), finished_at = ? WHERE id = ?", [
    JSON.stringify(state),
    status,
    scorecard ? JSON.stringify(scorecard) : null,
    status === "finished" ? Date.now() : null,
    id,
  ]);
}

async function finish(id: string, project: ProjectId, state: InterviewState): Promise<Scorecard | null> {
  if (!state.results.length) {
    await save(id, state, "abandoned");
    return null;
  }
  const transcript = state.transcript.map((t) => `${t.role === "interviewer" ? INTERVIEWER_NAME : "Candidate"}: ${t.text}`).join("\n");
  const scorecard = await generateJSON({
    system: `${state.mode === "fde" ? FDE_PERSONA : PERSONA} Now write the post-interview scorecard as an honest hiring-panel note. ${CANDIDATE} ${GROUNDING_RULES} ${RECRUITER_LENS}`,
    prompt: `${await context(project, state.mode)}\n\nINTERVIEW MODE: ${state.mode}\n${state.scenario ? `SCENARIO: ${state.scenario}\n` : ""}\nTRANSCRIPT:\n${transcript}\n\nPer-question scores: ${state.results.map((r) => `${topicTitle(null, r.topicKey)}=${Math.round(r.score * 100)}%`).join(", ")}`,
    schema: ScorecardSchema,
    tier: "smart",
    temperature: 0.3,
  });
  const scope = state.mode === "fde" ? "fde" : project;
  for (const r of state.results) {
    await recordAttempt({
      source: "mock",
      scope,
      topicKey: r.topicKey,
      question: r.question,
      answer: "(mock interview answer)",
      difficulty: state.mode === "mini" ? 2 : 3,
      grade: {
        score: r.score,
        verdict: r.score >= 0.75 ? "strong" : r.score >= 0.45 ? "partial" : "weak",
        strengths: [],
        missing: r.missing,
        feedback: "",
        improvedAnswer: r.missing.length ? `Points to cover next time:\n${r.missing.map((m) => `• ${m}`).join("\n")}` : "",
      },
    });
  }
  await save(id, state, "finished", scorecard);
  return scorecard;
}

export async function GET(request: Request) {
  const project = new URL(request.url).searchParams.get("project") ?? "";
  const rows = await all<{ id: string; mode: string; status: string; created_at: number; state_json: string; scorecard_json: string | null }>(
    "SELECT id, mode, status, created_at, state_json, scorecard_json FROM interviews WHERE project = ? AND status = 'finished' ORDER BY created_at DESC LIMIT 20",
    [project],
  );
  return NextResponse.json({
    interviews: rows.map((r) => {
      const st = JSON.parse(r.state_json) as InterviewState;
      return {
        id: r.id,
        mode: r.mode,
        createdAt: Number(r.created_at),
        average: averageScore(st.results),
        scorecard: r.scorecard_json ? (JSON.parse(r.scorecard_json) as Scorecard) : null,
        transcript: st.transcript,
      };
    }),
  });
}

export async function POST(request: Request) {
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const b = parsed.data;

  try {
    if (b.action === "start") {
      if (!isProjectId(b.project)) return NextResponse.json({ error: "Unknown project" }, { status: 400 });
      const project = b.project;
      const outline = await loadOutline(project);
      if (!outline) return NextResponse.json({ error: "No content for this project yet" }, { status: 404 });
      const topics = await planTopics(project, b.mode, outline, b.units);
      const recentQs = (await recentAttempts(project, 25)).map((a) => a.question).slice(0, 12);
      const opening = await generateJSON({
        system: `${b.mode === "fde" ? FDE_PERSONA : PERSONA} ${CANDIDATE} ${GROUNDING_RULES}`,
        prompt:
          `${await context(project, b.mode)}\n\n` +
          (b.mode === "fde"
            ? `Invent a realistic client scenario (pick an industry such as logistics, healthcare admin, retail, legal, local government or finance ops; prefer the target role's industry if given). ` +
              `Set it up in "scenario", then open in character. The first question should start DISCOVERY: describe the problem vaguely and invite the candidate to ask questions.`
            : `This is a ${b.mode === "mini" ? "short checkpoint (4 questions)" : "full cumulative (8 questions)"} interview about ${projectMeta(project).name}. ` +
              `Open naturally. The first question is about: ${topicTitle(outline, topics[0])}. ` +
              (b.mode === "cumulative" ? "Start with a broad 'walk me through the project' style question. " : "") +
              (recentQs.length ? `Avoid repeating these recent questions verbatim:\n- ${recentQs.join("\n- ")}` : "")),
        schema: OpeningSchema,
        tier: "smart",
        temperature: 0.9,
      });
      const state = startState(b.mode, topics, opening.intro, opening.firstQuestion, opening.scenario || undefined);
      const id = `iv_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      await run(
        "INSERT INTO interviews (id, project, mode, status, created_at, state_json) VALUES (?, ?, ?, 'active', ?, ?)",
        [id, project, b.mode, Date.now(), JSON.stringify(state)],
      );
      return NextResponse.json({
        id,
        say: state.transcript,
        total: topics.length,
        scenario: state.scenario ?? null,
      });
    }

    const row = await one<{ project: string; state_json: string; status: string }>(
      "SELECT project, state_json, status FROM interviews WHERE id = ?",
      [b.id],
    );
    if (!row || !isProjectId(row.project)) return NextResponse.json({ error: "Interview not found" }, { status: 404 });
    const project = row.project;
    const state = JSON.parse(row.state_json) as InterviewState;
    const outline = await loadOutline(project);

    if (b.action === "end") {
      const scorecard = await finish(b.id, project, state);
      return NextResponse.json({ done: true, scorecard, results: state.results });
    }

    if (row.status !== "active" || state.done || !state.current) {
      return NextResponse.json({ error: "This interview has already ended" }, { status: 409 });
    }

    // Everything said about the current main question, including follow-ups.
    const lastQ = state.transcript.map((t) => t.kind).lastIndexOf("question");
    const exchange = state.transcript
      .slice(lastQ)
      .map((t) => `${t.role === "interviewer" ? INTERVIEWER_NAME : "Candidate"}: ${t.text}`)
      .join("\n");
    const isLast = state.qIndex >= state.topics.length - 1;
    const nextTopic = isLast ? null : state.topics[state.qIndex + 1];

    const ev = await generateJSON({
      system:
        `${state.mode === "fde" ? FDE_PERSONA : PERSONA} ${CANDIDATE} ${GROUNDING_RULES} ${RECRUITER_LENS} ` +
        `Decide whether to dig deeper or move on. Choose follow_up when the answer is vague, hand-wavy, makes a claim without evidence, ` +
        `skips the 'why', or invites a natural probing question a real interviewer would ask, and follow-ups used so far (${state.followUps}) are under 2. ` +
        `Choose next when the answer is complete enough or after 2 follow-ups. When moving on, give brief spoken feedback FIRST (in feedback), then the next question in nextQuestion. ` +
        `The answer came from speech-to-text, so ignore transcription glitches.`,
      prompt:
        `${await context(project, state.mode)}\n\n` +
        (state.scenario ? `SCENARIO: ${state.scenario}\n` : "") +
        `CURRENT TOPIC: ${topicTitle(outline, state.current.topicKey)}\n` +
        `EXCHANGE SO FAR ON THIS QUESTION:\n${exchange}\nCandidate (latest answer): ${b.answer}\n\n` +
        `Question ${state.qIndex + 1} of ${state.topics.length}. ` +
        (nextTopic
          ? `If you move on, the next question should cover: ${topicTitle(outline, nextTopic)}${nextTopic.endsWith(":behavioral") ? " (a behavioral STAR-style question about this project)" : ""}.`
          : "This is the LAST question: if you move on, leave nextQuestion empty."),
      schema: TurnSchema,
      tier: "smart",
      temperature: 0.6,
    });

    const { state: nextState, say } = applyTurn(state, b.answer, ev, (k) => `Let's switch gears. Tell me about ${topicTitle(outline, k).toLowerCase()}.`);
    let scorecard: Scorecard | null = null;
    if (nextState.done) scorecard = await finish(b.id, project, nextState);
    else await save(b.id, nextState);
    return NextResponse.json({
      say,
      done: nextState.done,
      qIndex: nextState.qIndex,
      total: nextState.topics.length,
      scorecard,
      results: nextState.done ? nextState.results : undefined,
    });
  } catch (err) {
    const { body, status } = aiErrorResponse(err);
    return NextResponse.json(body, { status });
  }
}
