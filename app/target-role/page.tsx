"use client";

import { useEffect, useRef, useState } from "react";
import { ApiError, ErrorNote, Spinner, api } from "@/components/ui";
import type { RoleAnalysis } from "@/lib/role";

interface StoredRole {
  jd: string;
  resumeText: string | null;
  analysis: RoleAnalysis | null;
}

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

const KIND_LABEL = {
  missing_skill: "Missing skill",
  thin_evidence: "Thin evidence",
  change: "What to change",
} as const;

export default function TargetRolePage() {
  const [jd, setJd] = useState("");
  const [resumeUrl, setResumeUrl] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [resumeText, setResumeText] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<RoleAnalysis | null>(null);
  const [analysisVersion, setAnalysisVersion] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [chatBusy, setChatBusy] = useState(false);
  const [chatError, setChatError] = useState<unknown>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const chatEnd = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api<{ role: StoredRole | null }>("/api/target-role")
      .then((r) => {
        setJd(r.role?.jd ?? "");
        setResumeText(r.role?.resumeText ?? null);
        setAnalysis(r.role?.analysis ?? null);
      })
      .catch(setError)
      .finally(() => setLoading(false));
  }, []);

  const chatKey = resumeText && analysis && typeof analysis.matchScore === "number" ? String(analysisVersion) : "";

  useEffect(() => {
    if (!chatKey) return;
    let cancelled = false;
    setMessages([]);
    setChatError(null);
    setChatBusy(true);
    api<{ reply: string }>("/api/target-role/chat", { messages: [] })
      .then((r) => {
        if (!cancelled) setMessages([{ role: "assistant", content: r.reply }]);
      })
      .catch((e) => {
        if (!cancelled) setChatError(e);
      })
      .finally(() => {
        if (!cancelled) setChatBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [chatKey]);

  useEffect(() => {
    chatEnd.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, chatBusy]);

  async function analyze() {
    setBusy(true);
    setError(null);
    try {
      const body = new FormData();
      body.set("jd", jd);
      if (file) body.set("resume", file);
      else if (resumeUrl.trim()) body.set("resumeUrl", resumeUrl.trim());
      const res = await fetch("/api/target-role", { method: "POST", body });
      const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string; role?: StoredRole };
      if (res.status === 401) window.location.href = "/login";
      if (!res.ok || !data.role) {
        throw new ApiError(data.error ?? `Request failed (${res.status})`, data.code ?? "error", res.status);
      }
      setJd(data.role.jd);
      setResumeText(data.role.resumeText);
      setAnalysis(data.role.analysis);
      setAnalysisVersion((version) => version + 1);
      setResumeUrl("");
      setFile(null);
      if (fileRef.current) fileRef.current.value = "";
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  async function clear() {
    await api("/api/target-role", undefined, "DELETE");
    setJd("");
    setResumeUrl("");
    setFile(null);
    setResumeText(null);
    setAnalysis(null);
    setMessages([]);
    setDraft("");
    setChatError(null);
    if (fileRef.current) fileRef.current.value = "";
  }

  async function sendChat() {
    const content = draft.trim();
    if (!content || chatBusy) return;
    const next = [...messages, { role: "user" as const, content }];
    setMessages(next);
    setDraft("");
    setChatBusy(true);
    setChatError(null);
    try {
      const r = await api<{ reply: string }>("/api/target-role/chat", { messages: next });
      setMessages([...next, { role: "assistant", content: r.reply }]);
    } catch (e) {
      setChatError(e);
    } finally {
      setChatBusy(false);
    }
  }

  if (loading) return <Spinner label="Loading…" />;

  const canAnalyse = jd.trim().length >= 50 && Boolean(file || resumeUrl.trim() || resumeText);

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Target role</h1>
        <p className="mt-1 text-sm text-muted">
          Paste a job posting and add your resume. The match uses both, then a chat asks about the gaps. Lessons, quizzes,
          Marlowe, and today&apos;s plan lean toward what this role cares about.
        </p>
      </div>
      <div className="card space-y-3">
        <label className="block">
          <span className="label-caps">Job description</span>
          <textarea
            className="input mt-2 min-h-[200px]"
            value={jd}
            onChange={(e) => setJd(e.target.value)}
            placeholder="Paste the full job description here…"
          />
        </label>
        <label className="block">
          <span className="label-caps">Resume PDF</span>
          <input
            ref={fileRef}
            className="mt-2 block w-full text-sm"
            type="file"
            accept="application/pdf,.pdf"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
        </label>
        <label className="block">
          <span className="label-caps">Or a public link</span>
          <input
            className="input mt-2"
            value={resumeUrl}
            onChange={(e) => setResumeUrl(e.target.value)}
            placeholder="https://drive.google.com/file/d/… or a public PDF link"
          />
        </label>
        <p className="text-xs text-muted">
          A Google Drive file must be shared with anyone who has the link. Private Drive files are not supported.
        </p>
        {resumeText && (
          <details className="text-sm">
            <summary className="cursor-pointer text-muted">Resume text used for the match ({resumeText.length.toLocaleString()} characters)</summary>
            <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap rounded-xl bg-[#f7f6f2] p-3 text-xs">{resumeText}</pre>
          </details>
        )}
        <div className="flex gap-2">
          <button className="btn-primary" onClick={analyze} disabled={busy || !canAnalyse}>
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
          {typeof analysis.matchScore === "number" && (
            <div className="flex items-start gap-4">
              <div className={`text-4xl font-semibold tabular-nums ${scoreTone(analysis.matchScore)}`}>{analysis.matchScore}</div>
              <p className="pt-2 text-sm">{analysis.matchReason}</p>
            </div>
          )}
          {analysis.covered && analysis.covered.length > 0 && (
            <div>
              <div className="label-caps mb-2">Already on the resume</div>
              <ul className="space-y-2 text-sm">
                {analysis.covered.map((item, index) => (
                  <li key={index} className="rounded-xl bg-[#f7f6f2] p-3">
                    <div>{item.requirement}</div>
                    <div className="mt-1 text-muted">Resume: “{item.resumeLine}”</div>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {analysis.weakSpots && analysis.weakSpots.length > 0 && (
            <div>
              <div className="label-caps mb-2">Weak spots</div>
              <ul className="space-y-2 text-sm">
                {analysis.weakSpots.map((spot, index) => (
                  <li key={index} className="rounded-xl bg-[#f7f6f2] p-3">
                    <div className="text-xs font-semibold uppercase tracking-wider text-muted">{KIND_LABEL[spot.kind] ?? spot.kind}</div>
                    <div className="mt-1">{spot.summary}</div>
                    <div className="mt-1 text-muted">{spot.change}</div>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {analysis.rewrittenBullets && analysis.rewrittenBullets.length > 0 && (
            <div>
              <div className="label-caps mb-2">Bullets rewritten for this posting</div>
              <ul className="list-disc space-y-1 pl-5 text-sm">
                {analysis.rewrittenBullets.map((bullet, index) => (
                  <li key={index}>{bullet}</li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-muted">These use facts from the resume. Read them before you paste them onto the document.</p>
            </div>
          )}
          <List title="Likely interview questions" items={analysis.likelyQuestions ?? analysis.likelyQuestionThemes} />
          <div>
            <div className="label-caps mb-2">Key skills</div>
            <div className="flex flex-wrap gap-2">
              {analysis.keySkills.map((skill) => (
                <span key={skill} className="chip bg-accent-soft text-accent">
                  {skill}
                </span>
              ))}
            </div>
          </div>
          <List title="What they'll probe" items={analysis.emphasis} />
          <div>
            <div className="label-caps mb-2">How to pitch each project for this role</div>
            <ul className="space-y-2 text-sm">
              {analysis.projectAngles.map((item) => (
                <li key={item.project} className="rounded-xl bg-[#f7f6f2] p-3">
                  <b>{item.project}:</b> {item.angle}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {chatKey && (
        <div className="card space-y-3">
          <div>
            <div className="text-lg font-semibold">Ask about the gaps</div>
            <p className="mt-1 text-sm text-muted">
              This chat sees the posting, the resume, and the match. It will not add employers, metrics, or tools that are not on the resume.
            </p>
          </div>
          <div className="max-h-96 space-y-3 overflow-auto" aria-live="polite">
            {messages.map((message, index) => (
              <div key={index} className={`flex ${message.role === "user" ? "justify-end" : "justify-start"}`}>
                <div
                  className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-4 py-3 text-sm ${
                    message.role === "user" ? "bg-accent text-white" : "border border-line bg-[#f7f6f2]"
                  }`}
                >
                  {message.content}
                </div>
              </div>
            ))}
            {chatBusy && <Spinner label="Thinking…" />}
            <div ref={chatEnd} />
          </div>
          <form
            className="space-y-2"
            onSubmit={(event) => {
              event.preventDefault();
              void sendChat();
            }}
          >
            <label className="block">
              <span className="sr-only">Message</span>
              <textarea
                className="input min-h-[80px]"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void sendChat();
                  }
                }}
                placeholder="Answer the question, or ask how to talk about a gap…"
              />
            </label>
            <button className="btn-primary" type="submit" disabled={chatBusy || !draft.trim()}>
              Send
            </button>
          </form>
          <ErrorNote error={chatError} />
        </div>
      )}
    </div>
  );
}

function scoreTone(score: number) {
  if (score >= 75) return "text-good";
  if (score >= 50) return "text-warn";
  return "text-bad";
}

function List({ title, items }: { title: string; items?: string[] }) {
  if (!items?.length) return null;
  return (
    <div>
      <div className="label-caps mb-2">{title}</div>
      <ul className="list-disc space-y-1 pl-5 text-sm">
        {items.map((item, index) => (
          <li key={index}>{item}</li>
        ))}
      </ul>
    </div>
  );
}
