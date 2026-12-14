"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { ApiError, ErrorNote, Markdown, Spinner, api } from "@/components/ui";

interface StudyDocument {
  id: string;
  name: string;
  kind: "upload" | "link";
  chars: number;
  preview: string;
  updatedAt: number;
}

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  kind?: "grounded" | "general";
}

const CHAT_KEY = "coach:study-chat";
const CHAT_EVENT = "coach:study-chat";
const EMPTY_MESSAGES: ChatMessage[] = [];

let chatSnapshot = EMPTY_MESSAGES;
let chatRaw = "";

function subscribeChat(onChange: () => void) {
  window.addEventListener(CHAT_EVENT, onChange);
  return () => window.removeEventListener(CHAT_EVENT, onChange);
}

function readChat(): ChatMessage[] {
  try {
    const raw = sessionStorage.getItem(CHAT_KEY) ?? "";
    if (raw === chatRaw) return chatSnapshot;
    chatRaw = raw;
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    chatSnapshot = Array.isArray(parsed) ? parsed.filter(isMessage).slice(-24) : EMPTY_MESSAGES;
    return chatSnapshot;
  } catch {
    return chatSnapshot;
  }
}

function writeChat(next: ChatMessage[]) {
  sessionStorage.setItem(CHAT_KEY, JSON.stringify(next));
  window.dispatchEvent(new Event(CHAT_EVENT));
}

function isMessage(value: unknown): value is ChatMessage {
  if (!value || typeof value !== "object") return false;
  const message = value as ChatMessage;
  return (
    (message.role === "user" || message.role === "assistant") &&
    typeof message.content === "string" &&
    message.content.length > 0 &&
    message.content.length <= 8000
  );
}

function storedOn(ms: number): string {
  return new Date(ms).toLocaleDateString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" });
}

