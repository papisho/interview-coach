import type { ProjectId } from "./types";

export interface ProjectMeta {
  id: ProjectId;
  name: string;
  short: string;
  tagline: string;
  repo: string;
}

export const PROJECTS: ProjectMeta[] = [
  {
    id: "siftline",
    name: "Siftline",
    short: "Siftline",
    tagline: "Grounded AI news desk: briefings, archive chat, Threat Radar, injection evals",
    repo: "papisho/Siftline (private)",
  },
  {
    id: "pl-predictor",
    name: "Premier League Predictor",
    short: "PL Predictor",
    tagline: "End-to-end ML forecasting with walk-forward backtests and a daily MLOps pipeline",
    repo: "papisho/premier-league-predictor (+ private model store)",
  },
  {
    id: "buildwise",
    name: "BuildWise",
    short: "BuildWise",
    tagline: "Hackathon site-screening tool: deterministic parcel evidence + grounded Claude brief",
    repo: "papisho/buildwise-housing-hackathon",
  },
];

export function isProjectId(v: string): v is ProjectId {
  return PROJECTS.some((p) => p.id === v);
}

export function projectMeta(id: ProjectId): ProjectMeta {
  return PROJECTS.find((p) => p.id === id)!;
}

export const INTERVIEWER_NAME = "Marlowe";
