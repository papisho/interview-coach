import { describe, expect, it } from "vitest";
import { MAX_FOLLOW_UPS, applyTurn, averageScore, startState } from "@/lib/interviewer";

const fb = (k: string) => `Fallback about ${k}`;

describe("interviewer state machine", () => {
  it("asks a follow-up, then gives feedback and moves on", () => {
    let s = startState("mini", ["a", "b"], "Hi", "Q1?");
    let r = applyTurn(s, "vague", { decision: "follow_up", followUp: "Can you be specific?", feedback: "", score: 0.4, missing: [] }, fb);
    expect(r.say.map((t) => t.kind)).toEqual(["follow_up"]);
    expect(r.state.qIndex).toBe(0);
    s = r.state;
    r = applyTurn(s, "specific", { decision: "next", feedback: "Good.", score: 0.8, missing: ["metric"], nextQuestion: "Q2?" }, fb);
    expect(r.say.map((t) => t.kind)).toEqual(["feedback", "question"]);
    expect(r.state.current?.question).toBe("Q2?");
    expect(r.state.results[0]).toMatchObject({ topicKey: "a", score: 0.8, followUps: 1 });
  });

  it("caps follow-ups", () => {
    let s = startState("mini", ["a", "b"], "Hi", "Q1?");
    for (let i = 0; i < MAX_FOLLOW_UPS; i++) {
      s = applyTurn(s, "x", { decision: "follow_up", followUp: "more?", feedback: "", score: 0.3, missing: [] }, fb).state;
    }
    const r = applyTurn(s, "x", { decision: "follow_up", followUp: "more?", feedback: "Ok.", score: 0.3, missing: [] }, fb);
    expect(r.state.qIndex).toBe(1);
    expect(r.state.current?.question).toBe("Fallback about b");
  });

  it("finishes after the last question", () => {
    const s = startState("mini", ["a"], "Hi", "Q1?");
    const r = applyTurn(s, "ans", { decision: "next", feedback: "Nice.", score: 1, missing: [] }, fb);
    expect(r.state.done).toBe(true);
    expect(r.say.at(-1)?.kind).toBe("closing");
    expect(averageScore(r.state.results)).toBe(1);
    expect(applyTurn(r.state, "more", { decision: "next", feedback: "", score: 0, missing: [] }, fb).say).toEqual([]);
  });
});
