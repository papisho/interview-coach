import { AiEngineering } from "@/components/ai-engineering";

export const dynamic = "force-dynamic";

export default function AiEngineeringPage() {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">AI Engineering interview questions</h1>
        <p className="mt-1 text-sm text-muted">
          The questions interviewers ask most for AI engineering and forward-deployed engineer internships, sorted into four
          levels. Practise out loud, get graded, and hit refresh for a new set at the same level.
        </p>
      </div>
      <AiEngineering />
    </div>
  );
}
