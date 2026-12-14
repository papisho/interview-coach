"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ErrorNote, Spinner, api } from "./ui";

interface Plan {
  headline: string;
  focusAreas: { title: string; why: string; action: string; href: string }[];
  todayPlan: { task: string; minutes: number; href: string }[];
  encouragement: string;
}

export function CoachPanel() {
  const [plan, setPlan] = useState<Plan | null>(null);
  const [source, setSource] = useState("");
  const [note, setNote] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  const load = useCallback(async (regenerate = false) => {
    setLoading(true);
    setError(null);
    try {
      const r = await api<{ plan: Plan; source: string; note?: string }>("/api/coach", { regenerate });
      setPlan(r.plan);
      setSource(r.source);
      setNote(r.note ?? "");
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let live = true;
    api<{ plan: Plan; source: string; note?: string }>("/api/coach", {})
      .then((r) => {
        if (!live) return;
        setPlan(r.plan);
        setSource(r.source);
        setNote(r.note ?? "");
      })
      .catch((e) => live && setError(e))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, []);

  const total = plan?.todayPlan.reduce((a, t) => a + t.minutes, 0) ?? 0;

  return (
    <section className="card space-y-4 border-accent/40">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="grid h-8 w-8 place-items-center rounded-full bg-accent text-sm text-white">AI</span>
          <div>
            <div className="font-semibold">Focus today</div>
            <div className="text-xs text-muted">{source === "rules" ? "Rule-based plan (AI unavailable)" : "Written by your AI coach from your progress"}</div>
          </div>
        </div>
        <button className="text-xs text-muted underline hover:text-ink" onClick={() => load(true)} disabled={loading}>
          Rethink plan
        </button>
      </div>
      {loading && <Spinner label="Reviewing your progress…" />}
      <ErrorNote error={error} />
      {note && <p className="text-xs text-muted">{note}</p>}
      {plan && !loading && (
        <>
          <p className="text-[15px] font-medium">{plan.headline}</p>
          <div>
            <div className="label-caps mb-2">Today&apos;s plan · ~{total} min</div>
            <ol className="space-y-2">
              {plan.todayPlan.map((t, i) => (
                <li key={i}>
                  <Link href={t.href} className="flex items-center gap-3 rounded-xl border border-line px-3 py-2 text-sm hover:border-accent">
                    <span className="grid h-6 w-6 place-items-center rounded-full bg-accent-soft text-xs font-semibold text-accent">{i + 1}</span>
                    <span className="flex-1">{t.task}</span>
                    <span className="text-xs text-muted">{t.minutes} min</span>
                  </Link>
                </li>
              ))}
            </ol>
          </div>
          {plan.focusAreas.length > 0 && (
            <div>
              <div className="label-caps mb-2">What to focus on</div>
              <ul className="grid gap-2 sm:grid-cols-2">
                {plan.focusAreas.map((f, i) => (
                  <li key={i}>
                    <Link href={f.href} className="block h-full rounded-xl bg-[#f7f6f2] p-3 text-sm hover:bg-[#f1efe9]">
                      <div className="font-medium">{f.title}</div>
                      <div className="mt-1 text-muted">{f.why}</div>
                      <div className="mt-1 text-accent">{f.action} →</div>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="text-sm italic text-muted">{plan.encouragement}</p>
        </>
      )}
    </section>
  );
}
