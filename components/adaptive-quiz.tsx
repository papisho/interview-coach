"use client";

import { useState } from "react";
import { ErrorNote, Spinner, api } from "./ui";
import { PracticeQuestion } from "./practice-question";

interface QuizQ {
  id: string;
  topicKey: string;
  topicTitle: string;
  type: "mcq" | "short";
  difficulty: number;
  q: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  rubric: string[];
}

export function AdaptiveQuiz({ project }: { project: string }) {
  const [questions, setQuestions] = useState<QuizQ[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [answers, setAnswers] = useState<Record<string, number>>({});

  async function generate() {
    setLoading(true);
    setError(null);
    setAnswers({});
    try {
      const r = await api<{ questions: QuizQ[] }>("/api/quiz", { action: "generate", project, count: 6 });
      setQuestions(r.questions);
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
  }

  async function choose(q: QuizQ, i: number) {
    if (answers[q.id] !== undefined) return;
    setAnswers((a) => ({ ...a, [q.id]: i }));
    await api("/api/quiz", {
      action: "mcq",
      project,
      topicKey: q.topicKey,
      question: q.q,
      chosen: q.options[i],
      correct: i === q.correctIndex,
      explanation: q.explanation,
      difficulty: q.difficulty,
    }).catch(setError);
  }

  return (
    <div className="space-y-4">
      <div className="card flex flex-wrap items-center justify-between gap-3">
        <div className="text-sm">
          <div className="font-medium">Adaptive quiz</div>
          <div className="text-muted">
            New questions each time, aimed at your weakest topics, at a difficulty where you get ~70% right.
          </div>
        </div>
        <button className="btn-primary" onClick={generate} disabled={loading}>
          {loading ? "Generating…" : questions ? "New quiz" : "Start quiz"}
        </button>
      </div>
      {loading && <Spinner label="Picking your weak spots…" />}
      <ErrorNote error={error} />
      {questions?.map((q, idx) =>
        q.type === "mcq" && q.options.length ? (
          <div key={q.id} className="card space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="font-medium">
                {idx + 1}. {q.q}
              </div>
              <span className="chip shrink-0 bg-[#f1efe9] text-muted">{q.topicTitle}</span>
            </div>
            <div className="grid gap-2">
              {q.options.map((o, i) => {
                const picked = answers[q.id];
                const show = picked !== undefined;
                const cls = !show
                  ? "border-line hover:border-accent"
                  : i === q.correctIndex
                    ? "border-good bg-[#eaf6f0]"
                    : i === picked
                      ? "border-bad bg-[#fdf1f0]"
                      : "border-line opacity-60";
                return (
                  <button key={i} onClick={() => choose(q, i)} className={`rounded-xl border px-3 py-2 text-left text-sm transition ${cls}`}>
                    {o}
                  </button>
                );
              })}
            </div>
            {answers[q.id] !== undefined && (
              <p className="text-sm text-muted">
                {answers[q.id] === q.correctIndex ? "✓ Correct. " : "✗ Not quite (added to flashcards). "}
                {q.explanation}
              </p>
            )}
          </div>
        ) : (
          <PracticeQuestion
            key={q.id}
            scope={project}
            topicKey={q.topicKey}
            question={`${idx + 1}. ${q.q}`}
            difficulty={q.difficulty}
            rubric={q.rubric}
            reference={q.rubric.length ? `- ${q.rubric.join("\n- ")}\n\n${q.explanation}` : q.explanation}
            revealLabel="Show key points"
            source="quiz"
          />
        ),
      )}
    </div>
  );
}
