// Integration test: real route handlers + a temporary SQLite DB + a scripted fake AI.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setProvider } from "@/lib/llm";
import type { LLMRequest } from "@/lib/llm/types";

const dir = mkdtempSync(path.join(tmpdir(), "coach-test-"));
process.env.DATABASE_URL = `file:${path.join(dir, "test.db").replace(/\\/g, "/")}`;

let followUpsGiven = 0;

// Answers based on which JSON schema the route asked for.
function fake(req: LLMRequest): string {
  const props = Object.keys((req.jsonSchema as { properties?: object })?.properties ?? {});
  if (props.includes("firstQuestion")) {
    return JSON.stringify({ intro: "Hi, I'm Marlowe.", firstQuestion: "Walk me through it.", scenario: "" });
  }
  if (props.includes("decision")) {
    // First answer gets a follow-up; everything else moves on.
    if (followUpsGiven === 0) {
      followUpsGiven++;
      return JSON.stringify({ decision: "follow_up", followUp: "Why that metric?", feedback: "", score: 0.5, missing: [], nextQuestion: "" });
    }
    return JSON.stringify({ decision: "next", followUp: "", feedback: "Solid answer.", score: 0.4, missing: ["mention the benchmark"], nextQuestion: "Next one?" });
  }
  if (props.includes("hireSignal")) {
    return JSON.stringify({
      overall: 0.5,
      hireSignal: "lean yes",
      dimensions: { accuracy: 0.5, depth: 0.5, clarity: 0.5, structure: 0.5, impact: 0.5 },
      summary: "ok",
      bestMoment: "a",
      biggestGap: "b",
      nextSteps: ["x", "y", "z"],
    });
  }
  if (props.includes("verdict")) {
    return JSON.stringify({ score: 0.3, verdict: "weak", strengths: [], missing: ["key point"], feedback: "f", improvedAnswer: "better answer" });
  }
  if (props.includes("questions")) {
    return JSON.stringify({
      questions: Array.from({ length: 8 }, (_, i) => ({
        q: `Generated question ${i} ${Date.now()}`,
        topic: "metrics",
        difficulty: 2,
        modelAnswer: "answer",
        projectTieIn: "",
      })),
    });
  }
  return "plain text";
}

const post = (body: unknown) =>
  new Request("http://test/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

beforeAll(() => setProvider({ name: "fake", generate: async (r) => fake(r) }));
afterAll(() => setProvider(null));

describe("interview API", () => {
  it("runs a full mini mock: follow-up, feedback, scorecard, mastery + flashcards", async () => {
    const { POST } = await import("@/app/api/interview/route");
    const start = await (await POST(post({ action: "start", project: "pl-predictor", mode: "mini" }))).json();
    expect(start.id).toBeTruthy();
    expect(start.total).toBe(4);
    expect(start.say.map((t: { kind: string }) => t.kind)).toEqual(["intro", "question"]);

    const t1 = await (await POST(post({ action: "turn", id: start.id, answer: "It predicts matches." }))).json();
    expect(t1.say[0].kind).toBe("follow_up");

    let last = t1;
    for (let i = 0; i < 4; i++) {
      last = await (await POST(post({ action: "turn", id: start.id, answer: `answer ${i}` }))).json();
    }
    expect(last.done).toBe(true);
    expect(last.scorecard.hireSignal).toBe("lean yes");

    const { masteryFor, cardCounts } = await import("@/lib/store");
    const m = await masteryFor("pl-predictor");
    expect(m.size).toBeGreaterThan(0);
    const cards = await cardCounts("pl-predictor");
    expect(cards.total).toBeGreaterThan(0); // weak answers became cards

    const again = await POST(post({ action: "turn", id: start.id, answer: "more" }));
    expect(again.status).toBe(409);
  });
});

describe("grade API", () => {
  it("grades, updates mastery and creates a card for a weak answer", async () => {
    const { POST } = await import("@/app/api/grade/route");
    const r = await (
      await POST(post({ scope: "siftline", topicKey: "siftline:test", question: "What is X?", answer: "dunno", difficulty: 2, source: "lesson" }))
    ).json();
    expect(r.grade.score).toBe(0.3);
    expect(r.cardCreated).toBe(true);
    expect(r.mastery).toBeLessThanOrEqual(0.3);
  });
});

describe("AI engineering API", () => {
  it("serves a seed set and refreshes with new generated questions", async () => {
    const { GET, POST } = await import("@/app/api/ai-eng/route");
    const first = await (await GET()).json();
    const l1 = first.levels.find((l: { id: string }) => l.id === "L1");
    expect(l1.set.length).toBe(8);
    const refreshed = await (await POST(post({ level: "L1" }))).json();
    expect(refreshed.level.set.length).toBe(8);
    expect(refreshed.level.set.every((q: { source: string }) => q.source === "generated")).toBe(true);
    const oldIds = new Set(l1.set.map((q: { id: string }) => q.id));
    expect(refreshed.level.set.some((q: { id: string }) => oldIds.has(q.id))).toBe(false);
  });
});
