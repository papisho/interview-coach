// Rank Gemini text models from the live model list, so the app keeps working
// when Google renames, retires, or overloads a model.

export interface ModelInfo {
  name: string; // e.g. "models/gemini-3.6-flash"
  supportedActions?: string[];
}

const EXCLUDE = /(image|tts|audio|live|embedding|vision|thinking|robotics|computer|learnlm|gemma|aqa|veo|imagen|nano)/i;

function version(id: string): number {
  const m = id.match(/gemini-(\d+(?:\.\d+)?)/);
  return m ? parseFloat(m[1]) : 0;
}

function isUnstable(id: string): boolean {
  return /(preview|exp|-latest|\d{2}-\d{2}|-\d{3}$)/i.test(id);
}

function usable(models: ModelInfo[]): string[] {
  return models
    .filter((m) => !m.supportedActions || m.supportedActions.includes("generateContent"))
    .map((m) => m.name.replace(/^models\//, ""))
    .filter((id) => id.startsWith("gemini-") && !EXCLUDE.test(id));
}

/** Newest first; stable models before previews. */
function rank(ids: string[]): string[] {
  return [...ids].sort(
    (a, b) => Number(isUnstable(a)) - Number(isUnstable(b)) || version(b) - version(a) || a.length - b.length,
  );
}

/**
 * Ordered candidates per tier. The first entry is preferred; later entries are
 * fallbacks when a model is overloaded. Bare ids, no "models/" prefix.
 */
export function rankModels(models: ModelInfo[]): { smart: string[]; fast: string[] } {
  const ids = usable(models);
  const flash = rank(ids.filter((id) => /flash/.test(id) && !/lite/.test(id))).slice(0, 3);
  const lite = rank(ids.filter((id) => /flash-lite/.test(id))).slice(0, 2);
  const pro = rank(ids.filter((id) => /pro/.test(id))).slice(0, 1);
  const smart = [...flash, ...lite, ...(flash.length ? [] : pro)];
  const fast = [...lite, ...flash];
  return { smart, fast: fast.length ? fast : smart };
}

/** First choice per tier (kept for callers/tests that need a single model). */
export function pickModels(models: ModelInfo[]): { smart: string | null; fast: string | null } {
  const r = rankModels(models);
  return { smart: r.smart[0] ?? null, fast: r.fast[0] ?? null };
}
