import { describe, expect, it } from "vitest";
import {
  PRIOR,
  effectiveMastery,
  lessonDepth,
  pickTopics,
  streak,
  targetDifficulty,
  updateMastery,
} from "@/lib/adaptive";

describe("updateMastery", () => {
  it("starts from the prior and moves toward the score", () => {
    const up = updateMastery(null, 1, 2);
    expect(up.attempts).toBe(1);
    expect(up.score).toBeGreaterThan(PRIOR);
    const down = updateMastery(null, 0, 2);
    expect(down.score).toBeLessThan(PRIOR);
  });

  it("repeated strong answers converge high but a single easy one does not max out", () => {
    let m = updateMastery(null, 1, 1);
    expect(m.score).toBeLessThan(0.85);
    for (let i = 0; i < 10; i++) m = updateMastery(m, 1, 3);
    expect(m.score).toBeGreaterThan(0.9);
  });

  it("a weak answer lowers a high score", () => {
    const m = updateMastery({ score: 0.9, attempts: 8 }, 0.2, 2);
    expect(m.score).toBeLessThan(0.9);
    expect(m.score).toBeGreaterThan(0.2);
  });

  it("stays within 0..1 for bad input", () => {
    expect(updateMastery(null, 5, 9).score).toBeLessThanOrEqual(1);
    expect(updateMastery(null, NaN, 0).score).toBeGreaterThanOrEqual(0);
  });
});

describe("effectiveMastery", () => {
  it("halves after ~30 days", () => {
    const now = Date.UTC(2026, 0, 31);
    const then = Date.UTC(2026, 0, 1);
    expect(effectiveMastery(0.8, then, now)).toBeCloseTo(0.4, 1);
    expect(effectiveMastery(0.8, 0, now)).toBe(0.8);
  });
});

describe("targetDifficulty / lessonDepth", () => {
  it("scales with mastery", () => {
    expect(targetDifficulty(0.1)).toBe(1);
    expect(targetDifficulty(0.6)).toBe(2);
    expect(targetDifficulty(0.9)).toBe(3);
    expect(lessonDepth(0.2, 3)).toBe("remedial");
    expect(lessonDepth(0.9, 3)).toBe("condensed");
    expect(lessonDepth(0.2, 0)).toBe("standard");
  });
});

describe("pickTopics", () => {
  it("prefers weak and unseen topics", () => {
    const picked = pickTopics(
      [
        { key: "strong", score: 0.95, attempts: 5, order: 0 },
        { key: "weak", score: 0.2, attempts: 3, order: 1 },
        { key: "unseen", score: 0, attempts: 0, order: 2 },
      ],
      2,
      () => 0,
    );
    expect(picked).toEqual(["unseen", "weak"]);
  });
});

describe("streak", () => {
  it("counts consecutive days ending today or yesterday", () => {
    expect(streak(["2026-12-11", "2026-12-12", "2026-12-13"], "2026-12-13")).toBe(3);
    expect(streak(["2026-12-11", "2026-12-12"], "2026-12-13")).toBe(2);
    expect(streak(["2026-12-10"], "2026-12-13")).toBe(0);
  });
});
