import { GoogleGenAI } from "@google/genai";
import { rankModels, type ModelInfo } from "./models";
import { LLMQuotaError, type LLMProvider, type LLMRequest, type Tier } from "./types";

const COOLDOWN_MS = 5 * 60 * 1000;
// An overloaded model can take ~35s just to say it is busy; give up sooner and try the next one.
const ATTEMPT_TIMEOUT_MS = 25_000;

export function geminiProvider(apiKey: string): LLMProvider {
  const ai = new GoogleGenAI({ apiKey });
  // Explicit env overrides go first; discovered models follow as fallbacks.
  const configured: Record<Tier, string | undefined> = {
    smart: process.env.GEMINI_MODEL_SMART,
    fast: process.env.GEMINI_MODEL_FAST,
  };
  const busyUntil = new Map<string, number>(); // model -> time it may be retried
  let discovered: Promise<Record<Tier, string[]>> | null = null;

  function discover(): Promise<Record<Tier, string[]>> {
    if (!discovered) {
      discovered = (async () => {
        const list: ModelInfo[] = [];
        for await (const m of await ai.models.list()) {
          if (m.name) list.push({ name: m.name, supportedActions: m.supportedActions });
        }
        const ranked = rankModels(list);
        if (!ranked.smart.length) throw new Error("No usable Gemini text model is available for this API key.");
        console.log(`[llm] Gemini models: smart=${ranked.smart.join(",")} fast=${ranked.fast.join(",")}`);
        return ranked;
      })();
      discovered.catch(() => {
        discovered = null;
      });
    }
    return discovered;
  }

  async function call(model: string, req: LLMRequest, timeoutMs?: number) {
    const res = await ai.models.generateContent({
      model,
      contents: req.prompt,
      config: {
        ...(timeoutMs ? { abortSignal: AbortSignal.timeout(timeoutMs) } : {}),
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
      const ranked = await discover();
      const override = configured[req.tier];
      const all = [...new Set([...(override ? [override] : []), ...ranked[req.tier]])];
      const now = Date.now();
      // Models in cooldown go last rather than being skipped entirely.
      const order = [...all.filter((m) => (busyUntil.get(m) ?? 0) <= now), ...all.filter((m) => (busyUntil.get(m) ?? 0) > now)];

      let sawQuota = false;
      for (const [i, model] of order.entries()) {
        try {
          // The last candidate gets unlimited time so a slow-but-working model still answers.
          return await call(model, req, i < order.length - 1 ? ATTEMPT_TIMEOUT_MS : undefined);
        } catch (err) {
          const kind = classify(err);
          if (kind === "fatal") throw err;
          if (kind === "not_found" && model === override) configured[req.tier] = undefined;
          if (kind === "quota") sawQuota = true;
          busyUntil.set(model, Date.now() + COOLDOWN_MS);
          console.warn(`[llm] ${model} unavailable (${kind}); trying next model.`);
        }
      }
      throw new LLMQuotaError(
        sawQuota
          ? undefined
          : "Gemini is busy right now (high demand on the free tier). Try again in a minute.",
      );
    },
  };
}

/** quota/busy/not_found are retried on the next model; anything else is a real error. */
function classify(err: unknown): "quota" | "busy" | "not_found" | "fatal" {
  const status = (err as { status?: number }).status;
  const msg = String((err as Error)?.message ?? err);
  if (status === 429 || /RESOURCE_EXHAUSTED|"code":\s*429/.test(msg)) return "quota";
  if ((err as Error)?.name === "AbortError" || (err as Error)?.name === "TimeoutError" || /aborted|timed? ?out/i.test(msg)) return "busy";
  if (status === 503 || status === 500 || /UNAVAILABLE|"code":\s*50[03]|overloaded|high demand/i.test(msg)) return "busy";
  if (status === 404 || /NOT_FOUND|"code":\s*404/.test(msg)) return "not_found";
  return "fatal";
}
