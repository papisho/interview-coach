"use client";

import { useState } from "react";
import { Flashcards } from "./flashcards";
import { AdaptiveQuiz } from "./adaptive-quiz";

export function QuizletTabs({ project }: { project: string }) {
  const [tab, setTab] = useState<"cards" | "quiz">("cards");
  return (
    <div className="space-y-4">
      <div className="inline-flex rounded-xl border border-line bg-white p-1">
        {(
          [
            ["cards", "Flashcards (spaced repetition)"],
            ["quiz", "Adaptive quiz"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`rounded-lg px-3 py-1.5 text-sm ${tab === id ? "bg-accent text-white" : "text-ink hover:bg-[#f1efe9]"}`}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === "cards" ? <Flashcards scope={project} /> : <AdaptiveQuiz project={project} />}
    </div>
  );
}
