import { createEmptyCard, fsrs, Rating, type Card, type Grade } from "ts-fsrs";

// FSRS spaced repetition. Cards are stored as JSON; dates round-trip as ISO strings.

const scheduler = fsrs({ enable_fuzz: true, request_retention: 0.9 });

export type ReviewRating = "again" | "hard" | "good" | "easy";

const RATING: Record<ReviewRating, Grade> = {
  again: Rating.Again as Grade,
  hard: Rating.Hard as Grade,
  good: Rating.Good as Grade,
  easy: Rating.Easy as Grade,
};

export function newCardState(now = new Date()): string {
  return JSON.stringify(createEmptyCard(now));
}

export function parseCard(json: string): Card {
  const c = JSON.parse(json) as Card & { due: string; last_review?: string };
  return { ...c, due: new Date(c.due), last_review: c.last_review ? new Date(c.last_review) : undefined };
}

export function review(json: string, rating: ReviewRating, now = new Date()): { json: string; due: number } {
  const next = scheduler.next(parseCard(json), now, RATING[rating]).card;
  return { json: JSON.stringify(next), due: next.due.getTime() };
}

/** Preview the next interval for each button, e.g. "10m", "3d". */
export function previewIntervals(json: string, now = new Date()): Record<ReviewRating, string> {
  const card = parseCard(json);
  const out = {} as Record<ReviewRating, string>;
  for (const [k, g] of Object.entries(RATING) as [ReviewRating, Grade][]) {
    out[k] = humanInterval(scheduler.next(card, now, g).card.due.getTime() - now.getTime());
  }
  return out;
}

export function humanInterval(ms: number): string {
  const m = Math.max(1, Math.round(ms / 60000));
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h`;
  const d = Math.round(h / 24);
  if (d < 31) return `${d}d`;
  const mo = Math.round(d / 30);
  return mo < 12 ? `${mo}mo` : `${Math.round(d / 365)}y`;
}

/** Map a 0..1 AI grade to a suggested rating (the user can override). */
export function ratingFromScore(score: number): ReviewRating {
  if (score < 0.4) return "again";
  if (score < 0.65) return "hard";
  if (score < 0.9) return "good";
  return "easy";
}

/** Stable id so seeding the same card twice is a no-op. */
export function cardId(scope: string, front: string): string {
  let h = 2166136261;
  const s = `${scope}::${front.trim().toLowerCase()}`;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `c_${(h >>> 0).toString(36)}`;
}
