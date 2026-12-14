import { NextResponse } from "next/server";
import { z } from "zod";
import { targetDifficulty } from "@/lib/adaptive";
import { loadAiSeed } from "@/lib/content";
import { all, run } from "@/lib/db";
import { aiErrorResponse, generateJSON, LLMQuotaError, LLMUnavailableError } from "@/lib/llm";
import { CANDIDATE, roleContext } from "@/lib/prompts";
import { masteryFor } from "@/lib/store";
import type { AiLevel } from "@/lib/types";

const SET_SIZE = 8;
const SCOPE = "ai-eng";
const tkey = (level: string, topic: string) => `${SCOPE}:${level}:${topic}`;

interface QRow {
  id: string;
  level: string;
  q: string;
  model_answer: string;
  tie_in: string | null;
  topic: string;
  difficulty: number;
  source: string;
  seen: number;
  in_set: number;
}

async function ensureSeeded(levels: AiLevel[]) {
  const existing = new Set((await all<{ id: string }>("SELECT id FROM ai_questions WHERE source = 'seed'")).map((r) => r.id));
  for (const l of levels) {
    for (const q of l.questions) {
      if (existing.has(q.id)) continue;
      await run(
        `INSERT OR IGNORE INTO ai_questions (id, level, q, model_answer, tie_in, topic, difficulty, source, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'seed', ?)`,
        [q.id, l.id, q.q, q.modelAnswer, q.projectTieIn ?? null, q.topic, q.difficulty, Date.now()],
      );
    }
  }
}

/** Fill the level's visible set from unseen questions, weakest topics first. */
async function fillFromBank(level: string, weak: Map<string, number>) {
  let pool = await all<QRow>("SELECT * FROM ai_questions WHERE level = ? AND seen = 0 AND in_set = 0", [level]);
  if (pool.length < SET_SIZE) {
    // Bank exhausted: recycle seen questions (oldest first) so practice never stops.
    await run("UPDATE ai_questions SET seen = 0 WHERE level = ? AND in_set = 0", [level]);
    pool = await all<QRow>("SELECT * FROM ai_questions WHERE level = ? AND in_set = 0", [level]);
  }
  const ranked = pool
    .map((q) => ({ q, k: (weak.get(q.topic) ?? 0) + Math.random() * 0.3 }))
    .sort((a, b) => a.k - b.k)
    .map((x) => x.q);
  for (const q of ranked.slice(0, SET_SIZE)) await run("UPDATE ai_questions SET in_set = 1 WHERE id = ?", [q.id]);
}

async function levelView(levels: AiLevel[]) {
  const mastery = await masteryFor(SCOPE);
  const out = [];
  for (const l of levels) {
    const weak = new Map(l.topics.map((t) => [t, mastery.get(tkey(l.id, t))?.score ?? 0]));
    let set = await all<QRow>("SELECT * FROM ai_questions WHERE level = ? AND in_set = 1 ORDER BY created_at, id", [l.id]);
    if (!set.length) {
      await fillFromBank(l.id, weak);
      set = await all<QRow>("SELECT * FROM ai_questions WHERE level = ? AND in_set = 1 ORDER BY created_at, id", [l.id]);
    }
    const counts = await all<{ n: number }>("SELECT COUNT(*) AS n FROM ai_questions WHERE level = ?", [l.id]);
    out.push({
      id: l.id,
      title: l.title,
      description: l.description,
      bankSize: Number(counts[0]?.n ?? 0),
      topics: l.topics.map((t) => {
        const m = mastery.get(tkey(l.id, t));
        return { topic: t, key: tkey(l.id, t), score: m?.score ?? 0, attempts: m?.attempts ?? 0 };
      }),
      set: set.map((q) => ({
        id: q.id,
        q: q.q,
        modelAnswer: q.model_answer,
        tieIn: q.tie_in,
        topic: q.topic,
        topicKey: tkey(l.id, q.topic),
        difficulty: Number(q.difficulty),
        source: q.source,
      })),
    });
  }
  return out;
}

export async function GET() {
  const seed = await loadAiSeed();
  if (!seed) return NextResponse.json({ levels: [] });
  await ensureSeeded(seed.levels);
  return NextResponse.json({ levels: await levelView(seed.levels) });
}

