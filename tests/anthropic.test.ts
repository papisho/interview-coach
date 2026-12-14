import { afterEach, describe, expect, it, vi } from "vitest";
import { anthropicProvider } from "@/lib/llm/anthropic";
import { LLMQuotaError } from "@/lib/llm/types";

const reply = (text: string) => ({
  stop_reason: "end_turn",
  content: [
    { type: "thinking", thinking: "" },
    { type: "text", text },
  ],
});

function installFetch(status: number, body: unknown) {
  const calls: { url: string; body: Record<string, unknown>; headers: Record<string, string> }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const headers = Object.fromEntries(new Headers(init?.headers).entries());
      calls.push({ url, body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>, headers });
      return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
    }),
  );
  return calls;
}

describe("anthropic provider", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.ANTHROPIC_MODEL_SMART;
    delete process.env.ANTHROPIC_MODEL_FAST;
  });

  it("sends smart to Sonnet and fast to Haiku, with the JSON schema and no second model", async () => {
    const calls = installFetch(200, reply('{"score":1}'));
    const provider = anthropicProvider("test-key");
    const schema = {
      type: "object",
      properties: { score: { type: "number", minimum: 0, maximum: 1 } },
      required: ["score"],
    };

    await expect(
      provider.generate({ system: "grade", prompt: "answer", tier: "smart", jsonSchema: schema, temperature: 0.2 }),
    ).resolves.toBe('{"score":1}');
    await expect(provider.generate({ system: "cards", prompt: "wording", tier: "fast" })).resolves.toBe('{"score":1}');

    expect(calls.map((c) => c.body.model)).toEqual(["claude-sonnet-5-5", "claude-haiku-5-5"]);
    expect(calls).toHaveLength(2);
    expect(calls[0].url).toBe("https://api.anthropic.com/v1/messages");
    expect(calls[0].headers["x-api-key"]).toBe("test-key");
    expect(calls[0].body.temperature).toBeUndefined();
    expect(calls[0].body.tools).toBeUndefined();
    expect(calls[1].body.tools).toBeUndefined();
    const format = (calls[0].body.output_config as { format: { type: string; schema: { properties: { score: object }; additionalProperties: boolean } } }).format;
    expect(format.type).toBe("json_schema");
    expect(format.schema.additionalProperties).toBe(false);
    expect(format.schema.properties.score).not.toHaveProperty("minimum");
    expect(calls[1].body.output_config).toBeUndefined();
  });

  it("uses ANTHROPIC_MODEL_SMART and ANTHROPIC_MODEL_FAST when set", async () => {
    process.env.ANTHROPIC_MODEL_SMART = "claude-sonnet-custom";
    process.env.ANTHROPIC_MODEL_FAST = "claude-haiku-custom";
    const calls = installFetch(200, reply("ok"));
    const provider = anthropicProvider("test-key");
    await provider.generate({ system: "s", prompt: "p", tier: "smart" });
    await provider.generate({ system: "s", prompt: "p", tier: "fast" });
    expect(calls.map((c) => c.body.model)).toEqual(["claude-sonnet-custom", "claude-haiku-custom"]);
  });

  it("maps HTTP 429 to LLMQuotaError and does not call another model", async () => {
    const calls = installFetch(429, { error: { type: "rate_limit_error" } });
    const provider = anthropicProvider("test-key");
    await expect(provider.generate({ system: "s", prompt: "p", tier: "smart" })).rejects.toBeInstanceOf(LLMQuotaError);
    expect(calls).toHaveLength(1);
    expect(calls[0].body.model).toBe("claude-sonnet-5-5");
  });

  it("throws when the chosen model fails", async () => {
    const calls = installFetch(500, { error: { message: "overloaded" } });
    const provider = anthropicProvider("test-key");
    await expect(provider.generate({ system: "s", prompt: "p", tier: "fast" })).rejects.toThrow(/Anthropic error 500/);
    expect(calls).toHaveLength(1);
    expect(calls[0].body.model).toBe("claude-haiku-5-5");
  });

  it("sends Sonnet web search and appends http(s) citations", async () => {
    const calls = installFetch(200, {
      stop_reason: "end_turn",
      content: [
        { type: "text", text: "I'll look that up." },
        { type: "server_tool_use", id: "srvtoolu_1", name: "web_search", input: { query: "what is RAG" } },
        {
          type: "web_search_tool_result",
          tool_use_id: "srvtoolu_1",
          content: [{ type: "web_search_result", url: "https://example.com/rag", title: "RAG", encrypted_content: "secret", page_age: "today" }],
        },
        {
          type: "text",
          text: "Retrieval augments generation with stored passages.",
          citations: [
            {
              type: "web_search_result_location",
              url: "https://example.com/rag",
              title: "RAG",
              cited_text: "stored passages",
              encrypted_index: "idx",
            },
            { type: "web_search_result_location", url: "javascript:alert(1)", title: "bad", cited_text: "no" },
          ],
        },
      ],
    });
    const provider = anthropicProvider("test-key");
    const text = await provider.generate({ system: "answer", prompt: "What is RAG?", tier: "smart", webSearch: true });
    expect(calls).toHaveLength(1);
    expect(calls[0].body.model).toBe("claude-sonnet-5-5");
    expect(calls[0].body.tools).toEqual([{ type: "web_search_20250305", name: "web_search", max_uses: 3 }]);
    expect(text).toContain("stored passages");
    expect(text).not.toContain("I'll look that up");
    expect(text).toContain("https://example.com/rag");
    expect(text).not.toContain("javascript:");
  });

  it("continues a paused web search and asks again when the first reply did not search", async () => {
    const responses = [
      { stop_reason: "pause_turn", content: [{ type: "server_tool_use", id: "srvtoolu_1", name: "web_search", input: { query: "news" } }] },
      { stop_reason: "end_turn", content: [{ type: "text", text: "From memory only." }] },
      {
        stop_reason: "end_turn",
        content: [
          { type: "server_tool_use", id: "srvtoolu_2", name: "web_search", input: { query: "news" } },
          {
            type: "text",
            text: "Here is the update.",
            citations: [{ type: "web_search_result_location", url: "https://example.com/news", title: "News", cited_text: "update", encrypted_index: "e" }],
          },
        ],
      },
    ];
    const calls: { body: Record<string, unknown> }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        calls.push({ body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown> });
        const payload = responses[Math.min(calls.length - 1, responses.length - 1)];
        return new Response(JSON.stringify(payload), { status: 200, headers: { "Content-Type": "application/json" } });
      }),
    );
    const provider = anthropicProvider("test-key");
    const text = await provider.generate({ system: "answer", prompt: "What is new?", tier: "smart", webSearch: true });
    expect(calls).toHaveLength(3);
    const paused = calls[1].body.messages as { role: string; content: { type: string }[] }[];
    expect(paused[1].role).toBe("assistant");
    expect(paused[1].content[0].type).toBe("server_tool_use");
    const retried = calls[2].body.messages as { role: string; content: string }[];
    expect(retried[retried.length - 1].role).toBe("user");
    expect(retried[retried.length - 1].content).toMatch(/web search tool/);
    expect(text).toContain("Here is the update.");
    expect(text).toContain("https://example.com/news");
  });
});
