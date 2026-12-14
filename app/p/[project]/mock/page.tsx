import Link from "next/link";
import { notFound } from "next/navigation";
import { isProjectId, projectMeta } from "@/lib/projects";
import { projectOverview } from "@/lib/project-data";
import { InterviewRoom } from "@/components/interview-room";
import { InterviewHistory } from "@/components/interview-history";

export const dynamic = "force-dynamic";

export default async function MockPage({ params, searchParams }: PageProps<"/p/[project]/mock">) {
  const { project } = await params;
  const sp = await searchParams;
  if (!isProjectId(project)) notFound();
  const meta = projectMeta(project);
  const mode = typeof sp.mode === "string" ? sp.mode : null;
  const units = typeof sp.units === "string" ? sp.units.split(",").filter(Boolean) : undefined;

  if (mode === "mini" || mode === "cumulative" || mode === "fde") {
    return (
      <div className="space-y-4">
        <Link href={`/p/${project}/mock`} className="text-sm text-muted hover:text-ink">
          ← All mock interviews
        </Link>
        <InterviewRoom key={`${mode}-${units?.join(",") ?? ""}`} project={project} mode={mode} units={units} />
      </div>
    );
  }

  const data = await projectOverview(project);
  const allDone = data?.allDone ?? false;

  const options = [
    {
      mode: "mini",
      title: "Mini mock",
      body: "4 questions on your weakest topics in this project. About 8–10 minutes.",
      locked: false,
    },
    {
      mode: "cumulative",
      title: "Cumulative mock",
      body: "8 questions across the whole project, including a behavioral one. About 20 minutes. Unlocks after all lessons.",
      locked: !allDone,
    },
    {
      mode: "fde",
      title: "FDE customer scenario",
      body: "Marlowe plays a client with a vague problem. You discover, scope, design, handle pushback and plan the rollout.",
      locked: false,
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{meta.name}: mock interviews</h1>
        <p className="mt-1 text-sm text-muted">
          Your interviewer is <b>Marlowe</b>. Questions are generated live from your knowledge base, weak topics and target
          role, so no two interviews are the same.
        </p>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        {options.map((o) => (
          <div key={o.mode} className={`card flex flex-col ${o.locked ? "opacity-60" : ""}`}>
            <div className="font-semibold">{o.title}</div>
            <p className="mt-1 flex-1 text-sm text-muted">{o.body}</p>
            {o.locked ? (
              <span className="mt-4 chip self-start bg-[#ece9e2] text-muted">🔒 Finish all lessons first</span>
            ) : (
              <Link href={`/p/${project}/mock?mode=${o.mode}`} className="btn-primary mt-4 self-start">
                Start
              </Link>
            )}
          </div>
        ))}
      </div>
      <InterviewHistory project={project} />
    </div>
  );
}
