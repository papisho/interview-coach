import Link from "next/link";
import { notFound } from "next/navigation";
import { isProjectId, projectMeta } from "@/lib/projects";
import { checkpoints, projectOverview } from "@/lib/project-data";
import { EmptyContent, MasteryBar } from "@/components/ui";
import { StarStories } from "@/components/star-stories";

export const dynamic = "force-dynamic";

export default async function LessonsPage({ params }: PageProps<"/p/[project]/lessons">) {
  const { project } = await params;
  if (!isProjectId(project)) notFound();
  const meta = projectMeta(project);
  const data = await projectOverview(project);
  if (!data) return <EmptyContent what={`${meta.name} lesson`} />;
  const { outline, topics, progress, completed, allDone, nextUnitId } = data;
  const cps = checkpoints(outline.units);

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_300px]">
      <div className="space-y-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{meta.name}: lessons</h1>
          <p className="mt-1 text-sm text-muted">{meta.tagline}</p>
          <p className="mt-2 text-sm">
            {completed}/{outline.units.length} units complete. Each unit covers the technical side, the recruiter&apos;s
            angle, the questions you&apos;ll likely get, and a quick check.
          </p>
        </div>

        <ol className="space-y-3">
          {outline.units.map((u, i) => {
            const status = progress[u.id];
            const cp = cps.find((c) => c.afterUnitIndex === i);
            const isNext = u.id === nextUnitId;
            return (
              <li key={u.id} className="space-y-3">
                <Link
                  href={`/p/${project}/lessons/${u.id}`}
                  className={`card flex items-start gap-4 transition hover:border-accent ${isNext ? "border-accent ring-2 ring-accent-soft" : ""}`}
                >
                  <span
                    className={`grid h-8 w-8 shrink-0 place-items-center rounded-full text-sm font-semibold ${
                      status === "completed" ? "bg-good text-white" : isNext ? "bg-accent text-white" : "bg-[#ece9e2] text-muted"
                    }`}
                  >
                    {status === "completed" ? "✓" : i + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{u.title}</span>
                      {isNext && <span className="chip bg-accent-soft text-accent">Up next</span>}
                      {status === "started" && <span className="chip bg-[#fdf6e9] text-warn">In progress</span>}
                    </div>
                    <p className="mt-1 text-sm text-muted">{u.recruiterLens}</p>
                  </div>
                </Link>
                {cp && (
                  <Link
                    href={`/p/${project}/mock?mode=mini&units=${cp.unitIds.join(",")}`}
                    className="ml-12 flex items-center justify-between rounded-xl border border-dashed border-accent/50 bg-accent-soft/40 px-4 py-2.5 text-sm text-accent hover:bg-accent-soft"
                  >
                    <span>🎙 {cp.label}</span>
                    <span>Start →</span>
                  </Link>
                )}
              </li>
            );
          })}
        </ol>

        <div className={`card flex items-center justify-between ${allDone ? "border-accent" : "opacity-70"}`}>
          <div>
            <div className="font-medium">Final cumulative mock interview: {meta.name}</div>
            <p className="text-sm text-muted">
              {allDone ? "Every unit is done. Time for the full interview." : "Unlocks when every unit is complete."}
            </p>
          </div>
          {allDone ? (
            <Link href={`/p/${project}/mock?mode=cumulative`} className="btn-primary">
              Start
            </Link>
          ) : (
            <span className="chip bg-[#ece9e2] text-muted">🔒 Locked</span>
          )}
        </div>

        <StarStories project={project} stories={outline.starStories} />
      </div>

      <aside className="space-y-4">
        <div className="card">
          <div className="label-caps mb-3">Topic mastery</div>
          <ul className="space-y-3">
            {topics.map((t) => (
              <li key={t.id}>
                <div className="mb-1 text-sm">{t.title}</div>
                <MasteryBar score={t.score} attempts={t.attempts} />
              </li>
            ))}
          </ul>
        </div>
      </aside>
    </div>
  );
}
