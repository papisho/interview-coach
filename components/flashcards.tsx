"use client";

import { useCallback, useEffect, useState } from "react";
import { AnswerInput, ErrorNote, Markdown, Spinner, api } from "./ui";
import type { Grade } from "@/lib/types";

type Rating = "again" | "hard" | "good" | "easy";
interface CardView {
  id: string;
  front: string;
  back: string;
  source: string;
  intervals: Record<Rating, string>;
}

const BUTTONS: { r: Rating; label: string; cls: string }[] = [
  { r: "again", label: "Again", cls: "bg-[#fdf1f0] text-bad hover:bg-[#fbe3e1]" },
  { r: "hard", label: "Hard", cls: "bg-[#fdf6e9] text-warn hover:bg-[#fbecd2]" },
  { r: "good", label: "Good", cls: "bg-[#eaf6f0] text-good hover:bg-[#d9efe4]" },
  { r: "easy", label: "Easy", cls: "bg-accent-soft text-accent hover:bg-[#d9defb]" },
];

const SOURCE_LABEL: Record<string, string> = {
  seed: "Key fact",
  manual: "Your card",
  "missed:lesson": "Missed in a lesson",
  "missed:quiz": "Missed in a quiz",
  "missed:mock": "Missed in a mock interview",
  "missed:ai-eng": "Missed: AI Engineering",
};

export function Flashcards({ scope }: { scope: string }) {
  const [cards, setCards] = useState<CardView[] | null>(null);
  const [counts, setCounts] = useState({ due: 0, total: 0 });
  const [flipped, setFlipped] = useState(false);
  const [recall, setRecall] = useState("");
  const [check, setCheck] = useState<{ grade: Grade; suggested: Rating } | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [reviewed, setReviewed] = useState(0);
  const [adding, setAdding] = useState(false);
  const [newCard, setNewCard] = useState({ front: "", back: "" });

  const load = useCallback(async () => {
    const r = await api<{ cards: CardView[]; counts: { due: number; total: number } }>(
      `/api/cards?scope=${encodeURIComponent(scope)}`,
    );
    setCards(r.cards);
    setCounts(r.counts);
  }, [scope]);

  useEffect(() => {
    let live = true;
    api<{ cards: CardView[]; counts: { due: number; total: number } }>(`/api/cards?scope=${encodeURIComponent(scope)}`)
      .then((r) => {
        if (!live) return;
        setCards(r.cards);
        setCounts(r.counts);
      })
      .catch((e) => live && setError(e));
    return () => {
      live = false;
    };
  }, [scope]);

  const card = cards?.[0];

  function resetCardState() {
    setFlipped(false);
    setRecall("");
    setCheck(null);
  }

  async function rate(r: Rating) {
    if (!card) return;
    await api("/api/cards", { action: "review", id: card.id, rating: r });
    setReviewed((n) => n + 1);
    resetCardState();
    // "Again" cards come back within minutes: refetch so they re-enter the queue.
    if (r === "again") await load();
    else {
      setCards((cs) => cs?.slice(1) ?? []);
      setCounts((c) => ({ ...c, due: Math.max(0, c.due - 1) }));
    }
  }

  async function aiCheck() {
    if (!card) return;
    setChecking(true);
    setError(null);
    try {
      setCheck(await api("/api/cards", { action: "check", id: card.id, answer: recall }));
      setFlipped(true);
    } catch (e) {
      setError(e);
    } finally {
      setChecking(false);
    }
  }

  async function remove() {
    if (!card || !confirm("Delete this card permanently?")) return;
    await api("/api/cards", { action: "delete", id: card.id });
    resetCardState();
    await load();
  }

  async function add() {
    await api("/api/cards", { action: "add", scope, ...newCard });
    setNewCard({ front: "", back: "" });
    setAdding(false);
    await load();
  }

  if (!cards) return <Spinner label="Loading cards…" />;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 text-sm text-muted">
        <span>
          <b className="text-ink">{counts.due}</b> due · {counts.total} total · {reviewed} reviewed this session
        </span>
        <button className="ml-auto text-accent hover:underline" onClick={() => setAdding((a) => !a)}>
          + Add card
        </button>
      </div>

      {adding && (
        <div className="card space-y-2">
          <input className="input" placeholder="Front (question)" value={newCard.front} onChange={(e) => setNewCard({ ...newCard, front: e.target.value })} />
          <textarea className="input" rows={3} placeholder="Back (answer)" value={newCard.back} onChange={(e) => setNewCard({ ...newCard, back: e.target.value })} />
          <button className="btn-primary" onClick={add} disabled={!newCard.front || !newCard.back}>
            Save card
          </button>
        </div>
      )}

      {!card ? (
        <div className="card text-center">
          <div className="text-3xl">🎉</div>
          <p className="mt-2 font-medium">No cards due right now.</p>
          <p className="text-sm text-muted">Cards you miss in lessons, quizzes and mock interviews are added here automatically.</p>
        </div>
      ) : (
        <div className="card space-y-4">
          <div className="flex items-center justify-between">
            <span className="chip bg-[#f1efe9] text-muted">{SOURCE_LABEL[card.source] ?? card.source}</span>
            <button className="text-xs text-muted hover:text-bad" onClick={remove}>
              Delete
            </button>
          </div>
          <div className="text-lg font-medium">{card.front}</div>

          {!flipped && (
            <div className="space-y-2">
              <AnswerInput value={recall} onChange={setRecall} rows={2} placeholder="Optional: say or type what you remember, then let AI check it" />
              <div className="flex flex-wrap gap-2">
                <button className="btn-primary" onClick={() => setFlipped(true)}>
                  Show answer
                </button>
                <button className="btn-ghost" onClick={aiCheck} disabled={!recall.trim() || checking}>
                  {checking ? "Checking…" : "AI check my recall"}
                </button>
              </div>
            </div>
          )}

          {flipped && (
            <>
              <div className="rounded-xl bg-[#f4f2ec] p-4">
                <Markdown>{card.back}</Markdown>
              </div>
              {check && (
                <p className="text-sm">
                  <b>{Math.round(check.grade.score * 100)}%</b>: {check.grade.feedback}{" "}
                  <span className="text-muted">Suggested: {check.suggested}</span>
                </p>
              )}
              <div className="grid grid-cols-4 gap-2">
                {BUTTONS.map((b) => (
                  <button
                    key={b.r}
                    onClick={() => rate(b.r)}
                    className={`rounded-xl px-2 py-2 text-sm font-medium transition ${b.cls} ${check?.suggested === b.r ? "ring-2 ring-current" : ""}`}
                  >
                    {b.label}
                    <div className="text-xs font-normal opacity-70">{card.intervals[b.r]}</div>
                  </button>
                ))}
              </div>
            </>
          )}
          <ErrorNote error={error} />
        </div>
      )}
    </div>
  );
}
