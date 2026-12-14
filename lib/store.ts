import "server-only";
import { all, one, run } from "./db";
import { effectiveMastery, isoDay, updateMastery } from "./adaptive";
import { cardId, newCardState, review, type ReviewRating } from "./srs";
import type { RoleAnalysis } from "./role";
import type { Grade, MasteryRow } from "./types";

// ---------- mastery + attempts ----------

interface MasteryDb {
  key: string;
  scope: string;
  score: number;
  attempts: number;
  last_practiced: number;
}

export async function masteryFor(scope?: string): Promise<Map<string, MasteryRow>> {
  const rows = scope
    ? await all<MasteryDb>("SELECT * FROM mastery WHERE scope = ?", [scope])
    : await all<MasteryDb>("SELECT * FROM mastery");
  const now = Date.now();
  return new Map(
    rows.map((r) => [
      r.key,
      {
        key: r.key,
        scope: r.scope,
        score: effectiveMastery(Number(r.score), Number(r.last_practiced), now),
        attempts: Number(r.attempts),
        lastPracticed: Number(r.last_practiced),
      },
    ]),
  );
}

export type AttemptSource = "lesson" | "quiz" | "mock" | "ai-eng" | "flashcard" | "pitch";

/**
 * Store a graded answer, update topic mastery, and turn weak answers into
 * flashcards so they come back in spaced repetition.
 */
export async function recordAttempt(a: {
  source: AttemptSource;
  scope: string;
  topicKey: string;
  question: string;
  answer: string;
  grade: Grade;
  difficulty: number;
}): Promise<{ mastery: number; cardCreated: boolean }> {
  const now = Date.now();
  await run(
    `INSERT INTO attempts (created_at, source, scope, topic_key, question, answer, score, grade_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [now, a.source, a.scope, a.topicKey, a.question, a.answer, a.grade.score, JSON.stringify(a.grade)],
  );
  const prev = await one<MasteryDb>("SELECT * FROM mastery WHERE key = ?", [a.topicKey]);
  const next = updateMastery(
    prev ? { score: Number(prev.score), attempts: Number(prev.attempts) } : null,
    a.grade.score,
    a.difficulty,
  );
  await run(
    `INSERT INTO mastery (key, scope, score, attempts, last_practiced) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET score = excluded.score, attempts = excluded.attempts, last_practiced = excluded.last_practiced`,
    [a.topicKey, a.scope, next.score, next.attempts, now],
  );
  let cardCreated = false;
  if (a.source !== "flashcard" && a.grade.score < 0.65) {
    const back = a.grade.improvedAnswer?.trim()
      ? a.grade.improvedAnswer
      : a.grade.missing.map((m) => `• ${m}`).join("\n");
    if (back) cardCreated = await addCard(a.scope, a.topicKey, a.question, back, `missed:${a.source}`);
  }
  return { mastery: next.score, cardCreated };
}

export async function recentAttempts(scope: string | null, limit = 20) {
  const rows = scope
    ? await all<Record<string, unknown>>(
        "SELECT source, topic_key, question, score, grade_json, created_at FROM attempts WHERE scope = ? ORDER BY created_at DESC LIMIT ?",
        [scope, limit],
      )
    : await all<Record<string, unknown>>(
        "SELECT source, scope, topic_key, question, score, grade_json, created_at FROM attempts ORDER BY created_at DESC LIMIT ?",
        [limit],
      );
  return rows.map((r) => ({
    source: String(r.source),
    scope: r.scope ? String(r.scope) : scope,
    topicKey: String(r.topic_key),
    question: String(r.question),
    score: Number(r.score),
    missing: (JSON.parse(String(r.grade_json)) as Grade).missing ?? [],
    at: Number(r.created_at),
  }));
}

export async function activityDays(): Promise<string[]> {
  const rows = await all<{ created_at: number }>(
    "SELECT created_at FROM attempts UNION ALL SELECT reviewed_at AS created_at FROM card_reviews",
  );
  return [...new Set(rows.map((r) => isoDay(Number(r.created_at))))];
}

// ---------- flashcards ----------

export interface CardRow {
  id: string;
  scope: string;
  topic_key: string;
  front: string;
  back: string;
  source: string;
  fsrs_json: string;
  due: number;
}

export async function addCard(scope: string, topicKey: string, front: string, back: string, source: string) {
  const id = cardId(scope, front);
  const exists = await one<{ id: string }>("SELECT id FROM cards WHERE id = ?", [id]);
  if (exists) {
    // A repeated miss refreshes the answer and makes the card due now.
    if (source.startsWith("missed")) {
      await run("UPDATE cards SET back = ?, due = ? WHERE id = ?", [back, Date.now(), id]);
    }
    return false;
  }
  await run(
    `INSERT INTO cards (id, scope, topic_key, front, back, source, fsrs_json, due, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, scope, topicKey, front, back, source, newCardState(), Date.now(), Date.now()],
  );
  return true;
}

