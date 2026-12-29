import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getSubject, subjects } from "@/lib/subjects";
import BackButton from "@/components/BackButton";
import McqSearch from "@/components/McqSearch";

export function generateStaticParams() {
  return subjects.map((s) => ({ subject: s.id }));
}

export default function SearchPage({ params }: { params: Promise<{ subject: string }> }) {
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

  const items = subject.units.flatMap((u) =>
    u.mcq.map((q) => ({
      id: q.id,
      topic: u.topics.find((t) => t.id === q.topic)?.title ?? "",
      q: q.q,
      options: q.options,
      answer: q.answer,
      explanation: q.explanation,
    })),
  );

  return (
    <div className="space-y-4">
      <BackButton fallback={`/${subject.id}`} label={subject.name} />
      <h1 className="text-2xl font-bold sm:text-3xl">{subject.name} MCQ list</h1>
      <McqSearch items={items} />
    </div>
  );
}
