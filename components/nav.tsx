"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useSyncExternalStore } from "react";
import { PROJECTS } from "@/lib/projects";

const SECTIONS = [
  { id: "lessons", label: "Lessons" },
  { id: "mock", label: "Mock Interview" },
  { id: "quiz", label: "Quizlet" },
];

const LAST_PROJECT = "coach:lastProject";
const LAST_EVENT = "coach:lastProject";

function subscribeLast(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(LAST_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(LAST_EVENT, cb);
  };
}
const readLast = () => localStorage.getItem(LAST_PROJECT) ?? "siftline";

export function Nav() {
  const pathname = usePathname();
  const router = useRouter();
  const match = pathname.match(/^\/p\/([^/]+)(?:\/([^/]+))?/);
  const last = useSyncExternalStore(subscribeLast, readLast, () => "siftline");
  const current = match?.[1];

  useEffect(() => {
    if (current && localStorage.getItem(LAST_PROJECT) !== current) {
      localStorage.setItem(LAST_PROJECT, current);
      window.dispatchEvent(new Event(LAST_EVENT));
    }
  }, [current]);

  if (pathname === "/login") return null;

  const project = match?.[1] ?? last;
  const section = match?.[2] ?? null;

  const choose = (id: string) => router.push(`/p/${id}/${section ?? "lessons"}`);

  const top = [
    { href: "/", label: "Dashboard", active: pathname === "/" },
    { href: "/ai-engineering", label: "AI Engineering", active: pathname.startsWith("/ai-engineering") },
    { href: "/target-role", label: "Target Role", active: pathname.startsWith("/target-role") },
    { href: "/study", label: "Study", active: pathname.startsWith("/study") },
  ];

  return (
    <header className="sticky top-0 z-30 border-b border-line bg-[#f7f6f2]/90 backdrop-blur">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 sm:px-6">
        <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight">
          <span className="grid h-7 w-7 place-items-center rounded-lg bg-accent text-sm text-white">IC</span>
          Interview Coach
        </Link>

        <nav className="flex flex-wrap items-center gap-1 rounded-xl border border-line bg-white p-1" aria-label="Project">
          {PROJECTS.map((p) => {
            const active = match?.[1] === p.id;
            return (
              <button
                key={p.id}
                onClick={() => choose(p.id)}
                className={`rounded-lg px-3 py-1.5 text-sm transition ${
                  active ? "bg-accent text-white" : "text-ink hover:bg-[#f1efe9]"
                }`}
              >
                {p.short}
              </button>
            );
          })}
        </nav>

        <nav className="flex flex-wrap items-center gap-1" aria-label="Section">
          {SECTIONS.map((s) => {
            const active = section === s.id;
            return (
              <Link
                key={s.id}
                href={`/p/${project}/${s.id}`}
                className={`rounded-lg px-3 py-1.5 text-sm transition ${
                  active ? "bg-accent-soft font-medium text-accent" : "text-muted hover:text-ink"
                }`}
              >
                {s.label}
              </Link>
            );
          })}
        </nav>

        <nav className="ml-auto flex flex-wrap items-center gap-1" aria-label="Main">
          {top.map((t) => (
            <Link
              key={t.href}
              href={t.href}
              className={`rounded-lg px-3 py-1.5 text-sm transition ${
                t.active ? "bg-ink font-medium text-white" : "text-muted hover:text-ink"
              }`}
            >
              {t.label}
            </Link>
          ))}
        </nav>
      </div>
    </header>
  );
}