export async function seedCards(scope: string, cards: { front: string; back: string; topicKey: string }[]) {
  const existing = await one<{ n: number }>("SELECT COUNT(*) AS n FROM cards WHERE scope = ? AND source = 'seed'", [scope]);
  if (Number(existing?.n ?? 0) >= cards.length) return;
  for (const c of cards) await addCard(scope, c.topicKey, c.front, c.back, "seed");
}

export async function dueCards(scope: string, limit = 30): Promise<CardRow[]> {
  return all<CardRow>("SELECT * FROM cards WHERE scope = ? AND due <= ? ORDER BY due LIMIT ?", [scope, Date.now(), limit]);
}

export async function cardCounts(scope?: string): Promise<{ due: number; total: number }> {
  const where = scope ? "WHERE scope = ?" : "";
  const args = scope ? [scope] : [];
  const total = await one<{ n: number }>(`SELECT COUNT(*) AS n FROM cards ${where}`, args);
  const due = await one<{ n: number }>(
    `SELECT COUNT(*) AS n FROM cards ${where ? where + " AND" : "WHERE"} due <= ?`,
    [...args, Date.now()],
  );
  return { due: Number(due?.n ?? 0), total: Number(total?.n ?? 0) };
}

export async function reviewCard(id: string, rating: ReviewRating) {
  const card = await one<CardRow>("SELECT * FROM cards WHERE id = ?", [id]);
  if (!card) throw new Error("Card not found");
  const next = review(card.fsrs_json, rating);
  await run("UPDATE cards SET fsrs_json = ?, due = ? WHERE id = ?", [next.json, next.due, id]);
  await run("INSERT INTO card_reviews (card_id, rating, reviewed_at) VALUES (?, ?, ?)", [
    id,
    ["again", "hard", "good", "easy"].indexOf(rating) + 1,
    Date.now(),
  ]);
  return next.due;
}

export async function deleteCard(id: string) {
  await run("DELETE FROM cards WHERE id = ?", [id]);
}

// ---------- generated content cache ----------

export async function cacheGet<T>(key: string): Promise<T | null> {
  const row = await one<{ content: string }>("SELECT content FROM generated WHERE cache_key = ?", [key]);
  return row ? (JSON.parse(row.content) as T) : null;
}

export async function cacheSet(key: string, value: unknown) {
  await run(
    `INSERT INTO generated (cache_key, content, created_at) VALUES (?, ?, ?)
     ON CONFLICT(cache_key) DO UPDATE SET content = excluded.content, created_at = excluded.created_at`,
    [key, JSON.stringify(value), Date.now()],
  );
}

export async function cacheDelete(key: string) {
  await run("DELETE FROM generated WHERE cache_key = ?", [key]);
}

// ---------- lesson progress ----------

export async function lessonProgress(project: string): Promise<Record<string, string>> {
  const rows = await all<{ unit_id: string; status: string }>(
    "SELECT unit_id, status FROM lesson_progress WHERE project = ?",
    [project],
  );
  return Object.fromEntries(rows.map((r) => [r.unit_id, r.status]));
}

export async function setLessonStatus(project: string, unitId: string, status: "started" | "completed") {
  await run(
    `INSERT INTO lesson_progress (project, unit_id, status, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(project, unit_id) DO UPDATE SET status = CASE WHEN lesson_progress.status = 'completed' THEN 'completed' ELSE excluded.status END, updated_at = excluded.updated_at`,
    [project, unitId, status, Date.now()],
  );
}

// ---------- target role ----------

export type { RoleAnalysis } from "./role";

export async function getTargetRole(): Promise<{ jd: string; resumeText: string | null; analysis: RoleAnalysis | null } | null> {
  const row = await one<{ jd: string; analysis_json: string | null; resume_text: string | null }>(
    "SELECT jd, analysis_json, resume_text FROM target_role WHERE id = 1",
  );
  if (!row) return null;
  return {
    jd: row.jd,
    resumeText: row.resume_text ?? null,
    analysis: row.analysis_json ? (JSON.parse(row.analysis_json) as RoleAnalysis) : null,
  };
}

export async function setTargetRole(jd: string, analysis: RoleAnalysis | null, resumeText: string | null) {
  await run(
    `INSERT INTO target_role (id, jd, analysis_json, resume_text, updated_at) VALUES (1, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET jd = excluded.jd, analysis_json = excluded.analysis_json, resume_text = excluded.resume_text, updated_at = excluded.updated_at`,
    [jd, analysis ? JSON.stringify(analysis) : null, resumeText, Date.now()],
  );
}

export async function clearTargetRole() {
  await run("DELETE FROM target_role WHERE id = 1");
}
