import { describe, expect, it } from "vitest";
import { pickModels } from "@/lib/llm/models";

const gc = ["generateContent"];

describe("pickModels", () => {
  it("prefers the newest stable flash and flash-lite text models", () => {
    const r = pickModels([
      { name: "models/gemini-2.5-flash", supportedActions: gc },
      { name: "models/gemini-3.6-flash", supportedActions: gc },
      { name: "models/gemini-3.8-flash-preview-11-2026", supportedActions: gc },
      { name: "models/gemini-3.5-flash-lite", supportedActions: gc },
      { name: "models/gemini-3.6-flash-image", supportedActions: gc },
      { name: "models/gemini-3.6-flash-tts", supportedActions: gc },
      { name: "models/text-embedding-004", supportedActions: ["embedContent"] },
      { name: "models/gemini-3.6-pro", supportedActions: gc },
    ]);
    expect(r).toEqual({ smart: "gemini-3.6-flash", fast: "gemini-3.5-flash-lite" });
  });

  it("falls back to previews, then to smart for the fast tier", () => {
    const r = pickModels([{ name: "models/gemini-4.0-flash-preview", supportedActions: gc }]);
    expect(r).toEqual({ smart: "gemini-4.0-flash-preview", fast: "gemini-4.0-flash-preview" });
  });

  it("ranks fallbacks: newer flash first, then lite", async () => {
    const { rankModels } = await import("@/lib/llm/models");
    const r = rankModels([
      { name: "models/gemini-3.8-flash", supportedActions: gc },
      { name: "models/gemini-3.6-flash", supportedActions: gc },
      { name: "models/gemini-3.5-flash-lite", supportedActions: gc },
    ]);
    expect(r.smart).toEqual(["gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite"]);
    expect(r.fast).toEqual(["gemini-3.5-flash-lite", "gemini-3.8-flash", "gemini-3.6-flash"]);
  });

  it("returns nulls when nothing usable exists", () => {
    expect(pickModels([{ name: "models/text-embedding-004" }])).toEqual({ smart: null, fast: null });
  });
});
