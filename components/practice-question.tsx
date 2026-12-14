"use client";

import { useState } from "react";
import { AnswerInput, ErrorNote, GradeView, Markdown, api } from "./ui";
import type { Grade } from "@/lib/types";

export interface PracticeProps {
  scope: string;
  topicKey: string;
  question: string;
  difficulty: number;
  source: "lesson" | "quiz" | "ai-eng" | "pitch";
  rubric?: string[];
  reference?: string;
  framework?: string;
  style?: "technical" | "star";
  revealLabel?: string;
  onGraded?: (g: Grade) => void;
  compact?: boolean;
}

const DIFF = ["", "Easy", "Medium", "Hard"];

export function PracticeQuestion(p: PracticeProps) {
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [result, setResult] = useState<{ grade: Grade; mastery: number; cardCreated: boolean } | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [open, setOpen] = useState(!p.compact);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ grade: Grade; mastery: number; cardCreated: boolean }>("/api/grade", {
        scope: p.scope,
        topicKey: p.topicKey,
        question: p.question,
        answer,
        rubric: p.rubric,
        reference: p.reference,
        difficulty: p.difficulty,
        source: p.source,
        style: p.style ?? "technical",
      });
      setResult(r);
      p.onGraded?.(r.grade);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-xl border border-line bg-white p-4">
      <button className="flex w-full items-start justify-between gap-3 text-left" onClick={() => setOpen((o) => !o)}>
        <span className="font-medium">{p.question}</span>
        <span className="flex shrink-0 items-center gap-2">
          {result && <span className="chip bg-[#eaf6f0] text-good">{Math.round(result.grade.score * 100)}%</span>}
          <span className="chip bg-[#f1efe9] text-muted">{DIFF[p.difficulty] ?? ""}</span>
        </span>
      </button>
      {open && (
        <div className="mt-3 space-y-3">
          {p.framework && (
            <p className="text-sm text-muted">
              <span className="font-medium text-ink">Answer shape:</span> {p.framework}
            </p>
          )}
          <AnswerInput value={answer} onChange={setAnswer} disabled={busy} />
          <div className="flex flex-wrap gap-2">
            <button className="btn-primary" onClick={submit} disabled={busy || !answer.trim()}>
              {busy ? "Grading…" : result ? "Grade again" : "Grade my answer"}
            </button>
            {p.reference && (
              <button className="btn-ghost" onClick={() => setRevealed((r) => !r)}>
                {revealed ? "Hide" : (p.revealLabel ?? "Show strong answer")}
              </button>
            )}
          </div>
          {revealed && p.reference && (
            <div className="rounded-xl bg-[#f4f2ec] p-4">
              <Markdown>{p.reference}</Markdown>
            </div>
          )}
          <ErrorNote error={error} />
          {result && (
            <GradeView
              grade={result.grade}
              note={`topic mastery now ${Math.round(result.mastery * 100)}%${result.cardCreated ? " · added to flashcards" : ""}`}
            />
          )}
        </div>
      )}
    </div>
  );
}
