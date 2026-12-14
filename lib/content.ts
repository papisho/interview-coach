import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { AiSeed, Outline, ProjectId } from "./types";

// Lenient schemas: content is hand-written, so tolerate missing optional
// fields instead of failing the whole page.
const str = z.string().default("");
const diff = z.coerce.number().min(1).max(3).catch(2);

const OutlineSchema = z.object({
  project: z.string(),
  topics: z.array(z.object({ id: z.string(), title: str, summary: str })).default([]),
  units: z
    .array(
      z.object({
        id: z.string(),
        title: str,
        topicIds: z.array(z.string()).default([]),
        objectives: z.array(z.string()).default([]),
        recruiterLens: str,
        likelyQuestions: z
          .array(z.object({ q: z.string(), framework: str, sampleAnswer: str, difficulty: diff }))
          .default([]),
        checkQuestions: z
          .array(z.object({ q: z.string(), rubric: z.array(z.string()).default([]), difficulty: diff }))
          .default([]),
      }),
    )
    .default([]),
  starStories: z
    .array(z.object({ theme: str, situation: str, task: str, action: str, result: str }))
    .default([]),
  flashcards: z.array(z.object({ front: z.string(), back: z.string(), topicId: str })).default([]),
});

const SeedSchema = z.object({
  levels: z.array(
    z.object({
      id: z.string(),
      title: str,
      description: str,
      topics: z.array(z.string()).default([]),
      questions: z
        .array(
          z.object({
            id: z.string(),
            q: z.string(),
            modelAnswer: str,
            projectTieIn: z.string().optional(),
            difficulty: diff,
            topic: str,
          }),
        )
        .default([]),
    }),
  ),
});

const root = () => path.join(process.cwd(), "content");

async function readText(rel: string): Promise<string | null> {
  try {
    return await readFile(path.join(root(), rel), "utf8");
  } catch {
    return null;
  }
}

export async function loadOutline(project: ProjectId): Promise<Outline | null> {
  const raw = await readText(`projects/${project}/outline.json`);
  if (!raw) return null;
  return OutlineSchema.parse(JSON.parse(raw)) as Outline;
}

export async function loadKnowledge(project: ProjectId): Promise<string | null> {
  return readText(`projects/${project}/knowledge.md`);
}

export async function loadAiSeed(): Promise<AiSeed | null> {
  const raw = await readText("ai-engineering/seed.json");
  if (!raw) return null;
  return SeedSchema.parse(JSON.parse(raw)) as AiSeed;
}
