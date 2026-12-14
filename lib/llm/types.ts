/** "smart" = interviewer, coach, lesson writing. "fast" = cheap grading and variants. */
export type Tier = "smart" | "fast";

export interface LLMRequest {
  system: string;
  prompt: string;
  tier: Tier;
  /** JSON Schema the output must follow. Omit for plain text. */
  jsonSchema?: object;
  temperature?: number;
  /**
   * Anthropic server-side web search. The study chat sets this for general
   * questions only. Other providers ignore it.
   */
  webSearch?: boolean;
}

export interface LLMProvider {
  name: string;
  generate(req: LLMRequest): Promise<string>;
}

export class LLMUnavailableError extends Error {
  constructor(message = "AI isn't configured yet.") {
    super(message);
    this.name = "LLMUnavailableError";
  }
}

export class LLMQuotaError extends Error {
  constructor(message = "The AI provider's rate limit was reached. Wait a minute (or until tomorrow for daily limits).") {
    super(message);
    this.name = "LLMQuotaError";
  }
}
