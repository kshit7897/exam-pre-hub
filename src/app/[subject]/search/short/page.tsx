import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getSubject, subjects } from "@/lib/subjects";
import BackButton from "@/components/BackButton";
import QuestionSearch from "@/components/QuestionSearch";
import type { ShortItem } from "@/lib/questionSearch";
import aocSample from "@/content/aoc/sample-questions.json";

// Shown only on this page, so practice and mock exams keep their own question set.
const sampleQuestions: Record<string, { id: string; q: string; answer: string }[]> = { aoc: aocSample };

export function generateStaticParams() {
  return subjects.map((s) => ({ subject: s.id }));
}

export default function ShortSearchPage({ params }: { params: Promise<{ subject: string }> }) {
  return (
    <Suspense fallback={<p className="text-sm text-[var(--muted)]">Loading…</p>}>
      <SearchLoader params={params} />
    </Suspense>
  );
}

async function SearchLoader({ params }: { params: Promise<{ subject: string }> }) {
  const { subject: subjectId } = await params;
  const subject = getSubject(subjectId);
  if (!subject) notFound();

  // Teacher's sample questions come first, then every short question already in the app.
  const items: ShortItem[] = [
    ...(sampleQuestions[subject.id] ?? []).map((s) => ({ id: s.id, q: s.q, text: s.answer, tag: "Sample paper" })),
    ...subject.units.flatMap((u) => u.short.map((s) => ({ id: s.id, q: s.q, text: s.answer }))),
  ];

  return (
    <div className="space-y-4">
      <BackButton fallback={`/${subject.id}`} label={subject.name} />
      <h1 className="text-2xl font-bold sm:text-3xl">{subject.name} short questions</h1>
      <QuestionSearch items={items} unit="short questions" />
    </div>
  );
}
