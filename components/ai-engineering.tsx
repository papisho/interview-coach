"use client";

import { useEffect, useState } from "react";
import { ErrorNote, MasteryBar, Spinner, api } from "./ui";
import { PracticeQuestion } from "./practice-question";
import { Flashcards } from "./flashcards";

interface LevelView {
  id: string;
  title: string;
  description: string;
  bankSize: number;
  topics: { topic: string; key: string; score: number; attempts: number }[];
  set: {
    id: string;
    q: string;
    modelAnswer: string;
    tieIn: string | null;
    topic: string;
    topicKey: string;
    difficulty: number;
    source: string;
  }[];
}

export function AiEngineering() {
  const [levels, setLevels] = useState<LevelView[] | null>(null);
  const [active, setActive] = useState("L1");
  const [refreshing, setRefreshing] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [showCards, setShowCards] = useState(false);

  useEffect(() => {
    api<{ levels: LevelView[] }>("/api/ai-eng")
      .then((r) => setLevels(r.levels))
      .catch(setError);
  }, []);

  async function refresh() {
    setRefreshing(true);
    setError(null);
    setNote("");
    try {
      const r = await api<{ level: LevelView; note: string }>("/api/ai-eng", { level: active });
      setLevels((ls) => ls?.map((l) => (l.id === r.level.id ? r.level : l)) ?? null);
      setNote(r.note);
    } catch (e) {
      setError(e);
    } finally {
      setRefreshing(false);
    }
  }

  if (!levels) return error ? <ErrorNote error={error} /> : <Spinner label="Loading questions…" />;
  if (!levels.length) return <div className="card text-sm text-muted">The question bank hasn&apos;t been written yet.</div>;
  const level = levels.find((l) => l.id === active) ?? levels[0];

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_280px]">
      <div className="min-w-0 space-y-4">
        <div className="flex flex-wrap gap-2">
          {levels.map((l) => (
            <button
              key={l.id}
              onClick={() => {
                setActive(l.id);
                setNote("");
              }}
              className={`rounded-xl border px-3 py-2 text-left text-sm transition ${
                l.id === level.id ? "border-accent bg-accent text-white" : "border-line bg-white hover:border-accent"
              }`}
            >
              <div className="font-semibold">{l.id}</div>
              <div className={l.id === level.id ? "text-white/80" : "text-muted"}>{l.title}</div>
            </button>
          ))}
        </div>

        <div className="card flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm">
            <div className="font-medium">
              {level.id}: {level.title}
            </div>
            <div className="text-muted">{level.description}</div>
          </div>
          <button className="btn-primary" onClick={refresh} disabled={refreshing}>
            {refreshing ? "Generating…" : "↻ Refresh questions"}
          </button>
        </div>
        {note && <p className="text-sm text-muted">{note}</p>}
        <ErrorNote error={error} />

        <div className="space-y-3">
          {level.set.map((q, i) => (
            <PracticeQuestion
              key={q.id}
              compact
              scope="ai-eng"
              topicKey={q.topicKey}
              question={`${i + 1}. ${q.q}`}
              difficulty={q.difficulty}
              reference={q.modelAnswer + (q.tieIn ? `\n\n**Tie it to your project:** ${q.tieIn}` : "")}
              revealLabel="Show model answer"
              source="ai-eng"
            />
          ))}
        </div>
      </div>

      <aside className="space-y-4">
        <div className="card">
          <div className="label-caps mb-3">{level.id} topic mastery</div>
          <ul className="space-y-3">
            {level.topics.map((t) => (
              <li key={t.key}>
                <div className="mb-1 text-sm capitalize">{t.topic}</div>
                <MasteryBar score={t.score} attempts={t.attempts} />
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-muted">{level.bankSize} questions in this level&apos;s bank so far.</p>
        </div>
        <div className="card">
          <button className="text-sm font-medium text-accent" onClick={() => setShowCards((s) => !s)}>
            {showCards ? "Hide" : "Review"} AI Engineering flashcards
          </button>
          <p className="mt-1 text-xs text-muted">Questions you miss here become flashcards.</p>
        </div>
      </aside>
      {showCards && (
        <div className="lg:col-span-2">
          <Flashcards scope="ai-eng" />
        </div>
      )}
    </div>
  );
}
