import Link from "next/link";
import { notFound } from "next/navigation";
import { loadKnowledge } from "@/lib/content";
import { isProjectId, projectMeta } from "@/lib/projects";
import { projectOverview } from "@/lib/project-data";
import { Markdown, MasteryBar } from "@/components/ui";
import { LessonBody } from "@/components/lesson-body";
import { PracticeQuestion } from "@/components/practice-question";
import { CompleteUnit } from "@/components/complete-unit";

export const dynamic = "force-dynamic";

export default async function UnitPage({ params }: PageProps<"/p/[project]/lessons/[unit]">) {
  const { project, unit: unitId } = await params;
  if (!isProjectId(project)) notFound();
  const data = await projectOverview(project);
  const idx = data?.outline.units.findIndex((u) => u.id === unitId) ?? -1;
  if (!data || idx < 0) notFound();
  const unit = data.outline.units[idx];
  const next = data.outline.units[idx + 1];
  const unitTopics = data.topics.filter((t) => unit.topicIds.includes(t.id));
  const primaryTopic = unitTopics[0]?.key ?? `${project}:general`;
  const knowledge = await loadKnowledge(project);
  const meta = projectMeta(project);

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_280px]">
      <article className="min-w-0 space-y-6">
        <div>
          <Link href={`/p/${project}/lessons`} className="text-sm text-muted hover:text-ink">
            ← {meta.name} lessons
          </Link>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight">
            <span className="text-muted">Unit {idx + 1}.</span> {unit.title}
          </h1>
          <ul className="mt-3 flex flex-wrap gap-2">
            {unit.objectives.map((o, i) => (
              <li key={i} className="chip bg-white text-muted ring-1 ring-line">
                {o}
              </li>
            ))}
          </ul>
        </div>

        <section className="card">
          <div className="label-caps mb-2">1 · Technical deep-dive</div>
          <LessonBody project={project} unitId={unit.id} />
        </section>

        <section className="card border-l-4 border-l-accent">
          <div className="label-caps mb-2">2 · Recruiter lens</div>
          <p className="text-[15px]">{unit.recruiterLens}</p>
        </section>

        <section className="space-y-3">
          <div className="label-caps">3 · Likely questions and how to answer them</div>
          {unit.likelyQuestions.map((q, i) => (
            <PracticeQuestion
              key={i}
              compact={i > 0}
              scope={project}
              topicKey={primaryTopic}
              question={q.q}
              difficulty={q.difficulty}
              framework={q.framework}
              reference={q.sampleAnswer}
              source="lesson"
            />
          ))}
        </section>

        <section className="space-y-3">
          <div className="label-caps">4 · Check your understanding</div>
          {unit.checkQuestions.map((q, i) => (
            <PracticeQuestion
              key={i}
              scope={project}
              topicKey={unitTopics[i % Math.max(1, unitTopics.length)]?.key ?? primaryTopic}
              question={q.q}
              difficulty={q.difficulty}
              rubric={q.rubric}
              reference={q.rubric.length ? `Key points:\n\n- ${q.rubric.join("\n- ")}` : undefined}
              revealLabel="Show key points"
              source="lesson"
            />
          ))}
        </section>

        <CompleteUnit
          project={project}
          unitId={unit.id}
          completed={data.progress[unit.id] === "completed"}
          nextHref={next ? `/p/${project}/lessons/${next.id}` : `/p/${project}/lessons`}
          nextLabel={next ? `Next: ${next.title}` : "Back to lessons"}
        />
      </article>

      <aside className="space-y-4">
        <div className="card">
          <div className="label-caps mb-3">This unit&apos;s topics</div>
          <ul className="space-y-3">
            {unitTopics.map((t) => (
              <li key={t.id}>
                <div className="mb-1 text-sm">{t.title}</div>
                <MasteryBar score={t.score} attempts={t.attempts} />
              </li>
            ))}
          </ul>
        </div>
        {knowledge && (
          <details className="card">
            <summary className="cursor-pointer text-sm font-medium">Verified source notes</summary>
            <div className="mt-3 max-h-[60vh] overflow-y-auto text-sm">
              <Markdown>{knowledge}</Markdown>
            </div>
          </details>
        )}
      </aside>
    </div>
  );
}
