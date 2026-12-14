import { GoogleGenAI, ThinkingLevel } from "@google/genai";
import { rankModels, type ModelInfo } from "./models";
import { LLMQuotaError, type LLMProvider, type LLMRequest, type Tier } from "./types";

const COOLDOWN_MS = 5 * 60 * 1000;
// Overloaded models can hang for 45s+ without answering. If the current model
// hasn't answered after HEDGE_MS, also ask the next one and take whichever wins.
const HEDGE_MS = 12_000;
const MAX_PARALLEL = 3;
const ATTEMPT_TIMEOUT_MS = 120_000;
// Stick with a model that answered for a while, then retry the stronger ones.
const PREFER_MS = 10 * 60 * 1000;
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
  const lastGood: Partial<Record<Tier, { model: string; at: number }>> = {}; // most recent winner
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

  async function call(model: string, req: LLMRequest, signal: AbortSignal): Promise<string> {
    const useThinking = !noThinkingConfig.has(model);
    try {
      return await send(model, req, signal, useThinking);
    } catch (err) {
      // Older models don't accept thinkingLevel: remember that and retry without it.
      if (useThinking && /thinking/i.test(String((err as Error)?.message)) && (err as { status?: number }).status === 400) {
        noThinkingConfig.add(model);
        return send(model, req, signal, false);
      }
      throw err;
    }
  }

  async function send(model: string, req: LLMRequest, signal: AbortSignal, thinking: boolean) {
    const res = await ai.models.generateContent({
      model,
      contents: req.prompt,
      config: {
        abortSignal: signal,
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
      const lg = lastGood[req.tier];
      const preferred = lg && Date.now() - lg.at < PREFER_MS ? lg.model : undefined;
      const all = [...new Set([...(override ? [override] : []), ...(preferred ? [preferred] : []), ...ranked[req.tier]])];
      const now = Date.now();
      // Models in cooldown go last rather than being skipped entirely.
      const order = [...all.filter((m) => (busyUntil.get(m) ?? 0) <= now), ...all.filter((m) => (busyUntil.get(m) ?? 0) > now)];

      return new Promise<string>((resolve, reject) => {
        let next = 0;
        let running = 0;
        let done = false;
        let sawQuota = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const controllers: AbortController[] = [];

        const finish = () => {
          done = true;
          clearTimeout(timer);
          for (const c of controllers) c.abort(); // cancel the losers
        };
        const failAll = () => {
          finish();
          reject(
            new LLMQuotaError(
              sawQuota ? undefined : "Gemini is busy right now (high demand on the free tier). Try again in a minute.",
            ),
          );
        };
        const scheduleHedge = () => {
          clearTimeout(timer);
          if (next < order.length) {
            timer = setTimeout(() => {
              if (running < MAX_PARALLEL) launch();
              scheduleHedge();
            }, HEDGE_MS);
          }
        };
        const launch = () => {
          if (done || next >= order.length) return;
          const model = order[next++];
          running++;
          const ctrl = new AbortController();
          controllers.push(ctrl);
          const t0 = Date.now();
          call(model, req, AbortSignal.any([ctrl.signal, AbortSignal.timeout(ATTEMPT_TIMEOUT_MS)])).then(
            (text) => {
              if (done) return;
              console.log(`[llm] ${model} ok in ${Date.now() - t0}ms (${req.tier})`);
              lastGood[req.tier] = { model, at: Date.now() };
              finish();
              resolve(text);
            },
            (err) => {
              running--;
              if (done) return;
              const kind = classify(err);
              if (kind === "fatal") {
                finish();
                reject(err);
                return;
              }
              if (kind === "not_found" && model === override) configured[req.tier] = undefined;
              if (kind === "quota") sawQuota = true;
              if (lastGood[req.tier]?.model === model) delete lastGood[req.tier];
              busyUntil.set(model, Date.now() + COOLDOWN_MS);
              const detail = String((err as Error)?.message ?? err).slice(0, 160);
              console.warn(`[llm] ${model} unavailable (${kind}) after ${Date.now() - t0}ms: ${detail}`);
              if (next < order.length) {
                launch(); // fail fast: start the next model right away
                scheduleHedge();
              } else if (running === 0) {
                failAll();
              }
            },
          );
        };
        launch();
        scheduleHedge();
      });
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
