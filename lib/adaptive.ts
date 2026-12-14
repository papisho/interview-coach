// Pure adaptive-learning logic: no I/O, fully unit-tested.

const DAY = 24 * 3600 * 1000;

/** Prior assumed for a topic you have never been graded on. */
export const PRIOR = 0.3;

/**
 * Exponential moving average toward the latest score.
 * Harder questions move mastery more; early attempts move it faster.
 */
export function updateMastery(
  prev: { score: number; attempts: number } | null,
  score: number,
  difficulty: number,
): { score: number; attempts: number } {
  const s = clamp01(score);
  const base = prev ?? { score: PRIOR, attempts: 0 };
  const d = Math.min(3, Math.max(1, difficulty));
  // Learning rate: 0.5 for the first attempt, settling to ~0.25; scaled by difficulty.
  const lr = Math.max(0.2, 0.5 / Math.sqrt(base.attempts + 1)) * (0.7 + 0.15 * d);
  // An easy question answered well should not push you to "mastered" on its own.
  const target = s >= base.score ? s * (0.8 + 0.1 * d) : s;
  const next = base.score + Math.min(1, lr) * (clamp01(target) - base.score);
  return { score: round(clamp01(next)), attempts: base.attempts + 1 };
}

/** Mastery fades without practice (half-life ~30 days). */
export function effectiveMastery(score: number, lastPracticed: number, now = Date.now()): number {
  if (!lastPracticed) return score;
  const days = Math.max(0, (now - lastPracticed) / DAY);
  return round(score * Math.pow(0.5, days / 30));
}

export function masteryLabel(score: number): "new" | "weak" | "developing" | "solid" | "mastered" {
  if (score <= 0) return "new";
  if (score < 0.4) return "weak";
  if (score < 0.65) return "developing";
  if (score < 0.85) return "solid";
  return "mastered";
}

/** Aim for ~70% success: easy when weak, hard when strong. */
export function targetDifficulty(mastery: number): 1 | 2 | 3 {
  if (mastery < 0.4) return 1;
  if (mastery < 0.75) return 2;
  return 3;
}

export interface TopicState {
  key: string;
  score: number; // effective mastery 0..1
  attempts: number;
  order: number; // curriculum position
}

/**
 * Choose the n topics to practise next. Weakest first, with a bonus for
 * never-attempted topics that come early in the curriculum. rand is injectable for tests.
 */
export function pickTopics(topics: TopicState[], n: number, rand: () => number = Math.random): string[] {
  const scored = topics.map((t) => {
    const unseen = t.attempts === 0 ? 0.25 - Math.min(0.2, t.order * 0.02) : 0;
    const need = 1 - t.score + unseen;
    return { key: t.key, priority: need + rand() * 0.15 };
  });
  scored.sort((a, b) => b.priority - a.priority);
  return scored.slice(0, n).map((s) => s.key);
}

/** How a lesson body should be pitched given current mastery of its topics. */
export function lessonDepth(avgMastery: number, attempts: number): "standard" | "remedial" | "condensed" {
  if (attempts === 0) return "standard";
  if (avgMastery < 0.4) return "remedial";
  if (avgMastery >= 0.85) return "condensed";
  return "standard";
}

/** Consecutive days (ending today or yesterday) with at least one activity. */
export function streak(activityDays: string[], today: string): number {
  const set = new Set(activityDays);
  let d = new Date(today + "T00:00:00Z");
  if (!set.has(isoDay(d))) d = new Date(d.getTime() - DAY);
  let n = 0;
  while (set.has(isoDay(d))) {
    n++;
    d = new Date(d.getTime() - DAY);
  }
  return n;
}

export function isoDay(d: Date | number): string {
  return new Date(d).toISOString().slice(0, 10);
}

function clamp01(x: number) {
  return Math.min(1, Math.max(0, Number.isFinite(x) ? x : 0));
}
function round(x: number) {
  return Math.round(x * 1000) / 1000;
}
