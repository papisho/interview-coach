"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "./ui";

export function CompleteUnit(props: {
  project: string;
  unitId: string;
  completed: boolean;
  nextHref: string;
  nextLabel: string;
}) {
  const [done, setDone] = useState(props.completed);
  const router = useRouter();

  async function complete() {
    await api("/api/lesson", { project: props.project, unitId: props.unitId, action: "complete" });
    setDone(true);
    router.refresh();
  }

  return (
    <div className="card flex flex-wrap items-center justify-between gap-3">
      <div className="text-sm">
        {done ? "✓ Unit complete. Missed points are now in your flashcards." : "Answered the check questions? Mark the unit complete."}
      </div>
      <div className="flex gap-2">
        {!done && (
          <button className="btn-ghost" onClick={complete}>
            Mark complete
          </button>
        )}
        <Link href={props.nextHref} className="btn-primary">
          {props.nextLabel} →
        </Link>
      </div>
    </div>
  );
}
