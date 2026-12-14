import { GoogleGenAI, ThinkingLevel } from "@google/genai";
import { rankModels, type ModelInfo } from "./models";
import { LLMQuotaError, type LLMProvider, type LLMRequest, type Tier } from "./types";

const COOLDOWN_MS = 5 * 60 * 1000;
// An overloaded model can take ~35s just to say it is busy; cap each attempt and try the next one.
const ATTEMPT_TIMEOUT_MS = 45_000;
// Interview answers need speed more than deep reasoning; keep thinking short.
const THINKING: Record<Tier, ThinkingLevel> = { smart: ThinkingLevel.LOW, fast: ThinkingLevel.MINIMAL };

export function geminiProvider(apiKey: string): LLMProvider {
  const ai = new GoogleGenAI({ apiKey });
  // Explicit env overrides go first; discovered models follow as fallbacks.
  const configured: Record<Tier, string | undefined> = {
    smart: process.env.GEMINI_MODEL_SMART,
    fast: process.env.GEMINI_MODEL_FAST,
  };
  const busyUntil = new Map<string, number>(); // model -> time it may be retried
  const noThinkingConfig = new Set<string>(); // models that reject thinkingLevel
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

  async function call(model: string, req: LLMRequest, timeoutMs?: number): Promise<string> {
    const useThinking = !noThinkingConfig.has(model);
    try {
      return await send(model, req, timeoutMs, useThinking);
    } catch (err) {
      // Older models don't accept thinkingLevel: remember that and retry without it.
      if (useThinking && /thinking/i.test(String((err as Error)?.message)) && (err as { status?: number }).status === 400) {
        noThinkingConfig.add(model);
        return send(model, req, timeoutMs, false);
      }
      throw err;
    }
  }

  async function send(model: string, req: LLMRequest, timeoutMs: number | undefined, thinking: boolean) {
    const res = await ai.models.generateContent({
      model,
      contents: req.prompt,
      config: {
        ...(timeoutMs ? { abortSignal: AbortSignal.timeout(timeoutMs) } : {}),
        ...(thinking ? { thinkingConfig: { thinkingLevel: THINKING[req.tier] } } : {}),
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
        const t0 = Date.now();
        try {
          // The last candidate gets unlimited time so a slow-but-working model still answers.
          const text = await call(model, req, i < order.length - 1 ? ATTEMPT_TIMEOUT_MS : undefined);
          console.log(`[llm] ${model} ok in ${Date.now() - t0}ms (${req.tier})`);
          return text;
        } catch (err) {
          const kind = classify(err);
          if (kind === "fatal") throw err;
          if (kind === "not_found" && model === override) configured[req.tier] = undefined;
          if (kind === "quota") sawQuota = true;
          busyUntil.set(model, Date.now() + COOLDOWN_MS);
          const detail = String((err as Error)?.message ?? err).slice(0, 160);
          console.warn(`[llm] ${model} unavailable (${kind}) after ${Date.now() - t0}ms: ${detail}`);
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
