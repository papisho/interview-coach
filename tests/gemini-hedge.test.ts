import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Fake Gemini SDK: per-model behaviour is set by each test.
const behaviour: Record<string, (signal: AbortSignal) => Promise<{ text: string }>> = {};
const calls: string[] = [];

vi.mock("@google/genai", () => ({
  ThinkingLevel: { LOW: "LOW", MINIMAL: "MINIMAL" },
  GoogleGenAI: class {
    models = {
      list: async () =>
        (async function* () {
          for (const name of ["gemini-3.8-flash", "gemini-3.7-flash", "gemini-3.5-flash-lite"]) {
            yield { name: `models/${name}`, supportedActions: ["generateContent"] };
          }
        })(),
      generateContent: ({ model, config }: { model: string; config: { abortSignal: AbortSignal } }) => {
        calls.push(model);
        return behaviour[model](config.abortSignal);
      },
    };
  },
}));

const hang = (signal: AbortSignal) =>
  new Promise<{ text: string }>((_, reject) => signal.addEventListener("abort", () => reject(new Error("This operation was aborted"))));
const answer = (text: string, ms = 5) => () => new Promise<{ text: string }>((r) => setTimeout(() => r({ text }), ms));
const busy = () => Promise.reject(Object.assign(new Error('{"error":{"code":503,"status":"UNAVAILABLE"}}'), { status: 503 }));

describe("gemini provider hedging", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    calls.length = 0;
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("asks the next model when the first one hangs, and remembers the winner", async () => {
    const { geminiProvider } = await import("@/lib/llm/gemini");
    behaviour["gemini-3.8-flash"] = hang;
    behaviour["gemini-3.7-flash"] = answer("from 3.7");
    behaviour["gemini-3.5-flash-lite"] = answer("from lite");
    const p = geminiProvider("k");
    const out = p.generate({ system: "s", prompt: "p", tier: "smart" });
    await vi.advanceTimersByTimeAsync(12_100);
    await expect(out).resolves.toBe("from 3.7");
    expect(calls).toEqual(["gemini-3.8-flash", "gemini-3.7-flash"]);

    calls.length = 0;
    const second = p.generate({ system: "s", prompt: "p", tier: "smart" });
    await vi.advanceTimersByTimeAsync(10);
    await expect(second).resolves.toBe("from 3.7");
    expect(calls[0]).toBe("gemini-3.7-flash"); // last winner goes first
  });

  it("fails over immediately on a 503 and errors cleanly when everything is busy", async () => {
    const { geminiProvider } = await import("@/lib/llm/gemini");
    behaviour["gemini-3.8-flash"] = busy;
    behaviour["gemini-3.7-flash"] = busy;
    behaviour["gemini-3.5-flash-lite"] = busy;
    const out = geminiProvider("k").generate({ system: "s", prompt: "p", tier: "smart" });
    const assertion = expect(out).rejects.toThrow(/busy/);
    await vi.advanceTimersByTimeAsync(10);
    await assertion;
    expect(calls).toEqual(["gemini-3.8-flash", "gemini-3.7-flash", "gemini-3.5-flash-lite"]);
  });
});
