"use client";

import { useEffect, useState } from "react";
import { ScorePill, api } from "./ui";
import { ScorecardView, type Scorecard } from "./interview-room";
import type { TranscriptTurn } from "@/lib/types";

interface Past {
  id: string;
  mode: string;
  createdAt: number;
  average: number;
  scorecard: Scorecard | null;
  transcript: TranscriptTurn[];
}

export function InterviewHistory({ project }: { project: string }) {
  const [items, setItems] = useState<Past[]>([]);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    api<{ interviews: Past[] }>(`/api/interview?project=${project}`)
      .then((r) => setItems(r.interviews))
      .catch(() => {});
  }, [project]);

  if (!items.length) return null;
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold">Past interviews</h2>
      {items.map((it) => (
        <div key={it.id} className="card">
          <button className="flex w-full items-center gap-3 text-left" onClick={() => setOpen(open === it.id ? null : it.id)}>
            <ScorePill score={it.scorecard?.overall ?? it.average} />
            <span className="font-medium capitalize">{it.mode === "fde" ? "FDE scenario" : `${it.mode} mock`}</span>
            <span className="text-sm text-muted">{new Date(it.createdAt).toLocaleString()}</span>
            <span className="ml-auto text-sm text-accent">{open === it.id ? "Hide" : "View"}</span>
          </button>
          {open === it.id && (
            <div className="mt-4 space-y-4">
              <ScorecardView scorecard={it.scorecard} results={[]} project={project} />
              <details>
                <summary className="cursor-pointer text-sm font-medium">Transcript</summary>
                <div className="mt-2 space-y-2 text-sm">
                  {it.transcript.map((t, i) => (
                    <p key={i}>
                      <b>{t.role === "interviewer" ? "Marlowe" : "You"}:</b> {t.text}
                    </p>
                  ))}
                </div>
              </details>
            </div>
          )}
        </div>
      ))}
    </section>
  );
}
