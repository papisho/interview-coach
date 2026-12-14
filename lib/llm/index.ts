import { z } from "zod";
import { anthropicProvider } from "./anthropic";
import { geminiProvider } from "./gemini";
import { groqProvider } from "./groq";
import { LLMQuotaError, LLMUnavailableError, type LLMProvider, type Tier } from "./types";

export { LLMQuotaError, LLMUnavailableError };
export type { Tier };

let override: LLMProvider | null = null;
let cached: LLMProvider | null = null;

/** Tests inject a fake provider here. */
export function setProvider(p: LLMProvider | null) {
  override = p;
}

/**
 * The study chat always uses Anthropic Sonnet, including web search, even when
 * LLM_PROVIDER points at Gemini or Groq. Tests still inject setProvider.
 */
export function getStudyProvider(): LLMProvider {
  if (override) return override;
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new LLMUnavailableError("Set ANTHROPIC_API_KEY. The study chat uses Claude Sonnet.");
  return anthropicProvider(key);
}

export function getProvider(): LLMProvider {
  if (override) return override;
  if (cached) return cached;
  const choice = (process.env.LLM_PROVIDER || "gemini").toLowerCase();
  if (choice === "anthropic") {
    const key = process.env.ANTHROPIC_API_KEY;
    if (!key) throw new LLMUnavailableError();
    cached = anthropicProvider(key);
  } else if (choice === "groq" && process.env.GROQ_API_KEY) cached = groqProvider(process.env.GROQ_API_KEY);
  else if (process.env.GEMINI_API_KEY) cached = geminiProvider(process.env.GEMINI_API_KEY);
  else if (process.env.GROQ_API_KEY) cached = groqProvider(process.env.GROQ_API_KEY);
  else throw new LLMUnavailableError();
  return cached;
}

export function aiConfigured(): boolean {
  return Boolean(override || process.env.GEMINI_API_KEY || process.env.GROQ_API_KEY || process.env.ANTHROPIC_API_KEY);
}

/** Pull the first JSON object/array out of a model reply (tolerates code fences). */
export function extractJson(text: string): unknown {
  const t = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  try {
    return JSON.parse(t);
  } catch {
    const start = t.search(/[[{]/);
    const end = Math.max(t.lastIndexOf("}"), t.lastIndexOf("]"));
    if (start >= 0 && end > start) return JSON.parse(t.slice(start, end + 1));
    throw new Error("Model reply was not JSON");
  }
}

export async function generateJSON<S extends z.ZodType>(opts: {
  system: string;
  prompt: string;
  schema: S;
  tier?: Tier;
  temperature?: number;
}): Promise<z.infer<S>> {
  const provider = getProvider();
  const jsonSchema = z.toJSONSchema(opts.schema, { target: "draft-7" }) as Record<string, unknown>;
  delete jsonSchema.$schema;
  let lastErr: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    const text = await provider.generate({
      system: opts.system,
      prompt: opts.prompt,
      tier: opts.tier ?? "smart",
      jsonSchema,
      temperature: opts.temperature,
    });
    try {
      return opts.schema.parse(extractJson(text));
    } catch (err) {
      lastErr = err;
    }
  }
  throw new Error(`AI returned malformed output: ${String((lastErr as Error)?.message ?? lastErr)}`);
}

export async function generateText(opts: {
  system: string;
  prompt: string;
  tier?: Tier;
  temperature?: number;
}): Promise<string> {
  return getProvider().generate({ ...opts, tier: opts.tier ?? "smart" });
}

/** Map AI errors to an HTTP response body + status for API routes. */
export function aiErrorResponse(err: unknown): { body: { error: string; code: string }; status: number } {
  if (err instanceof LLMUnavailableError) return { body: { error: err.message, code: "no_ai" }, status: 503 };
  if (err instanceof LLMQuotaError) return { body: { error: err.message, code: "quota" }, status: 429 };
  console.error(err);
  return { body: { error: String((err as Error)?.message ?? err), code: "error" }, status: 500 };
}
