export interface ResumeCoverage {
  requirement: string;
  resumeLine: string;
}

export interface ResumeWeakSpot {
  kind: "missing_skill" | "thin_evidence" | "change";
  summary: string;
  change: string;
}

export interface RoleAnalysis {
  company: string;
  role: string;
  roleType: string;
  keySkills: string[];
  emphasis: string[];
  likelyQuestionThemes: string[];
  projectAngles: { project: string; angle: string }[];
  matchScore?: number;
  matchReason?: string;
  covered?: ResumeCoverage[];
  weakSpots?: ResumeWeakSpot[];
  rewrittenBullets?: string[];
  likelyQuestions?: string[];
}

function norm(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9%+.#]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** A covered requirement must quote a phrase that actually appears in the resume. */
export function resumeSupportsLine(resume: string, line: string): boolean {
  const hay = norm(resume);
  const needle = norm(line);
  if (!hay || needle.length < 12) return false;
  if (hay.includes(needle)) return true;
  const words = needle.split(" ").filter((word) => word.length > 2);
  if (words.length < 3) return false;
  const loose = hay
    .split(" ")
    .filter((word) => word.length > 2)
    .join(" ");
  const size = Math.min(4, words.length);
  for (let i = 0; i <= words.length - size; i++) {
    if (loose.includes(words.slice(i, i + size).join(" "))) return true;
  }
  return false;
}

/** A multi-digit number or percent in a bullet that the resume never states. */
export function inventedMetric(bullet: string, resume: string): string | null {
  const matches = bullet.match(/\d[\d,]*(?:\.\d+)?%?/g) ?? [];
  const hay = resume.replace(/,/g, "");
  for (const raw of matches) {
    const token = raw.replace(/,/g, "");
    if (/^\d$/.test(token)) continue;
    if (!hay.includes(token)) return raw;
  }
  return null;
}

export interface GroundedAnalysis {
  ok: boolean;
  problems: string[];
  analysis: RoleAnalysis;
}

/** Drop resume lines and bullets the model did not take from the resume. */
export function groundAnalysis(analysis: RoleAnalysis, resume: string): GroundedAnalysis {
  const coveredIn = analysis.covered ?? [];
  const bulletsIn = analysis.rewrittenBullets ?? [];
  const droppedLines = coveredIn.filter((item) => !resumeSupportsLine(resume, item.resumeLine));
  const covered = coveredIn.filter((item) => resumeSupportsLine(resume, item.resumeLine));
  const droppedBullets = bulletsIn.filter((bullet) => inventedMetric(bullet, resume));
  const rewrittenBullets = bulletsIn.filter((bullet) => !inventedMetric(bullet, resume)).slice(0, 5);
  const problems = [
    ...droppedLines.map((item) => `resume line not found: ${item.resumeLine}`),
    ...droppedBullets.map((bullet) => `invented metric in bullet: ${bullet}`),
  ];
  if (rewrittenBullets.length < 3) problems.push("fewer than 3 bullets grounded in the resume");
  const matchScore = Math.max(0, Math.min(100, Math.round(analysis.matchScore ?? 0)));
  return {
    ok: problems.length === 0 && rewrittenBullets.length >= 3 && rewrittenBullets.length <= 5,
    problems,
    analysis: { ...analysis, covered, rewrittenBullets, matchScore },
  };
}

export function resumeGapLines(role: RoleAnalysis | null | undefined): string[] {
  const spots = role?.weakSpots;
  if (!Array.isArray(spots)) return [];
  return spots
    .slice(0, 6)
    .map((spot) => [spot.kind, spot.summary, spot.change].filter(Boolean).join(": "))
    .filter(Boolean);
}
