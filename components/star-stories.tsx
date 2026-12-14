"use client";

import { PracticeQuestion } from "./practice-question";
import type { StarStory } from "@/lib/types";

export function StarStories({ project, stories }: { project: string; stories: StarStory[] }) {
  if (!stories.length) return null;
  return (
    <section className="space-y-3 pt-4">
      <div>
        <h2 className="text-lg font-semibold">Behavioral stories (STAR)</h2>
        <p className="text-sm text-muted">
          Recruiters ask behavioral questions about your projects too. Tell each story out loud, then compare it with the
          reference.
        </p>
      </div>
      {stories.map((s, i) => (
        <PracticeQuestion
          key={i}
          compact
          scope={project}
          topicKey={`${project}:behavioral`}
          question={`Tell me about a time when… (${s.theme})`}
          difficulty={2}
          source="lesson"
          style="star"
          framework="Situation → Task → Action (what YOU did) → Result (numbers or lesson learned)"
          revealLabel="Show reference story"
          reference={`**Situation:** ${s.situation}\n\n**Task:** ${s.task}\n\n**Action:** ${s.action}\n\n**Result:** ${s.result}`}
        />
      ))}
    </section>
  );
}
