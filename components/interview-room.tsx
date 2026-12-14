"use client";

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import Link from "next/link";
import { ErrorNote, ScorePill, Spinner, api } from "./ui";
import { speak, stopSpeaking, useSpeechToText } from "./voice";
import type { TranscriptTurn } from "@/lib/types";

export interface Scorecard {
  overall: number;
  hireSignal: string;
  dimensions: Record<string, number>;
  summary: string;
  bestMoment: string;
  biggestGap: string;
  nextSteps: string[];
}

interface Result {
  topicKey: string;
  question: string;
  score: number;
  missing: string[];
  followUps: number;
}

const MODE_LABEL = { mini: "Mini mock", cumulative: "Cumulative mock", fde: "FDE customer scenario" } as const;

function joinSpeech(finalText: string, interim: string) {
  return [finalText.trim(), interim.trim()].filter(Boolean).join(" ");
}

export function InterviewRoom({
  project,
  mode,
  units,
}: {
  project: string;
  mode: "mini" | "cumulative" | "fde";
  units?: string[];
}) {
  const [id, setId] = useState<string | null>(null);
  const [turns, setTurns] = useState<TranscriptTurn[]>([]);
  const [scenario, setScenario] = useState<string | null>(null);
  const [progress, setProgress] = useState({ q: 1, total: 0 });
  const [phase, setPhase] = useState<"idle" | "starting" | "speaking" | "your-turn" | "thinking" | "done">("idle");
  const [voiceOn, setVoiceOn] = useState(true);
  const [answer, setAnswer] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [scorecard, setScorecard] = useState<Scorecard | null>(null);
  const [results, setResults] = useState<Result[]>([]);
  const stt = useSpeechToText();
  const bottom = useRef<HTMLDivElement>(null);
  const answerRef = useRef("");
  const editingRef = useRef(false);
  const micIntentRef = useRef(false);
  const voiceRef = useRef(voiceOn);

  function writeAnswer(value: string) {
    answerRef.current = value;
    setAnswer(value);
  }

  // Voice, including words still being recognized, lands in the same box the user can edit.
  useEffect(() => {
    if (!stt.listening || editingRef.current) return;
    const spoken = joinSpeech(stt.text, stt.interim);
    if (spoken === answerRef.current) return;
    answerRef.current = spoken;
    setAnswer(spoken);
  }, [stt.listening, stt.text, stt.interim]);
  useEffect(() => {
    voiceRef.current = voiceOn;
  }, [voiceOn]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [turns, phase]);
  useEffect(() => () => stopSpeaking(), []);

  async function sayAll(lines: TranscriptTurn[]) {
    for (const line of lines) {
      setTurns((t) => [...t, line]);
      if (voiceRef.current) {
        setPhase("speaking");
        await speak(line.text);
      }
    }
  }

  async function start() {
    setPhase("starting");
    setError(null);
    try {
      const r = await api<{ id: string; say: TranscriptTurn[]; total: number; scenario: string | null }>("/api/interview", {
        action: "start",
        project,
        mode,
        units,
      });
      setId(r.id);
      setScenario(r.scenario);
      setProgress({ q: 1, total: r.total });
      await sayAll(r.say);
      setPhase("your-turn");
    } catch (e) {
      setError(e);
      setPhase("idle");
    }
  }

  function stopMicToEdit() {
    // The mic button keeps focus from counting as an edit, so the session can restart.
    if (micIntentRef.current) {
      micIntentRef.current = false;
      return;
    }
    if (!stt.listening) return;
    editingRef.current = true;
    const committed = joinSpeech(stt.text, stt.interim) || answerRef.current;
    writeAnswer(committed);
    stt.setText(committed);
    stt.stop();
  }

  function armMic(event: ReactPointerEvent<HTMLButtonElement>) {
    event.preventDefault();
    micIntentRef.current = true;
  }

  function releaseMicIntent() {
    window.setTimeout(() => {
      micIntentRef.current = false;
    }, 300);
  }

  function resumeSpeech(text: string) {
    stopSpeaking();
    editingRef.current = false;
    micIntentRef.current = true;
    writeAnswer(text);
    stt.setText(text);
    stt.start();
    releaseMicIntent();
  }

  function continueAnswering() {
    resumeSpeech(answerRef.current);
  }

  function clearAnswer() {
    // The cleared box is the text speech appends to. Leftover recognition must not restore the old words.
    resumeSpeech("");
  }

  function answerToSend() {
    if (stt.listening && !editingRef.current) return joinSpeech(stt.text, stt.interim).trim();
    return answerRef.current.trim();
  }

  async function submit(answerText: string) {
    const spoken = answerText.trim();
    if (!id || !spoken) return;
    stt.stop();
    stopSpeaking();
    setTurns((t) => [...t, { role: "candidate", text: spoken, kind: "answer" }]);
    writeAnswer("");
    stt.reset();
    setPhase("thinking");
    setError(null);
    try {
      const r = await api<{
        say: TranscriptTurn[];
        done: boolean;
        qIndex: number;
        total: number;
        scorecard: Scorecard | null;
        results?: Result[];
      }>("/api/interview", { action: "turn", id, answer: spoken });
      setProgress({ q: Math.min(r.qIndex + 1, r.total), total: r.total });
      await sayAll(r.say);
      if (r.done) {
        setScorecard(r.scorecard);
        setResults(r.results ?? []);
        setPhase("done");
      } else setPhase("your-turn");
    } catch (e) {
      // Keep the answer so it can be retried.
      setTurns((t) => t.slice(0, -1));
      writeAnswer(spoken);
      stt.setText(spoken);
      setError(e);
      setPhase("your-turn");
    }
  }

  async function endEarly() {
    if (!id || !confirm("End the interview now and get a scorecard for the questions answered so far?")) return;
    stt.stop();
    stopSpeaking();
    setPhase("thinking");
    try {
      const r = await api<{ scorecard: Scorecard | null; results: Result[] }>("/api/interview", { action: "end", id });
      setScorecard(r.scorecard);
      setResults(r.results);
      setPhase("done");
    } catch (e) {
      setError(e);
      setPhase("your-turn");
    }
  }

  if (phase === "idle") {
    return (
      <div className="card mx-auto max-w-xl space-y-4 text-center">
        <div className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-accent text-2xl text-white">M</div>
        <div>
          <div className="text-lg font-semibold">{MODE_LABEL[mode]} with Marlowe</div>
          <p className="mt-1 text-sm text-muted">
            Marlowe asks out loud, you answer by voice (or by typing), and you can fix a word before it is sent. If your
            answer is vague Marlowe digs deeper, then gives you feedback before the next question. On a laptop, open this
            page in Microsoft Edge and allow the microphone.
          </p>
        </div>
        <label className="flex items-center justify-center gap-2 text-sm">
          <input type="checkbox" checked={voiceOn} onChange={(e) => setVoiceOn(e.target.checked)} />
          Marlowe speaks out loud
        </label>
        <button className="btn-primary" onClick={start}>
          Start interview
        </button>
        <ErrorNote error={error} />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <span className="chip bg-accent-soft text-accent">{MODE_LABEL[mode]}</span>
        {progress.total > 0 && phase !== "done" && (
          <span className="text-sm text-muted">
            Question {progress.q} of {progress.total}
          </span>
        )}
        <label className="ml-auto flex items-center gap-2 text-sm text-muted">
          <input
            type="checkbox"
            checked={voiceOn}
            onChange={(e) => {
              setVoiceOn(e.target.checked);
              if (!e.target.checked) stopSpeaking();
            }}
          />
          Voice
        </label>
        {phase !== "done" && id && (
          <button className="text-sm text-muted hover:text-bad" onClick={endEarly}>
            End interview
          </button>
        )}
      </div>

      {scenario && (
        <div className="card border-l-4 border-l-warn text-sm">
          <div className="label-caps mb-1">Client brief</div>
          {scenario}
        </div>
      )}

      <div className="space-y-3">
        {turns.map((t, i) => (
          <div key={i} className={`flex ${t.role === "candidate" ? "justify-end" : "justify-start"}`}>
            <div
              className={`max-w-[85%] rounded-2xl px-4 py-3 text-[15px] ${
                t.role === "candidate"
                  ? "bg-accent text-white"
                  : t.kind === "feedback"
                    ? "border border-[#cfe8db] bg-[#eef8f2]"
                    : "border border-line bg-white"
              }`}
            >
              {t.role === "interviewer" && (
                <div className="mb-1 text-xs font-semibold text-muted">
                  Marlowe{t.kind === "feedback" ? " · feedback" : t.kind === "follow_up" ? " · follow-up" : ""}
                </div>
              )}
              {t.text}
            </div>
          </div>
        ))}
        {(phase === "starting" || phase === "thinking") && <Spinner label="Marlowe is thinking…" />}
        {phase === "speaking" && (
          <button className="text-sm text-muted underline" onClick={stopSpeaking}>
            Skip speaking
          </button>
        )}
        <div ref={bottom} />
      </div>

      {phase === "your-turn" && (
        <div className="card sticky bottom-4 space-y-3 shadow-lg">
          <textarea
            className="input min-h-[96px] resize-y"
            rows={4}
            aria-label="Your answer"
            value={answer}
            onPointerDown={() => {
              if (micIntentRef.current) {
                micIntentRef.current = false;
                return;
              }
              stopMicToEdit();
            }}
            onFocus={stopMicToEdit}
            onChange={(e) => {
              editingRef.current = true;
              if (stt.listening) stt.stop();
              writeAnswer(e.target.value);
              stt.setText(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submit(answerToSend());
            }}
            placeholder={
              stt.listening
                ? "Listening… click here to correct a word"
                : "Your answer. Speak, or type here. Ctrl+Enter to send."
            }
          />
          <div className="flex flex-wrap gap-2">
            {stt.supported && !stt.listening && (
              <button type="button" className="btn-primary" onPointerDown={armMic} onClick={continueAnswering}>
                🎙 {answer.trim() ? "Continue answering" : "Start answering"}
              </button>
            )}
            {stt.supported && stt.listening && (
              <button type="button" className="btn-danger" onClick={() => submit(answerToSend())}>
                ■ Done, send answer
              </button>
            )}
            {!stt.listening && (
              <button
                type="button"
                className={stt.supported ? "btn-ghost" : "btn-primary"}
                onClick={() => submit(answer)}
                disabled={!answer.trim()}
              >
                Done, send answer
              </button>
            )}
            {(answer || stt.listening) && (
              <button type="button" className="btn-ghost" onPointerDown={armMic} onClick={clearAnswer}>
                Clear
              </button>
            )}
          </div>
          {stt.supported ? (
            stt.error && <p className="text-xs text-bad">{stt.error}</p>
          ) : (
            <p className="text-xs text-muted">
              Voice input isn&apos;t available here. Open this page in Microsoft Edge and allow the microphone, or type your answer.
            </p>
          )}
          <ErrorNote error={error} />
        </div>
      )}

      {phase === "done" && <ScorecardView scorecard={scorecard} results={results} project={project} />}
    </div>
  );
}

export function ScorecardView({ scorecard, results, project }: { scorecard: Scorecard | null; results: Result[]; project: string }) {
  if (!scorecard) {
    return <div className="card text-sm text-muted">No questions were answered, so there&apos;s no scorecard.</div>;
  }
  return (
    <div className="card space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <div className="text-lg font-semibold">Scorecard</div>
        <ScorePill score={scorecard.overall} />
        <span className="chip bg-[#f1efe9] capitalize text-ink">Hire signal: {scorecard.hireSignal}</span>
      </div>
      <p className="text-[15px]">{scorecard.summary}</p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {Object.entries(scorecard.dimensions).map(([k, v]) => (
          <div key={k} className="rounded-xl bg-[#f7f6f2] p-3 text-center">
            <div className="text-xl font-semibold tabular-nums">{Math.round(v * 100)}</div>
            <div className="text-xs capitalize text-muted">{k}</div>
          </div>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl bg-[#eef8f2] p-3 text-sm">
          <div className="label-caps mb-1">Best moment</div>
          {scorecard.bestMoment}
        </div>
        <div className="rounded-xl bg-[#fdf1f0] p-3 text-sm">
          <div className="label-caps mb-1">Biggest gap</div>
          {scorecard.biggestGap}
        </div>
      </div>
      <div>
        <div className="label-caps mb-1">Practise next</div>
        <ul className="list-disc space-y-1 pl-5 text-sm">
          {scorecard.nextSteps.map((s, i) => (
            <li key={i}>{s}</li>
          ))}
        </ul>
      </div>
      {results.length > 0 && (
        <div>
          <div className="label-caps mb-2">Per question</div>
          <ul className="space-y-2 text-sm">
            {results.map((r, i) => (
              <li key={i} className="flex items-start gap-2">
                <ScorePill score={r.score} />
                <div>
                  <div>{r.question}</div>
                  {r.missing.length > 0 && <div className="text-xs text-muted">Missed: {r.missing.join("; ")}</div>}
                </div>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-muted">Weak answers were added to your flashcards and topic mastery was updated.</p>
        </div>
      )}
      <div className="flex gap-2">
        <Link href={`/p/${project}/quiz`} className="btn-primary">
          Review flashcards
        </Link>
        <Link href={`/p/${project}/mock`} className="btn-ghost">
          Back to mock interviews
        </Link>
      </div>
    </div>
  );
}
