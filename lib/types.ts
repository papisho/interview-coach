// Shapes of the verified content files in content/ and shared app types.

export type ProjectId = "siftline" | "pl-predictor" | "buildwise";

export interface Topic {
  id: string;
  title: string;
  summary: string;
}

export interface LikelyQuestion {
  q: string;
  framework: string;
  sampleAnswer: string;
  difficulty: number;
}

export interface CheckQuestion {
  q: string;
  rubric: string[];
  difficulty: number;
}

export interface Unit {
  id: string;
  title: string;
  topicIds: string[];
  objectives: string[];
  recruiterLens: string;
  likelyQuestions: LikelyQuestion[];
  checkQuestions: CheckQuestion[];
}

export interface StarStory {
  theme: string;
  situation: string;
  task: string;
  action: string;
  result: string;
}

export interface SeedFlashcard {
  front: string;
  back: string;
  topicId: string;
}

export interface Outline {
  project: ProjectId;
  topics: Topic[];
  units: Unit[];
  starStories: StarStory[];
  flashcards: SeedFlashcard[];
}

export interface AiQuestion {
  id: string;
  q: string;
  modelAnswer: string;
  projectTieIn?: string;
  difficulty: number;
  topic: string;
}

export interface AiLevel {
  id: string;
  title: string;
  description: string;
  topics: string[];
  questions: AiQuestion[];
}

export interface AiSeed {
  levels: AiLevel[];
}

/** Result of grading one answer. score is 0..1. */
export interface Grade {
  score: number;
  verdict: "strong" | "partial" | "weak";
  strengths: string[];
  missing: string[];
  feedback: string;
  improvedAnswer: string;
}

export interface MasteryRow {
  key: string;
  scope: string;
  score: number;
  attempts: number;
  lastPracticed: number;
}

export type InterviewMode = "mini" | "cumulative" | "fde";

export interface TranscriptTurn {
  role: "interviewer" | "candidate";
  text: string;
  kind?: "question" | "follow_up" | "feedback" | "answer" | "intro" | "closing";
}