export default function StudyPage() {
  const router = useRouter();
  const [documents, setDocuments] = useState<StudyDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [adding, setAdding] = useState(false);
  const [docError, setDocError] = useState<unknown>(null);
  const messages = useSyncExternalStore(subscribeChat, readChat, () => EMPTY_MESSAGES);
  const [draft, setDraft] = useState("");
  const [chatBusy, setChatBusy] = useState(false);
  const [chatError, setChatError] = useState<unknown>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const chatEnd = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    api<{ documents: StudyDocument[] }>("/api/study/documents")
      .then((result) => {
        if (!cancelled) setDocuments(result.documents);
      })
      .catch((err) => {
        if (!cancelled) setDocError(err);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    chatEnd.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, chatBusy]);

  async function addDocument() {
    if (adding) return;
    if (!file && !url.trim()) {
      setDocError(new ApiError("Add a PDF or a public link.", "error", 400));
      return;
    }
    setAdding(true);
    setDocError(null);
    try {
      const body = new FormData();
      if (name.trim()) body.set("name", name.trim());
      if (file) body.set("file", file);
      else body.set("url", url.trim());
      const res = await fetch("/api/study/documents", { method: "POST", body });
      const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string; document?: StudyDocument };
      if (res.status === 401) {
        router.push("/login");
        return;
      }
      const saved = data.document;
      if (!res.ok || !saved) {
        throw new ApiError(data.error ?? `Request failed (${res.status})`, data.code ?? "error", res.status);
      }
      setDocuments((current) => [saved, ...current.filter((item) => item.id !== saved.id)]);
      setName("");
      setUrl("");
      setFile(null);
      if (fileRef.current) fileRef.current.value = "";
    } catch (err) {
      setDocError(err);
    } finally {
      setAdding(false);
    }
  }

  async function removeDocument(id: string) {
    setDocError(null);
    const previous = documents;
    setDocuments((current) => current.filter((item) => item.id !== id));
    try {
      await api("/api/study/documents", { id }, "DELETE");
    } catch (err) {
      setDocuments(previous);
      setDocError(err);
    }
  }

  async function sendChat() {
    const content = draft.trim();
    if (!content || chatBusy) return;
    const next = [...messages, { role: "user" as const, content }];
    writeChat(next);
    setDraft("");
    setChatBusy(true);
    setChatError(null);
    try {
      const result = await api<{ reply: string; kind: "grounded" | "general" }>("/api/study/chat", {
        messages: next.slice(-12).map(({ role, content: text }) => ({ role, content: text })),
      });
      writeChat([...next, { role: "assistant", content: result.reply, kind: result.kind }]);
    } catch (err) {
      setChatError(err);
    } finally {
      setChatBusy(false);
    }
  }

  function clearChat() {
    writeChat([]);
    setChatError(null);
    setDraft("");
  }

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Study chat</h1>
        <p className="mt-1 text-sm text-muted">
          This chat answers your questions. Target Role is the one that asks you about a single job. Project facts come from the
          Siftline, Premier League Predictor, and BuildWise knowledge bases. A question about you, a project, your resume, or an
          uploaded document stays inside those sources. A general question searches the web and cites the pages it used.
        </p>
      </div>

      <div className="card space-y-3">
        <div>
          <div className="text-lg font-semibold">Documents</div>
          <p className="mt-1 text-sm text-muted">
            Your resume file is Kidus_AI_engineer_intern. Set that Drive file to anyone with the link and paste the link once. A PDF
            upload works the same way. Later files are kept, and the same link or the same file name replaces that copy. Private
            Drive files cannot be opened.
          </p>
        </div>
        {loading ? (
          <Spinner label="Loading documents…" />
        ) : documents.length === 0 ? (
          <p className="text-sm text-muted">No documents yet. The three project knowledge bases are already included.</p>
        ) : (
          <ul className="space-y-2">
            {documents.map((document) => (
              <li key={document.id} className="rounded-xl bg-[#f7f6f2] p-3 text-sm">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="font-medium">{document.name}</div>
                    <div className="text-xs text-muted">
                      {document.kind === "link" ? "Public link" : "PDF upload"} · {document.chars.toLocaleString()} characters ·{" "}
                      {storedOn(document.updatedAt)}
                    </div>
                  </div>
                  <button className="btn-ghost px-3 py-1" type="button" onClick={() => void removeDocument(document.id)}>
                    Remove
                  </button>
                </div>
                <p className="mt-2 text-muted">{document.preview}</p>
              </li>
            ))}
          </ul>
        )}
        <label className="block">
          <span className="label-caps">Name</span>
          <input
            className="input mt-2"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Kidus_AI_engineer_intern"
            maxLength={120}
          />
        </label>
        <label className="block">
          <span className="label-caps">PDF</span>
          <input
            ref={fileRef}
            className="mt-2 block w-full text-sm"
            type="file"
            accept="application/pdf,.pdf"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
          />
        </label>
        <label className="block">
          <span className="label-caps">Or a public link</span>
          <input
            className="input mt-2"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder="https://drive.google.com/file/d/…"
          />
        </label>
        <button className="btn-primary" type="button" onClick={() => void addDocument()} disabled={adding}>
          {adding ? "Adding…" : "Add document"}
        </button>
        <ErrorNote error={docError} />
      </div>

      <div className="card space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="text-lg font-semibold">Ask</div>
            <p className="mt-1 text-sm text-muted">
              This browser session keeps the chat. Each question is sent with the recent turns, the knowledge bases, and the stored
              documents.
            </p>
          </div>
          {messages.length > 0 && (
            <button className="btn-ghost shrink-0" type="button" onClick={clearChat}>
              Clear chat
            </button>
          )}
        </div>
        <div className="max-h-[32rem] space-y-3 overflow-auto" aria-live="polite">
          {messages.length === 0 && <p className="text-sm text-muted">Ask about a project, your resume, or a concept.</p>}
          {messages.map((message, index) => (
            <div key={index} className={`flex ${message.role === "user" ? "justify-end" : "justify-start"}`}>
              <div
                className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm ${
                  message.role === "user" ? "whitespace-pre-wrap bg-accent text-white" : "border border-line bg-[#f7f6f2]"
                }`}
              >
                {message.role === "assistant" ? <Markdown>{message.content}</Markdown> : message.content}
                {message.role === "assistant" && message.kind && (
                  <div className="mt-2 text-xs text-muted">
                    {message.kind === "grounded" ? "From your projects and documents" : "From the web, with your notes only when they apply"}
                  </div>
                )}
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
            <span className="sr-only">Question</span>
            <textarea
              className="input min-h-[80px]"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  void sendChat();
                }
              }}
              placeholder="Ask about Siftline, your resume, or a concept…"
            />
          </label>
          <button className="btn-primary" type="submit" disabled={chatBusy || !draft.trim()}>
            Send
          </button>
        </form>
        <ErrorNote error={chatError} />
      </div>
    </div>
  );
}
