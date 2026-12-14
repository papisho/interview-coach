import Link from "next/link";
import { aiConfigured } from "@/lib/llm";
import { progressSnapshot } from "@/lib/progress";
import { CoachPanel } from "@/components/coach-panel";
import { MasteryBar, ScorePill } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function Dashboard() {
  const s = await progressSnapshot();
  const ai = aiConfigured();

  return (
    <div className="space-y-6">
      {!ai && (
        <div className="rounded-xl border border-[#f3dfb8] bg-[#fdf6e9] px-4 py-3 text-sm">
          <b>AI is off.</b> Lessons, grading and Marlowe need a key in <code>.env.local</code>, then a restart. For Claude,
          set <code>LLM_PROVIDER=anthropic</code> and <code>ANTHROPIC_API_KEY</code> (optional{" "}
          <code>ANTHROPIC_MODEL_SMART</code>, default claude-sonnet-5-5, and <code>ANTHROPIC_MODEL_FAST</code>, default
          claude-haiku-5-5). Or add a free Gemini key as <code>GEMINI_API_KEY</code>. On a laptop, run voice interviews in
          Microsoft Edge. Flashcards and the curated question bank work without AI.
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-4">
        <Stat label="Day streak" value={s.streak} suffix={s.streak === 1 ? "day" : "days"} />
        <Stat label="Answers this week" value={s.weekAttempts} />
        <Stat label="Flashcards due" value={s.dueTotal} />
        <Stat label="Mock interviews" value={s.interviews.length} />
      </div>

      <div className="grid gap-6 lg:grid-cols-[1.3fr_1fr]">
        <CoachPanel />

        <div className="space-y-4">
          <section className="card">
            <div className="label-caps mb-3">Projects</div>
            <ul className="space-y-4">
              {s.projects.map((p) => (
                <li key={p.id}>
                  <div className="mb-1 flex items-center justify-between text-sm">
                    <Link href={`/p/${p.id}/lessons`} className="font-medium hover:text-accent">
                      {p.name}
                    </Link>
                    <span className="text-xs text-muted">
                      {p.completed}/{p.units} units · {p.cards.due} due
                    </span>
                  </div>
                  <MasteryBar score={p.mastery} attempts={p.practiced} />
                </li>
              ))}
            </ul>
          </section>

          <section className="card">
            <div className="mb-3 flex items-center justify-between">
              <span className="label-caps">AI Engineering levels</span>
              <Link href="/ai-engineering" className="text-xs text-accent">
                Practise →
              </Link>
            </div>
            <ul className="space-y-3">
              {s.aiLevels.map((l) => (
                <li key={l.id}>
                  <div className="mb-1 text-sm">
                    <b>{l.id}</b> {l.title}
                  </div>
                  <MasteryBar score={l.mastery} attempts={l.practiced} />
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <section className="card">
          <div className="label-caps mb-3">Weakest topics</div>
          {s.weakest.length ? (
            <ul className="space-y-2 text-sm">
              {s.weakest.map((w) => (
                <li key={w.key}>
                  <Link href={w.href} className="flex items-center gap-2 hover:text-accent">
                    <ScorePill score={w.score} />
                    <span className="flex-1">{w.title}</span>
                    <span className="text-xs text-muted">{w.area}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">Answer a few questions and your weak spots will show up here.</p>
          )}
        </section>

        <section className="card">
          <div className="label-caps mb-3">FDE skills (customer scenarios)</div>
          <ul className="space-y-3">
            {s.fde.map((f) => (
              <li key={f.key}>
                <div className="mb-1 text-sm capitalize">{f.label}</div>
                <MasteryBar score={f.score} attempts={f.attempts} />
              </li>
            ))}
          </ul>
        </section>

        <section className="card">
          <div className="label-caps mb-3">Interview score trend</div>
          {s.interviews.length ? (
            <>
              <div className="flex h-28 items-end gap-1.5">
                {s.interviews.map((i, idx) => (
                  <div
                    key={idx}
                    title={`${i.project} ${i.mode}: ${Math.round(i.overall * 100)}%`}
                    className="flex-1 rounded-t-md bg-accent/80"
                    style={{ height: `${Math.max(6, i.overall * 100)}%` }}
                  />
                ))}
              </div>
              <p className="mt-2 text-xs text-muted">
                Latest gap: {s.interviews[s.interviews.length - 1].gap || "(none)"}
              </p>
            </>
          ) : (
            <p className="text-sm text-muted">No mock interviews yet. Try a mini mock with Marlowe.</p>
          )}
        </section>
      </div>

      {s.role ? (
        <p className="text-sm text-muted">
          Tailoring to <b className="text-ink">{s.role.role}</b> at <b className="text-ink">{s.role.company}</b>.{" "}
          <Link href="/target-role" className="text-accent">
            Change
          </Link>
        </p>
      ) : (
        <p className="text-sm text-muted">
          Applying somewhere specific?{" "}
          <Link href="/target-role" className="text-accent">
            Paste the job description
          </Link>{" "}
          and everything will tilt toward that role.
        </p>
      )}
    </div>
  );
}

function Stat({ label, value, suffix }: { label: string; value: number; suffix?: string }) {
  return (
    <div className="card">
      <div className="text-3xl font-semibold tabular-nums">
        {value}
        {suffix && <span className="ml-1 text-sm font-normal text-muted">{suffix}</span>}
      </div>
      <div className="text-xs text-muted">{label}</div>
    </div>
  );
}
