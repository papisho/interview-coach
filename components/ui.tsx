"use client";

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { useEffect } from "react";
import { useSpeechToText } from "./voice";
import type { Grade } from "@/lib/types";

export class ApiError extends Error {
  constructor(
    message: string,
    public code: string,
    public status: number,
  ) {
    super(message);
  }
}

export async function api<T>(url: string, body?: unknown, method?: string): Promise<T> {
  const res = await fetch(url, {
    method: method ?? (body === undefined ? "GET" : "POST"),
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
  if (res.status === 401) {
    window.location.href = "/login";
  }
  if (!res.ok) throw new ApiError(data.error ?? `Request failed (${res.status})`, data.code ?? "error", res.status);
  return data as T;
}

export function Markdown({ children }: { children: string }) {
  return (
    <div className="prose-coach text-[15px]">
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{children}</ReactMarkdown>
    </div>
  );
}

export function ErrorNote({ error }: { error: unknown }) {
  if (!error) return null;
  const e = error as ApiError;
  const hint =
    e.code === "no_ai"
      ? e.message.includes("study chat")
        ? "Add ANTHROPIC_API_KEY to .env.local and restart. The study chat uses Claude Sonnet on that key."
        : "Set LLM_PROVIDER=anthropic and ANTHROPIC_API_KEY in .env.local (optional ANTHROPIC_MODEL_SMART and ANTHROPIC_MODEL_FAST), or add GEMINI_API_KEY, then restart. On a laptop, use Microsoft Edge for voice interviews."
      : e.code === "quota"
        ? "Wait a minute and try again. If it keeps happening, you may have hit the free daily limit (it resets at midnight Pacific)."
        : null;
  return (
    <div className="rounded-xl border border-[#f1c9c5] bg-[#fdf1f0] px-4 py-3 text-sm text-bad">
      {e.message}
      {hint && <div className="mt-1 text-muted">{hint}</div>}
    </div>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 text-sm text-muted">
      <span className="h-4 w-4 animate-spin rounded-full border-2 border-line border-t-accent" />
      {label}
    </div>
  );
}

export function MasteryBar({ score, attempts }: { score: number; attempts?: number }) {
  const pct = Math.round(score * 100);
  const color = attempts === 0 ? "#d6d3cb" : score < 0.4 ? "#c2413a" : score < 0.65 ? "#b7791f" : score < 0.85 ? "#3f51d6" : "#1f8a5b";
  return (
    <div className="flex items-center gap-2">
      <div className="h-2 flex-1 overflow-hidden rounded-full bg-[#ece9e2]">
        <div className="h-full rounded-full transition-all" style={{ width: `${attempts === 0 ? 0 : pct}%`, background: color }} />
      </div>
      <span className="w-9 text-right text-xs tabular-nums text-muted">{attempts === 0 ? "new" : `${pct}%`}</span>
    </div>
  );
}

export function ScorePill({ score }: { score: number }) {
  const pct = Math.round(score * 100);
  const cls =
    score < 0.4 ? "bg-[#fdf1f0] text-bad" : score < 0.65 ? "bg-[#fdf6e9] text-warn" : "bg-[#eaf6f0] text-good";
  return <span className={`chip ${cls}`}>{pct}%</span>;
}

export function GradeView({ grade, note }: { grade: Grade; note?: string }) {
  return (
    <div className="mt-3 space-y-3 rounded-xl border border-line bg-[#fbfaf7] p-4 text-sm">
      <div className="flex items-center gap-2">
        <ScorePill score={grade.score} />
        <span className="font-medium capitalize">{grade.verdict}</span>
        {note && <span className="text-xs text-muted">· {note}</span>}
      </div>
      <p>{grade.feedback}</p>
      {grade.strengths.length > 0 && (
        <div>
          <div className="label-caps mb-1">What worked</div>
          <ul className="list-disc space-y-0.5 pl-5">
            {grade.strengths.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ul>
        </div>
      )}
      {grade.missing.length > 0 && (
        <div>
          <div className="label-caps mb-1">Missing or off</div>
          <ul className="list-disc space-y-0.5 pl-5">
            {grade.missing.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ul>
        </div>
      )}
      {grade.improvedAnswer && (
        <details>
          <summary className="cursor-pointer font-medium text-accent">Interview-ready version</summary>
          <div className="mt-2">
            <Markdown>{grade.improvedAnswer}</Markdown>
          </div>
        </details>
      )}
    </div>
  );
}

/** Text box with an optional microphone button (browser speech-to-text). */
export function AnswerInput({
  value,
  onChange,
  placeholder,
  rows = 4,
  disabled,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  rows?: number;
  disabled?: boolean;
}) {
  const stt = useSpeechToText();
  useEffect(() => {
    if (stt.text) onChange(stt.text);
  }, [stt.text]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="space-y-2">
      <textarea
        className="input min-h-[96px] resize-y"
        rows={rows}
        value={stt.listening && stt.interim ? `${value} ${stt.interim}` : value}
        onChange={(e) => {
          onChange(e.target.value);
          stt.setText(e.target.value);
        }}
        placeholder={placeholder ?? "Type your answer, or press the mic and speak"}
        disabled={disabled}
      />
      {stt.supported && (
        <button
          type="button"
          onClick={() => (stt.listening ? stt.stop() : stt.start())}
          className={stt.listening ? "btn-danger" : "btn-ghost"}
          disabled={disabled}
        >
          {stt.listening ? "■ Stop recording" : "🎙 Answer by voice"}
        </button>
      )}
      {stt.error && <p className="text-xs text-bad">{stt.error}</p>}
    </div>
  );
}

export function EmptyContent({ what }: { what: string }) {
  return (
    <div className="card text-sm text-muted">
      The {what} content hasn&apos;t been written yet. It lives in <code>content/</code> and is generated from your repos.
    </div>
  );
}
