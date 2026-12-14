import { LLMQuotaError, type LLMProvider, type LLMRequest } from "./types";

// Groq exposes an OpenAI-compatible chat completions endpoint.
export function groqProvider(apiKey: string): LLMProvider {
  const models = {
    smart: process.env.GROQ_MODEL_SMART || "openai/gpt-oss-120b",
    fast: process.env.GROQ_MODEL_FAST || "openai/gpt-oss-20b",
  };
  return {
    name: "groq",
    async generate(req: LLMRequest) {
      const system = req.jsonSchema
        ? `${req.system}\n\nRespond with JSON only, matching this JSON Schema:\n${JSON.stringify(req.jsonSchema)}`
        : req.system;
      const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: models[req.tier],
          temperature: req.temperature ?? 0.7,
          messages: [
            { role: "system", content: system },
            { role: "user", content: req.prompt },
          ],
          ...(req.jsonSchema ? { response_format: { type: "json_object" } } : {}),
        }),
      });
      if (res.status === 429) throw new LLMQuotaError();
      if (!res.ok) throw new Error(`Groq error ${res.status}: ${await res.text()}`);
      const data = (await res.json()) as { choices: { message: { content: string } }[] };
      return data.choices[0]?.message?.content ?? "";
    },
  };
}
