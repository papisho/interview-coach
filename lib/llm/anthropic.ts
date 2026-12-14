import { LLMQuotaError, type LLMProvider, type LLMRequest, type Tier } from "./types";

// One model per tier. If that model fails, throw — do not fall back to a smaller model.
//
// Sonnet (smart): interview route, coach route, lesson route, ai-eng route, quiz route,
// target-role route, grade route when source is not a flashcard.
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
      const body: Record<string, unknown> = {
        model,
        max_tokens: MAX_TOKENS,
        system: req.system,
        messages: [{ role: "user", content: req.prompt }],
      };
      if (req.jsonSchema) {
        body.output_config = {
          format: { type: "json_schema", schema: sanitizeSchema(req.jsonSchema) },
        };
      }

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

      const data = (await res.json()) as {
        stop_reason?: string;
        content?: { type: string; text?: string }[];
      };
      const text = (data.content ?? [])
        .filter((block) => block.type === "text")
        .map((block) => block.text ?? "")
        .join("");
      if (!text.trim()) {
        throw new Error(`Anthropic returned no text (stop_reason: ${data.stop_reason ?? "unknown"})`);
      }
      return text;
    },
  };
}