const Generated = z.object({
  questions: z.array(
    z.object({
      q: z.string(),
      topic: z.string(),
      difficulty: z.number().min(1).max(3),
      modelAnswer: z.string().describe("Concise spoken-style answer an intern could give, 60-120 words"),
      projectTieIn: z.string().describe("One sentence linking to Siftline, Premier League Predictor or BuildWise if natural; else empty"),
    }),
  ),
});

const PROJECT_FACTS =
  "Candidate's projects for tie-ins: Siftline (Next.js news reader with grounded AI briefings and archive chat across OpenAI/Anthropic/Gemini, " +
  "prompt-injection defenses with a red-team eval, CVE Threat Radar with deterministic ranking); Premier League Predictor (walk-forward backtested " +
  "ensemble of logistic regression, LightGBM and Dixon-Coles; RPS metric vs bookmakers; daily GitHub Actions retrain with a promotion gate); " +
  "BuildWise (hackathon parcel-screening tool: deterministic public-data evidence and scoring, Claude only writes a grounded explanation and chat, " +
  "missing data shown as Not Evaluated).";

export async function POST(request: Request) {
  const parsed = z.object({ level: z.string() }).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const seed = await loadAiSeed();
  const level = seed?.levels.find((l) => l.id === parsed.data.level);
  if (!seed || !level) return NextResponse.json({ error: "Unknown level" }, { status: 404 });
  await ensureSeeded(seed.levels);

  // Retire the current set.
  await run("UPDATE ai_questions SET in_set = 0, seen = 1 WHERE level = ? AND in_set = 1", [level.id]);
  const mastery = await masteryFor(SCOPE);
  const weak = new Map(level.topics.map((t) => [t, mastery.get(tkey(level.id, t))?.score ?? 0]));
  const avg = [...weak.values()].reduce((a, b) => a + b, 0) / Math.max(1, weak.size);

  let note = "Fresh AI-generated questions for this level.";
  try {
    const existing = (await all<{ q: string }>("SELECT q FROM ai_questions WHERE level = ?", [level.id])).map((r) => r.q);
    const focus = [...weak.entries()].sort((a, b) => a[1] - b[1]).slice(0, 4).map(([t]) => t);
    const out = await generateJSON({
      system:
        `You are an experienced AI engineer and technical recruiter compiling the most commonly asked interview questions ` +
        `for AI engineering and AI forward-deployed engineer INTERNSHIPS. ${CANDIDATE} Avoid overly theoretical or research-level questions ` +
        `(no derivations, no proofs); prefer practical questions real interviewers ask interns.`,
      prompt:
        `LEVEL: ${level.id} ${level.title}: ${level.description}\nTopics in this level: ${level.topics.join(", ")}\n` +
        `Use topic names exactly from that list. Emphasise these weaker topics: ${focus.join(", ")}.\n` +
        `Target difficulty around ${targetDifficulty(avg)} (1 = definition, 2 = explain/compare, 3 = apply/trade-off).\n` +
        `${PROJECT_FACTS}${await roleContext()}\n\n` +
        `Write ${SET_SIZE} NEW questions that are not rephrasings of these existing ones:\n- ${existing.slice(-120).join("\n- ")}`,
      schema: Generated,
      tier: "smart",
      temperature: 1,
    });
    const topics = new Set(level.topics);
    const seenText = new Set(existing.map((q) => q.toLowerCase().trim()));
    let i = 0;
    for (const q of out.questions) {
      if (seenText.has(q.q.toLowerCase().trim())) continue;
      await run(
        `INSERT INTO ai_questions (id, level, q, model_answer, tie_in, topic, difficulty, source, in_set, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'generated', 1, ?)`,
        [
          `${level.id}-g${Date.now().toString(36)}${i++}`,
          level.id,
          q.q,
          q.modelAnswer,
          q.projectTieIn || null,
          topics.has(q.topic) ? q.topic : level.topics[i % level.topics.length],
          Math.round(q.difficulty),
          Date.now(),
        ],
      );
    }
  } catch (err) {
    if (!(err instanceof LLMUnavailableError) && !(err instanceof LLMQuotaError)) {
      const { body, status } = aiErrorResponse(err);
      return NextResponse.json(body, { status });
    }
    note =
      err instanceof LLMQuotaError
        ? "AI limit reached, so this set comes from the curated question bank."
        : "AI not configured, so this set comes from the curated question bank.";
    await fillFromBank(level.id, weak);
  }
  const levels = await levelView([level]);
  return NextResponse.json({ level: levels[0], note });
}
