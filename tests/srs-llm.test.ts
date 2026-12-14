import { describe, expect, it } from "vitest";
import { z } from "zod";
import { cardId, newCardState, ratingFromScore, review } from "@/lib/srs";
import { extractJson, generateJSON, setProvider } from "@/lib/llm";

describe("srs", () => {
  it("schedules 'easy' further out than 'again'", () => {
    const now = new Date("2026-12-13T12:00:00Z");
    const c = newCardState(now);
    const again = review(c, "again", now);
    const easy = review(c, "easy", now);
    expect(easy.due).toBeGreaterThan(again.due);
    // A second good review pushes the card further out.
    const g1 = review(c, "good", now);
    const g2 = review(g1.json, "good", new Date(g1.due));
    expect(g2.due).toBeGreaterThan(g1.due);
  });

  it("maps scores to ratings and makes stable ids", () => {
    expect(ratingFromScore(0.1)).toBe("again");
    expect(ratingFromScore(0.95)).toBe("easy");
    expect(cardId("s", "What is RPS?")).toBe(cardId("s", "  what is rps?"));
  });
});

describe("llm json handling", () => {
  it("extracts JSON from fenced replies", () => {
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJson('Sure! {"a":2} hope that helps')).toEqual({ a: 2 });
  });

  it("validates with zod and retries once on malformed output", async () => {
    const replies = ["not json", '{"score":0.7}'];
    setProvider({ name: "fake", generate: async () => replies.shift()! });
    const out = await generateJSON({ system: "s", prompt: "p", schema: z.object({ score: z.number() }) });
    expect(out.score).toBe(0.7);
    setProvider(null);
  });
});
