// Pick the newest suitable Gemini text models from the live model list, so the
// app keeps working when Google renames or retires models.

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

/** Returns bare ids (no "models/" prefix) for the smart and fast tiers. */
export function pickModels(models: ModelInfo[]): { smart: string | null; fast: string | null } {
  const ids = models
    .filter((m) => !m.supportedActions || m.supportedActions.includes("generateContent"))
    .map((m) => m.name.replace(/^models\//, ""))
    .filter((id) => id.startsWith("gemini-") && !EXCLUDE.test(id));

  const best = (pred: (id: string) => boolean) => {
    const pool = ids.filter(pred);
    const stable = pool.filter((id) => !isUnstable(id));
    const list = stable.length ? stable : pool;
    return list.sort((a, b) => version(b) - version(a) || a.length - b.length)[0] ?? null;
  };

  const smart = best((id) => /flash/.test(id) && !/lite/.test(id)) ?? best((id) => /pro/.test(id));
  const fast = best((id) => /flash-lite/.test(id)) ?? smart;
  return { smart, fast };
}
