import { notFound } from "next/navigation";
import { isProjectId, projectMeta } from "@/lib/projects";
import { projectOverview } from "@/lib/project-data";
import { QuizletTabs } from "@/components/quizlet-tabs";

export const dynamic = "force-dynamic";

export default async function QuizPage({ params }: PageProps<"/p/[project]/quiz">) {
  const { project } = await params;
  if (!isProjectId(project)) notFound();
  await projectOverview(project); // seeds this project's flashcards on first visit
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <h1 className="text-2xl font-semibold tracking-tight">{projectMeta(project).name}: Quizlet</h1>
      <QuizletTabs project={project} />
    </div>
  );
}
