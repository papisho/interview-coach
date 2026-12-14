import { LLMQuotaError, type LLMProvider, type LLMRequest, type Tier } from "./types";

// One model per tier. If that model fails, throw — do not fall back to a smaller model.
//
// Sonnet (smart): interview route, coach route, lesson route, ai-eng route, quiz route,
// target-role route, grade route when source is not a flashcard, study chat.
// Haiku (fast): grade route flashcards, cards route, target-role chat.
//
// Those routes already pass tier "smart" or "fast".
const DEFAULT_MODELS: Record<Tier, string> = {
  smart: "claude-sonnet-5-5",
  fast: "claude-haiku-5-5",
};

// Thinking on these models counts toward max_tokens, and lessons are the longest replies.
const MAX_TOKENS = 16_000;

const STRIP_KEYWORDS = new Set([
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "multipleOf",
  "minLength",
  "maxLength",
  "maxItems",
  "uniqueItems",
]);

/**
 * Anthropic structured outputs reject several JSON Schema keywords Zod emits
 * (minimum/maximum and friends). Drop those and keep them in the description.
 * Zod still validates the parsed reply against the original schema.
 */
function sanitizeSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map((item) => sanitizeSchema(item));
  if (!schema || typeof schema !== "object") return schema;
  const src = schema as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  const notes: string[] = [];
  for (const [key, value] of Object.entries(src)) {
    if (key === "$schema") continue;
    if (STRIP_KEYWORDS.has(key) || (key === "minItems" && value !== 0 && value !== 1)) {
      notes.push(`${key}: ${JSON.stringify(value)}`);
      continue;
    }
    out[key] = sanitizeSchema(value);
  }
  if (out.type === "object" || (out.properties && typeof out.properties === "object")) {
    out.additionalProperties = false;
  }
  if (notes.length) {
    const extra = `Constraints: ${notes.join(", ")}`;
    out.description = out.description ? `${String(out.description)} (${extra})` : extra;
  }
  return out;
}

const WEB_SEARCH_TOOL = {
  type: "web_search_20250305",
  name: "web_search",
  max_uses: 3,
} as const;

interface WebCitation {
  type?: string;
  url?: string;
  title?: string;
}

interface ContentBlock {
  type: string;
  text?: string;
  name?: string;
  citations?: WebCitation[];
  content?: unknown;
}

interface AnthropicMessage {
  role: "user" | "assistant";
  content: string | ContentBlock[];
}

function httpSource(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function collectSources(content: ContentBlock[]): { title: string; url: string }[] {
  const seen = new Set<string>();
  const out: { title: string; url: string }[] = [];
  const add = (url: string | undefined, title: string | undefined) => {
    const safe = httpSource(url);
    if (!safe || seen.has(safe)) return;
    seen.add(safe);
    const label = (title ?? "").replace(/[\[\]]/g, "").trim() || safe;
    out.push({ title: label, url: safe });
  };
  for (const block of content) {
    for (const cite of block.citations ?? []) {
      if (cite.type === "web_search_result_location") add(cite.url, cite.title);
    }
  }
  if (out.length) return out;
  for (const block of content) {
    if (block.type !== "web_search_tool_result" || !Array.isArray(block.content)) continue;
    for (const result of block.content) {
      if (!result || typeof result !== "object") continue;
      const row = result as { type?: string; url?: string; title?: string };
      if (row.type === "web_search_result") add(row.url, row.title);
    }
  }
  return out;
}

function searched(content: ContentBlock[]): boolean {
  return content.some((block) => block.type === "server_tool_use" && block.name === "web_search");
}

/** Text after the last search block, so a "I'll search" preamble is not the answer. */
function answerText(content: ContentBlock[]): string {
  let start = 0;
  content.forEach((block, index) => {
    if (block.type === "server_tool_use" || block.type === "web_search_tool_result") start = index + 1;
  });
  const later = content.slice(start).filter((block) => block.type === "text");
  const blocks = later.length ? later : content.filter((block) => block.type === "text");
  return blocks.map((block) => block.text ?? "").join("").trim();
}

function withSources(text: string, sources: { title: string; url: string }[]): string {
  if (!sources.length) return text;
  if (sources.every((source) => text.includes(source.url))) return text;
  const lines = sources.map((source) => `- [${source.title}](${source.url.replace(/\)/g, "%29")})`);
  return `${text}\n\nSources:\n${lines.join("\n")}`;
}

export function anthropicProvider(apiKey: string): LLMProvider {
  const models: Record<Tier, string> = {
    smart: process.env.ANTHROPIC_MODEL_SMART || DEFAULT_MODELS.smart,
    fast: process.env.ANTHROPIC_MODEL_FAST || DEFAULT_MODELS.fast,
  };

  return {
    name: "anthropic",
    async generate(req: LLMRequest) {
      const model = models[req.tier];
      // Sonnet 5.5 and Haiku 5.5 reject temperature, top_p, and top_k (400).
      // Adaptive thinking is on by default; effort stays at the model default.
      const messages: AnthropicMessage[] = [{ role: "user", content: req.prompt }];
      let forcedSearch = false;

      for (let step = 0; step < 4; step++) {
        const body: Record<string, unknown> = {
          model,
          max_tokens: MAX_TOKENS,
          system: req.system,
          messages,
        };
        if (req.jsonSchema) {
          body.output_config = {
            format: { type: "json_schema", schema: sanitizeSchema(req.jsonSchema) },
          };
        }
        if (req.webSearch) body.tools = [WEB_SEARCH_TOOL];

        const res = await fetch("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-api-key": apiKey,
            "anthropic-version": "2023-06-01",
          },
          body: JSON.stringify(body),
        });
        if (res.status === 429) throw new LLMQuotaError();
        if (!res.ok) {
          const detail = (await res.text()).slice(0, 300);
          throw new Error(`Anthropic error ${res.status}: ${detail}`);
        }

        const data = (await res.json()) as { stop_reason?: string; content?: ContentBlock[] };
        const content = data.content ?? [];
        if (!req.webSearch) {
          const text = content
            .filter((block) => block.type === "text")
            .map((block) => block.text ?? "")
            .join("");
          if (!text.trim()) {
            throw new Error(`Anthropic returned no text (stop_reason: ${data.stop_reason ?? "unknown"})`);
          }
          return text;
        }

        if (data.stop_reason === "pause_turn" && messages[messages.length - 1]?.role !== "assistant") {
          messages.push({ role: "assistant", content });
          continue;
        }

        const sources = collectSources(content);
        const didSearch = searched(content) || sources.length > 0;
        if (!didSearch && !forcedSearch) {
          forcedSearch = true;
          if (messages[messages.length - 1]?.role !== "assistant") {
            messages.push({
              role: "assistant",
              content: content.length ? content : [{ type: "text", text: "I have not searched yet." }],
            });
          }
          messages.push({
            role: "user",
            content:
              "Use the web search tool, then answer again and cite the source URLs. Do not search for the candidate's own projects, resume, or documents.",
          });
          continue;
        }

        const text = answerText(content);
        if (!text.trim()) {
          throw new Error(`Anthropic returned no text (stop_reason: ${data.stop_reason ?? "unknown"})`);
        }
        return withSources(text, sources);
      }
      throw new Error("Anthropic web search did not finish.");
    },
  };
}
