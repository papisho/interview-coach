import "server-only";
import { streak, isoDay } from "./adaptive";
import { loadAiSeed } from "./content";
import { all } from "./db";
import { FDE_PHASES } from "./interviewer";
import { PROJECTS } from "./projects";
import { projectOverview } from "./project-data";
import { activityDays, cardCounts, getTargetRole, masteryFor } from "./store";

export interface WeakTopic {
  key: string;
  title: string;
  area: string;
  score: number;
  attempts: number;
  href: string;
}

/** Everything the dashboard and the AI coach need, computed once. */
export async function progressSnapshot() {
  const projects = [];
  const weak: WeakTopic[] = [];
  for (const p of PROJECTS) {
    const ov = await projectOverview(p.id);
    const cards = await cardCounts(p.id);
    if (!ov) {
      projects.push({ id: p.id, name: p.name, units: 0, completed: 0, mastery: 0, practiced: 0, cards, nextUnitId: null as string | null });
      continue;
    }
    const practiced = ov.topics.filter((t) => t.attempts > 0);
    for (const t of ov.topics) {
      weak.push({ key: t.key, title: t.title, area: p.short, score: t.score, attempts: t.attempts, href: `/p/${p.id}/quiz` });
    }
    projects.push({
      id: p.id,
      name: p.name,
      units: ov.outline.units.length,
      completed: ov.completed,
      mastery: ov.topics.length ? ov.topics.reduce((a, t) => a + t.score, 0) / ov.topics.length : 0,
      practiced: practiced.length,
      cards,
      nextUnitId: ov.nextUnitId,
    });
  }

  const seed = await loadAiSeed();
  const aiMastery = await masteryFor("ai-eng");
  const aiLevels = (seed?.levels ?? []).map((l) => {
    const scores = l.topics.map((t) => aiMastery.get(`ai-eng:${l.id}:${t}`));
    for (const t of l.topics) {
      const m = aiMastery.get(`ai-eng:${l.id}:${t}`);
      weak.push({ key: `ai-eng:${l.id}:${t}`, title: t, area: `AI Eng ${l.id}`, score: m?.score ?? 0, attempts: m?.attempts ?? 0, href: "/ai-engineering" });
    }
    return {
      id: l.id,
      title: l.title,
      mastery: scores.reduce((a, m) => a + (m?.score ?? 0), 0) / Math.max(1, scores.length),
      practiced: scores.filter((m) => (m?.attempts ?? 0) > 0).length,
      topics: l.topics.length,
    };
  });

  const fdeMastery = await masteryFor("fde");
  const fde = FDE_PHASES.map((k) => ({ key: k, label: k.replace("fde:", "").replace(/-/g, " "), score: fdeMastery.get(k)?.score ?? 0, attempts: fdeMastery.get(k)?.attempts ?? 0 }));

  const interviews = await all<{ project: string; mode: string; created_at: number; scorecard_json: string | null }>(
    "SELECT project, mode, created_at, scorecard_json FROM interviews WHERE status = 'finished' ORDER BY created_at DESC LIMIT 12",
  );
  const days = await activityDays();
  const weekAgo = Date.now() - 7 * 86400000;
  const weekAttempts = await all<{ n: number }>("SELECT COUNT(*) AS n FROM attempts WHERE created_at > ?", [weekAgo]);
  const role = await getTargetRole();

  return {
    projects,
    aiLevels,
    fde,
    weakest: weak
      .filter((w) => w.attempts > 0)
      .sort((a, b) => a.score - b.score)
      .slice(0, 6),
    unpracticed: weak.filter((w) => w.attempts === 0).length,
    interviews: interviews
      .map((i) => ({
        project: i.project,
        mode: i.mode,
        at: Number(i.created_at),
        overall: i.scorecard_json ? (JSON.parse(i.scorecard_json) as { overall: number }).overall : 0,
        gap: i.scorecard_json ? (JSON.parse(i.scorecard_json) as { biggestGap: string }).biggestGap : "",
      }))
      .reverse(),
    streak: streak(days, isoDay(Date.now())),
    weekAttempts: Number(weekAttempts[0]?.n ?? 0),
    dueTotal: (await cardCounts()).due,
    role: role?.analysis ?? null,
  };
}

export type Snapshot = Awaited<ReturnType<typeof progressSnapshot>>;
