// Marlowe's interview state machine. Pure: the API route supplies the AI
// evaluation of each answer, this module decides what happens next.

import type { InterviewMode, TranscriptTurn } from "./types";

export const QUESTION_COUNT: Record<InterviewMode, number> = { mini: 4, cumulative: 8, fde: 6 };
export const MAX_FOLLOW_UPS = 2;

/** FDE customer scenario phases: one "main question" per phase. */
export const FDE_PHASES = [
  "fde:discovery",
  "fde:requirements",
  "fde:solution-design",
  "fde:data-and-risks",
  "fde:pushback",
  "fde:rollout-and-success",
];

export interface CurrentQuestion {
  question: string;
  topicKey: string;
}

export interface QuestionResult {
  topicKey: string;
  question: string;
  score: number;
  missing: string[];
  followUps: number;
}

export interface InterviewState {
  mode: InterviewMode;
  topics: string[]; // planned topic key per main question
  qIndex: number;
  followUps: number;
  current: CurrentQuestion | null;
  transcript: TranscriptTurn[];
  results: QuestionResult[];
  done: boolean;
  scenario?: string; // FDE: the client brief
}

export interface TurnEvaluation {
  decision: "follow_up" | "next";
  followUp?: string;
  feedback: string;
  score: number;
  missing: string[];
  nextQuestion?: string;
}

export function startState(
  mode: InterviewMode,
  topics: string[],
  intro: string,
  firstQuestion: string,
  scenario?: string,
): InterviewState {
  return {
    mode,
    topics,
    qIndex: 0,
    followUps: 0,
    current: { question: firstQuestion, topicKey: topics[0] },
    transcript: [
      { role: "interviewer", text: intro, kind: "intro" },
      { role: "interviewer", text: firstQuestion, kind: "question" },
    ],
    results: [],
    done: false,
    scenario,
  };
}

/**
 * Apply the candidate's answer and the AI's evaluation.
 * Returns the new state and the lines Marlowe should say, in order.
 */
export function applyTurn(
  state: InterviewState,
  answer: string,
  ev: TurnEvaluation,
  fallbackQuestion: (topicKey: string) => string,
): { state: InterviewState; say: TranscriptTurn[] } {
  if (state.done || !state.current) return { state, say: [] };
  const s: InterviewState = structuredClone(state);
  s.transcript.push({ role: "candidate", text: answer, kind: "answer" });
  const say: TranscriptTurn[] = [];

  const wantsFollowUp = ev.decision === "follow_up" && !!ev.followUp?.trim() && s.followUps < MAX_FOLLOW_UPS;
  if (wantsFollowUp) {
    s.followUps += 1;
    say.push({ role: "interviewer", text: ev.followUp!.trim(), kind: "follow_up" });
  } else {
    s.results.push({
      topicKey: s.current!.topicKey,
      question: s.current!.question,
      score: Math.min(1, Math.max(0, ev.score)),
      missing: ev.missing ?? [],
      followUps: s.followUps,
    });
    if (ev.feedback?.trim()) say.push({ role: "interviewer", text: ev.feedback.trim(), kind: "feedback" });
    s.qIndex += 1;
    s.followUps = 0;
    if (s.qIndex >= s.topics.length) {
      s.done = true;
      s.current = null;
      say.push({
        role: "interviewer",
        text: "That's all my questions. Thanks, that was a good conversation. Your scorecard is ready.",
        kind: "closing",
      });
    } else {
      const topicKey = s.topics[s.qIndex];
      const question = ev.nextQuestion?.trim() || fallbackQuestion(topicKey);
      s.current = { question, topicKey };
      say.push({ role: "interviewer", text: question, kind: "question" });
    }
  }
  s.transcript.push(...say);
  return { state: s, say };
}

export function averageScore(results: QuestionResult[]): number {
  if (!results.length) return 0;
  return results.reduce((a, r) => a + r.score, 0) / results.length;
}
