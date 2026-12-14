"use client";

import { useCallback, useEffect, useState } from "react";
import { ErrorNote, Markdown, Spinner, api } from "./ui";

const DEPTH_LABEL: Record<string, string> = {
  standard: "Standard depth",
  remedial: "Extra support: you've been finding this unit hard",
  condensed: "Refresher: you've nearly mastered this",
};

const MODES = [
  { id: "simpler", label: "Explain simpler" },
  { id: "analogy", label: "Give an analogy" },
  { id: "examples", label: "Show examples" },
  { id: "deeper", label: "Go deeper" },
] as const;

export function LessonBody({ project, unitId }: { project: string; unitId: string }) {
  const [body, setBody] = useState<{ markdown: string; depth: string } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [extra, setExtra] = useState<{ mode: string; markdown: string } | null>(null);
  const [extraLoading, setExtraLoading] = useState<string | null>(null);

  const load = useCallback(
    async (regenerate = false) => {
      setLoading(true);
      setError(null);
      try {
        setBody(await api("/api/lesson", { project, unitId, action: "body", regenerate }));
      } catch (e) {
        setError(e);
      } finally {
        setLoading(false);
      }
    },
    [project, unitId],
  );

  useEffect(() => {
    let live = true;
    api<{ markdown: string; depth: string }>("/api/lesson", { project, unitId, action: "body" })
      .then((r) => live && setBody(r))
      .catch((e) => live && setError(e))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [project, unitId]);

  async function explain(mode: string) {
    setExtraLoading(mode);
    setError(null);
    try {
      const r = await api<{ markdown: string }>("/api/lesson", { project, unitId, action: "explain", mode });
      setExtra({ mode, markdown: r.markdown });
    } catch (e) {
      setError(e);
    } finally {
      setExtraLoading(null);
    }
  }

  return (
    <div className="space-y-4">
      {loading && <Spinner label="Writing this lesson for you…" />}
      <ErrorNote error={error} />
      {body && !loading && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <span className="chip bg-accent-soft text-accent">{DEPTH_LABEL[body.depth] ?? body.depth}</span>
            <button className="text-xs text-muted underline hover:text-ink" onClick={() => load(true)}>
              Regenerate
            </button>
          </div>
          <Markdown>{body.markdown}</Markdown>
        </>
      )}
      <div className="flex flex-wrap gap-2 border-t border-line pt-4">
        {MODES.map((m) => (
          <button key={m.id} className="btn-ghost" onClick={() => explain(m.id)} disabled={!!extraLoading}>
            {extraLoading === m.id ? "Thinking…" : m.label}
          </button>
        ))}
      </div>
      {extra && (
        <div className="rounded-xl bg-[#f4f2ec] p-4">
          <div className="label-caps mb-2">{MODES.find((m) => m.id === extra.mode)?.label}</div>
          <Markdown>{extra.markdown}</Markdown>
        </div>
      )}
    </div>
  );
}
