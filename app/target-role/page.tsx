"use client";

import { useEffect, useState } from "react";
import { ErrorNote, Spinner, api } from "@/components/ui";

interface Analysis {
  company: string;
  role: string;
  roleType: string;
  keySkills: string[];
  emphasis: string[];
  likelyQuestionThemes: string[];
  projectAngles: { project: string; angle: string }[];
}

export default function TargetRolePage() {
  const [jd, setJd] = useState("");
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    api<{ role: { jd: string; analysis: Analysis | null } | null }>("/api/target-role")
      .then((r) => {
        setJd(r.role?.jd ?? "");
        setAnalysis(r.role?.analysis ?? null);
      })
      .catch(setError)
      .finally(() => setLoading(false));
  }, []);

  async function analyze() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ role: { analysis: Analysis } }>("/api/target-role", { jd });
      setAnalysis(r.role.analysis);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  async function clear() {
    await api("/api/target-role", undefined, "DELETE");
    setJd("");
    setAnalysis(null);
  }

  if (loading) return <Spinner label="Loading…" />;

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Target role</h1>
        <p className="mt-1 text-sm text-muted">
          Paste a job posting. Lessons, quizzes, Marlowe&apos;s questions, the AI Engineering refresh and your daily plan will
          lean toward what this role cares about.
        </p>
      </div>
      <div className="card space-y-3">
        <textarea className="input min-h-[200px]" value={jd} onChange={(e) => setJd(e.target.value)} placeholder="Paste the full job description here…" />
        <div className="flex gap-2">
          <button className="btn-primary" onClick={analyze} disabled={busy || jd.trim().length < 50}>
            {busy ? "Analysing…" : analysis ? "Re-analyse" : "Analyse and tailor"}
          </button>
          {analysis && (
            <button className="btn-ghost" onClick={clear}>
              Clear target role
            </button>
          )}
        </div>
        <ErrorNote error={error} />
      </div>

      {analysis && (
        <div className="card space-y-4">
          <div>
            <div className="text-lg font-semibold">
              {analysis.role} · {analysis.company}
            </div>
            <div className="text-sm text-muted">{analysis.roleType}</div>
          </div>
          <div>
            <div className="label-caps mb-2">Key skills</div>
            <div className="flex flex-wrap gap-2">
              {analysis.keySkills.map((s) => (
                <span key={s} className="chip bg-accent-soft text-accent">
                  {s}
                </span>
              ))}
            </div>
          </div>
          <List title="What they'll probe" items={analysis.emphasis} />
          <List title="Question themes to prepare" items={analysis.likelyQuestionThemes} />
          <div>
            <div className="label-caps mb-2">How to pitch each project for this role</div>
            <ul className="space-y-2 text-sm">
              {analysis.projectAngles.map((p) => (
                <li key={p.project} className="rounded-xl bg-[#f7f6f2] p-3">
                  <b>{p.project}:</b> {p.angle}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}

function List({ title, items }: { title: string; items: string[] }) {
  return (
    <div>
      <div className="label-caps mb-2">{title}</div>
      <ul className="list-disc space-y-1 pl-5 text-sm">
        {items.map((i, k) => (
          <li key={k}>{i}</li>
        ))}
      </ul>
    </div>
  );
}
