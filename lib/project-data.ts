import "server-only";
import { loadOutline } from "./content";
import { lessonProgress, masteryFor, seedCards } from "./store";
import type { Outline, ProjectId, Unit } from "./types";

export const topicKey = (project: string, topicId: string) => `${project}:${topicId}`;

export interface TopicView {
  id: string;
  key: string;
  title: string;
  summary: string;
  score: number;
  attempts: number;
}

export interface Checkpoint {
  afterUnitIndex: number;
  unitIds: string[];
  label: string;
}

/** A mini mock follows every 2 units; the cumulative mock follows the last. */
export function checkpoints(units: Unit[]): Checkpoint[] {
  const out: Checkpoint[] = [];
  for (let i = 1; i < units.length; i += 2) {
    out.push({
      afterUnitIndex: i,
      unitIds: [units[i - 1].id, units[i].id],
      label: `Mini mock: units ${i} and ${i + 1}`,
    });
  }
  return out;
}

export async function projectOverview(project: ProjectId): Promise<{
  outline: Outline;
  topics: TopicView[];
  progress: Record<string, string>;
  completed: number;
  allDone: boolean;
  nextUnitId: string | null;
} | null> {
  const outline = await loadOutline(project);
  if (!outline) return null;
  // Seed the project's flashcards the first time anything is opened.
  await seedCards(
    project,
    outline.flashcards.map((f) => ({ front: f.front, back: f.back, topicKey: topicKey(project, f.topicId || "general") })),
  );
  const [mastery, progress] = await Promise.all([masteryFor(project), lessonProgress(project)]);
  const topics = outline.topics.map((t) => {
    const m = mastery.get(topicKey(project, t.id));
    return { ...t, key: topicKey(project, t.id), score: m?.score ?? 0, attempts: m?.attempts ?? 0 };
  });
  const completed = outline.units.filter((u) => progress[u.id] === "completed").length;
  const next = outline.units.find((u) => progress[u.id] !== "completed");
  return {
    outline,
    topics,
    progress,
    completed,
    allDone: completed === outline.units.length && outline.units.length > 0,
    nextUnitId: next?.id ?? null,
  };
}
