import { GoogleGenAI } from "@google/genai";
import { LLMQuotaError, type LLMProvider, type LLMRequest } from "./types";

export function geminiProvider(apiKey: string): LLMProvider {
  const ai = new GoogleGenAI({ apiKey });
  const models = {
    smart: process.env.GEMINI_MODEL_SMART || "gemini-flash-latest",
    fast: process.env.GEMINI_MODEL_FAST || "gemini-flash-lite-latest",
  };
  return {
    name: "gemini",
    async generate(req: LLMRequest) {
      try {
        const res = await ai.models.generateContent({
          model: models[req.tier],
          contents: req.prompt,
          config: {
            systemInstruction: req.system,
            temperature: req.temperature ?? 0.7,
            ...(req.jsonSchema
              ? { responseMimeType: "application/json", responseJsonSchema: req.jsonSchema }
              : {}),
          },
        });
        return res.text ?? "";
      } catch (err) {
        const status = (err as { status?: number }).status;
        const msg = String((err as Error).message ?? err);
        if (status === 429 || /RESOURCE_EXHAUSTED|429/.test(msg)) throw new LLMQuotaError();
        throw err;
      }
    },
  };
}
