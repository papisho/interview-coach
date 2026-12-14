import { GoogleGenAI } from "@google/genai";
import { pickModels, type ModelInfo } from "./models";
import { LLMQuotaError, type LLMProvider, type LLMRequest, type Tier } from "./types";

export function geminiProvider(apiKey: string): LLMProvider {
  const ai = new GoogleGenAI({ apiKey });
  // Explicit env overrides win; otherwise models are discovered from the API.
  const configured: Record<Tier, string | undefined> = {
    smart: process.env.GEMINI_MODEL_SMART,
    fast: process.env.GEMINI_MODEL_FAST,
  };
  let discovered: Promise<Record<Tier, string>> | null = null;

  function discover(): Promise<Record<Tier, string>> {
    if (!discovered) {
      discovered = (async () => {
        const list: ModelInfo[] = [];
        for await (const m of await ai.models.list()) {
          if (m.name) list.push({ name: m.name, supportedActions: m.supportedActions });
        }
        const picked = pickModels(list);
        if (!picked.smart) throw new Error("No usable Gemini text model is available for this API key.");
        console.log(`[llm] Gemini models: smart=${picked.smart} fast=${picked.fast}`);
        return { smart: picked.smart, fast: picked.fast ?? picked.smart };
      })();
      discovered.catch(() => {
        discovered = null;
      });
    }
    return discovered;
  }

  async function call(model: string, req: LLMRequest) {
    const res = await ai.models.generateContent({
      model,
      contents: req.prompt,
      config: {
        systemInstruction: req.system,
        temperature: req.temperature ?? 0.7,
        ...(req.jsonSchema ? { responseMimeType: "application/json", responseJsonSchema: req.jsonSchema } : {}),
      },
    });
    return res.text ?? "";
  }

  return {
    name: "gemini",
    async generate(req: LLMRequest) {
      try {
        const override = configured[req.tier];
        if (override) {
          try {
            return await call(override, req);
          } catch (err) {
            // A retired/misspelled override falls back to discovery instead of failing.
            if (!isNotFound(err)) throw err;
            console.warn(`[llm] Model "${override}" not found; discovering available models.`);
            configured[req.tier] = undefined;
          }
        }
        return await call((await discover())[req.tier], req);
      } catch (err) {
        const status = (err as { status?: number }).status;
        const msg = String((err as Error).message ?? err);
        if (status === 429 || /RESOURCE_EXHAUSTED|"code":\s*429/.test(msg)) throw new LLMQuotaError();
        throw err;
      }
    },
  };
}

function isNotFound(err: unknown): boolean {
  const status = (err as { status?: number }).status;
  return status === 404 || /NOT_FOUND|"code":\s*404/.test(String((err as Error)?.message ?? err));
}
